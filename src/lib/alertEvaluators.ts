import type { BacktestSettings, Candle, LockedRiskExit } from '../types/market.ts';
import { runPineBacktest } from './pineEngine.ts';
import {
  computeTechnicalIndicators,
  createDefaultIndicatorConfig,
  getIndicatorDefinition,
  type ActiveIndicatorConfig,
} from './technicalIndicators.ts';

export type OscillatorAlertCondition =
  | 'crossing_up'
  | 'crossing_down'
  | 'crossing'
  | 'signal_cross_up'
  | 'signal_cross_down';

export type PineSignalFilter = 'buy_or_sell' | 'buy' | 'sell';

export interface AlertOscillatorSpec {
  id: string;
  shortName: string;
  nameFa: string;
  defaultThreshold: number;
  quickThresholds: number[];
  hasSignalLine: boolean;
  signalCrossLabels?: { up: string; down: string };
}

export const ALERT_OSCILLATORS: AlertOscillatorSpec[] = [
  {
    id: 'rsi',
    shortName: 'RSI',
    nameFa: 'شاخص قدرت نسبی (RSI)',
    defaultThreshold: 30,
    quickThresholds: [20, 30, 50, 70, 80],
    hasSignalLine: false,
  },
  {
    id: 'macd',
    shortName: 'MACD',
    nameFa: 'مکدی (MACD)',
    defaultThreshold: 0,
    quickThresholds: [0],
    hasSignalLine: true,
    signalCrossLabels: { up: 'تقاطع صعودی MACD بالای Signal (خرید)', down: 'تقاطع نزولی MACD زیر Signal (فروش)' },
  },
  {
    id: 'stoch',
    shortName: 'Stochastic',
    nameFa: 'استوکاستیک (%K / %D)',
    defaultThreshold: 20,
    quickThresholds: [20, 50, 80],
    hasSignalLine: true,
    signalCrossLabels: { up: 'تقاطع صعودی %K بالای %D (خرید)', down: 'تقاطع نزولی %K زیر %D (فروش)' },
  },
  {
    id: 'stochRsi',
    shortName: 'Stoch RSI',
    nameFa: 'استوکاستیک آر‌اس‌آی',
    defaultThreshold: 20,
    quickThresholds: [20, 50, 80],
    hasSignalLine: true,
    signalCrossLabels: { up: 'تقاطع صعودی K بالای D (خرید)', down: 'تقاطع نزولی K زیر D (فروش)' },
  },
  {
    id: 'cci',
    shortName: 'CCI',
    nameFa: 'شاخص کانال کالا (CCI)',
    defaultThreshold: -100,
    quickThresholds: [-200, -100, 0, 100, 200],
    hasSignalLine: false,
  },
  {
    id: 'willr',
    shortName: 'Williams %R',
    nameFa: 'ویلیامز درصد آر (%R)',
    defaultThreshold: -80,
    quickThresholds: [-80, -50, -20],
    hasSignalLine: false,
  },
  {
    id: 'mfi',
    shortName: 'MFI',
    nameFa: 'شاخص جریان پول (MFI)',
    defaultThreshold: 20,
    quickThresholds: [20, 50, 80],
    hasSignalLine: false,
  },
  {
    id: 'cmf',
    shortName: 'CMF',
    nameFa: 'جریان پول چایکین (CMF)',
    defaultThreshold: 0,
    quickThresholds: [-0.1, 0, 0.1],
    hasSignalLine: false,
  },
  {
    id: 'ao',
    shortName: 'Awesome Osc',
    nameFa: 'اسیلاتور شگفت‌انگیز (AO)',
    defaultThreshold: 0,
    quickThresholds: [0],
    hasSignalLine: false,
  },
  {
    id: 'adx',
    shortName: 'ADX / DMI',
    nameFa: 'قدرت روند (ADX / DI)',
    defaultThreshold: 25,
    quickThresholds: [20, 25, 35, 50],
    hasSignalLine: true,
    signalCrossLabels: { up: 'تقاطع صعودی +DI بالای -DI (خرید)', down: 'تقاطع نزولی +DI زیر -DI (فروش)' },
  },
];

const ALLOWED_OSC_IDS = new Set(ALERT_OSCILLATORS.map((o) => o.id));

export function isSupportedAlertOscillator(id: string): boolean {
  return ALLOWED_OSC_IDS.has(id);
}

export function getAlertOscillatorSpec(id: string): AlertOscillatorSpec | undefined {
  return ALERT_OSCILLATORS.find((o) => o.id === id);
}

