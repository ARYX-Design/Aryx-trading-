/* The scorecard's recording job: looks at the 100 biggest coins you can trade on Binance, writes
   down every new Trend, Early and Entry signal, and fills in the result of older ones.

   Rules that keep the record honest:
     · a signal is written once and its time, price and direction are never changed
     · `live` = written within 24 hours of firing, i.e. before any result could be known. If the job
       was down longer, the signal is still written, but marked late and not counted
     · a coin that leaves the top 100 (or stops trading) is followed until its open signals are settled */
const { fetchKlines, HOSTS } = require('./signal');
const { createScorecardTables } = require('./schema');
const S = require('./score');
const SEED = require('./top-coins.json');

const DAY = S.DAY, HOUR = 36e5, SIZE = 100;
const MIN_GAP_MS = 50 * 60 * 1000;            // new signals can only appear when an hourly candle closes
const RETRY_GAP_MS = 5 * 60 * 1000;
const UNIVERSE_MS = 20 * HOUR;
const BUDGET_MS = 45000;

/* ---------- which coins ---------- */
// Pegged coins, gold and tokenised stocks have nothing to signal, or do not follow Bitcoin
const SKIP = new Set(('USDT USDC USDS USDE DAI RLUSD USD1 U BFUSD TUSD FDUSD FRAX USDP EUR EURI AEUR XUSD PYUSD USDG ' +
  'XAUT PAXG KAU WBTC WETH WBETH STETH WSTETH BNSOL').split(' '));
function wanted(c, known) {
  // moved under 0.5% in a day: pegged or a fund (a coin already on the list may just have a quiet day)
  const flat = !(known && known.has(String(c.symbol).toUpperCase())) && c.high_24h && c.low_24h && c.high_24h / c.low_24h < 1.005;
  return !SKIP.has(String(c.symbol).toUpperCase()) && !flat && !/tokeni[sz]ed|\bgold\b|treasury|wrapped|\bfund\b/i.test(c.name || '');
}
async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'aryx-scorecard/1.0', Accept: 'application/json' } });
  if (!r.ok) throw new Error('http_' + r.status);
  return r.json();
}
/* Biggest first, with a Binance USDT pair whose price matches (the same ticker can be another coin) */
async function rankCoins(get, known) {
  const cg = await get('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1');
  let tick = null;
  for (const h of HOSTS) { try { tick = await get(h + '/api/v3/ticker/price'); break; } catch (e) { /* next host */ } }
  if (!Array.isArray(cg) || cg.length < 100 || !Array.isArray(tick)) throw new Error('no_coin_list');
  const px = new Map(tick.map(t => [t.symbol, +t.price])), seen = new Set(), out = [];
  for (const c of cg) {
    const s = String(c.symbol || '').toUpperCase(), p = px.get(s + 'USDT');
    if (!p || !c.current_price || seen.has(s) || !wanted(c, known) || Math.abs(p / c.current_price - 1) > 0.15) continue;
    seen.add(s);
    out.push({ s, n: c.name, r: c.market_cap_rank, id: c.id });
  }
  if (out.length < 60) throw new Error('short_coin_list');
  return out.slice(0, SIZE + 15);              // a few spare: some are too new to have signals
}

