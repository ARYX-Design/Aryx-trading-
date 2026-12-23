# Aryx — Trading Bot Landing Page

A professional, responsive landing page for **Aryx**, an automated trading bot for
**crypto, stocks, and precious metals** with institutional-grade indicators.

> **Live dashboard:** `app.html` streams **real market data** for crypto (BTC, ETH, SOL)
> and gold (PAXG) from Binance's free public REST + WebSocket API, computing RSI, MACD,
> Bollinger Bands, EMA, and VWAP on live candles. Stocks are simulated, and any symbol
> falls back to simulation automatically if the live feed is blocked — shown by a
> **LIVE / SIM** badge.

## Highlights

- **Animated live-chart hero** — a canvas candlestick chart with a rotating buy/sell
  signal ticker and live price/percent updates.
- **Multi-market positioning** — dedicated sections for crypto, stocks/ETFs, and metals.
- **Indicators showcase** — trend, momentum, volatility, and volume indicators
  (RSI, MACD, Bollinger, VWAP, Ichimoku, ATR sizing, and more).
- **Full marketing funnel** — how-it-works, features, pricing, testimonials, FAQ, and CTA.
- **Polished dark fintech design** — gradient accents, glassmorphism, count-up stats,
  and scroll-reveal animations.
- **Fully responsive** with a mobile menu, and respects `prefers-reduced-motion`.

## Accounts, email verification & 7-day trial

Real auth runs on **Vercel serverless functions + Neon Postgres**:

- **Sign up** with name / email / password → account created, 7-day trial window set.
- A **6-digit code** is generated and emailed (via Resend). Enter it to **verify** and
  activate the trial.
- **Login** issues a signed, HttpOnly session cookie.
- The **dashboard** checks the session and shows a live **trial countdown**; when the
  trial ends it's gated behind an upgrade overlay.
- Passwords are hashed with scrypt; codes are stored hashed and expire in 15 minutes.

> **Login works with or without a backend.** If the `/api` backend is deployed, auth uses
> Neon + email codes + a session cookie. If it isn't (plain static deploy, or opening the
> files directly), the **same** signup → 6-digit code → verify → 7-day trial → login flow
> runs fully in the browser (stored in `localStorage`). No configuration needed to try it.
> The dashboard requires login; the **"Watch the live demo"** button opens it as a public
> guest via `app.html?demo=1`.

## Structure

```
index.html          Landing page + auth modal
app.html            Trading dashboard (live chart + indicators)
css/                styles.css (site) · app.css (dashboard)
js/                 main.js (landing) · auth.js (auth client) · app.js (dashboard)
                    signal-core.js (Signal Core v3 + three signals + trade levels, shared by app.html and the server)
                    mover-core.js (Early Movers / Gems: real liquidity, traps, crash risk, score)
                    indicator-record.js (how often each indicator was right, measured; shown on the cards)
                    fx.js (€/$ display currency: live EUR/USDT rate + header switch)
                    scorecard.js (the Scorecard tab) · scorecard-past.json (its 12-month check, a fixed snapshot)
api/                Vercel serverless functions
  init.js           One-time DB setup
  alerts.js         Signal email alerts: per-user coin list, the once-a-day cron run and the
                    15-minute stop-loss check
  scorecard.js      The signal scorecard: read the record, or ?run=1 to look for new signals
  auth/             signup · verify · resend · login · logout · me
  feed/[name].js    One function for all market-data feeds: /api/feed/fred · stocks ·
                    world · metals · market (old /api/<name> paths are rewritten to it)
  _lib/             db (Neon; creates the schema on first use) · schema · util (crypto/session) ·
                    email (Resend) · signal (daily signal
                    on closed Binance candles) · alert-email (the alert email) · score (how a signal is
                    scored) · scorecard-job (records and settles them) · top-coins.json (fallback coin list)
  _lib/feeds/       the feed handlers (FRED, stocks, GDELT world news, metals, Twelve Data)
db/schema.sql       Database schema
vercel.json         Static hosting + security/cache headers + the daily alerts cron
```

> **Vercel Hobby plan:** at most 12 serverless functions per deployment. The data feeds share one
> dynamic function (`api/feed/[name].js`) so the project stays at 10 — add new feeds as modules in
> `api/_lib/feeds/` rather than new files directly under `api/`.

## Deploy to Vercel + Neon