export function getOscillatorConditionLabelFa(
  condition: OscillatorAlertCondition,
  threshold?: number,
  oscillatorId?: string
): string {
  const spec = oscillatorId ? getAlertOscillatorSpec(oscillatorId) : undefined;
  if (condition === 'signal_cross_up') {
    return spec?.signalCrossLabels?.up ?? 'تقاطع صعودی خط سیگنال (خرید)';
  }
  if (condition === 'signal_cross_down') {
    return spec?.signalCrossLabels?.down ?? 'تقاطع نزولی خط سیگنال (فروش)';
  }
  const lvl = typeof threshold === 'number' && Number.isFinite(threshold) ? threshold : 0;
  if (condition === 'crossing_up') return `عبور به بالای ${lvl}`;
  if (condition === 'crossing_down') return `عبور به پایین ${lvl}`;
  return `برخورد با سطح ${lvl}`;
}

export function getPineSignalLabelFa(filter: PineSignalFilter): string {
  if (filter === 'buy') return 'فقط سیگنال خرید (Buy)';
  if (filter === 'sell') return 'فقط سیگنال فروش (Sell)';
  return 'هر دو سیگنال خرید و فروش (Buy / Sell)';
}

export interface OscillatorEvalResult {
  triggered: boolean;
  barTime: number;
  barClose: number;
  primaryValue: number;
  secondaryValue?: number;
  signalSummary: string;
}

/**
 * Pure TypeScript evaluator for built-in oscillators (runs identically on Node.js server & browser).
 */
export function evaluateOscillatorAlert(params: {
  candles: Candle[];
  oscillatorId: string;
  oscillatorParams?: Record<string, number>;
  condition: OscillatorAlertCondition;
  threshold?: number;
  confirmOnClose?: boolean;
}): OscillatorEvalResult | null {
  const { candles, oscillatorId, oscillatorParams, condition, threshold = 0, confirmOnClose = true } = params;
  if (!isSupportedAlertOscillator(oscillatorId)) return null;
  if (!candles || candles.length < 40) return null;

  const def = getIndicatorDefinition(oscillatorId);
  const baseCfg = createDefaultIndicatorConfig(oscillatorId);
  if (!def || !baseCfg) return null;

  const mergedParams: Record<string, number> = { ...baseCfg.params };
  if (oscillatorParams && typeof oscillatorParams === 'object') {
    for (const p of def.params) {
      const raw = oscillatorParams[p.key];
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        mergedParams[p.key] = Math.min(p.max, Math.max(p.min, raw));
      }
    }
  }

  const config: ActiveIndicatorConfig = {
    id: oscillatorId,
    visible: true,
    params: mergedParams,
  };

  const results = computeTechnicalIndicators(candles, [config]);
  const computed = results[0];
  if (!computed || computed.series.length === 0) return null;

  const targetIdx = confirmOnClose ? candles.length - 2 : candles.length - 1;
  const prevIdx = targetIdx - 1;
  if (prevIdx < 0 || targetIdx >= candles.length) return null;

  // Determine main & signal series for signal-line crossovers
  let mainSeries = computed.series[0];
  let signalSeries = computed.series[1];
  if (oscillatorId === 'macd') {
    mainSeries = computed.series.find((s) => s.key === 'macd') ?? computed.series[0];
    signalSeries = computed.series.find((s) => s.key === 'signal') ?? computed.series[1];
  } else if (oscillatorId === 'adx') {
    if (condition === 'signal_cross_up' || condition === 'signal_cross_down') {
      mainSeries = computed.series.find((s) => s.key === 'plusDi') ?? computed.series[1];
      signalSeries = computed.series.find((s) => s.key === 'minusDi') ?? computed.series[2];
    } else {
      mainSeries = computed.series.find((s) => s.key === 'adx') ?? computed.series[0];
    }
  }

  const prevMain = mainSeries?.values[prevIdx];
  const currMain = mainSeries?.values[targetIdx];
  if (!Number.isFinite(prevMain) || !Number.isFinite(currMain)) return null;

  const bar = candles[targetIdx];

  if (condition === 'signal_cross_up' || condition === 'signal_cross_down') {
    if (!signalSeries) return null;
    const prevSig = signalSeries.values[prevIdx];
    const currSig = signalSeries.values[targetIdx];
    if (!Number.isFinite(prevSig) || !Number.isFinite(currSig)) return null;

    const crossedUp = prevMain <= prevSig && currMain > currSig;
    const crossedDown = prevMain >= prevSig && currMain < currSig;
    const triggered = condition === 'signal_cross_up' ? crossedUp : crossedDown;

    return {
      triggered,
      barTime: bar.time,
      barClose: bar.close,
      primaryValue: currMain,
      secondaryValue: currSig,
      signalSummary: `${computed.titleWithParams}: ${currMain.toFixed(2)} ${condition === 'signal_cross_up' ? '▲ عبور صعودی از' : '▼ عبور نزولی از'} ${currSig.toFixed(2)}`,
    };
  }

  const crossedUp = prevMain < threshold && currMain >= threshold;
  const crossedDown = prevMain > threshold && currMain <= threshold;
  let triggered = false;
  if (condition === 'crossing_up') triggered = crossedUp;
  else if (condition === 'crossing_down') triggered = crossedDown;
  else triggered = crossedUp || crossedDown;

  return {
    triggered,
    barTime: bar.time,
    barClose: bar.close,
    primaryValue: currMain,
    signalSummary: `${computed.titleWithParams}: ${currMain.toFixed(2)} (${getOscillatorConditionLabelFa(condition, threshold, oscillatorId)})`,
  };
}

