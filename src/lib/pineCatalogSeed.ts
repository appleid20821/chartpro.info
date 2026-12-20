import type { PineCatalogScript, PineLibraryRecord } from '../types/access.ts';
import { listExportedFunctionNames } from './pineLibraryRegistry.ts';

const SEED_TS = 1735689600000;

function makeLibrary(
  id: string,
  importPath: string,
  name: string,
  description: string,
  pineVersion: 5 | 6,
  author: string,
  code: string
): PineLibraryRecord {
  return {
    id,
    importPath,
    name,
    description,
    pineVersion,
    author,
    code,
    enabled: true,
    builtIn: true,
    exportedFunctions: listExportedFunctionNames(code),
    createdAtMs: SEED_TS,
    updatedAtMs: SEED_TS,
  };
}

export const BUILTIN_PINE_LIBRARIES: PineLibraryRecord[] = [
  makeLibrary(
    'lib-tv-ta-8',
    'TradingView/ta/8',
    'TradingView TA Extended (ta/8)',
    'کتابخانه استاندارد میانگین‌های پیشرفته (DEMA, TEMA, ZLEMA)، کانال دونچیان و چاندلیر اگزیت مشابه کتابخانه رسمی تریدینگ‌ویو',
    5,
    'TradingView Standard',
    `//@version=5
library("ta", overlay=true)

export dema(series float src, simple int len) =>
    e1 = ta.ema(src, len)
    e2 = ta.ema(e1, len)
    2 * e1 - e2

export tema(series float src, simple int len) =>
    e1 = ta.ema(src, len)
    e2 = ta.ema(e1, len)
    e3 = ta.ema(e2, len)
    3 * (e1 - e2) + e3

export zlema(series float src, simple int len) =>
    lag = math.floor((len - 1) / 2)
    adj = src + (src - src[lag])
    ta.ema(adj, len)

export donchian(simple int len) =>
    upper = ta.highest(high, len)
    lower = ta.lowest(low, len)
    mid = (upper + lower) / 2
    [upper, mid, lower]

export chandelierLong(simple int len, simple float mult) =>
    ta.highest(high, len) - ta.atr(len) * mult

export chandelierShort(simple int len, simple float mult) =>
    ta.lowest(low, len) + ta.atr(len) * mult
`
  ),
  makeLibrary(
    'lib-tv-zigzag-7',
    'TradingView/ZigZag/7',
    'TradingView ZigZag & Swing Structure',
    'تشخیص سقف‌ها و کف‌های سوئینگ (Swing High / Swing Low) و جهت ساختار روند برای استراتژی‌های شکست و زیگزاگ',
    5,
    'TradingView Standard',
    `//@version=5
library("ZigZag", overlay=true)

export swingHigh(simple int leftBars, simple int rightBars) =>
    fixnan(ta.pivothigh(high, leftBars, rightBars))

export swingLow(simple int leftBars, simple int rightBars) =>
    fixnan(ta.pivotlow(low, leftBars, rightBars))

export midSwing(simple int leftBars, simple int rightBars) =>
    sh = fixnan(ta.pivothigh(high, leftBars, rightBars))
    sl = fixnan(ta.pivotlow(low, leftBars, rightBars))
    (sh + sl) / 2
`
  ),
  makeLibrary(
    'lib-ethlab-smc-1',
    'ETHLab/SMC/1',
    'Smart Money Concepts (SMC / ICT)',
    'توابع آماده اسمارت‌مانی: تشخیص FVG صعودی/نزولی، شکست ساختار BOS، و نواحی نقدینگی سقف و کف',
    5,
    'ETHLab Open-Source',
    `//@version=5
library("SMC", overlay=true)

export bullishFvg() =>
    low > high[2] and close[1] > open[1]

export bearishFvg() =>
    high < low[2] and close[1] < open[1]

export bosUp(simple int lookback) =>
    prevHigh = ta.highest(high[1], lookback)
    ta.crossover(close, prevHigh)

export bosDown(simple int lookback) =>
    prevLow = ta.lowest(low[1], lookback)
    ta.crossunder(close, prevLow)

export liquidityHigh(simple int lookback) =>
    ta.highest(high, lookback)

export liquidityLow(simple int lookback) =>
    ta.lowest(low, lookback)
`
  ),
  makeLibrary(
    'lib-ethlab-filters-1',
    'ETHLab/Filters/1',
    'Trend, Volatility & Z-Score Filters',
    'فیلترهای آماده تشخیص بازار رنج/رونددار، نوسان ATR درصدی، Z-Score آماری و فشردگی بولینگر-کلتنر (Squeeze)',
    6,
    'ETHLab Open-Source',
    `//@version=6
library("Filters", overlay=false)

export zScore(series float src, simple int len) =>
    mean = ta.sma(src, len)
    sd = ta.stdev(src, len)
    sd != 0 ? (src - mean) / sd : 0

export atrPct(simple int len) =>
    ta.atr(len) / close * 100

export squeezeOn(simple int len, simple float bbMult, simple float kcMult) =>
    [bbMid, bbUp, bbLo] = ta.bb(close, len, bbMult)
    [kcMid, kcUp, kcLo] = ta.kc(close, len, kcMult)
    bbUp < kcUp and bbLo > kcLo

export trendBias(simple int fastLen, simple int slowLen) =>
    ta.ema(close, fastLen) > ta.ema(close, slowLen) ? 1 : -1
`
  ),
  makeLibrary(
    'lib-ethlab-risk-1',
    'ETHLab/Risk/1',
    'ATR Stop & Risk-Reward Targets',
    'محاسبه سطوح استاپ‌لاس بر پایه ATR و تارگت‌های نسبت ریسک به ریوارد (R:R)',
    5,
    'ETHLab Open-Source',
    `//@version=5
library("Risk", overlay=true)

export atrStopLong(simple int len, simple float mult) =>
    close - ta.atr(len) * mult

export atrStopShort(simple int len, simple float mult) =>
    close + ta.atr(len) * mult

export rrTargetLong(simple int len, simple float slMult, simple float rr) =>
    close + ta.atr(len) * slMult * rr

export rrTargetShort(simple int len, simple float slMult, simple float rr) =>
    close - ta.atr(len) * slMult * rr
`
  ),
];

