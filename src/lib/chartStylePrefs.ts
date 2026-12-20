export type ChartMarkerShape = 'arrowUp' | 'arrowDown' | 'circle' | 'square';

export interface ChartStyleConfig {
  // Candles
  candleUpColor: string;
  candleDownColor: string;
  wickUpColor: string;
  wickDownColor: string;
  candleBorderVisible: boolean;
  borderUpColor: string;
  borderDownColor: string;

  // Canvas & Grid
  useCustomBg: boolean;
  backgroundColor: string;
  gridColor: string;
  gridOpacity: number;
  crosshairColor: string;

  // Volume
  volumeUpColor: string;
  volumeDownColor: string;
  volumeOpacity: number;

  // Signals & Markers
  markerSize: number;
  longEntryColor: string;
  longEntryShape: ChartMarkerShape;
  shortEntryColor: string;
  shortEntryShape: ChartMarkerShape;
  tpExitColor: string;
  tpExitShape: ChartMarkerShape;
  slExitColor: string;
  slExitShape: ChartMarkerShape;
  tslExitColor: string;
  tslExitShape: ChartMarkerShape;
  signalExitColor: string;
  signalExitShape: ChartMarkerShape;

  // Trailing Stop Exact Exit Tick Line inside Candle
  showTrailingExitTicks: boolean;
  trailingExitTickColor: string;
  trailingExitTickWidth: number;
  trailingExitTickStyle: 'solid' | 'dashed';
  trailingExitTickDot: boolean;

  // Live Risk Lines
  riskEntryLongColor: string;
  riskEntryShortColor: string;
  riskSlColor: string;
  riskTpColor: string;
  riskTrailColor: string;

  // On-Chart Quick Trading & Per-Exchange Spot/Futures Settings
  showChartTradeBar: boolean;
  showTradeLinesOnChart: boolean;
  showTradePositionsDock: boolean;
  tradingExchange: TradingExchangeId;
  exchangeMarketModes: Record<TradingExchangeId, 'spot' | 'futures'>;
  tradingOrderSize: string;
  tradingLeverage: number;
  tradingMarginMode: 'isolated' | 'cross';
  tradingOrderType: 'market' | 'limit';
}

export type TradingExchangeId =
  | 'lbank'
  | 'okx'
  | 'bybit'
  | 'bitget'
  | 'mexc'
  | 'tabdeal'
  | 'bingx'
  | 'hyperliquid'
  | 'pionex_bingx'
  | 'threecommas'
  | 'paper';

export const DEFAULT_EXCHANGE_MARKET_MODES: Record<TradingExchangeId, 'spot' | 'futures'> = {
  lbank: 'spot',
  okx: 'futures',
  bybit: 'futures',
  bitget: 'futures',
  mexc: 'futures',
  tabdeal: 'futures',
  bingx: 'futures',
  hyperliquid: 'futures',
  pionex_bingx: 'futures',
  threecommas: 'spot',
  paper: 'futures',
};

export const DEFAULT_CHART_STYLE: ChartStyleConfig = {
  candleUpColor: '#10B981',
  candleDownColor: '#F43F5E',
  wickUpColor: '#10B981',
  wickDownColor: '#F43F5E',
  candleBorderVisible: false,
  borderUpColor: '#10B981',
  borderDownColor: '#F43F5E',

  useCustomBg: false,
  backgroundColor: '#0D121D',
  gridColor: '#94A3B8',
  gridOpacity: 0.06,
  crosshairColor: '#94A3B8',

  volumeUpColor: '#10B981',
  volumeDownColor: '#F43F5E',
  volumeOpacity: 0.3,

  markerSize: 0.7,
  longEntryColor: '#10B981',
  longEntryShape: 'arrowUp',
  shortEntryColor: '#F43F5E',
  shortEntryShape: 'arrowDown',
  tpExitColor: '#10B981',
  tpExitShape: 'circle',
  slExitColor: '#F43F5E',
  slExitShape: 'circle',
  tslExitColor: '#F59E0B',
  tslExitShape: 'circle',
  signalExitColor: '#94A3B8',
  signalExitShape: 'circle',

  showTrailingExitTicks: true,
  trailingExitTickColor: '#F59E0B',
  trailingExitTickWidth: 1.5,
  trailingExitTickStyle: 'solid',
  trailingExitTickDot: true,

  riskEntryLongColor: '#3B82F6',
  riskEntryShortColor: '#A855F7',
  riskSlColor: '#F43F5E',
  riskTpColor: '#10B981',
  riskTrailColor: '#F59E0B',

  showChartTradeBar: true,
  showTradeLinesOnChart: true,
  showTradePositionsDock: true,
  tradingExchange: 'lbank',
  exchangeMarketModes: { ...DEFAULT_EXCHANGE_MARKET_MODES },
  tradingOrderSize: '100',
  tradingLeverage: 10,
  tradingMarginMode: 'isolated',
  tradingOrderType: 'market',
};

