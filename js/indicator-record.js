/* ============================================================
   Aryx indicator record — how often each reading on the Terminal's cards was right, measured on real
   Binance candles (daily: 77 coins incl. delisted and collapsed ones, 2018–2026 · 4h: 42 coins, 2020–2026 ·
   1h: 12 coins, 2021–2026 · 15m: 12 coins, 2025–2026). Closed candles only.

   ind[tf][card] = [calls, % right over the next 5 candles, % a coin flip with the same buy/sell mix gets,
                    average move per call in the call's direction (%, before fees), tag]
   tag: works = average move clearly above zero (95% interval, resampled by month), above 0.2% round-trip fees, and
                positive in every period (to 2022, 2023–24, 2025–26)
        thin  = right more often than chance, but the average move does not beat fees
        loses = acting on it lost money (95% interval below zero)
        none  = no reliable edge
   three = the Terminal's own Trend, Early and Entry signals (see js/signal-core.js).
   stock = the same daily calls on 51 US stocks and ETFs (Yahoo daily candles, 2007–2026). any = how often a random day was
           followed by a rise; sig / hold = yearly return of following the signal vs holding, sigDD / holdDD = worst drop.
   ============================================================ */
const IND_RECORD={
 stock:{n:51,span:'2007–2026',any:53.4,buy:{n:100644,right:53.3,avg:0.271},sell:{n:71244,right:46.0,avg:-0.313},sig:2.9,hold:11.3,sigDD:26,holdDD:58},
 span:{"day": "77 coins, 2018–2026", "4h": "42 coins, 2020–2026", "1h": "12 coins, 2021–2026", "15m": "12 coins, 2025–2026"},
 // The three signals, measured by running js/signal-core.js itself over the same candles (0.2% round-trip fees where money is quoted).
 // Rules chosen on data up to 2022; per = the share right in [to 2022, 2023–24, 2025–26].
 three:{
  // the Scorecard's check: last 12 months to 23 Dec 2026 on today's 100 biggest Binance coins, [right, by chance] of 100 (js/scorecard-past.json).
  // On the coins that were the most traded at the time: early buy 64 (44), early sell 80 (73), 4h entry 53 (43), 1h entry 49 (43), daily entry 49 (41)
  year:{trend:{buy:[25],sell:[36]},early:{buy:[69,50],sell:[78,70]},entry:{'4h':[56,46],'1h':[52,46],day:[57,45]}},
  // finished BUY / SELL trades: enter when the trend signal turns on, leave when it turns off
  trend:{buy:{n:5545,win:28,avgWin:41,avgLoss:-6,per:[30,31,23]},sell:{n:7309,win:35,avgWin:12,avgLoss:-6,per:[38,29,37]}},
  // conf = share that TREND confirmed within 20 days · rnd = the same for random days with Bitcoin on the same side
  // days / lead = how much sooner (median) and at how much better a price (average) than TREND · fail = average result when TREND never confirmed
  // trade = average result of all, held to the end of the trend · recent = the same in 2025–26 · stock = [conf, rnd] on the 51 stocks
  early:{buy:{n:1953,conf:71,rnd:47,per:[73,75,64],days:3,lead:7,fail:-14,trade:12,recent:-2},sell:{n:1627,conf:79,rnd:62,per:[80,80,77],days:3,lead:5,trade:0,recent:2},stock:{buy:[73,59],sell:[63,47]}},
  // right = price higher after 24 hours (daily: 3 days) · any = the same for any other moment in an uptrend
  // fresh = the finished 1h rule on 24 other coins (2023–26) that played no part in choosing it
  entry:{'4h':{n:2318,right:61,any:49,avg:1.4,per:[61,60,61]},'1h':{n:1212,right:62,any:50,avg:1.3,per:[64,63,58],fresh:{coins:24,n:1581,right:57,any:47}},day:{n:1122,right:60,any:49,avg:2.3,per:[63,59,56]},stock:{right:56,any:53}}
 },
 ind:{
  "day":{rsi:[16020, 53.7, 50.2, -1.405, "loses"],boll:[20453, 52.0, 50.3, -1.244, "loses"],ema:[161712, 51.7, 50.5, 0.837, "works"],vol:[35327, 48.4, 49.7, 0.342, "none"],roc:[161459, 49.7, 50.2, 0.437, "none"],stoch:[57064, 50.2, 49.5, -0.774, "loses"],macd:[161712, 49.3, 49.8, 0.336, "none"],speed:[90074, 49.6, 50.1, 0.452, "none"],adx:[83117, 49.5, 50.3, 0.607, "none"],di:[161712, 50.3, 50.3, 0.573, "works"],obv:[161712, 49.1, 50.0, 0.317, "none"],super:[161712, 50.9, 50.4, 0.699, "works"],mfi:[161712, 49.9, 49.8, 0.583, "works"],srsi:[27767, 50.2, 49.7, -0.251, "none"],cmf:[161712, 49.6, 49.8, 0.409, "none"],psar:[161712, 49.8, 50.3, 0.322, "none"],sqz:[4406, 50.9, 50.4, 0.81, "none"],donch:[14841, 48.5, 50.0, 1.303, "none"],vwap:[161712, 50.7, 50.5, 0.614, "works"],pat:[39234, 48.7, 50.0, 0.065, "none"],ema50:[161712, 51.2, 50.6, 0.705, "works"]},
  "4h":{rsi:[54341, 55.5, 50.0, -0.027, "thin"],boll:[73751, 53.3, 50.0, -0.145, "thin"],ema:[584951, 48.7, 50.0, 0.095, "none"],vol:[133214, 49.4, 50.0, 0.074, "none"],roc:[582555, 48.8, 50.0, 0.074, "none"],stoch:[210415, 52.5, 50.0, -0.065, "thin"],macd:[584951, 49.0, 50.0, 0.046, "none"],speed:[325987, 47.9, 50.0, -0.053, "none"],adx:[282359, 47.7, 50.1, 0.084, "none"],di:[584951, 48.3, 50.0, 0.075, "none"],obv:[584951, 49.0, 50.0, 0.058, "none"],super:[584951, 48.8, 50.0, 0.086, "none"],mfi:[584951, 48.5, 50.0, 0.062, "none"],srsi:[106762, 51.4, 50.0, 0.01, "thin"],cmf:[584951, 49.2, 49.9, 0.047, "none"],psar:[584948, 48.4, 50.0, -0.005, "none"],sqz:[15562, 47.8, 50.0, 0.076, "none"],donch:[52709, 46.3, 50.0, 0.097, "none"],vwap:[584951, 48.6, 50.0, 0.074, "none"],pat:[145186, 49.3, 50.0, -0.003, "none"],ema50:[584951, 48.6, 50.0, 0.096, "none"]},
  "1h":{rsi:[57810, 54.0, 50.0, -0.014, "thin"],boll:[76291, 53.6, 50.0, -0.01, "thin"],ema:[615835, 48.3, 50.0, 0.015, "none"],vol:[137802, 47.9, 50.0, -0.014, "none"],roc:[612295, 48.6, 50.0, 0.019, "none"],stoch:[220680, 52.8, 50.0, -0.016, "thin"],macd:[615835, 49.2, 50.0, 0.026, "none"],speed:[340018, 48.0, 50.0, -0.018, "none"],adx:[301337, 47.4, 50.0, 0.004, "none"],di:[615835, 48.2, 50.0, 0.014, "none"],obv:[615835, 49.0, 50.0, 0.015, "none"],super:[615835, 48.4, 50.0, 0.01, "none"],mfi:[615835, 48.9, 50.0, 0.028, "none"],srsi:[110168, 49.8, 50.0, -0.058, "none"],cmf:[615835, 49.1, 50.0, 0.016, "none"],psar:[615826, 49.0, 50.0, 0.019, "none"],sqz:[15892, 48.4, 50.0, 0.076, "none"],donch:[54886, 45.9, 50.0, -0.019, "none"],vwap:[615835, 48.5, 50.0, 0.031, "none"],pat:[159644, 48.8, 50.0, -0.007, "none"],ema50:[615835, 48.2, 50.0, 0.014, "none"]},
  "15m":{rsi:[69887, 53.1, 50.0, 0.006, "thin"],boll:[98241, 53.5, 50.0, 0.004, "thin"],ema:[811670, 49.0, 50.0, 0.008, "none"],vol:[184950, 47.9, 50.0, -0.01, "none"],roc:[801023, 48.4, 50.0, -0.001, "none"],stoch:[313472, 52.9, 50.0, 0.006, "thin"],macd:[811670, 48.9, 50.0, -0.003, "none"],speed:[453623, 48.0, 50.0, -0.005, "none"],adx:[367566, 48.4, 50.0, 0.009, "none"],di:[811670, 48.7, 50.0, 0.006, "none"],obv:[811670, 48.6, 50.0, -0.004, "none"],super:[811670, 49.0, 50.0, 0.01, "none"],mfi:[811670, 49.0, 50.0, 0.005, "none"],srsi:[138287, 50.9, 50.0, 0.002, "thin"],cmf:[811670, 49.2, 50.0, -0.001, "none"],psar:[811618, 48.6, 50.0, -0.002, "none"],sqz:[20364, 48.1, 50.0, -0.003, "none"],donch:[79396, 46.1, 50.0, -0.009, "none"],vwap:[811670, 48.3, 50.0, -0.001, "none"],pat:[206718, 49.2, 50.0, -0.0, "none"],ema50:[811670, 48.6, 50.0, 0.005, "none"]}
 }
};
