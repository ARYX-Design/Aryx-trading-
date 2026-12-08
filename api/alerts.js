/* Daily signal alerts by email — you trade by hand, Aryx tells you when to.

   Signed-in users (session cookie):
     GET  /api/alerts                          → { ready, email, alerts:[{symbol,lastCall,lastClose,lastSentAt}] }
     POST /api/alerts { action:'add',    symbol }   start alerts for a coin (sends a confirmation email)
     POST /api/alerts { action:'remove', symbol }   stop them
     POST /api/alerts { action:'test',   symbol }   email the current signal now

   Vercel Cron (vercel.json, once a day after the 00:00 UTC daily close):
     GET  /api/alerts?cron=1   computes each subscribed coin's daily signal
                               and emails everyone whose coin changed call.
     Set CRON_SECRET in Vercel to lock this to Vercel's scheduler. Without it,
     runs are throttled and still only email on a real change, so repeat
     calls can't spam anyone.

   Stop-loss check (between daily closes, about every 15 minutes — Vercel's
   Hobby plan only runs crons daily, so .github/workflows/stop-alerts.yml calls it):
     GET  /api/alerts?stops=1  for every coin on a BUY: emails once if price traded
                               at/below the safety stop from the BUY email, and at
                               most once a day if price is below the exit line.
                               Runs at most once per 4 minutes; only emails on a
                               real event, so anyone calling it can't spam anyone.

   One-click stop from the email:
     GET  /api/alerts?unsub=<user id>&s=<symbol>&t=<signature>

   Tables are created on first use. */
const { sql } = require('./_lib/db');
const { json, readBody, getSession, signTag, checkTag } = require('./_lib/util');
const { sendEmail, emailConfigured } = require('./_lib/email');
const { normSymbol, signalFor, fetchRecent } = require('./_lib/signal');
const { buildAlertEmail, buildStopEmail } = require('./_lib/alert-email');

const MAX_PER_USER = 10;
const CRON_MIN_GAP_MS = 15 * 60 * 1000;
const TEST_MIN_GAP_MS = 60 * 1000;
const STOPS_MIN_GAP_MS = 4 * 60 * 1000;
const DAY = 864e5, HOUR = 36e5;

