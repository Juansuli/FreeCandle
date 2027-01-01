import contextlib
import io
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.error import URLError
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import alerts
import fake_telegram
import server
import telegram
from fake_telegram import ANA, BLOCKED, CODE, RIGHT, SILENT
from problems import Refused

MINUTE = 60


def alert(side="below", **more):
    return {"id": "a", "symbol": "KO", "target": 100, "side": side, "language": "es", "checked": 0, "fired": None,
            "seen": False, "tries": 0, **more}


class Rule(unittest.TestCase):
    def fires(self, side, price):
        return bool(alerts.review(alert(side), price, MINUTE)["fired"])

    def test_it_fires_when_the_price_reaches_or_passes_the_target_from_the_side_where_it_was(self):
        self.assertEqual([self.fires("below", price) for price in (99.99, 100, 100.01, 250)], [False, True, True, True])
        self.assertEqual([self.fires("above", price) for price in (100.01, 100, 99.99, 1)], [False, True, True, True])

    def test_it_fires_only_once_with_the_first_price_that_crossed(self):
        fired = alerts.review(alert(), 101, MINUTE)
        self.assertEqual(fired["fired"], {"price": 101, "time": MINUTE})
        self.assertIs(alerts.review(fired, 99, 2 * MINUTE), fired)
        self.assertIs(alerts.review(fired, 105, 3 * MINUTE), fired)

    def test_a_crossing_that_nobody_was_looking_at_has_no_time(self):
        waiting = alerts.review(alert("above"), 101, MINUTE)
        self.assertEqual((waiting["checked"], waiting["fired"]), (MINUTE, None))
        self.assertEqual(alerts.review(waiting, 95, 60 * MINUTE)["fired"], {"price": 95, "time": None})
        self.assertEqual(alerts.review(waiting, 95, 2 * MINUTE)["fired"]["time"], 2 * MINUTE)


