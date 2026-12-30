import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import averages
from candles import NEW_YORK

FULL, HALF = (570, 960), (570, 780)
# Around Thanksgiving, as the official calendar has it. The 26th is the holiday, and the 28th and 29th the weekend.
SESSIONS = {"2026-11-24": FULL, "2026-11-25": FULL, "2026-11-27": HALF, "2026-11-30": FULL}


class Averages(unittest.TestCase):
    def test_they_match_the_reference_of_the_chart(self):
        closes = [row[3] for row in json.loads((HERE / "invented-candles.json").read_text())]
        expected = json.loads((HERE / "expected.json").read_text())
        for name, found in (("ema20", averages.ema(closes, 20)), ("ema200", averages.ema(closes, 200)), ("sma20", averages.sma(closes, 20))):
            self.assertEqual(len(found), len(expected[name]))
            for value, wanted in zip(found, expected[name]):
                self.assertEqual(value is None, wanted is None, name)
                if wanted is not None:
                    self.assertAlmostEqual(value, wanted, delta=1e-7 * wanted)

    def test_without_enough_history_there_is_no_average(self):
        self.assertEqual((averages.ema([1, 2], 3), averages.sma([1, 2], 3)), ([None, None], [None, None]))

    def test_the_candle_that_is_not_finished_does_not_count(self):
        closes = [("2026-11-24", 10), ("2026-11-25", 20), ("2026-11-27", 60)]
        self.assertEqual(averages.compare(closes, "SMA", 2, "2026-11-25"), [{"day": "2026-11-25", "price": 20, "average": 15}])

    def test_a_close_right_on_the_average_is_on_neither_side(self):
        self.assertEqual(averages.compare([("2026-11-24", 10), ("2026-11-25", 10)], "SMA", 2, "2026-11-25"), [])


class FinishedDay(unittest.TestCase):
    def finished(self, now, is_stock=True):
        class Clock(datetime):
            @classmethod
            def now(cls, zone):
                return datetime.fromisoformat(now).replace(tzinfo=NEW_YORK if is_stock else timezone.utc)
        with patch("averages.datetime", Clock), patch("candles.calendar", lambda today: SESSIONS):
            return averages.finished_day(is_stock)

    def test_a_stock_waits_half_an_hour_after_the_close(self):
        self.assertEqual(self.finished("2026-11-25T16:29"), "2026-11-24")
        self.assertEqual(self.finished("2026-11-25T16:30"), "2026-11-25")

    def test_a_half_day_ends_earlier(self):
        self.assertEqual(self.finished("2026-11-27T13:29"), "2026-11-25")
        self.assertEqual(self.finished("2026-11-27T13:30"), "2026-11-27")

    def test_holidays_and_weekends_have_no_candle(self):
        self.assertEqual(self.finished("2026-11-26T20:00"), "2026-11-25")
        self.assertEqual(self.finished("2026-11-29T20:00"), "2026-11-27")

    def test_a_coin_finishes_every_day_at_midnight_utc(self):
        self.assertEqual(self.finished("2026-11-29T00:00", is_stock=False), "2026-11-28")
        self.assertEqual(self.finished("2026-11-28T23:59", is_stock=False), "2026-11-27")


if __name__ == "__main__":
    unittest.main()