export interface PineAlertSignalEvent {
  eventKey: string;
  signalType: 'buy' | 'sell';
  barTime: number;
  barClose: number;
  triggerPrice: number;
  isExit: boolean;
  isIntrabarExit: boolean;
  isPreCloseEntry?: boolean;
  entryTime?: number;
  exitReason?: 'سیگنال' | 'حد سود' | 'حد ضرر' | 'استاپ تریل' | 'لیکویید' | 'بسته در پایان';
  closedDirection?: 'long' | 'short';
  markerLabel: string;
  signalSummary: string;
}

export interface PineEvalResult {
  triggered: boolean;
  signalType: 'buy' | 'sell' | null;
  barTime: number;
  barClose: number;
  triggerPrice: number;
  isExit?: boolean;
  isIntrabarExit?: boolean;
  exitReason?: 'سیگنال' | 'حد سود' | 'حد ضرر' | 'استاپ تریل' | 'لیکویید' | 'بسته در پایان';
  closedDirection?: 'long' | 'short';
  eventKey?: string;
  events: PineAlertSignalEvent[];
  strategyName: string;
  signalSummary: string;
  error?: string;
}

const DEFAULT_ALERT_BACKTEST_SETTINGS: BacktestSettings = {
  initialCapital: 10_000,
  positionSizePct: 100,
  commissionPct: 0.05,
  stopLossPct: 0,
  takeProfitPct: 0,
  allowShort: true,
};

function isIntrabarRiskExitReason(
  reason: string | undefined
): reason is 'استاپ تریل' | 'حد ضرر' | 'حد سود' | 'لیکویید' {
  return (
    reason === 'استاپ تریل' ||
    reason === 'حد ضرر' ||
    reason === 'حد سود' ||
    reason === 'لیکویید'
  );
}

function getExitShortTag(
  reason: 'سیگنال' | 'حد سود' | 'حد ضرر' | 'استاپ تریل' | 'لیکویید' | 'بسته در پایان'
): string {
  if (reason === 'استاپ تریل') return 'TSL';
  if (reason === 'حد ضرر') return 'SL';
  if (reason === 'حد سود') return 'TP';
  if (reason === 'لیکویید') return 'LIQ';
  return 'Exit';
}

/**
 * Pure TypeScript sandboxed Pine Script v5 signal evaluator (zero eval/Function).
 * - Entry signals & signal-based exits strictly obey `confirmOnClose` (bar close when true).
 * - Intrabar risk exits (Trailing Stop / Stop Loss / Take Profit) are detected in REAL TIME
 *   on the live forming bar using the exact execution price (`tr.exitPrice`), without waiting for candle close.
 * - Also scans recent closed bars (when `minBarTime` is provided) so a brief network delay or
 *   candle boundary rollover (including when `confirmOnClose=false`) NEVER drops a TSL/SL/TP exit.
 */
