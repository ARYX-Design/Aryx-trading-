/* ============================================================
   Aryx Mover Core — reads DexScreener pairs for Early Movers and Early Gems.
   One file for the app and for the tests, so what is measured is what is shown.

   1. pick()  — choose the pool that really represents a token
   2. read()  — turn it into honest numbers: real (sellable) liquidity, true age, order flow
   3. trap    — reasons a token must never be listed (fake liquidity, faked demand, sell traps)
   4. crash() — chance of losing half its price within 24 hours;  run() — chance of touching +50% within 24 hours
   5. rank()  — the two lists: run potential, marked down for crash risk

   Where 4 comes from: hourly candles of 86 tokens (6 hours – 90 days old, 28 Oct – 22 Dec 2026, 21,000 readings), every
   figure below measured on tokens the formula had not seen. Crash risk separates well (AUC 0.85), run potential fairly
   (0.79). DIRECTION does not: whatever the reading, the price was higher a day later about half the time.
   Known bias: only tokens still trading in December could be sampled, so real crash rates are higher than these.
   Tried and dropped, no effect: volume surge (last hour vs the six before). Buyers outnumbering sellers did nothing over a
   year of 43 larger coins; small tokens have no history of buyer counts to test it on.
   ============================================================ */
const MoverCore = (function () {
  'use strict';
  const n = x => { const v = +x; return isFinite(v) ? v : 0; };

  /* Real money in the pool. "Liquidity" on DEX sites adds up both sides, so a scammer can pair a billion worthless
     tokens with $50 and show $1B. What you can actually sell into is the quote side (SOL, ETH, USDC…). Twice that side
     equals the reported figure for a normal balanced pool, and exposes the fakes. */
  function realLiq(p) {
    const L = p.liquidity || {}, usd = n(L.usd), px = n(p.priceUsd);
    if (!usd) return 0;
    if (L.base == null || !px) return usd;
    return Math.max(0, Math.min(usd, 2 * (usd - n(L.base) * px)));
  }

  // Of all pools of one token, the one with the most real money and trading — not simply the biggest claim.
  function pick(pairs) {
    let best = null, bs = -1, born = Infinity;
    pairs.forEach(p => {
      if (!p || !p.baseToken) return;
      if (p.pairCreatedAt) born = Math.min(born, p.pairCreatedAt);
      const s = Math.sqrt((realLiq(p) + 1) * (n(p.volume && p.volume.h24) + 1));
      if (s > bs) { bs = s; best = p; }
    });
    return best && { pair: best, born: isFinite(born) ? born : null, deep: Math.max(...pairs.map(realLiq)) };   // born: a token is as old as its oldest pool
  }

  // Stablecoins, wrapped / bridged / staked coins and tokenized stocks are not "early setups"
  const ASSET_NAME = /\b(wrapped|bridged|staked|restaked|tokenized|tether|usd coin|stablecoin|wormhole)\b|\b(corporation|incorporated|inc\.|platforms|holdings|n\.v\.|plc)(\s|$)|\bxstock\b/i;
  const ASSET_SYM = /^(w|cb|cir|st|wst|we|r|jito|jup|m|b|ez|rs|lb|t|s)?(btc|eth|sol|bnb|matic|avax|pol|hype|xrp|zec)b?$|usd|^(dai|eurc|eurs|paxg|xaut|frax)$/i;
  function isAsset(sym, name, px, h24) {
    if (ASSET_NAME.test(name || '') || ASSET_SYM.test(String(sym || '').replace(/₮0?/g, 't'))) return true;
    return px > 0.985 && px < 1.015 && Math.abs(h24) < 0.6;                  // sits at one dollar
  }

  function read(pairOrPick, now) {
    const pk = pairOrPick.pair ? pairOrPick : { pair: pairOrPick, born: pairOrPick.pairCreatedAt || null }, p = pk.pair;
    const v = p.volume || {}, c = p.priceChange || {}, T = p.txns || {}, b = p.baseToken || {};
    const tx = k => { const x = T[k] || {}, buys = n(x.buys), sells = n(x.sells); return { buys, sells, all: buys + sells, bp: buys + sells ? buys / (buys + sells) : null }; };
    const m = {
      sym: b.symbol || '?', name: b.name || '', chain: p.chainId, addr: b.address, pair: p.pairAddress, url: p.url, dex: p.dexId,
      price: n(p.priceUsd), liqShown: n(p.liquidity && p.liquidity.usd), liq: realLiq(p), vol: n(v.h24), vh1: n(v.h1), vh6: n(v.h6),
      mcap: n(p.marketCap) || n(p.fdv), m5: n(c.m5), h1: n(c.h1), h6: n(c.h6), h24: n(c.h24),
      t1: tx('h1'), t6: tx('h6'), t24: tx('h24'), ageH: pk.born ? (now - pk.born) / 36e5 : 9999,
      social: ((p.info && p.info.socials) || []).length + ((p.info && p.info.websites) || []).length
    };
    m.buys = m.t1.buys; m.sells = m.t1.sells; m.bp = m.t1.all ? m.t1.bp : null;
    m.accel = m.vh6 > 0 ? m.vh1 / (m.vh6 / Math.min(6, Math.max(1, m.ageH))) : 0;     // last hour vs the hourly pace of the last six
    m.turn = m.liq > 0 ? m.vol / m.liq : 0;
    m.asset = isAsset(m.sym, m.name, m.price, m.h24);
    m.trap = trap(m);
    return m;
  }

  function trap(m) {
    if (m.liqShown > 5000 && m.liq < m.liqShown * 0.05) return 'fake liquidity — almost all of it is the token itself, not money you could sell into';
    const f = [m.t24, m.t6, m.t1].filter(t => t.all >= 60)[0];
    if (f && f.sells / f.all < 0.06) return 'only ' + f.sells.toLocaleString('en-US') + ' sells against ' + f.buys.toLocaleString('en-US') + ' buys — bots faking demand, or holders cannot sell';
    return '';
  }

  // ---- crash risk and run potential (logistic; weights fitted on the history above) ----
  const cl = (x, a, b) => Math.max(a, Math.min(b, x));
  const lg = (x, a, b) => cl((Math.log10(Math.max(x, 1e-9)) - Math.log10(a)) / (Math.log10(b) - Math.log10(a)), 0, 1);
  //              base    churn  up24h  down24h up6h   down6h up1h   down1h young  tinyCap thinPool settled
  const W_CRASH = [-4.659, 1.671, 1.241, 0.606, 0.264, 0.415, 0.511, 0.461, 0.638, 0.945, 0.412, -0.258];
  const W_RUN   = [-2.927, 0.798, 0.738, 0,     0.523, 0,     0.283, 0,     0.392, 1.439, 0.409, -0.369];   // no credit for falling
  function feats(m) {
    return [1, lg(m.turn, 1, 30), lg(Math.max(m.h24, 0) + 1, 11, 501), cl(-m.h24 - 10, 0, 60) / 60, cl(m.h6, 0, 80) / 80, cl(-m.h6 - 5, 0, 40) / 40,
      cl(m.h1, 0, 30) / 30, cl(-m.h1 - 2, 0, 20) / 20, 1 - lg(m.ageH, 72, 200), m.mcap ? 1 - lg(m.mcap, 1e5, 5e6) : 0.5, 1 - lg(m.liq, 1.5e4, 1.5e5), lg(m.ageH, 240, 2160)];
  }
  const prob = (w, x) => 1 / (1 + Math.exp(-w.reduce((a, b, i) => a + b * x[i], 0)));
  /* What really happened to tokens in each band, within 24 hours (%): halved = touched −50%, run = touched +50% */
  const RISK = [
    { id: 'low',     name: 'Low',     max: 0.05, halved: 2,  run: 8, halvedOld: 'under 1' },
    { id: 'medium',  name: 'Medium',  max: 0.15, halved: 7,  run: 33 },
    { id: 'high',    name: 'High',    max: 0.30, halved: 28, run: 45 },
    { id: 'extreme', name: 'Extreme', max: 9,    halved: 38, run: 55 }
  ];
  /* The same for run potential on its own. …Old: tokens over 90 days, measured apart afterwards (31 tokens, 24,000
     readings the formula had not seen): the order still holds, but in the low bands they move far less than young ones. */
  const RUN = [
    { id: 'low',    name: 'Low',    max: 0.12, run: 5, runOld: 1 },
    { id: 'medium', name: 'Medium', max: 0.25, run: 18 },
    { id: 'high',   name: 'High',   max: 9,    run: 43 }
  ];
  function judge(m) {
    const x = feats(m);
    m.crash = prob(W_CRASH, x); m.run = prob(W_RUN, x);
    // The formula is too kind to tokens that already doubled: up 100–200% in a day halved 15 times in 100, above 200% it was 40 or more
    // (this one rule was set on the same 86 tokens, so it still has to prove itself; the on-device track record will show)
    m.crash = Math.max(m.crash, m.h24 >= 200 ? 0.3 : m.h24 >= 100 ? 0.12 : 0);
    m.risk = m.ageH < 6 ? RISK[3] : RISK.filter(b => m.crash < b.max)[0];    // under 6 hours: too new to judge, and most collapse
    m.room = RUN.filter(b => m.run < b.max)[0];
    const old = m.ageH > 2160;
    m.halved = old && m.risk.halvedOld || m.risk.halved; m.ran = old && m.room.runOld || m.room.run;       // per 100, for the card
    m.risky = m.risk.id === 'high' || m.risk.id === 'extreme';
    m.s = m.ageH < 6 ? 0 : m.run * Math.max(0, 1 - m.crash / 0.15);          // run potential, marked down to nothing at 15% crash risk
    m.pct = Math.round(cl(m.s / 0.2, 0, 1) * 100);
    m.tags = tags(m);
    return m;
  }
  function tags(m) {
    const t = [], pc = v => Math.round(Math.abs(v)).toLocaleString('en-US') + '%';
    if (m.turn >= 10) t.push(['Churning ×' + m.turn.toFixed(0), 1]);
    if (m.h24 >= 60) t.push(['Already +' + (m.h24 > 999 ? '999%' : pc(m.h24)) + ' today', 1]);
    if (m.h24 <= -30 || m.h6 <= -20 || m.h1 <= -10) t.push(['Falling', 1]);
    if (m.h1 >= 20) t.push(['Spiking', 1]);
    if (m.ageH < 72) t.push(['Under 3 days old', 1]);
    if (m.liq < 25000) t.push(['Thin liquidity', 1]);
    if (m.h6 > 3 && m.h6 < 50 && m.h24 > 0 && m.h24 < 60 && Math.abs(m.h1) < 10) t.push(['Steady climb', 0]);
    if (m.ageH >= 72 && m.ageH < 336) t.push(['Past day three', 0]);
    if (m.liq >= 100000) t.push(['Deep liquidity', 0]);
    if (m.turn >= 0.3 && m.turn < 6) t.push(['Healthy turnover', 0]);
    return t;
  }

  // ---- the two lists ----
  function reject(m, kind) {
    if (m.trap) return 'trap';
    if (m.asset) return 'asset';
    if (m.copyOf) return 'copy';
    if (m.ageH < 6) return 'young';
    if (kind === 'gem') {
      if (m.ageH > 336 || m.mcap > 1e7) return 'other';                      // simply not a gem: older or bigger
      return m.mcap < 3e4 || m.liq < 1e4 || m.vol < 1.5e4 ? 'thin' : '';
    }
    return m.liq < 1.5e4 || m.vol < 2e4 ? 'thin' : '';
  }
  const eligible = (m, kind) => !reject(m, kind);
  const rising = m => m.h24 >= 5 && m.h6 >= 2 && m.h1 > -5;
  function rank(read, kind) {
    const list = [], out = {};
    read.forEach(m => {
      const why = reject(m, kind) || (kind === 'mv' && !rising(m) ? 'flat' : '');
      if (why) { out[why] = (out[why] || 0) + 1; return; }
      const c = Object.assign({}, m, { gem: kind === 'gem' });
      judge(c);
      if (c.risky) out.risk = (out.risk || 0) + 1;
      list.push(c);
    });
    list.sort((a, b) => b.s - a.s || a.crash - b.crash);
    return { list, out };
  }
  // The same ticker at under a fifth of the market cap of a properly traded token is an impostor, whoever launched it
  function copycats(read) {
    const top = {}, key = m => String(m.sym).toUpperCase().replace(/[^\p{L}\p{N}]/gu, '') || String(m.sym);   // an emoji-only ticker stays itself
    read.forEach(m => { if (m.trap || m.asset || m.liq < 5e4) return; const u = key(m); if (!top[u] || m.mcap > top[u].mcap) top[u] = m; });
    read.forEach(m => { const o = top[key(m)]; m.copyOf = o && o.addr !== m.addr && m.mcap < o.mcap * 0.2 ? o.sym.slice(0, 12) + ' on ' + o.chain : ''; });
  }

  return { realLiq, pick, read, isAsset, trap, judge, reject, eligible, rank, copycats, RISK, RUN };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MoverCore;
