"""Checks what a free Alpaca account really gives access to. Run: python3 alpaca_check.py"""
import sys
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError

from alpaca import MissingKeys, get, read_keys

SYMBOL = "AAPL"


def bars(feed, timeframe, days):
    now = datetime.now(timezone.utc)
    # The free plan only serves consolidated (SIP) data older than 15 minutes.
    window = {"start": now - timedelta(days=days), "end": now - timedelta(minutes=16)}
    window = {name: moment.strftime("%Y-%m-%dT%H:%M:%SZ") for name, moment in window.items()}
    data = get("/v2/stocks/bars", symbols=SYMBOL, timeframe=timeframe, feed=feed,
               adjustment="split", limit=10000, **window)
    return data["bars"][SYMBOL]


def check(title, run):
    try:
        print(f"OK     {title}: {run()}")
        return True
    except HTTPError as error:
        if error.code == 401:
            sys.exit("Alpaca rechazó las claves. Revisá que estén completas y sean de la misma cuenta.")
        print(f"FALLA  {title}: Alpaca respondió {error.code}: {error.read().decode()[:200]}")
    except URLError as error:
        sys.exit(f"No se pudo conectar con Alpaca: {error.reason}")
    except (KeyError, IndexError):
        print(f"FALLA  {title}: respondió sin datos")
    return False


def full_market_volume():
    full = {bar["t"]: bar["v"] for bar in bars("sip", "1Day", 10)}
    iex = {bar["t"]: bar["v"] for bar in bars("iex", "1Day", 10)}
    day = max(full.keys() & iex.keys(), default=None)
    if day is None:
        raise KeyError
    return f"{day[:10]}, {full[day]:,} acciones en todo el mercado, {iex[day]:,} en IEX ({iex[day] / full[day]:.1%})"


def last_intraday_bar():
    last = bars("sip", "15Min", 7)[-1]
    return f"última vela de 15 min: {last['t']} UTC, cierre {last['c']}"


def dividends():
    data = get("/v1/corporate-actions", symbols=SYMBOL, types="cash_dividend", start="2024-01-01", limit=1000)
    found = data["corporate_actions"]["cash_dividends"]
    return f"{len(found)} desde 2024, último {found[-1]['ex_date']} por {found[-1]['rate']} USD"


def last_price():
    trade = get("/v2/stocks/trades/latest", symbols=SYMBOL, feed="iex")["trades"][SYMBOL]
    return f"{trade['p']} USD a las {trade['t'][:19]} UTC"


if __name__ == "__main__":
    try:
        read_keys()
    except MissingKeys as error:
        sys.exit(str(error))
    daily = check("Volumen de todo el mercado", lambda: full_market_volume())
    intraday = check("Velas intradía de todo el mercado", lambda: last_intraday_bar())
    check("Dividendos", lambda: dividends())
    check("Último precio (solo IEX)", lambda: last_price())
    print()
    print("Koncorde en acciones es viable." if daily and intraday else "Koncorde en acciones NO es viable con esta cuenta.")