export function evaluatePineAlert(params: {
  candles: Candle[];
  pineScript: string;
  signalFilter: PineSignalFilter;
  allowShort?: boolean;
  confirmOnClose?: boolean;
  backtestSettings?: Partial<BacktestSettings>;
  livePrice?: number | null;
  minBarTime?: number;
  timeframeSec?: number;
  nowMs?: number;
  lockedRiskExits?: LockedRiskExit[];
}): PineEvalResult | null {
  const {
    candles,
    pineScript,
    signalFilter,
    allowShort = true,
    confirmOnClose = true,
    backtestSettings,
    livePrice,
    minBarTime,
    timeframeSec,
    nowMs,
    lockedRiskExits,
  } = params;
  if (!candles || candles.length < 40) return null;
  const code = String(pineScript || '').trim();
  if (!code || code.length > 131_072) return null;

  const closedIdx = confirmOnClose ? candles.length - 2 : candles.length - 1;
  const liveIdx = candles.length - 1;
  if (closedIdx < 1 || closedIdx >= candles.length) return null;
  const closedBar = candles[closedIdx];
  const liveBar = candles[liveIdx];

  const mergedSettings: BacktestSettings = {
    ...DEFAULT_ALERT_BACKTEST_SETTINGS,
    ...(backtestSettings || {}),
    allowShort: backtestSettings?.tradeDirection
      ? backtestSettings.tradeDirection !== 'long_only'
      : (backtestSettings?.allowShort ?? allowShort),
  };

  const bt = runPineBacktest(code, candles, mergedSettings, {
    skipSignalsOnLastBar: confirmOnClose && liveBar.time !== closedBar.time,
    lockedRiskExits,
  });
  const strategyName = bt.strategyName || 'پاین اسکریپت';

  if (bt.error) {
    return {
      triggered: false,
      signalType: null,
      barTime: closedBar.time,
      barClose: closedBar.close,
      triggerPrice: closedBar.close,
      events: [],
      strategyName,
      signalSummary: bt.error,
      error: bt.error,
    };
  }

  // Filter for NEW entries: 'buy' allows Long entries, 'sell' allows Short entries, 'buy_or_sell' allows both.
  const matchesEntryFilter = (sig: 'buy' | 'sell'): boolean =>
    signalFilter === 'buy_or_sell' ||
    (signalFilter === 'buy' && sig === 'buy') ||
    (signalFilter === 'sell' && sig === 'sell');

  // Filter for POSITION EXITS (TSL / SL / TP / strategy.close):
  // Always allow closing an open position whose direction is enabled by `signalFilter`!
  // (e.g., if signalFilter='buy' for Long-only alerts, closing that Long via TSL/SL/TP sends SELL with isExit=true!)
  const matchesExitForDirection = (dir: 'long' | 'short'): boolean =>
    signalFilter === 'buy_or_sell' ||
    (signalFilter === 'buy' && dir === 'long') ||
    (signalFilter === 'sell' && dir === 'short');

  // Note: runPineBacktest returns bt.trades in NEWEST-FIRST order (index 0 = most recent trade).
  const findExactEntryPrice = (barTime: number, dir: 'long' | 'short'): number | null => {
    for (let i = 0; i < bt.trades.length; i++) {
      const tr = bt.trades[i];
      if (tr.entryTime === barTime && tr.direction === dir && Number.isFinite(tr.entryPrice) && tr.entryPrice > 0) {
        return tr.entryPrice;
      }
    }
    if (
      bt.liveRiskLevels &&
      bt.liveRiskLevels.entryTime === barTime &&
      bt.liveRiskLevels.direction === dir &&
      Number.isFinite(bt.liveRiskLevels.entryPrice) &&
      bt.liveRiskLevels.entryPrice > 0
    ) {
      return bt.liveRiskLevels.entryPrice;
    }
    return null;
  };

  const events: PineAlertSignalEvent[] = [];
  const seenKeys = new Set<string>();
  const pushEvent = (ev: PineAlertSignalEvent) => {
    if (seenKeys.has(ev.eventKey)) return;
    seenKeys.add(ev.eventKey);
    events.push(ev);
  };

  // Helper: inspect intrabar risk exits (TSL / SL / TP / LIQ) already closed in bt.trades on a specific bar.
  // Iterate oldest-to-newest so chronological order is preserved if multiple trades touch the bar.
  const collectRiskExitsOnBar = (bar: Candle, maxConfirmedEntryTime?: number) => {
    for (let i = bt.trades.length - 1; i >= 0; i--) {
      const tr = bt.trades[i];
      if (tr.alertSkipped) continue;
      if (
        tr.exitTime === bar.time &&
        isIntrabarRiskExitReason(tr.exitReason) &&
        (maxConfirmedEntryTime === undefined || tr.entryTime <= maxConfirmedEntryTime)
      ) {
        if (!matchesExitForDirection(tr.direction)) continue;
        const sigType: 'buy' | 'sell' = tr.direction === 'long' ? 'sell' : 'buy';
        const exactPrice =
          typeof tr.riskLevelPrice === 'number' && Number.isFinite(tr.riskLevelPrice) && tr.riskLevelPrice > 0
            ? tr.riskLevelPrice
            : Number.isFinite(tr.exitPrice) && tr.exitPrice > 0
              ? tr.exitPrice
              : bar.close;
        const shortTag = getExitShortTag(tr.exitReason);
        const posLabel = tr.direction === 'long' ? 'Long' : 'Short';
        // Key tied to the trade's entryTime so a real-time liveRiskLevels trigger on bar N
        // and the formal trade close on bar N+1 share the exact same dedup key (never duplicates!)
        pushEvent({
          eventKey: `pos:${tr.entryTime}:exit:${sigType}`,
          signalType: sigType,
          barTime: bar.time,
          barClose: bar.close,
          triggerPrice: exactPrice,
          isExit: true,
          isIntrabarExit: true,
          entryTime: tr.entryTime,
          exitReason: tr.exitReason,
          closedDirection: tr.direction,
          markerLabel: shortTag,
          signalSummary: `خروج ${posLabel} با ${tr.exitReason} (${shortTag} · ${sigType === 'sell' ? 'SELL ▼' : 'BUY ▲'}) — ${strategyName}`,
        });
      }
    }
  };

  // 1. Recent closed-bar safety-net scan for any TSL/SL/TP exit that closed on recent bars
  //    (covers brief fetch hiccups, 1m bar rollovers, AND the just-closed bar candles[len-2] when confirmOnClose=false)
  const lastCompletedIdx = Math.max(1, candles.length - 2);
  const lookbackStartIdx =
    typeof minBarTime === 'number' && Number.isFinite(minBarTime) && minBarTime > 0
      ? Math.max(1, lastCompletedIdx - 4)
      : Math.min(closedIdx, lastCompletedIdx);

  for (let idx = lookbackStartIdx; idx <= lastCompletedIdx; idx++) {
    const bar = candles[idx];
    if (typeof minBarTime === 'number' && Number.isFinite(minBarTime) && minBarTime > 0 && bar.time < minBarTime) {
      continue;
    }
    collectRiskExitsOnBar(bar);
  }
  if (closedIdx > lastCompletedIdx) {
    // When confirmOnClose=false, closedBar === liveBar; check risk exits on liveBar as well
    collectRiskExitsOnBar(closedBar);
  }

  //    b) Entry signals on closedBar (entries stay strictly on candle close when confirmOnClose=true)
  //       Primary source of truth: actual executed entries in bt.trades / bt.liveRiskLevels so reversal bars
  //       are ALWAYS classified as new entries (isExit: false) even if an exit also occurred on the same bar.
  let detectedEntry: 'buy' | 'sell' | null = null;
  let detectedEntryPrice: number | null = null;
  let markerLabel = '';
  let entryAlertSkipped = false;

  for (let i = 0; i < bt.trades.length; i++) {
    const tr = bt.trades[i];
    if (tr.entryTime === closedBar.time) {
      if (tr.alertSkipped) {
        entryAlertSkipped = true;
        break;
      }
      detectedEntry = tr.direction === 'long' ? 'buy' : 'sell';
      detectedEntryPrice = Number.isFinite(tr.entryPrice) && tr.entryPrice > 0 ? tr.entryPrice : null;
      markerLabel = tr.direction === 'long' ? 'Long' : 'Short';
      break;
    }
  }

  if (!detectedEntry && !entryAlertSkipped && bt.liveRiskLevels && bt.liveRiskLevels.entryTime === closedBar.time) {
    if (bt.liveRiskLevels.alertSkipped) {
      entryAlertSkipped = true;
    } else {
      detectedEntry = bt.liveRiskLevels.direction === 'long' ? 'buy' : 'sell';
      detectedEntryPrice =
        Number.isFinite(bt.liveRiskLevels.entryPrice) && bt.liveRiskLevels.entryPrice > 0
          ? bt.liveRiskLevels.entryPrice
          : null;
      markerLabel = bt.liveRiskLevels.direction === 'long' ? 'Long' : 'Short';
    }
  }

  //       Fallback: inspect bt.markers (sorted oldest-first) for arrowUp / arrowDown
  if (!detectedEntry && !entryAlertSkipped) {
    for (let i = bt.markers.length - 1; i >= 0; i--) {
      const m = bt.markers[i];
      if (m.time < closedBar.time) break;
      if (m.time === closedBar.time) {
        if (m.alertSkipped || m.kind === 'alertSkipped') continue;
        if (m.shape === 'arrowUp') {
          detectedEntry = 'buy';
          markerLabel = m.text || 'Long';
          break;
        }
        if (m.shape === 'arrowDown') {
          detectedEntry = 'sell';
          markerLabel = m.text || 'Short';
          break;
        }
      }
    }
  }

  if (detectedEntry && matchesEntryFilter(detectedEntry)) {
    const dir: 'long' | 'short' = detectedEntry === 'buy' ? 'long' : 'short';
    const exactEntryPrice = detectedEntryPrice ?? findExactEntryPrice(closedBar.time, dir) ?? closedBar.close;
    pushEvent({
      eventKey: `${closedBar.time}:entry:${detectedEntry}`,
      signalType: detectedEntry,
      barTime: closedBar.time,
      barClose: closedBar.close,
      triggerPrice: exactEntryPrice,
      isExit: false,
      isIntrabarExit: false,
      markerLabel,
      signalSummary: `سیگنال ${detectedEntry === 'buy' ? 'خرید (BUY ▲)' : 'فروش (SELL ▼)'} — ${strategyName} (${markerLabel})`,
    });
  } else if (!detectedEntry) {
    // c) Signal-based close (e.g. strategy.close("Long")) on closedBar — only for non-skipped positions
    for (let i = 0; i < bt.trades.length; i++) {
      const tr = bt.trades[i];
      if (tr.exitTime === closedBar.time && tr.exitReason === 'سیگنال' && !tr.alertSkipped) {
        if (matchesExitForDirection(tr.direction)) {
          const sigType: 'buy' | 'sell' = tr.direction === 'long' ? 'sell' : 'buy';
          const exactExitPrice =
            Number.isFinite(tr.exitPrice) && tr.exitPrice > 0 ? tr.exitPrice : closedBar.close;
          const exitLabel = tr.direction === 'long' ? 'Exit Long (Sell)' : 'Exit Short (Buy)';
          pushEvent({
            eventKey: `${closedBar.time}:exit:سیگنال:${sigType}`,
            signalType: sigType,
            barTime: closedBar.time,
            barClose: closedBar.close,
            triggerPrice: exactExitPrice,
            isExit: true,
            isIntrabarExit: false,
            exitReason: 'سیگنال',
            closedDirection: tr.direction,
            markerLabel: exitLabel,
            signalSummary: `سیگنال ${sigType === 'buy' ? 'خرید (BUY ▲)' : 'فروش (SELL ▼)'} — ${strategyName} (${exitLabel})`,
          });
        }
        break;
      }
    }
  }

  // 2. REAL-TIME intrabar risk exits (TSL / SL / TP) on the LIVE forming bar (never wait for candle close!)
  if (liveBar.time !== closedBar.time) {
    collectRiskExitsOnBar(liveBar, confirmOnClose ? closedBar.time : undefined);
  }

  // 3. REAL-TIME same-bar live price touch against active liveRiskLevels (only for confirmed positions when confirmOnClose=true)
  const livePos = bt.liveRiskLevels;
  const currentPx =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : liveBar.close;

  if (
    livePos &&
    !livePos.alertSkipped &&
    (!confirmOnClose || livePos.entryTime <= closedBar.time) &&
    Number.isFinite(currentPx) &&
    currentPx > 0
  ) {
    const dir = livePos.direction;
    if (matchesExitForDirection(dir)) {
      const sigType: 'buy' | 'sell' = dir === 'long' ? 'sell' : 'buy';
      const fSl = livePos.fixedStopPrice;
      const tSl = livePos.trailingStopPrice;
      const effStop = livePos.effectiveStopPrice;
      const tp = livePos.takeProfitPrice;

      let hitReason: 'استاپ تریل' | 'حد ضرر' | 'حد سود' | null = null;
      let hitPrice: number | null = null;

      if (dir === 'long') {
        if (effStop !== null && Number.isFinite(effStop) && currentPx <= effStop) {
          hitPrice = effStop;
          hitReason =
            tSl !== null && (fSl === null || tSl >= fSl) ? 'استاپ تریل' : 'حد ضرر';
        } else if (tp !== null && Number.isFinite(tp) && currentPx >= tp) {
          hitPrice = tp;
          hitReason = 'حد سود';
        }
      } else {
        if (effStop !== null && Number.isFinite(effStop) && currentPx >= effStop) {
          hitPrice = effStop;
          hitReason =
            tSl !== null && (fSl === null || tSl <= fSl) ? 'استاپ تریل' : 'حد ضرر';
        } else if (tp !== null && Number.isFinite(tp) && currentPx <= tp) {
          hitPrice = tp;
          hitReason = 'حد سود';
        }
      }

      if (hitReason && hitPrice !== null && hitPrice > 0) {
        const shortTag = getExitShortTag(hitReason);
        const posLabel = dir === 'long' ? 'Long' : 'Short';
        pushEvent({
          eventKey: `pos:${livePos.entryTime}:exit:${sigType}`,
          signalType: sigType,
          barTime: liveBar.time,
          barClose: currentPx,
          triggerPrice: hitPrice,
          isExit: true,
          isIntrabarExit: true,
          entryTime: livePos.entryTime,
          exitReason: hitReason,
          closedDirection: dir,
          markerLabel: shortTag,
          signalSummary: `خروج ${posLabel} با ${hitReason} (${shortTag} · ${sigType === 'sell' ? 'SELL ▼' : 'BUY ▲'}) — ${strategyName}`,
        });
      }
    }
  }

  // 4. OPTIONAL PRE-CLOSE ENTRY (ENTRIES ONLY — exits & Trailing Stop stay completely untouched!)
  //    When `entryPreCloseMs > 0` and `confirmOnClose = true`, evaluate the forming `liveBar`
  //    during the final `entryPreCloseMs` milliseconds before candle close and emit ONLY new
  //    opening entries (`isExit: false`) using the exact same `eventKey = "${liveBar.time}:entry:..."`
  //    so once the bar closes milliseconds later, it will NEVER double-fire.
  const rawEntryPreCloseMs =
    typeof mergedSettings.entryPreCloseMs === 'number' &&
    Number.isFinite(mergedSettings.entryPreCloseMs)
      ? Math.max(0, Math.min(15_000, Math.round(mergedSettings.entryPreCloseMs)))
      : 0;

  if (
    rawEntryPreCloseMs > 0 &&
    confirmOnClose &&
    liveBar.time !== closedBar.time &&
    typeof timeframeSec === 'number' &&
    Number.isFinite(timeframeSec) &&
    timeframeSec > 0
  ) {
    const effectivePreCloseMs = Math.min(
      rawEntryPreCloseMs,
      Math.max(50, Math.floor(timeframeSec * 1000) - 100)
    );
    const evalNowMs =
      typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const barCloseMs = (liveBar.time + timeframeSec) * 1000;
    const remainingMs = barCloseMs - evalNowMs;

    if (remainingMs <= effectivePreCloseMs && remainingMs >= -2_000) {
      const btPreClose = runPineBacktest(code, candles, mergedSettings, {
        skipSignalsOnLastBar: false,
        lockedRiskExits,
      });
      if (!btPreClose.error) {
        let preEntry: 'buy' | 'sell' | null = null;
        let preEntryPrice: number | null = null;
        let preMarkerLabel = '';
        let preEntrySkipped = false;

        for (let i = 0; i < btPreClose.trades.length; i++) {
          const tr = btPreClose.trades[i];
          if (tr.entryTime === liveBar.time) {
            if (tr.alertSkipped) {
              preEntrySkipped = true;
              break;
            }
            preEntry = tr.direction === 'long' ? 'buy' : 'sell';
            preEntryPrice =
              Number.isFinite(tr.entryPrice) && tr.entryPrice > 0 ? tr.entryPrice : null;
            preMarkerLabel = tr.direction === 'long' ? 'Long' : 'Short';
            break;
          }
        }

        if (
          !preEntry &&
          !preEntrySkipped &&
          btPreClose.liveRiskLevels &&
          btPreClose.liveRiskLevels.entryTime === liveBar.time
        ) {
          if (btPreClose.liveRiskLevels.alertSkipped) {
            preEntrySkipped = true;
          } else {
            preEntry = btPreClose.liveRiskLevels.direction === 'long' ? 'buy' : 'sell';
            preEntryPrice =
              Number.isFinite(btPreClose.liveRiskLevels.entryPrice) &&
              btPreClose.liveRiskLevels.entryPrice > 0
                ? btPreClose.liveRiskLevels.entryPrice
                : null;
            preMarkerLabel = btPreClose.liveRiskLevels.direction === 'long' ? 'Long' : 'Short';
          }
        }

        if (!preEntry && !preEntrySkipped) {
          for (let i = btPreClose.markers.length - 1; i >= 0; i--) {
            const m = btPreClose.markers[i];
            if (m.time < liveBar.time) break;
            if (m.time === liveBar.time) {
              if (m.alertSkipped || m.kind === 'alertSkipped') continue;
              if (m.shape === 'arrowUp') {
                preEntry = 'buy';
                preMarkerLabel = m.text || 'Long';
                break;
              }
              if (m.shape === 'arrowDown') {
                preEntry = 'sell';
                preMarkerLabel = m.text || 'Short';
                break;
              }
            }
          }
        }

        if (preEntry && matchesEntryFilter(preEntry)) {
          const exactPreEntryPrice =
            typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
              ? livePrice
              : (preEntryPrice ?? liveBar.close);
          pushEvent({
            eventKey: `${liveBar.time}:entry:${preEntry}`,
            signalType: preEntry,
            barTime: liveBar.time,
            barClose: liveBar.close,
            triggerPrice: exactPreEntryPrice,
            isExit: false,
            isIntrabarExit: false,
            isPreCloseEntry: true,
            markerLabel: preMarkerLabel,
            signalSummary: `سیگنال ${preEntry === 'buy' ? 'خرید (BUY ▲)' : 'فروش (SELL ▼)'} (ورود ${effectivePreCloseMs}ms قبل از کلوز) — ${strategyName} (${preMarkerLabel})`,
          });
        }
      }
    }
  }

  const primary = events.length > 0 ? events[events.length - 1] : null;

  return {
    triggered: primary !== null,
    signalType: primary ? primary.signalType : null,
    barTime: primary ? primary.barTime : closedBar.time,
    barClose: primary ? primary.barClose : closedBar.close,
    triggerPrice: primary ? primary.triggerPrice : closedBar.close,
    isExit: primary?.isExit,
    isIntrabarExit: primary?.isIntrabarExit,
    exitReason: primary?.exitReason,
    closedDirection: primary?.closedDirection,
    eventKey: primary?.eventKey,
    events,
    strategyName,
    signalSummary: primary ? primary.signalSummary : '',
  };
}

