import { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { BacktestResult, BacktestSettings, MarketPair, Timeframe, TradeRecord } from '../types/market';

interface BacktestSummaryTabProps {
  result: BacktestResult | null;
  settings: BacktestSettings;
  activePair: MarketPair;
  testedCandleCount: number;
  testedTimeframe: Timeframe;
  dateSpanLabel: string | null;
  backtestMode: 'chart' | 'range';
}

interface DirectionalStats {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  evenTrades: number;
  winRate: number;
  netProfit: number;
  netProfitPct: number;
  grossProfit: number;
  grossProfitPct: number;
  grossLoss: number; // positive magnitude
  grossLossPct: number; // positive magnitude
  profitFactor: number;
  commissionPaid: number;
  avgTrade: number;
  avgTradePct: number;
  avgWin: number;
  avgWinPct: number;
  avgLoss: number; // positive magnitude
  avgLossPct: number; // positive magnitude
  payoffRatio: number;
  largestWin: number;
  largestWinPct: number;
  largestLoss: number; // negative or 0
  largestLossPct: number; // negative or 0
  avgBarsAll: number;
  avgBarsWin: number;
  avgBarsLoss: number;
  maxConsecWins: number;
  maxConsecLosses: number;
  maxDrawdownUsd: number; // positive magnitude
  maxDrawdownPct: number; // positive magnitude
  recoveryFactor: number;
}

interface ExitReasonStat {
  reason: TradeRecord['exitReason'];
  label: string;
  count: number;
  sharePct: number;
  totalPnl: number;
  avgPnl: number;
}

function formatUsdSigned(v: number, showPlus = false): string {
  if (!Number.isFinite(v)) return '$∞';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : showPlus && v > 0 ? '+' : '';
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPctSigned(v: number, showPlus = false): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 && showPlus ? '+' : '';
  return `${sign}${v.toFixed(2)}%`;
}

function formatRatio(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  if (v >= 99) return '∞';
  return v.toFixed(3);
}

function computeDirectionalStats(
  chronologicalTrades: TradeRecord[],
  initialCapital: number
): DirectionalStats {
  const safeInit = Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 1000;
  const totalTrades = chronologicalTrades.length;

  let winningTrades = 0;
  let losingTrades = 0;
  let evenTrades = 0;
  let netProfit = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let commissionPaid = 0;
  let sumPnlPctAll = 0;
  let sumPnlPctWin = 0;
  let sumPnlPctLoss = 0;
  let largestWin = 0;
  let largestWinPct = 0;
  let largestLoss = 0;
  let largestLossPct = 0;
  let sumBarsAll = 0;
  let sumBarsWin = 0;
  let sumBarsLoss = 0;

  let curConsecWins = 0;
  let maxConsecWins = 0;
  let curConsecLosses = 0;
  let maxConsecLosses = 0;

  let eq = safeInit;
  let peak = safeInit;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;

  for (let i = 0; i < totalTrades; i++) {
    const t = chronologicalTrades[i];
    const pnl = Number.isFinite(t.pnl) ? t.pnl : 0;
    const pnlPct = Number.isFinite(t.pnlPct) ? t.pnlPct : 0;
    const comm = Number.isFinite(t.commission) ? Math.abs(t.commission) : 0;
    const bars = Number.isFinite(t.barsHeld) && t.barsHeld >= 0 ? t.barsHeld : 0;

    netProfit += pnl;
    commissionPaid += comm;
    sumPnlPctAll += pnlPct;
    sumBarsAll += bars;

    if (pnl > 0) {
      winningTrades++;
      grossProfit += pnl;
      sumPnlPctWin += pnlPct;
      sumBarsWin += bars;
      if (pnl > largestWin) {
        largestWin = pnl;
        largestWinPct = pnlPct;
      }
      curConsecWins++;
      curConsecLosses = 0;
      if (curConsecWins > maxConsecWins) maxConsecWins = curConsecWins;
    } else if (pnl < 0) {
      losingTrades++;
      grossLoss += Math.abs(pnl);
      sumPnlPctLoss += Math.abs(pnlPct);
      sumBarsLoss += bars;
      if (pnl < largestLoss) {
        largestLoss = pnl;
        largestLossPct = pnlPct;
      }
      curConsecLosses++;
      curConsecWins = 0;
      if (curConsecLosses > maxConsecLosses) maxConsecLosses = curConsecLosses;
    } else {
      evenTrades++;
      curConsecWins = 0;
      curConsecLosses = 0;
    }

    eq += pnl;
    if (eq > peak) peak = eq;
    const ddUsd = peak - eq;
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
    if (peak > 0) {
      const ddPct = (ddUsd / peak) * 100;
      if (ddPct > maxDrawdownPct) maxDrawdownPct = Math.min(100, ddPct);
    }
  }

  const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const avgTrade = totalTrades > 0 ? netProfit / totalTrades : 0;
  const avgTradePct = totalTrades > 0 ? sumPnlPctAll / totalTrades : 0;
  const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const avgWinPct = winningTrades > 0 ? sumPnlPctWin / winningTrades : 0;
  const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const avgLossPct = losingTrades > 0 ? sumPnlPctLoss / losingTrades : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 99 : 0;
  const avgBarsAll = totalTrades > 0 ? sumBarsAll / totalTrades : 0;
  const avgBarsWin = winningTrades > 0 ? sumBarsWin / winningTrades : 0;
  const avgBarsLoss = losingTrades > 0 ? sumBarsLoss / losingTrades : 0;
  const recoveryFactor = maxDrawdownUsd > 0 ? netProfit / maxDrawdownUsd : netProfit > 0 ? 99 : 0;

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    evenTrades,
    winRate,
    netProfit,
    netProfitPct: (netProfit / safeInit) * 100,
    grossProfit,
    grossProfitPct: (grossProfit / safeInit) * 100,
    grossLoss,
    grossLossPct: (grossLoss / safeInit) * 100,
    profitFactor,
    commissionPaid,
    avgTrade,
    avgTradePct,
    avgWin,
    avgWinPct,
    avgLoss,
    avgLossPct,
    payoffRatio,
    largestWin,
    largestWinPct,
    largestLoss,
    largestLossPct,
    avgBarsAll,
    avgBarsWin,
    avgBarsLoss,
    maxConsecWins,
    maxConsecLosses,
    maxDrawdownUsd,
    maxDrawdownPct,
    recoveryFactor,
  };
}

