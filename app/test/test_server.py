import json
import sys
import unittest
from datetime import date, datetime, timedelta
from http.client import RemoteDisconnected
from http.server import ThreadingHTTPServer
from itertools import count
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import alpaca
import candles as market
import server
from candles import NEW_YORK, stock_candles

SESSIONS = {"2026-11-25": (570, 960), "2026-11-27": (570, 780)}  # full day, half day


def half_hours(day):
    """30-minute rows from 04:00 to 20:00. Prices are the row number and the volume is 1."""
    first = datetime.fromisoformat(f"{day}T04:00").replace(tzinfo=NEW_YORK)
    return [(first + timedelta(minutes=30 * i), i, i + 0.5, i - 0.5, i + 0.1, 1) for i in range(32)]


def candles(day, minutes):
    found = stock_candles(half_hours(day), SESSIONS, minutes, extended=False)
    return [(datetime.fromtimestamp(c[0], NEW_YORK).strftime("%H:%M"), *c[1:]) for c in found]


class SessionCandles(unittest.TestCase):
    def test_hours_count_from_the_opening_bell(self):
        hours = candles("2026-11-25", 60)
        self.assertEqual([c[0] for c in hours], ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:30"])
        self.assertEqual(hours[0][1:], (11, 12.5, 10.5, 12.1, 2))
        self.assertEqual(hours[-1][5], 1)

    def test_four_hours(self):
        self.assertEqual([(c[0], c[5]) for c in candles("2026-11-25", 240)], [("09:30", 8), ("13:30", 5)])

    def test_half_day_stops_at_the_early_close(self):
        self.assertEqual([c[0] for c in candles("2026-11-27", 60)], ["09:30", "10:30", "11:30", "12:30"])

    def test_a_holiday_gives_no_candles(self):
        self.assertEqual(candles("2026-11-26", 60), [])


class ExtendedCandles(unittest.TestCase):
    """Each candle as (New York time, volume, session). The volume is the number of half hours it joins."""

    def extended(self, day, minutes):
        rows = half_hours(day)
        overnight = [(rows[0][0] - timedelta(minutes=30), 1, 1, 1, 1, 1), (rows[-1][0] + timedelta(minutes=30), 1, 1, 1, 1, 1)]
        found = stock_candles([overnight[0], *rows, overnight[1]], SESSIONS, minutes, extended=True)
        return [(datetime.fromtimestamp(c[0], NEW_YORK).strftime("%H:%M"), c[5], c[6]) for c in found]

    def test_full_day_by_the_hour(self):
        self.assertEqual(self.extended("2026-11-25", 60), [
            ("04:00", 2, "pre"), ("05:00", 2, "pre"), ("06:00", 2, "pre"), ("07:00", 2, "pre"), ("08:00", 2, "pre"),
            ("09:00", 1, "pre"),  # cut short by the opening bell
            ("09:30", 2, None), ("10:30", 2, None), ("11:30", 2, None), ("12:30", 2, None), ("13:30", 2, None),
            ("14:30", 2, None), ("15:30", 1, None),
            ("16:00", 2, "post"), ("17:00", 2, "post"), ("18:00", 2, "post"), ("19:00", 2, "post")])

    def test_full_day_by_four_hours(self):
        self.assertEqual(self.extended("2026-11-25", 240), [
            ("04:00", 8, "pre"), ("08:00", 3, "pre"), ("09:30", 8, None), ("13:30", 5, None), ("16:00", 8, "post")])

    def test_after_hours_start_at_the_early_close_of_a_half_day(self):
        self.assertEqual(self.extended("2026-11-27", 240), [
            ("04:00", 8, "pre"), ("08:00", 3, "pre"), ("09:30", 7, None), ("13:00", 8, "post"), ("17:00", 6, "post")])

    def test_a_holiday_gives_no_candles(self):
        self.assertEqual(self.extended("2026-11-26", 60), [])

    def test_the_regular_candles_are_the_same_with_and_without_extended_hours(self):
        for day in SESSIONS:
            for minutes in (60, 240):
                with_extended = stock_candles(half_hours(day), SESSIONS, minutes, extended=True)
                self.assertEqual([c[:6] for c in with_extended if c[6] is None],
                                 stock_candles(half_hours(day), SESSIONS, minutes, extended=False))


class AlpacaFailures(unittest.TestCase):
    def setUp(self):
        for patcher in (patch.dict(market.history, clear=True), patch("alpaca.read_keys", lambda: ("id", "secret"))):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_a_retry_after_the_limit_asks_only_for_what_is_missing(self):
        requests, answered = count(1), set()

        def get(path, start, **params):
            if next(requests) == 11:
                raise HTTPError(path, 429, "limit", {}, None)
            self.assertNotIn(start, answered)
            answered.add(start)
            return {"bars": {}}

        with patch("alpaca.get", get), patch("candles.sessions_between", lambda start, end: {}):
            with self.assertRaises(HTTPError):
                market.stock_bars("KO", "4h")
            self.assertGreater(len(answered), 10)
            market.stock_bars("KO", "4h")

    def test_a_dropped_connection_is_blamed_on_alpaca(self):
        app = ThreadingHTTPServer(("127.0.0.1", 0), type("Quiet", (server.Handler,), {"log_message": lambda *args: None}))
        self.addCleanup(app.server_close)
        self.addCleanup(app.shutdown)
        Thread(target=app.serve_forever).start()
        with patch("alpaca.urlopen", side_effect=RemoteDisconnected("no answer")) as asked:
            with self.assertRaises(HTTPError) as failure:
                urlopen(f"http://127.0.0.1:{app.server_port}/api/stocks/bars?symbol=KO&interval=1d")
        self.assertEqual(json.load(failure.exception)["error"], "alpacaDown")
        self.assertEqual(asked.call_count, 2)  # it tried twice


class Quotes(unittest.TestCase):
    def test_all_the_symbols_go_in_one_request(self):
        answer = {"KO": {"dailyBar": {"c": 70.5}, "prevDailyBar": {"c": 70}},
                  "NEW": {"dailyBar": {"c": 12}, "prevDailyBar": None},  # first day in the market
                  "OLD": None}
        with patch("alpaca.get", return_value=answer) as asked:
            self.assertEqual(server.quotes(["KO", "NEW", "OLD"]), {"KO": [70.5, 70], "NEW": [12, None]})
        asked.assert_called_once()
        self.assertEqual(asked.call_args.kwargs["symbols"], "KO,NEW,OLD")


class LastTrades(unittest.TestCase):
    def test_all_the_symbols_go_in_one_request(self):
        answer = {"trades": {"KO": {"p": 70.5, "t": "2026-12-28T20:59:59Z"}}}  # Alpaca leaves out what has no trades
        with patch("alpaca.get", return_value=answer) as asked:
            self.assertEqual(alpaca.last_trades(["KO", "NEW"]), {"KO": {"price": 70.5, "time": "2026-12-28T20:59:59Z"}})
        asked.assert_called_once()
        self.assertEqual(asked.call_args.kwargs["symbols"], "KO,NEW")


class Holidays(unittest.TestCase):
    # The sessions around the end of the year, as the official calendar has them.
    SESSIONS = {day: (570, 780 if day == "2026-12-24" else 960) for day in (
        "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-31", "2027-01-04", "2027-01-15", "2027-01-19")}

    def reopens(self, day):
        found = server.reopening(self.SESSIONS, date.fromisoformat(day))
        return found and datetime.fromtimestamp(found, NEW_YORK).strftime("%A %Y-%m-%d %H:%M")

    def test_a_weekday_without_session_says_when_it_reopens(self):
        self.assertEqual(self.reopens("2026-12-25"), "Monday 2026-12-28 09:30")
        self.assertEqual(self.reopens("2027-01-01"), "Monday 2027-01-04 09:30")
        self.assertEqual(self.reopens("2027-01-18"), "Tuesday 2027-01-19 09:30")

    def test_a_normal_day_a_half_day_and_a_weekend_say_nothing(self):
        for day in ("2026-12-23", "2026-12-24", "2026-12-26", "2026-12-27"):
            self.assertIsNone(self.reopens(day), day)

    def test_the_day_is_the_one_in_new_york(self):
        for now, closed in (("2026-12-25T04:59+00:00", False), ("2026-12-25T05:01+00:00", True), ("2026-12-26T04:59+00:00", True)):
            class Clock(datetime):
                @classmethod
                def now(cls, zone):
                    return datetime.fromisoformat(now).astimezone(zone)
            with patch("server.datetime", Clock), patch("server.calendar", lambda today: self.SESSIONS):
                self.assertEqual(bool(server.holiday()), closed, now)

    def test_a_calendar_that_fails_does_not_break_the_chart(self):
        with patch("candles.sessions_between", side_effect=RemoteDisconnected("no answer")), patch.dict(market.history, clear=True):
            self.assertIsNone(server.holiday())


if __name__ == "__main__":
    unittest.main()