export type VolumeMaType = 'sma' | 'ema';
export type VolumeAlertCondition =
  | 'vol_ma_below_value'
  | 'vol_ma_above_value'
  | 'vol_below_ma'
  | 'vol_above_ma'
  | 'vol_below_value'
  | 'vol_above_value';

export const VALID_VOLUME_CONDITIONS: readonly VolumeAlertCondition[] = [
  'vol_ma_below_value',
  'vol_ma_above_value',
  'vol_below_ma',
  'vol_above_ma',
  'vol_below_value',
  'vol_above_value',
];

export function isValidVolumeAlertCondition(v: unknown): v is VolumeAlertCondition {
  return typeof v === 'string' && (VALID_VOLUME_CONDITIONS as readonly string[]).includes(v);
}

export function formatCompactVolume(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(val / 1e3).toFixed(2)}K`;
  if (abs >= 1) return val.toFixed(2);
  return val.toFixed(4);
}

export function getVolumeConditionLabelFa(
  condition: VolumeAlertCondition,
  maType: VolumeMaType = 'sma',
  maLength = 20,
  threshold = 0,
  maMultiplier = 1
): string {
  const maTag = `${maType.toUpperCase()}(${maLength})`;
  const thrText = formatCompactVolume(threshold);
  const multText = maMultiplier === 1 ? '' : ` × ${maMultiplier}`;
  switch (condition) {
    case 'vol_ma_below_value':
      return `میانگین حجم ${maTag} کمتر از ${thrText}`;
    case 'vol_ma_above_value':
      return `میانگین حجم ${maTag} بیشتر از ${thrText}`;
    case 'vol_below_ma':
      return `حجم کندل کمتر از ${maTag}${multText}`;
    case 'vol_above_ma':
      return `حجم کندل بیشتر از ${maTag}${multText}`;
    case 'vol_below_value':
      return `حجم کندل کمتر از ${thrText}`;
    case 'vol_above_value':
      return `حجم کندل بیشتر از ${thrText}`;
  }
}

export interface VolumeEvalResult {
  triggered: boolean;
  barTime: number;
  barClose: number;
  currentVolume: number;
  currentVolumeMa: number;
  signalSummary: string;
}

export function computeVolumeMaSeries(
  candles: Candle[],
  maType: VolumeMaType,
  maLength: number
): Float64Array {
  const n = candles.length;
  const len = Math.max(1, Math.min(500, Math.round(maLength || 20)));
  const out = new Float64Array(n).fill(NaN);
  if (n === 0) return out;

  if (maType === 'ema') {
    const k = 2 / (len + 1);
    let ema = Number.isFinite(candles[0].volume) ? candles[0].volume : 0;
    out[0] = ema;
    for (let i = 1; i < n; i++) {
      const v = Number.isFinite(candles[i].volume) ? candles[i].volume : 0;
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  // SMA
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = Number.isFinite(candles[i].volume) ? candles[i].volume : 0;
    sum += v;
    if (i >= len) {
      const old = Number.isFinite(candles[i - len].volume) ? candles[i - len].volume : 0;
      sum -= old;
    }
    const denom = i < len - 1 ? i + 1 : len;
    out[i] = sum / denom;
  }
  return out;
}

export function evaluateVolumeAlert(params: {
  candles: Candle[];
  maType?: VolumeMaType;
  maLength?: number;
  condition: VolumeAlertCondition;
  threshold?: number;
  maMultiplier?: number;
  confirmOnClose?: boolean;
}): VolumeEvalResult | null {
  const {
    candles,
    maType = 'sma',
    maLength = 20,
    condition,
    threshold = 0,
    maMultiplier = 1,
    confirmOnClose = true,
  } = params;

  if (!candles || candles.length < 5) return null;
  const safeLen = Math.max(1, Math.min(500, Math.round(maLength || 20)));
  const safeMult = Number.isFinite(maMultiplier) && maMultiplier > 0 ? maMultiplier : 1;
  const safeThreshold = Number.isFinite(threshold) && threshold >= 0 ? threshold : 0;

  const targetIdx = confirmOnClose ? candles.length - 2 : candles.length - 1;
  if (targetIdx < 0 || targetIdx >= candles.length) return null;

  const maSeries = computeVolumeMaSeries(candles, maType, safeLen);
  const bar = candles[targetIdx];
  const currVol = Number.isFinite(bar.volume) ? bar.volume : 0;
  const currMa = maSeries[targetIdx];
  if (!Number.isFinite(currMa)) return null;

  let triggered = false;
  switch (condition) {
    case 'vol_ma_below_value':
      triggered = currMa <= safeThreshold;
      break;
    case 'vol_ma_above_value':
      triggered = currMa >= safeThreshold;
      break;
    case 'vol_below_ma':
      triggered = currMa > 0 && currVol <= currMa * safeMult;
      break;
    case 'vol_above_ma':
      triggered = currMa > 0 && currVol >= currMa * safeMult;
      break;
    case 'vol_below_value':
      triggered = currVol <= safeThreshold;
      break;
    case 'vol_above_value':
      triggered = currVol >= safeThreshold;
      break;
  }

  const maTag = `${maType.toUpperCase()}(${safeLen})`;
  return {
    triggered,
    barTime: bar.time,
    barClose: bar.close,
    currentVolume: currVol,
    currentVolumeMa: currMa,
    signalSummary: `حجم: ${formatCompactVolume(currVol)} | ${maTag}: ${formatCompactVolume(currMa)} (${getVolumeConditionLabelFa(condition, maType, safeLen, safeThreshold, safeMult)})`,
  };
}