function computeSharpeAndSortino(
  equityCurve: { time: number; value: number }[],
  trades: TradeRecord[]
): { sharpe: number | null; sortino: number | null } {
  // Prefer daily equity curve returns (crypto 365 days/year)
  if (equityCurve.length >= 2) {
    const dailyClose = new Map<number, number>();
    for (let i = 0; i < equityCurve.length; i++) {
      const pt = equityCurve[i];
      if (!Number.isFinite(pt.value) || pt.value <= 0) continue;
      const dayKey = Math.floor(pt.time / 86400);
      dailyClose.set(dayKey, pt.value);
    }
    const ordered = Array.from(dailyClose.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, val]) => val);

    if (ordered.length >= 3) {
      const returns: number[] = [];
      for (let i = 1; i < ordered.length; i++) {
        if (ordered[i - 1] > 0) {
          returns.push((ordered[i] - ordered[i - 1]) / ordered[i - 1]);
        }
      }
      if (returns.length >= 2) {
        const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
        const variance =
          returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (returns.length - 1);
        const std = Math.sqrt(Math.max(0, variance));
        const downSq =
          returns.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / returns.length;
        const downStd = Math.sqrt(Math.max(0, downSq));
        const annualizer = Math.sqrt(365);
        return {
          sharpe: std > 1e-12 ? (mean / std) * annualizer : null,
          sortino: downStd > 1e-12 ? (mean / downStd) * annualizer : null,
        };
      }
    }
  }

  // Fallback to per-trade percentage returns
  if (trades.length >= 2) {
    const returns = trades.map((t) => (Number.isFinite(t.pnlPct) ? t.pnlPct / 100 : 0));
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance =
      returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (returns.length - 1);
    const std = Math.sqrt(Math.max(0, variance));
    const downSq = returns.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / returns.length;
    const downStd = Math.sqrt(Math.max(0, downSq));
    return {
      sharpe: std > 1e-12 ? mean / std : null,
      sortino: downStd > 1e-12 ? mean / downStd : null,
    };
  }

  return { sharpe: null, sortino: null };
}

interface SummaryMetricCell {
  primary: string;
  secondary?: string;
  tone?: 'positive' | 'negative' | 'neutral';
}

interface SummaryMetricRow {
  id: string;
  labelFa: string;
  labelEn: string;
  all: SummaryMetricCell;
  long: SummaryMetricCell;
  short: SummaryMetricCell;
  emphasize?: boolean;
  sectionBreak?: boolean;
}

