"""Minimal Alpaca client. The keys live outside this folder because this folder is served over HTTP."""
import json
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# What urlopen raises when there is no answer at all. HTTPError is an OSError too, so catch it first.
# Before Python 3.10 the timeout while reading an answer is an OSError but not a TimeoutError.
NO_ANSWER = (OSError, HTTPException)
KEYS_FILE = Path(__file__).resolve().parent.parent / "alpaca.env"


class MissingKeys(Exception):
    pass


def setting(name):
    # Windows would read it with an encoding of its own. A wrong accent must not leave the user without the keys.
    lines = KEYS_FILE.read_text(encoding="utf-8-sig", errors="replace").splitlines() if KEYS_FILE.exists() else []
    pairs = dict(line.split("=", 1) for line in lines if "=" in line and not line.startswith("#"))
    return pairs.get(name, "").strip()


def read_keys():
    keys = [setting(name) for name in ("ALPACA_KEY_ID", "ALPACA_SECRET_KEY")]
    if not all(keys):
        raise MissingKeys(f"Faltan las claves de Alpaca. Completalas en {KEYS_FILE}")
    return keys


def get(path, host="https://data.alpaca.markets", **params):
    key, secret = read_keys()
    request = Request(f"{host}{path}?{urlencode(params)}",
                      headers={"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret})
    try:
        return read(request)
    except HTTPError:
        raise
    except NO_ANSWER:  # one retry: a long history takes dozens of requests and any can drop
        return read(request)


def last_trades(symbols):
    """Latest trade of each symbol on IEX, in real time. A single request whatever the number."""
    trades = get("/v2/stocks/trades/latest", symbols=",".join(symbols), feed="iex")["trades"]
    return {symbol: {"price": trade["p"], "time": trade["t"]} for symbol, trade in trades.items()}


def read(request):
    with urlopen(request, timeout=10) as response:
        return json.load(response)
