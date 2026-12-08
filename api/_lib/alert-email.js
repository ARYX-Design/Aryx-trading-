/* The daily-signal alert email: what changed, what to do by hand, and
   the levels — the same exit line, safety stop and targets the
   Terminal shows. */

const CALL = { buy: 'BUY', sell: 'SELL', hold: 'HOLD' };
const COLOR = { buy: '#00e0a4', sell: '#ff3d5e', hold: '#9aa7c2' };

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  const d = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function pct(p) {
  if (p == null || !isFinite(p)) return '';
  return (p >= 0 ? '+' : '−') + Math.abs(p).toFixed(1) + '%';
}
function day(ms) {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function line(c, noneText) {
  if (!c) return '—';
  if (c.px != null) return money(c.px) + ' <span style="color:#6b7896">(' + pct(c.pct) + ')</span>';
  return '<span style="color:#9aa7c2">' + esc(noneText) + '</span>';
}

/* What to do by hand — written for spot buyers (buy, or sit in cash). */
function action(sig, prev, base) {
  const c = sig.call;
  if (c === 'buy') return {
    head: 'Uptrend confirmed on the daily close.',
    todo: 'Manual trade: buy ' + base + ' at market, then place the safety stop below as a stop-loss order on your exchange.'
  };
  if (c === 'sell') return prev === 'buy'
    ? { head: 'The uptrend is over and the trend is now down.', todo: 'Manual trade: sell your ' + base + ' — this is the signal\'s exit. Stay in cash.' }
    : { head: 'Downtrend on the daily close.', todo: 'Manual trade: don\'t buy. If you hold ' + base + ', the signal says sell and wait in cash.' };
  if (prev === 'buy') return {
    head: 'The uptrend ended on the daily close.',
    todo: 'Manual trade: sell your ' + base + ' — this is the signal\'s exit. Cancel the safety stop order once you\'re out.'
  };
  if (prev === 'sell') return {
    head: 'The downtrend ended, but there is no uptrend yet.',
    todo: 'Manual trade: nothing to do — wait for a BUY.'
  };
  return { head: 'No clear trend on the daily chart.', todo: 'Manual trade: nothing to do — wait for a BUY.' };
}

function rows(sig, base) {
  const R = [];
  const row = (k, v, note) => R.push(
    '<tr><td style="padding:8px 0;color:#9aa7c2;vertical-align:top;white-space:nowrap">' + k + '</td>' +
    '<td style="padding:8px 0 8px 14px;text-align:right;font-weight:700;color:#eaf0fb">' + v +
    (note ? '<div style="font-weight:400;color:#6b7896;font-size:12px;margin-top:2px">' + note + '</div>' : '') + '</td></tr>');
  row('Daily close', money(sig.price), day(sig.closeTime - 864e5) + ' candle · closed ' + day(sig.closeTime) + ' 00:00 UTC');
  if (sig.call === 'buy') {
    row('Exit line', line(sig.exit, sig.exit && sig.exit.beyond === 'below' ? 'no single close ends it tomorrow' : 'already below — exit'),
      'Sell when a daily close is below this. It moves every day. You\'ll get a warning if price drops below it during the day, and the sell email when the BUY ends.');
    row('Safety stop', money(sig.safety) + ' <span style="color:#6b7896">(' + pct(sig.safetyPct) + ')</span>',
      '3× the daily range (ATR). Put this on the exchange as a stop-loss — it catches a crash between closes. You\'ll get a stop-loss alert if price hits it.');
    (sig.targets || []).forEach((t, j) => row('Target ' + (j + 1), money(t.v) + ' <span style="color:#6b7896">(' + pct(t.pct) + ')</span>',
      t.odds + '% of past BUY signals got this far'));
  } else if (sig.call === 'sell') {
    row('SELL ends above', line(sig.holdAbove, 'no single close ends it'), 'a daily close above this turns it to HOLD');
    row('BUY above', line(sig.buyAbove, sig.buyAbove && sig.buyAbove.beyond === 'above' ? 'no single daily close can turn it BUY yet' : '—'));
  } else {
    row('BUY above', line(sig.buyAbove, sig.buyAbove && sig.buyAbove.beyond === 'above' ? 'no single daily close can turn it BUY yet' : '—'), 'on a daily close');
    row('SELL below', line(sig.sellBelow, sig.sellBelow && sig.sellBelow.beyond === 'below' ? 'no single daily close can turn it SELL yet' : '—'), 'on a daily close');
  }
  row('Trend votes', (sig.net > 0 ? '+' : sig.net < 0 ? '−' : '') + Math.abs(sig.net) + ' of 7', 'BUY needs +4 · SELL needs −4');
  return R.join('');
}

/* kind: 'flip' (signal changed), 'subscribed' (confirmation), 'test' */
function buildAlertEmail(o) {
  const sig = o.sig, base = o.symbol.replace(/USDT$/, ''), prev = o.prev || null;
  const C = CALL[sig.call], color = COLOR[sig.call];
  const a = action(sig, o.kind === 'flip' ? prev : null, base);
  const title = o.kind === 'subscribed' ? 'Alert on: ' + base + ' daily signal is ' + C
    : o.kind === 'test' ? 'Test: ' + base + ' daily signal is ' + C
    : base + ' daily signal: ' + C + (prev ? ' (was ' + CALL[prev] + ')' : '');
  const intro = o.kind === 'subscribed'
    ? 'You\'ll get an email whenever ' + base + '\'s daily signal changes. Here is where it stands now.'
    : o.kind === 'test' ? 'This is a test — here is ' + base + '\'s daily signal right now.' : a.head;
  const todo = o.kind === 'flip' ? a.todo
    : sig.call === 'buy' ? 'The BUY is already running. If you buy now, use the exit line and safety stop below.'
    : sig.call === 'sell' ? 'Trend is down — the signal says stay in cash.' : 'No trend — nothing to do yet.';
  const research = sig.call === 'buy' && sig.stats
    ? '<p style="color:#6b7896;font-size:12px;line-height:1.5;margin:14px 0 0">Measured on ' + sig.stats.n.toLocaleString('en-US') +
      ' past BUY signals (' + esc(sig.stats.span) + '): about ' + sig.stats.win + '% were winners, but the winners were big. ' +
      'Holding until the exit line made about +' + sig.stats.sig + '%/yr in the backtest; selling everything at Target 2 made +' + sig.stats.tp +
      '%/yr. Use the targets as milestones, not sell orders.</p>' : '';
  const html =
    '<div style="font-family:Inter,Arial,sans-serif;background:#070a12;padding:28px 12px;color:#eaf0fb">' +
    '<div style="max-width:480px;margin:auto;background:#101725;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:26px">' +
    '<div style="color:#6b7896;font-size:12px;letter-spacing:1px;text-transform:uppercase">Aryx · daily signal alert</div>' +
    '<div style="font-size:28px;font-weight:800;margin:8px 0 2px">' + esc(base) + ' <span style="color:' + color + '">' + C + '</span>' +
    (o.kind === 'flip' && prev ? ' <span style="font-size:14px;color:#6b7896;font-weight:600">was ' + CALL[prev] + '</span>' : '') + '</div>' +
    '<p style="margin:10px 0 6px;color:#eaf0fb">' + esc(intro) + '</p>' +
    '<p style="margin:0 0 16px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.04);border-left:3px solid ' + color + ';font-weight:600">' + esc(todo) + '</p>' +
    '<table style="width:100%;border-collapse:collapse;font-size:14px;color:#eaf0fb">' + rows(sig, base) + '</table>' +
    research +
    (o.appUrl ? '<div style="text-align:center;margin:22px 0 6px"><a href="' + esc(o.appUrl) + '" style="display:inline-block;padding:12px 22px;border-radius:10px;background:linear-gradient(120deg,#00e0a4,#4d7cff);color:#04110c;font-weight:800;text-decoration:none">Open in Aryx Terminal</a></div>' : '') +
    '<p style="color:#6b7896;font-size:12px;line-height:1.5;margin:18px 0 0">The signal is wrong on about half of individual days; in testing the edge came from small losses and a few big winners, so follow the exits rather than your gut. Not financial advice — you place every trade yourself.</p>' +
    '<p style="color:#6b7896;font-size:12px;margin:10px 0 0">Signal checked once a day after the 00:00 UTC close' +
    (sig.call === 'buy' ? '; stop-loss and exit line checked about every 15 minutes while the BUY runs.' : '.') +
    (o.unsubUrl ? ' <a href="' + esc(o.unsubUrl) + '" style="color:#9aa7c2">Stop alerts for ' + esc(base) + '</a>' : '') + '</p>' +
    '</div></div>';
  const text = title + '\n\n' + intro + '\n' + todo + '\n\nDaily close: ' + money(sig.price) +
    (sig.call === 'buy' ? '\nExit line: ' + (sig.exit && sig.exit.px != null ? money(sig.exit.px) : '—') + '\nSafety stop: ' + money(sig.safety) : '') +
    '\n\nNot financial advice.' + (o.appUrl ? '\n' + o.appUrl : '') + (o.unsubUrl ? '\nStop alerts: ' + o.unsubUrl : '');
  return { subject: 'Aryx · ' + title, html, text };
}

/* Stop-loss alerts between daily closes.
   kind 'stop': price traded at or below the safety stop from the BUY email.
   kind 'exit': price is below today's exit line — the BUY ends if the day closes there. */
function buildStopEmail(o) {
  const base = o.symbol.replace(/USDT$/, ''), stop = o.kind === 'stop';
  const color = stop ? '#ff3d5e' : '#ffc65c';
  const fromEntry = o.entry ? (o.price - o.entry) / o.entry * 100 : null;
  const left = Math.max(0, o.closeAt - (o.now || Date.now())), hh = Math.floor(left / 36e5), mm = Math.floor(left % 36e5 / 6e4);
  const closeIn = (hh ? hh + 'h ' : '') + mm + 'm';
  const title = stop
    ? base + ' hit the safety stop ' + money(o.stop)
    : base + ' is below the exit line ' + money(o.exit);
  const intro = stop
    ? base + ' traded down to ' + money(o.low) + ', at or below the safety stop ' + money(o.stop) + ' from your BUY alert.'
    : base + ' is at ' + money(o.price) + ', below today\'s exit line ' + money(o.exit) + '. The BUY only ends on a daily close, so this is an early warning.';
  const todo = stop
    ? 'If your stop-loss order was on the exchange, it has most likely sold — check your exchange. If you didn\'t place one, the plan says sell now and wait for the next BUY.'
    : 'If ' + base + ' closes below ' + money(o.exit) + ' at 00:00 UTC (in ' + closeIn + '), sell — you\'ll get the sell email then. If you can\'t watch it, selling now is the cautious choice.';
  const R = [];
  const row = (k, v, note) => R.push(
    '<tr><td style="padding:8px 0;color:#9aa7c2;vertical-align:top;white-space:nowrap">' + k + '</td>' +
    '<td style="padding:8px 0 8px 14px;text-align:right;font-weight:700;color:#eaf0fb">' + v +
    (note ? '<div style="font-weight:400;color:#6b7896;font-size:12px;margin-top:2px">' + note + '</div>' : '') + '</td></tr>');
  const vs = v => o.price ? ' <span style="color:#6b7896">(' + pct((v - o.price) / o.price * 100) + ')</span>' : '';
  row('Price now', money(o.price));
  if (stop) row('Low since the BUY', money(o.low));
  if (o.stop != null) row('Safety stop', money(o.stop) + (stop ? '' : vs(o.stop)), stop ? 'hit' : 'your stop-loss order');
  if (!stop && o.exit != null) row('Exit line', money(o.exit) + vs(o.exit), 'a daily close below this ends the BUY');
  if (o.entry) row('BUY close', money(o.entry), 'change since: ' + pct(fromEntry));
  const after = stop
    ? 'No more stop alerts for this trade. You\'ll still get the daily signal emails, and a new stop with the next BUY.'
    : 'One warning per day at most. If ' + base + ' recovers above the exit line before the close, the BUY carries on.';
  const html =
    '<div style="font-family:Inter,Arial,sans-serif;background:#070a12;padding:28px 12px;color:#eaf0fb">' +
    '<div style="max-width:480px;margin:auto;background:#101725;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:26px">' +
    '<div style="color:#6b7896;font-size:12px;letter-spacing:1px;text-transform:uppercase">Aryx · ' + (stop ? 'stop-loss alert' : 'exit warning') + '</div>' +
    '<div style="font-size:26px;font-weight:800;margin:8px 0 2px">' + esc(base) + ' <span style="color:' + color + '">' + (stop ? 'STOP HIT' : 'BELOW EXIT') + '</span></div>' +
    '<p style="margin:10px 0 6px;color:#eaf0fb">' + esc(intro) + '</p>' +
    '<p style="margin:0 0 16px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.04);border-left:3px solid ' + color + ';font-weight:600">' + esc(todo) + '</p>' +
    '<table style="width:100%;border-collapse:collapse;font-size:14px;color:#eaf0fb">' + R.join('') + '</table>' +
    '<p style="color:#6b7896;font-size:12px;line-height:1.5;margin:14px 0 0">' + esc(after) + '</p>' +
    (o.appUrl ? '<div style="text-align:center;margin:22px 0 6px"><a href="' + esc(o.appUrl) + '" style="display:inline-block;padding:12px 22px;border-radius:10px;background:linear-gradient(120deg,#00e0a4,#4d7cff);color:#04110c;font-weight:800;text-decoration:none">Open in Aryx Terminal</a></div>' : '') +
    '<p style="color:#6b7896;font-size:12px;line-height:1.5;margin:18px 0 0">Prices from Binance, checked about every 15 minutes, so the alert can arrive a little after the move. Not financial advice — you place every trade yourself.' +
    (o.unsubUrl ? ' <a href="' + esc(o.unsubUrl) + '" style="color:#9aa7c2">Stop alerts for ' + esc(base) + '</a>' : '') + '</p>' +
    '</div></div>';
  const text = title + '\n\n' + intro + '\n' + todo + '\n\nPrice now: ' + money(o.price) +
    (stop ? '\nLow since the BUY: ' + money(o.low) : '\nExit line: ' + money(o.exit)) +
    (o.stop != null ? '\nSafety stop: ' + money(o.stop) : '') + (o.entry ? '\nBUY close: ' + money(o.entry) : '') +
    '\n\n' + after + '\nNot financial advice.' + (o.appUrl ? '\n' + o.appUrl : '') + (o.unsubUrl ? '\nStop alerts: ' + o.unsubUrl : '');
  return { subject: 'Aryx · ' + (stop ? '🛑 ' : '⚠️ ') + title, html, text };
}

module.exports = { buildAlertEmail, buildStopEmail, money };
