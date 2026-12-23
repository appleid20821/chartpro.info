import type { MarginMode, PositionSizeMode, TradeRecord } from '../types/market';

export type ProfitVaultThresholdMode = '2x_equity' | '2x_profit';
export type ProfitVaultReinjectMode = 'any_loss' | 'stop_loss_only';

export interface ProfitVaultEvent {
  type: 'skim' | 'reinject';
  time: number;
  tradeId: number;
  exitReason: TradeRecord['exitReason'];
  amount: number;
  activeAfter: number;
  reserveAfter: number;
  totalAfter: number;
  baselineAfter: number;
}

export interface ProfitVaultCurvePoint {
  time: number;
  totalEquity: number;
  activeEquity: number;
  reserve: number;
  baselineEquity: number;
}

export interface ProfitVaultSimulationInput {
  trades: TradeRecord[];
  originalEquityCurve: { time: number; value: number }[];
  initialCapital: number;
  positionSizePct?: number;
  positionSizeMode?: PositionSizeMode;
  positionSizeUsd?: number;
  compoundProfit?: boolean;
  commissionPct?: number;
  liquidationEnabled?: boolean;
  leverage?: number;
  marginMode?: MarginMode;
  totalTradesCount?: number;
  thresholdMode?: ProfitVaultThresholdMode;
  reinjectMode?: ProfitVaultReinjectMode;
}

export interface ProfitVaultSimulationResult {
  curve: ProfitVaultCurvePoint[];
  events: ProfitVaultEvent[];
  finalTotalEquity: number;
  finalActiveEquity: number;
  finalReserve: number;
  theoryNetProfitPct: number;
  theoryMaxDrawdownPct: number;
  theoryMaxDrawdownUsd: number;
  baselineFinalEquity: number;
  baselineNetProfitPct: number;
  baselineMaxDrawdownPct: number;
  baselineMaxDrawdownUsd: number;
  diffVsBaselineUsd: number;
  diffVsBaselinePct: number;
  drawdownImprovementPct: number; // positive => theory had smaller max drawdown
  skimCount: number;
  reinjectCount: number;
  totalSkimmedUsd: number;
  totalReinjectedUsd: number;
  tradesSimulated: number;
  isTruncated: boolean;
  isOriginalCompounded: boolean;
}

const STOP_EXIT_REASONS = new Set<TradeRecord['exitReason']>([
  'حد ضرر',
  'استاپ تریل',
  'لیکویید',
]);

