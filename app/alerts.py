"""Price alerts. The server looks at the prices once a minute, with the page open or not, and marks the ones that went off.

The alerts on an average look at finished daily candles instead: a couple of requests a day for each stock, and a candle that
closed while the program was off is looked at when it comes back."""
import json
import re
import time
import traceback
import uuid
from math import floor, isfinite, log10
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request

import alpaca
import averages
import private_files
import telegram
from problems import ALPACA_ERRORS, Refused, alpaca_problem, problem

FILE = alpaca.KEYS_FILE.with_name("alerts.json")
EVERY = 60  # seconds between two looks
WATCHED_GAP = 3 * EVERY  # with more than this between two looks, nobody was watching
TELEGRAM_TRIES = 3

lock = Lock()
latest = {}  # symbol -> last price seen
failure = None  # of the last look at the prices

is_stock = re.compile(r"(?![A-Z]USD[TC]$)[A-Z]{1,5}(\.[A-Z])?").fullmatch  # the same rule as in app.js
is_coin = re.compile(r"[A-Z0-9]{5,20}").fullmatch

# The messages for Telegram. Unlike the rest of the texts they are here, because they go out without the page.
MESSAGES = {
    "es": {"below": "{symbol} subió hasta {target}.", "above": "{symbol} bajó hasta {target}.", "now": "El precio es {price}.",
           "missed": "Pasó mientras no se estaban mirando los precios, así que no se sabe a qué hora.",
           "closedAbove": "{symbol} cerró por encima de la {average}.", "closedBelow": "{symbol} cerró por debajo de la {average}.",
           "candle": "Vela diaria del {day}. Cierre: {price}. {average}: {value}.", "day": "{2}/{1}/{0}",
           "test": "Mensaje de prueba. Las alertas van a llegar a este chat."},
    "en": {"below": "{symbol} rose to {target}.", "above": "{symbol} fell to {target}.", "now": "The price is {price}.",
           "missed": "It happened while the prices were not being checked, so the time is unknown.",
           "closedAbove": "{symbol} closed above the {average}.", "closedBelow": "{symbol} closed below the {average}.",
           "candle": "Daily candle of {day}. Close: {price}. {average}: {value}.", "day": "{1}/{2}/{0}",
           "test": "Test message. The alerts will arrive in this chat."},
}


def side_of(price, target):
    """Where the price is: "below" or "above" the target, or None right on it."""
    return "below" if price < target else "above" if price > target else None


def review(alert, price, now):
    """The alert after looking at a price. It goes off once, when the price is at the target or past it.
    The time of fired is None if nobody was looking when it crossed: the server was closed, offline or asleep."""
    if alert["fired"]:
        return alert
    looked = {**alert, "checked": now}
    if side_of(price, alert["target"]) == alert["side"]:
        return looked
    missed = now - alert["checked"] > WATCHED_GAP
    return {**looked, "fired": {"price": price, "time": None if missed else now}}


def closing_side(candle):
    return side_of(candle["price"], candle["average"])


def review_closes(alert, found, asked, now):
    """A waiting alert after looking at the finished candles. It goes off with the first one that closed on the other side.
    asked is the day of the last candle that was due. It can be newer than the last one that came, if the stock did not trade."""
    fresh = [candle for candle in found if candle["day"] > alert["last"]["day"]]
    crossed = next((candle for candle in fresh if closing_side(candle) != alert["side"]), None)
    last = fresh[-1] if fresh else alert["last"]
    return {**alert, "asked": asked, "last": last, "fired": crossed and {**crossed, "time": now}}


def read():
    return private_files.read(FILE, [])


def change(edit):
    """Replaces the list with edit(list), without another request or the checks getting in between."""
    with lock:
        edited = edit(read())
        private_files.write(FILE, edited)
        return edited


def state():
    return {"alerts": read(), "prices": dict(latest), "failure": failure}


def coin_prices(symbols):
    query = urlencode({"symbols": json.dumps(symbols, separators=(",", ":"))})
    return {each["symbol"]: float(each["price"]) for each in alpaca.read(Request(f"{averages.BINANCE}/api/v3/ticker/price?{query}"))}


def latest_prices(symbols):
    """The price of each symbol and the last problem, or None. One request for all the stocks and another for the coins."""
    prices, trouble = {}, None
    stocks = [symbol for symbol in symbols if is_stock(symbol)]
    coins = [symbol for symbol in symbols if not is_stock(symbol)]
    if stocks:
        try:
            prices.update({symbol: trade["price"] for symbol, trade in alpaca.last_trades(stocks).items()})
        except ALPACA_ERRORS as error:
            trouble = alpaca_problem(error)
    if coins:
        try:
            prices.update(coin_prices(coins))
        except HTTPError as error:
            trouble = problem("binanceError", error.code)
        except alpaca.NO_ANSWER:
            trouble = problem("binanceDown")
    latest.update(prices)
    return prices, trouble


def create(symbol, target, language):
    if not (is_stock(symbol) or is_coin(symbol)) or language not in MESSAGES:
        raise Refused(problem("invalidRequest"))
    target = float(target)
    if not (isfinite(target) and target > 0):
        raise Refused(problem("alertNeedsPrice"))
    # The candles of stocks are 15 minutes late. The side has to come from the same prices that will be looked at.
    prices, trouble = latest_prices([symbol])
    if trouble:
        raise Refused(trouble)
    if symbol not in prices:
        raise Refused(problem("alertNoTrades", symbol))
    side = side_of(prices[symbol], target)
    if not side:
        raise Refused(problem("alertSamePrice", symbol, written(target, language)))
    alert = {"id": uuid.uuid4().hex, "symbol": symbol, "target": target, "side": side, "language": language,
             "checked": time.time(), "fired": None, "seen": False, "tries": 0}
    change(lambda alerts: [alert, *alerts])


