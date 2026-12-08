/* ============================================================
   Aryx Signal Core — shared by the Terminal (browser) and the
   server (/api/alerts), so an email alert is computed with exactly
   the same maths the Terminal shows.

   Browser: loaded with <script src="js/signal-core.js"> before the
   Terminal script; everything below becomes a global, as before.
   Node:    require('../js/signal-core.js') returns the same functions.
   Pure functions only — no DOM, no network.
   ============================================================ */

// ---------- indicator math ----------
function ema(arr,p){const k=2/(p+1);let e=arr[0],out=[e];for(let i=1;i<arr.length;i++){e=arr[i]*k+e*(1-k);out.push(e)}return out}
function sma(arr,p){const out=[];for(let i=0;i<arr.length;i++){if(i<p-1){out.push(null);continue}let s=0;for(let j=i-p+1;j<=i;j++)s+=arr[j];out.push(s/p)}return out}
function rsi(arr,p=14){
  const out=[];let g=0,l=0;
  for(let i=1;i<arr.length;i++){
    const d=arr[i]-arr[i-1];
    if(i<=p){g+=Math.max(d,0);l+=Math.max(-d,0);out.push(null);
      if(i===p){g/=p;l/=p;out[out.length-1]=100-100/(1+g/(l||1e-9))}}
    else{g=(g*(p-1)+Math.max(d,0))/p;l=(l*(p-1)+Math.max(-d,0))/p;out.push(100-100/(1+g/(l||1e-9)))}
  }
  out.unshift(null);return out;
}
function boll(arr,p=20,m=2){
  const mid=sma(arr,p),up=[],lo=[];
  for(let i=0;i<arr.length;i++){
    if(mid[i]==null){up.push(null);lo.push(null);continue}
    let s=0;for(let j=i-p+1;j<=i;j++)s+=(arr[j]-mid[i])**2;
    const sd=Math.sqrt(s/p);up.push(mid[i]+m*sd);lo.push(mid[i]-m*sd);
  }
  return{mid,up,lo};
}
function stoch(arr,p=14,d=3,highs,lows){
  const H=highs||arr,L=lows||arr;      // standard %K uses the highest high / lowest low
  const k=[];for(let i=0;i<arr.length;i++){if(i<p-1){k.push(null);continue}
    let hi=-Infinity,lo=Infinity;for(let j=i-p+1;j<=i;j++){hi=Math.max(hi,H[j]);lo=Math.min(lo,L[j])}
    k.push((arr[i]-lo)/((hi-lo)||1e-9)*100)}
  const kc=k.map(v=>v==null?0:v);const dl=sma(kc,d).map((v,i)=>k[i]==null?null:v);
  return{k,d:dl};
}
function atr(highs,lows,closes,p=14){
  const tr=[];
  for(let i=0;i<closes.length;i++){
    if(i===0){tr.push(highs[i]-lows[i]);continue}
    const a=highs[i]-lows[i],b=Math.abs(highs[i]-closes[i-1]),c=Math.abs(lows[i]-closes[i-1]);
    tr.push(Math.max(a,b,c));
  }
  // Wilder's smoothing
  let a=tr.slice(0,p).reduce((x,y)=>x+y,0)/p;const out=[a];
  for(let i=p;i<tr.length;i++){a=(a*(p-1)+tr[i])/p;out.push(a)}
  return out[out.length-1]||0;
}
function mfi(highs,lows,closes,vols,p=14){
  const tp=closes.map((c,i)=>(highs[i]+lows[i]+c)/3);
  const out=[];
  for(let i=0;i<closes.length;i++){
    if(i<p){out.push(null);continue}
    let pos=0,neg=0;
    for(let j=i-p+1;j<=i;j++){
      const mf=tp[j]*(vols[j]||0);
      if(tp[j]>tp[j-1])pos+=mf; else if(tp[j]<tp[j-1])neg+=mf;
    }
    const mr=neg===0?100:pos/neg;
    out.push(100-100/(1+mr));
  }
  return out;
}
function cmf(highs,lows,closes,vols,p=20){
  const mfv=closes.map((c,i)=>{const hl=highs[i]-lows[i];const m=hl===0?0:((c-lows[i])-(highs[i]-c))/hl;return m*vols[i];});
  const out=[];
  for(let i=0;i<closes.length;i++){
    if(i<p-1){out.push(null);continue}
    let sm=0,sv=0;for(let j=i-p+1;j<=i;j++){sm+=mfv[j];sv+=vols[j];}
    out.push(sv===0?0:sm/sv);
  }
  return out;
}
function donchian(highs,lows,p=20){
  const up=[],lo=[],mid=[];
  for(let i=0;i<highs.length;i++){
    if(i<p){up.push(null);lo.push(null);mid.push(null);continue}
    let hi=-Infinity,lw=Infinity;
    for(let j=i-p;j<i;j++){if(highs[j]>hi)hi=highs[j];if(lows[j]<lw)lw=lows[j];}
    up.push(hi);lo.push(lw);mid.push((hi+lw)/2);
  }
  return{up,lo,mid};
}

