/* ============================================================
   Aryx Scorecard: were the Terminal's signals right?

   Two records, never mixed:
     live   GET /api/scorecard: signals written down when they fired, before their result was known
     past   js/scorecard-past.json: the same signals replayed over the last 12 months with the same code
            (api/_lib/score.js) on the coins that are the biggest today
   ============================================================ */
(function () {
  'use strict';
  var card = document.getElementById('scoreCard');
  if (!card) return;
  var HOUR = 36e5, DAY = 864e5, HOLD = { day: 3 * DAY, '4h': DAY, '1h': DAY }, ENOUGH = 30, PAGE = 25, LIMIT = 1500;
  var KINDS = [['trend', 'day', 1], ['trend', 'day', -1], ['early', 'day', 1], ['early', 'day', -1], ['entry', '4h', 1], ['entry', '1h', 1], ['entry', 'day', 1]];
  var LABEL = ['▲ Trend up', '▼ Trend down', '▲ Early buy', '▼ Early sell', '● Entry, 4h', '● Entry, 1h', '● Entry, daily'];
  var past = null, live = null, liveErr = false, view = 'past', coin = '', shown = PAGE, busy = null, first = true, rows = [], byCoin = {};
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pc = function (v) { return (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1) + '%'; };
  var n0 = function (v) { return Number(v).toLocaleString('en-US'); };
  var day = function (ms, y) { return new Date(ms).toLocaleDateString(undefined, y ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }); };
  var ago = function (ms) { var m = Math.max(0, Math.round((Date.now() - ms) / 6e4)); return m < 2 ? 'just now' : m < 90 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
  function price(v) { v = AryxFX.v(+v); return AryxFX.s() + v.toLocaleString('en-US', v >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4 }); }
  function kindOf(r) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === r.kind && KINDS[i][1] === r.tf && KINDS[i][2] === r.side) return i; return -1; }

  /* ---------- data ---------- */
  function getPast() {
    if (past) return Promise.resolve();
    return fetch('js/scorecard-past.json?v=1').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { past = j; });
  }
  function getLive() {
    return fetch('/api/scorecard').then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (j) { live = j && j.ready ? j : null; liveErr = !live; })
      .catch(function () { liveErr = true; });
  }
  function merge() {
    rows = []; byCoin = {};
    (live && live.signals || []).forEach(function (s) {
      var k = kindOf(s); if (k < 0) return;
      rows.push({ c: s.c, k: k, at: s.at, p: s.p, end: s.end, ret: s.ret == null ? null : s.ret * 100, ok: s.ok, src: s.live ? 'live' : 'late' });
    });
    (past ? past.sig : []).forEach(function (s) {
      var c = past.coins[s[0]][0], at = s[2] * HOUR, ok = s[6] < 0 ? null : !!s[6];
      if (ok !== null) { var b = byCoin[c] = byCoin[c] || KINDS.map(function () { return [0, 0]; }); b[s[1]][0]++; if (ok) b[s[1]][1]++; }
      rows.push({ c: c, k: s[1], at: at, p: s[3], end: s[4] ? s[4] * HOUR : null, ret: ok === null && s[5] === 0 ? null : s[5] / 100, ok: ok, src: 'past' });
    });
    rows.sort(function (a, b) { return b.at - a.at; });
  }
  function stale() { return !live || !live.lastRun || Date.now() - live.lastRun > HOUR; }

  /* ---------- the three signals ---------- */
  function totals() {
    if (view === 'past') return past ? past.sum : null;
    if (!live || !live.started) return null;
    return KINDS.map(function (q) {
      var t = (live.totals || []).filter(function (x) { return x.kind === q[0] && x.tf === q[1] && x.side === q[2]; })[0];
      return t ? { n: t.done, open: t.total - t.done, right: t.right, avg: t.avg == null ? null : t.avg * 100 } : { n: 0, open: 0, right: 0, avg: null };
    });
  }
  function meter(name, t, ref, ifRight) {
    var few = view === 'live' && t.n < ENOUGH, p = t.n ? Math.round(100 * t.right / t.n) : null;
    var tip = p == null ? '' : t.right + ' of ' + t.n + ' right' + (ref != null ? '. By chance: ' + ref + ' of 100' : '');
    return '<div class="sc-m"><div class="sc-mh"><span>' + name + '</span><b>' + (p == null ? '—' : few ? t.right + ' of ' + t.n : p + ' of 100') + '</b></div>' +
      '<div class="sc-bar" title="' + tip + '"><i style="width:' + (p == null ? 0 : p) + '%"></i>' + (ref != null ? '<em style="left:' + ref + '%"></em>' : '') + '</div>' +
      '<div class="sc-ms">' + (t.n ? n0(t.n) + ' finished' : 'none finished yet') + (t.open ? ', ' + n0(t.open) + (view === 'past' ? ' still open' : ' waiting') : '') + (ref != null ? ' · by chance ' + ref : '') + (few && t.n ? ' · too few to judge' : '') + (ifRight || '') + '</div></div>';
  }
  function tiles() {
    var t = totals(), P = past ? past.sum : null;
    if (!t) return '<div class="sc-empty">' + (view === 'past' ? 'The 12-month check could not be loaded.' :
      liveErr ? 'The live record could not be loaded. The 12-month check still works.' : 'The live record has not started yet. It starts with the first check on the live site.') + '</div>';
    var ref = function (i) { return P ? P[i].chance : null; };
    var money = function (i) {
      var x = t[i], up = KINDS[i][2] > 0, mv = function (v) { return ((v > 0) === up ? 'rose ' : 'fell ') + Math.abs(v).toFixed(1) + '%'; };
      return view === 'past' ? '<br>Price ' + mv(x.win) + ' when right, ' + mv(x.loss) + ' when wrong' : x.avg != null && x.n ? '<br>Price ' + mv(x.avg) + ' on average' : '';
    };
    var box = function (h, q, body, foot) { return '<div class="s3-c"><div class="s3-h">' + h + '<span>' + q + '</span></div>' + body + '<div class="s3-r">' + foot + '</div></div>'; };
    return '<div class="s3 sc-t">' +
      box('Trend signal', 'Which way?', meter('▲ Up', t[0], null, money(0)) + meter('▼ Down', t[1], null, money(1)),
        'Right = following it from start to end made money after fees. Most are small losses; a few big wins have to pay for them.') +
      box('Early signal', 'Is it turning?', meter('▲ Early buy', t[2], ref(2), money(2)) + meter('▼ Early sell', t[3], ref(3), money(3)),
        'Right = the Trend signal confirmed it within 20 days.') +
      box('Entry signal', 'Buy now?', meter('On the 4h chart', t[4], ref(4), money(4)) + meter('On the 1h chart', t[5], ref(5), money(5)) + meter('On the daily chart', t[6], ref(6), money(6)),
        'Right = the price was higher 24 hours later (daily chart: 3 days).') +
      '</div>';
  }
  function verdict() {
    if (view === 'live') {
      if (!live || !live.started) return '';
      var all = totals(), n = all.reduce(function (a, x) { return a + x.n + x.open; }, 0), d = all.reduce(function (a, x) { return a + x.n; }, 0);
      return 'Started <b>' + day(live.started, 1) + '</b>. <b>' + n0(n) + '</b> signals saved the moment they were seen, before anyone could know the result; <b>' + n0(d) + '</b> have finished.' + (d < 100 ? ' It needs a few weeks before the numbers mean much.' : '');
    }
    if (!past) return '';
    var s = past.sum, T = function (i) { return s[i].then[0] + ' (chance ' + s[i].then[1] + ')'; };
    return '<b>' + n0(past.sig.length) + '</b> signals on ' + past.coins.length + ' coins, ' + day(past.from, 1) + ' to ' + day(past.to, 1) + ', replayed with the same code the Terminal uses. ' +
      '<b>These numbers flatter the signals a little</b>, because today\'s biggest coins are the ones that did well. On the 100 most traded coins at the time: early buy ' + T(2) + ', 4h entry ' + T(4) + ', 1h entry ' + T(5) + ', trend up ' + s[0].then[0] + '.';
  }

  /* ---------- the coins ---------- */
  function nowOf(c) {
    var s = c.now; if (!s) return null;
    var e = s.entry && Date.now() < s.entry.at + HOLD[s.entry.tf] ? s.entry : null;
    return { trend: s.trend, since: s.since, early: s.early ? s.early.side : 0, entry: e };
  }
  function coinList() {
    var L = live && live.coins && live.coins.length ? live.coins : past ? past.coins.map(function (c) { return { s: c[0], n: c[1], r: c[2], id: c[3], now: null }; }) : [];
    return L.map(function (c) { return { s: c.s, n: c.n, r: c.r, id: c.id, now: nowOf(c), rec: byCoin[c.s] || null }; });
  }
  function rate(rec, ks) {
    var n = 0, r = 0; if (rec) ks.forEach(function (k) { n += rec[k][0]; r += rec[k][1]; });
    return n ? '<b>' + r + '</b><small> of ' + n + '</small>' : '<small>none</small>';
  }
  function coins() {
    var L = coinList(), has = L.some(function (c) { return c.now; }), f = $('scNow').value, q = $('scFind').value.trim().toLowerCase();
    $('scNow').hidden = !has;
    if (!has) f = '';
    var S = L.filter(function (c) {
      if (q && (c.s + ' ' + c.n).toLowerCase().indexOf(q) < 0) return false;
      var w = c.now;
      return !f || (w && (f === 'entry' ? w.entry : f === 'early' ? w.early : f === 'up' ? w.trend > 0 : w.trend < 0));
    });
    if (!S.length) return '<div class="sc-empty">' + (q ? 'No coin matches that search.' : f === 'entry' ? 'No coin has an Entry signal right now. They only fire in an uptrend while Bitcoin\'s trend score is above zero.' : 'No coin has that signal right now.') + '</div>';
    return '<div class="sc-w"><table class="sc-tb"><thead><tr><th>Coin</th>' + (has ? '<th>Now: Trend</th><th>Early</th><th>Entry</th>' : '') +
      '<th class="r">Trend up</th><th class="r">Early buy</th><th class="r">Early sell</th><th class="r">Entry</th></tr></thead><tbody>' +
      S.map(function (c) {
        var w = c.now;
        return '<tr data-c="' + esc(c.s) + '"' + (coin === c.s ? ' class="on"' : '') + '><td><button class="sc-c" title="Show the signals of ' + esc(c.s) + '">' + esc(c.s) + '</button><small> ' + esc(c.n) + '</small></td>' +
          (has ? '<td>' + (!w ? '—' : w.trend > 0 ? '<span class="up">▲ Up</span>' : w.trend < 0 ? '<span class="dn">▼ Down</span>' : '<small>No trend</small>') + (w && w.trend ? '<small class="sc-si"> since ' + day(w.since) + '</small>' : '') + '</td><td>' +
            (w && w.early ? (w.early > 0 ? '<span class="up">▲ Buy</span>' : '<span class="dn">▼ Sell</span>') : '<small>—</small>') + '</td><td>' +
            (w && w.entry ? '<span class="up">● ' + (w.entry.tf === 'day' ? 'Daily' : w.entry.tf) + '</span><small> ' + ago(w.entry.at) + '</small>' : '<small>—</small>') + '</td>' : '') +
          '<td class="r">' + rate(c.rec, [0]) + '</td><td class="r">' + rate(c.rec, [2]) + '</td><td class="r">' + rate(c.rec, [3]) + '</td><td class="r">' + rate(c.rec, [4, 5, 6]) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ---------- the signals ---------- */
  function list() {
    var k = $('scKind').value, o = $('scRes').value;
    var L = rows.filter(function (r) {
      return (view === 'live' ? r.src !== 'past' : r.src === 'past') && (!coin || r.c === coin) && (!k || KINDS[r.k][0] === k) &&
        (!o || (o === 'right' ? r.ok === true : o === 'wrong' ? r.ok === false : r.ok == null));
    });
    var cut = view === 'live' && live && live.signals && live.signals.length >= LIMIT;       // older ones count in the totals but are not sent
    var h = '<div class="sc-n">' + (coin ? '<button id="scAll" class="sc-chip">' + esc(coin) + ' <span aria-hidden="true">✕</span><i>show all coins</i></button>' : '') + (cut ? 'From the latest ' + LIMIT + ' signals: ' : '') + n0(L.length) + ' signal' + (L.length === 1 ? '' : 's') + '</div>';
    if (!L.length) return h + '<div class="sc-empty">' + (view === 'live' && !(live && live.started) ? 'Nothing saved yet.' : 'No signals match.') + '</div>';
    return h + '<div class="sc-l">' + L.slice(0, shown).map(function (r) {
      var up = KINDS[r.k][2] > 0, open = r.src === 'past' ? ' by ' + day(past.to) : ' so far', res = r.ok == null ? '<b class="wt">… ' + (r.src === 'past' ? 'Open' : 'Waiting') + '</b>' : r.ok ? '<b class="up">✓ Right</b>' : '<b class="dn">✗ Wrong</b>';
      // a SELL is scored on how far the price fell, so show the move of the price itself
      var mv = r.ret == null ? '' : '<small>price ' + pc(up ? r.ret : -r.ret) + (r.ok == null ? open : '') + '</small>';
      return '<button class="sc-s" data-c="' + esc(r.c) + '" data-tf="' + KINDS[r.k][1] + '" title="Open the chart"><span class="d">' + day(r.at) + (KINDS[r.k][1] === 'day' ? '' : '<small>' + new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</small>') + '</span>' +
        '<span class="c">' + esc(r.c) + '</span><span class="k ' + (up ? 'up' : 'dn') + '">' + LABEL[r.k] + (r.src === 'late' ? '<small> added late, not counted</small>' : '') + '</span><span class="p">' + price(r.p) + '</span><span class="r">' + res + mv + '</span></button>';
    }).join('') + '</div>' + (L.length > shown ? '<button id="scMore" class="ctool sc-more">Show more</button>' : '');
  }

  /* ---------- drawing ---------- */
  function status() {
    $('scStatus').textContent = live && live.lastRun ? 'checked ' + ago(live.lastRun) : live ? '' : liveErr ? 'live record offline' : '';
    [].forEach.call($('scMode').children, function (b) { var on = b.dataset.v === view; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
  }
  function drawCoins() { $('scCoins').innerHTML = coins(); }
  function drawList() { $('scList').innerHTML = list(); }
  function draw() { status(); $('scSay').innerHTML = verdict(); $('scTiles').innerHTML = tiles(); drawCoins(); drawList(); }

  function load() {
    if (busy) return busy;
    if (!past) $('scTiles').innerHTML = '<div class="sc-empty">Loading the record…</div>';
    busy = Promise.all([getPast().catch(function () {}), getLive()]).then(function () {
      merge();
      if (first && live && (live.totals || []).reduce(function (a, x) { return a + x.done; }, 0) >= 100) view = 'live';      // enough real results: show those first
      first = false; draw(); busy = null;
      // nobody checked in the last hour: do it now, then show what is new
      if (!liveErr && stale()) {
        $('scStatus').textContent = 'checking for new signals…';
        fetch('/api/scorecard?run=1').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
          if (!j || j.skipped) return;
          return fetch('/api/scorecard?fresh=' + Date.now()).then(function (r) { return r.json(); }).then(function (x) { if (x && x.ready) live = x; });
        }).catch(function () {}).then(function () { merge(); draw(); });
      }
    });
    return busy;
  }

  card.addEventListener('click', function (e) {
    var b = e.target.closest('#scMode button'); if (b) { view = b.dataset.v; shown = PAGE; draw(); return; }
    if (e.target.closest('#scMore')) { shown += 50; drawList(); return; }
    if (e.target.closest('#scAll')) { coin = ''; shown = PAGE; drawCoins(); drawList(); return; }
    var s = e.target.closest('.sc-s');
    if (s) {
      var c = coinList().filter(function (x) { return x.s === s.dataset.c; })[0] || { s: s.dataset.c, n: s.dataset.c };
      if (window.aryxOpenCoin) window.aryxOpenCoin(c, s.dataset.tf);
      return;
    }
    var t = e.target.closest('.sc-tb tbody tr');
    if (t) { coin = coin === t.dataset.c ? '' : t.dataset.c; shown = PAGE; drawCoins(); drawList(); if (coin) $('scListH').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  card.addEventListener('change', function (e) { if (e.target.id === 'scNow') drawCoins(); else if (e.target.id === 'scKind' || e.target.id === 'scRes') { shown = PAGE; drawList(); } });
  card.addEventListener('input', function (e) { if (e.target.id === 'scFind') drawCoins(); });
  window.addEventListener('aryx:fx', function () { if (rows.length) drawList(); });
  window.aryxLoadScore = load;
})();