def closes_problem(symbol, error):
    if is_stock(symbol):
        return alpaca_problem(error)
    return problem("binanceError", error.code) if isinstance(error, HTTPError) else problem("binanceDown")


def create_average(symbol, kind, period, language):
    if not (is_stock(symbol) or is_coin(symbol)) or language not in MESSAGES or kind not in averages.KINDS or type(period) is not int or period < 1:
        raise Refused(problem("invalidRequest"))
    stock = bool(is_stock(symbol))
    try:
        due = averages.finished_day(stock)
        found = averages.compare(averages.daily_closes(symbol, stock), kind, period, due)
    except ALPACA_ERRORS as error:
        raise Refused(closes_problem(symbol, error)) from None
    if not found:
        raise Refused(problem("averageNeedsHistory", symbol, f"{kind} {period}"))
    alert = {"id": uuid.uuid4().hex, "symbol": symbol, "average": {"kind": kind, "period": period}, "side": closing_side(found[-1]),
             "language": language, "last": found[-1], "asked": due, "fired": None, "seen": False, "tries": 0}
    change(lambda alerts: [alert, *alerts])


def remove(alert_id):
    change(lambda alerts: [alert for alert in alerts if alert["id"] != alert_id])


def edit_one(alert_id, **changes):
    change(lambda alerts: [{**alert, **changes} if alert["id"] == alert_id else alert for alert in alerts])


def written(price, language, digits=8):
    text = f"{price:,.{digits}f}".rstrip("0")
    whole, decimals = text.split(".")
    text = f"{whole}.{decimals:0<2}"
    return text.translate(str.maketrans(",.", ".,")) if language == "es" else text


def message(alert):
    texts, language, fired = MESSAGES[alert["language"]], alert["language"], alert["fired"]
    if "average" in alert:
        # An average has endless decimals. These are the ones of the chart, as in precisionOf() of format.js.
        digits = 2 if is_stock(alert["symbol"]) and fired["price"] >= 1 else max(2, 4 - floor(log10(fired["price"])))
        text = f"{texts['closedAbove' if alert['side'] == 'below' else 'closedBelow']} {texts['candle']}"
        return text.format(symbol=alert["symbol"], average="{kind} {period}".format(**alert["average"]), price=written(fired["price"], language),
                           value=written(fired["average"], language, digits), day=texts["day"].format(*fired["day"].split("-")))
    parts = [texts[alert["side"]], texts["now"]] + ([texts["missed"]] if fired["time"] is None else [])
    return " ".join(parts).format(symbol=alert["symbol"], target=written(alert["target"], language), price=written(fired["price"], language))


def due_closes(waiting):
    """The daily closes of the symbols that have a finished candle nobody looked at, the day of that candle, and the last problem, or None."""
    closes, trouble = {}, None
    for symbol in sorted({alert["symbol"] for alert in waiting}):
        stock = bool(is_stock(symbol))
        try:
            due = averages.finished_day(stock)
            if any(alert["asked"] < due for alert in waiting if alert["symbol"] == symbol):
                closes[symbol] = averages.daily_closes(symbol, stock), due
        except ALPACA_ERRORS as error:
            trouble = closes_problem(symbol, error)
    return closes, trouble


def look_at_closes(waiting):
    closes, trouble = due_closes(waiting)
    now, tries = time.time(), TELEGRAM_TRIES if telegram.active() else 0

    def after(alert):
        if "average" not in alert or alert["fired"] or alert["symbol"] not in closes:
            return alert
        found, due = closes[alert["symbol"]]
        looked = review_closes(alert, averages.compare(found, **alert["average"], last_day=due), due, now)
        return {**looked, "tries": tries} if looked["fired"] else looked

    if closes:
        change(lambda alerts: [after(alert) for alert in alerts])
    return trouble


def look():
    """One look at the prices. What goes off is saved before anything else, so that it never goes off twice."""
    global failure
    waiting = [alert for alert in read() if not alert["fired"]]
    symbols = sorted({alert["symbol"] for alert in waiting if "average" not in alert})
    trouble = None
    if symbols:
        prices, trouble = latest_prices(symbols)
        now, tries = time.time(), TELEGRAM_TRIES if telegram.active() else 0

        def after(alert):
            looked = review(alert, prices[alert["symbol"]], now) if alert["symbol"] in prices and "average" not in alert else alert
            return {**looked, "tries": tries} if looked["fired"] and not alert["fired"] else looked

        change(lambda alerts: [after(alert) for alert in alerts])
    failure = look_at_closes([alert for alert in waiting if "average" in alert]) or trouble
    send_pending()


def send_pending():
    """Sends by Telegram what went off. A message that fails is tried again on the next looks, a limited number of times."""
    for alert in read():
        if not alert["tries"]:
            continue
        left = 0
        if telegram.active():  # paused or removed meanwhile, it is not sent later
            try:
                telegram.send(message(alert))
            except Refused:
                left = alert["tries"] - 1
        edit_one(alert["id"], tries=left)


def watch():
    global failure
    while True:
        try:
            look()
        except Refused as refusal:  # the file cannot be read or written
            failure = refusal.answer
        except Exception:  # whatever it was, the next look has to happen
            traceback.print_exc()
        time.sleep(EVERY)
