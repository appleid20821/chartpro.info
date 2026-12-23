import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, RefreshCw, Search } from 'lucide-react';
import type {
  BacktestResult,
  Candle,
  ChartMarker,
  ChartMarkerKind,
  PlotLine,
  TrailingStopExitPoint,
} from '../types/market';
import type { ChartPaneConfig } from '../lib/multiChartWorkspace';
import {
  fetchMultiChartCandles,
  getCachedBacktestResult,
  getCachedFullPaneHistory,
  getCachedPaneCandles,
  mergeLiveTickIntoCandles,
  setCachedBacktestResult,
} from '../lib/multiChartDataCache';
import { subscribeMultiChartLive } from '../lib/multiChartLiveHub';
import {
  findSyncedCandleAtTime,
  publishSyncedCrosshair,
  subscribeSyncedCrosshair,
} from '../lib/multiChartCrosshairSync';
import { runPineBacktest } from '../lib/pineEngine';
import {
  DEFAULT_CHART_STYLE,
  type ChartMarkerShape,
  type ChartStyleConfig,
} from '../lib/chartStylePrefs';
import { formatAssetPrice } from '../lib/format';
import type { SignalBorderSpeed } from '../lib/siteTheme';

function resolveTileMarkerStyle(
  style: ChartStyleConfig,
  kind: ChartMarkerKind,
  fallbackShape?: ChartMarkerShape
): { color: string; shape: ChartMarkerShape } {
  switch (kind) {
    case 'longEntry':
      return { color: style.longEntryColor, shape: style.longEntryShape };
    case 'shortEntry':
      return { color: style.shortEntryColor, shape: style.shortEntryShape };
    case 'takeProfit':
      return { color: style.tpExitColor, shape: style.tpExitShape };
    case 'stopLoss':
      return { color: style.slExitColor, shape: style.slExitShape };
    case 'trailingStop':
      return { color: style.tslExitColor, shape: style.tslExitShape };
    case 'liquidation':
      return { color: '#EF4444', shape: 'square' };
    case 'alertSkipped':
      return { color: '#A78BFA', shape: fallbackShape ?? 'circle' };
    default:
      return { color: style.signalExitColor, shape: style.signalExitShape };
  }
}

export interface ActivePaneLiveOverride {
  pairKey: string;
  candles: Candle[];
  latestTick: Candle | null;
  backtestResult: BacktestResult | null;
  markers: ChartMarker[];
  plots: PlotLine[];
  hasPreviewPlots?: boolean;
  trailingStopExits: TrailingStopExitPoint[];
  isLoading: boolean;
  isReplay?: boolean;
  error: string | null;
  fitSignal: number;
}

interface MultiChartTileProps {
  pane: ChartPaneConfig;
  isActive: boolean;
  isDark: boolean;
  allLiveMode?: boolean;
  isTabActive?: boolean;
  signalBorderAlert?: boolean;
  signalBorderColor?: string;
  signalBorderSpeed?: SignalBorderSpeed;
  crosshairSyncScope?: string;
  syncCrosshair?: boolean;
  compactDensity: 'normal' | 'compact' | 'ultra';
  heightClass: string;
  customHeightPx?: number;
  activeOverride?: ActivePaneLiveOverride | null;
  onSelect: (index: number) => void;
  onChangePair: (index: number) => void;
  onMaximize: (index: number) => void;
}

function buildNumberedMarkers(result: BacktestResult | null): ChartMarker[] {
  const rawMarkers = result?.markers;
  if (!rawMarkers || rawMarkers.length === 0) return [];
  const trades = result?.trades ?? [];
  const entryQueue = new Map<string, number[]>();
  const exitQueue = new Map<string, number[]>();
  let maxTradeId = 0;

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    if (t.id > maxTradeId) maxTradeId = t.id;
    const eKey = `${t.entryTime}:${t.direction}`;
    const eArr = entryQueue.get(eKey);
    if (eArr) eArr.push(t.id);
    else entryQueue.set(eKey, [t.id]);

    const xKey = `${t.exitTime}:${t.direction}`;
    const xArr = exitQueue.get(xKey);
    if (xArr) xArr.push(t.id);
    else exitQueue.set(xKey, [t.id]);
  }

  const openTradeId = maxTradeId + 1;
  const liveEntryTime = result?.liveRiskLevels?.entryTime ?? null;
  const liveEntryDir = result?.liveRiskLevels?.direction ?? null;

  return rawMarkers.map((m) => {
    const isSkipped = Boolean(m.alertSkipped || m.kind === 'alertSkipped');
    let kind: ChartMarkerKind = isSkipped ? 'alertSkipped' : 'signalExit';
    let tradeId: number | undefined;
    if (m.shape === 'arrowUp' || m.shape === 'arrowDown') {
      const dir = m.shape === 'arrowUp' ? 'long' : 'short';
      if (!isSkipped) kind = dir === 'long' ? 'longEntry' : 'shortEntry';
      const q = entryQueue.get(`${m.time}:${dir}`);
      if (q && q.length > 0) tradeId = q.shift();
      else if (liveEntryTime === m.time && liveEntryDir === dir) tradeId = openTradeId;
    } else {
      const txtUpper = m.text.toUpperCase();
      if (!isSkipped) {
        if (m.kind === 'liquidation' || txtUpper.includes('LIQ')) kind = 'liquidation';
        else if (txtUpper.includes('TSL') || txtUpper.includes('TRAIL')) kind = 'trailingStop';
        else if (txtUpper.includes('TP')) kind = 'takeProfit';
        else if (txtUpper.includes('SL')) kind = 'stopLoss';
        else kind = 'signalExit';
      }
      const dir = m.position === 'aboveBar' ? 'long' : 'short';
      const q = exitQueue.get(`${m.time}:${dir}`);
      if (q && q.length > 0) tradeId = q.shift();
    }
    const labeledText =
      m.text.startsWith('#') || tradeId === undefined ? m.text : `#${tradeId} ${m.text}`;
    return { ...m, text: labeledText, kind };
  });
}

