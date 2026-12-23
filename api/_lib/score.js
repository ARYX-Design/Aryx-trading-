/* Scorecard maths: every Trend, Early and Entry signal a coin gave, and how each one ended.
   Uses the Terminal's own Signal Core (js/signal-core.js) on CLOSED candles, so what is scored
   is exactly what the Terminal showed. Pure functions: no network, no database.

   What counts as right:
     trend  BUY / SELL, from the daily close it turned on to the one it turned off:
            right if following it made money after 0.2% fees (SELL: if the price fell by more than that)
     early  right if TREND confirmed it within 20 days and before the fast Supertrend flipped back
     entry  right if the price was higher 24 hours later (daily chart: 3 days later) */
const C = require('../../js/signal-core.js');

const DAY = 864e5, FEE = 0.002;
const TF_MS = { day: DAY, '4h': 144e5, '1h': 36e5 };
const HOLD_MS = { day: 3 * DAY, '4h': DAY, '1h': DAY };      // how long an entry is given
const GONE_MS = 4 * DAY;                                     // no new candle for this long = the pair stopped trading

/* Binance klines → the shape Signal Core reads; the candle that is still open is dropped */
function toSeries(rows, tf, now) {
  let k = rows;
  while (k.length && k[k.length - 1][0] + TF_MS[tf] > now) k = k.slice(0, -1);
  if (k.length < 70) return null;
  return {
    tfKey: tf, times: k.map(x => x[0]), highs: k.map(x => +x[2]), lows: k.map(x => +x[3]),
    prices: k.map(x => +x[4]), vols: k.map(x => +x[5])
  };
}

/* Everything about one coin's daily candles that is needed more than once */
function prepare(day, now) {
  const cs = C.coreSeries(day), f = C.fastReads(day), n = day.prices.length;
  return { day, cs, T: cs.T, st: f.st, n, last: day.times[n - 1] + DAY, gone: now - (day.times[n - 1] + DAY) > GONE_MS };
}

/* How a daily signal from close time `at` ended. null = still open.
   Also { q, ret } for an open one, so its result so far can be shown. */
function endDaily(x, kind, side, at, price) {
  const { T, st, n, day } = x, P = day.prices;
  const i = day.times.indexOf(at - DAY);
  if (i < 0) return null;
  let j, res;
  if (kind === 'trend') {
    for (j = i + 1; j < n && side * T[j] >= C.CORE_TH; j++);
    res = j < n ? 'done' : 'open';
    if (j >= n) j = n - 1;
  } else {
    const e = C.earlyEnd(T, st, i, side, n);
    j = e.j; res = e.res;
  }
  if (res === 'open' && x.gone) res = 'gone';
  const ret = side * (P[j] / price - 1);
  return {
    res, end: res === 'open' ? null : day.times[j] + DAY, q: P[j], ret,
    ok: res === 'open' ? null : kind === 'trend' ? ret - FEE > 0 : res === 'conf'
  };
}

/* How an entry ended, given candles that reach far enough. null = not known yet (or not in these candles) */
function endEntry(series, tf, at, price) {
  const t = at + HOLD_MS[tf] - TF_MS[tf], i = series ? series.times.indexOf(t) : -1;
  if (i < 0) return null;
  const q = series.prices[i];
  return { res: 'done', end: at + HOLD_MS[tf], q, ret: q / price - 1, ok: q > price };
}

/* Could an entry have fired since `from`? Only in an uptrend with Bitcoin's score above zero. Saves loading the 4h and 1h candles. */
function entryPossible(x, btc, from) {
  const { T, n, day } = x;
  for (let i = n - 1; i >= 0 && day.times[i] + 2 * DAY >= from; i--) {
    const b = C.btcAt(btc, day.times[i] + DAY);
    if (T[i] >= C.CORE_TH && (b == null || b > 0)) return true;
  }
  return false;
}

/* Every signal that fired at or after `from`, with its result.
   btc = C.buildAnchor(Bitcoin's daily candles) · intraday = { '4h': series, '1h': series } or null */
function coinSignals(x, btc, intraday, from) {
  const { day, cs, T, n } = x, P = day.prices, out = [];
  const add = (kind, tf, side, at, price, end) => out.push(Object.assign({ kind, tf, side, at, price },
    end || { res: 'open', end: null, q: null, ret: null, ok: null }));
  for (const s of [1, -1]) for (let i = 61; i < n; i++) {
    const at = day.times[i] + DAY;
    if (at >= from && s * T[i] >= C.CORE_TH && !(s * T[i - 1] >= C.CORE_TH)) add('trend', 'day', s, at, P[i], endDaily(x, 'trend', s, at, P[i]));
  }
  C.earlyScan(day, btc, cs).past.forEach(e => {
    const at = e.time + DAY;
    if (at >= from) add('early', 'day', e.side, at, e.price, endDaily(x, 'early', e.side, at, e.price));
  });
  const entries = (scan, tf, series) => scan && scan.past.forEach(e => {
    if (e.time >= from) add('entry', tf, 1, e.time, e.price, endEntry(series, tf, e.time, e.price));
  });
  day.btc = btc;
  entries(C.entryScan(day, null, cs), 'day', day);
  if (intraday) {
    const anchor = C.buildAnchor(day);
    for (const tf of ['4h', '1h']) {
      const d = intraday[tf];
      if (d) { d.btc = btc; d.anchor = anchor; entries(C.entryScan(d, anchor), tf, d); }
    }
  }
  return out;
}

/* What the coin's signals say right now (last closed daily candle) */
function coinState(x, btc, signals, now) {
  const { T, n, day } = x, P = day.prices, i = n - 1;
  const side = T[i] >= C.CORE_TH ? 1 : T[i] <= -C.CORE_TH ? -1 : 0;
  let k = i;
  while (k > 60 && (T[k - 1] >= C.CORE_TH ? 1 : T[k - 1] <= -C.CORE_TH ? -1 : 0) === side) k--;
  const e = C.earlyScan(day, btc, x.cs).active;
  const en = signals.filter(s => s.kind === 'entry' && s.res === 'open' && now - s.at < HOLD_MS[s.tf]).sort((a, b) => b.at - a.at)[0];
  return {
    price: P[i], trend: side, net: Math.round(T[i] * 7), since: day.times[k] + DAY, from: P[k],
    early: e ? { side: e.side, at: e.time + DAY, price: e.price } : null,
    entry: en ? { tf: en.tf, at: en.at, price: en.price } : null
  };
}

module.exports = { DAY, TF_MS, HOLD_MS, toSeries, prepare, endDaily, endEntry, entryPossible, coinSignals, coinState, buildAnchor: C.buildAnchor };