async function pool(items, size, fn) {
  const q = items.slice();
  await Promise.all(Array.from({ length: Math.min(size, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}
const num = v => (v == null ? null : Number(v));
const ms = v => (v ? new Date(v).getTime() : 0);

/* One run. deps are replaceable for tests: { sql, now, klines, get } */
async function run({ sql, now, klines, get }) {
  now = now || Date.now(); klines = klines || fetchKlines; get = get || getJson;
  const started = Date.now(), iso = new Date(now).toISOString();
  await createScorecardTables(sql);

  // one run at a time, at most one good run per 50 minutes
  const meta = Object.fromEntries((await sql`SELECT k, at FROM scorecard_meta`).map(r => [r.k, ms(r.at)]));
  if (meta.done && now - meta.done < MIN_GAP_MS) return { ok: true, skipped: 'ran_recently', lastRun: meta.done };
  const lock = await sql`INSERT INTO scorecard_meta (k, at) VALUES ('try', ${iso}) ON CONFLICT (k) DO UPDATE SET at = ${iso}
    WHERE scorecard_meta.at < ${new Date(now - RETRY_GAP_MS).toISOString()} RETURNING k`;
  if (!lock.length) return { ok: true, skipped: 'running', lastRun: meta.done || null };

  const out = { ok: true, coins: 0, added: 0, late: 0, settled: 0, open: 0, errors: [] };
  const fail = m => { if (out.errors.length < 20) out.errors.push(m); };

  // Bitcoin first: Early and Entry depend on it, so without it nothing is recorded
  const load = async (s, tf, limit) => {
    const f = await klines(s + 'USDT', { day: '1d', '4h': '4h', '1h': '1h' }[tf], limit);
    return f.error ? f : { d: S.toSeries(f.rows, tf, now) };
  };
  const b = await load('BTC', 'day', 400);
  if (!b.d || now - (b.d.times[b.d.times.length - 1] + DAY) > DAY + HOUR) throw new Error('no_bitcoin_data ' + (b.error || 'old'));
  const btc = S.buildAnchor(b.d);

  // the coin list, refreshed about once a day; the last good one is kept if that fails
  const known = (await sql`SELECT sym, name, cg_id, rank, active, checked_at FROM scorecard_coins`)
    .map(r => ({ s: r.sym, n: r.name, id: r.cg_id, r: num(r.rank), active: r.active, checked: ms(r.checked_at) }));
  const kn = new Map(known.map(c => [c.s, c]));
  let list = known.filter(c => c.active).sort((x, y) => x.r - y.r), fresh = false;
  if (!meta.universe || now - meta.universe > UNIVERSE_MS || !list.length) {
    try { list = await rankCoins(get, new Set(SEED.map(c => c.s).concat(known.map(c => c.s)))); fresh = true; }
    catch (e) { fail('coins:' + e.message); if (!list.length) list = SEED; }
  }

  // signals still waiting for a result, including those of coins that have left the list
  const open = (await sql`SELECT sym, kind, tf, side, at, price FROM scorecard_signals WHERE ok IS NULL`)
    .map(r => ({ sym: r.sym, kind: r.kind, tf: r.tf, side: Number(r.side), at: Number(r.at), price: Number(r.price) }));
  const openBy = new Map();
  open.forEach(r => { if (!openBy.has(r.sym)) openBy.set(r.sym, []); openBy.get(r.sym).push(r); });
  const inList = new Set(list.map(c => c.s));
  const work = list.concat([...openBy.keys()].filter(s => !inList.has(s)).map(s => Object.assign({ s, extra: true }, kn.get(s) || {})));

  const add = [], ends = [], states = [], valid = [];
  await pool(work, 12, async c => {
    if (Date.now() - started > BUDGET_MS) return fail(c.s + ':time');
    try {
      const f = await load(c.s, 'day', 400);
      if (!f.d) return f.error ? fail(c.s + ':' + f.error) : null;             // under 70 days old: no signals yet
      const x = S.prepare(f.d, now), mine = openBy.get(c.s) || [];
      const from = Math.max(((kn.get(c.s) || {}).checked || now - DAY + 2 * HOUR) - 2 * HOUR, now - 14 * DAY);
      const back = Math.min(from, now - 3 * DAY);                               // far enough back to show entries that are still running
      const needs = !c.extra && !x.gone && S.entryPossible(x, btc, back);
      const intr = {};
      for (const tf of ['4h', '1h']) if (needs || mine.some(r => r.kind === 'entry' && r.tf === tf)) {
        const g = await load(c.s, tf, 300);
        if (g.error && !x.gone) return fail(c.s + ':' + tf + ':' + g.error);    // checked_at stays, so the next run covers this gap
        intr[tf] = g.d;
      }
      if (!c.extra && !x.gone) {
        const sig = S.coinSignals(x, btc, needs ? intr : null, back);
        sig.filter(r => r.at >= from).forEach(r => add.push(Object.assign({ sym: c.s, rank: c.r, live: now - r.at < DAY }, r)));
        valid.push({ s: c.s, n: c.n, id: c.id, r: c.r, state: S.coinState(x, btc, sig, now) });
      }
      for (const r of mine) {
        let e = r.kind !== 'entry' ? S.endDaily(x, r.kind, r.side, r.at, r.price)
          : now < r.at + S.HOLD_MS[r.tf] ? null
          : S.endEntry(r.tf === 'day' ? x.day : intr[r.tf], r.tf, r.at, r.price);
        if (!e && r.kind === 'entry' && x.gone) {                               // stopped trading before the time was up: the last price counts
          const P = x.day.prices, q = P[P.length - 1];
          e = { res: 'gone', end: x.last, q, ret: q / r.price - 1, ok: q > r.price };
        }
        if (e && e.ok != null) ends.push(Object.assign({ sym: r.sym, kind: r.kind, tf: r.tf, side: r.side, at: r.at }, e));
        else if (e) states.push({ sym: r.sym, kind: r.kind, tf: r.tf, side: r.side, at: r.at, q: e.q, ret: e.ret });
      }
    } catch (e) { fail(c.s + ':' + e.message); }
  });

  if (add.length) {
    const ins = await sql`INSERT INTO scorecard_signals (sym, kind, tf, side, at, price, rank, seen_at, live, res, end_at, end_price, ret, ok)
      SELECT sym, kind, tf, side, at, price, rank, ${iso}::timestamptz, live, res, "end", q, ret, ok
      FROM jsonb_to_recordset(${JSON.stringify(add)}::jsonb)
        AS x(sym text, kind text, tf text, side smallint, at bigint, price double precision, rank int, live boolean, res text, "end" bigint, q double precision, ret double precision, ok boolean)
      ON CONFLICT (sym, kind, tf, side, at) DO NOTHING RETURNING live`;
    out.added = ins.length; out.late = ins.filter(r => !r.live).length;
  }
  if (ends.length) {
    const u = await sql`UPDATE scorecard_signals t SET res = x.res, end_at = x."end", end_price = x.q, ret = x.ret, ok = x.ok
      FROM jsonb_to_recordset(${JSON.stringify(ends)}::jsonb)
        AS x(sym text, kind text, tf text, side smallint, at bigint, res text, "end" bigint, q double precision, ret double precision, ok boolean)
      WHERE t.sym = x.sym AND t.kind = x.kind AND t.tf = x.tf AND t.side = x.side AND t.at = x.at AND t.ok IS NULL RETURNING t.sym`;
    out.settled = u.length;
  }
  if (states.length) {                          // how the open ones are doing so far
    await sql`UPDATE scorecard_signals t SET end_price = x.q, ret = x.ret
      FROM jsonb_to_recordset(${JSON.stringify(states)}::jsonb) AS x(sym text, kind text, tf text, side smallint, at bigint, q double precision, ret double precision)
      WHERE t.sym = x.sym AND t.kind = x.kind AND t.tf = x.tf AND t.side = x.side AND t.at = x.at AND t.ok IS NULL`;
  }
  const top = valid.sort((x, y) => x.r - y.r).slice(0, SIZE);
  const swap = fresh && top.length >= 60;       // a bad day at the data source must not empty the list
  if (top.length) {
    await sql`INSERT INTO scorecard_coins (sym, name, cg_id, rank, active, state, checked_at)
      SELECT s, n, id, r, true, state, ${iso}::timestamptz FROM jsonb_to_recordset(${JSON.stringify(top)}::jsonb) AS x(s text, n text, id text, r int, state jsonb)
      ON CONFLICT (sym) DO UPDATE SET name = EXCLUDED.name, cg_id = EXCLUDED.cg_id, rank = EXCLUDED.rank, active = true, state = EXCLUDED.state, checked_at = EXCLUDED.checked_at`;
  }
  if (swap) {
    const failed = out.errors.map(e => e.split(':')[0]), keep = top.map(c => c.s).concat(failed.filter(s => inList.has(s) && kn.has(s)));
    await sql`UPDATE scorecard_coins SET active = false WHERE active AND NOT (sym = ANY(${keep}))`;
    await sql`INSERT INTO scorecard_meta (k, at) VALUES ('universe', ${iso}) ON CONFLICT (k) DO UPDATE SET at = ${iso}`;
  }
  out.coins = top.length;
  out.open = open.length - out.settled + out.added;
  if (top.length < Math.min(50, list.length)) throw new Error('too_few_coins ' + top.length + ' ' + out.errors.slice(0, 3).join(' '));
  await sql`INSERT INTO scorecard_meta (k, at) VALUES ('start', ${iso}) ON CONFLICT (k) DO NOTHING`;
  await sql`INSERT INTO scorecard_meta (k, at) VALUES ('done', ${iso}) ON CONFLICT (k) DO UPDATE SET at = ${iso}`;
  out.lastRun = now; out.tookMs = Date.now() - started;
  return out;
}

module.exports = { run, rankCoins, wanted, MIN_GAP_MS };
