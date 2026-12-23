import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type Logical,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  BellPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Eye,
  EyeOff,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Scissors,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  findSyncedCandleAtTime,
  publishSyncedCrosshair,
  subscribeSyncedCrosshair,
} from '../lib/multiChartCrosshairSync';
import type {
  Candle,
  ChartMarker,
  ChartMarkerKind,
  LiveRiskLevels,
  PlotLine,
  TrailingStopExitPoint,
} from '../types/market';
import type { ChartDrawing, DrawingTool } from '../types/drawings';
import type { PriceAlert } from '../lib/priceAlerts';
import {
  DEFAULT_CHART_STYLE,
  hexToRgba,
  type ChartStyleConfig,
} from '../lib/chartStylePrefs';
import { formatAssetPrice, getChartPriceFormat } from '../lib/format';
import type { LiveOpenOrder, LivePosition } from '../lib/realtimeTrading';
import {
  computeTechnicalIndicators,
  type ActiveIndicatorConfig,
} from '../lib/technicalIndicators';
import { ChartDrawingToolbar } from './ChartDrawingToolbar';
import { ChartDrawingOverlay } from './ChartDrawingOverlay';

const MAX_RENDER_WINDOW = 25_000;

export interface SyncProgress {
  loaded: number;
  target: number;
  pct: number;
  source: string;
  fromCache: boolean;
}

export interface RemoteChartWindow {
  totalCount: number;
  windowOffset: number;
  windowSize: number;
  isPaging: boolean;
  onShiftOffset: (nextOffset: number) => void;
}

export interface BarReplayControl {
  active: boolean;
  mode: 'picking' | 'paused' | 'playing';
  currentIndex: number;
  totalBars: number;
  speed: number;
  currentBarTime: number | null;
  onPickStartMode: () => void;
  onSelectBarTime: (unixSec: number) => void;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onStepBack: () => void;
  onChangeSpeed: (speed: number) => void;
  onSeekIndex: (nextIndex: number) => void;
  onExitReplay: () => void;
}

interface EthChartProps {
  pairId?: string;
  storageScopeKey?: string;
  pairLabel: string;
  candles: Candle[];
  latestTick: Candle | null;
  plots: PlotLine[];
  markers: ChartMarker[];
  liveRiskLevels?: LiveRiskLevels | null;
  showVolume: boolean;
  showIndicators: boolean;
  showMarkers: boolean;
  isDark: boolean;
  isLoading: boolean;
  syncProgress: SyncProgress | null;
  error: string | null;
  fitSignal: number;
  focusTime: number | null;
  focusNonce?: number;
  onRetry: () => void;
  serverDrawings?: ChartDrawing[] | null;
  onPersistDrawings?: (pairKey: string, nextDrawings: ChartDrawing[]) => void;
  isGuestLocked?: boolean;
  remoteWindow?: RemoteChartWindow | null;
  activeIndicators?: ActiveIndicatorConfig[];
  onToggleIndicatorVisible?: (id: string) => void;
  onEditIndicator?: (id: string) => void;
  onEditIndicatorPine?: (id: string) => void;
  onRemoveIndicator?: (id: string) => void;
  onToggleStrategyOverlays?: () => void;
  priceAlerts?: PriceAlert[];
  onQuickCreateAlert?: (price: number) => void;
  replayControl?: BarReplayControl | null;
  selectedTimezone?: string;
  showForexSessions?: boolean;
  timeframe?: string;
  chartStyle?: ChartStyleConfig;
  trailingStopExits?: TrailingStopExitPoint[];
  customHeightClass?: string;
  customHeightPx?: number;
  livePositions?: LivePosition[];
  liveOpenOrders?: LiveOpenOrder[];
  showTradeLines?: boolean;
  tradeOverlay?: ReactNode;
  bidPrice?: number | null;
  askPrice?: number | null;
  showBidAsk?: boolean;
  crosshairSyncScope?: string;
  crosshairSyncSourceId?: string;
  syncCrosshair?: boolean;
}

interface HoverOhlc {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  changePct: number;
}

function formatPrice(v: number): string {
  return formatAssetPrice(v);
}

function formatVol(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return v.toFixed(2);
}

type SessionKey = 'sydney' | 'tokyo' | 'london' | 'newYork';

interface MarketSessionDef {
  key: SessionKey;
  label: string;
  startUtcHour: number;
  endUtcHour: number;
  /** Offset in seconds relative to UTC midnight of a calendar day */
  startOffsetSec: number;
  endOffsetSec: number;
  rowIdx: number;
}

const MARKET_SESSIONS: MarketSessionDef[] = [
  {
    key: 'sydney',
    label: 'سیدنی',
    startUtcHour: 22,
    endUtcHour: 7,
    startOffsetSec: -2 * 3600,
    endOffsetSec: 7 * 3600,
    rowIdx: 0,
  },
  {
    key: 'tokyo',
    label: 'توکیو',
    startUtcHour: 0,
    endUtcHour: 9,
    startOffsetSec: 0,
    endOffsetSec: 9 * 3600,
    rowIdx: 1,
  },
  {
    key: 'london',
    label: 'لندن',
    startUtcHour: 8,
    endUtcHour: 16.5,
    startOffsetSec: 8 * 3600,
    endOffsetSec: 16.5 * 3600,
    rowIdx: 2,
  },
  {
    key: 'newYork',
    label: 'نیویورک',
    startUtcHour: 13,
    endUtcHour: 21,
    startOffsetSec: 13 * 3600,
    endOffsetSec: 21 * 3600,
    rowIdx: 3,
  },
];

const DEFAULT_SESSION_COLORS: Record<SessionKey, string> = {
  sydney: '#10B981',
  tokyo: '#3B82F6',
  london: '#F59E0B',
  newYork: '#8B5CF6',
};

const SESSION_PREFS_STORAGE_KEY = 'ethlab_market_sessions_prefs_v1';

function buildTabScopedKey(baseKey: string, scopeKey: string): string {
  if (!scopeKey || !scopeKey.includes('__')) return baseKey;
  const safe = scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160);
  return `${baseKey}_${safe}`;
}

function loadSessionPrefs(storageKey: string): {
  colors: Record<SessionKey, string>;
  enabled: Record<SessionKey, boolean>;
} {
  const fallback = {
    colors: { ...DEFAULT_SESSION_COLORS },
    enabled: { sydney: true, tokyo: true, london: true, newYork: true },
  };
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      colors: {
        sydney: typeof parsed?.colors?.sydney === 'string' ? parsed.colors.sydney : fallback.colors.sydney,
        tokyo: typeof parsed?.colors?.tokyo === 'string' ? parsed.colors.tokyo : fallback.colors.tokyo,
        london: typeof parsed?.colors?.london === 'string' ? parsed.colors.london : fallback.colors.london,
        newYork: typeof parsed?.colors?.newYork === 'string' ? parsed.colors.newYork : fallback.colors.newYork,
      },
      enabled: {
        sydney: parsed?.enabled?.sydney !== false,
        tokyo: parsed?.enabled?.tokyo !== false,
        london: parsed?.enabled?.london !== false,
        newYork: parsed?.enabled?.newYork !== false,
      },
    };
  } catch {
    return fallback;
  }
}

function getEffectiveTimeZone(timezone: string): string | undefined {
  if (!timezone || timezone === 'local') return undefined;
  return timezone;
}

function formatChartTime(unixSec: number, timezone: string): string {
  const d = new Date(unixSec * 1000);
  const tz = getEffectiveTimeZone(timezone);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatLiveClock(ms: number, timezone: string): string {
  const d = new Date(ms);
  const tz = getEffectiveTimeZone(timezone);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 19);
  }
}

function getLocalHourFraction(ms: number, timezone: string): number {
  const d = new Date(ms);
  const tz = getEffectiveTimeZone(timezone);
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    }).formatToParts(d);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h + m / 60;
  } catch {
    return d.getUTCHours() + d.getUTCMinutes() / 60;
  }
}

