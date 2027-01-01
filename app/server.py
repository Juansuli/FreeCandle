"""Local server: the app's static files plus /api/stocks/*, which keeps the Alpaca keys out of the browser."""
import json
import re
from datetime import date, datetime, time, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

import alerts
import alpaca
import company
import drawings
import telegram
from candles import INTRADAY, NEW_YORK, calendar, finished_days, stock_bars
from problems import ALPACA_ERRORS, Refused, alpaca_problem, problem

PORT = 8765
LARGEST_BODY = 3_000_000  # bytes: all the drawings that fit, sent at once


def reopening(sessions, today):
    """When the market opens again, as epoch time, if today is a weekday and it is closed all day. If not, None."""
    if today.weekday() >= 5 or today.isoformat() in sessions:
        return None
    following = min(day for day in sessions if day > today.isoformat())
    opening = sessions[following][0]
    return int(datetime.combine(date.fromisoformat(following), time(opening // 60, opening % 60), NEW_YORK).timestamp())


def holiday():
    now = datetime.now(NEW_YORK)
    try:
        return reopening(calendar(datetime.combine(now.date(), time(), NEW_YORK)), now.date())
    except ALPACA_ERRORS:  # the chart is worth showing without this, and the company's data, which needs it too, says why
        return None


def company_data(symbol):
    now = datetime.now(NEW_YORK)
    today = datetime.combine(now.date(), time(), NEW_YORK)
    trading_days = sorted(calendar(today))
    actions = finished_days(today, (symbol, "actions"), lambda: company.corporate_actions(symbol, today.date()))
    recently = (today - timedelta(days=10)).date().isoformat()
    result = {"dividends": company.dividends(actions, trading_days),
              "sessions": [day for day in trading_days if day >= recently]}
    try:
        tickers = finished_days(today, "tickers", company.sec_tickers)
        result["reports"] = finished_days(today, (symbol, "reports"),
                                          lambda: company.reports(tickers.get(symbol.replace(".", "-")), actions))
    except company.NoContact:
        result["reportsError"] = problem("missingContact", str(alpaca.KEYS_FILE))
    except HTTPError as error:
        result["reportsError"] = problem("secError", error.code, str(alpaca.KEYS_FILE))
    except alpaca.NO_ANSWER:
        result["reportsError"] = problem("secDown")
    return result


def quotes(symbols):
    """Last and previous daily close of each symbol, the ones its chart shows. A single request whatever the number."""
    snapshots = alpaca.get("/v2/stocks/snapshots", symbols=",".join(symbols), feed="delayed_sip")
    return {symbol: [found["dailyBar"]["c"], (found.get("prevDailyBar") or {}).get("c")]
            for symbol, found in snapshots.items() if found and found.get("dailyBar")}


# (method, path) -> what to do with the body, and what to answer with. The key of Telegram goes in the body because the
# server writes the address of every request in its log.
USER_DATA = {
    ("GET", "/api/alerts"): (lambda body: None, alerts.state),
    ("POST", "/api/alerts"): (lambda body: alerts.create(body["symbol"], body["target"], body["language"]), alerts.state),
    ("POST", "/api/alerts/average"): (lambda body: alerts.create_average(body["symbol"], body["kind"], body["period"], body["language"]), alerts.state),
    ("POST", "/api/alerts/seen"): (lambda body: alerts.edit_one(body["id"], seen=True), alerts.state),
    ("DELETE", "/api/alerts"): (lambda body: alerts.remove(body["id"]), alerts.state),
    ("GET", "/api/drawings"): (lambda body: None, drawings.state),
    ("POST", "/api/drawings"): (lambda body: drawings.save(body["browser"], body["batch"], body["changes"]), drawings.state),
    ("GET", "/api/telegram"): (lambda body: None, telegram.state),
    ("POST", "/api/telegram/key"): (lambda body: telegram.save_key(body["key"]), telegram.state),
    ("POST", "/api/telegram/find"): (lambda body: {"found": telegram.find_chat()}, telegram.state),
    ("POST", "/api/telegram/chat"): (lambda body: telegram.confirm_chat(body["id"]), telegram.state),
    ("POST", "/api/telegram/enabled"): (lambda body: telegram.enable(body["enabled"] is True), telegram.state),
    ("POST", "/api/telegram/test"): (lambda body: telegram.send(alerts.MESSAGES[body["language"]]["test"]), telegram.state),
    ("DELETE", "/api/telegram"): (lambda body: telegram.remove_key(), telegram.state),
}


class Handler(SimpleHTTPRequestHandler):
    # Windows can have another type for these, and then the browser does not run them.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript"}

    def __init__(self, *args):
        super().__init__(*args, directory=str(Path(__file__).resolve().parent))

    def parse_request(self):
        """Every request has to use a name of this server: any website open in the browser can point a domain of its own to localhost."""
        if not super().parse_request():
            return False
        host = self.headers.get("Host") or ""
        local = host in [f"{name}:{self.server.server_port}" for name in ("localhost", "127.0.0.1")]
        # Tailscale Serve keeps the address the user typed. Only Tailscale gives those names, and never to this computer's localhost.
        remote = re.fullmatch(r"[a-z0-9-]+\.[a-z0-9-]+\.ts\.net", host)
        self.origin = f"{'http' if local else 'https'}://{host}"
        if not (local or remote):
            self.reply(403, problem("notFromTheApp"))
        return bool(local or remote)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        url = urlparse(self.path)
        if ("GET", url.path) in USER_DATA:
            return self.user_data()
        if url.path not in ("/api/stocks/bars", "/api/stocks/company", "/api/stocks/quotes"):
            return super().do_GET()
        wants_quotes = url.path.endswith("quotes")
        wants_bars = url.path.endswith("bars")
        query = parse_qs(url.query)
        symbol, interval = query.get("symbol", [""])[0], query.get("interval", [""])[0]
        symbols = query.get("symbols", [""])[0].split(",") if wants_quotes else [symbol]
        if not all(re.fullmatch(r"[A-Z]{1,5}(\.[A-Z])?", each) for each in symbols) or (wants_bars and interval not in (*INTRADAY, "1d", "1w", "1M")):
            return self.reply(400, problem("invalidRequest"))
        try:
            if wants_quotes:
                return self.reply(200, quotes(symbols))
            if not wants_bars:
                return self.reply(200, company_data(symbol))
            bars = stock_bars(symbol, interval, extended="extended" in query)
            if not bars:
                return self.reply(404, problem("unknownSymbol", symbol))
            self.reply(200, {"bars": bars, "last": alpaca.last_trades([symbol]).get(symbol), "reopens": holiday()})
        except ALPACA_ERRORS as error:
            answer = alpaca_problem(error)
            self.reply({"missingKeys": 503, "requestLimit": 429}.get(answer["error"], 502), answer)

    def do_POST(self):
        self.user_data()

    def do_DELETE(self):
        self.user_data()

    def user_data(self):
        """The alerts, the drawings and the Telegram settings. Each request that changes something answers with how things are now."""
        length = self.headers.get("Content-Length", "0")
        if not length.isdigit() or int(length) > LARGEST_BODY:
            return self.reply(413, problem("invalidRequest"))
        sent = self.rfile.read(int(length))  # before any refusal: closing with something unread can cut the answer
        # Any website open in the browser can also send requests to localhost.
        if self.command != "GET" and self.headers.get("Origin") != self.origin:
            return self.reply(403, problem("notFromTheApp"))
        action, state = USER_DATA.get((self.command, self.path), (None, None))
        if not action:
            return self.reply(404, problem("invalidRequest"))
        try:
            body = json.loads(sent or "{}")
            result = action(body)
            self.reply(200, {**state(), **(result or {})})
        except Refused as refusal:
            self.reply(400, refusal.answer)
        except (KeyError, TypeError, ValueError, AttributeError):  # not a body that the page sends
            self.reply(400, problem("invalidRequest"))

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # the default of 5 rejects some of the files a browser asks for at once, and the page stays blank


def misplaced_keys(folder):
    """A copy of alpaca.env inside the folder that is served, where the browser could read it. None if there is not one."""
    return next(folder.glob("*.env*"), None)


if __name__ == "__main__":
    misplaced = misplaced_keys(Path(__file__).resolve().parent)
    if misplaced:
        raise SystemExit(f"Mové este archivo a la carpeta de arriba, acá el navegador lo puede leer.\n"
                         f"Move this file to the folder above, the browser can read it here.\n{misplaced}")
    server = Server(("127.0.0.1", PORT), Handler)
    Thread(target=alerts.watch, daemon=True).start()
    print(f"Abrí http://localhost:{PORT}")
    server.serve_forever()