// ===== SIGNAL CORE (v3) — built from a backtest on real candles =====
// Tested on 12 major coins (Binance data): daily 2018–2026, 4h 2022–2026, 1h 2023–2026, 15m 2025–2026.
// What held up, in both the older 70% and the most recent 30% of the data:
//  • DAILY horizon: trend-following works. A consensus of seven "follow" votes had positive
//    expectancy (portfolio t≈3.3; long-only it roughly halved the worst drawdown of buy-and-hold).
//    It is right about HALF the time candle-to-candle — the edge is big winners, small losers.
//  • "Fade" votes (RSI above/below the midline, upper/lower half of the Bollinger band, MFI and
//    Stochastic extremes) LOSE on daily candles. They are no longer direction votes.
//  • INTRADAY (15m/1h/4h): the chart's own fast trend signals have no edge (negative after fees).
//    The only thing with positive results is the DAILY trend. Given that direction, the next 5
//    candles went its way ~54% of the time when the chart was stretched AGAINST it (a pullback),
//    ~50% when neutral, and only ~46% when stretched WITH it (extended).
// So: direction = daily-horizon trend consensus; the chart's oversold/overbought state = entry timing.
const CORE_TH=0.57, CORE_H=5;            // net ≥4 of 7 votes to call a trend; track record looks 5 candles ahead
const CORE_VOTES=['EMA 12 vs 26','Price vs EMA 50','20-candle momentum','Price vs 20-candle average','20-candle breakout state','Money Flow above 50','Chaikin money flow'];
function coreSeries(d){
  const P=d.prices,H=d.highs||P,L=d.lows||P,V=d.vols,n=P.length;
  const sg=x=>x>0?1:x<0?-1:0;
  const e12=ema(P,12),e26=ema(P,26),e50=ema(P,50),s20=sma(P,20),mf=mfi(H,L,P,V,14),cm=cmf(H,L,P,V,20),dn=donchian(H,L,20);
  const r=rsi(P),st=stoch(P,14,3,H,L),b=boll(P);
  // breakout state: +1 after a close above the prior 20-candle high, until a close below the prior 20-candle low
  const state=new Array(n).fill(0);
  for(let i=1;i<n;i++)state[i]=dn.up[i]==null?0:P[i]>dn.up[i]?1:P[i]<dn.lo[i]?-1:state[i-1];
  const votesAt=i=>[sg(e12[i]-e26[i]), i>=50?sg(P[i]-e50[i]):0, i>=20?sg(P[i]/P[i-20]-1):0, s20[i]==null?0:sg(P[i]-s20[i]), state[i],
    mf[i]==null?0:sg(mf[i]-50), cm[i]==null?0:cm[i]>0.05?1:cm[i]<-0.05?-1:0];
  const T=new Array(n).fill(0),stretch=new Array(n).fill(0);
  for(let i=0;i<n;i++){
    if(i>=50)T[i]=votesAt(i).reduce((a,x)=>a+x,0)/7;
    if(r[i]==null||st.k[i]==null||b.lo[i]==null)continue;
    const bp=(P[i]-b.lo[i])/((b.up[i]-b.lo[i])||1);
    const lo=(r[i]<=35)+(st.k[i]<=20)+(bp<=0.15), hi=(r[i]>=65)+(st.k[i]>=80)+(bp>=0.85);
    stretch[i]=lo>=2?-1:hi>=2?1:0;       // −1 oversold, +1 overbought (two of three gauges agree)
  }
  return{T,stretch,votesAt};
}
// Daily anchor for intraday charts: the trend consensus of the last fully CLOSED daily candle.
function buildAnchor(day){
  if(!day||!day.prices||day.prices.length<60)return null;
  const cs=coreSeries(day),n=day.prices.length;
  const j=(day.times&&day.times[n-1]+864e5>Date.now())?n-2:n-1;
  return{tf:'day',T:cs.T[j],votes:cs.votesAt(j),times:day.times,Ts:cs.T.slice(0,j+1),raw:day};
}
// How this exact read has done on the loaded chart: each past candle's call vs the move over the next CORE_H candles.
function coreTrack(d,cs,anc,tfMs,mode){
  const P=d.prices,n=P.length,h=CORE_H;
  if(n<130||!d.times)return null;
  const g={buy:[0,0,0],sell:[0,0,0],pull:[0,0,0],up:0,tot:0};
  let k=0;
  for(let i=60;i+h<n;i++){
    let A;
    if(anc){const ct=d.times[i]+tfMs;while(k+1<anc.Ts.length&&anc.times[k+1]+864e5<=ct)k++;if(anc.times[k]+864e5>ct)continue;A=anc.Ts[k];}
    else A=cs.T[i];
    const f=P[i+h]/P[i]-1;if(f===0)continue;
    g.tot++;if(f>0)g.up++;
    const dir=A>=CORE_TH?1:A<=-CORE_TH?-1:0;if(!dir)continue;
    const sx=cs.stretch[i]*dir;
    if(mode!=='chart'&&sx>0)continue;                 // "extended" on an intraday chart = no call
    const t=dir>0?g.buy:g.sell;t[0]++;if(f*dir>0)t[1]++;t[2]+=f*dir;
    if(sx<0){g.pull[0]++;if(f*dir>0)g.pull[1]++;g.pull[2]+=f*dir;}
  }
  const pk=a=>({n:a[0],acc:a[0]?a[1]/a[0]:null,avg:a[0]?a[2]/a[0]:null});
  const nb=g.buy[0],ns=g.sell[0],nAll=nb+ns,base=g.tot?g.up/g.tot:0.5;
  const chance=nAll?(nb/nAll)*base+(ns/nAll)*(1-base):null;      // a coin-flip with the same buy/sell mix
  const acc=nAll?(g.buy[1]+g.sell[1])/nAll:null;
  return{h,bars:g.tot,baseUp:base,buy:pk(g.buy),sell:pk(g.sell),pull:pk(g.pull),n:nAll,acc,edge:acc==null?null:acc-chance};
}
function coreRead(d){
  const cs=coreSeries(d),n=d.prices.length,i=n-1;
  const tfMs={'15m':9e5,'1h':36e5,'4h':144e5}[d.tfKey]||0;
  const anc=tfMs&&d.anchor&&d.anchor.Ts&&d.anchor.Ts.length>=60?d.anchor:null;
  const mode=!tfMs?'chart':anc?'daily':'chart-fallback';
  const A=anc?anc.T:cs.T[i], votes=anc?anc.votes:cs.votesAt(i);
  const dir=A>=CORE_TH?1:A<=-CORE_TH?-1:0;
  const st=cs.stretch[i], sx=st*dir;
  const timing=!dir?(st<0?'oversold':st>0?'overbought':'none'):sx<0?'pullback':sx>0?'extended':'neutral';
  const strength=Math.max(0,Math.min(1,(Math.abs(A)-CORE_TH)/(1-CORE_TH)));
  let verdict,conf;
  if(!dir){verdict='neutral';conf=Math.round(Math.abs(A)/CORE_TH*35);}
  else if(mode==='chart'){verdict=dir>0?'buy':'sell';conf=Math.round(50+50*strength);}
  else if(timing==='extended'){verdict='neutral';conf=30;}
  else{verdict=dir>0?'buy':'sell';conf=Math.round(timing==='pullback'?65+25*strength:42+18*strength);if(mode==='chart-fallback')conf=Math.min(conf,45);}
  // displayed score: the consensus, kept inside the HOLD band when the call is to wait
  let composite=A;if(verdict==='neutral'&&Math.abs(composite)>=CORE_TH)composite=Math.sign(composite)*(CORE_TH-0.07);
  const net=Math.round(A*7),where=mode==='daily'?'Daily':'Chart';
  const notes=[];
  notes.push([dir>0?'buy':dir<0?'sell':(A>=0?'buy':'sell'),'TREND',where+' trend consensus '+(net>0?'+':'')+net+' of 7 — '+(dir>0?'uptrend':dir<0?'downtrend':'no clear trend (needs ±4)')+(mode==='chart-fallback'?' · no daily history for this asset, so this uses the chart itself (less reliable)':'')]);
  if(timing==='pullback')notes.push([dir>0?'buy':'sell','TIMING','Pullback in a '+(dir>0?'daily uptrend':'daily downtrend')+' — chart is stretched against the trend; historically the better entry zone']);
  if(timing==='extended')notes.push([dir>0?'sell':'buy','TIMING',(tfMs?'Extended — chart is stretched in the trend\'s direction; on intraday charts late entries here were wrong more often than right, so the call is to wait':'Extended — stretched in the trend\'s direction; strong daily trends often stay stretched')]);
  return{mode,A,net,votes,dir,timing,stretch:st,verdict,conf,composite,strength,notes,track:coreTrack(d,cs,anc,tfMs,mode),anchored:!!anc,intraday:!!tfMs};
}