function formatUtcHourInTimezone(utcHour: number, timezone: string): string {
  const norm = ((utcHour % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.round((norm - h) * 60);
  const now = new Date();
  const ref = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m, 0));
  const tz = getEffectiveTimeZone(timezone);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(tz ? { timeZone: tz } : {}),
    }).format(ref);
  } catch {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

function createTimezoneFormatters(timezone: string, includeSeconds = false) {
  const tz = getEffectiveTimeZone(timezone);
  const makeFmt = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { ...options, ...(tz ? { timeZone: tz } : {}) });
    } catch {
      return new Intl.DateTimeFormat('en-GB', options);
    }
  };
  const fmtFull = makeFmt({
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' as const } : {}),
    hour12: false,
  });
  const fmtYear = makeFmt({ year: 'numeric' });
  const fmtMonth = makeFmt({ month: 'short' });
  const fmtDay = makeFmt({ day: '2-digit', month: 'short' });
  const fmtTime = makeFmt({ hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtTimeSec = makeFmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  const toDate = (time: Time): Date | null => {
    if (typeof time === 'number') return new Date(time * 1000);
    if (typeof time === 'string') return new Date(time);
    if (time && typeof time === 'object' && 'year' in time) {
      return new Date(Date.UTC(time.year, time.month - 1, time.day));
    }
    return null;
  };

  const timeFormatter = (time: Time): string => {
    const d = toDate(time);
    return d ? fmtFull.format(d) : '';
  };

  const tickMarkFormatter = (time: Time, tickMarkType: TickMarkType): string => {
    const d = toDate(time);
    if (!d) return '';
    switch (tickMarkType) {
      case TickMarkType.Year:
        return fmtYear.format(d);
      case TickMarkType.Month:
        return fmtMonth.format(d);
      case TickMarkType.DayOfMonth:
        return fmtDay.format(d);
      case TickMarkType.Time:
        return fmtTime.format(d);
      case TickMarkType.TimeWithSeconds:
        return fmtTimeSec.format(d);
      default:
        return fmtTime.format(d);
    }
  };

  return { timeFormatter, tickMarkFormatter };
}

function getBarStepSec(candles: Candle[]): number {
  if (candles.length < 2) return 900;
  const sampleCount = Math.min(25, candles.length - 1);
  const diffs: number[] = [];
  for (let i = candles.length - sampleCount; i < candles.length; i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 900;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 900;
}

const TIMEFRAME_TO_SEC: Record<string, number> = {
  '1s': 1,
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
  '45s': 45,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

function formatCandleCountdown(remSec: number): string {
  const safe = Math.max(0, Math.floor(remSec));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const p2 = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${p2(hours)}:${p2(mins)}:${p2(secs)}`;
  }
  if (hours > 0) {
    return `${p2(hours)}:${p2(mins)}:${p2(secs)}`;
  }
  return `${p2(mins)}:${p2(secs)}`;
}

function timeToLogical(time: number, candles: Candle[], stepSec: number): number {
  const n = candles.length;
  if (n === 0) return 0;
  if (time <= candles[0].time) {
    return (time - candles[0].time) / stepSec;
  }
  if (time >= candles[n - 1].time) {
    return n - 1 + (time - candles[n - 1].time) / stepSec;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo].time;
  const t1 = candles[hi].time;
  const span = t1 - t0;
  return span > 0 ? lo + (time - t0) / span : lo;
}

function logicalToTime(logical: number, candles: Candle[], stepSec: number): number {
  const n = candles.length;
  if (n === 0) return Math.floor(Date.now() / 1000);
  if (logical <= 0) {
    return candles[0].time + logical * stepSec;
  }
  if (logical >= n - 1) {
    return candles[n - 1].time + (logical - (n - 1)) * stepSec;
  }
  const lo = Math.floor(logical);
  const hi = Math.min(n - 1, lo + 1);
  const frac = logical - lo;
  return candles[lo].time + frac * (candles[hi].time - candles[lo].time);
}

function buildDrawingsStorageKey(scopeKey: string, pairId: string): string {
  const safeScope = scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160) || 'guest';
  const safePair = pairId.replace(/[^a-zA-Z0-9_:\-]/g, '_').slice(0, 120) || 'default';
  return `ethlab_drawings_v1_${safeScope}_${safePair}`;
}

export function EthChart({
  pairId,
  storageScopeKey = 'guest',
  pairLabel,
  candles,
  latestTick,
  plots,
  markers,
  liveRiskLevels = null,
  showVolume,
  showIndicators,
  showMarkers,
  isDark,
  isLoading,
  syncProgress,
  error,
  fitSignal,
  focusTime,
  focusNonce = 0,
  onRetry,
  serverDrawings = null,
  onPersistDrawings,
  isGuestLocked = false,
  remoteWindow = null,
  activeIndicators = [],
  onToggleIndicatorVisible,
  onEditIndicator,
  onEditIndicatorPine,
  onRemoveIndicator,
  onToggleStrategyOverlays,
  priceAlerts = [],
  onQuickCreateAlert,
  replayControl = null,
  selectedTimezone = 'local',
  showForexSessions = false,
  timeframe,
  chartStyle = DEFAULT_CHART_STYLE,
  trailingStopExits = [],
  customHeightClass,
  customHeightPx,
  livePositions = [],
  liveOpenOrders = [],
  showTradeLines = true,
  tradeOverlay = null,
  bidPrice = null,
  askPrice = null,
  showBidAsk = false,
  crosshairSyncScope,
  crosshairSyncSourceId,
  syncCrosshair = true,
}: EthChartProps) {
  const activeStyle = chartStyle ?? DEFAULT_CHART_STYLE;
  const activeStyleRef = useRef<ChartStyleConfig>(activeStyle);
  activeStyleRef.current = activeStyle;
  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());
  const chartOuterBoxRef = useRef<HTMLDivElement | null>(null);
  const chartHeightStorageKey = useMemo(
    () => buildTabScopedKey('ethlab_chart_height_px_v1', storageScopeKey),
    [storageScopeKey]
  );
  const sessionPrefsStorageKey = useMemo(
    () => buildTabScopedKey(SESSION_PREFS_STORAGE_KEY, storageScopeKey),
    [storageScopeKey]
  );
  const [userChartHeightPx, setUserChartHeightPx] = useState<number | null>(() => {
    try {
      const saved = Number(window.localStorage.getItem(chartHeightStorageKey));
      if (Number.isFinite(saved) && saved >= 280 && saved <= 1400) {
        return Math.round(saved);
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [isResizingHeight, setIsResizingHeight] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setLiveNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeSessions = useMemo(() => {
    const date = new Date(liveNowMs);
    const utcHour = date.getUTCHours() + date.getUTCMinutes() / 60;
    return {
      sydney: utcHour >= 22 || utcHour < 7,
      tokyo: utcHour >= 0 && utcHour < 9,
      london: utcHour >= 8 && utcHour < 16.5,
      newYork: utcHour >= 13 && utcHour < 21,
    };
  }, [liveNowMs]);

  const sessionLocalRanges = useMemo(() => {
    const map: Record<SessionKey, { open: string; close: string; startFrac: number; endFrac: number }> = {
      sydney: { open: '', close: '', startFrac: 0, endFrac: 0 },
      tokyo: { open: '', close: '', startFrac: 0, endFrac: 0 },
      london: { open: '', close: '', startFrac: 0, endFrac: 0 },
      newYork: { open: '', close: '', startFrac: 0, endFrac: 0 },
    };
    const now = new Date();
    const y = now.getUTCFullYear();
    const mo = now.getUTCMonth();
    const da = now.getUTCDate();
    for (const s of MARKET_SESSIONS) {
      const open = formatUtcHourInTimezone(s.startUtcHour, selectedTimezone);
      const close = formatUtcHourInTimezone(s.endUtcHour, selectedTimezone);
      const sH = Math.floor(s.startUtcHour);
      const sM = Math.round((s.startUtcHour - sH) * 60);
      const eH = Math.floor(s.endUtcHour);
      const eM = Math.round((s.endUtcHour - eH) * 60);
      const startFrac = getLocalHourFraction(Date.UTC(y, mo, da, sH, sM, 0), selectedTimezone);
      const endFrac = getLocalHourFraction(Date.UTC(y, mo, da, eH, eM, 0), selectedTimezone);
      map[s.key] = { open, close, startFrac, endFrac };
    }
    return map;
  }, [selectedTimezone]);

  const viewportWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram', Time> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const overlaySeriesRef = useRef<ISeriesApi<'Line', Time>[]>([]);
  const techSeriesRef = useRef<ISeriesApi<'Line' | 'Histogram', Time>[]>([]);
  const alertPriceLinesRef = useRef<IPriceLine[]>([]);
  const riskPriceLinesRef = useRef<IPriceLine[]>([]);
  const tradePriceLinesRef = useRef<IPriceLine[]>([]);
  const bidAskPriceLinesRef = useRef<IPriceLine[]>([]);
  const candleMapRef = useRef<Map<number, Candle>>(new Map());
  const timeToIndexRef = useRef<Map<number, number>>(new Map());
  const lastRenderedTimeRef = useRef<number | null>(null);
  const lastDatasetHeadRef = useRef<{ firstTime: number; count: number; isReplay: boolean } | null>(null);
  const replayControlRef = useRef<BarReplayControl | null>(replayControl);
  replayControlRef.current = replayControl;
  const rafTickRef = useRef<number | null>(null);
  const focusCandlesRef = useRef<Candle[]>(candles);
  focusCandlesRef.current = candles;
  const focusWindowRef = useRef<{ isWindowed: boolean; winStart: number; winEnd: number; visibleLen: number }>({
    isWindowed: false,
    winStart: 0,
    winEnd: 0,
    visibleLen: 0,
  });
  const focusBannerTimerRef = useRef<number | null>(null);
  const [focusedCandleBanner, setFocusedCandleBanner] = useState<{ time: number; price: number } | null>(null);
  const initialSessionPrefs = useMemo(() => loadSessionPrefs(sessionPrefsStorageKey), [sessionPrefsStorageKey]);
  const [sessionColors, setSessionColors] = useState<Record<SessionKey, string>>(initialSessionPrefs.colors);
  const [enabledSessions, setEnabledSessions] = useState<Record<SessionKey, boolean>>(initialSessionPrefs.enabled);
  const [showSessionSettings, setShowSessionSettings] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        sessionPrefsStorageKey,
        JSON.stringify({ colors: sessionColors, enabled: enabledSessions })
      );
    } catch {
      // ignore storage errors
    }
  }, [sessionPrefsStorageKey, sessionColors, enabledSessions]);

  const [chartInstance, setChartInstance] = useState<IChartApi | null>(null);
  const [candleSeriesInstance, setCandleSeriesInstance] = useState<ISeriesApi<'Candlestick', Time> | null>(null);
  const [viewportTick, setViewportTick] = useState(0);

  // TradingView Drawing Tools state
  const drawingsStorageKey = useMemo(
    () => buildDrawingsStorageKey(storageScopeKey, pairId || pairLabel),
    [storageScopeKey, pairId, pairLabel]
  );
  const [activeTool, setActiveTool] = useState<DrawingTool>('select');
  const [activeColor, setActiveColor] = useState<string>('#3B82F6');
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(false);
  const [stayInDrawingMode, setStayInDrawingMode] = useState<boolean>(false);
  const [drawingsHidden, setDrawingsHidden] = useState<boolean>(false);
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [undoStack, setUndoStack] = useState<ChartDrawing[][]>([]);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const hydratedDrawingsKeyRef = useRef<string | null>(null);
  const lastServerDrawingsJsonRef = useRef<string>('');

  const [hoverOhlc, setHoverOhlc] = useState<HoverOhlc | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPriceAxis, setHoverPriceAxis] = useState<{
    y: number;
    price: number;
    rightOffset: number;
  } | null>(null);
  const [indicatorsLegendCollapsed, setIndicatorsLegendCollapsed] = useState<boolean>(false);
  const [hiddenStrategyPlots, setHiddenStrategyPlots] = useState<Record<string, boolean>>({});
  // Window end index (exclusive) when candles.length > MAX_RENDER_WINDOW
  const [windowEnd, setWindowEnd] = useState<number>(candles.length);

  // Compute all active built-in technical indicators in O(N)
  const computedIndicators = useMemo(
    () => computeTechnicalIndicators(candles, activeIndicators),
    [candles, activeIndicators]
  );

  // Map candle timestamp -> index for O(1) hover readout on active indicators
  useEffect(() => {
    const idxMap = new Map<number, number>();
    for (let i = 0; i < candles.length; i++) {
      idxMap.set(candles[i].time, i);
    }
    timeToIndexRef.current = idxMap;
  }, [candles]);

  const activePaneCount = useMemo(() => {
    return computedIndicators.filter(
      (ind) => (ind.placementOverride ?? ind.definition.placement) === 'pane' && ind.config.visible
    ).length;
  }, [computedIndicators]);

  const scheduleViewportTick = useCallback(() => {
    if (rafTickRef.current !== null) return;
    rafTickRef.current = window.requestAnimationFrame(() => {
      rafTickRef.current = null;
      setViewportTick((t) => (t + 1) % 1_000_000);
    });
  }, []);

  // Load persisted drawings whenever active pair or Gmail account changes
  useEffect(() => {
    hydratedDrawingsKeyRef.current = null;
    lastServerDrawingsJsonRef.current = '';
    setSelectedDrawingId(null);
    setUndoStack([]);
    try {
      const raw = localStorage.getItem(drawingsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setDrawings(parsed as ChartDrawing[]);
        } else {
          setDrawings([]);
        }
      } else {
        setDrawings([]);
      }
    } catch {
      setDrawings([]);
    }
    hydratedDrawingsKeyRef.current = drawingsStorageKey;
  }, [drawingsStorageKey]);

  // Hydrate server-saved drawings for this pair when signed into a server Gmail account
  useEffect(() => {
    if (serverDrawings === null || hydratedDrawingsKeyRef.current !== drawingsStorageKey) return;
    const serialized = JSON.stringify(serverDrawings.slice(-200));
    lastServerDrawingsJsonRef.current = serialized;
    setDrawings((prev) => {
      if (JSON.stringify(prev.slice(-200)) === serialized) return prev;
      return serverDrawings.slice(-200);
    });
    try {
      localStorage.setItem(drawingsStorageKey, serialized);
    } catch {
      // ignore
    }
  }, [serverDrawings, drawingsStorageKey]);

  // Persist drawings automatically per pair & per Gmail account (local + optional server sync)
  useEffect(() => {
    if (hydratedDrawingsKeyRef.current !== drawingsStorageKey) return;
    const trimmed = drawings.slice(-200);
    const serialized = JSON.stringify(trimmed);
    try {
      localStorage.setItem(drawingsStorageKey, serialized);
    } catch {
      // ignore storage quota errors
    }

    if (!onPersistDrawings) return;
    if (serialized === lastServerDrawingsJsonRef.current) return;

    const targetPairKey = pairId || pairLabel;
    const timer = window.setTimeout(() => {
      lastServerDrawingsJsonRef.current = serialized;
      onPersistDrawings(targetPairKey, trimmed);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [drawings, drawingsStorageKey, onPersistDrawings, pairId, pairLabel]);

  const pushUndo = useCallback((snapshot: ChartDrawing[]) => {
    setUndoStack((prev) => [...prev.slice(-29), snapshot]);
  }, []);

  const handleAddDrawing = useCallback(
    (drawing: ChartDrawing) => {
      setDrawings((prev) => {
        pushUndo(prev);
        return [...prev, drawing];
      });
    },
    [pushUndo]
  );

  const handleUpdateDrawing = useCallback(
    (id: string, updater: (prev: ChartDrawing) => ChartDrawing, commitHistory = false) => {
      setDrawings((prev) => {
        if (commitHistory) pushUndo(prev);
        return prev.map((d) => (d.id === id ? updater(d) : d));
      });
    },
    [pushUndo]
  );

  const handleDeleteDrawing = useCallback(
    (id: string) => {
      setDrawings((prev) => {
        pushUndo(prev);
        return prev.filter((d) => d.id !== id);
      });
      setSelectedDrawingId((cur) => (cur === id ? null : cur));
    },
    [pushUndo]
  );

  const handleDuplicateDrawing = useCallback(
    (id: string) => {
      setDrawings((prev) => {
        const src = prev.find((d) => d.id === id);
        if (!src) return prev;
        pushUndo(prev);
        const dupId = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const copy: ChartDrawing = {
          ...src,
          id: dupId,
          points: src.points.map((p) => ({
            time: p.time,
            price: p.price * 1.004,
          })),
        };
        setSelectedDrawingId(dupId);
        return [...prev, copy];
      });
    },
    [pushUndo]
  );

  const handleUndoDrawing = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setDrawings(last);
      setSelectedDrawingId(null);
      return prev.slice(0, -1);
    });
  }, []);

  const handleClearAllDrawings = useCallback(() => {
    setDrawings((prev) => {
      if (prev.length === 0) return prev;
      pushUndo(prev);
      return [];
    });
    setSelectedDrawingId(null);
  }, [pushUndo]);

  useEffect(() => {
    if (isGuestLocked) {
      setActiveTool('select');
      setSelectedDrawingId(null);
    }
  }, [isGuestLocked]);

  // Keyboard shortcuts: Esc cancels tool/selection, Delete removes selected drawing, Ctrl+Z undoes
  useEffect(() => {
    if (isGuestLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditingText) return;

      if (e.key === 'Escape') {
        if (activeTool !== 'select') {
          setActiveTool('select');
        } else if (selectedDrawingId) {
          setSelectedDrawingId(null);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId) {
        e.preventDefault();
        handleDeleteDrawing(selectedDrawingId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndoDrawing();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGuestLocked, activeTool, selectedDrawingId, handleDeleteDrawing, handleUndoDrawing, undoStack.length]);

  // Reset window to the latest live edge whenever the dataset changes
  useEffect(() => {
    setWindowEnd(candles.length);
  }, [candles]);

  const isWindowed = candles.length > MAX_RENDER_WINDOW;
  const clampedEnd = Math.min(candles.length, Math.max(Math.min(candles.length, MAX_RENDER_WINDOW), windowEnd));
  const winStart = isWindowed ? Math.max(0, clampedEnd - MAX_RENDER_WINDOW) : 0;
  const winEnd = isWindowed ? clampedEnd : candles.length;
  const isAtLiveEdge = winEnd >= candles.length;

  const visibleCandles = useMemo(() => {
    if (!isWindowed) return candles;
    return candles.slice(winStart, winEnd);
  }, [candles, isWindowed, winStart, winEnd]);

  // Initialize chart instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialTzFormatters = createTimezoneFormatters(selectedTimezone);
    const chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight || 460,
      localization: {
        locale: 'en-GB',
        timeFormatter: initialTzFormatters.timeFormatter,
      },
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0D121D' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
        panes: {
          enableResize: true,
          separatorColor: isDark ? '#1E2636' : '#E2E8F0',
          separatorHoverColor: isDark ? 'rgba(59, 130, 246, 0.35)' : 'rgba(59, 130, 246, 0.25)',
        },
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.06)' },
        horzLines: { color: isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.25)',
          labelBackgroundColor: isDark ? '#1E293B' : '#334155',
        },
        horzLine: {
          color: isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.25)',
          labelBackgroundColor: isDark ? '#1E293B' : '#334155',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        tickMarkFormatter: initialTzFormatters.tickMarkFormatter,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#F43F5E',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#F43F5E',
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });

    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersPluginRef.current = markersPlugin;
    setChartInstance(chart);
    setCandleSeriesInstance(candleSeries);

    const onVisibleRangeChange = () => scheduleViewportTick();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleRangeChange);

    const onChartClick = (param: { time?: Time }) => {
      const rc = replayControlRef.current;
      if (rc?.active && rc.mode === 'picking' && typeof param.time === 'number') {
        rc.onSelectBarTime(param.time);
        return;
      }
      setSelectedDrawingId(null);
    };
    chart.subscribeClick(onChartClick);

    const onPointerDragRefresh = (ev: PointerEvent) => {
      if (ev.buttons > 0) scheduleViewportTick();
    };
    const onWheelRefresh = () => scheduleViewportTick();
    el.addEventListener('pointermove', onPointerDragRefresh);
    el.addEventListener('wheel', onWheelRefresh, { passive: true });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverOhlc(null);
        setHoverTime(null);
        return;
      }
      setHoverTime(param.time);
      const c = candleMapRef.current.get(param.time);
      if (c) {
        const changePct = c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0;
        setHoverOhlc({
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
          changePct,
        });
      }
    });

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          scheduleViewportTick();
        }
      }
    });
    observer.observe(el);

    return () => {
      el.removeEventListener('pointermove', onPointerDragRefresh);
      el.removeEventListener('wheel', onWheelRefresh);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleRangeChange);
      chart.unsubscribeClick(onChartClick);
      if (rafTickRef.current !== null) {
        window.cancelAnimationFrame(rafTickRef.current);
        rafTickRef.current = null;
      }
      observer.disconnect();
      markersPlugin.detach();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      markersPluginRef.current = null;
      overlaySeriesRef.current = [];
      techSeriesRef.current = [];
      setChartInstance(null);
      setCandleSeriesInstance(null);
    };
  }, [scheduleViewportTick]);

  // Synchronize TradingView-style crosshair with other multi-chart panes when mounted inside a multi-chart grid
  const syncCrosshairRef = useRef<boolean>(syncCrosshair);
  syncCrosshairRef.current = syncCrosshair;
  const isApplyingRemoteCrosshairRef = useRef<boolean>(false);
  const lastPublishedCrosshairTimeRef = useRef<number | null>(null);

  useEffect(() => {
    const chart = chartRef.current;
    const cs = candleSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !cs || !el || !crosshairSyncScope) return;

    const sourceId = crosshairSyncSourceId || 'eth-main';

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
          const list = focusCandlesRef.current;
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
          const matched = findSyncedCandleAtTime(focusCandlesRef.current, evt.time);
          if (matched) {
            chart.setCrosshairPosition(matched.close, matched.time as UTCTimestamp, cs);
          } else {
            chart.clearCrosshairPosition();
          }
        }
      } catch {
        // ignore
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
  }, [crosshairSyncScope, crosshairSyncSourceId, chartInstance, candleSeriesInstance]);

  useEffect(() => {
    if (!syncCrosshair && chartRef.current) {
      try {
        chartRef.current.clearCrosshairPosition();
      } catch {
        // ignore
      }
    }
  }, [syncCrosshair]);

  // Update theme & user custom chart appearance without recreating chart
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart) return;
    const bgColor = activeStyle.useCustomBg
      ? activeStyle.backgroundColor
      : isDark
        ? '#0D121D'
        : '#FFFFFF';
    const gridRgba = hexToRgba(activeStyle.gridColor, activeStyle.gridOpacity);
    const crosshairRgba = hexToRgba(activeStyle.crosshairColor, isDark ? 0.45 : 0.35);

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor: isDark ? '#94A3B8' : '#475569',
        panes: {
          enableResize: true,
          separatorColor: isDark ? '#1E2636' : '#E2E8F0',
          separatorHoverColor: isDark ? 'rgba(59, 130, 246, 0.35)' : 'rgba(59, 130, 246, 0.25)',
        },
      },
      grid: {
        vertLines: { color: gridRgba },
        horzLines: { color: gridRgba },
      },
      crosshair: {
        vertLine: {
          color: crosshairRgba,
          labelBackgroundColor: isDark ? '#1E293B' : '#334155',
        },
        horzLine: {
          color: crosshairRgba,
          labelBackgroundColor: isDark ? '#1E293B' : '#334155',
        },
      },
      rightPriceScale: { borderColor: isDark ? '#1E2636' : '#E2E8F0' },
      timeScale: { borderColor: isDark ? '#1E2636' : '#E2E8F0' },
    });

    if (candleSeries) {
      candleSeries.applyOptions({
        upColor: activeStyle.candleUpColor,
        downColor: activeStyle.candleDownColor,
        wickUpColor: activeStyle.wickUpColor,
        wickDownColor: activeStyle.wickDownColor,
        borderVisible: activeStyle.candleBorderVisible,
        borderUpColor: activeStyle.borderUpColor,
        borderDownColor: activeStyle.borderDownColor,
      });
    }
  }, [isDark, activeStyle, candleSeriesInstance]);

  // Update chart X-axis clock, seconds visibility & crosshair time formatter whenever timezone or timeframe changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const isSubMin = Boolean(timeframe && timeframe.endsWith('s'));
    const { timeFormatter, tickMarkFormatter } = createTimezoneFormatters(selectedTimezone, isSubMin);
    chart.applyOptions({
      localization: {
        locale: 'en-GB',
        timeFormatter,
      },
      timeScale: {
        secondsVisible: isSubMin,
        tickMarkFormatter,
      },
    });
    scheduleViewportTick();
  }, [selectedTimezone, timeframe, scheduleViewportTick]);

  // Populate active window candles & volume (incremental updates preserve user zoom & keep live volume smooth)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !volumeSeries || !chart) return;

    if (visibleCandles.length === 0) {
      lastRenderedTimeRef.current = null;
      lastDatasetHeadRef.current = null;
      candleMapRef.current = new Map();
      candleSeries.setData([]);
      volumeSeries.setData([]);
      return;
    }

    const map = new Map<number, Candle>();
    const candleData: CandlestickData<Time>[] = [];
    const volData: HistogramData<Time>[] = [];
    let prevTime = -Infinity;

    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (!Number.isFinite(c.time) || !Number.isFinite(c.close) || c.time <= prevTime) continue;
      prevTime = c.time;
      map.set(c.time, c);
      const t = c.time as UTCTimestamp;
      candleData.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close });
      const st = activeStyleRef.current;
      volData.push({
        time: t,
        value: Number.isFinite(c.volume) ? c.volume : 0,
        color:
          c.close >= c.open
            ? hexToRgba(st.volumeUpColor, st.volumeOpacity)
            : hexToRgba(st.volumeDownColor, st.volumeOpacity),
      });
    }

    if (candleData.length === 0) {
      lastRenderedTimeRef.current = null;
      lastDatasetHeadRef.current = null;
      return;
    }

    const firstTime = Number(candleData[0].time);
    const prevHead = lastDatasetHeadRef.current;
    const isReplayActiveNow = Boolean(replayControlRef.current?.active);
    const deltaLen = prevHead ? candleData.length - prevHead.count : 9999;

    // Fast path: live tick or Bar Replay +1/+2 forward step on the same dataset
    if (
      prevHead &&
      prevHead.firstTime === firstTime &&
      prevHead.isReplay === isReplayActiveNow &&
      deltaLen >= 0 &&
      deltaLen <= 2 &&
      lastRenderedTimeRef.current !== null
    ) {
      candleMapRef.current = map;
      const startUpdateIdx = Math.max(0, candleData.length - (deltaLen + 1));
      let updatedOk = true;
      for (let i = startUpdateIdx; i < candleData.length; i++) {
        const barTimeNum = Number(candleData[i].time);
        if (barTimeNum < lastRenderedTimeRef.current) {
          updatedOk = false;
          break;
        }
        try {
          candleSeries.update(candleData[i]);
          volumeSeries.update(volData[i]);
          lastRenderedTimeRef.current = barTimeNum;
        } catch {
          updatedOk = false;
          break;
        }
      }

      if (updatedOk) {
        lastDatasetHeadRef.current = { firstTime, count: candleData.length, isReplay: isReplayActiveNow };
        // In Bar Replay forward step, gently keep the leading candle in view if it approaches the right edge
        if (isReplayActiveNow && deltaLen > 0) {
          const range = chart.timeScale().getVisibleLogicalRange();
          if (range && candleData.length > range.to - 4) {
            const span = Math.max(20, range.to - range.from);
            chart.timeScale().setVisibleLogicalRange({
              from: candleData.length + 6 - span,
              to: candleData.length + 6,
            });
          }
        }
        scheduleViewportTick();
        return;
      }
    }

    const samplePrice = visibleCandles[visibleCandles.length - 1]?.close ?? 100;
    const priceFormat = getChartPriceFormat(samplePrice);
    candleSeries.applyOptions({ priceFormat });

    const prevLogicalRange =
      prevHead && prevHead.firstTime === firstTime && isReplayActiveNow
        ? chart.timeScale().getVisibleLogicalRange()
        : null;

    candleMapRef.current = map;
    lastRenderedTimeRef.current = prevTime;
    lastDatasetHeadRef.current = { firstTime, count: candleData.length, isReplay: isReplayActiveNow };
    candleSeries.setData(candleData);
    volumeSeries.setData(volData);

    if (prevLogicalRange && isReplayActiveNow) {
      const span = Math.max(25, prevLogicalRange.to - prevLogicalRange.from);
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(-5, candleData.length + 6 - span),
        to: candleData.length + 6,
      });
    } else if (candleData.length > 150) {
      chart.timeScale().setVisibleLogicalRange({ from: candleData.length - 140, to: candleData.length + 6 });
    } else {
      chart.timeScale().fitContent();
    }
    scheduleViewportTick();
  }, [visibleCandles, scheduleViewportTick]);

  // Live tick update (only when viewing the live edge and tick is not older than last rendered candle!)
  useEffect(() => {
    if (isLoading || !isAtLiveEdge || !latestTick || !candleSeriesRef.current || !volumeSeriesRef.current) return;
    if (candleMapRef.current.size === 0 || lastRenderedTimeRef.current === null) return;
    if (
      !Number.isFinite(latestTick.time) ||
      !Number.isFinite(latestTick.open) ||
      !Number.isFinite(latestTick.high) ||
      !Number.isFinite(latestTick.low) ||
      !Number.isFinite(latestTick.close)
    ) {
      return;
    }
    if (latestTick.time < lastRenderedTimeRef.current) return;

    const t = latestTick.time as UTCTimestamp;
    try {
      candleMapRef.current.set(latestTick.time, latestTick);
      candleSeriesRef.current.update({
        time: t,
        open: latestTick.open,
        high: latestTick.high,
        low: latestTick.low,
        close: latestTick.close,
      });
      const st = activeStyleRef.current;
      volumeSeriesRef.current.update({
        time: t,
        value: Number.isFinite(latestTick.volume) ? latestTick.volume : 0,
        color:
          latestTick.close >= latestTick.open
            ? hexToRgba(st.volumeUpColor, st.volumeOpacity)
            : hexToRgba(st.volumeDownColor, st.volumeOpacity),
      });
      lastRenderedTimeRef.current = latestTick.time;
    } catch {
      // Ignore out-of-order tick race during pair/timeframe transitions
    }
  }, [latestTick, isAtLiveEdge, isLoading]);

  // Repaint volume bar colors instantly when user changes volume colors in style menu
  useEffect(() => {
    const volumeSeries = volumeSeriesRef.current;
    if (!volumeSeries || visibleCandles.length === 0) return;
    const upCol = hexToRgba(activeStyle.volumeUpColor, activeStyle.volumeOpacity);
    const downCol = hexToRgba(activeStyle.volumeDownColor, activeStyle.volumeOpacity);
    const volData: HistogramData<Time>[] = [];
    let prevTime = -Infinity;
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (!Number.isFinite(c.time) || !Number.isFinite(c.close) || c.time <= prevTime) continue;
      prevTime = c.time;
      volData.push({
        time: c.time as UTCTimestamp,
        value: Number.isFinite(c.volume) ? c.volume : 0,
        color: c.close >= c.open ? upCol : downCol,
      });
    }
    if (volData.length > 0) {
      volumeSeries.setData(volData);
    }
  }, [activeStyle.volumeUpColor, activeStyle.volumeDownColor, activeStyle.volumeOpacity, visibleCandles]);

  // Toggle volume visibility
  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: showVolume });
  }, [showVolume]);

  // Update strategy indicator overlay lines strictly for [winStart, winEnd)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    for (const s of overlaySeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // already removed
      }
    }
    overlaySeriesRef.current = [];

    if (!showIndicators || candles.length === 0) return;

    const samplePrice = candles[candles.length - 1]?.close ?? 100;
    const priceFormat = getChartPriceFormat(samplePrice);
    const overlayPlots = plots.filter(
      (p) => p.isOverlay && p.values.length === candles.length && !hiddenStrategyPlots[p.title]
    );
    for (const p of overlayPlots) {
      const resolvedStyle =
        p.lineStyle === 'dashed'
          ? LineStyle.Dashed
          : p.lineStyle === 'dotted'
            ? LineStyle.Dotted
            : LineStyle.Solid;
      const resolvedWidth = (p.lineWidth ?? 2) as 1 | 2 | 3 | 4;
      const line = chart.addSeries(LineSeries, {
        color: p.color,
        lineWidth: resolvedWidth,
        lineStyle: resolvedStyle,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
        priceFormat,
      });

      const lineData: LineData<Time>[] = [];
      for (let i = winStart; i < winEnd; i++) {
        const v = p.values[i];
        if (v === v && Number.isFinite(v) && Math.abs(v) <= 9e13) {
          lineData.push({ time: candles[i].time as UTCTimestamp, value: v });
        }
      }
      line.setData(lineData);
      overlaySeriesRef.current.push(line);
    }
  }, [plots, showIndicators, hiddenStrategyPlots, candles, winStart, winEnd]);

  // Render built-in technical indicators (overlays on pane 0 + dedicated oscillator sub-panes)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Clean up previous technical indicator series and extra panes
    for (const s of techSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // already removed
      }
    }
    techSeriesRef.current = [];

    try {
      const existingPanes = chart.panes();
      for (let i = existingPanes.length - 1; i >= 1; i--) {
        chart.removePane(i);
      }
    } catch {
      // ignore pane cleanup errors during unmount
    }

    if (candles.length === 0 || computedIndicators.length === 0) {
      try {
        chart.panes()[0]?.setStretchFactor(1);
      } catch {
        // ignore
      }
      return;
    }

    const samplePrice = candles[candles.length - 1]?.close ?? 100;
    const overlayPriceFormat = getChartPriceFormat(samplePrice);

    const resolveLineStyle = (style?: 'solid' | 'dashed' | 'dotted'): LineStyle => {
      if (style === 'dashed') return LineStyle.Dashed;
      if (style === 'dotted') return LineStyle.Dotted;
      return LineStyle.Solid;
    };

    const visibleInds = computedIndicators.filter((ind) => ind.config.visible);
    const hasSubPanes = visibleInds.some(
      (ind) => (ind.placementOverride ?? ind.definition.placement) === 'pane'
    );

    if (hasSubPanes) {
      try {
        chart.panes()[0]?.setStretchFactor(3.8);
      } catch {
        // ignore
      }
    } else {
      try {
        chart.panes()[0]?.setStretchFactor(1);
      } catch {
        // ignore
      }
    }

    for (const ind of visibleInds) {
      const isPane = (ind.placementOverride ?? ind.definition.placement) === 'pane';
      const activeRefLines = ind.customReferenceLines ?? ind.definition.referenceLines;
      let targetPaneIdx = 0;

      if (isPane) {
        const subPane = chart.addPane();
        subPane.setStretchFactor(1);
        targetPaneIdx = subPane.paneIndex();
      }

      const precision = ind.definition.precision ?? 2;
      const panePriceFormat =
        ind.definition.id === 'obv'
          ? ({ type: 'volume' } as const)
          : ({
              type: 'price',
              precision,
              minMove: Math.pow(10, -precision),
            } as const);

      let refLinesAttached = false;

      for (const s of ind.series) {
        if (s.seriesType === 'histogram') {
          const histSeries = chart.addSeries(
            HistogramSeries,
            {
              color: s.color,
              priceLineVisible: false,
              lastValueVisible: true,
              priceFormat: isPane ? panePriceFormat : overlayPriceFormat,
            },
            targetPaneIdx
          );

          const histData: HistogramData<Time>[] = [];
          for (let i = winStart; i < winEnd; i++) {
            const v = s.values[i];
            if (v === v && Number.isFinite(v) && Math.abs(v) <= 9e13) {
              histData.push({
                time: candles[i].time as UTCTimestamp,
                value: v,
                color: s.barColors?.[i] ?? s.color,
              });
            }
          }
          histSeries.setData(histData);

          if (isPane && !refLinesAttached && activeRefLines?.length) {
            for (const rl of activeRefLines) {
              histSeries.createPriceLine({
                price: rl.value,
                color: rl.color,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: Boolean(rl.label),
                title: rl.label ?? '',
              });
            }
            refLinesAttached = true;
          }

          techSeriesRef.current.push(histSeries);
        } else {
          const isDots = s.seriesType === 'dots';
          const lineSeries = chart.addSeries(
            LineSeries,
            {
              color: s.color,
              lineWidth: s.lineWidth ?? 2,
              lineStyle: resolveLineStyle(s.lineStyle),
              lineVisible: !isDots,
              pointMarkersVisible: isDots,
              pointMarkersRadius: isDots ? 2 : undefined,
              priceLineVisible: false,
              lastValueVisible: !isDots,
              crosshairMarkerVisible: true,
              priceFormat: isPane ? panePriceFormat : overlayPriceFormat,
            },
            targetPaneIdx
          );

          const lineData: LineData<Time>[] = [];
          for (let i = winStart; i < winEnd; i++) {
            const v = s.values[i];
            if (v === v && Number.isFinite(v) && Math.abs(v) <= 9e13) {
              const barColor = s.barColors?.[i];
              if (barColor) {
                lineData.push({
                  time: candles[i].time as UTCTimestamp,
                  value: v,
                  color: barColor,
                });
              } else {
                lineData.push({
                  time: candles[i].time as UTCTimestamp,
                  value: v,
                });
              }
            }
          }
          lineSeries.setData(lineData);

          if (isPane && !refLinesAttached && activeRefLines?.length) {
            for (const rl of activeRefLines) {
              lineSeries.createPriceLine({
                price: rl.value,
                color: rl.color,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: Boolean(rl.label),
                title: rl.label ?? '',
              });
            }
            refLinesAttached = true;
          }

          techSeriesRef.current.push(lineSeries);
        }
      }
    }

    scheduleViewportTick();
  }, [computedIndicators, candles, winStart, winEnd, scheduleViewportTick]);

  // Render active horizontal price alert lines on the main candlestick series
  useEffect(() => {
    const series = candleSeriesInstance;
    if (!series) return;

    for (const line of alertPriceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // series may already be detached
      }
    }
    alertPriceLinesRef.current = [];

    const activeAlerts = priceAlerts.filter(
      (a) =>
        a.active &&
        (a.kind === 'price' || !a.kind) &&
        Number.isFinite(a.targetPrice) &&
        a.targetPrice > 0
    );

    for (const alert of activeAlerts) {
      try {
        const line = series.createPriceLine({
          price: alert.targetPrice,
          color: alert.condition === 'crossing_up' ? '#10B981' : alert.condition === 'crossing_down' ? '#F43F5E' : '#F59E0B',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'هشدار',
        });
        alertPriceLinesRef.current.push(line);
      } catch {
        // ignore invalid price line
      }
    }

    return () => {
      for (const line of alertPriceLinesRef.current) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore on unmount
        }
      }
      alertPriceLinesRef.current = [];
    };
  }, [candleSeriesInstance, priceAlerts]);

  // Render live open-position Entry, Fixed SL, Trailing Stop, and Take Profit horizontal price lines
  useEffect(() => {
    const series = candleSeriesInstance;
    if (!series) return;

    for (const line of riskPriceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // series may already be detached
      }
    }
    riskPriceLinesRef.current = [];

    if (liveRiskLevels) {
      const specs: Array<{
        price: number | null;
        color: string;
        title: string;
        lineStyle: LineStyle;
        lineWidth: 1 | 2;
      }> = [
        {
          price: liveRiskLevels.entryPrice,
          color:
            liveRiskLevels.direction === 'long'
              ? activeStyle.riskEntryLongColor
              : activeStyle.riskEntryShortColor,
          title: liveRiskLevels.direction === 'long' ? 'Entry Long' : 'Entry Short',
          lineStyle: LineStyle.Dotted,
          lineWidth: 1,
        },
        {
          price: liveRiskLevels.fixedStopPrice,
          color: activeStyle.riskSlColor,
          title: 'SL',
          lineStyle: LineStyle.Dashed,
          lineWidth: 2,
        },
        {
          price: liveRiskLevels.trailingStopPrice,
          color: activeStyle.riskTrailColor,
          title: `Trail (${(liveRiskLevels.trailingType ?? 'percent').toUpperCase()})`,
          lineStyle: LineStyle.Solid,
          lineWidth: 2,
        },
        {
          price: liveRiskLevels.takeProfitPrice,
          color: activeStyle.riskTpColor,
          title: 'TP',
          lineStyle: LineStyle.Dashed,
          lineWidth: 2,
        },
      ];

      for (const spec of specs) {
        if (spec.price !== null && Number.isFinite(spec.price) && spec.price > 0) {
          try {
            const line = series.createPriceLine({
              price: spec.price,
              color: spec.color,
              lineWidth: spec.lineWidth,
              lineStyle: spec.lineStyle,
              axisLabelVisible: true,
              title: spec.title,
            });
            riskPriceLinesRef.current.push(line);
          } catch {
            // ignore invalid price line
          }
        }
      }
    }

    return () => {
      for (const line of riskPriceLinesRef.current) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore on unmount
        }
      }
      riskPriceLinesRef.current = [];
    };
  }, [
    candleSeriesInstance,
    liveRiskLevels,
    activeStyle.riskEntryLongColor,
    activeStyle.riskEntryShortColor,
    activeStyle.riskSlColor,
    activeStyle.riskTrailColor,
    activeStyle.riskTpColor,
  ]);

  // Render live manual positions & pending limit orders horizontal price lines on chart
  useEffect(() => {
    const series = candleSeriesInstance;
    if (!series) return;

    for (const line of tradePriceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // series may already be detached
      }
    }
    tradePriceLinesRef.current = [];

    if (showTradeLines) {
      for (const pos of livePositions) {
        if (Number.isFinite(pos.entryPrice) && pos.entryPrice > 0) {
          try {
            const modeTag = pos.marketMode === 'futures' ? `${pos.leverage}x` : 'SPOT';
            const line = series.createPriceLine({
              price: pos.entryPrice,
              color: pos.side === 'long' ? '#10B981' : '#F43F5E',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: true,
              title: `${pos.side === 'long' ? 'LONG' : 'SHORT'} ${modeTag}`,
            });
            tradePriceLinesRef.current.push(line);
          } catch {
            // ignore invalid price line
          }
        }
        if (
          pos.marketMode === 'futures' &&
          pos.liquidationPrice &&
          Number.isFinite(pos.liquidationPrice) &&
          pos.liquidationPrice > 0
        ) {
          try {
            const liqLine = series.createPriceLine({
              price: pos.liquidationPrice,
              color: '#F59E0B',
              lineWidth: 1,
              lineStyle: LineStyle.Dotted,
              axisLabelVisible: true,
              title: 'LIQ',
            });
            tradePriceLinesRef.current.push(liqLine);
          } catch {
            // ignore invalid price line
          }
        }
      }

      for (const ord of liveOpenOrders) {
        if (Number.isFinite(ord.limitPrice) && ord.limitPrice > 0) {
          try {
            const modeTag = ord.marketMode === 'futures' ? ` ${ord.leverage}x` : '';
            const line = series.createPriceLine({
              price: ord.limitPrice,
              color: ord.side === 'long' ? '#38BDF8' : '#FB7185',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: `LIMIT ${ord.side === 'long' ? 'BUY' : 'SELL'}${modeTag}`,
            });
            tradePriceLinesRef.current.push(line);
          } catch {
            // ignore invalid price line
          }
        }
      }
    }

    return () => {
      for (const line of tradePriceLinesRef.current) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore on unmount
        }
      }
      tradePriceLinesRef.current = [];
    };
  }, [candleSeriesInstance, livePositions, liveOpenOrders, showTradeLines]);

  // Render live Bid / Ask horizontal lines (visual-only, CEX & Forex; hidden during Bar Replay)
  const isReplayActive = Boolean(replayControl?.active);
  useEffect(() => {
    const series = candleSeriesInstance;
    if (!series) return;

    for (const line of bidAskPriceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // series may already be detached
      }
    }
    bidAskPriceLinesRef.current = [];

    if (showBidAsk && !isReplayActive) {
      const specs: Array<{ price: number | null; color: string; title: string }> = [
        {
          price: typeof askPrice === 'number' && Number.isFinite(askPrice) && askPrice > 0 ? askPrice : null,
          color: '#F43F5E',
          title: 'Ask',
        },
        {
          price: typeof bidPrice === 'number' && Number.isFinite(bidPrice) && bidPrice > 0 ? bidPrice : null,
          color: '#10B981',
          title: 'Bid',
        },
      ];
      for (const spec of specs) {
        if (spec.price === null) continue;
        try {
          const line = series.createPriceLine({
            price: spec.price,
            color: spec.color,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: spec.title,
          });
          bidAskPriceLinesRef.current.push(line);
        } catch {
          // ignore invalid price line
        }
      }
    }

    return () => {
      for (const line of bidAskPriceLinesRef.current) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore on unmount
        }
      }
      bidAskPriceLinesRef.current = [];
    };
  }, [candleSeriesInstance, showBidAsk, isReplayActive, bidPrice, askPrice]);

  // Update Buy/Sell strategy markers strictly within visible window using user's custom colors & shapes
  useEffect(() => {
    const plugin = markersPluginRef.current;
    if (!plugin) return;

    if (!showMarkers || markers.length === 0 || visibleCandles.length === 0) {
      plugin.setMarkers([]);
      return;
    }

    const inferKind = (m: ChartMarker): ChartMarkerKind => {
      if (m.alertSkipped || m.kind === 'alertSkipped') return 'alertSkipped';
      if (m.kind) return m.kind;
      if (m.shape === 'arrowUp') return 'longEntry';
      if (m.shape === 'arrowDown') return 'shortEntry';
      const txt = m.text.toUpperCase();
      if (txt.includes('LIQ')) return 'liquidation';
      if (txt.includes('TSL') || txt.includes('TRAIL')) return 'trailingStop';
      if (txt.includes('TP')) return 'takeProfit';
      if (txt.includes('SL')) return 'stopLoss';
      return 'signalExit';
    };

    const resolveVisual = (
      kind: ChartMarkerKind,
      fallbackShape: SeriesMarker<Time>['shape']
    ): { color: string; shape: SeriesMarker<Time>['shape'] } => {
      switch (kind) {
        case 'longEntry':
          return { color: activeStyle.longEntryColor, shape: activeStyle.longEntryShape };
        case 'shortEntry':
          return { color: activeStyle.shortEntryColor, shape: activeStyle.shortEntryShape };
        case 'trailingStop':
          return { color: activeStyle.tslExitColor, shape: activeStyle.tslExitShape };
        case 'takeProfit':
          return { color: activeStyle.tpExitColor, shape: activeStyle.tpExitShape };
        case 'stopLoss':
          return { color: activeStyle.slExitColor, shape: activeStyle.slExitShape };
        case 'liquidation':
          return { color: '#EF4444', shape: 'square' };
        case 'alertSkipped':
          return { color: '#A78BFA', shape: fallbackShape };
        case 'signalExit':
        default:
          return { color: activeStyle.signalExitColor, shape: activeStyle.signalExitShape };
      }
    };

    const minTime = visibleCandles[0].time;
    const maxTime = visibleCandles[visibleCandles.length - 1].time;
    const formatted: SeriesMarker<Time>[] = [];

    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      if (m.time >= minTime && m.time <= maxTime) {
        const vis = resolveVisual(inferKind(m), m.shape);
        formatted.push({
          time: m.time as UTCTimestamp,
          position: m.position,
          color: vis.color,
          shape: vis.shape,
          text: m.text,
          size: activeStyle.markerSize,
        });
      }
    }
    plugin.setMarkers(formatted);
  }, [markers, showMarkers, visibleCandles, activeStyle]);

  // Fit content trigger
  useEffect(() => {
    if (fitSignal > 0 && chartRef.current) {
      chartRef.current.timeScale().fitContent();
    }
  }, [fitSignal]);

  // Keep latest window metadata in ref so focus jumps never re-trigger on live SSE ticks
  focusWindowRef.current = {
    isWindowed,
    winStart,
    winEnd,
    visibleLen: visibleCandles.length,
  };

  // Focus specific trade or equity-curve timestamp across ALL 300,000 candles (shifts window if needed!)
  useEffect(() => {
    const list = focusCandlesRef.current;
    if (!focusTime || list.length === 0) return;

    let globalIdx = list.findIndex((c) => c.time >= focusTime);
    if (globalIdx === -1) {
      globalIdx = list.length - 1;
    } else if (
      globalIdx > 0 &&
      Math.abs(list[globalIdx - 1].time - focusTime) < Math.abs(list[globalIdx].time - focusTime)
    ) {
      globalIdx = globalIdx - 1;
    }

    const targetCandle = list[globalIdx];
    const { isWindowed: winActive, winStart: curWinStart, winEnd: curWinEnd, visibleLen } = focusWindowRef.current;

    const applyCrosshairAndBanner = () => {
      try {
        if (chartRef.current && candleSeriesRef.current) {
          chartRef.current.setCrosshairPosition(
            targetCandle.close,
            targetCandle.time as UTCTimestamp,
            candleSeriesRef.current
          );
        }
      } catch {
        // ignore if bar not yet rendered
      }
      setFocusedCandleBanner({ time: targetCandle.time, price: targetCandle.close });
      if (focusBannerTimerRef.current !== null) {
        window.clearTimeout(focusBannerTimerRef.current);
      }
      focusBannerTimerRef.current = window.setTimeout(() => {
        setFocusedCandleBanner(null);
        focusBannerTimerRef.current = null;
      }, 4500);
    };

    if (winActive && (globalIdx < curWinStart || globalIdx >= curWinEnd)) {
      const targetEnd = Math.min(
        list.length,
        Math.max(MAX_RENDER_WINDOW, globalIdx + Math.floor(MAX_RENDER_WINDOW / 2))
      );
      setWindowEnd(targetEnd);
      // After window shifts, set logical range & crosshair on next tick
      setTimeout(() => {
        const nextStart = Math.max(0, targetEnd - MAX_RENDER_WINDOW);
        const localIdx = globalIdx - nextStart;
        chartRef.current?.timeScale().setVisibleLogicalRange({
          from: Math.max(0, localIdx - 35),
          to: Math.min(MAX_RENDER_WINDOW + 5, localIdx + 45),
        });
        applyCrosshairAndBanner();
      }, 80);
    } else if (chartRef.current) {
      const localIdx = globalIdx - curWinStart;
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: Math.max(0, localIdx - 35),
        to: Math.min(visibleLen + 5, localIdx + 45),
      });
      setTimeout(applyCrosshairAndBanner, 40);
    }
  }, [focusTime, focusNonce]);

  useEffect(() => {
    return () => {
      if (focusBannerTimerRef.current !== null) {
        window.clearTimeout(focusBannerTimerRef.current);
      }
    };
  }, []);

  const activeBar =
    hoverOhlc ??
    (latestTick && isAtLiveEdge
      ? {
          open: latestTick.open,
          high: latestTick.high,
          low: latestTick.low,
          close: latestTick.close,
          volume: latestTick.volume,
          changePct:
            latestTick.open > 0 ? ((latestTick.close - latestTick.open) / latestTick.open) * 100 : 0,
        }
      : visibleCandles.length > 0
      ? (() => {
          const last = visibleCandles[visibleCandles.length - 1];
          return {
            open: last.open,
            high: last.high,
            low: last.low,
            close: last.close,
            volume: last.volume,
            changePct: last.open > 0 ? ((last.close - last.open) / last.open) * 100 : 0,
          };
        })()
      : null);

  const visibleOverlays = showIndicators ? plots.filter((p) => p.isOverlay) : [];
  const activeReadoutIdx = useMemo(() => {
    if (hoverTime !== null) {
      const idx = timeToIndexRef.current.get(hoverTime);
      if (idx !== undefined) return idx;
    }
    return winEnd - 1;
  }, [hoverTime, winEnd]);

  const formatIndicatorValue = (val: number, indId: string, isOverlay: boolean, precision?: number): string => {
    if (!Number.isFinite(val)) return '—';
    if (isOverlay) return formatPrice(val);
    if (indId === 'obv') return formatVol(val);
    const p = precision ?? 2;
    return val.toFixed(p);
  };

  const shiftWindow = (delta: number) => {
    setWindowEnd((prev) =>
      Math.min(candles.length, Math.max(MAX_RENDER_WINDOW, prev + delta))
    );
  };

  const isGridEmbedded = Boolean(customHeightClass || customHeightPx);
  const chartHeightPx = customHeightPx
    ? Math.max(180, Math.min(1400, Math.round(customHeightPx)))
    : !customHeightClass && userChartHeightPx !== null
      ? Math.max(280, Math.min(1400, userChartHeightPx + activePaneCount * 125))
      : activePaneCount > 0
        ? 500 + activePaneCount * 125
        : undefined;

  const handleHeightResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isGridEmbedded) return;
    e.preventDefault();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const startY = e.clientY;
    const currentTotalH =
      chartOuterBoxRef.current?.getBoundingClientRect().height ??
      chartHeightPx ??
      520;
    const startBaseH = Math.max(280, Math.round(currentTotalH - activePaneCount * 125));
    setIsResizingHeight(true);

    const onMove = (ev: PointerEvent) => {
      const nextBase = Math.max(280, Math.min(1250, Math.round(startBaseH + (ev.clientY - startY))));
      setUserChartHeightPx(nextBase);
    };
    const onUp = (ev: PointerEvent) => {
      const finalBase = Math.max(280, Math.min(1250, Math.round(startBaseH + (ev.clientY - startY))));
      setUserChartHeightPx(finalBase);
      setIsResizingHeight(false);
      try {
        window.localStorage.setItem(chartHeightStorageKey, String(finalBase));
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleHeightResizeReset = () => {
    if (isGridEmbedded) return;
    setUserChartHeightPx(null);
    try {
      window.localStorage.removeItem(chartHeightStorageKey);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col w-full">
    <div
      ref={chartOuterBoxRef}
      style={chartHeightPx ? { height: `${chartHeightPx}px` } : undefined}
      className={`relative flex w-full ${
        chartHeightPx ? '' : (customHeightClass || 'h-[460px] lg:h-[520px]')
      } bg-white dark:bg-[#0D121D] ${isGridEmbedded ? 'border-b border-slate-200 dark:border-[#1E2636]' : ''}`}
    >
      {/* TradingView-Style Vertical Drawing Tools Rail */}
      <ChartDrawingToolbar
        activeTool={activeTool}
        onSelectTool={(tool) => {
          setActiveTool(tool);
          if (tool !== 'select') setSelectedDrawingId(null);
        }}
        activeColor={activeColor}
        onSelectColor={(hex) => {
          setActiveColor(hex);
          if (selectedDrawingId) {
            handleUpdateDrawing(selectedDrawingId, (prev) => ({ ...prev, color: hex }), true);
          }
        }}
        magnetEnabled={magnetEnabled}
        onToggleMagnet={() => setMagnetEnabled((v) => !v)}
        stayInDrawingMode={stayInDrawingMode}
        onToggleStayInDrawingMode={() => setStayInDrawingMode((v) => !v)}
        drawingsHidden={drawingsHidden}
        onToggleDrawingsHidden={() => setDrawingsHidden((v) => !v)}
        canUndo={undoStack.length > 0}
        onUndo={handleUndoDrawing}
        drawingsCount={drawings.length}
        onClearAll={handleClearAllDrawings}
        isGuestLocked={isGuestLocked}
      />

      {/* Main Chart Viewport + Interactive Drawing Overlay */}
      <div
        ref={viewportWrapperRef}
        onPointerMove={(e) => {
          if (
            isLoading ||
            error ||
            visibleCandles.length === 0 ||
            activeTool !== 'select' ||
            !onQuickCreateAlert
          ) {
            if (hoverPriceAxis !== null) setHoverPriceAxis(null);
            return;
          }
          // Keep hovered price anchored when cursor moves onto the alert button itself
          if ((e.target as HTMLElement)?.closest?.('[data-chart-alert-btn="true"]')) {
            return;
          }
          const wrapper = viewportWrapperRef.current;
          const chart = chartRef.current;
          const series = candleSeriesRef.current;
          if (!wrapper || !chart || !series) return;

          const rect = wrapper.getBoundingClientRect();
          const y = e.clientY - rect.top;
          let mainPaneBottom = rect.height - 28;
          if (activePaneCount > 0) {
            try {
              const pane0 = chart.panes()[0] as { getHeight?: () => number } | undefined;
              const paneH = pane0?.getHeight?.();
              mainPaneBottom =
                typeof paneH === 'number' && paneH > 40
                  ? paneH
                  : rect.height * (3.8 / (3.8 + activePaneCount));
            } catch {
              mainPaneBottom = rect.height * (3.8 / (3.8 + activePaneCount));
            }
          }

          if (y < 14 || y > mainPaneBottom - 14) {
            if (hoverPriceAxis !== null) setHoverPriceAxis(null);
            return;
          }

          const price = series.coordinateToPrice(y);
          if (price === null || !Number.isFinite(price) || price <= 0) {
            if (hoverPriceAxis !== null) setHoverPriceAxis(null);
            return;
          }

          let rightScaleWidth = 64;
          try {
            const w = chart.priceScale('right').width();
            if (Number.isFinite(w) && w > 30) {
              rightScaleWidth = Math.round(w);
            }
          } catch {
            // fallback width
          }

          setHoverPriceAxis({
            y,
            price,
            rightOffset: rightScaleWidth + 4,
          });
        }}
        onPointerLeave={() => {
          setHoverPriceAxis(null);
        }}
        className="relative flex-1 min-w-0 h-full"
      >
        {/* Live OHLCV + Indicator Overlay Legend */}
        {activeBar && !isLoading && !error && (
          <div
            dir="ltr"
            className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-1 text-xs font-mono-num"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-white/85 dark:bg-[#0D121D]/85 backdrop-blur-xs px-2 py-1 rounded">
              <span className="font-semibold text-slate-900 dark:text-slate-100">{pairLabel}</span>
              <span className="text-slate-500 dark:text-slate-400">
                O <span className="text-slate-800 dark:text-slate-200">{formatPrice(activeBar.open)}</span>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                H <span className="text-emerald-600 dark:text-emerald-400">{formatPrice(activeBar.high)}</span>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                L <span className="text-rose-600 dark:text-rose-400">{formatPrice(activeBar.low)}</span>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                C{' '}
                <span
                  className={
                    activeBar.changePct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {formatPrice(activeBar.close)} ({activeBar.changePct >= 0 ? '+' : ''}
                  {activeBar.changePct.toFixed(2)}%)
                </span>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Vol <span className="text-slate-700 dark:text-slate-300">{formatVol(activeBar.volume)}</span>
              </span>
              {showBidAsk &&
                !isReplayActive &&
                typeof bidPrice === 'number' &&
                Number.isFinite(bidPrice) &&
                bidPrice > 0 &&
                typeof askPrice === 'number' &&
                Number.isFinite(askPrice) &&
                askPrice > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-slate-600">|</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Bid <span className="text-emerald-600 dark:text-emerald-400">{formatPrice(bidPrice)}</span>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Ask <span className="text-rose-600 dark:text-rose-400">{formatPrice(askPrice)}</span>
                    </span>
                    {askPrice >= bidPrice && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Spd{' '}
                        <span className="text-slate-700 dark:text-slate-300">
                          {formatPrice(askPrice - bidPrice)} ({(((askPrice - bidPrice) / bidPrice) * 100).toFixed(3)}%)
                        </span>
                      </span>
                    )}
                  </>
                )}
            </div>

            {visibleOverlays.length > 0 && (
              <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 text-[11px]">
                {visibleOverlays.map((p) => {
                  const isHidden = Boolean(hiddenStrategyPlots[p.title]);
                  const val =
                    activeReadoutIdx >= 0 && activeReadoutIdx < p.values.length
                      ? p.values[activeReadoutIdx]
                      : NaN;
                  return (
                    <span
                      key={p.title}
                      className={`inline-flex items-center gap-1.5 rounded bg-white/80 dark:bg-[#0D121D]/85 backdrop-blur-xs px-2 py-0.5 border border-slate-200/60 dark:border-[#1E2636]/80 text-slate-600 dark:text-slate-300 ${
                        isHidden ? 'opacity-45' : ''
                      }`}
                    >
                      <span className="inline-block w-2.5 h-0.5" style={{ backgroundColor: p.color }} />
                      <span>{p.title}:</span>
                      <span className="text-slate-900 dark:text-slate-100">
                        {val === val && Number.isFinite(val) ? formatPrice(val) : '—'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setHiddenStrategyPlots((prev) => ({
                            ...prev,
                            [p.title]: !prev[p.title],
                          }))
                        }
                        title={isHidden ? `نمایش ${p.title}` : `مخفی کردن ${p.title}`}
                        aria-label={isHidden ? `نمایش ${p.title}` : `مخفی کردن ${p.title}`}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                      >
                        {isHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    </span>
                  );
                })}
                {onToggleStrategyOverlays && visibleOverlays.length > 1 && (
                  <button
                    type="button"
                    onClick={onToggleStrategyOverlays}
                    title="مخفی کردن همه خطوط EMA استراتژی"
                    aria-label="مخفی کردن همه خطوط EMA استراتژی"
                    className="inline-flex items-center gap-1 rounded bg-white/80 dark:bg-[#0D121D]/85 backdrop-blur-xs px-1.5 py-0.5 border border-slate-200/60 dark:border-[#1E2636]/80 text-slate-400 hover:text-rose-500 transition-colors"
                  >
                    <EyeOff className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {computedIndicators.length > 0 && (
              <div className="pointer-events-auto flex flex-col items-start gap-1">
                {!indicatorsLegendCollapsed && (
                  <div className="flex flex-col gap-0.5 max-h-36 overflow-y-auto pr-1">
                    {computedIndicators.map((ind) => {
                      const isOverlay = (ind.placementOverride ?? ind.definition.placement) === 'overlay';
                      const dimmed = !ind.config.visible;
                      const hasCustomPine = Boolean(ind.config.customPineCode?.trim());
                      return (
                        <div
                          key={ind.definition.id}
                          className={`inline-flex items-center gap-2 w-fit max-w-full rounded bg-white/80 dark:bg-[#0D121D]/85 backdrop-blur-xs px-2 py-0.5 text-[11px] border border-slate-200/60 dark:border-[#1E2636]/80 ${
                            dimmed ? 'opacity-50' : ''
                          }`}
                        >
                          <span
                            className="inline-block w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: ind.config.color ?? ind.definition.accentColor }}
                          />
                          <span className="font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {ind.titleWithParams}
                          </span>
                          <span className="flex items-center gap-1.5 truncate">
                            {ind.series.slice(0, 3).map((s) => {
                              const rawVal =
                                activeReadoutIdx >= 0 && activeReadoutIdx < s.values.length
                                  ? s.values[activeReadoutIdx]
                                  : NaN;
                              return (
                                <span
                                  key={s.key}
                                  className="font-mono-num whitespace-nowrap"
                                  style={{ color: s.barColors?.[activeReadoutIdx] ?? s.color }}
                                >
                                  {ind.series.length > 1 ? `${s.label} ` : ''}
                                  {formatIndicatorValue(
                                    rawVal,
                                    ind.definition.id,
                                    isOverlay,
                                    ind.definition.precision
                                  )}
                                </span>
                              );
                            })}
                          </span>
                          <span className="inline-flex items-center gap-0.5 pl-1 border-l border-slate-200 dark:border-[#1E2636]">
                            {onToggleIndicatorVisible && (
                              <button
                                type="button"
                                onClick={() => onToggleIndicatorVisible(ind.definition.id)}
                                title={ind.config.visible ? 'مخفی کردن' : 'نمایش'}
                                className="p-0.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors"
                              >
                                {ind.config.visible ? (
                                  <Eye className="w-3 h-3" />
                                ) : (
                                  <EyeOff className="w-3 h-3" />
                                )}
                              </button>
                            )}
                            {onEditIndicator && (
                              <button
                                type="button"
                                onClick={() => onEditIndicator(ind.definition.id)}
                                title="تنظیمات شناور اندیکاتور"
                                className="p-0.5 rounded text-slate-400 hover:text-blue-500 transition-colors"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                              </button>
                            )}
                            {onEditIndicatorPine && (
                              <button
                                type="button"
                                onClick={() => onEditIndicatorPine(ind.definition.id)}
                                title="ادیت کد در پاین اسکریپت (اعمال زنده)"
                                className={`p-0.5 rounded transition-colors ${
                                  hasCustomPine
                                    ? 'text-emerald-500 hover:text-emerald-400'
                                    : 'text-slate-400 hover:text-emerald-500'
                                }`}
                              >
                                <Code2 className="w-3 h-3" />
                              </button>
                            )}
                            {onRemoveIndicator && (
                              <button
                                type="button"
                                onClick={() => onRemoveIndicator(ind.definition.id)}
                                title="حذف اندیکاتور"
                                className="p-0.5 rounded text-slate-400 hover:text-rose-500 transition-colors"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setIndicatorsLegendCollapsed((v) => !v)}
                  title={
                    indicatorsLegendCollapsed
                      ? `نمایش لیست اندیکاتورها (${computedIndicators.length})`
                      : 'جمع کردن لیست اندیکاتورها به بالا'
                  }
                  aria-label={
                    indicatorsLegendCollapsed
                      ? 'نمایش لیست اندیکاتورها'
                      : 'جمع کردن لیست اندیکاتورها'
                  }
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/85 dark:bg-[#0D121D]/90 backdrop-blur-xs border border-slate-200/70 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
                >
                  {indicatorsLegendCollapsed ? (
                    <>
                      <ChevronDown className="w-3 h-3" />
                      <span className="text-[10px] font-mono-num leading-none">
                        {computedIndicators.length}
                      </span>
                    </>
                  ) : (
                    <ChevronUp className="w-3 h-3" />
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Window Navigator when > 25,000 candles are loaded or 3M VIP remote windowing is active */}
        {(isWindowed || (remoteWindow && remoteWindow.totalCount > candles.length)) &&
          !isLoading &&
          !error &&
          visibleCandles.length > 0 && (() => {
            const hasRemote = Boolean(remoteWindow && remoteWindow.totalCount > candles.length);
            const remoteAtOldest = !hasRemote || (remoteWindow?.windowOffset ?? 0) <= 0;
            const remoteAtNewest =
              !hasRemote ||
              (remoteWindow?.windowOffset ?? 0) + candles.length >= (remoteWindow?.totalCount ?? 0);
            const atOldestEdge = winStart === 0 && remoteAtOldest;
            const atNewestEdge = isAtLiveEdge && remoteAtNewest;
            const pagingBusy = Boolean(remoteWindow?.isPaging);

            const handleOlder = () => {
              if (pagingBusy) return;
              if (winStart > 0) {
                shiftWindow(-Math.floor(MAX_RENDER_WINDOW * 0.75));
              } else if (hasRemote && remoteWindow && remoteWindow.windowOffset > 0) {
                const step = Math.max(10_000, Math.floor(remoteWindow.windowSize * 0.75));
                remoteWindow.onShiftOffset(Math.max(0, remoteWindow.windowOffset - step));
              }
            };

            const handleNewer = () => {
              if (pagingBusy) return;
              if (!isAtLiveEdge) {
                shiftWindow(Math.floor(MAX_RENDER_WINDOW * 0.75));
              } else if (hasRemote && remoteWindow && !remoteAtNewest) {
                const step = Math.max(10_000, Math.floor(remoteWindow.windowSize * 0.75));
                const maxOff = Math.max(0, remoteWindow.totalCount - remoteWindow.windowSize);
                remoteWindow.onShiftOffset(Math.min(maxOff, remoteWindow.windowOffset + step));
              }
            };

            const handleJumpLive = () => {
              if (pagingBusy) return;
              setWindowEnd(candles.length);
              if (hasRemote && remoteWindow && !remoteAtNewest) {
                const maxOff = Math.max(0, remoteWindow.totalCount - remoteWindow.windowSize);
                remoteWindow.onShiftOffset(maxOff);
              }
            };

            return (
              <div className="absolute bottom-9 left-3 z-10 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white/90 dark:bg-[#111622]/90 backdrop-blur-xs text-[11px] text-slate-600 dark:text-slate-300">
                <button
                  type="button"
                  disabled={pagingBusy || atOldestEdge}
                  onClick={handleOlder}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#1E293B] disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                  قدیمی‌تر
                </button>
                <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400 px-1">
                  {formatChartTime(visibleCandles[0].time, selectedTimezone)} → {formatChartTime(visibleCandles[visibleCandles.length - 1].time, selectedTimezone)}
                </span>
                {hasRemote && remoteWindow && (
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono-num whitespace-nowrap">
                    ({remoteWindow.totalCount.toLocaleString('en-US')} کندل)
                  </span>
                )}
                <button
                  type="button"
                  disabled={pagingBusy || atNewestEdge}
                  onClick={handleNewer}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-[#1E293B] disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  جدیدتر
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                {!atNewestEdge && (
                  <button
                    type="button"
                    disabled={pagingBusy}
                    onClick={handleJumpLive}
                    className="mr-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {pagingBusy ? '...' : 'زنده'}
                  </button>
                )}
              </div>
            );
          })()}

        {/* Focused Timestamp Jump Confirmation Badge */}
        {focusedCandleBanner && !isLoading && !error && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-lg border border-blue-500/50 bg-white/95 dark:bg-[#0B0F19]/95 backdrop-blur-md text-[11px] font-medium text-slate-800 dark:text-slate-100 shadow-lg">
            <span>نقطه انتخاب‌شده روی چارت:</span>
            <span dir="ltr" className="font-mono-num tabular-nums font-semibold text-blue-600 dark:text-blue-400">
              {formatChartTime(focusedCandleBanner.time, selectedTimezone)} · ${formatPrice(focusedCandleBanner.price)}
            </span>
            <button
              type="button"
              onClick={() => setFocusedCandleBanner(null)}
              className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="بستن"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Bar Replay Picking Mode Banner */}
        {replayControl?.active && replayControl.mode === 'picking' && !isLoading && !error && (
          <div className="absolute top-3 right-16 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg border border-amber-500/60 bg-amber-500/15 dark:bg-amber-950/85 backdrop-blur-md text-[11.5px] font-semibold text-amber-900 dark:text-amber-200 shadow-lg">
            <Scissors className="w-3.5 h-3.5 shrink-0 text-amber-500" />
            <span>روی هر کندل چارت کلیک کنید تا پخش زنده (Bar Replay) از آن کندل شروع شود</span>
            <button
              type="button"
              onClick={replayControl.onExitReplay}
              className="p-0.5 rounded hover:bg-amber-500/20 transition-colors cursor-pointer"
              aria-label="انصراف از پخش کندل"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Docked Bar Replay Player Bar */}
        {replayControl?.active && !isLoading && !error && (
          <div
            dir="ltr"
            className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700/90 bg-white/95 dark:bg-[#0B0F19]/95 backdrop-blur-md shadow-xl text-[11px] max-w-[calc(100%-24px)]"
          >
            <button
              type="button"
              onClick={replayControl.onPickStartMode}
              title="انتخاب نقطه شروع جدید روی چارت"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                replayControl.mode === 'picking'
                  ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>برش</span>
            </button>

            <button
              type="button"
              onClick={replayControl.onStepBack}
              disabled={replayControl.currentIndex <= 30}
              title="یک کندل به عقب"
              aria-label="یک کندل به عقب"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer transition-colors"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={replayControl.onTogglePlay}
              disabled={replayControl.totalBars <= 1}
              title={replayControl.mode === 'playing' ? 'توقف موقت' : 'پخش کندل‌به‌کندل'}
              aria-label={replayControl.mode === 'playing' ? 'توقف موقت' : 'پخش کندل‌به‌کندل'}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold cursor-pointer transition-colors"
            >
              {replayControl.mode === 'playing' ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{replayControl.mode === 'playing' ? 'توقف' : 'پخش'}</span>
            </button>

            <button
              type="button"
              onClick={replayControl.onStepForward}
              disabled={replayControl.currentIndex >= replayControl.totalBars}
              title="یک کندل به جلو"
              aria-label="یک کندل به جلو"
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <select
              value={replayControl.speed}
              onChange={(e) => replayControl.onChangeSpeed(Number(e.target.value))}
              aria-label="سرعت پخش"
              className="px-1.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-mono-num text-[11px] font-semibold outline-none cursor-pointer"
            >
              {[0.5, 1, 2, 4, 8, 16].map((sp) => (
                <option key={sp} value={sp}>
                  {sp}x
                </option>
              ))}
            </select>

            <input
              type="range"
              min={Math.min(30, replayControl.totalBars)}
              max={Math.max(1, replayControl.totalBars)}
              value={Math.min(replayControl.totalBars, Math.max(1, replayControl.currentIndex))}
              onChange={(e) => replayControl.onSeekIndex(Number(e.target.value))}
              className="w-24 sm:w-32 h-1.5 accent-emerald-500 cursor-pointer"
            />

            <span className="font-mono-num tabular-nums text-[10.5px] text-slate-600 dark:text-slate-300 px-1 whitespace-nowrap">
              {replayControl.currentIndex}/{replayControl.totalBars}
              {replayControl.currentBarTime ? ` · ${formatChartTime(replayControl.currentBarTime, selectedTimezone)}` : ''}
            </span>

            <button
              type="button"
              onClick={replayControl.onExitReplay}
              title="خروج از پخش و بازگشت به بازار زنده"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600/90 hover:bg-rose-500 text-white font-semibold cursor-pointer transition-colors whitespace-nowrap"
            >
              <Radio className="w-3 h-3" />
              <span>بازگشت به لایو</span>
            </button>
          </div>
        )}

        {/* Chart Canvas Container (z-0 creates a stacking context so session & drawing overlays render cleanly above) */}
        <div
          ref={containerRef}
          dir="ltr"
          className={`relative z-0 w-full h-full ${replayControl?.active && replayControl.mode === 'picking' ? 'cursor-crosshair' : ''}`}
        />

        {/* TradingView-style Quick Alert Button aligned on hovered horizontal crosshair price line */}
        {hoverPriceAxis &&
          onQuickCreateAlert &&
          !isLoading &&
          !error &&
          visibleCandles.length > 0 &&
          activeTool === 'select' && (
            <button
              type="button"
              data-chart-alert-btn="true"
              onClick={(e) => {
                e.stopPropagation();
                onQuickCreateAlert(hoverPriceAxis.price);
              }}
              style={{
                top: `${Math.round(hoverPriceAxis.y - 11)}px`,
                right: `${hoverPriceAxis.rightOffset}px`,
              }}
              title={`تعیین هشدار قیمت روی $${formatPrice(hoverPriceAxis.price)}`}
              aria-label={`تعیین هشدار قیمت روی ${formatPrice(hoverPriceAxis.price)}`}
              className="group absolute z-20 inline-flex items-center gap-1 h-[22px] px-1.5 rounded border border-amber-500/80 bg-amber-500/95 hover:bg-amber-400 text-slate-950 shadow-md transition-colors cursor-pointer"
            >
              <BellPlus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden group-hover:inline text-[10px] font-bold whitespace-nowrap">
                هشدار
              </span>
            </button>
          )}

        {/* Market Sessions Shading Overlay directly on Chart Canvas */}
        {showForexSessions && !isLoading && !error && chartInstance && visibleCandles.length > 1 && (() => {
          // Reference viewportTick so React recalculates coordinates smoothly on every pan/zoom/resize
          void viewportTick;
          const containerEl = containerRef.current;
          const totalW = containerEl?.clientWidth ?? 0;
          const totalH = containerEl?.clientHeight ?? 0;
          if (totalW <= 0 || totalH <= 0) return null;

          let rightAxisW = 66;
          let timeAxisH = 28;
          try {
            rightAxisW = chartInstance.priceScale('right').width() || 66;
            timeAxisH = chartInstance.timeScale().height() || 28;
          } catch {
            // fallback defaults
          }
          const plotWidth = Math.max(0, totalW - rightAxisW);
          const plotHeight = Math.max(0, totalH - timeAxisH);
          if (plotWidth <= 0 || plotHeight <= 0) return null;

          const stepSec = getBarStepSec(visibleCandles);
          const isIntraday = stepSec < 86400;

          if (!isIntraday) {
            // Daily / Weekly chart: show a crisp 24-hour live session timeline strip across the top of the plot
            const nowFrac = getLocalHourFraction(liveNowMs, selectedTimezone);
            const stripTop = 36;
            const stripW = Math.min(plotWidth - 24, 620);
            const stripLeft = Math.max(12, Math.floor((plotWidth - stripW) / 2));
            const rowH = 15;
            const stripH = MARKET_SESSIONS.length * (rowH + 3) + 22;

            return (
              <svg
                width={totalW}
                height={totalH}
                className="absolute inset-0 z-[5] pointer-events-none overflow-hidden"
              >
                <defs>
                  <clipPath id="ethlab-sessions-clip-daily">
                    <rect x={0} y={0} width={plotWidth} height={plotHeight} />
                  </clipPath>
                </defs>
                <g clipPath="url(#ethlab-sessions-clip-daily)">
                  <rect
                    x={stripLeft - 8}
                    y={stripTop - 6}
                    width={stripW + 16}
                    height={stripH}
                    rx={10}
                    fill={isDark ? 'rgba(13, 18, 29, 0.84)' : 'rgba(255, 255, 255, 0.90)'}
                    stroke={isDark ? 'rgba(51, 65, 85, 0.7)' : 'rgba(203, 213, 225, 0.9)'}
                    strokeWidth={1}
                  />
                  {[0, 4, 8, 12, 16, 20, 24].map((hr) => {
                    const x = stripLeft + (hr / 24) * stripW;
                    return (
                      <g key={`hr_${hr}`}>
                        <line
                          x1={x}
                          y1={stripTop + 12}
                          x2={x}
                          y2={stripTop + stripH - 10}
                          stroke={isDark ? 'rgba(148,163,184,0.18)' : 'rgba(15,23,42,0.12)'}
                          strokeWidth={1}
                        />
                        <text
                          x={x}
                          y={stripTop + 8}
                          textAnchor="middle"
                          fontSize={9}
                          fill={isDark ? '#94A3B8' : '#475569'}
                          fontFamily="'JetBrains Mono', monospace"
                        >
                          {`${String(hr).padStart(2, '0')}:00`}
                        </text>
                      </g>
                    );
                  })}

                  {MARKET_SESSIONS.map((s, idx) => {
                    if (!enabledSessions[s.key]) return null;
                    const color = sessionColors[s.key];
                    const range = sessionLocalRanges[s.key];
                    const y = stripTop + 15 + idx * (rowH + 3);
                    const wraps = range.endFrac <= range.startFrac;
                    const segments = wraps
                      ? [
                          { from: range.startFrac, to: 24 },
                          { from: 0, to: range.endFrac },
                        ]
                      : [{ from: range.startFrac, to: range.endFrac }];

                    return (
                      <g key={`tl_${s.key}`}>
                        {segments.map((seg, si) => {
                          const sx = stripLeft + (seg.from / 24) * stripW;
                          const sw = Math.max(4, ((seg.to - seg.from) / 24) * stripW);
                          return (
                            <rect
                              key={`tl_seg_${s.key}_${si}`}
                              x={sx}
                              y={y}
                              width={sw}
                              height={rowH}
                              rx={4}
                              fill={color}
                              fillOpacity={activeSessions[s.key] ? 0.42 : 0.22}
                              stroke={color}
                              strokeWidth={activeSessions[s.key] ? 1.25 : 0.75}
                              strokeOpacity={0.85}
                            />
                          );
                        })}
                        <text
                          x={stripLeft + (segments[0].from / 24) * stripW + 6}
                          y={y + 11}
                          fontSize={9.5}
                          fontWeight={700}
                          fill={isDark ? '#F8FAFC' : '#0F172A'}
                        >
                          {`${s.label} (${range.open}–${range.close})`}
                        </text>
                      </g>
                    );
                  })}

                  {/* Live current-time vertical needle */}
                  <line
                    x1={stripLeft + (nowFrac / 24) * stripW}
                    y1={stripTop + 10}
                    x2={stripLeft + (nowFrac / 24) * stripW}
                    y2={stripTop + stripH - 8}
                    stroke="#F43F5E"
                    strokeWidth={1.75}
                  />
                  <circle
                    cx={stripLeft + (nowFrac / 24) * stripW}
                    cy={stripTop + 12}
                    r={3}
                    fill="#F43F5E"
                  />
                </g>
              </svg>
            );
          }

          // Intraday chart (1m, 5m, 15m, 30m, 1h, 4h): draw vertical shaded session bands aligned to candles
          const visRange = chartInstance.timeScale().getVisibleLogicalRange();
          const fromLogical = visRange ? Number(visRange.from) : Math.max(0, visibleCandles.length - 150);
          const toLogical = visRange ? Number(visRange.to) : visibleCandles.length;
          const visStartSec = logicalToTime(fromLogical, visibleCandles, stepSec);
          const visEndSec = logicalToTime(toLogical, visibleCandles, stepSec);

          const daySecs = 86400;
          let startDay = Math.floor((visStartSec - daySecs) / daySecs) * daySecs;
          const endDay = Math.ceil((visEndSec + daySecs) / daySecs) * daySecs;

          // Cap rendered days when heavily zoomed out so frame rate remains 60fps
          const maxDaysToRender = 60;
          if ((endDay - startDay) / daySecs > maxDaysToRender) {
            startDay = endDay - maxDaysToRender * daySecs;
          }

          const bands: React.ReactNode[] = [];
          const projectTimeX = (sec: number): number | null => {
            const logical = timeToLogical(sec, visibleCandles, stepSec);
            const coord = chartInstance.timeScale().logicalToCoordinate(logical as Logical);
            if (coord === null || !Number.isFinite(Number(coord))) return null;
            return Number(coord);
          };

          for (let day = startDay; day <= endDay; day += daySecs) {
            for (const s of MARKET_SESSIONS) {
              if (!enabledSessions[s.key]) continue;
              const startSec = day + s.startOffsetSec;
              const endSec = day + s.endOffsetSec;
              const x1 = projectTimeX(startSec);
              const x2 = projectTimeX(endSec);
              if (x1 === null || x2 === null) continue;
              if (x2 < 0 || x1 > plotWidth) continue;

              const left = Math.max(0, x1);
              const right = Math.min(plotWidth, x2);
              const width = right - left;
              if (width < 2) continue;

              const color = sessionColors[s.key];
              const range = sessionLocalRanges[s.key];
              const badgeY = 36 + s.rowIdx * 21;
              const showFullLabel = width >= 112;
              const showShortLabel = width >= 38;
              const badgeText = showFullLabel ? `${s.label} ${range.open}–${range.close}` : s.label;
              const badgeW = showFullLabel ? Math.min(width - 6, 122) : Math.min(width - 4, 48);

              bands.push(
                <g key={`ses_${s.key}_${day}`}>
                  <rect
                    x={left}
                    y={0}
                    width={width}
                    height={plotHeight}
                    fill={color}
                    fillOpacity={isDark ? 0.14 : 0.12}
                  />
                  <rect
                    x={left}
                    y={0}
                    width={width}
                    height={3}
                    fill={color}
                    fillOpacity={0.85}
                  />
                  {x1 >= 0 && x1 <= plotWidth && (
                    <line
                      x1={x1}
                      y1={0}
                      x2={x1}
                      y2={plotHeight}
                      stroke={color}
                      strokeOpacity={0.55}
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                  )}
                  {x2 >= 0 && x2 <= plotWidth && (
                    <line
                      x1={x2}
                      y1={0}
                      x2={x2}
                      y2={plotHeight}
                      stroke={color}
                      strokeOpacity={0.35}
                      strokeWidth={1}
                      strokeDasharray="2 4"
                    />
                  )}
                  {showShortLabel && (
                    <g>
                      <rect
                        x={left + 3}
                        y={badgeY}
                        width={badgeW}
                        height={17}
                        rx={4}
                        fill={isDark ? 'rgba(13, 18, 29, 0.85)' : 'rgba(255, 255, 255, 0.90)'}
                        stroke={color}
                        strokeWidth={0.9}
                        strokeOpacity={0.85}
                      />
                      <text
                        x={left + 3 + badgeW / 2}
                        y={badgeY + 12}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={700}
                        fill={color}
                      >
                        {badgeText}
                      </text>
                    </g>
                  )}
                </g>
              );
            }
          }

          return (
            <svg
              width={totalW}
              height={totalH}
              className="absolute inset-0 z-[5] pointer-events-none overflow-hidden"
            >
              <defs>
                <clipPath id="ethlab-sessions-clip">
                  <rect x={0} y={0} width={plotWidth} height={plotHeight} />
                </clipPath>
              </defs>
              <g clipPath="url(#ethlab-sessions-clip)">{bands}</g>
            </svg>
          );
        })()}

        {/* Live Candle Close Countdown Timer anchored right underneath the live price badge on the price axis */}
        {(() => {
          if (
            isLoading ||
            error ||
            replayControl?.active ||
            !isAtLiveEdge ||
            !chartInstance ||
            !candleSeriesInstance ||
            visibleCandles.length === 0
          ) {
            return null;
          }
          const lastArrBar = visibleCandles[visibleCandles.length - 1];
          const activeBar =
            latestTick && latestTick.time >= lastArrBar.time ? latestTick : lastArrBar;
          if (!activeBar || !Number.isFinite(activeBar.close) || !Number.isFinite(activeBar.time)) {
            return null;
          }
          const stepSec =
            (timeframe && TIMEFRAME_TO_SEC[timeframe]) || getBarStepSec(visibleCandles);
          if (!stepSec || stepSec <= 0) return null;

          let closeAtMs = (activeBar.time + stepSec) * 1000;
          if (liveNowMs - closeAtMs > 3000) {
            // Roll forward smoothly to next bar boundary while waiting for quiet pair's next tick
            const nowSec = Math.floor(liveNowMs / 1000);
            closeAtMs = (Math.floor(nowSec / stepSec) + 1) * stepSec * 1000;
          }
          const remSec = Math.max(0, Math.floor((closeAtMs - liveNowMs) / 1000));
          const coordY = candleSeriesInstance.priceToCoordinate(activeBar.close);
          if (coordY === null || !Number.isFinite(Number(coordY))) return null;

          const containerH = containerRef.current?.clientHeight || 460;
          const topPx = Math.round(Number(coordY) + 9);
          if (topPx < 2 || topPx > containerH - 42) return null;

          let scaleW = 68;
          try {
            const measured = chartInstance.priceScale('right').width();
            if (Number.isFinite(measured) && measured >= 46) {
              scaleW = Math.round(measured);
            }
          } catch {
            // fallback width
          }
          const isUp = activeBar.close >= activeBar.open;

          return (
            <div
              key={`cd-${viewportTick}`}
              dir="ltr"
              title="زمان باقی‌مانده تا بسته شدن کندل فعلی"
              style={{
                top: `${topPx}px`,
                width: `${scaleW}px`,
                backgroundColor: isUp ? activeStyle.candleUpColor : activeStyle.candleDownColor,
              }}
              className="absolute right-0 z-[12] pointer-events-none select-none flex items-center justify-center py-[1px] text-[10px] leading-[13px] font-mono-num font-bold tracking-tight text-white/95 rounded-b-[2px] shadow-xs"
            >
              {formatCandleCountdown(remSec)}
            </div>
          );
        })()}

        {/* Exact Trailing Stop Exit Fine Line inside each exit candle */}
        {showMarkers &&
          activeStyle.showTrailingExitTicks &&
          trailingStopExits.length > 0 &&
          !isLoading &&
          !error &&
          chartInstance &&
          candleSeriesInstance &&
          visibleCandles.length > 0 &&
          (() => {
            void viewportTick;
            const containerEl = containerRef.current;
            const totalW = containerEl?.clientWidth ?? 0;
            const totalH = containerEl?.clientHeight ?? 0;
            if (totalW <= 0 || totalH <= 0) return null;

            let rightAxisW = 66;
            let timeAxisH = 28;
            let mainPaneH = totalH - timeAxisH;
            let barSpacing = 8;
            try {
              rightAxisW = chartInstance.priceScale('right').width() || 66;
              timeAxisH = chartInstance.timeScale().height() || 28;
              barSpacing = chartInstance.timeScale().options().barSpacing || 8;
              const pane0 = chartInstance.panes()[0] as { getHeight?: () => number } | undefined;
              const pH = pane0?.getHeight?.();
              if (typeof pH === 'number' && pH > 40) {
                mainPaneH = pH;
              } else {
                mainPaneH = Math.max(0, totalH - timeAxisH);
              }
            } catch {
              mainPaneH = Math.max(0, totalH - timeAxisH);
            }

            const plotWidth = Math.max(0, totalW - rightAxisW);
            if (plotWidth <= 0 || mainPaneH <= 0) return null;

            const minTime = visibleCandles[0].time;
            const maxTime = visibleCandles[visibleCandles.length - 1].time;
            const halfW = Math.max(3, Math.min(barSpacing * 0.46, 16));
            const tickW = activeStyle.trailingExitTickWidth;
            const tickCol = activeStyle.trailingExitTickColor;
            const dashArr = activeStyle.trailingExitTickStyle === 'dashed' ? '3 2' : undefined;
            const haloCol = isDark ? 'rgba(9, 13, 22, 0.88)' : 'rgba(255, 255, 255, 0.92)';

            const ticks: Array<{ key: string; x: number; y: number }> = [];
            for (let i = 0; i < trailingStopExits.length; i++) {
              const ex = trailingStopExits[i];
              if (ex.time < minTime || ex.time > maxTime) continue;
              if (!Number.isFinite(ex.price) || ex.price <= 0) continue;
              const rawX = chartInstance.timeScale().timeToCoordinate(ex.time as UTCTimestamp);
              const rawY = candleSeriesInstance.priceToCoordinate(ex.price);
              if (rawX === null || rawY === null) continue;
              const x = Number(rawX);
              const y = Number(rawY);
              if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
              if (x < -halfW || x > plotWidth + halfW || y < 2 || y > mainPaneH - 2) continue;
              ticks.push({ key: `tsl-${ex.id}-${ex.time}`, x, y });
            }

            if (ticks.length === 0) return null;

            return (
              <svg
                width={totalW}
                height={totalH}
                className="absolute inset-0 z-[7] pointer-events-none overflow-hidden"
              >
                <defs>
                  <clipPath id="ethlab-tsl-ticks-clip">
                    <rect x={0} y={0} width={plotWidth} height={mainPaneH} />
                  </clipPath>
                </defs>
                <g clipPath="url(#ethlab-tsl-ticks-clip)">
                  {ticks.map((pt) => (
                    <g key={pt.key}>
                      <line
                        x1={pt.x - halfW}
                        y1={pt.y}
                        x2={pt.x + halfW}
                        y2={pt.y}
                        stroke={haloCol}
                        strokeWidth={tickW + 2}
                        strokeLinecap="round"
                      />
                      <line
                        x1={pt.x - halfW}
                        y1={pt.y}
                        x2={pt.x + halfW}
                        y2={pt.y}
                        stroke={tickCol}
                        strokeWidth={tickW}
                        strokeDasharray={dashArr}
                        strokeLinecap="round"
                      />
                      {activeStyle.trailingExitTickDot && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={Math.max(1.8, tickW + 0.5)}
                          fill={tickCol}
                          stroke={haloCol}
                          strokeWidth={0.9}
                        />
                      )}
                    </g>
                  ))}
                </g>
              </svg>
            );
          })()}

        {/* Interactive TradingView SVG Drawing Overlay */}
        {!isLoading && !error && visibleCandles.length > 0 && !isGuestLocked && (
          <ChartDrawingOverlay
            chart={chartInstance}
            candleSeries={candleSeriesInstance}
            candles={visibleCandles}
            activeTool={activeTool}
            onSelectTool={setActiveTool}
            activeColor={activeColor}
            onSelectColor={setActiveColor}
            magnetEnabled={magnetEnabled}
            stayInDrawingMode={stayInDrawingMode}
            drawingsHidden={drawingsHidden}
            drawings={drawings}
            selectedId={selectedDrawingId}
            onSelectId={setSelectedDrawingId}
            onAddDrawing={handleAddDrawing}
            onUpdateDrawing={handleUpdateDrawing}
            onDeleteDrawing={handleDeleteDrawing}
            onDuplicateDrawing={handleDuplicateDrawing}
            isDark={isDark}
            viewportTick={viewportTick}
          />
        )}

        {showForexSessions && !isLoading && !error && (
          <div className="absolute bottom-9 left-3 z-10 pointer-events-auto bg-slate-900/92 dark:bg-[#0D121D]/95 border border-slate-700/75 backdrop-blur-md px-3 py-2 rounded-xl text-[11px] font-mono-num text-slate-200 flex flex-col gap-1.5 shadow-xl max-w-[calc(100%-24px)]">
            <div className="flex items-center justify-between gap-4">
              <span className="font-bold text-amber-400 flex items-center gap-2 flex-wrap">
                <span>سیزن‌های بازار</span>
                <span dir="ltr" className="text-[10.5px] font-semibold text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-1.5 py-0.5 rounded">
                  {formatLiveClock(liveNowMs, selectedTimezone)}
                </span>
                <span dir="ltr" className="text-[10px] text-slate-400 font-normal">
                  ({selectedTimezone === 'local' ? 'Local' : selectedTimezone})
                </span>
              </span>
              <button
                type="button"
                onClick={() => setShowSessionSettings(!showSessionSettings)}
                className="text-[10.5px] text-blue-400 hover:text-blue-300 hover:underline flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>رنگ‌بندی</span>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {MARKET_SESSIONS.map((s) => {
                const isOpen = activeSessions[s.key];
                const isEnabled = enabledSessions[s.key];
                const color = sessionColors[s.key];
                const range = sessionLocalRanges[s.key];
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() =>
                      setEnabledSessions((prev) => ({ ...prev, [s.key]: !prev[s.key] }))
                    }
                    title={`کلیک برای نمایش یا مخفی کردن سیزن ${s.label} (${range.open} تا ${range.close})`}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10.5px] transition-opacity cursor-pointer ${
                      isEnabled ? 'opacity-100' : 'opacity-40 line-through'
                    } ${
                      isOpen
                        ? 'bg-slate-800/90 text-white font-bold'
                        : 'bg-slate-900/50 text-slate-400'
                    }`}
                    style={{
                      borderColor: isOpen ? color : 'rgba(100,116,139,0.35)',
                    }}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span>{s.label}</span>
                    <span dir="ltr" className="text-[9.5px] text-slate-400 font-normal">
                      {range.open}–{range.close}
                    </span>
                    <span className="text-[9px]">{isOpen ? '🟢' : '🔴'}</span>
                  </button>
                );
              })}
            </div>

            {visibleCandles.length > 1 && getBarStepSec(visibleCandles) >= 86400 && (
              <p className="text-[10px] text-slate-400">
                تایم‌فریم روزانه/هفتگی: خط‌زمان ۲۴ ساعته بالای چارت نمایش داده می‌شود (برای باندهای عمودی روی کندل‌ها، تایم‌فریم 4h یا پایین‌تر بزنید).
              </p>
            )}

            {showSessionSettings && (
              <div className="pt-2 mt-0.5 border-t border-slate-700/60 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px]">
                {MARKET_SESSIONS.map((s) => (
                  <label
                    key={`clr_${s.key}`}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-slate-800/70 border border-slate-700/60 cursor-pointer"
                  >
                    <span>{s.label}</span>
                    <input
                      type="color"
                      value={sessionColors[s.key]}
                      onChange={(e) =>
                        setSessionColors((c) => ({ ...c, [s.key]: e.target.value }))
                      }
                      className="w-6 h-5 rounded border border-slate-600 bg-transparent cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {/* On-chart Quick Trade Bar overlay */}
        {tradeOverlay}

        {/* Loading & Deep-Sync Progress Overlay */}
        {isLoading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3.5 bg-white/85 dark:bg-[#0D121D]/90 backdrop-blur-xs px-6">
            <div className="w-7 h-7 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <div className="w-full max-w-sm text-center space-y-2">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                {syncProgress
                  ? `در حال همگام‌سازی تاریخچه ${pairLabel} (${syncProgress.loaded.toLocaleString('en-US')} از ${syncProgress.target.toLocaleString('en-US')} کندل)`
                  : `در حال دریافت کندل‌های تاریخی ${pairLabel}...`}
              </p>
              {syncProgress && (
                <>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#1E2636] overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all duration-200"
                      style={{ width: `${Math.max(4, syncProgress.pct)}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {syncProgress.fromCache
                      ? 'خواندن سریع از کش دیسک سرور'
                      : `منبع: ${syncProgress.source} · ${syncProgress.pct}% (در دیسک کش می‌شود)`}
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* Error State */}
        {error && !isLoading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-white/95 dark:bg-[#0D121D]/95 px-6 text-center">
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
              خطا در دریافت دیتای تاریخی چارت
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md font-mono-num" dir="ltr">
              {error}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تلاش مجدد
            </button>
          </div>
        )}
      </div>
    </div>

    {/* Draggable chart height resize handle right beneath the time axis */}
    {!isGridEmbedded && (
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="تنظیم ارتفاع چارت"
        title="بکشید به بالا/پایین برای تنظیم ارتفاع چارت (دابل‌کلیک: ارتفاع پیش‌فرض)"
        onPointerDown={handleHeightResizePointerDown}
        onDoubleClick={handleHeightResizeReset}
        className={`group relative h-2.5 w-full cursor-row-resize select-none touch-none flex items-center justify-center border-y transition-colors ${
          isResizingHeight
            ? 'bg-blue-500/20 border-blue-500/60'
            : 'bg-slate-100/90 dark:bg-[#0A0E17] border-slate-200 dark:border-[#1E2636] hover:bg-blue-500/12 dark:hover:bg-blue-500/15 hover:border-blue-500/40'
        }`}
      >
        <span
          className={`w-14 h-1 rounded-full transition-colors ${
            isResizingHeight
              ? 'bg-blue-500'
              : 'bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500'
          }`}
        />
      </div>
    )}
    </div>
  );
}
