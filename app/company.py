"""Company information: dividends and splits from Alpaca, financial reports from the SEC (EDGAR)."""
import json
from bisect import bisect_left
from datetime import date, timedelta
from urllib.request import Request

import alpaca

REVENUE = ("Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenuesNetOfInterestExpense",
           "SalesRevenueNet", "Revenue")
PROFIT = ("NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss")
EPS = ("EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "DilutedEarningsLossPerShare")
OPERATING = ("OperatingIncomeLoss", "ProfitLossFromOperatingActivities")
CASH_FLOW = ("NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities")
INVESTMENT = ("PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
              "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities")
DILUTED = ("WeightedAverageNumberOfDilutedSharesOutstanding", "AdjustedWeightedAverageShares")
FORMS = ("10-Q", "10-K", "20-F", "40-F")
QUARTER, YEAR = range(80, 120), range(350, 381)  # in days. Costco, PepsiCo and others have a quarter of 16 or 17 weeks


class NoContact(Exception):
    pass


def corporate_actions(symbol, today):
    data = alpaca.get("/v1/corporate-actions", symbols=symbol, limit=1000, start="2016-01-01",
                      types="cash_dividend,forward_split,reverse_split", end=(today + timedelta(days=365)).isoformat())
    actions = data["corporate_actions"]
    splits = actions.get("forward_splits", []) + actions.get("reverse_splits", [])
    return {
        "dividends": actions.get("cash_dividends", []),
        "splits": [(split["ex_date"], split["new_rate"] / split["old_rate"]) for split in splits],
    }


def shares_since(day, splits):
    """How many of today's shares one share from that day became."""
    result = 1
    for ex_date, ratio in splits:
        if ex_date > day:
            result *= ratio
    return result


def dividends(actions, trading_days):
    """Newest first, in today's shares. buyBy is the last session to buy and still collect: the one before the ex-date."""
    rows = []
    for item in actions["dividends"]:
        position = bisect_left(trading_days, item["ex_date"])
        rows.append({
            "exDate": item["ex_date"],
            "buyBy": trading_days[position - 1] if position else None,
            "payDate": item.get("payable_date"),
            "amount": item["rate"] / shares_since(item["ex_date"], actions["splits"]),
            "special": item["special"],
        })
    return sorted(rows, key=lambda row: row["exDate"], reverse=True)


def sec(url):
    contact = alpaca.setting("SEC_CONTACT").encode("ascii", "ignore").decode()  # a header cannot carry every alphabet
    if not contact:
        raise NoContact
    return alpaca.read(Request(url, headers={"User-Agent": f"Personal stock charts {contact}"}))


def sec_tickers():
    return {row["ticker"]: row["cik_str"] for row in sec("https://www.sec.gov/files/company_tickers.json").values()}


def reports(cik, actions):
    """None when the SEC has no filer for the ticker, as with some ETFs."""
    if cik is None:
        return None
    profile = sec(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
    info = {"name": profile["name"], "industry": profile["sicDescription"], "exchanges": profile["exchanges"]}
    try:
        facts = sec(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json")["facts"]
    except alpaca.HTTPError as error:
        if error.code != 404:  # 404: the filer has no financial statements
            raise
        facts = {}
    lender = "6000" <= profile["sic"] < "6300"  # for banks and brokers, debt is the raw material of the business
    result = {**info, **statements(facts, actions["splits"]), "balance": balance(facts, actions["splits"], lender)}
    recent = profile["filings"]["recent"]
    results = [day for form, day, items in zip(recent["form"], recent["filingDate"], recent["items"])
               if form == "8-K" and "2.02" in items.split(",")]  # 2.02: results of operations
    for quarter in result["quarters"]:
        # Companies announce results in an 8-K, days before the full report. Earlier ones may be previews.
        quarter["announced"] = max((day for day in results if quarter["end"] < day <= quarter["filed"]), default=quarter["filed"])
    return {**result, "nextReport": next_report(result["quarters"])}


def next_report(quarters):
    """Estimate: 52 weeks after the same quarter of last year was announced."""
    if len(quarters) < 4 or days((quarters[3]["end"], quarters[0]["end"])) > 290:
        return None
    estimate = (date.fromisoformat(quarters[3]["announced"]) + timedelta(weeks=52)).isoformat()
    return estimate if estimate > date.today().isoformat() else None


def periods(facts, tags, unit, in_todays_shares=lambda value, filed: value):
    """{(start, end): value}, taking the latest filing for each period."""
    found = {}
    for tag in tags:
        latest = {}
        for fact in facts.get(tag, {}).get("units", {}).get(unit, []):
            if "start" in fact and fact["form"].split("/")[0] in FORMS:
                key = (fact["start"], fact["end"])
                if fact["form"].startswith("10-Q") and days(key) in YEAR:
                    continue  # the last twelve months, which some add to each quarterly report: not a fiscal year
                if key not in latest or fact["filed"] >= latest[key]["filed"]:
                    latest[key] = fact
        for key, fact in latest.items():
            value = in_todays_shares(fact["val"], fact["filed"])
            # Banks also tag partial revenue; the total is the largest. For the rest, the first tag found wins.
            found[key] = max(found.get(key, value), value) if tags is REVENUE else found.get(key, value)
    return found


def days(period):
    return (date.fromisoformat(period[1]) - date.fromisoformat(period[0])).days


def split_periods(found):
    """Yearly and quarterly values by closing date, plus the closing dates of the quarters that were derived."""
    years = {end: value for (start, end), value in found.items() if days((start, end)) in YEAR}
    quarters = {end: value for (start, end), value in found.items() if days((start, end)) in QUARTER}
    derived = set()
    # Annual reports rarely give the fourth quarter, and cash flows are only given since the start of the year.
    # The quarter is then what was added since the previous closing.
    for (start, end), value in found.items():
        if end in quarters:
            continue
        for (other_start, other_end), before in found.items():
            if other_start == start and days((other_end, end)) in QUARTER:
                quarters[end] = value - before
                derived.add(end)
    return years, quarters, derived


def statements(facts, splits):
    taxonomy = next((facts[name] for name in ("us-gaap", "ifrs-full") if any(t in facts.get(name, {}) for t in PROFIT)), {})
    units = [unit for tag in PROFIT for unit in taxonomy.get(tag, {}).get("units", {})]
    if not units:
        return {"currency": None, "quarters": [], "years": []}
    currency = "USD" if "USD" in units else units[0]
    revenue = split_periods(periods(taxonomy, REVENUE, currency))
    profit = split_periods(periods(taxonomy, PROFIT, currency))
    eps = split_periods(periods(taxonomy, EPS, f"{currency}/shares", lambda value, filed: value / shares_since(filed, splits)))
    operating = split_periods(periods(taxonomy, OPERATING, currency))
    cash_flow = split_periods(periods(taxonomy, CASH_FLOW, currency))
    investment = split_periods(periods(taxonomy, INVESTMENT, currency))
    # An average cannot be derived by subtraction: the fourth quarter has none.
    shares = split_periods(periods(taxonomy, DILUTED, "shares", lambda value, filed: value * shares_since(filed, splits)))
    filed = {}  # closing date -> when it was first reported
    for tag in PROFIT:
        for fact in taxonomy.get(tag, {}).get("units", {}).get(currency, []):
            if fact["form"].split("/")[0] in FORMS:
                filed[fact["end"]] = min(filed.get(fact["end"], fact["filed"]), fact["filed"])

    def free_cash(kind, end):
        flow, spent = cash_flow[kind].get(end), investment[kind].get(end)
        return None if flow is None or spent is None else flow - spent

    def rows(kind, count):
        ends = sorted((end for end in revenue[kind].keys() | profit[kind].keys() if end in filed), reverse=True)[:count]
        return [{"end": end, "filed": filed.get(end), "revenue": revenue[kind].get(end), "profit": profit[kind].get(end),
                 "eps": eps[kind].get(end), "epsDerived": kind == 1 and end in eps[2],
                 "operating": operating[kind].get(end), "freeCash": free_cash(kind, end),
                 "shares": None if kind == 1 and end in shares[2] else shares[kind].get(end)} for end in ends]
    # Foreign filers use IFRS and report per ordinary share, while an ADR may stand for several.
    return {"currency": currency, "foreign": taxonomy is facts.get("ifrs-full"), "years": rows(0, 10), "quarters": rows(1, 40)}


def balance(facts, splits, lender):
    """Cash, debt and shares on the latest balance sheet in dollars. None for what the company does not report as such."""
    gaap = facts.get("us-gaap", {})

    def balances(tag, unit="USD", source=gaap):
        """{closing date: fact}, taking the latest filing for each date."""
        latest = {}
        for fact in source.get(tag, {}).get("units", {}).get(unit, []):
            if "start" not in fact and fact["form"].split("/")[0] in FORMS:
                if fact["end"] not in latest or fact["filed"] >= latest[fact["end"]]["filed"]:
                    latest[fact["end"]] = fact
        return latest

    end = max(balances("Assets"), default=None)
    if end is None:
        return None

    def first(*tags):
        return next((found[end]["val"] for found in map(balances, tags) if end in found), None)

    cash = first("CashCashEquivalentsAndShortTermInvestments")
    if cash is None:
        cash = first("CashAndCashEquivalentsAtCarryingValue")
        if cash is not None:
            cash += first("MarketableSecuritiesCurrent", "ShortTermInvestments") or 0

    later = first("LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations")
    within_a_year = first("LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent")
    short_term = first("CommercialPaper", "ShortTermBorrowings", "NotesAndLoansPayable") or 0
    if within_a_year is None:
        within_a_year = first("DebtCurrent")  # it already includes the short-term loans
        if within_a_year is not None:
            short_term = 0
    if later is not None and within_a_year is not None:
        debt = later + within_a_year + short_term
    else:
        debt = first("LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities")
        debt = None if debt is None else debt + short_term

    counts = [fact for found in (balances("EntityCommonStockSharesOutstanding", "shares", facts.get("dei", {})),
                                 balances("CommonStockSharesOutstanding", "shares"))
              for fact in found.values() if fact["end"] >= end]
    count = max(counts, key=lambda fact: fact["end"], default=None)
    return {"end": end, "cash": None if lender else cash, "debt": None if lender else debt,
            "shares": count and count["val"] * shares_since(count["filed"], splits)}