function getIntervalSeconds(tf: string): number {
  switch (tf) {
    case '1s': return 1;
    case '5s': return 5;
    case '10s': return 10;
    case '15s': return 15;
    case '30s': return 30;
    case '45s': return 45;
    case '1m': return 60;
    case '5m': return 300;
    case '15m': return 900;
    case '30m': return 1800;
    case '1h': return 3600;
    case '4h': return 14400;
    case '1d': return 86400;
    case '1w': return 604800;
    default: return 900;
  }
}

export function MultiChartTile({
  pane,
  isActive,
  isDark,
  allLiveMode = true,
  isTabActive = true,
  signalBorderAlert = true,
  signalBorderColor = '#FDE68A',
  signalBorderSpeed = 'normal',
  crosshairSyncScope,
  syncCrosshair = true,
  compactDensity,
  heightClass,
  customHeightPx,
  activeOverride = null,
  onSelect,
  onChangePair,
  onMaximize,
}: MultiChartTileProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const plotSeriesRef = useRef<ISeriesApi<'Line'>[]>([]);
  const [viewportTick, setViewportTick] = useState(0);

  const pairKey = `${pane.pair.marketType}:${pane.pair.symbol || pane.pair.pairAddress || pane.pair.id}:${pane.timeframe}`;
  const overrideMatchesPair = Boolean(
    isActive && activeOverride && activeOverride.pairKey === pairKey
  );
  // In allLiveMode (default ON), each tile owns its live candles & SSE stream continuously
  // so clicking between panes NEVER triggers unmounts, reloads, or SSE reconnects.
  const useCandleOverride = Boolean(
    overrideMatchesPair && (allLiveMode ? activeOverride?.isReplay : true)
  );
  const useStrategyOverride = Boolean(
    overrideMatchesPair &&
      activeOverride &&
      (activeOverride.isReplay ||
        activeOverride.hasPreviewPlots ||
        !allLiveMode ||
        (!activeOverride.isLoading && activeOverride.backtestResult !== null))
  );
  const shouldStreamLive = isTabActive && allLiveMode && !useCandleOverride;
  const desiredLimit = Math.min(10_000, Math.max(320, pane.historyLimit || 1500));

  // Local candle state (shared concurrency-limited cache + multiplexed real-time SSE for all 16 panes)
  const [localCandles, setLocalCandles] = useState<Candle[]>(() => {
    const cached =
      getCachedFullPaneHistory(pane.pair, pane.timeframe, desiredLimit) ??
      getCachedPaneCandles(pane.pair, pane.timeframe);
    return cached?.candles ?? [];
  });
  const localCandlesRef = useRef<Candle[]>(localCandles);
  const [localLatestTick, setLocalLatestTick] = useState<Candle | null>(() => {
    const cached =
      getCachedFullPaneHistory(pane.pair, pane.timeframe, desiredLimit) ??
      getCachedPaneCandles(pane.pair, pane.timeframe);
    return cached && cached.candles.length > 0 ? cached.candles[cached.candles.length - 1] : null;
  });
  const lastLiveTickAtRef = useRef<number>(0);
  const lastStrategySyncAtRef = useRef<number>(0);
  const [localLoading, setLocalLoading] = useState<boolean>(() => {
    const cached =
      getCachedFullPaneHistory(pane.pair, pane.timeframe, desiredLimit) ??
      getCachedPaneCandles(pane.pair, pane.timeframe);
    return !cached || cached.candles.length === 0;
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const volumeUpColorRef = useRef(pane.chartStyle?.volumeUpColor ?? DEFAULT_CHART_STYLE.volumeUpColor);
  const volumeDownColorRef = useRef(pane.chartStyle?.volumeDownColor ?? DEFAULT_CHART_STYLE.volumeDownColor);
  volumeUpColorRef.current = pane.chartStyle?.volumeUpColor ?? DEFAULT_CHART_STYLE.volumeUpColor;
  volumeDownColorRef.current = pane.chartStyle?.volumeDownColor ?? DEFAULT_CHART_STYLE.volumeDownColor;

  // Effect A: Load full-depth candle snapshot per (pair, timeframe, desiredLimit) — NEVER re-runs when switching active pane focus
  useEffect(() => {
    if (useCandleOverride) {
      return;
    }
    let cancelled = false;
    lastStrategySyncAtRef.current = 0;

    const cachedFull = getCachedFullPaneHistory(pane.pair, pane.timeframe, desiredLimit);
    const cached = cachedFull ?? getCachedPaneCandles(pane.pair, pane.timeframe);
    if (cached && cached.candles.length > 0) {
      localCandlesRef.current = cached.candles;
      setLocalCandles(cached.candles);
      setLocalLatestTick(cached.candles[cached.candles.length - 1]);
      setLocalLoading(false);
      setLocalError(null);
    } else {
      localCandlesRef.current = [];
      setLocalCandles([]);
      setLocalLatestTick(null);
      setLocalLoading(true);
      setLocalError(null);
    }

    const load = async (forceRefresh: boolean) => {
      try {
        const res = await fetchMultiChartCandles(pane.pair, pane.timeframe, desiredLimit, forceRefresh);
        if (cancelled) return;
        localCandlesRef.current = res.candles;
        setLocalCandles(res.candles);
        setLocalLatestTick(res.candles.length > 0 ? res.candles[res.candles.length - 1] : null);
        setLocalError(null);
        setLocalLoading(false);
      } catch (err) {
        if (cancelled) return;
        setLocalError(err instanceof Error ? err.message : 'خطا در دریافت کندل');
        setLocalLoading(false);
      }
    };

    void load(reloadNonce > 0);

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useCandleOverride, pairKey, reloadNonce, desiredLimit]);

  // Effect B: Continuous real-time multiplexed SSE stream for ALL 16 panes simultaneously over ONE connection
  useEffect(() => {
    if (!shouldStreamLive) return;
    let cancelled = false;
    lastLiveTickAtRef.current = Date.now();
    const maxKeep = Math.max(1500, desiredLimit);

    const unsubscribeLive = subscribeMultiChartLive(pane.pair, pane.timeframe, ({ candles: incoming, price }) => {
      if (cancelled) return;
      const current = localCandlesRef.current;
      if (current.length === 0) return;

      const merged = mergeLiveTickIntoCandles(current, incoming, price, maxKeep);
      if (!merged.latest) return;

      lastLiveTickAtRef.current = Date.now();
      localCandlesRef.current = merged.candles;
      setLocalLatestTick(merged.latest);

      // Push forming-bar tick straight into Lightweight Charts for smooth 60fps real-time motion
      const cs = candleSeriesRef.current;
      const vs = volumeSeriesRef.current;
      if (cs && vs && !merged.addedNewBar) {
        const latest = merged.latest;
        try {
          cs.update({
            time: latest.time as UTCTimestamp,
            open: latest.open,
            high: latest.high,
            low: latest.low,
            close: latest.close,
          });
          vs.update({
            time: latest.time as UTCTimestamp,
            value: latest.volume,
            color:
              latest.close >= latest.open
                ? `${volumeUpColorRef.current}66`
                : `${volumeDownColorRef.current}66`,
          });
        } catch {
          // fallback to full series sync below
        }
      }

      // Immediately sync candle array on candle rollover, or every ~2.5s so strategy markers, PnL & shared backtest cache stay live
      const nowMs = Date.now();
      if (merged.addedNewBar || nowMs - lastStrategySyncAtRef.current >= 2_500) {
        lastStrategySyncAtRef.current = nowMs;
        setLocalCandles(merged.candles);
      }
    });

    // Safety-net history reconciliation only if live stream has been quiet >40s (e.g. after laptop sleep)
    const fallbackInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastLiveTickAtRef.current > 40_000) {
        void fetchMultiChartCandles(pane.pair, pane.timeframe, desiredLimit, true)
          .then((res) => {
            if (cancelled || res.candles.length === 0) return;
            localCandlesRef.current = res.candles;
            setLocalCandles(res.candles);
            setLocalLatestTick(res.candles[res.candles.length - 1]);
            lastLiveTickAtRef.current = Date.now();
          })
          .catch(() => undefined);
      }
    }, 35_000);

    return () => {
      cancelled = true;
      unsubscribeLive();
      window.clearInterval(fallbackInterval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldStreamLive, pairKey, desiredLimit]);

  const fullLocalCandles = useCandleOverride ? (activeOverride?.candles ?? []) : localCandles;

  const effectiveCandles = useMemo(() => {
    const maxBars = compactDensity === 'ultra' ? 350 : compactDensity === 'compact' ? 500 : 1200;
    return fullLocalCandles.length > maxBars
      ? fullLocalCandles.slice(fullLocalCandles.length - maxBars)
      : fullLocalCandles;
  }, [fullLocalCandles, compactDensity]);
  const effectiveCandlesRef = useRef<Candle[]>(effectiveCandles);
  effectiveCandlesRef.current = effectiveCandles;
  const syncCrosshairRef = useRef<boolean>(syncCrosshair);
  syncCrosshairRef.current = syncCrosshair;
  const isApplyingRemoteCrosshairRef = useRef<boolean>(false);
  const lastPublishedCrosshairTimeRef = useRef<number | null>(null);

  const effectiveLoading = useCandleOverride
    ? Boolean(activeOverride?.isLoading && effectiveCandles.length === 0)
    : localLoading;
  const effectiveError = useCandleOverride ? (activeOverride?.error ?? null) : localError;

  // Run pane's own strategy on FULL history depth & share result in live cache for instant 0ms Metrics/Equity switching
  const localBacktest = useMemo<BacktestResult | null>(() => {
    if (useStrategyOverride) return null;
    if (fullLocalCandles.length < 30 || !pane.appliedScript.trim()) return null;
    const cached = getCachedBacktestResult(fullLocalCandles, pane.appliedScript, pane.settings);
    if (cached) return cached;
    try {
      const res = runPineBacktest(pane.appliedScript, fullLocalCandles, pane.settings);
      if (res.error) return null;
      setCachedBacktestResult(fullLocalCandles, pane.appliedScript, pane.settings, res);
      return res;
    } catch {
      return null;
    }
  }, [useStrategyOverride, fullLocalCandles, pane.appliedScript, pane.settings]);

  const effectiveBacktest = useStrategyOverride ? (activeOverride?.backtestResult ?? null) : localBacktest;
  const effectiveMarkers = useMemo(() => {
    if (useStrategyOverride) return activeOverride?.markers ?? [];
    return buildNumberedMarkers(localBacktest);
  }, [useStrategyOverride, activeOverride?.markers, localBacktest]);

  const effectivePlots = useMemo(() => {
    if (useStrategyOverride) return activeOverride?.plots ?? [];
    return localBacktest?.plots ?? [];
  }, [useStrategyOverride, activeOverride?.plots, localBacktest]);

  const effectiveTrailingExits = useMemo<TrailingStopExitPoint[]>(() => {
    if (useStrategyOverride) return activeOverride?.trailingStopExits ?? [];
    const trades = localBacktest?.trades;
    if (!trades || trades.length === 0) return [];
    const out: TrailingStopExitPoint[] = [];
    for (let i = 0; i < trades.length; i++) {
      const t = trades[i];
      if (t.exitReason === 'استاپ تریل' && Number.isFinite(t.exitPrice) && t.exitPrice > 0) {
        out.push({ id: t.id, time: t.exitTime, price: t.exitPrice, direction: t.direction });
      }
    }
    return out;
  }, [useStrategyOverride, activeOverride?.trailingStopExits, localBacktest]);

  const style = pane.chartStyle ?? DEFAULT_CHART_STYLE;

  // Create chart instance once per tile
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth || 320,
      height: el.clientHeight || 200,
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0D121D' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: compactDensity === 'ultra' ? 9 : 10,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(226, 232, 240, 0.7)' },
        horzLines: { color: isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(226, 232, 240, 0.7)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { width: 1, color: isDark ? 'rgba(148,163,184,0.35)' : 'rgba(71,85,105,0.3)' },
        horzLine: { width: 1, color: isDark ? 'rgba(148,163,184,0.35)' : 'rgba(71,85,105,0.3)' },
      },
      rightPriceScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.1, bottom: pane.showVolume ? 0.22 : 0.1 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        timeVisible: true,
        secondsVisible: pane.timeframe.endsWith('s'),
        rightOffset: 4,
      },
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: style.candleUpColor,
      downColor: style.candleDownColor,
      wickUpColor: style.wickUpColor,
      wickDownColor: style.wickDownColor,
      borderVisible: false,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      visible: pane.showVolume,
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersPluginRef.current = markersPlugin;

    const bump = () => setViewportTick((t) => t + 1);
    chart.timeScale().subscribeVisibleLogicalRangeChange(bump);

    const ro = new ResizeObserver(() => {
      if (!containerRef.current || !chartRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      if (w > 10 && h > 10) {
        chartRef.current.applyOptions({ width: w, height: h });
        bump();
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(bump);
      } catch {
        // ignore
      }
      plotSeriesRef.current = [];
      markersPluginRef.current = null;
      volumeSeriesRef.current = null;
      candleSeriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronize TradingView-style crosshair across all visible multi-chart tiles without React re-renders
  useEffect(() => {
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !cs || !el || !crosshairSyncScope) return;

    const sourceId = `tile-${pane.index}`;

    const handleLocalCrosshairMove = (param: {
      point?: { x: number; y: number };
      time?: Time;
    }) => {
      if (!syncCrosshairRef.current || isApplyingRemoteCrosshairRef.current) return;

      if (!param.point || param.point.x < 0 || param.point.y < 0) {
        if (lastPublishedCrosshairTimeRef.current !== null) {
          lastPublishedCrosshairTimeRef.current = null;
          publishSyncedCrosshair({ scopeKey: crosshairSyncScope, sourceId, time: null });
        }
        return;
      }

      let hoveredTime: number | null =
        typeof param.time === 'number' && Number.isFinite(param.time) ? param.time : null;

      if (hoveredTime === null) {
        const coordTime = chart.timeScale().coordinateToTime(param.point.x);
        if (typeof coordTime === 'number' && Number.isFinite(coordTime)) {
          hoveredTime = coordTime;
        } else {
          const logical = chart.timeScale().coordinateToLogical(param.point.x);
          const list = effectiveCandlesRef.current;
          if (logical !== null && Number.isFinite(logical) && list.length > 0) {
            const idx = Math.max(0, Math.min(list.length - 1, Math.round(logical)));
            hoveredTime = list[idx].time;
          }
        }
      }

      if (hoveredTime !== lastPublishedCrosshairTimeRef.current) {
        lastPublishedCrosshairTimeRef.current = hoveredTime;
        publishSyncedCrosshair({ scopeKey: crosshairSyncScope, sourceId, time: hoveredTime });
      }
    };

    const handleMouseLeave = () => {
      if (!syncCrosshairRef.current) return;
      if (lastPublishedCrosshairTimeRef.current !== null) {
        lastPublishedCrosshairTimeRef.current = null;
        publishSyncedCrosshair({ scopeKey: crosshairSyncScope, sourceId, time: null });
      }
    };

    chart.subscribeCrosshairMove(handleLocalCrosshairMove);
    el.addEventListener('mouseleave', handleMouseLeave);

    const unsubscribeRemote = subscribeSyncedCrosshair(crosshairSyncScope, (evt) => {
      if (evt.sourceId === sourceId || !syncCrosshairRef.current) return;
      isApplyingRemoteCrosshairRef.current = true;
      try {
        if (evt.time === null) {
          chart.clearCrosshairPosition();
        } else {
          const matched = findSyncedCandleAtTime(effectiveCandlesRef.current, evt.time);
          if (matched) {
            chart.setCrosshairPosition(matched.close, matched.time as UTCTimestamp, cs);
          } else {
            chart.clearCrosshairPosition();
          }
        }
      } catch {
        // ignore if series is temporarily empty
      } finally {
        isApplyingRemoteCrosshairRef.current = false;
      }
    });

    return () => {
      unsubscribeRemote();
      el.removeEventListener('mouseleave', handleMouseLeave);
      try {
        chart.unsubscribeCrosshairMove(handleLocalCrosshairMove);
      } catch {
        // ignore
      }
    };
  }, [crosshairSyncScope, pane.index]);

  useEffect(() => {
    if (!syncCrosshair && chartRef.current) {
      try {
        chartRef.current.clearCrosshairPosition();
      } catch {
        // ignore
      }
    }
  }, [syncCrosshair]);

  // Update theme & candle colors live
  useEffect(() => {
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const vs = volumeSeriesRef.current;
    if (!chart || !cs || !vs) return;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0D121D' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontSize: compactDensity === 'ultra' ? 9 : 10,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(226, 232, 240, 0.7)' },
        horzLines: { color: isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(226, 232, 240, 0.7)' },
      },
      rightPriceScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.1, bottom: pane.showVolume ? 0.22 : 0.1 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        secondsVisible: pane.timeframe.endsWith('s'),
      },
    });

    cs.applyOptions({
      upColor: style.candleUpColor,
      downColor: style.candleDownColor,
      wickUpColor: style.wickUpColor,
      wickDownColor: style.wickDownColor,
      borderVisible: false,
    });

    vs.applyOptions({ visible: pane.showVolume });
  }, [
    isDark,
    compactDensity,
    pane.showVolume,
    pane.timeframe,
    style.candleUpColor,
    style.candleDownColor,
    style.wickUpColor,
    style.wickDownColor,
  ]);

  // Feed candles & volume into series (uses fast incremental update for live ticks so pan/zoom never stutters)
  const lastFittedKeyRef = useRef<string>('');
  const lastSeriesMetaRef = useRef<{
    pairKey: string;
    firstTime: number;
    count: number;
    lastTime: number;
    volUp: string;
    volDown: string;
    isReplay: boolean;
  } | null>(null);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    const vs = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!cs || !vs || !chart) return;

    if (effectiveCandles.length === 0) {
      cs.setData([]);
      vs.setData([]);
      lastSeriesMetaRef.current = null;
      return;
    }

    const firstTime = effectiveCandles[0].time;
    const lastBar = effectiveCandles[effectiveCandles.length - 1];
    const isReplay = Boolean(useCandleOverride && activeOverride?.isReplay);
    const prevMeta = lastSeriesMetaRef.current;

    const canIncrementalUpdate =
      prevMeta !== null &&
      prevMeta.pairKey === pairKey &&
      prevMeta.firstTime === firstTime &&
      prevMeta.volUp === style.volumeUpColor &&
      prevMeta.volDown === style.volumeDownColor &&
      prevMeta.isReplay === isReplay &&
      effectiveCandles.length >= prevMeta.count &&
      effectiveCandles.length <= prevMeta.count + 2 &&
      lastBar.time >= prevMeta.lastTime;

    if (canIncrementalUpdate) {
      const startIdx = Math.max(0, prevMeta.count - 1);
      let ok = true;
      for (let i = startIdx; i < effectiveCandles.length; i++) {
        const c = effectiveCandles[i];
        try {
          cs.update({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          });
          vs.update({
            time: c.time as UTCTimestamp,
            value: c.volume,
            color: c.close >= c.open ? `${style.volumeUpColor}66` : `${style.volumeDownColor}66`,
          });
        } catch {
          ok = false;
          break;
        }
      }
      if (ok) {
        lastSeriesMetaRef.current = {
          pairKey,
          firstTime,
          count: effectiveCandles.length,
          lastTime: lastBar.time,
          volUp: style.volumeUpColor,
          volDown: style.volumeDownColor,
          isReplay,
        };
        setViewportTick((t) => t + 1);
        return;
      }
    }

    const lastPrice = lastBar.close;
    const precision =
      pane.pair.priceDecimals ??
      (lastPrice >= 1000 ? 2 : lastPrice >= 1 ? 3 : lastPrice >= 0.01 ? 5 : 7);
    const minMove = Number((10 ** -precision).toFixed(precision));
    cs.applyOptions({
      priceFormat: { type: 'price', precision, minMove },
    });

    const cData: CandlestickData<Time>[] = effectiveCandles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    const vData: HistogramData<Time>[] = effectiveCandles.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? `${style.volumeUpColor}66` : `${style.volumeDownColor}66`,
    }));

    cs.setData(cData);
    vs.setData(vData);
    lastSeriesMetaRef.current = {
      pairKey,
      firstTime,
      count: effectiveCandles.length,
      lastTime: lastBar.time,
      volUp: style.volumeUpColor,
      volDown: style.volumeDownColor,
      isReplay,
    };

    const fitKey = `${pairKey}:ready`;
    if (lastFittedKeyRef.current !== fitKey) {
      lastFittedKeyRef.current = fitKey;
      const visibleBars = compactDensity === 'ultra' ? 45 : compactDensity === 'compact' ? 65 : 95;
      const len = effectiveCandles.length;
      if (len > visibleBars) {
        chart.timeScale().setVisibleLogicalRange({ from: len - visibleBars, to: len + 3 });
      } else {
        chart.timeScale().fitContent();
      }
    }
    setViewportTick((t) => t + 1);
  }, [
    effectiveCandles,
    pairKey,
    pane.pair.priceDecimals,
    style.volumeUpColor,
    style.volumeDownColor,
    compactDensity,
    useCandleOverride,
    activeOverride?.isReplay,
  ]);

  // Apply live SSE tick when using candle override (eco mode active tile)
  useEffect(() => {
    if (!useCandleOverride || !activeOverride?.latestTick) return;
    const cs = candleSeriesRef.current;
    const vs = volumeSeriesRef.current;
    if (!cs || !vs || effectiveCandles.length === 0) return;
    const tick = activeOverride.latestTick;
    const lastTime = effectiveCandles[effectiveCandles.length - 1]?.time ?? 0;
    if (tick.time < lastTime) return;
    try {
      cs.update({
        time: tick.time as UTCTimestamp,
        open: tick.open,
        high: tick.high,
        low: tick.low,
        close: tick.close,
      });
      vs.update({
        time: tick.time as UTCTimestamp,
        value: tick.volume,
        color: tick.close >= tick.open ? `${style.volumeUpColor}66` : `${style.volumeDownColor}66`,
      });
    } catch {
      // ignore out-of-order live tick
    }
  }, [useCandleOverride, activeOverride?.latestTick, effectiveCandles, style.volumeUpColor, style.volumeDownColor]);

  // Respond to fitSignal ONLY when explicitly incremented while this tile is already active
  const prevActiveFitRef = useRef<{ wasActive: boolean; sig: number }>({
    wasActive: isActive,
    sig: activeOverride?.fitSignal ?? 0,
  });
  useEffect(() => {
    const sig = activeOverride?.fitSignal ?? 0;
    const prev = prevActiveFitRef.current;
    prevActiveFitRef.current = { wasActive: isActive, sig };
    if (!isActive || !prev.wasActive || sig <= 0 || sig === prev.sig || !chartRef.current) return;
    chartRef.current.timeScale().fitContent();
    setViewportTick((t) => t + 1);
  }, [isActive, activeOverride?.fitSignal]);

  // Apply strategy overlay plots
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    for (const s of plotSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    plotSeriesRef.current = [];

    if (!pane.showIndicators || effectiveCandles.length === 0 || effectivePlots.length === 0) return;
    const overlayPlots = effectivePlots.filter((p) => p.isOverlay !== false).slice(0, 6);
    const fullLen = useStrategyOverride
      ? (activeOverride?.candles?.length ?? effectiveCandles.length)
      : fullLocalCandles.length;
    const startOffset = Math.max(0, fullLen - effectiveCandles.length);

    for (const pl of overlayPlots) {
      const ls = chart.addSeries(LineSeries, {
        color: pl.color || '#38BDF8',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      const data: LineData<Time>[] = [];
      const vals = pl.values;
      const valOffset = vals.length >= fullLen ? startOffset : Math.max(0, vals.length - effectiveCandles.length);
      for (let i = 0; i < effectiveCandles.length; i++) {
        const v = vals[valOffset + i];
        if (typeof v === 'number' && Number.isFinite(v)) {
          data.push({ time: effectiveCandles[i].time as UTCTimestamp, value: v });
        }
      }
      ls.setData(data);
      plotSeriesRef.current.push(ls);
    }
  }, [pane.showIndicators, effectivePlots, effectiveCandles, fullLocalCandles.length, useStrategyOverride, activeOverride?.candles]);

  // Apply signal markers
  useEffect(() => {
    const plugin = markersPluginRef.current;
    if (!plugin) return;

    if (!pane.showMarkers || effectiveCandles.length === 0 || effectiveMarkers.length === 0) {
      plugin.setMarkers([]);
      return;
    }

    const minTime = effectiveCandles[0].time;
    const maxTime = effectiveCandles[effectiveCandles.length - 1].time;
    const filtered: SeriesMarker<Time>[] = [];

    for (let i = 0; i < effectiveMarkers.length; i++) {
      const m = effectiveMarkers[i];
      if (m.time < minTime || m.time > maxTime) continue;
      const isSkipped = Boolean(m.alertSkipped || m.kind === 'alertSkipped');
      const kind: ChartMarkerKind = isSkipped
        ? 'alertSkipped'
        : m.kind ??
          (m.shape === 'arrowUp'
            ? 'longEntry'
            : m.shape === 'arrowDown'
            ? 'shortEntry'
            : m.text.toUpperCase().includes('TSL')
            ? 'trailingStop'
            : m.text.toUpperCase().includes('TP')
            ? 'takeProfit'
            : m.text.toUpperCase().includes('SL')
            ? 'stopLoss'
            : 'signalExit');
      const resolved = resolveTileMarkerStyle(style, kind, m.shape);
      const compactText =
        compactDensity === 'ultra'
          ? isSkipped
            ? `${m.text.split(' ')[0]} Skip`
            : m.text.split(' ')[0]
          : m.text;
      filtered.push({
        time: m.time as UTCTimestamp,
        position: m.position,
        color: resolved.color,
        shape: resolved.shape,
        text: compactText,
        size: compactDensity === 'ultra' ? 0.65 : 0.8,
      });
    }
    filtered.sort((a, b) => Number(a.time) - Number(b.time));
    plugin.setMarkers(filtered);
  }, [pane.showMarkers, effectiveMarkers, effectiveCandles, style, compactDensity]);

  // Detect any brand-new live entry or exit signal on this tile (excluding alertSkipped signals) and blink a thin border until clicked
  const [hasUnreadSignalFlash, setHasUnreadSignalFlash] = useState(false);
  const signalContextKey = useMemo(
    () => `${pairKey}::${pane.appliedScript}::${JSON.stringify(pane.settings)}`,
    [pairKey, pane.appliedScript, pane.settings]
  );
  const latestSignalSnapshot = useMemo(() => {
    const activeMarkers = effectiveMarkers.filter(
      (m) => !m.alertSkipped && m.kind !== 'alertSkipped'
    );
    if (activeMarkers.length === 0) {
      return { maxTime: 0, sig: '' };
    }
    let maxTime = -Infinity;
    for (let i = 0; i < activeMarkers.length; i++) {
      if (activeMarkers[i].time > maxTime) maxTime = activeMarkers[i].time;
    }
    const atMax: string[] = [];
    for (let i = 0; i < activeMarkers.length; i++) {
      const m = activeMarkers[i];
      if (m.time === maxTime) {
        const cleanText = m.text.replace(/^#\d+\s*/, '').trim();
        atMax.push(`${m.kind ?? m.shape}:${m.position}:${cleanText}`);
      }
    }
    atMax.sort();
    return { maxTime, sig: `${maxTime}|${atMax.join(',')}` };
  }, [effectiveMarkers]);

  const signalBaselineRef = useRef<{
    contextKey: string;
    initialized: boolean;
    lastMaxTime: number;
    lastSig: string;
  }>({
    contextKey: '',
    initialized: false,
    lastMaxTime: 0,
    lastSig: '',
  });

  useEffect(() => {
    if (!signalBorderAlert) {
      setHasUnreadSignalFlash(false);
    }
  }, [signalBorderAlert]);

  useEffect(() => {
    const base = signalBaselineRef.current;
    if (base.contextKey !== signalContextKey) {
      signalBaselineRef.current = {
        contextKey: signalContextKey,
        initialized: false,
        lastMaxTime: 0,
        lastSig: '',
      };
      setHasUnreadSignalFlash(false);
    }

    if (effectiveLoading || effectiveCandles.length < 30 || (useCandleOverride && activeOverride?.isReplay)) {
      return;
    }

    const currentBase = signalBaselineRef.current;
    if (!currentBase.initialized) {
      signalBaselineRef.current = {
        contextKey: signalContextKey,
        initialized: true,
        lastMaxTime: latestSignalSnapshot.maxTime,
        lastSig: latestSignalSnapshot.sig,
      };
      return;
    }

    if (!latestSignalSnapshot.sig || latestSignalSnapshot.sig === currentBase.lastSig) {
      return;
    }

    const recentIdx = Math.max(0, effectiveCandles.length - 2);
    const recentBarTime = effectiveCandles[recentIdx]?.time ?? 0;
    const isFreshLiveSignal =
      latestSignalSnapshot.maxTime >= currentBase.lastMaxTime &&
      latestSignalSnapshot.maxTime >= recentBarTime;

    signalBaselineRef.current = {
      contextKey: signalContextKey,
      initialized: true,
      lastMaxTime: Math.max(currentBase.lastMaxTime, latestSignalSnapshot.maxTime),
      lastSig: latestSignalSnapshot.sig,
    };

    if (isFreshLiveSignal && signalBorderAlert) {
      setHasUnreadSignalFlash(true);
    }
  }, [
    signalContextKey,
    latestSignalSnapshot,
    effectiveCandles,
    effectiveLoading,
    signalBorderAlert,
    useCandleOverride,
    activeOverride?.isReplay,
  ]);

  const signalFlashDuration =
    signalBorderSpeed === 'slow' ? '2.2s' : signalBorderSpeed === 'fast' ? '0.7s' : '1.25s';

  // Header live price & countdown
  const lastCandle = useCandleOverride
    ? (activeOverride?.latestTick ?? effectiveCandles[effectiveCandles.length - 1] ?? null)
    : (localLatestTick ?? effectiveCandles[effectiveCandles.length - 1] ?? null);
  const prevCandle = effectiveCandles.length >= 2 ? effectiveCandles[effectiveCandles.length - 2] : null;
  const priceChangePct =
    lastCandle && prevCandle && prevCandle.close > 0
      ? ((lastCandle.close - prevCandle.close) / prevCandle.close) * 100
      : 0;

  const [countdownText, setCountdownText] = useState('');
  useEffect(() => {
    const secPerBar = getIntervalSeconds(pane.timeframe);
    const update = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const rem = Math.max(0, secPerBar - (nowSec % secPerBar));
      const h = Math.floor(rem / 3600);
      const m = Math.floor((rem % 3600) / 60);
      const s = rem % 60;
      const mm = String(m).padStart(2, '0');
      const ss = String(s).padStart(2, '0');
      setCountdownText(h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [pane.timeframe]);

  // Trailing stop fine ticks overlay coordinates
  const trailingTicks = useMemo(() => {
    void viewportTick;
    if (!style.showTrailingExitTicks || !pane.showMarkers || effectiveTrailingExits.length === 0) return [];
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !cs || !el || effectiveCandles.length === 0) return [];

    const totalW = el.clientWidth;
    const totalH = el.clientHeight;
    if (totalW <= 0 || totalH <= 0) return [];

    const rightAxisW = chart.priceScale('right').width() || 56;
    const timeAxisH = chart.timeScale().height() || 24;
    const plotW = Math.max(0, totalW - rightAxisW);
    const plotH = Math.max(0, totalH - timeAxisH);
    const barSpacing = chart.timeScale().options().barSpacing || 6;
    const halfW = Math.max(2.5, Math.min(barSpacing * 0.44, 12));

    const minT = effectiveCandles[0].time;
    const maxT = effectiveCandles[effectiveCandles.length - 1].time;
    const out: Array<{ key: string; x: number; y: number; halfW: number; plotW: number; plotH: number }> = [];

    for (let i = 0; i < effectiveTrailingExits.length; i++) {
      const ex = effectiveTrailingExits[i];
      if (ex.time < minT || ex.time > maxT) continue;
      const rx = chart.timeScale().timeToCoordinate(ex.time as UTCTimestamp);
      const ry = cs.priceToCoordinate(ex.price);
      if (rx === null || ry === null) continue;
      const x = Number(rx);
      const y = Number(ry);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < -halfW || x > plotW + halfW || y < 2 || y > plotH - 2) continue;
      out.push({ key: `${ex.id}-${ex.time}`, x, y, halfW, plotW, plotH });
    }
    return out;
  }, [viewportTick, style.showTrailingExitTicks, pane.showMarkers, effectiveTrailingExits, effectiveCandles]);

  const metrics = effectiveBacktest?.metrics;
  const pnlPct = metrics ? metrics.netProfitPct : null;
  const tradesCount = metrics ? metrics.totalTrades : 0;

  return (
    <div
      onMouseDownCapture={() => {
        if (hasUnreadSignalFlash) setHasUnreadSignalFlash(false);
      }}
      onMouseDown={() => {
        if (!isActive) onSelect(pane.index);
      }}
      className={`group relative flex flex-col overflow-hidden bg-white dark:bg-[#0D121D] border transition-colors ${
        isActive
          ? 'border-blue-500 ring-2 ring-blue-500/35 z-[2]'
          : 'border-slate-200 dark:border-[#1E2636] hover:border-blue-400/60 dark:hover:border-blue-500/50 cursor-pointer'
      }`}
    >
      {/* Compact Pane Header Bar */}
      <div
        className={`flex items-center justify-between gap-1.5 px-2 py-1 border-b shrink-0 select-none ${
          isActive
            ? 'bg-blue-500/12 dark:bg-blue-500/15 border-blue-500/30'
            : 'bg-slate-50/90 dark:bg-[#101624] border-slate-200/80 dark:border-[#1E2636]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            dir="ltr"
            className={`font-mono-num tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
              isActive
                ? 'bg-blue-600 text-white'
                : 'bg-slate-200 dark:bg-[#1E2636] text-slate-600 dark:text-slate-300'
            }`}
          >
            #{pane.index + 1}
          </span>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onChangePair(pane.index);
            }}
            title="انتخاب و تغییر نماد این چارت"
            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate cursor-pointer"
          >
            <span dir="ltr" className="truncate">
              {pane.pair.displayPair}
            </span>
          </button>

          <span
            dir="ltr"
            className="font-mono-num text-[10px] font-semibold text-slate-500 dark:text-slate-400 shrink-0"
          >
            {pane.timeframe}
          </span>

          {lastCandle && (
            <span
              dir="ltr"
              className={`font-mono-num tabular-nums text-[10px] font-semibold shrink-0 ${
                priceChangePct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatAssetPrice(lastCandle.close)}
            </span>
          )}

          {compactDensity !== 'ultra' && countdownText && (
            <span
              dir="ltr"
              className="hidden sm:inline font-mono-num tabular-nums text-[9px] text-slate-400 dark:text-slate-500 shrink-0"
            >
              {countdownText}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {pnlPct !== null && tradesCount > 0 && (
            <span
              dir="ltr"
              title={`بازده استراتژی روی این چارت (${tradesCount} معامله)`}
              className={`font-mono-num tabular-nums text-[10px] font-semibold whitespace-nowrap ${
                pnlPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {pnlPct >= 0 ? '+' : ''}
              {pnlPct.toFixed(1)}%
              {compactDensity !== 'ultra' && (
                <span className="text-slate-400 dark:text-slate-500 font-normal"> · {tradesCount}</span>
              )}
            </span>
          )}

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onChangePair(pane.index);
            }}
            title="تغییر نماد این چارت"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-[#1E2636] transition-colors cursor-pointer"
          >
            <Search className="w-3 h-3" />
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onMaximize(pane.index);
            }}
            title="بزرگ‌نمایی این چارت به نمای کامل (با ابزار رسم)"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-[#1E2636] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Chart Canvas Area */}
      <div
        style={customHeightPx ? { height: `${customHeightPx}px` } : undefined}
        className={`relative w-full ${customHeightPx ? '' : heightClass}`}
      >
        <div ref={containerRef} className="w-full h-full" />

        {/* Trailing Stop Exact Exit Ticks SVG */}
        {trailingTicks.length > 0 && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-[5]"
          >
            {trailingTicks.map((pt) => (
              <g key={pt.key}>
                <line
                  x1={pt.x - pt.halfW}
                  y1={pt.y}
                  x2={pt.x + pt.halfW}
                  y2={pt.y}
                  stroke={isDark ? 'rgba(9,13,22,0.85)' : 'rgba(255,255,255,0.9)'}
                  strokeWidth={style.trailingExitTickWidth + 2}
                  strokeLinecap="round"
                />
                <line
                  x1={pt.x - pt.halfW}
                  y1={pt.y}
                  x2={pt.x + pt.halfW}
                  y2={pt.y}
                  stroke={style.trailingExitTickColor}
                  strokeWidth={style.trailingExitTickWidth}
                  strokeDasharray={style.trailingExitTickStyle === 'dashed' ? '3 2' : undefined}
                  strokeLinecap="round"
                />
              </g>
            ))}
          </svg>
        )}

        {/* Loading overlay */}
        {effectiveLoading && effectiveCandles.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70 dark:bg-[#0D121D]/75">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-500" />
              <span>بارگذاری...</span>
            </div>
          </div>
        )}

        {/* Error overlay */}
        {effectiveError && effectiveCandles.length === 0 && !effectiveLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-white/80 dark:bg-[#0D121D]/85 p-2 text-center">
            <span className="text-[11px] text-rose-600 dark:text-rose-400 truncate max-w-full">
              {effectiveError}
            </span>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setReloadNonce((n) => n + 1);
              }}
              className="px-2 py-0.5 text-[10px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              تلاش مجدد
            </button>
          </div>
        )}
      </div>

      {/* Thin blinking signal border around the tile until clicked */}
      {signalBorderAlert && hasUnreadSignalFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[20] multi-chart-signal-flash-border"
          style={
            {
              border: `2px solid ${signalBorderColor}`,
              boxShadow: `inset 0 0 8px ${signalBorderColor}55`,
              '--signal-flash-duration': signalFlashDuration,
            } as CSSProperties
          }
        />
      )}
    </div>
  );
}