// ===== Trade levels — measured on the signal's own trades, not guessed =====
// Replayed on real Binance candles (11 coins; daily 2018–2026, 4h from 2022, 1h from 2023, 15m from 2025; 0.1% fee/side):
//  · Best stop = the signal's own exit: the close where the trend consensus drops under ±4 of 7. Average loser ≈ −5%.
//    Fixed-%, ATR, trailing and structure stops all did worse (they shake you out of trades that then work).
//  · A wide SAFETY stop at 3× the DAILY ATR (intrabar) costs almost nothing and caps crash risk. Measured in
//    1h/15m ATRs instead, a "4×ATR" stop hit 50–80% of trades — the trend lives on the daily chart.
//  · Take-profits cut the big winners that pay for a ~30% win rate: selling everything at Target 2 dropped the
//    yearly return from +65% to +9% (daily), +22% → +4% (4h), +33% → +16% (1h).
// r = how far trades ran in their favour (in ATR(14) of that timeframe) before the exit, reached by 60/35/15% of them.
const LEVEL_STATS={
  day:{long:{n:1010,win:32,r:[0.53,1.83,6.09]},short:{n:1169,win:35,r:[0.55,1.25,3.17]},sig:65,tp:9,span:'2018–2026'},
  '4h':{long:{n:570,win:30,r:[1.22,3.41,11.32]},short:{n:720,win:33,r:[1.32,3.19,7.86]},sig:22,tp:4,span:'2022–2026'},
  '1h':{long:{n:430,win:32,r:[3.14,8.67,23.93]},short:{n:527,win:32,r:[2.92,6.65,16.13]},sig:33,tp:16,span:'2023–2026'},
  '15m':{long:{n:117,win:25,r:[5.28,14.36,37.73]},short:{n:177,win:35,r:[8.15,19.34,40.84]},sig:null,tp:null,span:'2025–2026'}
};
const TF_MS={'15m':9e5,'1h':36e5,'4h':144e5,day:864e5,week:6048e5,month:2592e6};
const SAFETY_DATR=3;
// The close (on the candle that closes next) at which the trend consensus crosses the ±4-of-7 line.
// kind 'up': lowest close that keeps/makes an uptrend call · 'down': highest close that keeps/makes a downtrend call.
const _crossCache=new Map();
function coreCrossPrice(src,tfMs,kind){
  if(!src||!src.prices||src.prices.length<60)return null;
  const nn=src.prices.length,ck=kind+'|'+nn+'|'+(src.times?src.times[nn-1]:0)+'|'+src.prices[0]+'|'+Math.round(Math.log(src.prices[nn-1])/0.001);
  if(_crossCache.has(ck))return _crossCache.get(ck);
  const res=coreCrossCompute(src,tfMs,kind);
  if(_crossCache.size>40)_crossCache.clear();
  _crossCache.set(ck,res);return res;
}
function coreCrossCompute(src,tfMs,kind){
  const n=src.prices.length,forming=!!(src.times&&src.times[n-1]+tfMs>Date.now());
  const P=src.prices.slice(),H=(src.highs||src.prices).slice(),L=(src.lows||src.prices).slice(),V=(src.vols||src.prices.map(()=>1)).slice();
  if(!forming){const c=P[n-1];P.push(c);H.push(c);L.push(c);V.push(V[n-1]||0);}   // next candle opens at the last close
  const k=P.length-1,h0=H[k],l0=L[k],last=P[k],d={prices:P,highs:H,lows:L,vols:V};
  const T=X=>{P[k]=X;H[k]=Math.max(h0,X);L[k]=Math.min(l0,X);return coreSeries(d).T[k];};
  const ok=kind==='up'?(X=>T(X)>=CORE_TH):(X=>T(X)>-CORE_TH);      // monotone: a higher close only adds bullish votes
  let lo=last*0.5,hi=last*1.6;
  if(ok(lo))return{px:null,beyond:'below'};
  if(!ok(hi))return{px:null,beyond:'above'};
  for(let i=0;i<20;i++){const m=(lo+hi)/2;if(ok(m))hi=m;else lo=m;}
  return{px:(lo+hi)/2};
}
function tradeLevels(d,core,price,atrV,verdict,full){
  const tf=d.tfKey||'day',tfMs=TF_MS[tf]||864e5,TS=LEVEL_STATS[tf]||null;
  const anc=core.mode==='daily'&&d.anchor&&d.anchor.raw?d.anchor.raw:null;
  const src=core.mode==='daily'?anc:d, srcMs=core.mode==='daily'?864e5:tfMs;
  let dAtr=anc?atr(anc.highs,anc.lows,anc.prices,14):tf==='day'?atrV:null;
  if(!dAtr||!isFinite(dAtr))dAtr=atrV*Math.sqrt(864e5/tfMs);          // daily-equivalent range
  const dir=core.dir>0?'long':core.dir<0?'short':'none',sg=core.dir<0?-1:1;
  const where=srcMs===864e5?'daily close':({'15m':'15m','1h':'1h','4h':'4h',week:'weekly',month:'monthly'}[tf]||'')+' close';
  const L={dir,active:verdict==='buy'||verdict==='sell',entry:price,atrV,atrPct:atrV/price*100,dAtr,where,tf,tfStats:TS,
    stats:TS&&dir!=='none'?(dir==='short'?TS.short:TS.long):null};
  L.safety=Math.max(price*0.001,price-sg*SAFETY_DATR*dAtr);
  L.safetyPct=(L.safety-price)/price*100;
  if(full&&src){
    if(dir!=='none'){const c=coreCrossPrice(src,srcMs,dir==='long'?'up':'down');if(c){L.exit=c.px;L.exitBeyond=c.beyond||null;}}
    else{const u=coreCrossPrice(src,srcMs,'up'),w=coreCrossPrice(src,srcMs,'down');L.buyAbove=u&&u.px;L.sellBelow=w&&w.px;}
  }
  if(L.exit!=null){L.exitPct=(L.exit-price)/price*100;L.exitNow=sg>0?price<L.exit:price>L.exit;}
  else if(L.exitBeyond)L.exitNow=(sg>0&&L.exitBeyond==='above')||(sg<0&&L.exitBeyond==='below');
  if(L.stats)L.tps=L.stats.r.map((m,i)=>{const v=Math.max(price*0.001,price+sg*m*atrV);return{v,pct:(v-price)/price*100,odds:[60,35,15][i],atr:m};});
  // fields the chart overlay and position sizer read
  L.sl=L.exit!=null?L.exit:L.safety;L.slPct=(L.sl-price)/price*100;
  if(L.tps){L.tp1=L.tps[0].v;L.tp2=L.tps[1].v;L.tp3=L.tps[2].v;L.tp1Pct=L.tps[0].pct;L.tp2Pct=L.tps[1].pct;L.tp3Pct=L.tps[2].pct;}
  return L;
}

if(typeof module!=='undefined'&&module.exports)module.exports={ema,sma,rsi,boll,stoch,atr,mfi,cmf,donchian,CORE_TH,CORE_H,CORE_VOTES,coreSeries,buildAnchor,coreTrack,coreRead,LEVEL_STATS,TF_MS,SAFETY_DATR,coreCrossPrice,coreCrossCompute,tradeLevels};
