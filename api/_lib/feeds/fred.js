/* GET /api/fred?series=T10Y3M,BAMLH0A0HYM2,...
   Proxies economic series from FRED (Federal Reserve Bank of St. Louis,
   https://fred.stlouisfed.org). Used by the Macro tab's crisis / recession
   early-warning panel.

   NO KEY NEEDED: by default it reads FRED's public CSV download
   (fredgraph.csv). If FRED_API_KEY is set, the official JSON API is used
   first (falling back to CSV on any error).

   Responds { series: { ID: { latest, date, hist:[[date,value],...] } } }
   (hist is oldest-first, ~3 years thinned to <=160 points by default;
   ?days= and ?points= override the window). FRED data
   updates at most daily, so responses are cached at the edge for an hour. */
const https = require('https');
const { json } = require('../util');

var ALLOWED = {
  T10Y3M: 1,        // 10-year minus 3-month Treasury spread (NY Fed recession model input)
  T10Y2Y: 1,        // 10-year minus 2-year Treasury spread
  BAMLH0A0HYM2: 1,  // ICE BofA US High-Yield option-adjusted spread (credit stress)
  SAHMREALTIME: 1,  // Sahm-rule recession indicator (real-time)
  ICSA: 1,          // Initial jobless claims (weekly)
  NFCI: 1,          // Chicago Fed National Financial Conditions Index
  STLFSI4: 1,       // St. Louis Fed Financial Stress Index
  VIXCLS: 1,        // CBOE VIX close
  PERMIT: 1,        // New private housing permits (leading indicator)
  UMCSENT: 1,       // University of Michigan consumer sentiment
  RECPROUSM156N: 1, // Smoothed US recession probabilities (Chauvet-Piger)
  SP500: 1,         // S&P 500 index (daily close) — for the gold/silver vs stocks comparison
  NASDAQCOM: 1,     // Nasdaq Composite (daily close) — Traditional-markets fallback without a Twelve Data key
  DTWEXBGS: 1,      // Nominal broad US dollar index (daily) — DXY fallback
  DGS10: 1,         // 10-year Treasury constant-maturity yield (daily) — bond/yield fallback
  WALCL: 1,         // Fed total assets (weekly, $M) — net-liquidity input
  WTREGEN: 1,       // Treasury General Account (weekly avg, $M) — net-liquidity input
  RRPONTSYD: 1,     // Overnight reverse repo (daily, $B) — net-liquidity input
  M2SL: 1,          // M2 money supply (monthly, $B)
  DFII10: 1,        // 10-year TIPS real yield (daily, %)
  // global economy, energy & uncertainty (Macro tab)
  GASDESW: 1,       // US No. 2 diesel retail price (weekly, $/gal)
  GASREGW: 1,       // US regular gasoline retail price (weekly, $/gal)
  DCOILBRENTEU: 1,  // Brent crude spot (daily, $/bbl)
  DHOILNYH: 1,      // NY Harbor No. 2 heating oil / diesel spot (daily, $/gal)
  DHHNGSP: 1,       // Henry Hub natural gas spot (daily, $/MMBtu)
  CPIAUCSL: 1,      // US CPI, all items (monthly index)
  UNRATE: 1,        // US unemployment rate (monthly, %)
  DFF: 1,           // Effective federal funds rate (daily, %)
  A191RL1Q225SBEA: 1, // US real GDP growth (quarterly, % annualised)
  USEPUINDXD: 1,    // US economic policy uncertainty, news-based (daily)
  GEPUCURRENT: 1,   // Global economic policy uncertainty (monthly)
  CP0000EZ19M086NEST: 1 // Euro-area HICP inflation (monthly index)
};
var MAX_SERIES = 12, MAX_POINTS = 160;
var HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; AryxMacro/1.0)', 'Accept': 'text/csv,application/json,*/*' };
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

/* GET over HTTP/1.1 with Node's https module. FRED's servers reset the
   HTTP/2 streams that the built-in fetch opens from Vercel production
   (ERR_HTTP2_STREAM_ERROR), so FRED is always fetched this way. */