1. **Create a Neon database** at [neon.tech](https://neon.tech) and copy the **pooled**
   connection string.
2. **Import this repo** at [vercel.com/new](https://vercel.com/new) (Framework preset:
   *Other*; no build command — static + serverless is auto-detected).
3. **Set env vars** in Vercel → Settings → Environment Variables (see `.env.example`):
   `DATABASE_URL`, `SESSION_SECRET`, `INIT_SECRET`, and optionally `RESEND_API_KEY` +
   `EMAIL_FROM`.
4. **Deploy.** The tables are created automatically the first time the app touches the
   database. (`https://YOUR-APP.vercel.app/api/init?secret=YOUR_INIT_SECRET` or running
   `db/schema.sql` in the Neon SQL editor still work if you prefer to do it up front.)
5. Open the site, click **Start free trial**, and complete signup → verification.

**Email:** with `RESEND_API_KEY` + `EMAIL_FROM` set, codes are emailed. Without them, the
app runs in **DEV mode** and shows the code in the verification dialog so you can test
end-to-end before wiring up a domain.

**Signal alerts:** need the database and Resend (`RESEND_API_KEY` + `EMAIL_FROM`). A Resend
account without its own verified domain only delivers to the address that owns the account.
Optional: `CRON_SECRET` (any long random string) locks `/api/alerts?cron=1` to Vercel's
scheduler; without it, runs are throttled to one per 15 minutes and still only email on a real
change. `APP_URL` overrides the link used in emails. The cron (`vercel.json`) runs once a day
after the 00:00 UTC daily close; `api/alerts.js` runs in `fra1` so Binance data isn't geo-blocked.
The stop-loss check (`/api/alerts?stops=1`) is called every 15 minutes by the GitHub Actions workflow
`.github/workflows/stop-alerts.yml` (Hobby crons are daily only). It needs no secret: it runs at most once per
4 minutes and only emails on a real event. Set the repo variable `ARYX_APP_URL` if the site isn't on the
default domain. **GitHub only runs schedules from the repository's default branch, so `main` must be the default
branch (Settings → General → Default branch); otherwise this check never runs.** GitHub pauses scheduled workflows after 60 days without commits — re-enable it in the
Actions tab if that happens.

**Scorecard:** needs only the database. `/api/scorecard?run=1` records new signals and settles old ones, at most once per
50 minutes. It is called by a daily Vercel cron, by the Scorecard page when the record is over an hour old, and by the same
GitHub workflow. One run a day is enough for a complete record. Preview deployments share the live database, so they can
read the record but never write to it.

## Run locally

Static preview (charts + demo, no auth):

```bash
python3 -m http.server 8000   # http://localhost:8000
```

Full stack (auth + trial) with the Vercel CLI:

```bash
npm install
npx vercel dev                # provide DATABASE_URL etc. via a .env file
```

## Live market data

The dashboard streams **real** market data and computes RSI, MACD, Bollinger Bands, EMA,
and VWAP on live candles:

- **Crypto** (BTC, ETH, SOL) — Binance public REST + WebSocket (live, no key needed).
- **Metals** (gold XAU/USD, silver XAG/USD) and **stocks** (AAPL, NVDA) — Twelve Data via
  the `/api/feed/market` serverless proxy (set `TWELVEDATA_API_KEY`), polled every 20–30s.

- **Traditional markets** (Macro tab) — S&P 500, Nasdaq, VIX, US dollar, 10Y and gold/silver. Intraday via
  Twelve Data when `TWELVEDATA_API_KEY` is set; otherwise each tile falls back to end-of-day FRED data
  (SP500, NASDAQCOM, VIXCLS, DTWEXBGS, DGS10) and the metals feed, so the section works with no key.
  The Macro tab auto-refreshes every 5 minutes while open.
- **Early Movers** — DEX tokens rising over both 6 and 24 hours, found through DexScreener (boosts, new and
  updated listings, ads, takeovers, exchange and ticker searches) and GeckoTerminal trending pools, plus every
  usable token met in earlier scans. Re-scans every 5 minutes while the tab is open.
- **💎 Early Gems** (mode inside Early Movers) — the same scan narrowed to tokens 6 hours to 2 weeks old with a
  $30K–$10M market cap.
- **How Movers and Gems are scored** (`js/mover-core.js`, one file for the app and the tests)
  - *Liquidity is counted on the money side only.* DEX sites add both sides of a pool, so a scammer can pair
    worthless tokens with a few dollars and show millions. About a third of the tokens the scan meets are such traps.
  - *Left out:* fake liquidity, almost no sells against many buys, copies of bigger tokens (same ticker, under a
    fifth of the market cap), stablecoins, wrapped coins and tokenized stocks, tokens under 6 hours old, pools too
    thin to sell into. The page shows how many of each.
  - *Score* = room to run (chance of touching +50% within 24h) × (1 − crash risk / 15%). Crash risk is the chance of
    losing half within 24h. Tokens that already doubled in a day carry a minimum risk (measured: 15 in 100 halved,
    40 or more once they tripled). Tokens at high crash risk score 0 and are hidden behind a link.
  - *Measured* on 21,000 hourly readings of 86 tokens (28 Oct – 22 Dec 2026), always on tokens the formula had not
    seen. Halved within a day, per 100 readings: low risk 2, medium 7, high 28, extreme 38. Top fifth of the list,
    previous scoring → this one: Movers halved 9 → 3 and touched +50% 22 → 29; Gems 17 → 5 and 34 → 30.
  - *Limits:* direction is not predictable (about half were higher a day later at every score, the typical pick
    slightly lower). Only tokens still trading in December could be sampled, so real crash rates are higher.
    Holder concentration and unlocked liquidity halve the score as a precaution; there is no history to test them on.
- **🤖 Auto-Bot — trades the Terminal signal** (paper wallet, no real funds) — a virtual wallet (default
  $10,000, set your own on Reset) that auto-trades Signal Core v3 on real Binance candles: buy when the daily trend
  is up (on 15m/1h/4h, not while price is already stretched), hold while the trend consensus stays up, sell to cash on HOLD/SELL (long-only), 0.1% fee per side, optional
  stop-loss/take-profit, signals read on closed candles only. "🤖 Auto-trade this signal" in the Terminal
  points the bot at the coin and timeframe on screen. The leaderboard replays every strategy on up to 1,000
  candles and compares it with buy-and-hold. Runs in the browser while Aryx is open; state in localStorage.
- **🔔 Signal alerts by email — trade it yourself** — "🔔 Email me when it changes" in the Terminal (any
  Binance USDT coin, up to 10 per account; needs an email account). Once a day after the 00:00 UTC close the
  server computes each coin's daily signal with the same `js/signal-core.js` the Terminal runs, on closed
  candles, and emails you only when the call changes (BUY / SELL / HOLD): what to do by hand, the exit
  line, the 3× daily ATR safety stop to place as a stop-loss order, and the targets with the share of past
  BUY signals that reached them. Confirmation email on subscribe, "Send test" and Remove in **My alerts**,
  one-click stop link in every email. No exchange keys, no orders — you place every trade yourself.
  **Stop-loss alerts:** while a coin is on BUY, the server checks the price about every 15 minutes and
  emails once if it trades down to the safety stop from your BUY email ("🛑 stop hit — check your exchange
  or sell"), and at most once a day if it is below the exit line before the daily close ("⚠️ a close below
  $X ends the BUY"). My alerts shows each coin's stop.
- **🎯 Take-profit & stop — measured, not guessed** — replayed on the signal's own trades (11 coins; daily
  2018–2026, 4h from 2022, 1h from 2023; 0.1% fees). The best stop is the signal's own exit: no fixed-%,
  ATR, trailing or chart-structure stop beat it (average loser ≈ −5%). Take-profits cut the winners that pay
  for a ~30% win rate (selling all at a target: daily +65%/yr → +9%/yr; the old structure bracket +7%/yr).
  So the Terminal shows the **exit line** (the exact close where the trend consensus flips, found by
  re-running the engine on a hypothetical close), a **safety stop** at 3× daily ATR for crashes between
  closes, and **targets with the share of past signals that reached them** (60/35/15%). With no trend it
  shows the BUY/SELL trigger closes instead. The Auto-Bot uses the same exits (safety stop + no take-profit
  by default; optional half/all at Target 2 or fixed %), and its backtest applies them.
  **Spot / Futures switch** on the levels card (Spot is the default): on a SELL, Spot shows no short
  targets — just the close that turns it BUY and the close that ends the SELL; Futures shows the short
  trade (targets below, exit and safety stop above). Chart labels are spread so they never overlap.
- **€ / $ currency switch** — header toggle, remembered per browser. Converts every crypto, gold/silver
  and bot price at the live EUR/USDT rate (Binance, then Frankfurter as fallback; refreshed every 15 min).
  Display only: trades, the bot wallet and alert emails stay in USDT. US macro data (Fed liquidity,
  stablecoin supply, stock-index levels) stays in USD.
- **🎯 Signal Core v3** (Terminal) — rebuilt from a bar-by-bar replay of the engine on real Binance candles
  (12 major coins; daily 2018–2026, 4h from 2022, 1h from 2023, 15m from 2025). Findings it is built on:
  the previous composite was right 47–49% of the time on every timeframe (below a coin flip); on daily
  candles trend-following rules have a real edge (portfolio t≈3.3) while "fade" votes (RSI midline,
  Bollinger half, MFI/Stochastic extremes) lose; on 15m/1h/4h the chart's own fast signals have no edge and
  only the daily trend does. So:
  - **Direction** = consensus of seven trend votes (EMA 12/26, price vs EMA50, 20-candle momentum, price vs
    20-candle average, 20-candle breakout state, MFI > 50, Chaikin flow); net ≥ 4 of 7 for BUY/SELL. On
    intraday charts the votes are read from the **daily candles** (last closed day).
  - **Entry timing** = the Entry signal (see "Three signals" below). On 15m/1h/4h a **BUY is only called when it is on**;
    the rest of an uptrend shows HOLD. SELL = daily downtrend, unless price is already stretched down (WAIT).
  - A **track-record card** shows how the same read did on the loaded candles (hit rate, average move,
    edge vs a same-mix coin flip). The Signal Lab's adaptive blend was removed: it did not hold up out of sample.
  - Stochastic now uses true highs/lows; Binance falls back to its public mirror where the main API is refused.
- **🚦 Three signals: Trend, Early, Entry** (Signal Core v3.2, December 2026) — the Terminal opens with one line on what to
  do now and three cards, each with its state, the price that changes it, how often it was right and its last results on
  this coin. All three are marked on the price chart. Read on closed candles only.
  - **Trend — which way?** Unchanged: ±4 of the seven daily votes. 28% of 5,545 BUY trades won (23% in 2025–26); wins
    averaged +41%, losses −6%.
  - **Early — is it turning?** The fast Supertrend (7, 2) flips, at least 5 of 8 fast daily readings agree, and Bitcoin's own
    trend score is on the same side. 71% of 1,953 early BUYs became an uptrend within 20 days (random days: 47%), a median
    3 days sooner and 7% cheaper than the Trend signal; the rest lost 14% on average. Early SELL: 79% became a downtrend
    (random days: 62%), but price was flat afterwards, so it is shown as a warning.
  - **Entry — buy now?** Only in an uptrend and while Bitcoin's score is above zero. 1h/4h: price at least 1.5 daily ATRs under
    its 48-hour high and oversold on 2 of 3 gauges (15m charts read their 1h candles); daily: 2-day RSI under 10. Higher
    24 hours later 61% of the time on 4h and 62% on 1h, 3 days later 60% on daily, against 49–50% for any other moment in an
    uptrend. On 24 other coins that played no part in choosing the 1h rule: 57% against 47%.
  - **How the rules were chosen:** about 30 early triggers and over 40 dip rules compared on data up to 2022, then judged on
    2023–24 and 2025–26. The cards also show the 2025–26 figure. What did not work: buying dips after an Early BUY (47–52%), selling bounces
    in a downtrend, RSI divergences, volume surges, dips on 15m candles.
  - If an entry fires while price is already under the trend's exit line, the card says "risky" and the call stays HOLD: held
    to the end of the trend, those trades made about 0%.
  - **Stocks:** early BUY 73% (any day 59%), early SELL 63% (47%), daily entry 56% (53%). Not measured on other markets.
  - The Auto-Bot and the signal emails follow the Trend signal, as before.
- **🎯 Scorecard** (December 2026) — were the signals right, on the 100 biggest coins that trade on Binance? Two records, kept apart:
  - **Live:** every new Trend, Early and Entry signal is written to the database when it is seen and never changed afterwards;
    only its result is filled in. Signals saved more than 24 hours late are shown but not counted. Coins that leave the top 100
    are followed until their open signals are settled.
  - **12-month check** (23 Dec 2025 – 23 Dec 2026, 5,485 signals), right / by chance out of 100: early buy 69 / 50, early sell 78 / 70,
    4h entry 56 / 46, 1h entry 52 / 46, daily entry 57 / 45, trend up 25, trend down 36 (trades that made money after fees).
    Today's top 100 are the coins that did well, which flatters this. On the 100 most traded coins at the time: early buy 64 / 44,
    early sell 80 / 73, 4h entry 53 / 43, 1h entry 49 / 43, daily entry 49 / 41, trend up 22. The edge over chance is clear for
    early buy, 4h and 1h entries (90% interval above zero) and not for early sell and daily entries.
- **🔬 Indicator accuracy update** (Signal Core v3.1, December 2026)
  - **Maths checked against TA-Lib / the published definitions** on 30 windows of 500 candles. Fixed: MFI rounding ties
    (and it voted bullish on assets with no volume), Parabolic SAR on reversal candles, squeeze momentum (wrong sign on
    19% of candles). Everything checked now matches.
  - **Calls are read on closed candles only.** Read mid-candle, 16–27% of new daily calls were gone by the close. The
    verdict card shows what the open candle would change ("if it closed here…") and when the next read is.
  - **Volume** compares the open candle's pace with the 20 before it (it used to read "quiet" for most of the day).
    Pivots on intraday charts use the previous day. Candle patterns use the last closed candle. Chart arrows show this
    signal's own BUY/SELL calls (they used to be Supertrend flips).
  - **Every card shows its measured record** (`js/indicator-record.js`), and "Which indicators to trust" ranks them per
    timeframe. Daily: EMA 12/26, EMA 50, Supertrend, VWAP, MFI > 50 and ±DI made money; RSI, Stochastic and Bollinger
    extremes traded as reversals lost it. On 4h and faster no single indicator beat fees.
  - **Stocks:** tested on 51 US stocks and ETFs (2007–2026) the same signal made 2.9% a year vs 11.3% for holding, with a
    smaller worst drop (26% vs 58%). SELL calls were right only 46% of the time. Stock pages say so and no longer show the
    crypto record.
  - **Tried and rejected:** 63 other direction rules, a Bitcoin filter and machine learning on 48 rules. None beat the seven
    votes on years they had not seen, so the direction rule is unchanged. The daily signal is still right only about half the
    time; its gains came from big trends in rising markets (−16% in 2025, 0% in 2026, vs −60% / −49% for holding).
- **💧 Liquidity & leverage** (Macro tab) — Fed net liquidity (WALCL − TGA − reverse repo), M2, 10Y
  real yield (FRED), total stablecoin supply (DeFiLlama), BTC funding & open interest (Binance, OKX
  fallback). Liquidity drains and overheated leverage add up to 25 points to the risk score.
- **🔥 Themes** (Early Movers) — tracks narratives that spawn waves of tokens (GTA 6, AI agents, politics,
  dog/cat/frog memes, gaming, Elon, RWA, holidays, plus your own keyword themes). For each theme: tokens
  found on DexScreener, launches in the last 24h/7d, volume pace, share rising, and a 0–100 heat score
  with a 24h heating/cooling trend. Event themes get a countdown and phase (build-up → run-up →
  "sell the news" window), plus news attention from GDELT (`/api/feed/world?part=topic`). Copycat tickers
  and fake "official" tokens are flagged; theme chips and a theme filter also appear in Movers/Gems.
  The GTA 6 date lives in `DEFAULT_THEMES` in `app.html` — update it if Rockstar moves the release.
  **Emerging trends** are auto-detected with no fixed list: each scan tokenises the names of tokens
  launched in the last 72h (DexScreener + GeckoTerminal new pools), finds words and two-word phrases shared
  by 3+ different tokens, weights them by volume, and compares with earlier scans on the device to mark
  what is new or growing. One tap turns a trend into a tracked theme; custom themes can take an event date.
- **Scanner safety & scoring fixes** (Early Movers / Gems / Themes) — safety checks now call the real GoPlus
  host (`api.gopluslabs.io`; the old address did not exist, so every token was "unchecked" and the default
  "Safe only" filter hid everything), paced to its ~30 lookups/minute keyless limit, remembered for 6 hours,
  and rendered as they arrive. Parsers follow the real response shapes (Solana LP burn, pool accounts excluded
  from "top holders", unsimulated sells = caution). Token lookups use `/tokens/v1` (the old endpoint silently
  dropped tokens). Tokens under 6 hours old are excluded from Movers and Gems (in a live
  forward test they lost a median 18–61% within the hour), and emerging trends are mined only from genuine discovery feeds.
- **📊 Scanner track record** (Early Movers) — each scan's top 10 is followed for 24h on the device, next to ten
  random tokens of similar age and size, so the panel shows whether the ranking beats chance. A token whose
  liquidity disappears counts as −100%.
- **📊 Stocks tab** — S&P 500, Nasdaq 100, Dow and Russell 2000, big tech (AAPL, MSFT, NVDA, AMZN,
  GOOGL, META, TSLA) and crypto stocks (COIN, MSTR, MARA, RIOT, HOOD, IBIT) via the `/api/feed/stocks`
  proxy (Yahoo Finance → Stooq → Twelve Data, no key needed), each with trend, RSI and the same
  composite signal as the Terminal. Tap a stock to chart it in the Terminal, where you can also search
  any ticker.
- **🔗 Crypto ↔ stocks relationship** (Stocks tab) — BTC/ETH correlation with the Nasdaq and S&P 500
  (30d/90d, rolling 60d chart), BTC's beta to the Nasdaq, what BTC did on big Nasdaq up/down days,
  next-day lead/lag, and which crypto stocks amplify Bitcoin. The 90-day BTC–Nasdaq correlation also
  scales how much equity stress counts in the Macro risk score.
- **🌐 Global economy · 🌍 world markets · ⛽ energy & diesel · 🚨 world crisis monitor** (Macro tab) — all
  automatic, no keys:
  - Economy: US CPI, euro-area HICP, US unemployment trend, Fed funds path, US real GDP, global
    economic policy uncertainty (FRED) and copper (Yahoo) → an Expanding / Slowing / Stagflation /
    Contraction read.
  - World markets: Euro Stoxx 50, DAX, FTSE 100, CAC 40, Nikkei, Hang Seng, Shanghai, Nifty, Bovespa,
    EM ETF, plus USD/JPY, EUR/USD, USD/CNY and gold, with global breadth (share above the 50-day average).
  - Energy: US retail diesel & gasoline (EIA via FRED), Brent, WTI, ULSD diesel futures, Henry Hub and
    Dutch TTF gas (Yahoo), with diesel and Brent history charts.
  - World crisis monitor: crisis-news intensity vs its 6-month normal and the latest tagged headlines from
    the GDELT Project (`/api/feed/world`), daily economic policy uncertainty, oil shocks, gold/yen haven flows,
    EM sell-offs and world-market breakdowns → a 0–100 score. Up to 20 points feed the global risk score.
  - A jump bar at the top of the Macro tab links to every section.
- **Recession & crisis early-warning** (Macro tab) — FRED (St. Louis Fed) via the `/api/feed/fred`
  proxy — works with no key (public FRED CSV); `FRED_API_KEY` optional: 10Y−3M / 10Y−2Y yield curves, high-yield credit spreads,
  Sahm rule, initial jobless claims, Chicago Fed NFCI, St. Louis Fed stress index, VIX, housing
  permits, consumer sentiment, and a 12-month recession probability from the NY Fed
  yield-curve model. Combined into a 0–100 early-warning score that also feeds the global
  risk score.
- **Gold, silver & financial crashes** (Macro tab) — daily gold & silver via `/api/feed/metals`
  (no key: Stooq, CoinGecko gold/silver tokens; Twelve Data if `TWELVEDATA_API_KEY` is set) vs
  the S&P 500 (FRED): gold/silver "fear" ratio, 1-year indexed performance, 60-day
  correlations, a crash-pattern detector (flight to safety, margin-call squeeze, ratio spikes)
  and how both metals behaved in past crashes (2000, 2008, 2011, 2020, 2022).

Any symbol falls back to simulation if its feed is unavailable — shown by a **LIVE / SIM**
badge next to the pair.

**Search any market:** the dashboard has a search box that queries Binance's live symbol
list, so you can find and chart **any** crypto pair (BTC, ETH, SOL, DOGE, SHIB, and hundreds
more) with the full indicator suite — not just the preset tabs.

> **Disclaimer:** Figures, testimonials, and performance stats on the landing page are
> illustrative. This is not investment advice; trading involves substantial risk of loss.
