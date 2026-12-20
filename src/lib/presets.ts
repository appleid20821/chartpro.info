import type { StrategyPreset } from '../types/market';

export const STRATEGY_PRESETS: StrategyPreset[] = [
  {
    id: 'ema-cross',
    name: 'تقاطع EMA (روندگیر)',
    description: 'ورود خرید با کراس رو به بالای EMA سریع روی EMA کند و خروج یا شورت در کراس نزولی',
    recommendedTimeframe: '15m',
    code: `//@version=5
strategy("ETH EMA Crossover", overlay=true)

fastLen = input.int(12, title="Fast EMA")
slowLen = input.int(26, title="Slow EMA")
trendLen = input.int(100, title="Trend Filter EMA")

emaFast = ta.ema(close, fastLen)
emaSlow = ta.ema(close, slowLen)
emaTrend = ta.ema(close, trendLen)

plot(emaFast, title="EMA 12", color=color.blue)
plot(emaSlow, title="EMA 26", color=color.orange)
plot(emaTrend, title="EMA 100", color=color.purple)

longCond = ta.crossover(emaFast, emaSlow) and close > emaTrend
shortCond = ta.crossunder(emaFast, emaSlow)

if longCond
    strategy.entry("Long", strategy.long)

if shortCond
    strategy.entry("Short", strategy.short)`,
  },
  {
    id: 'rsi-reversion',
    name: 'بازگشت از اشباع RSI',
    description: 'خرید هنگام خروج RSI از ناحیه اشباع فروش و خروج در اشباع خرید با فیلتر روند EMA',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("ETH RSI Mean Reversion", overlay=true)

rsiLen = input.int(14, title="RSI Length")
oversold = input.int(32, title="Oversold")
overbought = input.int(68, title="Overbought")

rsiVal = ta.rsi(close, rsiLen)
emaBase = ta.ema(close, 50)

plot(emaBase, title="EMA 50", color=color.teal)

buySignal = ta.crossover(rsiVal, oversold)
sellSignal = ta.crossunder(rsiVal, overbought)

if buySignal
    strategy.entry("RSI Long", strategy.long)

if sellSignal
    strategy.entry("RSI Short", strategy.short)`,
  },
  {
    id: 'bb-breakout',
    name: 'شکست باند بولینگر',
    description: 'معامله بازگشتی روی برخورد قیمت به باندهای بولینگر همراه با خط میانی SMA 20',
    recommendedTimeframe: '30m',
    code: `//@version=5
strategy("ETH Bollinger Bands", overlay=true)

len = input.int(20, title="BB Length")
mult = input.float(2.0, title="StdDev Mult")

[basis, upper, lower] = ta.bb(close, len, mult)

plot(basis, title="BB Basis", color=color.yellow)
plot(upper, title="BB Upper", color=color.red)
plot(lower, title="BB Lower", color=color.green)

longCond = ta.crossover(close, lower)
shortCond = ta.crossunder(close, upper)

if longCond
    strategy.entry("BB Long", strategy.long)

if shortCond
    strategy.entry("BB Short", strategy.short)`,
  },
  {
    id: 'macd-momentum',
    name: 'مومنتوم MACD + فیلتر EMA',
    description: 'تشخیص تغییر مومنتوم با کراس خط MACD و سیگنال در جهت روند میانگین ۲۰۰',
    recommendedTimeframe: '1h',
    code: `//@version=5
strategy("ETH MACD Momentum", overlay=true)

[macdLine, signalLine, histLine] = ta.macd(close, 12, 26, 9)
ema200 = ta.ema(close, 200)

plot(ema200, title="EMA 200", color=color.aqua)

longCond = ta.crossover(macdLine, signalLine) and close > ema200
exitCond = ta.crossunder(macdLine, signalLine)

if longCond
    strategy.entry("MACD Long", strategy.long)

if exitCond
    strategy.close("MACD Long")`,
  },
];