let tablesReady = null;
function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS signal_alerts (
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol text NOT NULL,
        last_call text,
        last_close bigint,
        last_sent_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, symbol)
      )`;
      // stop-loss levels from the last BUY email (stop/entry fixed per trade, exit moves daily)
      await sql`ALTER TABLE signal_alerts
        ADD COLUMN IF NOT EXISTS stop_px double precision,
        ADD COLUMN IF NOT EXISTS entry_px double precision,
        ADD COLUMN IF NOT EXISTS exit_px double precision,
        ADD COLUMN IF NOT EXISTS stop_set_at timestamptz,
        ADD COLUMN IF NOT EXISTS stop_hit_at timestamptz,
        ADD COLUMN IF NOT EXISTS exit_warned bigint`;
      await sql`CREATE TABLE IF NOT EXISTS alerts_meta (
        k text PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now()
      )`;
    })().catch(e => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

/* true if the key was last touched more than gapMs ago (and touches it) */
async function throttle(key, gapMs) {
  const cutoff = new Date(Date.now() - gapMs).toISOString();
  const r = await sql`INSERT INTO alerts_meta (k, at) VALUES (${key}, now())
    ON CONFLICT (k) DO UPDATE SET at = now() WHERE alerts_meta.at < ${cutoff}
    RETURNING k`;
  return r.length > 0;
}

function baseUrl(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const h = req.headers['x-forwarded-host'] || req.headers.host;
  return h ? 'https://' + h : '';
}
function links(req, uid, symbol) {
  const b = baseUrl(req);
  if (!b) return {};
  return {
    appUrl: b + '/app.html',
    unsubUrl: b + '/api/alerts?unsub=' + encodeURIComponent(uid) + '&s=' + encodeURIComponent(symbol) +
      '&t=' + signTag('unsub', uid + '|' + symbol)
  };
}

async function emailSignal(req, to, uid, symbol, sig, kind, prev) {
  const m = buildAlertEmail(Object.assign({ symbol, sig, kind, prev }, links(req, uid, symbol)));
  return sendEmail(to, m.subject, m.html, m.text);
}

async function currentUser(req) {
  const s = getSession(req);
  if (!s || !s.uid) return null;
  const rows = await sql`SELECT id, email, email_verified FROM users WHERE id = ${s.uid}`;
  if (!rows.length || !rows[0].email_verified) return null;
  return rows[0];
}

async function list(uid) {
  const rows = await sql`SELECT symbol, last_call, last_close, last_sent_at, stop_px, exit_px, stop_hit_at FROM signal_alerts
    WHERE user_id = ${uid} ORDER BY created_at`;
  return rows.map(r => ({
    symbol: r.symbol, lastCall: r.last_call,
    lastClose: r.last_close != null ? Number(r.last_close) : null, lastSentAt: r.last_sent_at,
    stop: r.stop_px != null ? Number(r.stop_px) : null, exit: r.exit_px != null ? Number(r.exit_px) : null,
    stopHitAt: r.stop_hit_at || null
  }));
}

function exitOf(sig) { return sig.call === 'buy' && sig.exit && sig.exit.px != null ? sig.exit.px : null; }

/* A BUY email was just sent: its safety stop and close become this trade's stop-loss levels. */
async function startTrade(uid, symbol, sig) {
  if (sig.call === 'buy') {
    await sql`UPDATE signal_alerts SET stop_px = ${sig.safety}, entry_px = ${sig.price}, exit_px = ${exitOf(sig)},
      stop_set_at = now(), stop_hit_at = NULL, exit_warned = NULL WHERE user_id = ${uid} AND symbol = ${symbol}`;
  } else {
    await sql`UPDATE signal_alerts SET stop_px = NULL, entry_px = NULL, exit_px = NULL,
      stop_set_at = NULL, stop_hit_at = NULL, exit_warned = NULL WHERE user_id = ${uid} AND symbol = ${symbol}`;
  }
}

/* ---------- the daily run ---------- */
async function runCron(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (req.headers.authorization !== 'Bearer ' + secret) return json(res, 401, { error: 'unauthorized' });
  } else if (!(await throttle('cron', CRON_MIN_GAP_MS))) {
    return json(res, 429, { error: 'ran_recently' });
  }
  const subs = await sql`SELECT a.user_id, a.symbol, a.last_call, a.stop_px, u.email
    FROM signal_alerts a JOIN users u ON u.id = a.user_id
    WHERE u.email_verified ORDER BY a.symbol`;
  const bySym = new Map();
  subs.forEach(r => { if (!bySym.has(r.symbol)) bySym.set(r.symbol, []); bySym.get(r.symbol).push(r); });

  const out = { ok: true, symbols: bySym.size, subscriptions: subs.length, changed: 0, sent: 0, failed: 0, errors: [] };
  const started = Date.now();
  for (const [symbol, group] of bySym) {
    if (Date.now() - started > 50000) { out.errors.push('time_budget'); break; }
    const sig = await signalFor(symbol);
    if (sig.error) { out.errors.push(symbol + ':' + sig.error); continue; }
    for (const r of group) {
      if (r.last_call === sig.call) {
        await sql`UPDATE signal_alerts SET last_close = ${sig.closeTime}, exit_px = ${exitOf(sig)} WHERE user_id = ${r.user_id} AND symbol = ${symbol}`;
        // a BUY from before stop alerts existed: watch today's stop from now on
        if (sig.call === 'buy' && r.stop_px == null) await startTrade(r.user_id, symbol, sig);
        continue;
      }
      out.changed++;
      // first reading for a row with no call yet: record it quietly
      if (!r.last_call) {
        await sql`UPDATE signal_alerts SET last_call = ${sig.call}, last_close = ${sig.closeTime}
          WHERE user_id = ${r.user_id} AND symbol = ${symbol}`;
        await startTrade(r.user_id, symbol, Object.assign({}, sig, { call: 'none' }));
        continue;
      }
      const sent = await emailSignal(req, r.email, r.user_id, symbol, sig, 'flip', r.last_call);
      if (sent.sent) {
        out.sent++;
        await sql`UPDATE signal_alerts SET last_call = ${sig.call}, last_close = ${sig.closeTime}, last_sent_at = now()
          WHERE user_id = ${r.user_id} AND symbol = ${symbol}`;
        await startTrade(r.user_id, symbol, sig);
      } else {
        out.failed++;            // left unchanged, so tomorrow's run tries again
        if (out.errors.indexOf(sent.error) < 0) out.errors.push(sent.error);
      }
      await new Promise(ok => setTimeout(ok, 550));   // Resend free tier: 2 emails / second
    }
  }
  return json(res, 200, out);
}

/* ---------- the stop-loss check between daily closes ---------- */
async function runStops(req, res) {
  if (!(await throttle('stops', STOPS_MIN_GAP_MS))) return json(res, 429, { error: 'ran_recently' });
  const now = Date.now(), closeAt = Math.floor(now / DAY) * DAY + DAY;   // when today's daily candle closes
  const subs = await sql`SELECT a.user_id, a.symbol, a.stop_px, a.entry_px, a.exit_px, a.stop_set_at,
      a.exit_warned, a.last_close, u.email
    FROM signal_alerts a JOIN users u ON u.id = a.user_id
    WHERE u.email_verified AND a.last_call = 'buy' AND a.stop_hit_at IS NULL
      AND (a.stop_px IS NOT NULL OR a.exit_px IS NOT NULL)
    ORDER BY a.symbol`;
  const bySym = new Map();
  subs.forEach(r => { if (!bySym.has(r.symbol)) bySym.set(r.symbol, []); bySym.get(r.symbol).push(r); });

  const out = { ok: true, symbols: bySym.size, watched: subs.length, stops: 0, exits: 0, failed: 0, errors: [] };
  const started = Date.now();
  for (const [symbol, group] of bySym) {
    if (Date.now() - started > 50000) { out.errors.push('time_budget'); break; }
    const q = await fetchRecent(symbol);
    if (q.error) { out.errors.push(symbol + ':' + q.error); continue; }
    for (const r of group) {
      const stop = r.stop_px != null ? Number(r.stop_px) : null, exit = r.exit_px != null ? Number(r.exit_px) : null;
      const entry = r.entry_px != null ? Number(r.entry_px) : null;
      // lowest price since this trade's stop was set (hourly lows; the hour it was set counts)
      const since = r.stop_set_at ? new Date(r.stop_set_at).getTime() - HOUR : 0;
      const low = Math.min(q.price, ...q.bars.filter(b => b.t >= since).map(b => b.low));
      let kind = null;
      if (stop != null && low <= stop) kind = 'stop';
      // the exit line is for the candle closing at closeAt — only if the daily run has refreshed it
      else if (exit != null && q.price < exit && Number(r.last_close) + DAY === closeAt && Number(r.exit_warned || 0) !== closeAt) kind = 'exit';
      if (!kind) continue;
      const m = buildStopEmail(Object.assign({ kind, symbol, price: q.price, low, stop, exit, entry, closeAt, now },
        links(req, r.user_id, symbol)));
      const sent = await sendEmail(r.email, m.subject, m.html, m.text);
      if (sent.sent) {
        if (kind === 'stop') { out.stops++; await sql`UPDATE signal_alerts SET stop_hit_at = now() WHERE user_id = ${r.user_id} AND symbol = ${symbol}`; }
        else { out.exits++; await sql`UPDATE signal_alerts SET exit_warned = ${closeAt} WHERE user_id = ${r.user_id} AND symbol = ${symbol}`; }
      } else {
        out.failed++;
        if (out.errors.indexOf(sent.error) < 0) out.errors.push(sent.error);
      }
      await new Promise(ok => setTimeout(ok, 550));
    }
  }
  return json(res, 200, out);
}

async function unsubscribe(req, res) {
  const uid = String(req.query.unsub || ''), sym = normSymbol(req.query.s);
  let msg = 'This link is not valid.';
  if (/^[0-9a-f-]{36}$/i.test(uid) && sym && checkTag('unsub', uid + '|' + sym, req.query.t)) {
    await sql`DELETE FROM signal_alerts WHERE user_id = ${uid} AND symbol = ${sym}`;
    msg = 'Alerts for ' + sym.replace(/USDT$/, '') + ' are off. You can turn them back on in the Aryx Terminal.';
  }
  res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aryx alerts</title>' +
    '<body style="font-family:Inter,Arial,sans-serif;background:#070a12;color:#eaf0fb;display:grid;place-items:center;min-height:90vh;margin:0;padding:16px">' +
    '<div style="max-width:420px;background:#101725;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:26px;text-align:center">' +
    '<p style="margin:0 0 16px">' + msg + '</p><a href="/app.html" style="color:#00e0a4">Open Aryx</a></div></body>');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const ua = String(req.headers['user-agent'] || '');
  if (!sql) return json(res, 200, { ready: false, reason: 'db_not_configured', email: emailConfigured() });
  try {
    await ensureTables();
    if (req.method === 'GET' && q.unsub) return await unsubscribe(req, res);
    if (req.method === 'GET' && q.stops) return await runStops(req, res);
    if (req.method === 'GET' && (q.cron || ua.indexOf('vercel-cron') === 0)) return await runCron(req, res);

    const u = await currentUser(req);
    if (!u) return json(res, 401, { ready: true, authed: false, email: emailConfigured() });

    if (req.method === 'GET') return json(res, 200, { ready: true, authed: true, email: emailConfigured(), alerts: await list(u.id), max: MAX_PER_USER });
    if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });

    const body = await readBody(req);
    const action = String(body.action || '');
    const symbol = normSymbol(body.symbol);
    if (!symbol) return json(res, 400, { error: 'bad_symbol' });

    if (action === 'remove') {
      await sql`DELETE FROM signal_alerts WHERE user_id = ${u.id} AND symbol = ${symbol}`;
      return json(res, 200, { ok: true, alerts: await list(u.id) });
    }

    if (action === 'add' || action === 'test') {
      if (action === 'test' && !(await throttle('test:' + u.id, TEST_MIN_GAP_MS))) return json(res, 429, { error: 'wait_a_minute' });
      if (action === 'add') {
        const have = await sql`SELECT symbol FROM signal_alerts WHERE user_id = ${u.id}`;
        if (!have.some(r => r.symbol === symbol) && have.length >= MAX_PER_USER) return json(res, 400, { error: 'limit', max: MAX_PER_USER });
      }
      const sig = await signalFor(symbol);
      if (sig.error) return json(res, sig.error === 'unknown_symbol' ? 400 : 502, { error: sig.error });
      if (action === 'add') {
        await sql`INSERT INTO signal_alerts (user_id, symbol, last_call, last_close)
          VALUES (${u.id}, ${symbol}, ${sig.call}, ${sig.closeTime})
          ON CONFLICT (user_id, symbol) DO UPDATE SET last_call = ${sig.call}, last_close = ${sig.closeTime}`;
        await startTrade(u.id, symbol, sig);
      }
      const sent = await emailSignal(req, u.email, u.id, symbol, sig, action === 'add' ? 'subscribed' : 'test', null);
      return json(res, 200, {
        ok: true, call: sig.call, net: sig.net, emailed: !!sent.sent, emailError: sent.sent ? null : sent.error,
        alerts: await list(u.id)
      });
    }
    return json(res, 400, { error: 'bad_action' });
  } catch (e) {
    console.error('[aryx] alerts', e);
    return json(res, 500, { error: 'alerts_failed' });
  }
};
