/* The signal scorecard: were the Terminal's signals right?

     GET /api/scorecard          the record: totals, the latest signals and what each coin says now
     GET /api/scorecard?run=1    look for new signals and settle old ones (api/_lib/scorecard-job.js)

   ?run=1 is called by Vercel Cron once a day (vercel.json), by the Scorecard page when the record is
   over an hour old, and by .github/workflows/stop-alerts.yml. It needs no secret: it does the same work
   whoever calls it, at most once per 50 minutes, and nothing in the request reaches the record.
   Preview deployments share the live database, so they can read the record but never write to it. */
const { sql } = require('./_lib/db');
const { json } = require('./_lib/util');
const { run } = require('./_lib/scorecard-job');

const LIST = 1500;               // latest signals sent to the page; the totals always count all of them
const n = v => (v == null ? null : Number(v));

async function read() {
  const t = await sql`SELECT to_regclass('public.scorecard_signals') IS NOT NULL AND to_regclass('public.scorecard_meta') IS NOT NULL AS ok`;
  if (!t[0].ok) return { ready: true, started: null };
  const [meta, totals, rows, coins] = await Promise.all([
    sql`SELECT k, at FROM scorecard_meta`,
    sql`SELECT kind, tf, side, count(*) AS total, count(ok) AS done, count(*) FILTER (WHERE ok) AS good, avg(ret) FILTER (WHERE ok IS NOT NULL) AS avg
        FROM scorecard_signals WHERE live GROUP BY kind, tf, side`,
    sql`SELECT sym, kind, tf, side, at, price, live, res, end_at, end_price, ret, ok FROM scorecard_signals ORDER BY at DESC, rank LIMIT ${LIST}`,
    sql`SELECT sym, name, cg_id, rank, state FROM scorecard_coins WHERE active ORDER BY rank`
  ]);
  const m = Object.fromEntries(meta.map(r => [r.k, new Date(r.at).getTime()]));
  return {
    ready: true, started: m.start || null, lastRun: m.done || null,
    totals: totals.map(r => ({ kind: r.kind, tf: r.tf, side: n(r.side), total: n(r.total), done: n(r.done), right: n(r.good), avg: n(r.avg) })),
    signals: rows.map(r => ({ c: r.sym, kind: r.kind, tf: r.tf, side: n(r.side), at: n(r.at), p: n(r.price), live: r.live, res: r.res, end: n(r.end_at), q: n(r.end_price), ret: n(r.ret), ok: r.ok })),
    coins: coins.map(r => ({ s: r.sym, n: r.name, id: r.cg_id, r: n(r.rank), now: r.state }))
  };
}

module.exports = async function handler(req, res) {
  if (!sql) return json(res, 200, { ready: false });
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  const q = req.query || {}, cron = String(req.headers['user-agent'] || '').indexOf('vercel-cron') === 0;
  try {
    if (q.run || cron) {
      res.setHeader('Cache-Control', 'no-store');
      if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return json(res, 403, { error: 'read_only_preview' });
      const r = await run({ sql });
      if (r.errors && r.errors.length) console.warn('[aryx] scorecard', JSON.stringify(r));
      return json(res, 200, r);
    }
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    return json(res, 200, await read());
  } catch (e) {
    console.error('[aryx] scorecard', e);
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 500, { error: 'scorecard_failed' });
  }
};
