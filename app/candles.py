"""The candles of the stocks, for the chart and for the alerts. What does not change during the day is kept in memory."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import alpaca

NEW_YORK = ZoneInfo("America/New_York")
# interval -> (Alpaca timeframe, days of history, minutes per candle)
INTRADAY = {"15m": ("15Min", 60, 15), "1h": ("30Min", 240, 60), "4h": ("30Min", 730, 240)}
PRE_MARKET, AFTER_HOURS_END = 4 * 60, 20 * 60  # minutes of the day in New York
FIRST_DAY = datetime(2016, 1, 1, tzinfo=NEW_YORK)  # start of Alpaca's free history

history = {}  # finished days, re-read once a day so that splits get applied


def fetch(symbol, timeframe, start, end):
    params = dict(symbols=symbol, timeframe=timeframe, feed="sip", adjustment="split", limit=10000,
                  start=start.isoformat(), end=end.isoformat())
    rows = []
    while True:
        data = alpaca.get("/v2/stocks/bars", **params)
        for bar in (data["bars"] or {}).get(symbol, []):
            opened = datetime.fromisoformat(bar["t"].replace("Z", "+00:00")).astimezone(NEW_YORK)
            rows.append((opened, bar["o"], bar["h"], bar["l"], bar["c"], bar["v"]))
        if not data.get("next_page_token"):
            return rows
        params["page_token"] = data["next_page_token"]


def fetch_intraday(symbol, timeframe, start, end, today):
    # Alpaca's 10,000 limit counts 1-minute bars, so a page holds about 11 trading days whatever the timeframe.
    # Asking for the months in parallel takes seconds instead of most of a minute.
    starts = [start]
    while starts[-1] + timedelta(days=30) < end:
        starts.append(starts[-1] + timedelta(days=30))
    ends = [following - timedelta(seconds=1) for following in starts[1:]] + [end]
    with ThreadPoolExecutor(8) as pool:
        # Each month is kept, so when the limit cuts a load short the next attempt only asks for the rest.
        months = pool.map(lambda i: finished_days(today, (symbol, timeframe, len(starts), i),
                                                  lambda: fetch(symbol, timeframe, starts[i], ends[i])), range(len(starts)))
        return [row for month in months for row in month]


def finished_days(today, key, load):
    cached_on, value = history.get(key, (None, None))
    if cached_on != today:
        value = load()
        history[key] = (today, value)
    return value


def merge(rows, bucket):
    """Joins consecutive rows that share a bucket. bucket(opened) gives what identifies the candle, its epoch time, or None to skip."""
    candles = []
    for opened, o, h, l, c, v in rows:
        start = bucket(opened)
        if start is None:
            continue
        if candles and candles[-1][0] == start:
            last = candles[-1]
            candles[-1] = (start, last[1], max(last[2], h), min(last[3], l), c, last[5] + v)
        else:
            candles.append((start, o, h, l, c, v))
    return candles


def stock_candles(rows, sessions, minutes, extended):
    """Candles count from the opening bell and leave out extended hours, like TradingView's default.
    With extended, pre-market candles count from 4:00 and after-hours ones from the closing bell, so that none mixes
    two sessions, and each candle also ends with its session: "pre", None or "post"."""
    def bucket(opened):
        day = opened.date().isoformat()
        if day not in sessions:
            return None
        opening, closing = sessions[day]
        parts = [(opening, closing, None)]
        if extended:
            parts += [(PRE_MARKET, opening, "pre"), (closing, AFTER_HOURS_END, "post")]
        minute = opened.hour * 60 + opened.minute
        for start, end, session in parts:
            if start <= minute < end:
                return int(opened.timestamp()) - (minute - start) % minutes * 60, session

    candles = merge(rows, bucket)
    return [(time, *values, session) if extended else (time, *values) for (time, session), *values in candles]


def midnight_utc(day):
    return int(datetime.combine(day, time(), timezone.utc).timestamp())


def sessions_between(start, end):
    """Opening and closing minute of each trading day, which covers holidays and half days."""
    def minute(text):
        hours, minutes = text.split(":")
        return int(hours) * 60 + int(minutes)
    days = alpaca.get("/v2/calendar", host="https://paper-api.alpaca.markets",
                      start=start.date().isoformat(), end=end.date().isoformat())
    return {day["date"]: (minute(day["open"]), minute(day["close"])) for day in days}


def stock_bars(symbol, interval, extended=False):
    now = datetime.now(NEW_YORK)
    today = datetime.combine(now.date(), time(), NEW_YORK)
    available = now - timedelta(minutes=16)  # the free plan serves nothing newer than 15 minutes
    timeframe, days, minutes = INTRADAY.get(interval, ("1Day", None, None))
    start = today - timedelta(days=days) if days else FIRST_DAY

    yesterday_end = min(today - timedelta(seconds=1), available)
    if minutes:
        rows = fetch_intraday(symbol, timeframe, start, yesterday_end, today)
    else:
        rows = finished_days(today, (symbol, timeframe), lambda: fetch(symbol, timeframe, start, yesterday_end))
    if available > today:
        rows = rows + fetch(symbol, timeframe, today, available)

    if minutes:
        sessions = finished_days(today, ("calendar", days), lambda: sessions_between(start, today))
        return stock_candles(rows, sessions, minutes, extended)
    if interval == "1w":
        return merge(rows, lambda opened: midnight_utc(opened.date() - timedelta(days=opened.weekday())))
    if interval == "1M":
        return merge(rows, lambda opened: midnight_utc(opened.date().replace(day=1)))
    return merge(rows, lambda opened: midnight_utc(opened.date()))


def calendar(today):
    """Every session since the start of the history and for a year ahead."""
    return finished_days(today, "sessions", lambda: sessions_between(FIRST_DAY, today + timedelta(days=365)))
