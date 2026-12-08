/* Daily signal for one Binance USDT pair, computed with the same
   Signal Core the Terminal uses (js/signal-core.js), on CLOSED daily
   candles only — the call you get by email is the call the Terminal
   showed at the 00:00 UTC daily close. */
const core = require('../../js/signal-core.js');

const HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const DAY = 864e5;

function normSymbol(s) {
  s = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return null;
  if (!/USDT$/.test(s)) s += 'USDT';
  return /^[A-Z0-9]{2,20}USDT$/.test(s) ? s : null;
}

async function fetchDaily(sym) {
  const q = '/api/v3/klines?symbol=' + encodeURIComponent(sym) + '&interval=1d&limit=500';
  let lastErr = 'no_data';
  for (const h of HOSTS) {
    try {
      const r = await fetch(h + q, { headers: { 'User-Agent': 'aryx-alerts/1.0' } });
      if (r.status === 400) return { error: 'unknown_symbol' };
      if (!r.ok) { lastErr = 'http_' + r.status; continue; }
      const j = await r.json();
      if (Array.isArray(j) && j.length) return { rows: j };
      lastErr = 'empty';
    } catch (e) { lastErr = 'fetch_failed'; }
  }
  return { error: lastErr };
}

/* The last ~day of hourly candles: the live price and every low since a
   given time, for the stop-loss check between daily closes. */
async function fetchRecent(sym) {
  const q = '/api/v3/klines?symbol=' + encodeURIComponent(sym) + '&interval=1h&limit=30';
  let lastErr = 'no_data';
  for (const h of HOSTS) {
    try {
      const r = await fetch(h + q, { headers: { 'User-Agent': 'aryx-alerts/1.0' } });
      if (r.status === 400) return { error: 'unknown_symbol' };
      if (!r.ok) { lastErr = 'http_' + r.status; continue; }
      const j = await r.json();
      if (Array.isArray(j) && j.length) {
        return { price: +j[j.length - 1][4], bars: j.map(x => ({ t: x[0], low: +x[3] })) };
      }
      lastErr = 'empty';
    } catch (e) { lastErr = 'fetch_failed'; }
  }
  return { error: lastErr };
}

function cross(d, kind) {
  const c = core.coreCrossCompute(d, DAY, kind);
  return c ? { px: c.px, beyond: c.beyond || null } : null;
}

/* rows: Binance klines [openTime, open, high, low, close, volume, ...] */
function dailySignal(rows, now) {
  now = now || Date.now();
  let k = rows;
  if (k.length && k[k.length - 1][0] + DAY > now) k = k.slice(0, -1);   // drop the forming candle
  if (k.length < 60) return { error: 'not_enough_history' };
  const d = {
    prices: k.map(x => +x[4]), highs: k.map(x => +x[2]), lows: k.map(x => +x[3]),
    vols: k.map(x => +x[5]), times: k.map(x => x[0])
  };
  const n = d.prices.length, i = n - 1;
  const cs = core.coreSeries(d);
  const A = cs.T[i], th = core.CORE_TH;
  const call = A >= th ? 'buy' : A <= -th ? 'sell' : 'hold';
  const price = d.prices[i];
  const dAtr = core.atr(d.highs, d.lows, d.prices, 14);
  const sig = {
    call, net: Math.round(A * 7), votes: cs.votesAt(i), voteNames: core.CORE_VOTES,
    price, closeTime: d.times[i] + DAY, dAtr, dAtrPct: dAtr / price * 100
  };
  const pct = v => (v - price) / price * 100;
  if (call === 'buy') {
    sig.exit = cross(d, 'up');                                   // a daily close below this ends the BUY
    sig.safety = Math.max(price * 0.001, price - core.SAFETY_DATR * dAtr);
    const S = core.LEVEL_STATS.day;
    sig.targets = S.long.r.map((m, j) => ({ v: price + m * dAtr, odds: [60, 35, 15][j] }));
    sig.stats = { n: S.long.n, win: S.long.win, sig: S.sig, tp: S.tp, span: S.span };
  } else if (call === 'sell') {
    sig.holdAbove = cross(d, 'down');                            // a daily close above this ends the SELL
    sig.buyAbove = cross(d, 'up');
    sig.safetyShort = price + core.SAFETY_DATR * dAtr;
  } else {
    sig.buyAbove = cross(d, 'up');
    sig.sellBelow = cross(d, 'down');
  }
  for (const key of ['exit', 'holdAbove', 'buyAbove', 'sellBelow']) {
    if (sig[key] && sig[key].px != null) sig[key].pct = pct(sig[key].px);
  }
  if (sig.safety != null) sig.safetyPct = pct(sig.safety);
  if (sig.targets) sig.targets.forEach(t => { t.pct = pct(t.v); });
  return sig;
}

async function signalFor(sym) {
  const f = await fetchDaily(sym);
  if (f.error) return { error: f.error };
  return dailySignal(f.rows);
}

module.exports = { normSymbol, fetchDaily, fetchRecent, dailySignal, signalFor };
