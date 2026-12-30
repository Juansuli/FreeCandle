"""A Telegram on localhost that answers like the real one, for the cases that matter here. The key says which case it is."""
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

RIGHT, SILENT, BLOCKED = "1:right-SECRET", "2:nobody-wrote-SECRET", "3:blocked-SECRET"
ANA = {"id": 987654, "type": "private", "first_name": "Ana", "last_name": "Paz", "username": "anapaz"}
IMPOSTOR = {"id": 666, "type": "private", "first_name": "Ana", "last_name": "Paz (@anapaz)"}
CODE = "ab12cd34"
GROUP = {"id": -55, "type": "group", "title": "Family"}


class FakeTelegram(BaseHTTPRequestHandler):
    def do_POST(self):
        params = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        key, method = self.path[len("/bot"):].rsplit("/", 1)
        if key not in (RIGHT, SILENT, BLOCKED):
            return self.answer(401, description="Unauthorized")
        if method == "getMe":
            return self.answer(200, result={"id": 1, "is_bot": True, "username": "my_alerts_bot"})
        if method == "getUpdates":
            wrote = [(IMPOSTOR, "/start"), (IMPOSTOR, "/start 00000000")] + ([] if key == SILENT else [(ANA, f"/start {CODE}"), (IMPOSTOR, "/start")])
            wrote += [(GROUP, f"/start {CODE}")]
            return self.answer(200, result=[{"update_id": i, "message": {"chat": chat, "text": text}} for i, (chat, text) in enumerate(wrote)])
        if key == BLOCKED:
            return self.answer(403, description="Forbidden: bot was blocked by the user")
        self.server.sent.append(params)
        time.sleep(self.server.delay)
        self.answer(200, result={"message_id": 1})

    def answer(self, status, **data):
        body = json.dumps({"ok": status == 200, **data}).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def start(port=0):
    """sent keeps the messages that arrived."""
    fake = ThreadingHTTPServer(("127.0.0.1", port), FakeTelegram)
    fake.sent = []
    fake.handle_error = lambda *request: None  # a client that did not wait
    fake.delay = 0  # seconds before it answers to a message
    Thread(target=fake.serve_forever, args=(0.01,), daemon=True).start()
    return fake
