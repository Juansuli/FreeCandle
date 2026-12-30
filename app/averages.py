"""Daily closes against their moving averages, for the alerts. Only finished candles count, so what is said here does not change later."""
from datetime import date, datetime, time, timedelta, timezone
from urllib.parse import urlencode
from urllib.request import Request

import alpaca
import candles

BINANCE = "https://data-api.binance.vision"
SETTLED = 30  # minutes after the close: the closing auction prints a bit later, and the free plan gives nothing newer than 15


# Aligned with their input, with None while there is not enough history. The same sums as in indicators.js.
def ema(values, length):
    if len(values) < length:
        return [None] * len(values)
    average = sum(values[:length]) / length
    result = [None] * (length - 1) + [average]
    for value in values[length:]:
        average += 2 / (length + 1) * (value - average)
        result.append(average)
    return result


def sma(values, length):
    return [sum(values[i + 1 - length:i + 1]) / length if i + 1 >= length else None for i in range(len(values))]


KINDS = {"EMA": ema, "SMA": sma}


def finished_day(is_stock):
    """The day of the last daily candle that is finished. Coins change of candle at midnight UTC."""
    if not is_stock:
        return (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
    now = datetime.now(candles.NEW_YORK)
    sessions = candles.calendar(datetime.combine(now.date(), time(), candles.NEW_YORK))

    def settled(day):
        return datetime.combine(date.fromisoformat(day), time(), candles.NEW_YORK) + timedelta(minutes=sessions[day][1] + SETTLED)
    return max(day for day in sessions if day <= now.date().isoformat() and settled(day) <= now)


def daily_closes(symbol, is_stock):
    """(day, close) of the same candles as in the chart, because an EMA depends on where it starts."""
    if is_stock:
        rows = [(bar[0], bar[4]) for bar in candles.stock_bars(symbol, "1d")]
    else:
        query = urlencode({"symbol": symbol, "interval": "1d", "limit": 1000})
        rows = [(kline[0] // 1000, float(kline[4])) for kline in alpaca.read(Request(f"{BINANCE}/api/v3/klines?{query}"))]
    return [(datetime.fromtimestamp(opened, timezone.utc).date().isoformat(), close) for opened, close in rows]


def compare(closes, kind, period, last_day):
    """Each finished candle that has an average and closed on one side of it: { day, price, average }."""
    finished = [(day, close) for day, close in closes if day <= last_day]
    values = KINDS[kind]([close for _, close in finished], period)
    return [{"day": day, "price": close, "average": value} for (day, close), value in zip(finished, values) if value not in (None, close)]
