import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from datetime import date, timedelta
from unittest.mock import patch

import company
from company import balance, dividends, next_report, statements


def fact(start, end, value, filed, form="10-Q"):
    return {"start": start, "end": end, "val": value, "filed": filed, "form": form}


class Dividends(unittest.TestCase):
    def test_buy_by_is_the_previous_session_and_amounts_follow_splits(self):
        actions = {"splits": [("2026-06-01", 4)], "dividends": [
            {"ex_date": "2026-05-11", "payable_date": "2026-05-20", "rate": 1.0, "special": False},
            {"ex_date": "2026-08-10", "payable_date": "2026-08-20", "rate": 0.3, "special": False}]}
        sessions = ["2026-05-07", "2026-05-08", "2026-05-11", "2026-08-07", "2026-08-10"]  # ex-dates on Mondays
        rows = dividends(actions, sessions)
        self.assertEqual([(r["exDate"], r["buyBy"], r["amount"]) for r in rows],
                         [("2026-08-10", "2026-08-07", 0.3), ("2026-05-11", "2026-05-08", 0.25)])


class Contact(unittest.TestCase):
    def test_any_name_and_any_encoding_leave_a_header_that_can_be_sent(self):
        for written in ("SEC_CONTACT=Łukasz a@example.com\n".encode(), "\ufeffSEC_CONTACT=Ángel a@example.com".encode(), "SEC_CONTACT=Ángel a@example.com".encode("cp1252")):
            with tempfile.TemporaryDirectory() as folder, patch.object(company.alpaca, "KEYS_FILE", Path(folder) / "alpaca.env"):
                company.alpaca.KEYS_FILE.write_bytes(written)
                with patch("alpaca.read") as read:
                    company.sec("https://www.sec.gov/x")
                sent = read.call_args[0][0].get_header("User-agent")
                self.assertTrue(sent.isascii() and sent.endswith("a@example.com"), sent)


class Announcements(unittest.TestCase):
    def test_uses_the_last_results_notice_before_the_report(self):
        profit = [fact("2026-07-01", "2026-09-30", 25, "2026-11-03")]
        answers = [{"name": "X", "sic": "3571", "sicDescription": "", "exchanges": [], "filings": {"recent": {
                        "form": ["8-K", "8-K", "8-K", "8-K"], "items": ["2.02", "2.02,9.01", "5.02", "2.02"],
                        "filingDate": ["2026-10-05", "2026-10-30", "2026-11-01", "2026-12-01"]}}},
                   {"facts": {"us-gaap": {"NetIncomeLoss": {"units": {"USD": profit}}}}}]
        with patch.object(company, "sec", side_effect=answers):
            self.assertEqual(company.reports(1, {"splits": []})["quarters"][0]["announced"], "2026-10-30")

    def test_next_report_only_while_it_is_ahead(self):
        def quarters(last_year):
            ends = ["2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31"]
            return [{"end": end, "announced": last_year.isoformat()} for end in ends]
        soon = date.today() - timedelta(weeks=52) + timedelta(days=3)
        self.assertEqual(next_report(quarters(soon)), (date.today() + timedelta(days=3)).isoformat())
        self.assertIsNone(next_report(quarters(soon - timedelta(days=5))))