function getText(url, hops) {
  hops = hops || 0;
  return new Promise(function (resolve, reject) {
    var req = https.get(url, { headers: HEADERS, timeout: 15000 }, function (res) {
      var code = res.statusCode;
      if (code >= 300 && code < 400 && res.headers.location && hops < 3) {
        res.resume();
        return resolve(getText(new URL(res.headers.location, url).toString(), hops + 1));
      }
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve({ status: code, text: Buffer.concat(chunks).toString('utf8') }); });
      res.on('error', reject);
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

// Official API (needs FRED_API_KEY)
async function fromApi(id, key, start) {
  var url = 'https://api.stlouisfed.org/fred/series/observations' +
    '?series_id=' + id + '&api_key=' + encodeURIComponent(key) +
    '&file_type=json&sort_order=asc&observation_start=' + start;
  var r = await getText(url);
  if (r.status !== 200) throw new Error('fred_api_' + r.status);
  var data = JSON.parse(r.text);
  return (data && data.observations || []).map(function (o) { return [o && o.date, o && o.value]; });
}

// Public CSV download (no key): "observation_date,SERIES\n2024-01-02,1.23\n..."
async function fromCsv(id, start) {
  var url = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + id + '&cosd=' + start;
  var r = await getText(url);
  if (r.status !== 200) throw new Error('fred_csv_' + r.status);
  var text = r.text;
  return text.split(/\r?\n/).map(function (line) {
    var c = line.split(',');
    return [String(c[0] || '').trim(), String(c[1] || '').trim()];
  });
}

async function fetchSeries(id, key, days, maxPoints) {
  var start = isoDaysAgo(days), raw = null;
  if (key) { try { raw = await fromApi(id, key, start); } catch (e) { raw = null; } }
  if (!raw || !raw.length) raw = await fromCsv(id, start);
  var obs = raw
    .filter(function (o) { return DATE_RE.test(o[0]) && o[1] !== '' && o[1] !== '.' && isFinite(+o[1]); })
    .map(function (o) { return [o[0], +o[1]]; });
  if (!obs.length) return null;
  // thin long daily series, always keeping the most recent observation
  var hist = obs;
  if (obs.length > maxPoints) {
    var step = obs.length / maxPoints;
    hist = [];
    for (var i = 0; i < maxPoints - 1; i++) hist.push(obs[Math.floor(i * step)]);
    hist.push(obs[obs.length - 1]);
  }
  var last = obs[obs.length - 1];
  return { latest: last[1], date: last[0], hist: hist };
}

module.exports = async function handler(req, res) {
  var q = req.query || {};
  var key = process.env.FRED_API_KEY;
  var ids = String(q.series || '').split(',')
    .map(function (s) { return s.trim().toUpperCase(); })
    .filter(function (s, i, a) { return ALLOWED[s] && a.indexOf(s) === i; })
    .slice(0, MAX_SERIES);

  if (!ids.length) return json(res, 400, { error: 'unsupported_series' });
  // optional window: ?days=400&points=300 (defaults: ~3 years thinned to 160 points)
  var days = Math.max(30, Math.min(1500, parseInt(q.days, 10) || (3 * 365 + 30)));
  var maxPoints = Math.max(20, Math.min(400, parseInt(q.points, 10) || MAX_POINTS));

  var out = {};
  await Promise.all(ids.map(function (id) {
    return fetchSeries(id, key, days, maxPoints)
      .then(function (s) { if (s) out[id] = s; })
      .catch(function (e) { console.error('[aryx] fred', id, e && e.message, (e && e.code) || (e && e.cause ? (e.cause.code || e.cause.message || String(e.cause)) : '')); });
  }));

  if (Object.keys(out).length) res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=7200');
  return json(res, 200, { series: out });
};