export function BacktestSummaryTab({
  result,
  settings,
  activePair,
  testedCandleCount,
  testedTimeframe,
  dateSpanLabel,
  backtestMode,
}: BacktestSummaryTabProps) {
  const [copied, setCopied] = useState(false);

  const computed = useMemo(() => {
    if (!result || result.error) return null;
    const safeInit =
      Number.isFinite(settings.initialCapital) && settings.initialCapital > 0
        ? settings.initialCapital
        : 1000;

    // Sort chronologically (pineEngine returns newest-first; exclude alert-skipped trades from performance stats)
    const executedTrades = result.trades.filter((t) => !t.alertSkipped);
    const chronoAll = [...executedTrades].sort((a, b) => a.exitTime - b.exitTime || a.id - b.id);
    const chronoLong = chronoAll.filter((t) => t.direction === 'long');
    const chronoShort = chronoAll.filter((t) => t.direction === 'short');

    const allFromTrades = computeDirectionalStats(chronoAll, safeInit);
    const longStats = computeDirectionalStats(chronoLong, safeInit);
    const shortStats = computeDirectionalStats(chronoShort, safeInit);

    const isTruncated = result.metrics.totalTrades > executedTrades.length;

    // Authoritative All-column stats (uses full backtest metrics when trades list was truncated)
    const allStats: DirectionalStats = {
      ...allFromTrades,
      totalTrades: result.metrics.totalTrades,
      winningTrades: result.metrics.winningTrades,
      losingTrades: result.metrics.losingTrades,
      winRate: result.metrics.winRate,
      netProfit: result.metrics.netProfit,
      netProfitPct: result.metrics.netProfitPct,
      grossProfit: result.metrics.grossProfit,
      grossProfitPct: (result.metrics.grossProfit / safeInit) * 100,
      grossLoss: result.metrics.grossLoss,
      grossLossPct: (result.metrics.grossLoss / safeInit) * 100,
      profitFactor: result.metrics.profitFactor,
      avgWin: result.metrics.avgWin,
      avgLoss: result.metrics.avgLoss,
      payoffRatio: result.metrics.payoffRatio,
      maxDrawdownUsd: result.metrics.maxDrawdown,
      maxDrawdownPct: result.metrics.maxDrawdownPct,
      avgTrade:
        result.metrics.totalTrades > 0
          ? result.metrics.netProfit / result.metrics.totalTrades
          : 0,
      recoveryFactor:
        result.metrics.maxDrawdown > 0
          ? result.metrics.netProfit / result.metrics.maxDrawdown
          : result.metrics.netProfit > 0
            ? 99
            : 0,
    };

    const { sharpe, sortino } = computeSharpeAndSortino(result.equityCurve, chronoAll);
    const buyAndHoldUsd = (safeInit * result.metrics.buyAndHoldPct) / 100;

    // Exit reason breakdown
    const reasonDefs: Array<{ reason: TradeRecord['exitReason']; label: string }> = [
      { reason: 'حد سود', label: 'حد سود (Take Profit)' },
      { reason: 'حد ضرر', label: 'حد ضرر (Stop Loss)' },
      { reason: 'استاپ تریل', label: 'استاپ تریل (Trailing Stop)' },
      { reason: 'سیگنال', label: 'سیگنال استراتژی (Signal)' },
      { reason: 'لیکویید', label: 'لیکوییدیشن (Liquidation)' },
      { reason: 'بسته در پایان', label: 'بسته در پایان بازه' },
    ];

    const exitBreakdown: ExitReasonStat[] = reasonDefs
      .map(({ reason, label }) => {
        const subset = chronoAll.filter((t) => t.exitReason === reason);
        const totalPnl = subset.reduce((s, t) => s + (Number.isFinite(t.pnl) ? t.pnl : 0), 0);
        return {
          reason,
          label,
          count: subset.length,
          sharePct: chronoAll.length > 0 ? (subset.length / chronoAll.length) * 100 : 0,
          totalPnl,
          avgPnl: subset.length > 0 ? totalPnl / subset.length : 0,
        };
      })
      .filter((row) => row.count > 0);

    const stopLossTrades = chronoAll.filter(
      (t) => t.exitReason === 'حد ضرر' || (t.exitReason === 'استاپ تریل' && t.pnl < 0)
    );
    const totalStopLossDamage = stopLossTrades.reduce(
      (s, t) => s + (Number.isFinite(t.pnl) ? t.pnl : 0),
      0
    );

    const rows: SummaryMetricRow[] = [
      {
        id: 'netProfit',
        labelFa: 'سود خالص',
        labelEn: 'Net Profit',
        emphasize: true,
        all: {
          primary: formatUsdSigned(allStats.netProfit, true),
          secondary: formatPctSigned(allStats.netProfitPct, true),
          tone: allStats.netProfit >= 0 ? 'positive' : 'negative',
        },
        long: {
          primary: formatUsdSigned(longStats.netProfit, true),
          secondary: formatPctSigned(longStats.netProfitPct, true),
          tone: longStats.netProfit >= 0 ? 'positive' : 'negative',
        },
        short: {
          primary: formatUsdSigned(shortStats.netProfit, true),
          secondary: formatPctSigned(shortStats.netProfitPct, true),
          tone: shortStats.netProfit >= 0 ? 'positive' : 'negative',
        },
      },
      {
        id: 'grossProfit',
        labelFa: 'سود ناخالص',
        labelEn: 'Gross Profit',
        all: {
          primary: formatUsdSigned(allStats.grossProfit),
          secondary: formatPctSigned(allStats.grossProfitPct),
          tone: allStats.grossProfit > 0 ? 'positive' : 'neutral',
        },
        long: {
          primary: formatUsdSigned(longStats.grossProfit),
          secondary: formatPctSigned(longStats.grossProfitPct),
          tone: longStats.grossProfit > 0 ? 'positive' : 'neutral',
        },
        short: {
          primary: formatUsdSigned(shortStats.grossProfit),
          secondary: formatPctSigned(shortStats.grossProfitPct),
          tone: shortStats.grossProfit > 0 ? 'positive' : 'neutral',
        },
      },
      {
        id: 'grossLoss',
        labelFa: 'زیان ناخالص',
        labelEn: 'Gross Loss',
        all: {
          primary: allStats.grossLoss > 0 ? `-${formatUsdSigned(allStats.grossLoss)}` : '$0.00',
          secondary: allStats.grossLossPct > 0 ? `-${allStats.grossLossPct.toFixed(2)}%` : '0.00%',
          tone: allStats.grossLoss > 0 ? 'negative' : 'neutral',
        },
        long: {
          primary: longStats.grossLoss > 0 ? `-${formatUsdSigned(longStats.grossLoss)}` : '$0.00',
          secondary: longStats.grossLossPct > 0 ? `-${longStats.grossLossPct.toFixed(2)}%` : '0.00%',
          tone: longStats.grossLoss > 0 ? 'negative' : 'neutral',
        },
        short: {
          primary: shortStats.grossLoss > 0 ? `-${formatUsdSigned(shortStats.grossLoss)}` : '$0.00',
          secondary: shortStats.grossLossPct > 0 ? `-${shortStats.grossLossPct.toFixed(2)}%` : '0.00%',
          tone: shortStats.grossLoss > 0 ? 'negative' : 'neutral',
        },
      },
      {
        id: 'maxDrawdown',
        labelFa: 'حداکثر افت سرمایه',
        labelEn: 'Max Drawdown',
        all: {
          primary: allStats.maxDrawdownUsd > 0 ? `-${formatUsdSigned(allStats.maxDrawdownUsd)}` : '$0.00',
          secondary: `-${allStats.maxDrawdownPct.toFixed(2)}%`,
          tone: allStats.maxDrawdownUsd > 0 ? 'negative' : 'neutral',
        },
        long: {
          primary: longStats.maxDrawdownUsd > 0 ? `-${formatUsdSigned(longStats.maxDrawdownUsd)}` : '$0.00',
          secondary: `-${longStats.maxDrawdownPct.toFixed(2)}%`,
          tone: longStats.maxDrawdownUsd > 0 ? 'negative' : 'neutral',
        },
        short: {
          primary: shortStats.maxDrawdownUsd > 0 ? `-${formatUsdSigned(shortStats.maxDrawdownUsd)}` : '$0.00',
          secondary: `-${shortStats.maxDrawdownPct.toFixed(2)}%`,
          tone: shortStats.maxDrawdownUsd > 0 ? 'negative' : 'neutral',
        },
      },
      {
        id: 'buyHold',
        labelFa: `بازدهی هولد ${activePair.baseSymbol}`,
        labelEn: 'Buy & Hold Return',
        all: {
          primary: formatUsdSigned(buyAndHoldUsd, true),
          secondary: formatPctSigned(result.metrics.buyAndHoldPct, true),
          tone: result.metrics.buyAndHoldPct >= 0 ? 'positive' : 'negative',
        },
        long: { primary: '—', tone: 'neutral' },
        short: { primary: '—', tone: 'neutral' },
      },
      {
        id: 'profitFactor',
        labelFa: 'ضریب سود',
        labelEn: 'Profit Factor',
        sectionBreak: true,
        all: {
          primary: formatRatio(allStats.profitFactor),
          tone: allStats.profitFactor >= 1 ? 'positive' : 'negative',
        },
        long: {
          primary: longStats.totalTrades > 0 ? formatRatio(longStats.profitFactor) : '—',
          tone: longStats.totalTrades === 0 ? 'neutral' : longStats.profitFactor >= 1 ? 'positive' : 'negative',
        },
        short: {
          primary: shortStats.totalTrades > 0 ? formatRatio(shortStats.profitFactor) : '—',
          tone: shortStats.totalTrades === 0 ? 'neutral' : shortStats.profitFactor >= 1 ? 'positive' : 'negative',
        },
      },
      {
        id: 'sharpe',
        labelFa: 'نسبت شارپ',
        labelEn: 'Sharpe Ratio',
        all: {
          primary: sharpe !== null ? sharpe.toFixed(3) : '—',
          tone: sharpe === null ? 'neutral' : sharpe >= 1 ? 'positive' : sharpe < 0 ? 'negative' : 'neutral',
        },
        long: { primary: '—', tone: 'neutral' },
        short: { primary: '—', tone: 'neutral' },
      },
      {
        id: 'sortino',
        labelFa: 'نسبت سورتینو',
        labelEn: 'Sortino Ratio',
        all: {
          primary: sortino !== null ? sortino.toFixed(3) : '—',
          tone: sortino === null ? 'neutral' : sortino >= 1 ? 'positive' : sortino < 0 ? 'negative' : 'neutral',
        },
        long: { primary: '—', tone: 'neutral' },
        short: { primary: '—', tone: 'neutral' },
      },
      {
        id: 'recoveryFactor',
        labelFa: 'ضریب بازیابی',
        labelEn: 'Recovery Factor',
        all: {
          primary: formatRatio(allStats.recoveryFactor),
          tone: allStats.recoveryFactor >= 1 ? 'positive' : allStats.recoveryFactor < 0 ? 'negative' : 'neutral',
        },
        long: {
          primary: longStats.totalTrades > 0 ? formatRatio(longStats.recoveryFactor) : '—',
          tone: 'neutral',
        },
        short: {
          primary: shortStats.totalTrades > 0 ? formatRatio(shortStats.recoveryFactor) : '—',
          tone: 'neutral',
        },
      },
      {
        id: 'commission',
        labelFa: 'مجموع کارمزد پرداختی',
        labelEn: 'Commission Paid',
        all: { primary: formatUsdSigned(allStats.commissionPaid), tone: 'neutral' },
        long: { primary: formatUsdSigned(longStats.commissionPaid), tone: 'neutral' },
        short: { primary: formatUsdSigned(shortStats.commissionPaid), tone: 'neutral' },
      },
      {
        id: 'totalTrades',
        labelFa: 'کل معاملات بسته‌شده',
        labelEn: 'Total Closed Trades',
        sectionBreak: true,
        all: { primary: allStats.totalTrades.toLocaleString('en-US'), tone: 'neutral' },
        long: { primary: longStats.totalTrades.toLocaleString('en-US'), tone: 'neutral' },
        short: { primary: shortStats.totalTrades.toLocaleString('en-US'), tone: 'neutral' },
      },
      {
        id: 'winningTrades',
        labelFa: 'معاملات سودده',
        labelEn: 'Number Winning Trades',
        all: { primary: allStats.winningTrades.toLocaleString('en-US'), tone: 'positive' },
        long: { primary: longStats.winningTrades.toLocaleString('en-US'), tone: 'positive' },
        short: { primary: shortStats.winningTrades.toLocaleString('en-US'), tone: 'positive' },
      },
      {
        id: 'losingTrades',
        labelFa: 'معاملات زیان‌ده',
        labelEn: 'Number Losing Trades',
        all: { primary: allStats.losingTrades.toLocaleString('en-US'), tone: 'negative' },
        long: { primary: longStats.losingTrades.toLocaleString('en-US'), tone: 'negative' },
        short: { primary: shortStats.losingTrades.toLocaleString('en-US'), tone: 'negative' },
      },
      {
        id: 'winRate',
        labelFa: 'درصد برد (سوددهی)',
        labelEn: 'Percent Profitable',
        all: { primary: `${allStats.winRate.toFixed(2)}%`, tone: allStats.winRate >= 50 ? 'positive' : 'neutral' },
        long: {
          primary: longStats.totalTrades > 0 ? `${longStats.winRate.toFixed(2)}%` : '—',
          tone: longStats.totalTrades > 0 && longStats.winRate >= 50 ? 'positive' : 'neutral',
        },
        short: {
          primary: shortStats.totalTrades > 0 ? `${shortStats.winRate.toFixed(2)}%` : '—',
          tone: shortStats.totalTrades > 0 && shortStats.winRate >= 50 ? 'positive' : 'neutral',
        },
      },
      {
        id: 'avgTrade',
        labelFa: 'میانگین هر معامله',
        labelEn: 'Avg Trade',
        sectionBreak: true,
        all: {
          primary: formatUsdSigned(allStats.avgTrade, true),
          secondary: formatPctSigned(allStats.avgTradePct, true),
          tone: allStats.avgTrade >= 0 ? 'positive' : 'negative',
        },
        long: {
          primary: longStats.totalTrades > 0 ? formatUsdSigned(longStats.avgTrade, true) : '—',
          secondary: longStats.totalTrades > 0 ? formatPctSigned(longStats.avgTradePct, true) : undefined,
          tone: longStats.totalTrades === 0 ? 'neutral' : longStats.avgTrade >= 0 ? 'positive' : 'negative',
        },
        short: {
          primary: shortStats.totalTrades > 0 ? formatUsdSigned(shortStats.avgTrade, true) : '—',
          secondary: shortStats.totalTrades > 0 ? formatPctSigned(shortStats.avgTradePct, true) : undefined,
          tone: shortStats.totalTrades === 0 ? 'neutral' : shortStats.avgTrade >= 0 ? 'positive' : 'negative',
        },
      },
      {
        id: 'avgWin',
        labelFa: 'میانگین معامله سودده',
        labelEn: 'Avg Winning Trade',
        all: {
          primary: formatUsdSigned(allStats.avgWin, true),
          secondary: allStats.winningTrades > 0 ? formatPctSigned(allStats.avgWinPct, true) : undefined,
          tone: allStats.avgWin > 0 ? 'positive' : 'neutral',
        },
        long: {
          primary: longStats.winningTrades > 0 ? formatUsdSigned(longStats.avgWin, true) : '—',
          secondary: longStats.winningTrades > 0 ? formatPctSigned(longStats.avgWinPct, true) : undefined,
          tone: longStats.winningTrades > 0 ? 'positive' : 'neutral',
        },
        short: {
          primary: shortStats.winningTrades > 0 ? formatUsdSigned(shortStats.avgWin, true) : '—',
          secondary: shortStats.winningTrades > 0 ? formatPctSigned(shortStats.avgWinPct, true) : undefined,
          tone: shortStats.winningTrades > 0 ? 'positive' : 'neutral',
        },
      },
      {
        id: 'avgLoss',
        labelFa: 'میانگین معامله زیان‌ده',
        labelEn: 'Avg Losing Trade',
        all: {
          primary: allStats.avgLoss > 0 ? `-${formatUsdSigned(allStats.avgLoss)}` : '$0.00',
          secondary: allStats.losingTrades > 0 ? `-${allStats.avgLossPct.toFixed(2)}%` : undefined,
          tone: allStats.avgLoss > 0 ? 'negative' : 'neutral',
        },
        long: {
          primary: longStats.losingTrades > 0 ? `-${formatUsdSigned(longStats.avgLoss)}` : '—',
          secondary: longStats.losingTrades > 0 ? `-${longStats.avgLossPct.toFixed(2)}%` : undefined,
          tone: longStats.losingTrades > 0 ? 'negative' : 'neutral',
        },
        short: {
          primary: shortStats.losingTrades > 0 ? `-${formatUsdSigned(shortStats.avgLoss)}` : '—',
          secondary: shortStats.losingTrades > 0 ? `-${shortStats.avgLossPct.toFixed(2)}%` : undefined,
          tone: shortStats.losingTrades > 0 ? 'negative' : 'neutral',
        },
      },
      {
        id: 'payoffRatio',
        labelFa: 'نسبت میانگین سود به زیان',
        labelEn: 'Ratio Avg Win / Avg Loss',
        all: {
          primary: formatRatio(allStats.payoffRatio),
          tone: allStats.payoffRatio >= 1 ? 'positive' : 'neutral',
        },
        long: {
          primary: longStats.totalTrades > 0 ? formatRatio(longStats.payoffRatio) : '—',
          tone: 'neutral',
        },
        short: {
          primary: shortStats.totalTrades > 0 ? formatRatio(shortStats.payoffRatio) : '—',
          tone: 'neutral',
        },
      },
      {
        id: 'largestWin',
        labelFa: 'بزرگ‌ترین معامله سودده',
        labelEn: 'Largest Winning Trade',
        all: {
          primary: allStats.largestWin > 0 ? formatUsdSigned(allStats.largestWin, true) : '—',
          secondary: allStats.largestWin > 0 ? formatPctSigned(allStats.largestWinPct, true) : undefined,
          tone: allStats.largestWin > 0 ? 'positive' : 'neutral',
        },
        long: {
          primary: longStats.largestWin > 0 ? formatUsdSigned(longStats.largestWin, true) : '—',
          secondary: longStats.largestWin > 0 ? formatPctSigned(longStats.largestWinPct, true) : undefined,
          tone: longStats.largestWin > 0 ? 'positive' : 'neutral',
        },
        short: {
          primary: shortStats.largestWin > 0 ? formatUsdSigned(shortStats.largestWin, true) : '—',
          secondary: shortStats.largestWin > 0 ? formatPctSigned(shortStats.largestWinPct, true) : undefined,
          tone: shortStats.largestWin > 0 ? 'positive' : 'neutral',
        },
      },
      {
        id: 'largestLoss',
        labelFa: 'بزرگ‌ترین معامله زیان‌ده',
        labelEn: 'Largest Losing Trade',
        all: {
          primary: allStats.largestLoss < 0 ? formatUsdSigned(allStats.largestLoss) : '—',
          secondary: allStats.largestLoss < 0 ? formatPctSigned(allStats.largestLossPct) : undefined,
          tone: allStats.largestLoss < 0 ? 'negative' : 'neutral',
        },
        long: {
          primary: longStats.largestLoss < 0 ? formatUsdSigned(longStats.largestLoss) : '—',
          secondary: longStats.largestLoss < 0 ? formatPctSigned(longStats.largestLossPct) : undefined,
          tone: longStats.largestLoss < 0 ? 'negative' : 'neutral',
        },
        short: {
          primary: shortStats.largestLoss < 0 ? formatUsdSigned(shortStats.largestLoss) : '—',
          secondary: shortStats.largestLoss < 0 ? formatPctSigned(shortStats.largestLossPct) : undefined,
          tone: shortStats.largestLoss < 0 ? 'negative' : 'neutral',
        },
      },
      {
        id: 'avgBarsAll',
        labelFa: 'میانگین کندل در معاملات',
        labelEn: 'Avg # Bars in Trades',
        sectionBreak: true,
        all: { primary: allStats.avgBarsAll.toFixed(1), tone: 'neutral' },
        long: { primary: longStats.totalTrades > 0 ? longStats.avgBarsAll.toFixed(1) : '—', tone: 'neutral' },
        short: { primary: shortStats.totalTrades > 0 ? shortStats.avgBarsAll.toFixed(1) : '—', tone: 'neutral' },
      },
      {
        id: 'avgBarsWin',
        labelFa: 'میانگین کندل معاملات سودده',
        labelEn: 'Avg # Bars in Winning Trades',
        all: { primary: allStats.winningTrades > 0 ? allStats.avgBarsWin.toFixed(1) : '—', tone: 'neutral' },
        long: { primary: longStats.winningTrades > 0 ? longStats.avgBarsWin.toFixed(1) : '—', tone: 'neutral' },
        short: { primary: shortStats.winningTrades > 0 ? shortStats.avgBarsWin.toFixed(1) : '—', tone: 'neutral' },
      },
      {
        id: 'avgBarsLoss',
        labelFa: 'میانگین کندل معاملات زیان‌ده',
        labelEn: 'Avg # Bars in Losing Trades',
        all: { primary: allStats.losingTrades > 0 ? allStats.avgBarsLoss.toFixed(1) : '—', tone: 'neutral' },
        long: { primary: longStats.losingTrades > 0 ? longStats.avgBarsLoss.toFixed(1) : '—', tone: 'neutral' },
        short: { primary: shortStats.losingTrades > 0 ? shortStats.avgBarsLoss.toFixed(1) : '—', tone: 'neutral' },
      },
      {
        id: 'maxConsecWins',
        labelFa: 'بیشترین برد پیاپی',
        labelEn: 'Max Consecutive Wins',
        all: { primary: allStats.maxConsecWins.toLocaleString('en-US'), tone: 'positive' },
        long: { primary: longStats.totalTrades > 0 ? longStats.maxConsecWins.toLocaleString('en-US') : '—', tone: 'positive' },
        short: { primary: shortStats.totalTrades > 0 ? shortStats.maxConsecWins.toLocaleString('en-US') : '—', tone: 'positive' },
      },
      {
        id: 'maxConsecLosses',
        labelFa: 'بیشترین باخت پیاپی',
        labelEn: 'Max Consecutive Losses',
        all: { primary: allStats.maxConsecLosses.toLocaleString('en-US'), tone: 'negative' },
        long: { primary: longStats.totalTrades > 0 ? longStats.maxConsecLosses.toLocaleString('en-US') : '—', tone: 'negative' },
        short: { primary: shortStats.totalTrades > 0 ? shortStats.maxConsecLosses.toLocaleString('en-US') : '—', tone: 'negative' },
      },
    ];

    return {
      isTruncated,
      storedCount: result.trades.length,
      allStats,
      longStats,
      shortStats,
      rows,
      exitBreakdown,
      stopLossCount: stopLossTrades.length,
      totalStopLossDamage,
    };
  }, [result, settings.initialCapital, activePair.baseSymbol]);

  const handleCopySummary = () => {
    if (!result || !computed) return;
    const lines = [
      `Backtest Performance Summary — ${result.strategyName}`,
      `Symbol: ${activePair.displayPair} (${testedTimeframe}) · ${testedCandleCount.toLocaleString('en-US')} candles${dateSpanLabel ? ` · ${dateSpanLabel}` : ''}`,
      `Initial Capital: ${formatUsdSigned(settings.initialCapital)} | Final Equity: ${formatUsdSigned(result.metrics.finalEquity)}`,
      '',
      ...computed.rows.map((r) => {
        const allStr = r.all.secondary ? `${r.all.primary} (${r.all.secondary})` : r.all.primary;
        const longStr = r.long.secondary ? `${r.long.primary} (${r.long.secondary})` : r.long.primary;
        const shortStr = r.short.secondary ? `${r.short.primary} (${r.short.secondary})` : r.short.primary;
        return `${r.labelEn}: All=${allStr} | Long=${longStr} | Short=${shortStr}`;
      }),
    ];
    void navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  if (!result || result.error || !computed) {
    return (
      <div className="p-5">
        <div className="py-12 text-center rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-sm text-slate-500 dark:text-slate-400">
          {backtestMode === 'range'
            ? 'روی «دانلود دیتا و اجرای بکتست» کلیک کنید تا خلاصه عملکرد بکتست محاسبه شود.'
            : 'ابتدا استراتژی را بدون خطا اجرا کنید تا خلاصه عملکرد بکتست نمایش داده شود.'}
        </div>
      </div>
    );
  }

  const toneClass = (tone?: 'positive' | 'negative' | 'neutral') => {
    if (tone === 'positive') return 'text-emerald-600 dark:text-emerald-400';
    if (tone === 'negative') return 'text-rose-600 dark:text-rose-400';
    return 'text-slate-900 dark:text-slate-100';
  };

  return (
    <div className="p-5 space-y-5">
      {/* Top Bar Metadata + Copy Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            خلاصه عملکرد استراتژی (Performance Summary)
          </h4>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num">
            سرمایه اولیه {formatUsdSigned(settings.initialCapital)} → نهایی{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {formatUsdSigned(result.metrics.finalEquity)}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num">
            {testedCandleCount.toLocaleString('en-US')} کندل ({testedTimeframe})
          </span>
          {dateSpanLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono-num">
                {dateSpanLabel}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleCopySummary}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] hover:bg-slate-50 dark:hover:bg-[#1A2233] text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-500" />
              <span>کپی شد</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>کپی خلاصه</span>
            </>
          )}
        </button>
      </div>

      {computed.isTruncated && (
        <div className="px-3.5 py-2 rounded-lg border border-amber-500/35 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
          ستون «همه (All)» بر اساس کل {result.metrics.totalTrades.toLocaleString('en-US')} معامله بکتست است؛ تفکیک ستون‌های Long/Short و جزئیات استریک‌ها روی{' '}
          {computed.storedCount.toLocaleString('en-US')} معامله آخر محاسبه شده‌اند.
        </div>
      )}

      {/* Classic TradingView 3-Column Performance Summary Table (All / Long / Short) */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#0D121D] text-slate-500 dark:text-slate-400">
              <th className="py-2.5 px-4 text-right font-semibold w-[40%]">معیار عملکرد</th>
              <th className="py-2.5 px-4 text-left font-semibold w-[20%]" dir="ltr">
                همه (All)
              </th>
              <th className="py-2.5 px-4 text-left font-semibold w-[20%] text-emerald-600 dark:text-emerald-400" dir="ltr">
                خرید (Long)
              </th>
              <th className="py-2.5 px-4 text-left font-semibold w-[20%] text-rose-600 dark:text-rose-400" dir="ltr">
                فروش (Short)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]/90">
            {computed.rows.map((row) => (
              <tr
                key={row.id}
                className={`hover:bg-slate-50/80 dark:hover:bg-[#161D2C] transition-colors ${
                  row.sectionBreak ? 'border-t-2 border-slate-200 dark:border-[#243045]' : ''
                } ${row.emphasize ? 'bg-slate-50/50 dark:bg-[#131A29]' : ''}`}
              >
                <td className="py-2.5 px-4 text-right">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span
                      className={
                        row.emphasize
                          ? 'font-semibold text-slate-900 dark:text-slate-100'
                          : 'font-medium text-slate-700 dark:text-slate-200'
                      }
                    >
                      {row.labelFa}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-num">
                      {row.labelEn}
                    </span>
                  </div>
                </td>

                {(['all', 'long', 'short'] as const).map((col) => {
                  const cell = row[col];
                  return (
                    <td key={col} className="py-2.5 px-4 text-left align-middle" dir="ltr">
                      <div className="inline-flex flex-col items-start">
                        <span
                          className={`font-mono-num tabular-nums ${
                            row.emphasize ? 'text-[13px] font-bold' : 'font-semibold'
                          } ${toneClass(cell.tone)}`}
                        >
                          {cell.primary}
                        </span>
                        {cell.secondary && (
                          <span className="font-mono-num tabular-nums text-[10.5px] text-slate-500 dark:text-slate-400">
                            {cell.secondary}
                          </span>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Exit Reason Breakdown Table (Stop Loss, Trailing Stop, Take Profit, Signal, Liquidation) */}
      {computed.exitBreakdown.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <h5 className="font-semibold text-slate-800 dark:text-slate-200">
              تفکیک معاملات بر اساس دلیل خروج (Exit Breakdown)
            </h5>
            {computed.stopLossCount > 0 && (
              <span className="text-slate-500 dark:text-slate-400 font-mono-num">
                کل استاپ‌لاس‌های ضررده: {computed.stopLossCount.toLocaleString('en-US')} بار · مجموع ضرر{' '}
                <strong dir="ltr" className="text-rose-600 dark:text-rose-400">
                  {formatUsdSigned(computed.totalStopLossDamage)}
                </strong>
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#0D121D] text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 text-right font-medium">دلیل خروج</th>
                  <th className="py-2 px-4 text-left font-medium" dir="ltr">
                    تعداد
                  </th>
                  <th className="py-2 px-4 text-left font-medium" dir="ltr">
                    سهم
                  </th>
                  <th className="py-2 px-4 text-left font-medium" dir="ltr">
                    مجموع سود / زیان
                  </th>
                  <th className="py-2 px-4 text-left font-medium" dir="ltr">
                    میانگین هر معامله
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                {computed.exitBreakdown.map((item) => (
                  <tr
                    key={item.reason}
                    className="hover:bg-slate-50/80 dark:hover:bg-[#161D2C] transition-colors"
                  >
                    <td className="py-2 px-4 text-right font-medium text-slate-800 dark:text-slate-200">
                      {item.label}
                    </td>
                    <td className="py-2 px-4 text-left font-mono-num tabular-nums text-slate-700 dark:text-slate-300" dir="ltr">
                      {item.count.toLocaleString('en-US')}
                    </td>
                    <td className="py-2 px-4 text-left font-mono-num tabular-nums text-slate-500 dark:text-slate-400" dir="ltr">
                      {item.sharePct.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2 px-4 text-left font-mono-num tabular-nums font-semibold ${
                        item.totalPnl >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                      dir="ltr"
                    >
                      {formatUsdSigned(item.totalPnl, true)}
                    </td>
                    <td
                      className={`py-2 px-4 text-left font-mono-num tabular-nums ${
                        item.avgPnl >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                      dir="ltr"
                    >
                      {formatUsdSigned(item.avgPnl, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
