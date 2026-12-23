import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AreaData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ArrowLeftRight, ChevronDown, ChevronUp, Crosshair, Flame, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';
import type { LiquidationEvent, MarginMode, PositionSizeMode, TradeRecord } from '../types/market';
import { formatAssetPrice } from '../lib/format';
import {
  simulateProfitVaultTheory,
  type ProfitVaultCurvePoint,
  type ProfitVaultReinjectMode,
  type ProfitVaultThresholdMode,
} from '../lib/profitVaultTheory';

// lightweight-charts enforces |value| <= 90071992547409.91 (MAX_SAFE_INTEGER / 100)
const LW_MAX_SAFE_VALUE = 9e13;

function formatCompactUsd(v: number): string {
  if (!Number.isFinite(v)) return '$∞';
  const sign = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  if (abs >= 1e18) return `${sign}$${abs.toExponential(2)}`;
  if (abs >= 1e15) return `${sign}$${(abs / 1e15).toFixed(2)}Q`;
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatUsd(v: number): string {
  if (!Number.isFinite(v)) return '$∞';
  if (Math.abs(v) >= 1e12) return formatCompactUsd(v);
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatExactLossUsd(v: number): string {
  if (!Number.isFinite(v)) return '$0.00';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  if (abs >= 1e12) return formatCompactUsd(v);
  const decimals = abs > 0 && abs < 0.01 ? 4 : 2;
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function clampLwValue(v: number): number {
  if (!Number.isFinite(v)) return v > 0 ? LW_MAX_SAFE_VALUE : -LW_MAX_SAFE_VALUE;
  if (v > LW_MAX_SAFE_VALUE) return LW_MAX_SAFE_VALUE;
  if (v < -LW_MAX_SAFE_VALUE) return -LW_MAX_SAFE_VALUE;
  return v;
}

function formatDateTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

interface EquityChartProps {
  data: { time: number; value: number }[];
  initialCapital: number;
  isDark: boolean;
  onSelectTime?: (time: number) => void;
  // Compact Leverage & Liquidation Simulator controls (inline next to Drawdown)
  liquidationEnabled?: boolean;
  leverage?: number;
  marginMode?: MarginMode;
  liquidations?: LiquidationEvent[];
  onLiquidationChange?: (patch: {
    liquidationEnabled?: boolean;
    leverage?: number;
    marginMode?: MarginMode;
  }) => void;
  // Optional trade/sizing props for the non-destructive 2x Profit-Vault Theory tester
  trades?: TradeRecord[];
  totalTradesCount?: number;
  positionSizePct?: number;
  positionSizeMode?: PositionSizeMode;
  positionSizeUsd?: number;
  compoundProfit?: boolean;
  commissionPct?: number;
}

interface EquityDrawdownPoint {
  time: number;
  equity: number;
  drawdownPct: number; // <= 0 (e.g. -12.45)
  drawdownUsd: number; // <= 0
}

type LossMarkerKind = 'stop_loss' | 'signal_loss';

interface LossPointGroup {
  kind: LossMarkerKind;
  snappedTime: number;
  equity: number;
  trades: TradeRecord[];
  totalPnl: number;
  totalCommission: number;
  avgPnlPct: number;
}

interface HoveredLossPointState {
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  group: LossPointGroup;
}

export function EquityChart({
  data,
  initialCapital,
  isDark,
  onSelectTime,
  liquidationEnabled = false,
  leverage = 10,
  marginMode = 'isolated',
  liquidations = [],
  onLiquidationChange,
  trades,
  totalTradesCount,
  positionSizePct = 100,
  positionSizeMode = 'percent',
  positionSizeUsd,
  compoundProfit = false,
  commissionPct = 0.05,
}: EquityChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const equitySeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const equityMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const initPriceLineRef = useRef<IPriceLine | null>(null);
  const drawdownSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const drawdownZeroLineRef = useRef<IPriceLine | null>(null);
  const baselineSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const theorySeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const theoryMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lastFitSignatureRef = useRef<string>('');
  const interactiveRef = useRef<{
    seriesPoints: EquityDrawdownPoint[];
    resolveNearestPoint: (targetTime: number) => EquityDrawdownPoint | null;
    scaleDivisor: number;
    showStopLosses: boolean;
    stopLossGroups: LossPointGroup[];
    showSignalLosses: boolean;
    signalLossGroups: LossPointGroup[];
  }>({
    seriesPoints: [],
    resolveNearestPoint: () => null,
    scaleDivisor: 1,
    showStopLosses: false,
    stopLossGroups: [],
    showSignalLosses: false,
    signalLossGroups: [],
  });
  const onSelectTimeRef = useRef<((time: number) => void) | undefined>(onSelectTime);
  onSelectTimeRef.current = onSelectTime;

  const [showDrawdown, setShowDrawdown] = useState(false);
  const [showLiqLocations, setShowLiqLocations] = useState(true);
  const [showStopLosses, setShowStopLosses] = useState(false);
  const [showStopLossList, setShowStopLossList] = useState(false);
  const [showSignalLosses, setShowSignalLosses] = useState(false);
  const [showSignalLossList, setShowSignalLossList] = useState(false);
  const [hoveredLossPoint, setHoveredLossPoint] = useState<HoveredLossPointState | null>(null);
  const [lossTooltipVisible, setLossTooltipVisible] = useState(false);
  const hoveredLossPointRef = useRef<HoveredLossPointState | null>(null);
  const lastHoveredLossKeyRef = useRef<string>('');
  const [leverageDraft, setLeverageDraft] = useState<string>(String(leverage));
  const [hoverPoint, setHoverPoint] = useState<EquityDrawdownPoint | null>(null);

  // Opt-in Profit-Vault Theory state (strictly OFF by default)
  const [theoryEnabled, setTheoryEnabled] = useState(false);
  const [theoryThresholdMode, setTheoryThresholdMode] =
    useState<ProfitVaultThresholdMode>('2x_equity');
  const [theoryReinjectMode, setTheoryReinjectMode] =
    useState<ProfitVaultReinjectMode>('any_loss');
  const [showTheoryEvents, setShowTheoryEvents] = useState(false);

  useEffect(() => {
    setLeverageDraft(String(leverage));
  }, [leverage]);

  const seriesPoints = useMemo<EquityDrawdownPoint[]>(() => {
    if (data.length === 0) return [];
    const safeInit = Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 0;
    const firstVal = Number.isFinite(data[0].value) ? data[0].value : safeInit;
    let peak = Math.max(safeInit, firstVal, 1e-9);
    const out: EquityDrawdownPoint[] = new Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const pt = data[i];
      const eq = Number.isFinite(pt.value) ? pt.value : peak;
      if (eq > peak) peak = eq;
      const ddUsd = eq - peak; // <= 0
      const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
      out[i] = {
        time: pt.time,
        equity: eq,
        drawdownPct: Math.max(-100, Math.min(0, Math.round(ddPct * 100) / 100)),
        drawdownUsd: Number.isFinite(ddUsd) ? Math.min(0, Math.round(ddUsd * 100) / 100) : 0,
      };
    }
    return out;
  }, [data, initialCapital]);

  const summary = useMemo(() => {
    if (seriesPoints.length === 0) {
      return {
        finalEquity: initialCapital,
        maxDrawdownPct: 0,
        maxDrawdownUsd: 0,
        isPositive: true,
      };
    }
    let minDdPct = 0;
    let minDdUsd = 0;
    for (let i = 0; i < seriesPoints.length; i++) {
      if (seriesPoints[i].drawdownPct < minDdPct) {
        minDdPct = seriesPoints[i].drawdownPct;
      }
      if (seriesPoints[i].drawdownUsd < minDdUsd) {
        minDdUsd = seriesPoints[i].drawdownUsd;
      }
    }
    const finalEquity = seriesPoints[seriesPoints.length - 1].equity;
    return {
      finalEquity,
      maxDrawdownPct: minDdPct,
      maxDrawdownUsd: minDdUsd,
      isPositive: finalEquity >= initialCapital,
    };
  }, [seriesPoints, initialCapital]);

  const totalLiqLossUsd = useMemo(
    () => liquidations.reduce((sum, item) => sum + (Number.isFinite(item.lossUsd) ? item.lossUsd : 0), 0),
    [liquidations]
  );

  // Stop-Loss triggered trades (fixed SL + losing trailing SL), sorted chronologically
  const stopLossTrades = useMemo<TradeRecord[]>(() => {
    if (!Array.isArray(trades) || trades.length === 0) return [];
    const matched = trades.filter(
      (t) => !t.alertSkipped && (t.exitReason === 'حد ضرر' || (t.exitReason === 'استاپ تریل' && t.pnl < 0))
    );
    return matched.sort((a, b) => a.exitTime - b.exitTime || a.id - b.id);
  }, [trades]);

  // Opposite-signal closed trades that ended in a loss (exitReason === 'سیگنال' && pnl < 0)
  const signalLossTrades = useMemo<TradeRecord[]>(() => {
    if (!Array.isArray(trades) || trades.length === 0) return [];
    const matched = trades.filter((t) => !t.alertSkipped && t.exitReason === 'سیگنال' && t.pnl < 0);
    return matched.sort((a, b) => a.exitTime - b.exitTime || a.id - b.id);
  }, [trades]);

  const buildLossPointGroups = (
    list: TradeRecord[],
    kind: LossMarkerKind
  ): LossPointGroup[] => {
    if (list.length === 0 || seriesPoints.length === 0) return [];
    const byTime = new Map<number, EquityDrawdownPoint>();
    for (let i = 0; i < seriesPoints.length; i++) {
      byTime.set(seriesPoints[i].time, seriesPoints[i]);
    }
    const snap = (targetTime: number): EquityDrawdownPoint => {
      const exact = byTime.get(targetTime);
      if (exact) return exact;
      let lo = 0;
      let hi = seriesPoints.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (seriesPoints[mid].time < targetTime) lo = mid + 1;
        else hi = mid;
      }
      if (
        lo > 0 &&
        Math.abs(seriesPoints[lo - 1].time - targetTime) <
          Math.abs(seriesPoints[lo].time - targetTime)
      ) {
        return seriesPoints[lo - 1];
      }
      return seriesPoints[lo];
    };

    const grouped = new Map<number, LossPointGroup>();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const pt = snap(t.exitTime);
      const existing = grouped.get(pt.time);
      const pnl = Number.isFinite(t.pnl) ? t.pnl : 0;
      const comm = Number.isFinite(t.commission) ? Math.abs(t.commission) : 0;
      if (!existing) {
        grouped.set(pt.time, {
          kind,
          snappedTime: pt.time,
          equity: pt.equity,
          trades: [t],
          totalPnl: pnl,
          totalCommission: comm,
          avgPnlPct: Number.isFinite(t.pnlPct) ? t.pnlPct : 0,
        });
      } else {
        existing.trades.push(t);
        existing.totalPnl += pnl;
        existing.totalCommission += comm;
        existing.avgPnlPct =
          existing.trades.reduce((s, item) => s + (Number.isFinite(item.pnlPct) ? item.pnlPct : 0), 0) /
          existing.trades.length;
      }
    }
    return Array.from(grouped.values()).sort((a, b) => a.snappedTime - b.snappedTime);
  };

  const stopLossGroups = useMemo<LossPointGroup[]>(
    () => buildLossPointGroups(stopLossTrades, 'stop_loss'),
    [stopLossTrades, seriesPoints]
  );

  const signalLossGroups = useMemo<LossPointGroup[]>(
    () => buildLossPointGroups(signalLossTrades, 'signal_loss'),
    [signalLossTrades, seriesPoints]
  );

  const totalStopLossPnlUsd = useMemo(
    () => stopLossTrades.reduce((sum, t) => sum + (Number.isFinite(t.pnl) ? t.pnl : 0), 0),
    [stopLossTrades]
  );

  const totalSignalLossPnlUsd = useMemo(
    () => signalLossTrades.reduce((sum, t) => sum + (Number.isFinite(t.pnl) ? t.pnl : 0), 0),
    [signalLossTrades]
  );

  const canSimulateTheory = Array.isArray(trades);

  const theoryResult = useMemo(() => {
    if (!theoryEnabled || !trades || data.length === 0) return null;
    return simulateProfitVaultTheory({
      trades,
      originalEquityCurve: data,
      initialCapital,
      positionSizePct,
      positionSizeMode,
      positionSizeUsd,
      compoundProfit,
      commissionPct,
      liquidationEnabled,
      leverage,
      marginMode,
      totalTradesCount,
      thresholdMode: theoryThresholdMode,
      reinjectMode: theoryReinjectMode,
    });
  }, [
    theoryEnabled,
    trades,
    data,
    initialCapital,
    positionSizePct,
    positionSizeMode,
    positionSizeUsd,
    compoundProfit,
    commissionPct,
    liquidationEnabled,
    leverage,
    marginMode,
    totalTradesCount,
    theoryThresholdMode,
    theoryReinjectMode,
  ]);

  const theoryPointByTime = useMemo(() => {
    if (!theoryResult) return null;
    const map = new Map<number, ProfitVaultCurvePoint>();
    for (let i = 0; i < theoryResult.curve.length; i++) {
      map.set(theoryResult.curve[i].time, theoryResult.curve[i]);
    }
    return map;
  }, [theoryResult]);

  const hasChartData = seriesPoints.length > 0;

  // Effect 1: Create chart, primary Equity series, markers plugin, crosshair/click handlers & ResizeObserver ONCE
  useEffect(() => {
    const el = containerRef.current;
    if (!hasChartData || !el) return;

    const chart = createChart(el, {
      width: el.clientWidth || 320,
      height: el.clientHeight || 265,
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#111622' : '#F8FAFC' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(15, 23, 42, 0.05)' },
        horzLines: { color: isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(15, 23, 42, 0.05)' },
      },
      rightPriceScale: {
        visible: true,
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: showDrawdown
          ? { top: 0.07, bottom: 0.34 }
          : { top: 0.08, bottom: 0.08 },
      },
      leftPriceScale: {
        visible: showDrawdown,
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.68, bottom: 0.04 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.4)',
          style: LineStyle.Dashed,
          width: 1,
        },
        horzLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(71, 85, 105, 0.3)',
          style: LineStyle.Dashed,
          width: 1,
        },
      },
    });

    const equitySeries = chart.addSeries(AreaSeries, {
      priceScaleId: 'right',
      lineColor: '#10B981',
      topColor: 'rgba(16, 185, 129, 0.24)',
      bottomColor: 'rgba(16, 185, 129, 0.01)',
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    });
    const equityMarkers = createSeriesMarkers(equitySeries, []);

    chartRef.current = chart;
    equitySeriesRef.current = equitySeries;
    equityMarkersRef.current = equityMarkers;
    lastFitSignatureRef.current = '';

    // Live hover readout + smooth magnetic Stop-Loss / Signal-Loss point tooltip (reads latest data via interactiveRef)
    chart.subscribeCrosshairMove((param) => {
      const state = interactiveRef.current;
      const pts = state.seriesPoints;
      if (!param.point || param.point.x < 0 || param.point.y < 0 || pts.length === 0) {
        setHoverPoint(null);
        if (lastHoveredLossKeyRef.current !== '') {
          lastHoveredLossKeyRef.current = '';
          hoveredLossPointRef.current = null;
          setLossTooltipVisible(false);
        }
        return;
      }

      if (typeof param.time === 'number') {
        setHoverPoint(state.resolveNearestPoint(param.time));
      } else {
        const logical = chart.timeScale().coordinateToLogical(param.point.x);
        if (logical !== null && Number.isFinite(logical)) {
          const idx = Math.max(0, Math.min(pts.length - 1, Math.round(logical)));
          setHoverPoint(pts[idx]);
        } else {
          setHoverPoint(null);
        }
      }

      const activeGroupLists: LossPointGroup[][] = [];
      if (state.showStopLosses && state.stopLossGroups.length > 0) {
        activeGroupLists.push(state.stopLossGroups);
      }
      if (state.showSignalLosses && state.signalLossGroups.length > 0) {
        activeGroupLists.push(state.signalLossGroups);
      }

      if (activeGroupLists.length > 0) {
        const width = el.clientWidth;
        const height = el.clientHeight || 265;
        let bestGroup: LossPointGroup | null = null;
        let bestX = 0;
        let bestY = 0;
        let bestScore = Infinity;

        for (let l = 0; l < activeGroupLists.length; l++) {
          const list = activeGroupLists[l];
          for (let i = 0; i < list.length; i++) {
            const grp = list[i];
            const px = chart.timeScale().timeToCoordinate(grp.snappedTime as UTCTimestamp);
            if (px === null || px < -12 || px > width + 12) continue;
            const dx = Math.abs(px - param.point.x);
            if (dx > 28) continue;
            const py = equitySeries.priceToCoordinate(clampLwValue(grp.equity / state.scaleDivisor));
            if (py === null) continue;
            const dy = Math.abs(py - param.point.y);
            const score = dx * 2.2 + dy * 0.35;
            if (score < bestScore) {
              bestScore = score;
              bestGroup = grp;
              bestX = px;
              bestY = py;
            }
          }
        }

        if (bestGroup) {
          const nextKey = `${bestGroup.kind}:${bestGroup.snappedTime}:${Math.round(bestX)}:${Math.round(bestY)}`;
          if (lastHoveredLossKeyRef.current !== nextKey) {
            lastHoveredLossKeyRef.current = nextKey;
            const nextState: HoveredLossPointState = {
              x: bestX,
              y: bestY,
              containerWidth: width,
              containerHeight: height,
              group: bestGroup,
            };
            hoveredLossPointRef.current = nextState;
            setHoveredLossPoint(nextState);
          }
          setLossTooltipVisible(true);
        } else if (lastHoveredLossKeyRef.current !== '') {
          lastHoveredLossKeyRef.current = '';
          hoveredLossPointRef.current = null;
          setLossTooltipVisible(false);
        }
      } else if (lastHoveredLossKeyRef.current !== '') {
        lastHoveredLossKeyRef.current = '';
        hoveredLossPointRef.current = null;
        setLossTooltipVisible(false);
      }
    });

    // Click anywhere on Equity/Drawdown chart to jump main chart to that exact timestamp
    chart.subscribeClick((param) => {
      const cb = onSelectTimeRef.current;
      const state = interactiveRef.current;
      if (!cb || state.seriesPoints.length === 0) return;

      if (
        (state.showStopLosses || state.showSignalLosses) &&
        hoveredLossPointRef.current?.group.trades[0]
      ) {
        cb(hoveredLossPointRef.current.group.trades[0].exitTime);
        return;
      }

      if (typeof param.time === 'number' && Number.isFinite(param.time)) {
        cb(param.time);
        return;
      }

      if (param.point) {
        const coordTime = chart.timeScale().coordinateToTime(param.point.x);
        if (typeof coordTime === 'number' && Number.isFinite(coordTime)) {
          cb(coordTime);
          return;
        }
        const logical = chart.timeScale().coordinateToLogical(param.point.x);
        if (logical !== null && Number.isFinite(logical)) {
          const idx = Math.max(0, Math.min(state.seriesPoints.length - 1, Math.round(logical)));
          cb(state.seriesPoints[idx].time);
        }
      }
    });

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({
            width: entry.contentRect.width,
            height: entry.contentRect.height || 265,
          });
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      equitySeriesRef.current = null;
      equityMarkersRef.current = null;
      initPriceLineRef.current = null;
      drawdownSeriesRef.current = null;
      drawdownZeroLineRef.current = null;
      baselineSeriesRef.current = null;
      theorySeriesRef.current = null;
      theoryMarkersRef.current = null;
      lastFitSignatureRef.current = '';
      setHoverPoint(null);
      lastHoveredLossKeyRef.current = '';
      hoveredLossPointRef.current = null;
      setLossTooltipVisible(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChartData]);

  // Effect 2: Update theme, series data, markers, Drawdown & Theory overlays IN-PLACE with 0ms flicker on pane switch / live ticks
  useEffect(() => {
    const chart = chartRef.current;
    const equitySeries = equitySeriesRef.current;
    const equityMarkers = equityMarkersRef.current;
    if (!chart || !equitySeries || !equityMarkers || seriesPoints.length === 0) return;

    const pointByTime = new Map<number, EquityDrawdownPoint>();
    let maxAbsEquity = Math.abs(Number.isFinite(initialCapital) ? initialCapital : 0);
    for (let i = 0; i < seriesPoints.length; i++) {
      const pt = seriesPoints[i];
      pointByTime.set(pt.time, pt);
      const absEq = Math.abs(pt.equity);
      if (Number.isFinite(absEq) && absEq > maxAbsEquity) {
        maxAbsEquity = absEq;
      }
    }

    if (theoryResult) {
      for (let i = 0; i < theoryResult.curve.length; i++) {
        const tp = theoryResult.curve[i];
        const absT = Math.abs(tp.totalEquity);
        if (Number.isFinite(absT) && absT > maxAbsEquity) maxAbsEquity = absT;
        if (!theoryResult.isOriginalCompounded) {
          const absB = Math.abs(tp.baselineEquity);
          if (Number.isFinite(absB) && absB > maxAbsEquity) maxAbsEquity = absB;
        }
      }
    }

    let scaleDivisor = 1;
    if (maxAbsEquity > 1e12) {
      const exp = Math.ceil(Math.log10(maxAbsEquity / 1e9) / 3) * 3;
      scaleDivisor = Math.pow(10, Math.max(3, exp));
    }

    const resolveNearestPoint = (targetTime: number): EquityDrawdownPoint => {
      const exact = pointByTime.get(targetTime);
      if (exact) return exact;
      let lo = 0;
      let hi = seriesPoints.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (seriesPoints[mid].time < targetTime) lo = mid + 1;
        else hi = mid;
      }
      if (
        lo > 0 &&
        Math.abs(seriesPoints[lo - 1].time - targetTime) <
          Math.abs(seriesPoints[lo].time - targetTime)
      ) {
        return seriesPoints[lo - 1];
      }
      return seriesPoints[lo];
    };

    interactiveRef.current = {
      seriesPoints,
      resolveNearestPoint,
      scaleDivisor,
      showStopLosses,
      stopLossGroups,
      showSignalLosses,
      signalLossGroups,
    };

    // Apply theme & scale layout options in place
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#111622' : '#F8FAFC' },
        textColor: isDark ? '#94A3B8' : '#475569',
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(15, 23, 42, 0.05)' },
        horzLines: { color: isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(15, 23, 42, 0.05)' },
      },
      rightPriceScale: {
        visible: true,
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: showDrawdown
          ? { top: 0.07, bottom: 0.34 }
          : { top: 0.08, bottom: 0.08 },
      },
      leftPriceScale: {
        visible: showDrawdown,
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.68, bottom: 0.04 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
      },
      crosshair: {
        vertLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.4)',
        },
        horzLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(71, 85, 105, 0.3)',
        },
      },
    });

    const equityLineColor = summary.isPositive ? '#10B981' : '#3B82F6';
    const equityTopColor = summary.isPositive
      ? 'rgba(16, 185, 129, 0.24)'
      : 'rgba(59, 130, 246, 0.24)';
    const equityBottomColor = summary.isPositive
      ? 'rgba(16, 185, 129, 0.01)'
      : 'rgba(59, 130, 246, 0.01)';

    const sharedPriceFormat =
      scaleDivisor > 1 || maxAbsEquity >= 1e9
        ? {
            type: 'custom' as const,
            minMove: 0.01,
            formatter: (price: number) => formatCompactUsd(price * scaleDivisor),
          }
        : { type: 'price' as const, precision: 2, minMove: 0.01 };

    // 1. Update Equity Curve in place
    equitySeries.applyOptions({
      lineColor: equityLineColor,
      topColor: equityTopColor,
      bottomColor: equityBottomColor,
      priceFormat: sharedPriceFormat,
    });

    const formattedEquity: AreaData<Time>[] = new Array(seriesPoints.length);
    for (let i = 0; i < seriesPoints.length; i++) {
      formattedEquity[i] = {
        time: seriesPoints[i].time as UTCTimestamp,
        value: clampLwValue(seriesPoints[i].equity / scaleDivisor),
      };
    }
    equitySeries.setData(formattedEquity);

    // Update Equity markers in place
    const combinedEquityMarkers: SeriesMarker<Time>[] = [];
    if (liquidationEnabled && liquidations.length > 0) {
      const markerByTime = new Map<number, SeriesMarker<Time>>();
      for (let i = 0; i < liquidations.length; i++) {
        const liq = liquidations[i];
        const snapped = resolveNearestPoint(liq.time);
        if (!markerByTime.has(snapped.time)) {
          markerByTime.set(snapped.time, {
            time: snapped.time as UTCTimestamp,
            position: 'aboveBar',
            color: '#EF4444',
            shape: 'circle',
            text: `LIQ #${liq.tradeId}`,
          });
        }
      }
      combinedEquityMarkers.push(...markerByTime.values());
    }

    if (showStopLosses && stopLossGroups.length > 0) {
      const maxSlMarkers = 320;
      const step = Math.max(1, Math.ceil(stopLossGroups.length / maxSlMarkers));
      for (let i = 0; i < stopLossGroups.length; i += step) {
        const grp = stopLossGroups[i];
        const hasFixedSl = grp.trades.some((t) => t.exitReason === 'حد ضرر');
        combinedEquityMarkers.push({
          time: grp.snappedTime as UTCTimestamp,
          position: 'belowBar',
          color: hasFixedSl ? '#F97316' : '#F59E0B',
          shape: 'circle',
          text: grp.trades.length > 1 ? `SL ×${grp.trades.length}` : hasFixedSl ? 'SL' : 'TSL',
        });
      }
    }

    if (showSignalLosses && signalLossGroups.length > 0) {
      const maxSigMarkers = 320;
      const step = Math.max(1, Math.ceil(signalLossGroups.length / maxSigMarkers));
      for (let i = 0; i < signalLossGroups.length; i += step) {
        const grp = signalLossGroups[i];
        combinedEquityMarkers.push({
          time: grp.snappedTime as UTCTimestamp,
          position: 'belowBar',
          color: '#EC4899',
          shape: 'circle',
          text: grp.trades.length > 1 ? `SIG ×${grp.trades.length}` : 'SIG',
        });
      }
    }

    if (combinedEquityMarkers.length > 1) {
      combinedEquityMarkers.sort((a, b) => Number(a.time) - Number(b.time));
    }
    equityMarkers.setMarkers(combinedEquityMarkers);

    // Update initial capital dashed line in place
    const safeInitLinePrice = clampLwValue(
      (Number.isFinite(initialCapital) ? initialCapital : 0) / scaleDivisor
    );
    if (initPriceLineRef.current) {
      try {
        equitySeries.removePriceLine(initPriceLineRef.current);
      } catch {
        // ignore
      }
      initPriceLineRef.current = null;
    }
    initPriceLineRef.current = equitySeries.createPriceLine({
      price: safeInitLinePrice,
      color: isDark ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.4)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'سرمایه اولیه',
    });

    // 2. Optional Profit-Vault Theory Overlay Curves (in-place create/update/remove)
    if (theoryResult && theoryResult.curve.length > 0) {
      if (!theoryResult.isOriginalCompounded) {
        if (!baselineSeriesRef.current) {
          baselineSeriesRef.current = chart.addSeries(LineSeries, {
            priceScaleId: 'right',
            color: isDark ? 'rgba(245, 158, 11, 0.78)' : 'rgba(217, 119, 6, 0.82)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: true,
            priceFormat: sharedPriceFormat,
          });
        } else {
          baselineSeriesRef.current.applyOptions({
            color: isDark ? 'rgba(245, 158, 11, 0.78)' : 'rgba(217, 119, 6, 0.82)',
            priceFormat: sharedPriceFormat,
          });
        }
        const baselineData: LineData<Time>[] = theoryResult.curve.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: clampLwValue(pt.baselineEquity / scaleDivisor),
        }));
        baselineSeriesRef.current.setData(baselineData);
      } else if (baselineSeriesRef.current) {
        try {
          chart.removeSeries(baselineSeriesRef.current);
        } catch {
          // ignore
        }
        baselineSeriesRef.current = null;
      }

      if (!theorySeriesRef.current) {
        theorySeriesRef.current = chart.addSeries(LineSeries, {
          priceScaleId: 'right',
          color: '#A855F7',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: sharedPriceFormat,
        });
        theoryMarkersRef.current = createSeriesMarkers(theorySeriesRef.current, []);
      } else {
        theorySeriesRef.current.applyOptions({ priceFormat: sharedPriceFormat });
      }
      const theoryData: LineData<Time>[] = theoryResult.curve.map((pt) => ({
        time: pt.time as UTCTimestamp,
        value: clampLwValue(pt.totalEquity / scaleDivisor),
      }));
      theorySeriesRef.current.setData(theoryData);

      const theoryMarkers: SeriesMarker<Time>[] = [];
      if (theoryResult.events.length > 0) {
        const markerByTime = new Map<number, SeriesMarker<Time>>();
        const maxMarkers = 120;
        const step = Math.max(1, Math.ceil(theoryResult.events.length / maxMarkers));
        for (let i = 0; i < theoryResult.events.length; i += step) {
          const ev = theoryResult.events[i];
          const snapped = resolveNearestPoint(ev.time);
          markerByTime.set(snapped.time, {
            time: snapped.time as UTCTimestamp,
            position: ev.type === 'skim' ? 'aboveBar' : 'belowBar',
            color: ev.type === 'skim' ? '#A855F7' : '#06B6D4',
            shape: ev.type === 'skim' ? 'arrowDown' : 'arrowUp',
            text: ev.type === 'skim' ? '50%' : '+ذخیره',
          });
        }
        theoryMarkers.push(
          ...Array.from(markerByTime.values()).sort((a, b) => Number(a.time) - Number(b.time))
        );
      }
      theoryMarkersRef.current?.setMarkers(theoryMarkers);
    } else {
      if (baselineSeriesRef.current) {
        try {
          chart.removeSeries(baselineSeriesRef.current);
        } catch {
          // ignore
        }
        baselineSeriesRef.current = null;
      }
      if (theorySeriesRef.current) {
        try {
          chart.removeSeries(theorySeriesRef.current);
        } catch {
          // ignore
        }
        theorySeriesRef.current = null;
        theoryMarkersRef.current = null;
      }
    }

    // 3. Drawdown Curve (Left Axis, %, in-place create/update/remove)
    if (showDrawdown) {
      if (!drawdownSeriesRef.current) {
        drawdownSeriesRef.current = chart.addSeries(AreaSeries, {
          priceScaleId: 'left',
          lineColor: '#F43F5E',
          topColor: 'rgba(244, 63, 94, 0.30)',
          bottomColor: 'rgba(244, 63, 94, 0.04)',
          invertFilledArea: true,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: {
            type: 'custom',
            minMove: 0.01,
            formatter: (price: number) => `${price.toFixed(2)}%`,
          },
        });
      }
      const formattedDrawdown: AreaData<Time>[] = new Array(seriesPoints.length);
      for (let i = 0; i < seriesPoints.length; i++) {
        formattedDrawdown[i] = {
          time: seriesPoints[i].time as UTCTimestamp,
          value: clampLwValue(seriesPoints[i].drawdownPct),
        };
      }
      drawdownSeriesRef.current.setData(formattedDrawdown);

      if (drawdownZeroLineRef.current) {
        try {
          drawdownSeriesRef.current.removePriceLine(drawdownZeroLineRef.current);
        } catch {
          // ignore
        }
        drawdownZeroLineRef.current = null;
      }
      drawdownZeroLineRef.current = drawdownSeriesRef.current.createPriceLine({
        price: 0,
        color: isDark ? 'rgba(244, 63, 94, 0.32)' : 'rgba(225, 29, 72, 0.28)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: '',
      });
    } else if (drawdownSeriesRef.current) {
      try {
        chart.removeSeries(drawdownSeriesRef.current);
      } catch {
        // ignore
      }
      drawdownSeriesRef.current = null;
      drawdownZeroLineRef.current = null;
    }

    // Fit content when switching between different charts/panes (not on minor forming-bar ticks of the same chart)
    const midPt = seriesPoints[seriesPoints.length >> 1];
    const q1Pt = seriesPoints[seriesPoints.length >> 2];
    const fitSig = `${seriesPoints[0].time}:${Math.round(seriesPoints[0].equity * 100)}:${Math.round(q1Pt.equity * 100)}:${Math.round(midPt.equity * 100)}:${Math.floor(seriesPoints.length / 5)}`;
    if (lastFitSignatureRef.current !== fitSig) {
      lastFitSignatureRef.current = fitSig;
      chart.timeScale().fitContent();
      setHoverPoint(null);
      if (lastHoveredLossKeyRef.current !== '') {
        lastHoveredLossKeyRef.current = '';
        hoveredLossPointRef.current = null;
        setLossTooltipVisible(false);
      }
    }
  }, [
    hasChartData,
    seriesPoints,
    summary.isPositive,
    initialCapital,
    isDark,
    showDrawdown,
    liquidationEnabled,
    liquidations,
    showStopLosses,
    stopLossGroups,
    showSignalLosses,
    signalLossGroups,
    theoryResult,
  ]);

  const commitLeverage = (raw: string) => {
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed)) {
      setLeverageDraft(String(leverage));
      return;
    }
    const clamped = Math.max(1, Math.min(125, parsed));
    setLeverageDraft(String(clamped));
    if (clamped !== leverage) {
      onLiquidationChange?.({ leverage: clamped });
    }
  };

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[265px] rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#111622] text-xs text-slate-500 dark:text-slate-400">
        داده‌ای برای نمایش نمودار رشد سرمایه وجود ندارد.
      </div>
    );
  }

  const displayEquity = hoverPoint ? hoverPoint.equity : summary.finalEquity;
  const displayDdPct = hoverPoint ? hoverPoint.drawdownPct : summary.maxDrawdownPct;
  const displayDdUsd = hoverPoint ? hoverPoint.drawdownUsd : summary.maxDrawdownUsd;
  const hoverTheoryPoint =
    hoverPoint && theoryPointByTime ? theoryPointByTime.get(hoverPoint.time) ?? null : null;
  const equitySwatchClass = summary.isPositive ? 'bg-emerald-500' : 'bg-blue-500';
  const equityTextClass = summary.isPositive
    ? 'text-emerald-600 dark:text-emerald-400'
    : 'text-blue-600 dark:text-blue-400';

  return (
    <div className="space-y-2">
      {/* Legend, Live Hover Readout, Drawdown Toggle & Compact Liquidation Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#111622]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-xs ${equitySwatchClass}`} />
            <span className="text-slate-600 dark:text-slate-400">روند سرمایه:</span>
            <span dir="ltr" className={`font-mono-num tabular-nums font-semibold ${equityTextClass}`}>
              {formatUsd(displayEquity)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowDrawdown((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border transition-colors cursor-pointer ${
              showDrawdown
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <span className={`w-2.5 h-2.5 rounded-xs ${showDrawdown ? 'bg-rose-500' : 'bg-slate-400'}`} />
            <span>{hoverPoint ? 'دراوداون:' : 'حداکثر دراوداون:'}</span>
            <span dir="ltr" className="font-mono-num tabular-nums font-semibold">
              {displayDdPct.toFixed(2)}% ({formatUsd(displayDdUsd)})
            </span>
          </button>

          {/* Compact Liquidation & Leverage Simulator right next to Drawdown */}
          {onLiquidationChange && (
            <div
              className={`inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded border transition-colors ${
                liquidationEnabled
                  ? liquidations.length > 0
                    ? 'border-rose-500/45 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400'
              }`}
            >
              <button
                type="button"
                onClick={() => onLiquidationChange({ liquidationEnabled: !liquidationEnabled })}
                title="شبیه‌سازی لیکوییدیشن پوزیشن‌ها در بکتست با اهرم و حالت کراس/ایزوله"
                className="inline-flex items-center gap-1 font-medium cursor-pointer"
              >
                <span
                  className={`w-3 h-3 rounded-xs border flex items-center justify-center transition-colors ${
                    liquidationEnabled
                      ? 'border-rose-500 bg-rose-500 text-white'
                      : 'border-slate-400/70 bg-transparent'
                  }`}
                >
                  {liquidationEnabled && <Flame className="w-2 h-2" />}
                </span>
                <span>لیکوییدیشن</span>
              </button>

              {liquidationEnabled && (
                <>
                  <span className="h-3 w-px bg-slate-300 dark:bg-slate-700" />
                  <label className="inline-flex items-center gap-1" title="اهرم معاملاتی (1 تا 125)">
                    <span className="text-[10px] opacity-80">اهرم</span>
                    <input
                      type="number"
                      min={1}
                      max={125}
                      step={1}
                      dir="ltr"
                      value={leverageDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLeverageDraft(val);
                        const num = Math.round(Number(val));
                        if (Number.isFinite(num) && num >= 1 && num <= 125) {
                          onLiquidationChange({ leverage: num });
                        }
                      }}
                      onBlur={(e) => commitLeverage(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitLeverage(leverageDraft);
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-11 px-1 py-0 text-center text-[11px] font-mono-num font-bold rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                    <span className="text-[10px] font-mono-num font-bold opacity-80">x</span>
                  </label>

                  <div
                    className="inline-flex items-center rounded border border-slate-300/80 dark:border-slate-700 overflow-hidden bg-white/70 dark:bg-[#0B0F19]"
                    role="group"
                    aria-label="حالت مارجین"
                  >
                    <button
                      type="button"
                      onClick={() => onLiquidationChange({ marginMode: 'isolated' })}
                      className={`px-1.5 py-0 text-[10px] font-semibold transition-colors cursor-pointer ${
                        marginMode === 'isolated'
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      ایزوله
                    </button>
                    <button
                      type="button"
                      onClick={() => onLiquidationChange({ marginMode: 'cross' })}
                      className={`px-1.5 py-0 text-[10px] font-semibold transition-colors cursor-pointer ${
                        marginMode === 'cross'
                          ? 'bg-rose-500 text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      کراس
                    </button>
                  </div>

                  <span className="h-3 w-px bg-slate-300 dark:bg-slate-700" />
                  {liquidations.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowLiqLocations((v) => !v)}
                      title="نمایش یا مخفی کردن لیست نقاط لیکویید"
                      className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-rose-600 text-white font-semibold cursor-pointer hover:bg-rose-500 transition-colors"
                    >
                      <Flame className="w-2.5 h-2.5 shrink-0" />
                      <span className="font-mono-num tabular-nums">{liquidations.length} بار</span>
                      {showLiqLocations ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>۰ (امن)</span>
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {/* Stop-Loss Activations Toggle right next to Liquidation */}
          {canSimulateTheory && (
            <div
              className={`inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded border transition-colors ${
                showStopLosses
                  ? stopLossTrades.length > 0
                    ? 'border-orange-500/50 bg-orange-500/10 text-orange-700 dark:text-orange-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setShowStopLosses((prev) => {
                    const next = !prev;
                    if (!next) {
                      if (hoveredLossPointRef.current?.group.kind === 'stop_loss') {
                        setLossTooltipVisible(false);
                      }
                      setShowStopLossList(false);
                    }
                    return next;
                  });
                }}
                title="نمایش نقاط فعال شدن استاپ‌لاس روی نمودار سرمایه و مشاهده دقیق ضرر با حرکت موس"
                className="inline-flex items-center gap-1 font-medium cursor-pointer whitespace-nowrap"
              >
                <span
                  className={`w-3 h-3 rounded-xs border flex items-center justify-center transition-colors ${
                    showStopLosses
                      ? 'border-orange-500 bg-orange-500 text-white'
                      : 'border-slate-400/70 bg-transparent'
                  }`}
                >
                  {showStopLosses && <ShieldAlert className="w-2 h-2" />}
                </span>
                <span>استاپ‌لاس</span>
              </button>

              {showStopLosses && (
                <>
                  <span className="h-3 w-px bg-slate-300 dark:bg-slate-700" />
                  {stopLossTrades.length > 0 ? (
                    <>
                      <span
                        dir="ltr"
                        className="font-mono-num tabular-nums font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {formatExactLossUsd(totalStopLossPnlUsd)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowStopLossList((v) => !v)}
                        title="نمایش یا مخفی کردن لیست نقاط استاپ‌لاس"
                        className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-orange-500 text-white font-semibold cursor-pointer hover:bg-orange-600 transition-colors"
                      >
                        <span className="font-mono-num tabular-nums">{stopLossTrades.length} بار</span>
                        {showStopLossList ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>۰ (بدون استاپ)</span>
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {/* Opposite-Signal Loss Exits Toggle right next to Stop-Loss */}
          {canSimulateTheory && (
            <div
              className={`inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded border transition-colors ${
                showSignalLosses
                  ? signalLossTrades.length > 0
                    ? 'border-pink-500/50 bg-pink-500/10 text-pink-700 dark:text-pink-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setShowSignalLosses((prev) => {
                    const next = !prev;
                    if (!next) {
                      if (hoveredLossPointRef.current?.group.kind === 'signal_loss') {
                        setLossTooltipVisible(false);
                      }
                      setShowSignalLossList(false);
                    }
                    return next;
                  });
                }}
                title="نمایش پوزیشن‌هایی که با سیگنال خلاف جهت در ضرر بسته شده‌اند روی نمودار سرمایه"
                className="inline-flex items-center gap-1 font-medium cursor-pointer whitespace-nowrap"
              >
                <span
                  className={`w-3 h-3 rounded-xs border flex items-center justify-center transition-colors ${
                    showSignalLosses
                      ? 'border-pink-500 bg-pink-500 text-white'
                      : 'border-slate-400/70 bg-transparent'
                  }`}
                >
                  {showSignalLosses && <ArrowLeftRight className="w-2 h-2" />}
                </span>
                <span>ضرر سیگنال</span>
              </button>

              {showSignalLosses && (
                <>
                  <span className="h-3 w-px bg-slate-300 dark:bg-slate-700" />
                  {signalLossTrades.length > 0 ? (
                    <>
                      <span
                        dir="ltr"
                        className="font-mono-num tabular-nums font-semibold text-rose-600 dark:text-rose-400"
                      >
                        {formatExactLossUsd(totalSignalLossPnlUsd)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowSignalLossList((v) => !v)}
                        title="نمایش یا مخفی کردن لیست معاملات ضررده با سیگنال خلاف جهت"
                        className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-pink-500 text-white font-semibold cursor-pointer hover:bg-pink-600 transition-colors"
                      >
                        <span className="font-mono-num tabular-nums">{signalLossTrades.length} بار</span>
                        {showSignalLossList ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>۰ (بدون ضرر)</span>
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {/* Opt-in 2x Profit-Vault Theory Toggle right next to Stop-Loss */}
          {canSimulateTheory && (
            <button
              type="button"
              onClick={() => setTheoryEnabled((v) => !v)}
              title="تست تئوری برداشت ۵۰٪ در ۲ برابر شدن موجودی و ورود مجدد کل ذخیره بعد از اولین استاپ ضررده"
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                theoryEnabled
                  ? 'border-purple-500/50 bg-purple-500/15 text-purple-700 dark:text-purple-300 font-semibold'
                  : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <Wallet className={`w-3 h-3 shrink-0 ${theoryEnabled ? 'text-purple-500' : 'text-slate-400'}`} />
              <span>تئوری ۲× (ذخیره ۵۰٪)</span>
              {theoryEnabled && theoryResult && (
                <span dir="ltr" className="font-mono-num tabular-nums text-purple-600 dark:text-purple-300">
                  {formatUsd(
                    hoverTheoryPoint ? hoverTheoryPoint.totalEquity : theoryResult.finalTotalEquity
                  )}
                </span>
              )}
            </button>
          )}

          {theoryEnabled && hoverTheoryPoint && (
            <span
              dir="ltr"
              className="inline-flex items-center gap-1.5 font-mono-num tabular-nums text-[10.5px] text-purple-600 dark:text-purple-300"
            >
              <span>فعال: {formatCompactUsd(hoverTheoryPoint.activeEquity)}</span>
              <span>·</span>
              <span>ذخیره: {formatCompactUsd(hoverTheoryPoint.reserve)}</span>
            </span>
          )}

          {hoverPoint && (
            <span
              dir="ltr"
              className="font-mono-num tabular-nums text-slate-500 dark:text-slate-400"
            >
              {formatDateTime(hoverPoint.time)}
            </span>
          )}
        </div>

        {onSelectTime && (
          <div className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 dark:text-slate-400">
            <Crosshair className="w-3 h-3 text-blue-500 shrink-0" />
            <span>کلیک روی نمودار برای نمایش زمان روی چارت</span>
          </div>
        )}
      </div>

      {/* Opt-in Profit-Vault Theory Comparison & Events Panel (visible only when toggled ON) */}
      {theoryEnabled && theoryResult && (
        <div className="rounded-lg border border-purple-500/35 bg-purple-500/5 dark:bg-purple-950/20 px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-purple-700 dark:text-purple-300">
                <span className="w-2.5 h-2.5 rounded-xs bg-purple-500 shrink-0" />
                <span>تست تئوری برداشت ۵۰٪ و ورود مجدد بعد از استاپ ضررده</span>
              </span>

              {!theoryResult.isOriginalCompounded && (
                <span className="inline-flex items-center gap-1 text-[10.5px] text-amber-700 dark:text-amber-300">
                  <span className="w-3 border-t border-dashed border-amber-500" />
                  <span>خط‌چین: مرکب ساده (مبنای مقایسه)</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
              {/* Threshold mode toggle */}
              <div className="inline-flex items-center gap-1">
                <span className="text-slate-500 dark:text-slate-400">آستانه:</span>
                <div className="inline-flex items-center rounded border border-purple-500/30 overflow-hidden bg-white/80 dark:bg-[#0B0F19]">
                  <button
                    type="button"
                    onClick={() => setTheoryThresholdMode('2x_equity')}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                      theoryThresholdMode === '2x_equity'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    ۲× سرمایه (+۱۰۰٪)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheoryThresholdMode('2x_profit')}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                      theoryThresholdMode === '2x_profit'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    سود ۲× (+۲۰۰٪)
                  </button>
                </div>
              </div>

              {/* Re-inject trigger toggle */}
              <div className="inline-flex items-center gap-1">
                <span className="text-slate-500 dark:text-slate-400">بازگشت ذخیره:</span>
                <div className="inline-flex items-center rounded border border-purple-500/30 overflow-hidden bg-white/80 dark:bg-[#0B0F19]">
                  <button
                    type="button"
                    onClick={() => setTheoryReinjectMode('any_loss')}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                      theoryReinjectMode === 'any_loss'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    اولین معامله ضررده
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheoryReinjectMode('stop_loss_only')}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                      theoryReinjectMode === 'stop_loss_only'
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    فقط استاپ (SL/TSL)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Apples-to-Apples Metrics Comparison */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <div className="rounded-md border border-purple-500/25 bg-white/80 dark:bg-[#111622] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">سرمایه نهایی تئوری (کل)</div>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <span dir="ltr" className="font-mono-num font-bold text-purple-700 dark:text-purple-300">
                  {formatUsd(theoryResult.finalTotalEquity)}
                </span>
                <span
                  dir="ltr"
                  className={`font-mono-num text-[10px] font-semibold ${
                    theoryResult.theoryNetProfitPct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {theoryResult.theoryNetProfitPct >= 0 ? '+' : ''}
                  {theoryResult.theoryNetProfitPct.toFixed(1)}%
                </span>
              </div>
              <div dir="ltr" className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
                فعال: {formatCompactUsd(theoryResult.finalActiveEquity)} · ذخیره:{' '}
                {formatCompactUsd(theoryResult.finalReserve)}
              </div>
            </div>

            <div className="rounded-md border border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#111622] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">مرکب ساده (بدون برداشت)</div>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <span dir="ltr" className="font-mono-num font-bold text-amber-600 dark:text-amber-400">
                  {formatUsd(theoryResult.baselineFinalEquity)}
                </span>
                <span
                  dir="ltr"
                  className={`font-mono-num text-[10px] font-semibold ${
                    theoryResult.baselineNetProfitPct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {theoryResult.baselineNetProfitPct >= 0 ? '+' : ''}
                  {theoryResult.baselineNetProfitPct.toFixed(1)}%
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                روی {theoryResult.tradesSimulated.toLocaleString('en-US')} معامله یکسان
              </div>
            </div>

            <div className="rounded-md border border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#111622] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">نتیجه مقایسه تئوری</div>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <span
                  dir="ltr"
                  className={`font-mono-num font-bold ${
                    theoryResult.diffVsBaselineUsd > 0.01
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : theoryResult.diffVsBaselineUsd < -0.01
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {theoryResult.diffVsBaselineUsd >= 0 ? '+' : ''}
                  {formatCompactUsd(theoryResult.diffVsBaselineUsd)}
                </span>
                <span
                  dir="ltr"
                  className={`font-mono-num text-[10px] font-semibold ${
                    theoryResult.diffVsBaselineUsd > 0.01
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : theoryResult.diffVsBaselineUsd < -0.01
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  ({theoryResult.diffVsBaselinePct >= 0 ? '+' : ''}
                  {theoryResult.diffVsBaselinePct.toFixed(1)}%)
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                {theoryResult.diffVsBaselineUsd > 0.01
                  ? 'تئوری سود بیشتری داد'
                  : theoryResult.diffVsBaselineUsd < -0.01
                    ? 'مرکب ساده سود بیشتری داشت'
                    : 'برابر با مرکب ساده'}
              </div>
            </div>

            <div className="rounded-md border border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#111622] px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">حداکثر دراوداون و تعداد چرخه</div>
              <div className="flex items-baseline justify-between gap-1 mt-0.5">
                <span dir="ltr" className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                  {theoryResult.theoryMaxDrawdownPct.toFixed(2)}%
                  <span className="text-[10px] font-normal text-slate-400">
                    {' '}
                    / {theoryResult.baselineMaxDrawdownPct.toFixed(2)}%
                  </span>
                </span>
                {Math.abs(theoryResult.drawdownImprovementPct) >= 0.05 && (
                  <span
                    dir="ltr"
                    className={`font-mono-num text-[10px] font-semibold ${
                      theoryResult.drawdownImprovementPct > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {theoryResult.drawdownImprovementPct > 0
                      ? `کمتر ${theoryResult.drawdownImprovementPct.toFixed(1)}%`
                      : `بیشتر ${Math.abs(theoryResult.drawdownImprovementPct).toFixed(1)}%`}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                <span>
                  برداشت ۵۰٪: <strong className="text-purple-600 dark:text-purple-300">{theoryResult.skimCount}</strong> ·
                  ورود ذخیره: <strong className="text-cyan-600 dark:text-cyan-300">{theoryResult.reinjectCount}</strong>
                </span>
                {theoryResult.events.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTheoryEvents((v) => !v)}
                    className="inline-flex items-center gap-0.5 text-purple-600 dark:text-purple-300 hover:underline cursor-pointer"
                  >
                    <span>جزئیات</span>
                    {showTheoryEvents ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          {theoryResult.skimCount === 0 && (
            <div className="text-[10.5px] text-slate-600 dark:text-slate-400">
              در این بازه، سرمایه فعال به آستانه{' '}
              {theoryThresholdMode === '2x_equity' ? '۲ برابر موجودی اولیه' : 'سود ۲ برابر (+۲۰۰٪)'}{' '}
              نرسید؛ به همین دلیل برداشت ۵۰٪ فعال نشد و نتیجه دقیقاً برابر با مرکب ساده است.
            </div>
          )}

          {theoryResult.isTruncated && (
            <div className="text-[10.5px] text-amber-700 dark:text-amber-300">
              توجه: به دلیل زیاد بودن معاملات، این شبیه‌سازی روی {theoryResult.tradesSimulated.toLocaleString('en-US')}{' '}
              معامله آخرِ موجود در گزارش انجام شده است.
            </div>
          )}

          {showTheoryEvents && theoryResult.events.length > 0 && (
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1 border-t border-purple-500/20">
              {theoryResult.events.slice(0, 100).map((ev, idx) => (
                <button
                  key={`${ev.type}-${ev.tradeId}-${idx}`}
                  type="button"
                  onClick={() => onSelectTime?.(ev.time)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[10.5px] transition-colors cursor-pointer bg-white/90 dark:bg-[#111622] ${
                    ev.type === 'skim'
                      ? 'border-purple-500/35 hover:border-purple-500'
                      : 'border-cyan-500/35 hover:border-cyan-500'
                  }`}
                  title={`معامله #${ev.tradeId} (${ev.exitReason}) · کلیک برای پرش روی چارت`}
                >
                  <span
                    className={`px-1 rounded text-[9.5px] font-bold ${
                      ev.type === 'skim'
                        ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                        : 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    }`}
                  >
                    {ev.type === 'skim' ? 'برداشت ۵۰٪' : 'ورود ذخیره'}
                  </span>
                  <span className="font-mono-num text-slate-500 dark:text-slate-400">#{ev.tradeId}</span>
                  <span dir="ltr" className="font-mono-num text-slate-600 dark:text-slate-300">
                    {formatDateTime(ev.time)}
                  </span>
                  <span
                    dir="ltr"
                    className={`font-mono-num font-semibold ${
                      ev.type === 'skim'
                        ? 'text-purple-600 dark:text-purple-300'
                        : 'text-cyan-600 dark:text-cyan-300'
                    }`}
                  >
                    {ev.type === 'skim' ? 'ذخیره +' : 'تزریق +'}
                    {formatCompactUsd(ev.amount)}
                  </span>
                  <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                    (کل: {formatCompactUsd(ev.totalAfter)})
                  </span>
                </button>
              ))}
              {theoryResult.events.length > 100 && (
                <span className="text-[10px] text-slate-500 dark:text-slate-400 self-center px-1">
                  +{theoryResult.events.length - 100} رویداد دیگر
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Compact Liquidation Locations Panel (Where & How Many Times) */}
      {liquidationEnabled && liquidations.length > 0 && showLiqLocations && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/5 dark:bg-rose-950/20 px-2.5 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
              <Flame className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span>
                پوزیشن در {liquidations.length.toLocaleString('en-US')} نقطه لیکویید شد (اهرم{' '}
                <span dir="ltr" className="font-mono-num">
                  {leverage}x
                </span>{' '}
                · {marginMode === 'cross' ? 'کراس' : 'ایزوله'})
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] text-rose-600/90 dark:text-rose-300/90">
              <span>
                زیان لیکویید:{' '}
                <strong dir="ltr" className="font-mono-num">
                  -{formatUsd(totalLiqLossUsd)}
                </strong>
              </span>
              {onSelectTime && <span className="opacity-75">· روی هر مورد کلیک کنید تا روی چارت نمایش داده شود</span>}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-0.5">
            {liquidations.map((liq, idx) => (
              <button
                key={`${liq.tradeId}-${liq.time}-${idx}`}
                type="button"
                onClick={() => onSelectTime?.(liq.time)}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-rose-500/30 bg-white/90 dark:bg-[#111622] hover:border-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[10.5px] transition-colors cursor-pointer"
                title={`معامله #${liq.tradeId} · کلیک برای مشاهده کندل لیکویید روی چارت`}
              >
                <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">
                  #{liq.tradeId}
                </span>
                <span
                  className={`px-1 rounded text-[9.5px] font-bold ${
                    liq.direction === 'long'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {liq.direction === 'long' ? 'Long' : 'Short'}
                </span>
                <span dir="ltr" className="font-mono-num text-slate-600 dark:text-slate-300">
                  {formatDateTime(liq.time)}
                </span>
                <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                  ${formatAssetPrice(liq.entryPrice)} →{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    ${formatAssetPrice(liq.liquidationPrice)}
                  </strong>
                </span>
                <span dir="ltr" className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                  (-{formatUsd(liq.lossUsd)})
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Optional Collapsible Stop-Loss Points Panel */}
      {showStopLosses && stopLossTrades.length > 0 && showStopLossList && (
        <div className="rounded-lg border border-orange-500/35 bg-orange-500/5 dark:bg-orange-950/20 px-2.5 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1.5 font-semibold text-orange-700 dark:text-orange-300">
              <ShieldAlert className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              <span>
                استاپ‌لاس در {stopLossTrades.length.toLocaleString('en-US')} معامله فعال شد
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] text-orange-700/90 dark:text-orange-300/90">
              <span>
                مجموع ضرر استاپ‌لاس:{' '}
                <strong dir="ltr" className="font-mono-num text-rose-600 dark:text-rose-400">
                  {formatExactLossUsd(totalStopLossPnlUsd)}
                </strong>
              </span>
              {onSelectTime && (
                <span className="opacity-75">· کلیک روی هر مورد برای پرش به کندل روی چارت</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-0.5">
            {stopLossTrades.slice(0, 150).map((t) => (
              <button
                key={`sl-${t.id}-${t.exitTime}`}
                type="button"
                onClick={() => onSelectTime?.(t.exitTime)}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-orange-500/30 bg-white/90 dark:bg-[#111622] hover:border-orange-500 hover:bg-orange-50 dark:hover:bg-orange-950/40 text-[10.5px] transition-colors cursor-pointer"
                title={`معامله #${t.id} (${t.exitReason}) · کلیک برای پرش روی چارت`}
              >
                <span className="font-mono-num font-bold text-orange-600 dark:text-orange-400">
                  #{t.id}
                </span>
                <span
                  className={`px-1 rounded text-[9.5px] font-bold ${
                    t.direction === 'long'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {t.direction === 'long' ? 'Long' : 'Short'}
                </span>
                <span className="text-[9.5px] text-slate-500 dark:text-slate-400">
                  {t.exitReason === 'حد ضرر' ? 'SL' : 'TSL'}
                </span>
                <span dir="ltr" className="font-mono-num text-slate-600 dark:text-slate-300">
                  {formatDateTime(t.exitTime)}
                </span>
                <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                  ${formatAssetPrice(t.entryPrice)} →{' '}
                  <strong className="text-orange-600 dark:text-orange-400">
                    ${formatAssetPrice(t.exitPrice)}
                  </strong>
                </span>
                <span dir="ltr" className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                  {formatExactLossUsd(t.pnl)} ({t.pnlPct.toFixed(2)}%)
                </span>
              </button>
            ))}
            {stopLossTrades.length > 150 && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400 self-center px-1">
                +{stopLossTrades.length - 150} استاپ دیگر
              </span>
            )}
          </div>
        </div>
      )}

      {/* Optional Collapsible Opposite-Signal Loss Points Panel */}
      {showSignalLosses && signalLossTrades.length > 0 && showSignalLossList && (
        <div className="rounded-lg border border-pink-500/35 bg-pink-500/5 dark:bg-pink-950/20 px-2.5 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1.5 font-semibold text-pink-700 dark:text-pink-300">
              <ArrowLeftRight className="w-3.5 h-3.5 text-pink-500 shrink-0" />
              <span>
                خروج با سیگنال خلاف جهت در {signalLossTrades.length.toLocaleString('en-US')} معامله با ضرر بسته شد
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] text-pink-700/90 dark:text-pink-300/90">
              <span>
                مجموع ضرر سیگنال:{' '}
                <strong dir="ltr" className="font-mono-num text-rose-600 dark:text-rose-400">
                  {formatExactLossUsd(totalSignalLossPnlUsd)}
                </strong>
              </span>
              {onSelectTime && (
                <span className="opacity-75">· کلیک روی هر مورد برای پرش به کندل روی چارت</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-0.5">
            {signalLossTrades.slice(0, 150).map((t) => (
              <button
                key={`sigloss-${t.id}-${t.exitTime}`}
                type="button"
                onClick={() => onSelectTime?.(t.exitTime)}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-pink-500/30 bg-white/90 dark:bg-[#111622] hover:border-pink-500 hover:bg-pink-50 dark:hover:bg-pink-950/40 text-[10.5px] transition-colors cursor-pointer"
                title={`معامله #${t.id} (خروج با سیگنال خلاف جهت) · کلیک برای پرش روی چارت`}
              >
                <span className="font-mono-num font-bold text-pink-600 dark:text-pink-400">
                  #{t.id}
                </span>
                <span
                  className={`px-1 rounded text-[9.5px] font-bold ${
                    t.direction === 'long'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {t.direction === 'long' ? 'Long' : 'Short'}
                </span>
                <span className="text-[9.5px] text-slate-500 dark:text-slate-400">SIG</span>
                <span dir="ltr" className="font-mono-num text-slate-600 dark:text-slate-300">
                  {formatDateTime(t.exitTime)}
                </span>
                <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                  ${formatAssetPrice(t.entryPrice)} →{' '}
                  <strong className="text-pink-600 dark:text-pink-400">
                    ${formatAssetPrice(t.exitPrice)}
                  </strong>
                </span>
                <span dir="ltr" className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                  {formatExactLossUsd(t.pnl)} ({t.pnlPct.toFixed(2)}%)
                </span>
              </button>
            ))}
            {signalLossTrades.length > 150 && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400 self-center px-1">
                +{signalLossTrades.length - 150} مورد دیگر
              </span>
            )}
          </div>
        </div>
      )}

      {/* Dual-Axis Equity + Drawdown Chart Canvas with Smooth Floating Loss Tooltip */}
      <div className="relative">
        <div
          ref={containerRef}
          dir="ltr"
          title={onSelectTime ? 'کلیک روی نمودار برای نمایش زمان روی چارت' : undefined}
          className={`w-full h-[265px] rounded-lg overflow-hidden border border-slate-200 dark:border-[#1E2636] ${
            onSelectTime ? 'cursor-pointer' : ''
          }`}
        />

        {/* Smooth GPU-composited Focus Ring & Exact-Loss Tooltip on Stop-Loss / Signal-Loss Points */}
        {(showStopLosses || showSignalLosses) && hoveredLossPoint && (() => {
          const { x, y, containerWidth, group } = hoveredLossPoint;
          if (group.kind === 'stop_loss' && !showStopLosses) return null;
          if (group.kind === 'signal_loss' && !showSignalLosses) return null;

          const tooltipWidth = 242;
          const halfW = tooltipWidth / 2;
          const clampedLeft = Math.max(8, Math.min(containerWidth - tooltipWidth - 8, x - halfW));
          const placeBelow = y < 126;
          const topY = placeBelow ? y + 16 : Math.max(8, y - 118);
          const primaryTrade = group.trades[0];
          const isMulti = group.trades.length > 1;
          const isLoss = group.totalPnl < 0;
          const isSignalLoss = group.kind === 'signal_loss';

          return (
            <>
              {/* Active Focus Ring */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 z-20 will-change-transform"
                style={{
                  transform: `translate3d(${x - 8}px, ${y - 8}px, 0)`,
                  opacity: lossTooltipVisible ? 1 : 0,
                  transition:
                    'transform 120ms cubic-bezier(0.16, 1, 0.3, 1), opacity 140ms ease',
                }}
              >
                <span
                  className={`block w-4 h-4 rounded-full border-2 ${
                    isSignalLoss
                      ? 'border-pink-500 bg-pink-500/25 shadow-[0_0_0_3px_rgba(236,72,153,0.22)]'
                      : 'border-orange-500 bg-orange-500/25 shadow-[0_0_0_3px_rgba(249,115,22,0.22)]'
                  }`}
                />
              </div>

              {/* Smooth Floating Exact-Loss Card */}
              <div
                dir="rtl"
                className={`pointer-events-none absolute top-0 left-0 z-30 w-[242px] rounded-lg border ${
                  isSignalLoss ? 'border-pink-500/45' : 'border-orange-500/45'
                } bg-white/95 dark:bg-[#0D1320]/95 backdrop-blur-md shadow-xl px-2.5 py-2 text-[11px] will-change-transform`}
                style={{
                  transform: `translate3d(${clampedLeft}px, ${topY}px, 0) scale(${
                    lossTooltipVisible ? 1 : 0.96
                  })`,
                  opacity: lossTooltipVisible ? 1 : 0,
                  transition:
                    'transform 140ms cubic-bezier(0.16, 1, 0.3, 1), opacity 140ms ease',
                }}
              >
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/80 dark:border-slate-800">
                  <div className="inline-flex items-center gap-1.5 min-w-0">
                    {isSignalLoss ? (
                      <ArrowLeftRight className="w-3.5 h-3.5 text-pink-500 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {isSignalLoss
                        ? isMulti
                          ? `${group.trades.length} ضرر سیگنال`
                          : `سیگنال خلاف جهت #${primaryTrade.id}`
                        : isMulti
                          ? `${group.trades.length} استاپ‌لاس`
                          : `${primaryTrade.exitReason} #${primaryTrade.id}`}
                    </span>
                  </div>
                  <span
                    dir="ltr"
                    className="font-mono-num tabular-nums text-[10px] text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    {formatDateTime(primaryTrade.exitTime)}
                  </span>
                </div>

                {/* Exact Loss Hero Row */}
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    {isLoss ? 'مقدار دقیق ضرر:' : 'نتیجه استاپ:'}
                  </span>
                  <div dir="ltr" className="inline-flex items-baseline gap-1.5 font-mono-num tabular-nums">
                    <span
                      className={`text-sm font-bold ${
                        isLoss
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {formatExactLossUsd(group.totalPnl)}
                    </span>
                    <span
                      className={`text-[10.5px] font-semibold ${
                        isLoss
                          ? 'text-rose-500/90 dark:text-rose-400/90'
                          : 'text-emerald-500/90 dark:text-emerald-400/90'
                      }`}
                    >
                      ({group.avgPnlPct >= 0 ? '+' : ''}
                      {group.avgPnlPct.toFixed(2)}%)
                    </span>
                  </div>
                </div>

                {!isMulti ? (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                    <span
                      className={`font-semibold ${
                        primaryTrade.direction === 'long'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {primaryTrade.direction === 'long' ? 'Long' : 'Short'}
                    </span>
                    <span dir="ltr" className="font-mono-num tabular-nums">
                      ${formatAssetPrice(primaryTrade.entryPrice)} →{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        ${formatAssetPrice(primaryTrade.exitPrice)}
                      </strong>
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 space-y-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                    {group.trades.slice(0, 3).map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2">
                        <span className="font-mono-num">
                          #{t.id} ({t.direction === 'long' ? 'Long' : 'Short'})
                        </span>
                        <span dir="ltr" className="font-mono-num tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                          {formatExactLossUsd(t.pnl)} ({t.pnlPct.toFixed(2)}%)
                        </span>
                      </div>
                    ))}
                    {group.trades.length > 3 && (
                      <div className="text-[9.5px] text-slate-400">
                        +{group.trades.length - 3} {isSignalLoss ? 'ضرر سیگنال' : 'استاپ‌لاس'} دیگر در این نقطه
                      </div>
                    )}
                  </div>
                )}

                {group.totalCommission > 0 && (
                  <div className="mt-1 flex items-center justify-between text-[9.5px] text-slate-400 dark:text-slate-500">
                    <span>کارمزد ثبت‌شده:</span>
                    <span dir="ltr" className="font-mono-num tabular-nums">
                      {formatExactLossUsd(-group.totalCommission)}
                    </span>
                  </div>
                )}
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}