class WithFiles(unittest.TestCase):
    """The files go to a temporary folder, Telegram is the fake one, and prices holds what the sources answer."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.fake = fake_telegram.start()
        self.addCleanup(self.fake.server_close)
        self.addCleanup(self.fake.shutdown)
        self.prices = {"KO": 70, "AAPL": 250, "BTCUSDT": 90000}
        self.asked = []
        for each in (patch.object(alerts, "FILE", self.folder / "alerts.json"),
                     patch.object(telegram, "FILE", self.folder / "telegram.json"),
                     patch.object(telegram, "API", f"http://127.0.0.1:{self.fake.server_port}"),
                     patch.object(alerts, "failure", None), patch("secrets.token_hex", lambda size: CODE),
                     patch("alpaca.last_trades", self.stocks), patch("alerts.coin_prices", self.coins)):
            each.start()
            self.addCleanup(each.stop)
        telegram.candidate.clear()
        alerts.latest.clear()

    def stocks(self, symbols):
        self.asked.append(symbols)
        return {symbol: {"price": self.prices[symbol]} for symbol in symbols if symbol in self.prices}

    def coins(self, symbols):
        self.asked.append(symbols)
        return {symbol: self.prices[symbol] for symbol in symbols}

    def connect(self, key=RIGHT):
        telegram.save_key(key)
        telegram.confirm_chat(telegram.find_chat()["id"])

    def refusal(self, action, *args):
        with self.assertRaises(Refused) as refused:
            action(*args)
        return refused.exception.answer["error"]


class Looking(WithFiles):
    def test_each_source_gets_one_request(self):
        for symbol, target in (("KO", 80), ("KO", 60), ("AAPL", 300), ("BTCUSDT", 95000)):
            alerts.create(symbol, target, "es")
        self.asked.clear()
        alerts.look()
        self.assertEqual(self.asked, [["AAPL", "KO"], ["BTCUSDT"]])

    def test_without_pending_alerts_nothing_is_asked(self):
        alerts.change(lambda _: [alert(fired={"price": 101, "time": 5})])
        alerts.look()
        self.assertEqual(self.asked, [])

    def test_what_goes_off_is_kept_with_its_price_and_stays_the_same(self):
        alerts.create("KO", 80, "es")
        alerts.create("BTCUSDT", 95000, "es")
        self.prices["KO"] = 81
        alerts.look()
        coin, stock = alerts.read()
        self.assertEqual((stock["fired"]["price"], coin["fired"]), (81, None))
        self.prices["KO"] = 90
        alerts.look()
        self.assertEqual(alerts.read()[1]["fired"], stock["fired"])

    def test_a_source_that_fails_does_not_stop_the_other(self):
        alerts.create("KO", 80, "es")
        alerts.create("BTCUSDT", 95000, "es")
        self.prices["BTCUSDT"] = 96000
        with patch("alpaca.last_trades", side_effect=URLError("down")):
            alerts.look()
        self.assertEqual(alerts.state()["failure"]["error"], "alpacaDown")
        self.assertTrue(alerts.read()[0]["fired"])
        alerts.look()
        self.assertIsNone(alerts.state()["failure"])

    def test_alerts_that_cannot_be_created(self):
        self.assertEqual(self.refusal(alerts.create, "KO", 70, "es"), "alertSamePrice")
        self.assertEqual(self.refusal(alerts.create, "KO", 0, "es"), "alertNeedsPrice")
        self.assertEqual(self.refusal(alerts.create, "NEW", 5, "es"), "alertNoTrades")
        self.assertEqual(self.refusal(alerts.create, "../x", 5, "es"), "invalidRequest")
        self.assertEqual(alerts.read(), [])


class OnAverage(WithFiles):
    """The daily closes are 10, 10, 10 and what each test adds, against the SMA of 3 candles. closes and due are what the sources say."""

    def setUp(self):
        super().setUp()
        self.closes = [("2026-12-01", 10), ("2026-12-02", 10), ("2026-12-03", 13)]  # average 11
        self.due = "2026-12-03"
        self.requests = []
        for each in (patch("averages.finished_day", lambda is_stock: self.due), patch("averages.daily_closes", self.daily_closes)):
            each.start()
            self.addCleanup(each.stop)

    def daily_closes(self, symbol, is_stock):
        self.requests.append((symbol, is_stock))
        return self.closes

    def close(self, day, price):
        self.closes = [*self.closes, (day, price)]
        self.due = day

    def create(self, symbol="KO", language="es"):
        alerts.create_average(symbol, "SMA", 3, language)

    def fired(self):
        alerts.look()
        return alerts.read()[0]["fired"]

    def test_it_starts_on_the_side_of_the_last_finished_candle(self):
        self.create()
        [created] = alerts.read()
        self.assertEqual((created["side"], created["last"], created["fired"]), ("above", {"day": "2026-12-03", "price": 13, "average": 11}, None))
        self.assertNotIn("target", created)

    def test_it_goes_off_only_with_a_close_on_the_other_side_and_once(self):
        self.create()
        self.close("2026-12-04", 13)  # average 12
        self.assertIsNone(self.fired())
        self.assertEqual(alerts.read()[0]["last"]["day"], "2026-12-04")
        self.close("2026-12-07", 10)  # average 12
        with patch("time.time", lambda: 5):
            fired = self.fired()
        self.assertEqual(fired, {"day": "2026-12-07", "price": 10, "average": 12, "time": 5})
        self.close("2026-12-08", 30)
        self.close("2026-12-09", 1)
        self.assertEqual(self.fired(), fired)

    def test_from_below_it_goes_off_with_a_close_above(self):
        self.close("2026-12-04", 4)  # average 9
        self.create()
        self.assertEqual(alerts.read()[0]["side"], "below")
        self.close("2026-12-07", 20)
        self.assertEqual(self.fired()["day"], "2026-12-07")

    def test_a_close_right_on_the_average_is_not_on_the_other_side(self):
        self.close("2026-12-04", 4)
        self.create()
        self.close("2026-12-07", 8.5)  # average 8.5
        self.assertIsNone(self.fired())

    def test_of_the_candles_missed_while_it_was_off_the_first_that_crossed_counts(self):
        self.create()
        for day, price in (("2026-12-04", 14), ("2026-12-07", 5), ("2026-12-08", 30)):
            self.close(day, price)
        self.assertEqual(self.fired()["day"], "2026-12-07")

    def test_each_symbol_is_asked_once_for_each_finished_candle(self):
        self.create()
        alerts.create_average("KO", "EMA", 2, "es")
        self.create("BTCUSDT")
        self.requests.clear()
        alerts.look()
        self.assertEqual(self.requests, [])
        self.close("2026-12-04", 13)
        alerts.look()
        alerts.look()
        self.assertEqual(self.requests, [("BTCUSDT", False), ("KO", True)])
        self.assertEqual(self.asked, [])  # nor does it look at the prices of every minute

    def test_a_stock_that_did_not_trade_is_not_asked_every_minute_nor_loses_a_candle_that_comes_late(self):
        self.create()
        self.due = "2026-12-04"
        self.requests.clear()
        self.assertIsNone(self.fired())
        self.assertIsNone(self.fired())
        self.assertEqual(len(self.requests), 1)
        self.close("2026-12-04", 5)
        self.close("2026-12-07", 30)
        self.assertEqual(self.fired()["day"], "2026-12-04")

    def test_a_request_that_fails_is_tried_again_and_no_candle_is_lost(self):
        self.create()
        self.close("2026-12-04", 5)
        for broken in ("averages.finished_day", "averages.daily_closes"):
            with patch(broken, side_effect=URLError("down")):
                self.assertIsNone(self.fired())
            self.assertEqual(alerts.state()["failure"]["error"], "alpacaDown")
        self.assertEqual(self.fired()["day"], "2026-12-04")
        self.assertIsNone(alerts.state()["failure"])

    def test_a_failure_is_blamed_on_the_source_of_the_symbol(self):
        with patch("averages.daily_closes", side_effect=URLError("down")):
            self.assertEqual((self.refusal(self.create), self.refusal(self.create, "BTCUSDT")), ("alpacaDown", "binanceDown"))

    def test_a_price_alert_from_before_goes_on_working_beside_it(self):
        self.create()
        alerts.change(lambda own: [*own, alert(target=80, checked=0)])
        self.prices["KO"] = 81
        self.close("2026-12-04", 13)
        alerts.look()
        on_average, on_price = alerts.read()
        self.assertEqual((on_average["fired"], on_price["fired"]["price"]), (None, 81))

    def test_alerts_that_cannot_be_created(self):
        self.assertEqual(self.refusal(alerts.create_average, "KO", "SMA", 200, "es"), "averageNeedsHistory")
        for wrong in (("../x", "SMA", 3, "es"), ("KO", "WMA", 3, "es"), ("KO", "SMA", 0, "es"), ("KO", "SMA", "3", "es"), ("KO", "SMA", 3, "fr")):
            self.assertEqual(self.refusal(alerts.create_average, *wrong), "invalidRequest", wrong)
        self.assertEqual(alerts.read(), [])

    def test_the_message_for_telegram_in_both_languages(self):
        self.connect()
        self.create()
        self.create(language="en")
        self.close("2026-12-07", 1000.5)
        self.close("2026-12-08", 5)
        alerts.look()
        self.assertEqual([message["text"] for message in self.fake.sent], [
            "KO closed below the SMA 3. Daily candle of 12/08/2026. Close: 5.00. SMA 3: 339.50.",
            "KO cerró por debajo de la SMA 3. Vela diaria del 08/12/2026. Cierre: 5,00. SMA 3: 339,50."])
        alerts.look()
        self.assertEqual(len(self.fake.sent), 2)

    def test_the_message_has_the_decimals_of_the_chart(self):
        def said(symbol, price, average):
            fired = {"day": "2026-12-08", "price": price, "average": average, "time": 5}
            return alerts.message({"symbol": symbol, "average": {"kind": "EMA", "period": 200}, "side": "below", "language": "en", "fired": fired})
        self.assertIn("Close: 70.10. EMA 200: 69.12.", said("KO", 70.1, 69.123456))
        self.assertIn("Close: 2.1234. EMA 200: 2.1198.", said("XRPUSDT", 2.1234, 2.119812))
        self.assertIn("EMA 200: 0.000012341.", said("PEPEUSDT", 0.00001299, 0.000012341))
        self.assertIn("EMA 200: 48,000.12.", said("BTCUSDT", 48074.98, 48000.1234))


class Files(WithFiles):
    def test_a_crash_while_writing_leaves_the_file_as_it_was(self):
        alerts.create("KO", 80, "es")
        before = alerts.FILE.read_text()
        with patch("json.dump", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            alerts.create("KO", 90, "es")
        self.assertEqual(alerts.FILE.read_text(), before)
        alerts.create("KO", 90, "es")  # what the crash left does not get in the way
        self.assertEqual(len(alerts.read()), 2)

    @unittest.skipIf(sys.platform == "win32", "Windows has no Unix file permissions")
    def test_only_the_user_can_read_them(self):
        self.addCleanup(os.umask, os.umask(0))
        self.connect()
        self.assertEqual(stat.S_IMODE(telegram.FILE.stat().st_mode), 0o600)

    def test_a_file_that_cannot_be_read_is_not_written_over(self):
        alerts.FILE.write_text("[{")
        self.assertEqual(self.refusal(alerts.create, "KO", 80, "es"), "brokenFile")
        self.assertEqual(alerts.FILE.read_text(), "[{")

    def test_they_are_outside_the_folder_that_is_served(self):
        served = Path(server.__file__).resolve().parent
        for name in ("alerts", "telegram"):
            file = subprocess.run([sys.executable, "-B", "-c", f"import {name}; print({name}.FILE.resolve())"],
                                  cwd=served, capture_output=True, text=True, check=True).stdout
            self.assertNotIn(served, Path(file).parents)


class Telegram(WithFiles):
    def fire(self):
        alerts.create("KO", 80, "es")
        self.prices["KO"] = 81.5
        alerts.look()

    def test_a_right_key(self):
        telegram.save_key(f" {RIGHT}\n")
        self.assertEqual(telegram.state(), {"hasKey": True, "bot": "my_alerts_bot", "code": CODE, "chat": None, "enabled": False, "failure": None})
        found = telegram.find_chat()  # not the group, nor the stranger who copied her name
        self.assertEqual(found, {"id": ANA["id"], "name": "Ana Paz (@anapaz)"})
        self.assertFalse(telegram.active())  # not until the user confirms
        telegram.confirm_chat(found["id"])
        self.fire()
        self.assertEqual(self.fake.sent, [{"chat_id": ANA["id"], "text": "KO subió hasta 80,00. El precio es 81,50."}])
        alerts.look()
        self.assertEqual(len(self.fake.sent), 1)

    def test_only_the_chat_that_was_shown_can_be_confirmed(self):
        telegram.save_key(RIGHT)
        telegram.find_chat()
        self.assertEqual(self.refusal(telegram.confirm_chat, 5), "telegramNobody")

    def test_a_wrong_key_is_not_kept(self):
        self.assertEqual(self.refusal(telegram.save_key, "9:wrong"), "telegramWrongKey")
        self.assertEqual(self.refusal(telegram.save_key, "my key/../x"), "telegramWrongKey")
        self.assertFalse(telegram.state()["hasKey"])

    def test_the_exception_that_has_the_key_in_its_url_does_not_travel(self):
        for api in (telegram.API, "http://127.0.0.1:1"):
            with patch.object(telegram, "API", api), self.assertRaises(Refused) as refused:
                telegram.call("9:wrong-SECRET", "getMe")
            self.assertIsNone(refused.exception.__context__)

    def test_nobody_sent_the_code_yet(self):
        telegram.save_key(SILENT)
        self.assertEqual(self.refusal(telegram.find_chat), "telegramNobody")

    def test_a_blocked_bot_is_tried_three_times_and_the_alert_stays_in_the_app(self):
        self.connect(BLOCKED)
        with patch("telegram.call", wraps=telegram.call) as called:
            self.fire()
            for _ in range(5):
                alerts.look()
        self.assertEqual(called.call_count, 3)
        self.assertEqual(alerts.read()[0]["fired"]["price"], 81.5)
        self.assertEqual(telegram.state()["failure"]["error"], "telegramBlocked")

    def test_without_connection_it_is_sent_when_it_comes_back(self):
        self.connect()
        with patch.object(telegram, "API", "http://127.0.0.1:1"):
            self.fire()
        self.assertEqual((self.fake.sent, telegram.state()["failure"]["error"]), ([], "telegramDown"))
        alerts.look()
        self.assertEqual((len(self.fake.sent), telegram.state()["failure"]), (1, None))

    def test_a_slow_answer_does_not_repeat_the_message_for_ever(self):
        self.connect()
        self.fake.delay = 0.2
        with patch("telegram.urlopen", lambda request, timeout: urlopen(request, timeout=0.05)):
            self.fire()
            for _ in range(5):
                alerts.look()
        self.assertEqual(alerts.read()[0]["tries"], 0)
        self.assertEqual(telegram.state()["failure"]["error"], "telegramDown")

    def test_paused_it_sends_nothing_and_keeps_the_key(self):
        self.connect()
        telegram.enable(False)
        self.fire()
        telegram.enable(True)
        alerts.look()
        self.assertEqual((self.fake.sent, telegram.state()["hasKey"]), ([], True))

    def test_what_was_waiting_for_another_try_is_not_sent_after_a_pause(self):
        self.connect()
        with patch.object(telegram, "API", "http://127.0.0.1:1"):
            self.fire()
        telegram.enable(False)
        alerts.look()
        telegram.enable(True)
        alerts.look()
        self.assertEqual(self.fake.sent, [])

    def test_a_crossing_without_time_says_so_in_both_languages(self):
        for language, said in (("es", "no se sabe a qué hora"), ("en", "the time is unknown")):
            self.assertIn(said, alerts.message(alert(language=language, fired={"price": 101, "time": None})))
            self.assertNotIn(said, alerts.message(alert(language=language, fired={"price": 101, "time": 5})))
        self.assertEqual(alerts.MESSAGES["es"].keys(), alerts.MESSAGES["en"].keys())


class Symbols(unittest.TestCase):
    def test_short_coins_are_not_taken_for_stocks(self):
        for symbol in ("F", "KO", "AAPL", "GOOGL", "BRK.B", "USDT"):
            self.assertTrue(alerts.is_stock(symbol), symbol)
        for symbol in ("WUSDT", "SUSDC", "BTCUSDT"):
            self.assertFalse(alerts.is_stock(symbol), symbol)


class Routes(WithFiles):
    def setUp(self):
        super().setUp()
        self.app = server.Server(("127.0.0.1", 0), server.Handler)
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)
        Thread(target=self.app.serve_forever, args=(0.01,)).start()
        self.log = io.StringIO()
        logged = contextlib.redirect_stderr(self.log)
        logged.__enter__()
        self.addCleanup(logged.__exit__, None, None, None)
        self.answers = ""

    def ask(self, method, path, body=None, **headers):
        here = f"localhost:{self.app.server_port}"
        connection = HTTPConnection("127.0.0.1", self.app.server_port, timeout=10)
        sent = {"Host": here, "Origin": f"http://{here}", **headers}
        connection.request(method, path, json.dumps(body or {}), {name: value for name, value in sent.items() if value})
        answer = connection.getresponse()
        text = answer.read().decode()
        connection.close()
        self.answers += text + str(answer.headers)
        return answer.status, json.loads(text)

    def test_create_close_and_delete(self):
        status, state = self.ask("POST", "/api/alerts", {"symbol": "KO", "target": 80, "language": "es"})
        self.assertEqual((status, state["alerts"][0]["side"], state["prices"]), (200, "below", {"KO": 70}))
        which = {"id": state["alerts"][0]["id"]}
        self.assertTrue(self.ask("POST", "/api/alerts/seen", which)[1]["alerts"][0]["seen"])
        self.assertEqual(self.ask("DELETE", "/api/alerts", which)[1]["alerts"], [])

    def test_an_alert_on_an_average(self):
        closes = [("2026-12-01", 10), ("2026-12-02", 20)]
        body = {"symbol": "KO", "kind": "EMA", "period": 2, "language": "es"}
        with patch("averages.finished_day", lambda is_stock: "2026-12-02"), patch("averages.daily_closes", lambda *of: closes):
            status, state = self.ask("POST", "/api/alerts/average", body)
            self.assertEqual((status, state["alerts"][0]["average"], state["alerts"][0]["side"]), (200, {"kind": "EMA", "period": 2}, "above"))
            self.assertEqual(self.ask("POST", "/api/alerts/average", {**body, "period": 3}),
                             (400, {"error": "averageNeedsHistory", "values": ["KO", "EMA 3"]}))
            self.assertEqual(self.ask("POST", "/api/alerts/average", {**body, "period": "2"})[0], 400)
            self.assertEqual(self.ask("POST", "/api/alerts/average", body, Origin="https://evil.example")[0], 403)
        self.assertEqual(len(alerts.read()), 1)

    def test_other_websites_are_refused(self):
        body = {"symbol": "KO", "target": 80, "language": "es"}
        for headers in ({"Origin": "https://evil.example"}, {"Origin": None}, {"Origin": "null"},
                        {"Host": "evil.example", "Origin": "http://evil.example"}):
            for method, path in (("POST", "/api/alerts"), ("DELETE", "/api/telegram"), ("POST", "/api/telegram/key")):
                self.assertEqual(self.ask(method, path, body, **headers)[0], 403, (method, path, headers))
        for path in ("/api/alerts", "/", "/index.html", "/api/stocks/quotes?symbols=KO"):
            for host in ("evil.example", f"evil.example:{self.app.server_port}"):
                self.assertEqual(self.ask("GET", path, Host=host)[0], 403, (path, host))
        self.assertEqual(self.ask("GET", "/api/alerts", Origin=None)[0], 200)  # browsers do not send it in a GET
        self.assertEqual(alerts.read(), [])

    def test_works_through_tailscale(self):
        host = "my-mac.tail1234.ts.net"
        missing = {"id": "none"}
        self.assertEqual(self.ask("DELETE", "/api/alerts", missing, Host=host, Origin=f"https://{host}")[0], 200)
        self.assertEqual(self.ask("GET", "/api/alerts", Host=host, Origin=None)[0], 200)
        for origin in ("https://evil.example", "https://other.tail1234.ts.net", None):
            self.assertEqual(self.ask("DELETE", "/api/alerts", missing, Host=host, Origin=origin)[0], 403, origin)
        for fake in ("ts.net.evil.example", "a.b.ts.net.evil.example", "evil.example/a.b.ts.net"):
            self.assertEqual(self.ask("GET", "/api/alerts", Host=fake)[0], 403, fake)

    def test_a_key_file_in_the_served_folder_is_noticed(self):
        self.assertIsNone(server.misplaced_keys(self.folder))
        for name in ("alpaca.env", "alpaca.env.txt", "alpaca copy.env"):
            (self.folder / name).touch()
            self.assertEqual(server.misplaced_keys(self.folder).name, name)
            (self.folder / name).unlink()

    def test_nothing_changes_with_a_get(self):
        for path in [path for method, path in server.USER_DATA if method != "GET" and ("GET", path) not in server.USER_DATA]:
            with self.assertRaises(json.JSONDecodeError):  # the 404 page of the static files
                self.ask("GET", path)

    def test_a_body_that_the_page_does_not_send(self):
        for body in ({}, [], {"symbol": "KO", "target": "abc", "language": "es"}, {"symbol": 5, "target": 5, "language": "es"}):
            self.assertEqual(self.ask("POST", "/api/alerts", body), (400, {"error": "invalidRequest", "values": []}))

    def test_the_key_never_comes_out(self):
        for key in (RIGHT, "9:wrong-SECRET", BLOCKED):
            self.ask("POST", "/api/telegram/key", {"key": key})
            found = self.ask("POST", "/api/telegram/find")[1]
            self.ask("POST", "/api/telegram/chat", {"id": found["found"]["id"]})
            self.ask("POST", "/api/telegram/test", {"language": "es"})
            self.ask("GET", "/api/telegram")
        with patch.object(telegram, "API", "http://127.0.0.1:1"):
            self.assertEqual(self.ask("POST", "/api/telegram/test", {"language": "es"})[1]["error"], "telegramDown")
        self.assertEqual(self.ask("DELETE", "/api/telegram")[1]["hasKey"], False)
        self.assertIn("/api/telegram/key", self.log.getvalue())
        self.assertIn("my_alerts_bot", self.answers)
        self.assertNotIn("SECRET", self.log.getvalue() + self.answers)


if __name__ == "__main__":
    unittest.main()