const VALID_TRADING_EXCHANGES: ReadonlySet<string> = new Set<TradingExchangeId>([
  'lbank',
  'okx',
  'bybit',
  'bitget',
  'mexc',
  'tabdeal',
  'bingx',
  'hyperliquid',
  'pionex_bingx',
  'threecommas',
  'paper',
]);

function sanitizeExchangeMarketModes(raw: unknown): Record<TradingExchangeId, 'spot' | 'futures'> {
  const base: Record<TradingExchangeId, 'spot' | 'futures'> = { ...DEFAULT_EXCHANGE_MARKET_MODES };
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    for (const key of Object.keys(base) as TradingExchangeId[]) {
      if (rec[key] === 'spot' || rec[key] === 'futures') {
        base[key] = rec[key] as 'spot' | 'futures';
      }
    }
  }
  return base;
}

const VALID_SHAPES: ReadonlySet<string> = new Set(['arrowUp', 'arrowDown', 'circle', 'square']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeColor(v: unknown, fallback: string): string {
  return typeof v === 'string' && HEX_COLOR_RE.test(v.trim()) ? v.trim() : fallback;
}

function sanitizeShape(v: unknown, fallback: ChartMarkerShape): ChartMarkerShape {
  return typeof v === 'string' && VALID_SHAPES.has(v) ? (v as ChartMarkerShape) : fallback;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeChartStyle(raw: unknown): ChartStyleConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_CHART_STYLE;
  return {
    candleUpColor: sanitizeColor(obj.candleUpColor, d.candleUpColor),
    candleDownColor: sanitizeColor(obj.candleDownColor, d.candleDownColor),
    wickUpColor: sanitizeColor(obj.wickUpColor, d.wickUpColor),
    wickDownColor: sanitizeColor(obj.wickDownColor, d.wickDownColor),
    candleBorderVisible: typeof obj.candleBorderVisible === 'boolean' ? obj.candleBorderVisible : d.candleBorderVisible,
    borderUpColor: sanitizeColor(obj.borderUpColor, d.borderUpColor),
    borderDownColor: sanitizeColor(obj.borderDownColor, d.borderDownColor),

    useCustomBg: typeof obj.useCustomBg === 'boolean' ? obj.useCustomBg : d.useCustomBg,
    backgroundColor: sanitizeColor(obj.backgroundColor, d.backgroundColor),
    gridColor: sanitizeColor(obj.gridColor, d.gridColor),
    gridOpacity: clampNum(obj.gridOpacity, 0, 0.35, d.gridOpacity),
    crosshairColor: sanitizeColor(obj.crosshairColor, d.crosshairColor),

    volumeUpColor: sanitizeColor(obj.volumeUpColor, d.volumeUpColor),
    volumeDownColor: sanitizeColor(obj.volumeDownColor, d.volumeDownColor),
    volumeOpacity: clampNum(obj.volumeOpacity, 0.05, 0.85, d.volumeOpacity),

    markerSize: clampNum(obj.markerSize, 0.4, 1.5, d.markerSize),
    longEntryColor: sanitizeColor(obj.longEntryColor, d.longEntryColor),
    longEntryShape: sanitizeShape(obj.longEntryShape, d.longEntryShape),
    shortEntryColor: sanitizeColor(obj.shortEntryColor, d.shortEntryColor),
    shortEntryShape: sanitizeShape(obj.shortEntryShape, d.shortEntryShape),
    tpExitColor: sanitizeColor(obj.tpExitColor, d.tpExitColor),
    tpExitShape: sanitizeShape(obj.tpExitShape, d.tpExitShape),
    slExitColor: sanitizeColor(obj.slExitColor, d.slExitColor),
    slExitShape: sanitizeShape(obj.slExitShape, d.slExitShape),
    tslExitColor: sanitizeColor(obj.tslExitColor, d.tslExitColor),
    tslExitShape: sanitizeShape(obj.tslExitShape, d.tslExitShape),
    signalExitColor: sanitizeColor(obj.signalExitColor, d.signalExitColor),
    signalExitShape: sanitizeShape(obj.signalExitShape, d.signalExitShape),

    showTrailingExitTicks:
      typeof obj.showTrailingExitTicks === 'boolean' ? obj.showTrailingExitTicks : d.showTrailingExitTicks,
    trailingExitTickColor: sanitizeColor(obj.trailingExitTickColor, d.trailingExitTickColor),
    trailingExitTickWidth: clampNum(obj.trailingExitTickWidth, 1, 3, d.trailingExitTickWidth),
    trailingExitTickStyle: obj.trailingExitTickStyle === 'dashed' ? 'dashed' : 'solid',
    trailingExitTickDot:
      typeof obj.trailingExitTickDot === 'boolean' ? obj.trailingExitTickDot : d.trailingExitTickDot,

    riskEntryLongColor: sanitizeColor(obj.riskEntryLongColor, d.riskEntryLongColor),
    riskEntryShortColor: sanitizeColor(obj.riskEntryShortColor, d.riskEntryShortColor),
    riskSlColor: sanitizeColor(obj.riskSlColor, d.riskSlColor),
    riskTpColor: sanitizeColor(obj.riskTpColor, d.riskTpColor),
    riskTrailColor: sanitizeColor(obj.riskTrailColor, d.riskTrailColor),

    showChartTradeBar:
      typeof obj.showChartTradeBar === 'boolean' ? obj.showChartTradeBar : d.showChartTradeBar,
    showTradeLinesOnChart:
      typeof obj.showTradeLinesOnChart === 'boolean' ? obj.showTradeLinesOnChart : d.showTradeLinesOnChart,
    showTradePositionsDock:
      typeof obj.showTradePositionsDock === 'boolean' ? obj.showTradePositionsDock : d.showTradePositionsDock,
    tradingExchange:
      typeof obj.tradingExchange === 'string' && VALID_TRADING_EXCHANGES.has(obj.tradingExchange)
        ? (obj.tradingExchange as TradingExchangeId)
        : d.tradingExchange,
    exchangeMarketModes: sanitizeExchangeMarketModes(obj.exchangeMarketModes),
    tradingOrderSize:
      typeof obj.tradingOrderSize === 'string' && obj.tradingOrderSize.trim()
        ? obj.tradingOrderSize.trim().slice(0, 24)
        : d.tradingOrderSize,
    tradingLeverage: Math.round(clampNum(obj.tradingLeverage, 1, 125, d.tradingLeverage)),
    tradingMarginMode: obj.tradingMarginMode === 'cross' ? 'cross' : 'isolated',
    tradingOrderType: obj.tradingOrderType === 'limit' ? 'limit' : 'market',
  };
}

function getStorageKey(scopeKey: string): string {
  const safe = (scopeKey || 'guest').replace(/[^a-zA-Z0-9:_-]/g, '_');
  return `ethlab_chart_style_v1_${safe}`;
}

export function loadChartStyle(scopeKey: string): ChartStyleConfig {
  try {
    const raw = window.localStorage.getItem(getStorageKey(scopeKey));
    if (!raw) return { ...DEFAULT_CHART_STYLE };
    return sanitizeChartStyle(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHART_STYLE };
  }
}

export function saveChartStyle(scopeKey: string, config: ChartStyleConfig): void {
  try {
    window.localStorage.setItem(getStorageKey(scopeKey), JSON.stringify(config));
  } catch {
    // ignore storage quota failures
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = HEX_COLOR_RE.test(hex) ? hex : '#94A3B8';
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha)).toFixed(2)})`;
}

export interface ChartStylePreset {
  id: string;
  label: string;
  patch: Partial<ChartStyleConfig>;
}

export const CHART_STYLE_PRESETS: ChartStylePreset[] = [
  {
    id: 'classic',
    label: 'کلاسیک',
    patch: { ...DEFAULT_CHART_STYLE },
  },
  {
    id: 'tradingview',
    label: 'تریدینگ‌ویو',
    patch: {
      candleUpColor: '#26A69A',
      candleDownColor: '#EF5350',
      wickUpColor: '#26A69A',
      wickDownColor: '#EF5350',
      volumeUpColor: '#26A69A',
      volumeDownColor: '#EF5350',
      longEntryColor: '#26A69A',
      shortEntryColor: '#EF5350',
      tslExitColor: '#FFB300',
      trailingExitTickColor: '#FFB300',
      useCustomBg: true,
      backgroundColor: '#131722',
    },
  },
  {
    id: 'cyber',
    label: 'نئون آبی/نارنجی',
    patch: {
      candleUpColor: '#06B6D4',
      candleDownColor: '#F97316',
      wickUpColor: '#22D3EE',
      wickDownColor: '#FB923C',
      volumeUpColor: '#06B6D4',
      volumeDownColor: '#F97316',
      longEntryColor: '#22D3EE',
      shortEntryColor: '#F97316',
      tpExitColor: '#34D399',
      slExitColor: '#FB7185',
      tslExitColor: '#FACC15',
      trailingExitTickColor: '#FACC15',
      useCustomBg: true,
      backgroundColor: '#090D16',
    },
  },
  {
    id: 'mono',
    label: 'تک‌رنگ حرفه‌ای',
    patch: {
      candleUpColor: '#E2E8F0',
      candleDownColor: '#475569',
      wickUpColor: '#CBD5E1',
      wickDownColor: '#64748B',
      candleBorderVisible: true,
      borderUpColor: '#F8FAFC',
      borderDownColor: '#64748B',
      volumeUpColor: '#94A3B8',
      volumeDownColor: '#475569',
      longEntryColor: '#38BDF8',
      shortEntryColor: '#F43F5E',
      tslExitColor: '#F59E0B',
      trailingExitTickColor: '#F59E0B',
      useCustomBg: false,
    },
  },
];
