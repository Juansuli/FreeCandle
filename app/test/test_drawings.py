import json
import sys
import unittest
from http.client import HTTPConnection
from itertools import count
from pathlib import Path
from threading import Thread
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import drawings
import server
import test_alerts

REAL_FILE = drawings.FILE  # the tests use another one


def line(drawing_id, price=100, **more):
    return {"id": drawing_id, "kind": "trend-line", "points": [{"time": 1788566400, "price": price}, {"time": 1791331200, "price": 90.5}],
            "style": {"color": "#2962ff"}, **more}


batches = count()


def save(changes, browser="mac", batch=None):
    drawings.save(browser, batch or f"batch {next(batches)}", changes)


class WithDrawings(test_alerts.WithFiles):
    def setUp(self):
        super().setUp()
        self.file = self.folder / "drawings.json"
        patcher = patch.object(drawings, "FILE", self.file)
        patcher.start()
        self.addCleanup(patcher.stop)

    def saved(self, symbol="KO"):
        return drawings.state()["drawings"].get(symbol, [])


class Saving(WithDrawings):
    def test_two_devices_keep_what_each_one_drew(self):
        save({"KO": {"mac": line("mac")}})
        save({"KO": {"phone": line("phone")}, "BTCUSDT": {"coin": line("coin")}})
        self.assertEqual(self.saved(), [line("mac"), line("phone")])
        self.assertEqual(self.saved("BTCUSDT"), [line("coin")])

    def test_sending_it_again_does_not_duplicate_it_and_a_change_keeps_its_place(self):
        save({"KO": {"a": line("a"), "b": line("b")}})
        save({"KO": {"a": line("a", 120)}})
        save({"KO": {"a": line("a", 120)}})
        self.assertEqual(self.saved(), [line("a", 120), line("b")])

    def test_deleting_takes_away_only_that_one(self):
        save({"KO": {"a": line("a"), "b": line("b")}})
        save({"KO": {"a": None, "unknown": None}})
        self.assertEqual(self.saved(), [line("b")])
        save({"KO": {"b": None}})
        self.assertEqual(drawings.state()["drawings"], {})

    def test_devices_that_save_at_the_same_time_lose_nothing(self):
        devices = [Thread(target=lambda n=n: [save({"KO": {f"{n}-{i}": line(f"{n}-{i}")}}) for i in range(10)]) for n in range(3)]
        for device in devices:
            device.start()
        for device in devices:
            device.join()
        self.assertEqual(len(self.saved()), 30)

    def test_the_file_has_the_same_id_until_it_is_lost(self):
        self.assertIsNone(drawings.state()["id"])
        save({"KO": {"a": line("a")}})
        first = drawings.state()["id"]
        save({"KO": {"a": None}})
        self.assertEqual(drawings.state()["id"], first)
        self.file.unlink()
        save({"KO": {"a": line("a")}})
        self.assertNotIn(drawings.state()["id"], (None, first))

    def test_one_that_the_chart_could_not_show_is_refused_and_nothing_is_saved(self):
        save({"KO": {"good": line("good")}})
        before = self.file.read_bytes()
        bad = ([], "text", {}, line("other"), line("x", float("nan")), line("x", float("inf")), line("x", "100"), line("x", None),
               line("x", True), line("x", points=[]), line("x", points=[{"price": 1}]), line("x", points="ab"), line("x", kind=5),
               line("x", text="a" * drawings.LONGEST))
        for drawing in bad:
            self.assertEqual(self.refusal(save, {"KO": {"fine": line("fine"), "x": drawing}}), "badDrawing", drawing)
        self.assertEqual(self.file.read_bytes(), before)

    def test_a_batch_that_comes_again_does_not_undo_what_another_device_did_later(self):
        save({"KO": {"a": line("a"), "b": line("b")}}, "pc", "1")
        save({"KO": {"a": line("a", 120), "b": None}}, "phone", "1")
        save({"KO": {"a": line("a"), "b": line("b")}}, "pc", "1")
        self.assertEqual(self.saved(), [line("a", 120)])
        save({"KO": {"a": line("a", 130)}}, "pc", "2")
        self.assertEqual(self.saved(), [line("a", 130)])

    def test_there_is_a_limit_and_at_the_limit_they_can_still_be_changed_and_deleted(self):
        with patch.object(drawings, "MOST", 2):
            save({"KO": {"a": line("a")}, "BTCUSDT": {"b": line("b")}})
            self.assertEqual(self.refusal(save, {"KO": {"c": line("c")}}), "tooManyDrawings")
            save({"KO": {"a": line("a", 120)}})
            save({"KO": {"a": None, "c": line("c")}})
        self.assertEqual(self.saved(), [line("c")])

    def test_a_file_broken_by_hand_is_not_written_over(self):
        self.file.write_text("{broken")
        self.assertEqual(self.refusal(save, {"KO": {"a": line("a")}}), "brokenFile")
        self.assertEqual(self.file.read_text(), "{broken")


class Requests(WithDrawings):
    ask = test_alerts.Routes.ask

    def setUp(self):
        super().setUp()
        quiet = type("Quiet", (server.Handler,), {"log_message": lambda *args: None})
        self.app = server.Server(("127.0.0.1", 0), quiet)
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)
        Thread(target=self.app.serve_forever, args=(0.01,)).start()
        self.answers = ""

    def test_what_one_device_saves_reaches_the_other(self):
        status, state = self.ask("POST", "/api/drawings", {"browser": "mac", "batch": "1", "changes": {"KO": {"a": line("a")}}})
        self.assertEqual((status, state["drawings"]), (200, {"KO": [line("a")]}))
        self.assertEqual(self.ask("GET", "/api/drawings", Origin=None), (200, state))

    def test_other_websites_and_bodies_that_the_page_does_not_send_are_refused(self):
        body = {"browser": "mac", "batch": "1", "changes": {"KO": {"a": line("a")}}}
        self.assertEqual(self.ask("POST", "/api/drawings", body, Origin="https://evil.example")[0], 403)
        for wrong in ({}, {**body, "browser": None}, {**body, "batch": "a" * 41}, {"browser": "mac", "batch": "1", "changes": []}, {"browser": "mac", "batch": "1", "changes": {"KO": []}}, {"browser": "mac", "batch": "1", "changes": {"KO": None}}):
            self.assertEqual(self.ask("POST", "/api/drawings", wrong)[0], 400, wrong)
        self.assertFalse(self.file.exists())

    def test_a_body_that_is_too_large_is_not_read(self):
        for length in (server.LARGEST_BODY + 1, -1, "abc"):
            connection = HTTPConnection("127.0.0.1", self.app.server_port, timeout=10)
            connection.request("POST", "/api/drawings", headers={"Host": f"localhost:{self.app.server_port}", "Content-Length": str(length)})
            self.assertEqual(connection.getresponse().status, 413, length)
            connection.close()

    def test_the_file_is_outside_the_served_folder(self):
        self.assertFalse(REAL_FILE.is_relative_to(Path(server.__file__).resolve().parent))


if __name__ == "__main__":
    unittest.main()