function round2(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

export function simulateProfitVaultTheory(
  input: ProfitVaultSimulationInput
): ProfitVaultSimulationResult {
  const safeInit =
    Number.isFinite(input.initialCapital) && input.initialCapital > 0
      ? input.initialCapital
      : 1000;
  const commRate = Math.max(0, Number(input.commissionPct ?? 0)) / 100;
  const liqEnabled = Boolean(input.liquidationEnabled);
  const safeLeverage = liqEnabled
    ? Math.max(1, Math.min(125, Math.round(Number(input.leverage ?? 10) || 10)))
    : 1;
  const marginMode: MarginMode = input.marginMode === 'cross' ? 'cross' : 'isolated';
  const posSizeMode: PositionSizeMode =
    input.positionSizeMode === 'fixed_usd' ? 'fixed_usd' : 'percent';
  const posSizePct = Math.min(100, Math.max(1, Number(input.positionSizePct ?? 100) || 100));
  const stakeFraction =
    posSizeMode === 'fixed_usd'
      ? Math.min(1, Math.max(0.01, Number(input.positionSizeUsd ?? safeInit) / safeInit))
      : posSizePct / 100;

  const isOriginalCompounded =
    posSizeMode === 'fixed_usd' && Boolean(input.compoundProfit);

  const thresholdMode: ProfitVaultThresholdMode = input.thresholdMode ?? '2x_equity';
  const reinjectMode: ProfitVaultReinjectMode = input.reinjectMode ?? 'any_loss';
  const triggerMultiplier = thresholdMode === '2x_profit' ? 3 : 2;
  const minViable = Math.min(0.05, Math.max(0.001, safeInit * 0.005));

  // result.trades is stored newest-first in pineEngine; sort chronologically (exclude alert-skipped trades)
  const sortedTrades = input.trades
    .filter((t) => !t.alertSkipped)
    .sort((a, b) => a.id - b.id || a.exitTime - b.exitTime);

  const computeTradePnl = (capitalBefore: number, trade: TradeRecord): number => {
    if (!Number.isFinite(capitalBefore) || capitalBefore <= minViable || trade.entryPrice <= 0) {
      return 0;
    }
    const marginToUse = Math.min(
      capitalBefore,
      Math.max(minViable, capitalBefore * stakeFraction)
    );
    const notional = liqEnabled ? marginToUse * safeLeverage : marginToUse;
    const quantity = notional / trade.entryPrice;
    const entryComm = notional * commRate;
    const exitComm = quantity * trade.exitPrice * commRate;
    const grossPnl =
      trade.direction === 'long'
        ? (trade.exitPrice - trade.entryPrice) * quantity
        : (trade.entryPrice - trade.exitPrice) * quantity;

    let netPnl = grossPnl - (entryComm + exitComm);

    if (trade.exitReason === 'لیکویید') {
      const lossUsd =
        marginMode === 'cross'
          ? Math.max(0, capitalBefore)
          : Math.min(Math.max(0, capitalBefore), marginToUse);
      netPnl = -lossUsd;
    } else if (liqEnabled) {
      const maxLossCap =
        marginMode === 'cross' ? Math.max(0, capitalBefore) : marginToUse;
      if (netPnl < -maxLossCap) {
        netPnl = -maxLossCap;
      }
    }

    return Number.isFinite(netPnl) ? netPnl : 0;
  };

  let activeEquity = safeInit;
  let reserve = 0;
  let cycleBase = safeInit;
  let baselineEquity = safeInit;

  let theoryPeak = safeInit;
  let theoryMaxDdPct = 0;
  let theoryMaxDdUsd = 0;

  let basePeak = safeInit;
  let baseMaxDdPct = 0;
  let baseMaxDdUsd = 0;

  let skimCount = 0;
  let reinjectCount = 0;
  let totalSkimmedUsd = 0;
  let totalReinjectedUsd = 0;

  const events: ProfitVaultEvent[] = [];

  interface TradeStepSnapshot {
    exitTime: number;
    totalEquity: number;
    activeEquity: number;
    reserve: number;
    baselineEquity: number;
  }

  const snapshots: TradeStepSnapshot[] = new Array(sortedTrades.length);

  for (let i = 0; i < sortedTrades.length; i++) {
    const trade = sortedTrades[i];

    const theoryPnl = computeTradePnl(activeEquity, trade);
    const basePnl = computeTradePnl(baselineEquity, trade);

    activeEquity = Math.max(0, activeEquity + theoryPnl);
    baselineEquity = Math.max(0, baselineEquity + basePnl);

    // 1. Re-inject rule: if we have vaulted reserve and hit the first losing stop/trade,
    // combine reserve + remaining active balance for the very next position.
    const isLoss = theoryPnl < 0;
    const isNotEndClose = trade.exitReason !== 'بسته در پایان';
    const matchesReinjectRule =
      reinjectMode === 'any_loss'
        ? isLoss
        : isLoss && STOP_EXIT_REASONS.has(trade.exitReason);

    if (reserve > 0 && isNotEndClose && matchesReinjectRule) {
      const reinjected = reserve;
      activeEquity += reinjected;
      reserve = 0;
      cycleBase = activeEquity;
      reinjectCount++;
      totalReinjectedUsd += reinjected;

      events.push({
        type: 'reinject',
        time: trade.exitTime,
        tradeId: trade.id,
        exitReason: trade.exitReason,
        amount: reinjected,
        activeAfter: activeEquity,
        reserveAfter: 0,
        totalAfter: activeEquity,
        baselineAfter: baselineEquity,
      });
    }

    // 2. Skim rule: when active equity reaches 2x base (or 3x if 2x-profit mode),
    // vault 50% of active equity into reserve and keep trading with the other 50%.
    let guard = 0;
    while (cycleBase > 0 && activeEquity >= cycleBase * triggerMultiplier && guard < 16) {
      const skimmed = activeEquity * 0.5;
      reserve += skimmed;
      activeEquity -= skimmed;
      skimCount++;
      totalSkimmedUsd += skimmed;

      events.push({
        type: 'skim',
        time: trade.exitTime,
        tradeId: trade.id,
        exitReason: trade.exitReason,
        amount: skimmed,
        activeAfter: activeEquity,
        reserveAfter: reserve,
        totalAfter: activeEquity + reserve,
        baselineAfter: baselineEquity,
      });
      guard++;
    }

    const totalEq = activeEquity + reserve;

    if (totalEq > theoryPeak) theoryPeak = totalEq;
    const tDdUsd = totalEq - theoryPeak;
    const tDdPct = theoryPeak > 0 ? (tDdUsd / theoryPeak) * 100 : 0;
    if (tDdPct < theoryMaxDdPct) theoryMaxDdPct = tDdPct;
    if (tDdUsd < theoryMaxDdUsd) theoryMaxDdUsd = tDdUsd;

    if (baselineEquity > basePeak) basePeak = baselineEquity;
    const bDdUsd = baselineEquity - basePeak;
    const bDdPct = basePeak > 0 ? (bDdUsd / basePeak) * 100 : 0;
    if (bDdPct < baseMaxDdPct) baseMaxDdPct = bDdPct;
    if (bDdUsd < baseMaxDdUsd) baseMaxDdUsd = bDdUsd;

    snapshots[i] = {
      exitTime: trade.exitTime,
      totalEquity: totalEq,
      activeEquity,
      reserve,
      baselineEquity,
    };
  }

  // Align curve 1-to-1 with originalEquityCurve timestamps
  const origCurve = input.originalEquityCurve;
  const curve: ProfitVaultCurvePoint[] = new Array(origCurve.length);
  let snapIdx = 0;
  let curTotal = safeInit;
  let curActive = safeInit;
  let curReserve = 0;
  let curBaseline = safeInit;

  for (let i = 0; i < origCurve.length; i++) {
    const t = origCurve[i].time;
    while (snapIdx < snapshots.length && snapshots[snapIdx].exitTime <= t) {
      const s = snapshots[snapIdx];
      curTotal = s.totalEquity;
      curActive = s.activeEquity;
      curReserve = s.reserve;
      curBaseline = s.baselineEquity;
      snapIdx++;
    }
    curve[i] = {
      time: t,
      totalEquity: curTotal,
      activeEquity: curActive,
      reserve: curReserve,
      baselineEquity: curBaseline,
    };
  }

  const finalTotalEquity = activeEquity + reserve;
  const theoryNetProfitPct = ((finalTotalEquity - safeInit) / safeInit) * 100;
  const baselineNetProfitPct = ((baselineEquity - safeInit) / safeInit) * 100;
  const diffVsBaselineUsd = finalTotalEquity - baselineEquity;
  const diffVsBaselinePct =
    baselineEquity > 1e-6
      ? (diffVsBaselineUsd / baselineEquity) * 100
      : finalTotalEquity > 0
        ? 100
        : 0;

  // Both maxDds are <= 0 (e.g., theory -15%, baseline -25% => improvement +10%)
  const drawdownImprovementPct = round2(theoryMaxDdPct - baseMaxDdPct);

  return {
    curve,
    events,
    finalTotalEquity,
    finalActiveEquity: activeEquity,
    finalReserve: reserve,
    theoryNetProfitPct: round2(theoryNetProfitPct),
    theoryMaxDrawdownPct: Math.max(-100, Math.min(0, round2(theoryMaxDdPct))),
    theoryMaxDrawdownUsd: Math.min(0, round2(theoryMaxDdUsd)),
    baselineFinalEquity: baselineEquity,
    baselineNetProfitPct: round2(baselineNetProfitPct),
    baselineMaxDrawdownPct: Math.max(-100, Math.min(0, round2(baseMaxDdPct))),
    baselineMaxDrawdownUsd: Math.min(0, round2(baseMaxDdUsd)),
    diffVsBaselineUsd,
    diffVsBaselinePct: round2(diffVsBaselinePct),
    drawdownImprovementPct,
    skimCount,
    reinjectCount,
    totalSkimmedUsd,
    totalReinjectedUsd,
    tradesSimulated: sortedTrades.length,
    isTruncated:
      typeof input.totalTradesCount === 'number' &&
      input.totalTradesCount > sortedTrades.length,
    isOriginalCompounded,
  };
}