function makeScript(
  input: Omit<
    PineCatalogScript,
    'status' | 'accessTier' | 'createdAtMs' | 'updatedAtMs' | 'lastTestOk' | 'lastTestError' | 'lastTestSummary' | 'lastTestedAtMs'
  > & {
    status?: 'draft' | 'published';
    accessTier?: 'free' | 'vip';
  }
): PineCatalogScript {
  return {
    ...input,
    status: input.status ?? 'draft',
    accessTier: input.accessTier ?? 'free',
    lastTestOk: null,
    lastTestError: null,
    lastTestSummary: null,
    lastTestedAtMs: null,
    createdAtMs: SEED_TS,
    updatedAtMs: SEED_TS,
  };
}

export const STARTER_PINE_SCRIPTS: PineCatalogScript[] = [
  makeScript({
    id: 'cat-supertrend-v5',
    name: 'SuperTrend Trend Follower (سوپرترند)',
    description: 'استراتژی محبوب تریدینگ‌ویو بر پایه ATR برای شکار روندهای بزرگ و فیلتر نویز بازار',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '15m',
    code: `//@version=5
strategy("SuperTrend Trend Follower", overlay=true)

atrPeriod = input.int(10, title="ATR Length")
factor = input.float(3.0, title="Factor")

[stLine, direction] = ta.supertrend(factor, atrPeriod)

plot(stLine, title="SuperTrend", color=color.teal)

longCond = ta.crossunder(direction, 0)
shortCond = ta.crossover(direction, 0)

if longCond
    strategy.entry("ST Long", strategy.long)

if shortCond
    strategy.entry("ST Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-ut-bot-v5',
    name: 'UT Bot ATR Trailing Alerts',
    description: 'نسخه کلاسیک UT Bot Alerts با ترکیب حساسیت ATR و EMA سریع برای سیگنال‌های اسکلپ و سوئینگ',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'QuantNomad / Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '15m',
    code: `//@version=5
strategy("UT Bot ATR Strategy", overlay=true)

keyVal = input.float(2.0, title="Key Value (Sensitivity)")
atrLen = input.int(10, title="ATR Period")
emaLen = input.int(1, title="Signal EMA")

[trailLine, dir] = ta.supertrend(keyVal, atrLen)
sigEma = ta.ema(close, emaLen)

plot(trailLine, title="UT Trailing Stop", color=color.orange)

buyCond = ta.crossover(sigEma, trailLine)
sellCond = ta.crossunder(sigEma, trailLine)

if buyCond
    strategy.entry("UT Long", strategy.long)

if sellCond
    strategy.entry("UT Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-smc-bos-fvg-v5',
    name: 'SMC Break of Structure + FVG (اسمارت مانی)',
    description: 'استفاده مستقیم از کتابخانه ETHLab/SMC/1 برای تشخیص شکست ساختار (BOS) و نقدینگی سقف و کف',
    category: 'اسمارت‌مانی (SMC / ICT)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'ETHLab SMC Pack',
    sourceLabel: 'Library Powered',
    recommendedTimeframe: '15m',
    code: `//@version=5
strategy("SMC BOS + Liquidity Strategy", overlay=true)
import ETHLab/SMC/1 as smc

lookback = input.int(20, title="Structure Lookback")
trendLen = input.int(100, title="HTF Trend EMA")

liqHigh = smc.liquidityHigh(lookback)
liqLow = smc.liquidityLow(lookback)
trendEma = ta.ema(close, trendLen)

plot(liqHigh, title="Liquidity High", color=color.red)
plot(liqLow, title="Liquidity Low", color=color.green)
plot(trendEma, title="Trend EMA", color=color.purple)

longSignal = smc.bosUp(lookback) and close > trendEma
shortSignal = smc.bosDown(lookback) and close < trendEma

if longSignal
    strategy.entry("SMC Long", strategy.long)

if shortSignal
    strategy.entry("SMC Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-ichimoku-v5',
    name: 'Ichimoku Cloud Breakout (ابر ایچیموکو)',
    description: 'سیگنال شکست تنکانسن و کیجونسن با تأیید ابر کومو (Senkou Span A/B)',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("Ichimoku Cloud Breakout", overlay=true)

convLen = input.int(9, title="Conversion Line")
baseLen = input.int(26, title="Base Line")
spanBLen = input.int(52, title="Leading Span B")

donch(len) => (ta.highest(high, len) + ta.lowest(low, len)) / 2

tenkan = donch(convLen)
kijun = donch(baseLen)
spanA = (tenkan + kijun) / 2
spanB = donch(spanBLen)

plot(tenkan, title="Tenkan-sen", color=color.blue)
plot(kijun, title="Kijun-sen", color=color.red)
plot(spanA, title="Span A", color=color.green)
plot(spanB, title="Span B", color=color.orange)

longCond = ta.crossover(tenkan, kijun) and close > spanA and close > spanB
shortCond = ta.crossunder(tenkan, kijun) and close < spanA and close < spanB

if longCond
    strategy.entry("Ichi Long", strategy.long)

if shortCond
    strategy.entry("Ichi Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-bb-squeeze-v6',
    name: 'Bollinger + Keltner Squeeze Breakout (v6)',
    description: 'تشخیص فشردگی نوسان (TTM Squeeze) با کتابخانه Filters و ورود هنگام شکست مومنتوم',
    category: 'نوسان و شکست (Breakout)',
    kind: 'strategy',
    pineVersion: 6,
    author: 'ETHLab Quant',
    sourceLabel: 'Library Powered (v6)',
    recommendedTimeframe: '30m',
    code: `//@version=6
strategy("TTM Squeeze Momentum Breakout", overlay=true)
import ETHLab/Filters/1 as flt

len = input.int(20, title="Channel Length")
bbMult = input.float(2.0, title="BB Mult")
kcMult = input.float(1.5, title="KC Mult")

[bbMid, bbUp, bbLo] = ta.bb(close, len, bbMult)
sqz = flt.squeezeOn(len, bbMult, kcMult)
mom = ta.linreg(close - bbMid, len, 0)

plot(bbMid, title="BB Mid", color=color.yellow)
plot(bbUp, title="BB Upper", color=color.aqua)
plot(bbLo, title="BB Lower", color=color.aqua)

longCond = not sqz and sqz[1] and mom > 0
shortCond = not sqz and sqz[1] and mom < 0

if longCond
    strategy.entry("Squeeze Long", strategy.long)

if shortCond
    strategy.entry("Squeeze Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-chandelier-v5',
    name: 'Chandelier Exit ATR Strategy',
    description: 'استراتژی معروف چاندلیر اگزیت (Alex Grover / TradingView) با استفاده از کتابخانه TradingView/ta/8',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'TradingView Open-Source',
    sourceLabel: 'Library Powered',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("Chandelier Exit ATR", overlay=true)
import TradingView/ta/8 as tvta

len = input.int(22, title="ATR Period")
mult = input.float(3.0, title="ATR Multiplier")

longStop = tvta.chandelierLong(len, mult)
shortStop = tvta.chandelierShort(len, mult)

plot(longStop, title="Chandelier Long Stop", color=color.green)
plot(shortStop, title="Chandelier Short Stop", color=color.red)

longCond = ta.crossover(close, shortStop[1])
shortCond = ta.crossunder(close, longStop[1])

if longCond
    strategy.entry("CE Long", strategy.long)

if shortCond
    strategy.entry("CE Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-donchian-turtle-v4',
    name: 'Turtle Trading Donchian Breakout (v4)',
    description: 'استراتژی کلاسیک لاک‌پشت‌ها (Richard Dennis) با شکست کانال ۲۰ کندلی و خروج روی کانال ۱۰ کندلی — نسخه Pine v4',
    category: 'نوسان و شکست (Breakout)',
    kind: 'strategy',
    pineVersion: 4,
    author: 'Classic Open-Source',
    sourceLabel: 'Pine v4 Classic',
    recommendedTimeframe: '4h',
    code: `//@version=4
strategy("Turtle Donchian Breakout v4", overlay=true)

entryLen = input(20, title="Entry Channel")
exitLen = input(10, title="Exit Channel")

upperEntry = highest(high, entryLen)
lowerEntry = lowest(low, entryLen)
upperExit = highest(high, exitLen)
lowerExit = lowest(low, exitLen)

plot(upperEntry[1], title="Upper Entry", color=color.green)
plot(lowerEntry[1], title="Lower Entry", color=color.red)

strategy.entry("Turtle Long", strategy.long, when=crossover(close, upperEntry[1]))
strategy.close("Turtle Long", when=crossunder(close, lowerExit[1]))
strategy.entry("Turtle Short", strategy.short, when=crossunder(close, lowerEntry[1]))
strategy.close("Turtle Short", when=crossover(close, upperExit[1]))`,
  }),
  makeScript({
    id: 'cat-dema-tema-v6',
    name: 'DEMA / TEMA Fast Trend Cross (v6)',
    description: 'تقاطع میانگین‌های کم‌تاخیر TEMA و DEMA از کتابخانه TradingView/ta/8 برای کاهش لگ در بازارهای سریع',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 6,
    author: 'ETHLab Quant',
    sourceLabel: 'Library Powered (v6)',
    recommendedTimeframe: '15m',
    code: `//@version=6
strategy("DEMA / TEMA Fast Cross", overlay=true)
import TradingView/ta/8 as tvta

fastLen = input.int(14, title="Fast TEMA")
slowLen = input.int(34, title="Slow DEMA")

fastLine = tvta.tema(close, fastLen)
slowLine = tvta.dema(close, slowLen)

plot(fastLine, title="TEMA Fast", color=color.aqua)
plot(slowLine, title="DEMA Slow", color=color.orange)

if ta.crossover(fastLine, slowLine)
    strategy.entry("TEMA Long", strategy.long)

if ta.crossunder(fastLine, slowLine)
    strategy.entry("TEMA Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-hma-trend-v5',
    name: 'Hull Moving Average (HMA) Turn Strategy',
    description: 'تشخیص چرخش شیب میانگین هال (HMA) با کمترین تاخیر برای ورود سریع در شروع موج‌ها',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Alan Hull / Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("Hull MA Slope Reversal", overlay=true)

hmaLen = input.int(55, title="HMA Length")
hmaVal = ta.hma(close, hmaLen)

plot(hmaVal, title="HMA 55", color=color.purple)

turnUp = hmaVal > hmaVal[1] and hmaVal[1] <= hmaVal[2]
turnDown = hmaVal < hmaVal[1] and hmaVal[1] >= hmaVal[2]

if turnUp
    strategy.entry("HMA Long", strategy.long)

if turnDown
    strategy.entry("HMA Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-keltner-breakout-v5',
    name: 'Keltner Channel Momentum Breakout',
    description: 'ورود روی شکست باندهای کلتنر (EMA + ATR) همراه با فیلتر روند میانگین ۲۰۰',
    category: 'نوسان و شکست (Breakout)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("Keltner Channel Breakout", overlay=true)

kcLen = input.int(20, title="KC Length")
kcMult = input.float(2.0, title="KC Multiplier")
[mid, upper, lower] = ta.kc(close, kcLen, kcMult)

plot(mid, title="KC Basis", color=color.yellow)
plot(upper, title="KC Upper", color=color.green)
plot(lower, title="KC Lower", color=color.red)

if ta.crossover(close, upper)
    strategy.entry("KC Long", strategy.long)

if ta.crossunder(close, lower)
    strategy.entry("KC Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-adx-dmi-v5',
    name: 'ADX + DMI Institutional Trend Rider',
    description: 'معامله صرفاً در بازارهای رونددار (ADX بالای ۲۵) هنگام تقاطع خطوط +DI و -DI',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Welles Wilder / Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("ADX + DMI Trend Rider", overlay=true)

diLen = input.int(14, title="DI Length")
adxSmooth = input.int(14, title="ADX Smoothing")
adxMin = input.float(22.0, title="Min ADX Threshold")

[plusDI, minusDI, adxVal] = ta.dmi(diLen, adxSmooth)
ema50 = ta.ema(close, 50)
plot(ema50, title="EMA 50", color=color.blue)

longCond = ta.crossover(plusDI, minusDI) and adxVal > adxMin
shortCond = ta.crossover(minusDI, plusDI) and adxVal > adxMin

if longCond
    strategy.entry("DMI Long", strategy.long)

if shortCond
    strategy.entry("DMI Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-psar-reversal-v4',
    name: 'Parabolic SAR Reversal (v4)',
    description: 'معامله بازگشتی با پارابولیک سار (Parabolic SAR) کلاسیک — سازگار با سینتکس Pine v4',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 4,
    author: 'TradingView Built-in Open-Source',
    sourceLabel: 'Pine v4 Classic',
    recommendedTimeframe: '30m',
    code: `//@version=4
strategy("Parabolic SAR Strategy v4", overlay=true)

start = input(0.02, title="Start")
inc = input(0.02, title="Increment")
maxS = input(0.2, title="Maximum")

psar = sar(start, inc, maxS)
plot(psar, title="Parabolic SAR", color=color.fuchsia)

longCond = crossover(close, psar)
shortCond = crossunder(close, psar)

strategy.entry("PSAR Long", strategy.long, when=longCond)
strategy.entry("PSAR Short", strategy.short, when=shortCond)`,
  }),
  makeScript({
    id: 'cat-vwap-pullback-v5',
    name: 'VWAP Institutional Pullback',
    description: 'خرید روی پولبک قیمت به خط VWAP روزانه با تأیید RSI و خروج هنگام شکست معکوس',
    category: 'حجم و جریان پول (Volume)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '15m',
    code: `//@version=5
strategy("VWAP Pullback Strategy", overlay=true)

rsiLen = input.int(14, title="RSI Length")
vwapLine = ta.vwap(hlc3)
rsiVal = ta.rsi(close, rsiLen)

plot(vwapLine, title="VWAP", color=color.yellow)

longCond = ta.crossover(close, vwapLine) and rsiVal > 50
shortCond = ta.crossunder(close, vwapLine) and rsiVal < 50

if longCond
    strategy.entry("VWAP Long", strategy.long)

if shortCond
    strategy.entry("VWAP Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-stoch-rsi-v5',
    name: 'Stochastic RSI Swing Reversal',
    description: 'استراتژی استوکاستیک RSI برای شناسایی چرخش‌های دقیق در مناطق اشباع خرید و فروش',
    category: 'مومنتوم و بازگشتی (Momentum)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'TradingView Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("Stochastic RSI Reversal", overlay=true)

rsiLen = input.int(14, title="RSI Length")
stochLen = input.int(14, title="Stoch Length")
smoothK = input.int(3, title="K Smooth")
smoothD = input.int(3, title="D Smooth")

rsi1 = ta.rsi(close, rsiLen)
k = ta.sma(ta.stoch(rsi1, rsi1, rsi1, stochLen), smoothK)
d = ta.sma(k, smoothD)
ema100 = ta.ema(close, 100)

plot(ema100, title="EMA 100", color=color.teal)

longCond = ta.crossover(k, d) and k < 25 and close > ema100
shortCond = ta.crossunder(k, d) and k > 75 and close < ema100

if longCond
    strategy.entry("StochRSI Long", strategy.long)

if shortCond
    strategy.entry("StochRSI Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-cci-woodies-v3',
    name: 'CCI Zero-Line Cross (v3)',
    description: 'استراتژی کانال کالا (CCI) با عبور از سطوح -100 و +100 — نمونه سازگار با Pine v3',
    category: 'مومنتوم و بازگشتی (Momentum)',
    kind: 'strategy',
    pineVersion: 3,
    author: 'Community Open-Source',
    sourceLabel: 'Pine v3 Classic',
    recommendedTimeframe: '1h',
    code: `//@version=3
strategy("CCI Classic Reversal v3", overlay=true)

cciLen = input(20, title="CCI Period")
cciVal = cci(hlc3, cciLen)
midSma = sma(close, 50)

plot(midSma, title="SMA 50", color=blue)

longCond = crossover(cciVal, -100)
shortCond = crossunder(cciVal, 100)

strategy.entry("CCI Long", strategy.long, when=longCond)
strategy.entry("CCI Short", strategy.short, when=shortCond)`,
  }),
  makeScript({
    id: 'cat-wpr-swing-v2',
    name: 'Williams %R Oversold/Overbought (v2)',
    description: 'نمونه کلاسیک Pine Script v2 با اسیلاتور ویلیامز درصد آر (Williams %R) و میانگین متحرک',
    category: 'مومنتوم و بازگشتی (Momentum)',
    kind: 'strategy',
    pineVersion: 2,
    author: 'Larry Williams / Open-Source',
    sourceLabel: 'Pine v2 Classic',
    recommendedTimeframe: '1h',
    code: `//@version=2
strategy("Williams %R Classic v2", overlay=true)

len = input(14, title="WPR Length")
wprVal = wpr(len)
trend = ema(close, 60)

plot(trend, title="EMA 60", color=orange)

buySig = crossover(wprVal, -80)
sellSig = crossunder(wprVal, -20)

strategy.entry("WPR Long", strategy.long, when=buySig)
strategy.entry("WPR Short", strategy.short, when=sellSig)`,
  }),
  makeScript({
    id: 'cat-zscore-v6',
    name: 'Statistical Z-Score Mean Reversion (v6)',
    description: 'استراتژی کوانت بازگشت به میانگین آماری (Z-Score) با استفاده از کتابخانه ETHLab/Filters/1 در Pine v6',
    category: 'مومنتوم و بازگشتی (Momentum)',
    kind: 'strategy',
    pineVersion: 6,
    author: 'ETHLab Quant',
    sourceLabel: 'Library Powered (v6)',
    recommendedTimeframe: '30m',
    code: `//@version=6
strategy("Z-Score Mean Reversion", overlay=true)
import ETHLab/Filters/1 as flt

len = input.int(30, title="Lookback Length")
entryZ = input.float(2.0, title="Entry Z-Score")

z = flt.zScore(close, len)
meanLine = ta.sma(close, len)

plot(meanLine, title="Statistical Mean", color=color.aqua)

longCond = ta.crossover(z, -entryZ)
shortCond = ta.crossunder(z, entryZ)
exitLong = ta.crossover(z, 0)

if longCond
    strategy.entry("Z Long", strategy.long)

if shortCond
    strategy.entry("Z Short", strategy.short)

if exitLong
    strategy.close("Z Long")`,
  }),
  makeScript({
    id: 'cat-golden-cross-v4',
    name: 'Golden Cross & Death Cross (SMA 50/200)',
    description: 'استراتژی مشهور تقاطع طلایی و تقاطع مرگ میانگین‌های ۵۰ و ۲۰۰ برای معاملات میان‌مدت و بلندمدت',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 4,
    author: 'Classic Open-Source',
    sourceLabel: 'Pine v4 Classic',
    recommendedTimeframe: '4h',
    code: `//@version=4
strategy("Golden Cross SMA 50/200", overlay=true)

fastLen = input(50, title="Fast SMA")
slowLen = input(200, title="Slow SMA")

smaFast = sma(close, fastLen)
smaSlow = sma(close, slowLen)

plot(smaFast, title="SMA 50", color=color.yellow)
plot(smaSlow, title="SMA 200", color=color.purple)

if crossover(smaFast, smaSlow)
    strategy.entry("Golden Long", strategy.long)

if crossunder(smaFast, smaSlow)
    strategy.entry("Death Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-mfi-volume-v5',
    name: 'Money Flow Index (MFI) Smart Volume',
    description: 'ورود بر اساس شاخص جریان پول (MFI) ترکیب‌شده با قیمت و حجم معاملات',
    category: 'حجم و جریان پول (Volume)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("MFI Smart Volume Strategy", overlay=true)

mfiLen = input.int(14, title="MFI Length")
lowLvl = input.int(22, title="Oversold Level")
highLvl = input.int(78, title="Overbought Level")

mfiVal = ta.mfi(hlc3, mfiLen)
vwma20 = ta.vwma(close, 20)

plot(vwma20, title="VWMA 20", color=color.teal)

if ta.crossover(mfiVal, lowLvl)
    strategy.entry("MFI Long", strategy.long)

if ta.crossunder(mfiVal, highLvl)
    strategy.entry("MFI Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-cmf-trend-v5',
    name: 'Chaikin Money Flow (CMF) Accumulation',
    description: 'تشخیص فاز انباشت و توزیع بازیگران بزرگ بازار با کراس خط صفر CMF و فیلتر EMA',
    category: 'حجم و جریان پول (Volume)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Marc Chaikin / Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("Chaikin Money Flow Accumulation", overlay=true)

cmfLen = input.int(20, title="CMF Length")
emaLen = input.int(50, title="Trend EMA")

cmfVal = ta.cmf(cmfLen)
emaVal = ta.ema(close, emaLen)

plot(emaVal, title="EMA 50", color=color.blue)

longCond = ta.crossover(cmfVal, 0.05) and close > emaVal
shortCond = ta.crossunder(cmfVal, -0.05) and close < emaVal

if longCond
    strategy.entry("CMF Long", strategy.long)

if shortCond
    strategy.entry("CMF Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-zigzag-breakout-v5',
    name: 'ZigZag Swing High/Low Breakout',
    description: 'استراتژی شکست آخرین سقف و کف سوئینگ با کتابخانه TradingView/ZigZag/7',
    category: 'اسمارت‌مانی (SMC / ICT)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'TradingView Open-Source',
    sourceLabel: 'Library Powered',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("ZigZag Swing Breakout", overlay=true)
import TradingView/ZigZag/7 as zz

leftB = input.int(8, title="Pivot Left Bars")
rightB = input.int(4, title="Pivot Right Bars")

sh = zz.swingHigh(leftB, rightB)
sl = zz.swingLow(leftB, rightB)

plot(sh, title="Swing High", color=color.red)
plot(sl, title="Swing Low", color=color.green)

if ta.crossover(close, sh)
    strategy.entry("ZZ Long", strategy.long)

if ta.crossunder(close, sl)
    strategy.entry("ZZ Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-zlema-scalp-v5',
    name: 'Zero-Lag EMA (ZLEMA) Scalper',
    description: 'استراتژی اسکلپ با میانگین متحرک بدون تاخیر ZLEMA از کتابخانه TradingView/ta/8',
    category: 'اسکلپ (Scalping)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'John Ehlers / Open-Source',
    sourceLabel: 'Library Powered',
    recommendedTimeframe: '5m',
    code: `//@version=5
strategy("Zero-Lag EMA Scalper", overlay=true)
import TradingView/ta/8 as tvta

fastLen = input.int(12, title="Fast ZLEMA")
slowLen = input.int(26, title="Slow ZLEMA")

zFast = tvta.zlema(close, fastLen)
zSlow = tvta.zlema(close, slowLen)

plot(zFast, title="ZLEMA Fast", color=color.lime)
plot(zSlow, title="ZLEMA Slow", color=color.red)

if ta.crossover(zFast, zSlow)
    strategy.entry("ZLEMA Long", strategy.long)

if ta.crossunder(zFast, zSlow)
    strategy.entry("ZLEMA Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-alma-cross-v5',
    name: 'Arnaud Legoux MA (ALMA) Precision Cross',
    description: 'تقاطع میانگین گوسی ALMA با حداقل نویز و سیگنال‌های نرم در روندهای کریپتو و فارکس',
    category: 'روندگیر (Trend)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("ALMA Precision Cross", overlay=true)

fastLen = input.int(15, title="Fast ALMA")
slowLen = input.int(45, title="Slow ALMA")

almaFast = ta.alma(close, fastLen, 0.85, 6)
almaSlow = ta.alma(close, slowLen, 0.85, 6)

plot(almaFast, title="ALMA Fast", color=color.aqua)
plot(almaSlow, title="ALMA Slow", color=color.purple)

if ta.crossover(almaFast, almaSlow)
    strategy.entry("ALMA Long", strategy.long)

if ta.crossunder(almaFast, almaSlow)
    strategy.entry("ALMA Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-tsi-momentum-v5',
    name: 'True Strength Index (TSI) Double-Smoothed',
    description: 'استراتژی شاخص قدرت واقعی (TSI) با هموارسازی دوگانه برای تشخیص زودهنگام تغییر مومنتوم',
    category: 'مومنتوم و بازگشتی (Momentum)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'William Blau / Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("True Strength Index Strategy", overlay=true)

shortLen = input.int(13, title="Short Length")
longLen = input.int(25, title="Long Length")
sigLen = input.int(13, title="Signal Length")

tsiVal = ta.tsi(close, shortLen, longLen)
tsiSig = ta.ema(tsiVal, sigLen)
ema50 = ta.ema(close, 50)

plot(ema50, title="EMA 50", color=color.blue)

if ta.crossover(tsiVal, tsiSig) and tsiVal < 0
    strategy.entry("TSI Long", strategy.long)

if ta.crossunder(tsiVal, tsiSig) and tsiVal > 0
    strategy.entry("TSI Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-dual-thrust-v6',
    name: 'Dual Thrust Range Breakout (v6)',
    description: 'یکی از معروف‌ترین استراتژی‌های شکست رنج در بازارهای فیوچرز و کریپتو — پیاده‌سازی Pine v6',
    category: 'نوسان و شکست (Breakout)',
    kind: 'strategy',
    pineVersion: 6,
    author: 'Michael Chalek / Open-Source',
    sourceLabel: 'Pine v6 Pack',
    recommendedTimeframe: '1h',
    code: `//@version=6
strategy("Dual Thrust Breakout v6", overlay=true)

nLen = input.int(14, title="Range Lookback")
k1 = input.float(0.55, title="Upper K1")
k2 = input.float(0.55, title="Lower K2")

hh = ta.highest(high[1], nLen)
lc = ta.lowest(close[1], nLen)
hc = ta.highest(close[1], nLen)
ll = ta.lowest(low[1], nLen)

rng = math.max(hh - lc, hc - ll)
buyLine = open + k1 * rng
sellLine = open - k2 * rng

plot(buyLine, title="Buy Trigger", color=color.green)
plot(sellLine, title="Sell Trigger", color=color.red)

if ta.crossover(close, buyLine)
    strategy.entry("DT Long", strategy.long)

if ta.crossunder(close, sellLine)
    strategy.entry("DT Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-inside-bar-v5',
    name: 'Price Action Inside Bar Breakout',
    description: 'استراتژی پرایس‌اکشن شکست کندل Inside Bar در جهت روند میانگین ۵۰',
    category: 'پرایس‌اکشن (Price Action)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("Inside Bar Breakout", overlay=true)

trendLen = input.int(50, title="Trend EMA")
trendEma = ta.ema(close, trendLen)
plot(trendEma, title="Trend EMA", color=color.orange)

wasInside = high[1] < high[2] and low[1] > low[2]
longBreak = wasInside and close > high[2] and close > trendEma
shortBreak = wasInside and close < low[2] and close < trendEma

if longBreak
    strategy.entry("IB Long", strategy.long)

if shortBreak
    strategy.entry("IB Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-pivot-sr-v5',
    name: 'Daily Pivot Points Support & Resistance',
    description: 'معامله روی شکست سطوح پیوت روزانه (Pivot / R1 / S1)',
    category: 'پرایس‌اکشن (Price Action)',
    kind: 'strategy',
    pineVersion: 5,
    author: 'Classic Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("Daily Pivot Points Strategy", overlay=true)

[p, r1, s1] = ta.pivots()

plot(p, title="Pivot", color=color.yellow)
plot(r1, title="Resistance 1", color=color.red)
plot(s1, title="Support 1", color=color.green)

if ta.crossover(close, p)
    strategy.entry("Pivot Long", strategy.long)

if ta.crossunder(close, p)
    strategy.entry("Pivot Short", strategy.short)`,
  }),
  makeScript({
    id: 'cat-ind-ema-ribbon-v5',
    name: 'EMA Ribbon Cloud (اندیکاتور ریبون ۸ میانگین)',
    description: 'اندیکاتور نمایشی ریبون میانگین‌های متحرک نمایی برای تشخیص قدرت روند و نواحی حمایت/مقاومت داینامیک',
    category: 'اندیکاتورهای نمایشی (Indicators)',
    kind: 'indicator',
    pineVersion: 5,
    author: 'TradingView Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '15m',
    code: `//@version=5
indicator("EMA Ribbon Trend Cloud", overlay=true)

e8 = ta.ema(close, 8)
e13 = ta.ema(close, 13)
e21 = ta.ema(close, 21)
e34 = ta.ema(close, 34)
e55 = ta.ema(close, 55)
e89 = ta.ema(close, 89)

plot(e8, title="EMA 8", color=color.aqua)
plot(e13, title="EMA 13", color=color.teal)
plot(e21, title="EMA 21", color=color.blue)
plot(e34, title="EMA 34", color=color.yellow)
plot(e55, title="EMA 55", color=color.orange)
plot(e89, title="EMA 89", color=color.red)`,
  }),
  makeScript({
    id: 'cat-ind-atr-bands-v5',
    name: 'ATR Dynamic Volatility Bands (اندیکاتور)',
    description: 'اندیکاتور کانال‌های نوسان بر پایه EMA و ضرایب ATR برای تعیین تارگت و استاپ پویا',
    category: 'اندیکاتورهای نمایشی (Indicators)',
    kind: 'indicator',
    pineVersion: 5,
    author: 'Community Open-Source',
    sourceLabel: 'Open-Source Pack',
    recommendedTimeframe: '30m',
    code: `//@version=5
indicator("ATR Dynamic Volatility Bands", overlay=true)

len = input.int(20, title="EMA Length")
atrLen = input.int(14, title="ATR Length")
mult = input.float(2.0, title="ATR Multiplier")

mid = ta.ema(close, len)
atrVal = ta.atr(atrLen)

plot(mid, title="EMA Mid", color=color.yellow)
plot(mid + atrVal * mult, title="Upper Band", color=color.red)
plot(mid - atrVal * mult, title="Lower Band", color=color.green)`,
  }),
  makeScript({
    id: 'cat-ind-linreg-channel-v6',
    name: 'Linear Regression Trend Channel (اندیکاتور v6)',
    description: 'اندیکاتور کانال رگرسیون خطی با انحراف معیار برای تشخیص سقف و کف کانال روند',
    category: 'اندیکاتورهای نمایشی (Indicators)',
    kind: 'indicator',
    pineVersion: 6,
    author: 'ETHLab Quant',
    sourceLabel: 'Pine v6 Pack',
    recommendedTimeframe: '1h',
    code: `//@version=6
indicator("Linear Regression Channel v6", overlay=true)

len = input.int(50, title="Regression Length")
devMult = input.float(2.0, title="Deviation Mult")

reg = ta.linreg(close, len, 0)
sd = ta.stdev(close, len)

plot(reg, title="LinReg Center", color=color.blue)
plot(reg + sd * devMult, title="LinReg Upper", color=color.red)
plot(reg - sd * devMult, title="LinReg Lower", color=color.green)`,
  }),
];
