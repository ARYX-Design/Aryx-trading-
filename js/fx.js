/* ============================================================
   Aryx currency — show prices in US dollars or euros.

   All market data arrives in USD / USDT. In euro mode every amount is
   divided by the live EUR/USDT rate (Binance; the ECB rate via
   Frankfurter as a fallback), refreshed every 15 minutes. Charts are
   converted at today's rate, so older candles are "today's euros".
   Signals don't change: they are ratios, the same in any currency.

   AryxFX.v(usd)          amount in the shown currency
   AryxFX.toUsd(x)        shown currency → USD (for amounts people type)
   AryxFX.s()             '$' or '€'
   AryxFX.m(usd,min,max)  '€1,234.56' (sign-aware)
   AryxFX.compact(usd)    '€1.2M'
   AryxFX.set('EUR'|'USD') switch; fires window event 'aryx:fx'
   ============================================================ */
(function () {
  'use strict';
  var KEY = 'aryx.currency', RKEY = 'aryx.fxrate';
  var want = 'USD', rate = null, at = 0;      // rate = USD (USDT) per 1 EUR
  try { if (localStorage.getItem(KEY) === 'EUR') want = 'EUR'; } catch (e) {}
  try {
    var c = JSON.parse(localStorage.getItem(RKEY) || 'null');
    if (c && c.r > 0.5 && c.r < 2.5) { rate = c.r; at = c.at || 0; }
  } catch (e) {}

  function on() { return want === 'EUR' && rate > 0; }
  function fire() { try { window.dispatchEvent(new Event('aryx:fx')); } catch (e) {} }
  function ok(v) { v = parseFloat(v); if (!(v > 0.5 && v < 2.5)) throw new Error('bad rate'); return v; }

  function fetchRate() {
    var hosts = ['https://api.binance.com', 'https://data-api.binance.vision'], i = 0;
    function next() {
      if (i >= hosts.length) return Promise.reject(new Error('no rate'));
      return fetch(hosts[i++] + '/api/v3/ticker/price?symbol=EURUSDT')
        .then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { return ok(j && j.price); })
        .catch(next);
    }
    return next().catch(function () {
      return fetch('https://api.frankfurter.app/latest?from=EUR&to=USD')
        .then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { return ok(j && j.rates && j.rates.USD); });
    });
  }
  var busy = null;
  function refresh() {
    if (busy) return busy;
    busy = fetchRate().then(function (v) {
      var wasOn = on(), moved = !rate || Math.abs(v - rate) / rate > 0.0005;
      rate = v; at = Date.now();
      try { localStorage.setItem(RKEY, JSON.stringify({ r: v, at: at })); } catch (e) {}
      if (want === 'EUR' && (moved || !wasOn)) fire();
      paint();
    }).catch(function () {}).then(function () { busy = null; });
    return busy;
  }

  function fmt(x, min, max) {
    return Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  var FX = {
    cur: function () { return on() ? 'EUR' : 'USD'; },
    wanted: function () { return want; },
    s: function () { return on() ? '€' : '$'; },
    v: function (x) { return (on() && x != null && isFinite(x)) ? x / rate : x; },
    toUsd: function (x) { return (on() && x != null && isFinite(x)) ? x * rate : x; },
    rate: function () { return rate; },
    m: function (usd, min, max) {
      if (usd == null || !isFinite(usd)) return '—';
      var x = FX.v(+usd);
      if (min == null) min = 2;
      if (max == null) max = Math.max(min, 2);
      return (x < 0 ? '-' : '') + FX.s() + fmt(x, Math.min(min, max), max);
    },
    compact: function (usd) {
      if (usd == null || !isFinite(usd)) return '—';
      var x = FX.v(+usd), a = Math.abs(x), s = (x < 0 ? '-' : '') + FX.s();
      if (a >= 1e12) return s + (a / 1e12).toFixed(2) + 'T';
      if (a >= 1e9) return s + (a / 1e9).toFixed(1) + 'B';
      if (a >= 1e6) return s + (a / 1e6).toFixed(1) + 'M';
      if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
      return s + a.toFixed(0);
    },
    set: function (c) {
      want = c === 'EUR' ? 'EUR' : 'USD';
      try { localStorage.setItem(KEY, want); } catch (e) {}
      paint();
      if (want === 'EUR' && !rate) { refresh(); return; }
      fire();
      if (want === 'EUR' && Date.now() - at > 15 * 60e3) refresh();
    }
  };
  window.AryxFX = FX;

  /* the $ / € switch: any element with [data-fx-switch] gets two buttons */
  function paint() {
    var els = document.querySelectorAll('[data-fx-switch]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el.__fx) {
        el.__fx = true;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', 'Currency');
        el.innerHTML = '<button type="button" data-cur="USD">$ USD</button><button type="button" data-cur="EUR">€ EUR</button>';
        el.addEventListener('click', function (e) {
          var b = e.target.closest && e.target.closest('[data-cur]');
          if (b) FX.set(b.getAttribute('data-cur'));
        });
      }
      var bs = el.querySelectorAll('[data-cur]');
      for (var j = 0; j < bs.length; j++) {
        var mine = bs[j].getAttribute('data-cur') === want;
        bs[j].className = mine ? 'on' : '';
        bs[j].setAttribute('aria-pressed', mine ? 'true' : 'false');
      }
      el.title = want === 'EUR'
        ? (rate ? '1 € = $' + rate.toFixed(4) + ' (live EUR/USDT)' : 'Loading the EUR rate…')
        : 'Prices in US dollars';
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint); else paint();

  if (want === 'EUR' || Date.now() - at > 6 * 3600e3) refresh();
  setInterval(function () { if (want === 'EUR' && !document.hidden) refresh(); }, 15 * 60e3);
})();
