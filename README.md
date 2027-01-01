# FreeCandle

Stock and crypto charts that run on your own computer, for free.

I wanted the charts I look at every day without paying for a subscription, so I made my own. It covers NYSE and NASDAQ stocks and the crypto pairs on Binance. It is made for one person: you install it, you use your own free data key, and your drawings and alerts stay with you.

![A Bitcoin chart in FreeCandle](docs/screenshot.jpg)

## What it does

- **Charts** in candles of 15 minutes, 1 hour, 4 hours, a day, a week or a month, with extended hours if you want them.
- **Indicators:** EMA and SMA of any length, RSI, MACD, Koncorde, Bollinger bands, Stochastic, ADX, ATR, OBV, volume and doji candles.
- **Drawings:** lines, rays, horizontal lines, rulers and Fibonacci. They are saved for each symbol, and every device that opens the same FreeCandle shows the same ones.
- **Company data:** revenue, profit, margins, debt, earnings dates and dividends.
- **Alerts** when a price is reached, or when a daily candle closes across a moving average. They can also reach you on Telegram.
- Spanish and English, four themes, and a layout for phones.

## What to expect

- Stock candles are 15 minutes late. That is the limit of Alpaca's free plan. Crypto is live.
- Alerts only work while the program is running. If the computer is off or asleep, nothing can be sent.
- So far it has only been tested on a Mac. The phone layout has only been tested in a simulated phone.
- It shows information. It does not place trades and it does not tell you what to buy.

## Setup

You need [Python](https://www.python.org/downloads/) 3.9 or newer, [Node.js](https://nodejs.org/) (tested with version 26), and a free [Alpaca](https://alpaca.markets/) account for the stocks. Crypto works without an account.

1. Download the project and install the two chart libraries:

   ```bash
   git clone https://github.com/Juansuli/FreeCandle.git
   cd FreeCandle/app
   npm install
   ```

2. In the `FreeCandle` folder, not in `app`, copy `alpaca.env.example`, name the copy `alpaca.env`, and fill it in. The file explains each line. If other people have an account on the same Mac or Linux computer, `chmod 600 alpaca.env` keeps it private.

3. Start it from the `app` folder and open <http://localhost:8765>:

   ```bash
   npm start
   ```

**On Windows**, Python also needs the time zones: `pip install tzdata`.

**On a Mac**, if you installed Python from python.org, open `Install Certificates.command` in its folder inside Applications once. Without it, no stock loads.

To get alerts on Telegram, open the settings wheel and follow the steps there. It is optional.

## Your data

Your keys, your alerts, your drawings and your Telegram settings are saved in the `FreeCandle` folder, outside the part that the browser can read, and git ignores them. The watchlist and the preferences stay in your browser, which also keeps a copy of the drawings. Nothing goes through a server of mine, because there isn't one.

The browser gets the crypto prices from Binance and the typeface from Fontshare, so both see your IP address. If you turn on Telegram, your alerts go through it.

The program is meant for your own computer, and it has no login. To use it from your phone, [Tailscale](https://tailscale.com/) Serve works, but everyone in your Tailscale network can then see and change your alerts and your drawings. Never use Tailscale Funnel or anything else that opens it to the internet.

## Where the data comes from

| Data | Source |
|---|---|
| Stock prices, dividends and market hours | [Alpaca](https://alpaca.markets/) |
| Crypto prices | [Binance](https://www.binance.com/) |
| Company reports | [SEC EDGAR](https://www.sec.gov/edgar) |

Each source has its own terms, and you use them with your own account.

## Tests

```bash
cd app
npm test
```

## License

You can use, change and share FreeCandle for any noncommercial purpose, under the [PolyForm Noncommercial License 1.0.0](LICENSE).

The Koncorde indicator is the exception. It is based on the work of Blai5 and keeps its own license, CC BY-NC-SA 3.0. The details, and the other projects this one is built on, are in [THIRD-PARTY.md](THIRD-PARTY.md).

## Disclaimer

This is a personal project. It is not affiliated with TradingView, Alpaca, Binance or anyone else named here. The data can be late or wrong, and nothing in it is investment advice.