class Statements(unittest.TestCase):
    def test_fourth_quarter_is_the_year_minus_nine_months(self):
        profit = [fact("2025-01-01", "2025-09-30", 60, "2025-10-30"), fact("2025-07-01", "2025-09-30", 25, "2025-10-30"),
                  fact("2025-01-01", "2025-12-31", 100, "2026-02-01", "10-K")]
        result = statements({"us-gaap": {"NetIncomeLoss": {"units": {"USD": profit}}}}, [])
        self.assertEqual([(r["end"], r["profit"]) for r in result["quarters"]], [("2025-12-31", 40), ("2025-09-30", 25)])
        self.assertEqual([(r["end"], r["profit"]) for r in result["years"]], [("2025-12-31", 100)])

    def test_a_quarter_of_sixteen_weeks_counts(self):
        ends = ["2025-08-31", "2025-11-23", "2026-02-15", "2026-05-10", "2026-08-30"]  # the last one has 16 weeks and comes in the yearly report
        profit = [fact(ends[0], end, 10 * (i + 1), end) for i, end in enumerate(ends[1:4])]
        profit.append(fact(ends[0], ends[4], 45, "2026-10-08", "10-K"))
        result = statements({"us-gaap": {"NetIncomeLoss": {"units": {"USD": profit}}}}, [])
        self.assertEqual([(r["end"], r["profit"]) for r in result["quarters"]], [(ends[4], 15), (ends[3], 10), (ends[2], 10), (ends[1], 10)])

    def test_a_restated_period_uses_the_latest_filing_and_eps_follows_splits(self):
        def tag(unit, old, new):
            return {"units": {unit: [fact("2025-01-01", "2025-03-31", new, "2026-04-30"),
                                     fact("2025-01-01", "2025-03-31", old, "2025-04-30")]}}
        facts = {"us-gaap": {"NetIncomeLoss": tag("USD", 10, 12), "EarningsPerShareDiluted": tag("USD/shares", 4, 2)}}
        self.assertEqual(statements(facts, [("2025-06-01", 2)])["quarters"][0]["profit"], 12)
        self.assertEqual(statements(facts, [("2025-06-01", 2)])["quarters"][0]["eps"], 2)  # filed after the split
        self.assertEqual(statements(facts, [("2026-06-01", 2)])["quarters"][0]["eps"], 1)

    def test_the_last_twelve_months_of_a_quarterly_report_are_not_a_year(self):
        profit = [fact("2025-01-01", "2025-12-31", 100, "2026-02-01", "10-K"), fact("2025-04-01", "2026-03-31", 110, "2026-05-01"),
                  fact("2026-01-01", "2026-03-31", 30, "2026-05-01")]
        result = statements({"us-gaap": {"NetIncomeLoss": {"units": {"USD": profit}}}}, [])
        self.assertEqual([r["end"] for r in result["years"]], ["2025-12-31"])

    def test_cash_flows_since_the_start_of_the_year_become_quarters(self):
        def tag(unit, *values):
            ends = ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"]
            return {"units": {unit: [fact("2025-01-01", end, value, "2026-02-01", "10-K") for end, value in zip(ends, values)]}}
        facts = {"us-gaap": {"NetIncomeLoss": tag("USD", 1, 2, 3, 4),
                             "NetCashProvidedByUsedInOperatingActivities": tag("USD", 10, 30, 60, 100),
                             "PaymentsToAcquirePropertyPlantAndEquipment": tag("USD", 1, 3, 6, 10),
                             "WeightedAverageNumberOfDilutedSharesOutstanding": tag("shares", 50, 50, 50, 49)}}
        result = statements(facts, [("2026-06-01", 2)])
        self.assertEqual([r["freeCash"] for r in result["quarters"]], [36, 27, 18, 9])
        self.assertEqual([r["freeCash"] for r in result["years"]], [90])
        # An average is not a sum: only the periods that were reported have one, in today's shares.
        self.assertEqual([r["shares"] for r in result["quarters"]], [None, None, None, 100])
        self.assertEqual([r["shares"] for r in result["years"]], [98])


class Balance(unittest.TestCase):
    def facts(self, **values):
        def tag(value, end="2026-09-30"):
            return {"units": {"USD": [{"end": end, "val": value, "filed": "2026-11-01", "form": "10-Q"}]}}
        count = {"units": {"shares": [{"end": "2026-10-20", "val": 5, "filed": "2026-11-01", "form": "10-Q"}]}}
        return {"us-gaap": {"Assets": tag(1000), "LongTermDebt": tag(999, "2025-12-31"),
                            **{name: tag(value) for name, value in values.items()}},
                "dei": {"EntityCommonStockSharesOutstanding": count}}

    def test_adds_the_parts_of_the_latest_balance_sheet(self):
        facts = self.facts(CashAndCashEquivalentsAtCarryingValue=20, MarketableSecuritiesCurrent=5,
                           LongTermDebtNoncurrent=60, LongTermDebtCurrent=10, CommercialPaper=2)
        self.assertEqual(balance(facts, [("2026-12-01", 2)], False), {"end": "2026-09-30", "cash": 25, "debt": 72, "shares": 10})

    def test_short_term_loans_are_not_counted_twice(self):
        facts = self.facts(LongTermDebtAndCapitalLeaseObligations=60, DebtCurrent=12, CommercialPaper=2)
        self.assertEqual(balance(facts, [], False)["debt"], 72)

    def test_no_figure_from_an_older_balance_or_from_half_of_the_parts(self):
        self.assertIsNone(balance(self.facts(), [], False)["debt"])  # LongTermDebt is from last year
        self.assertIsNone(balance(self.facts(LongTermDebtNoncurrent=60), [], False)["debt"])

    def test_lenders_have_no_cash_or_debt(self):
        facts = self.facts(CashAndCashEquivalentsAtCarryingValue=20, LongTermDebtNoncurrent=60, LongTermDebtCurrent=10)
        result = balance(facts, [], True)
        self.assertEqual((result["cash"], result["debt"]), (None, None))


if __name__ == "__main__":
    unittest.main()
