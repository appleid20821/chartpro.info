export type Timeframe =
  | '1s'
  | '5s'
  | '10s'
  | '15s'
  | '30s'
  | '45s'
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1d'
  | '1w';

export type MarketType =
  | 'cex'
  | 'mexc_futures'
  | 'tabdeal_futures'
  | 'hyperliquid_futures'
  | 'dex'
  | 'forex';

export type ForexCategory = 'major' | 'minor' | 'metal' | 'exotic';

export interface MarketPair {
  id: string;
  marketType: MarketType;
  displayPair: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseName?: string;
  // CEX fields
  symbol?: string;
  cexSources?: ('binance' | 'mexc' | 'tabdeal' | 'hyperliquid')[];
  // Forex & Metals fields
  forexCategory?: ForexCategory;
  forexSource?: string;
  priceDecimals?: number;
  // DEX fields
  chainId?: string;
  chainLabel?: string;
  dexId?: string;
  dexLabel?: string;
  pairAddress?: string;
  baseAddress?: string;
  quoteAddress?: string;
  // Snapshot stats returned from search
  priceUsd?: number;
  priceChange5m?: number;
  priceChange24h?: number;
  volume30dUsd?: number;
  volume7dUsd?: number;
  volume24hUsd?: number;
  volume6hUsd?: number;
  volume1hUsd?: number;
  volume30mUsd?: number;
  volume15mUsd?: number;
  volume5mUsd?: number;
  txns24h?: number;
  liquidityUsd?: number;
  pairCreatedAt?: number; // Unix timestamp in milliseconds
  feeTierPct?: number | null; // e.g. 0.01, 0.05, 0.25, 0.3, 1
  feeTierSource?: 'exact' | 'protocol' | 'unknown';
  fees5mUsd?: number | null; // volume5mUsd * (feeTierPct / 100)
  fees30mUsd?: number | null;
  fees1hUsd?: number | null;
  fees24hUsd?: number | null; // volume24hUsd * (feeTierPct / 100)
  feeChange10mPct?: number | null; // % change in fee rate vs prior 10m window
  feeChange30mPct?: number | null; // % change in fees last 30m vs prior 30m
  feeChange1hPct?: number | null; // % change in fees last 1h vs prior 5h avg/hr
  txns5m?: number;
}

export const DEFAULT_MARKET_PAIR: MarketPair = {
  id: 'cex:ETHUSDT',
  marketType: 'cex',
  displayPair: 'ETH / USDT',
  baseSymbol: 'ETH',
  quoteSymbol: 'USDT',
  baseName: 'Ethereum',
  symbol: 'ETHUSDT',
  cexSources: ['binance', 'mexc'],
};

export interface Candle {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Ticker24h {
  symbol: string;
  exchange: string;
  lastPrice: number;
  priceChange: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  openPrice: number;
  bidPrice?: number;
  askPrice?: number;
  liquidityUsd?: number;
  baseAddress?: string;
  quoteAddress?: string;
  pairAddress?: string;
  updatedAt: number;
}

export type TrailingStopType = 'percent' | 'atr' | 'swing' | 'step' | 'parabolic';
export type PositionSizeMode = 'percent' | 'fixed_usd';
export type TradeDirection = 'both' | 'long_only' | 'short_only';
export type MarginMode = 'isolated' | 'cross';
export type EntryCandleSizeMode = 'range' | 'body' | 'shadow' | 'upper_shadow' | 'lower_shadow';
export type EntryCandleDirection = 'any' | 'bullish' | 'bearish';
export type EntryCandleFilterLogic = 'any' | 'all';

export interface EntryCandleFilterRule {
  id: string;
  enabled: boolean;
  mode: EntryCandleSizeMode;
  maxPct: number;
  direction: EntryCandleDirection;
}

export interface PostSlCooldownFilter {
  enabled: boolean;
  consecutiveSlCount: number; // 1..10
  cooldownBars: number; // 1..200
}

export interface AtrVolatilityFilter {
  enabled: boolean;
  period: number; // 2..200
  minAtrPct: number; // 0 = off
  maxAtrPct: number; // 0 = off
}

export interface VolumeRatioFilter {
  enabled: boolean;
  maPeriod: number; // 2..200
  minRatio: number; // 0 = off
  maxRatio: number; // 0 = off
}

export interface SessionTimeFilter {
  enabled: boolean;
  mode: 'block' | 'allow';
  hoursUtc: number[]; // 0..23
  daysUtc: number[]; // 0=Sun..6=Sat
}

export type TrendEmaRelationMode = 'with_trend' | 'counter_trend';

export interface TrendAdxFilter {
  enabled: boolean;
  emaEnabled: boolean;
  emaPeriod: number; // 5..500
  emaMode: TrendEmaRelationMode;
  adxEnabled: boolean;
  adxPeriod: number; // 2..100
  minAdx: number; // 0 = off
  maxAdx: number; // 0 = off
}

export interface PostWinAlertSkipFilter {
  enabled: boolean;
  minProfitPct: number; // e.g. 2 = >= +2% net profit on a closed winning trade
  skipTradesCount: number; // 1..50 subsequent trade signals whose alert is skipped
}

export interface EntryFiltersConfig {
  postSlCooldown?: PostSlCooldownFilter;
  postWinAlertSkip?: PostWinAlertSkipFilter;
  atrVolatility?: AtrVolatilityFilter;
  volumeRatio?: VolumeRatioFilter;
  sessionTime?: SessionTimeFilter;
  trendAdx?: TrendAdxFilter;
}

export interface FilteredEntryBreakdown {
  candleSize: number;
  postSlCooldown: number;
  postWinAlertSkip?: number;
  atrVolatility: number;
  volumeRatio: number;
  sessionTime: number;
  trendAdx: number;
}

export interface BacktestSettings {
  initialCapital: number;
  positionSizePct: number; // % of initial capital per trade
  positionSizeMode?: PositionSizeMode; // 'percent' (% of initial capital) or 'fixed_usd' (fixed USDT per trade)
  positionSizeUsd?: number; // fixed dollar stake per trade when positionSizeMode === 'fixed_usd'
  compoundProfit?: boolean; // when fixed_usd: reinvest realized profits into each trade size
  compoundProfitPct?: number; // 1..100% of realized profit reinvested when compoundProfit is true (default 100)
  commissionPct: number; // per side, e.g. 0.05 = 0.05%
  stopLossPct: number; // 0 = disabled
  takeProfitPct: number; // 0 = disabled
  allowShort: boolean;
  tradeDirection?: TradeDirection; // 'both' | 'long_only' | 'short_only'
  ignoreOppositeSignalExit?: boolean; // in long_only/short_only mode, do not close open position on opposite entry signal
  reverseSignals?: boolean; // invert Long <-> Short entries
  // Independent toggles & advanced Trailing Stop configuration
  stopLossEnabled?: boolean;
  takeProfitEnabled?: boolean;
  trailingStopEnabled?: boolean;
  trailingStopType?: TrailingStopType;
  trailingStopPct?: number; // % distance behind peak/trough (percent / step)
  trailingActivationPct?: number; // % favorable profit required before trailing activates (0 = immediate)
  trailingAtrPeriod?: number; // ATR lookback for atr/chandelier mode
  trailingAtrMult?: number; // ATR multiplier for atr/chandelier mode
  trailingSwingLookback?: number; // N-bar lookback for swing high/low trailing mode
  trailingStepPct?: number; // discrete step increment % for step/breakeven-ladder mode
  trailingSarStep?: number; // acceleration step for parabolic SAR mode (e.g. 0.02)
  trailingSarMax?: number; // max acceleration factor for parabolic SAR mode (e.g. 0.2)
  showRiskLevelsOnChart?: boolean; // draw SL / TP / Trailing Stop overlays & live lines on chart
  // Leverage & Liquidation Simulation (Isolated / Cross)
  liquidationEnabled?: boolean;
  leverage?: number; // 1..125x
  marginMode?: MarginMode; // 'isolated' | 'cross'
  // Entry alert pre-close timing (ms before candle close; 0 = off, applies to NEW ENTRIES only, never exits/TSL)
  entryPreCloseMs?: number;
  // Entry trigger candle-size filter (skip new entries & exchange alerts when current candle matches filter rules)
  maxEntryCandleSizeEnabled?: boolean;
  maxEntryCandleSizePct?: number; // legacy single-rule fallback (e.g. 2 = skip entry if candle size > 2%)
  maxEntryCandleSizeMode?: EntryCandleSizeMode; // legacy single-rule fallback
  maxEntryCandleDirection?: EntryCandleDirection; // legacy single-rule fallback
  entryCandleFilterRules?: EntryCandleFilterRule[]; // simultaneous multi-rule list
  entryCandleFilterLogic?: EntryCandleFilterLogic; // 'any' (OR, default) | 'all' (AND)
  // Pro Entry Filters suite (Post-SL Cooldown, ATR Volatility, Volume Ratio, Session/Time, EMA Trend & ADX)
  entryFilters?: EntryFiltersConfig;
}

export interface PlotLine {
  title: string;
  color: string;
  isOverlay: boolean;
  values: Float64Array;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  lineWidth?: number;
}

export interface LiveRiskLevels {
  direction: 'long' | 'short';
  entryPrice: number;
  entryTime: number;
  fixedStopPrice: number | null;
  trailingStopPrice: number | null;
  effectiveStopPrice: number | null;
  takeProfitPrice: number | null;
  trailingType?: TrailingStopType;
  trailingActivated?: boolean;
  /** True when this open position's alert was skipped by the Post-Win Alert Skip filter */
  alertSkipped?: boolean;
}

export interface LockedRiskExit {
  entryTime: number;
  direction: 'long' | 'short';
  exitTime: number;
  exitPrice: number;
  exitReason: 'حد سود' | 'حد ضرر' | 'استاپ تریل' | 'لیکویید';
}

export interface TradeRecord {
  id: number;
  direction: 'long' | 'short';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  pnl: number;
  pnlPct: number;
  commission: number;
  barsHeld: number;
  exitReason: 'سیگنال' | 'حد سود' | 'حد ضرر' | 'استاپ تریل' | 'لیکویید' | 'بسته در پایان';
  /** Exact fixed SL / trailing stop / TP line level that triggered this risk exit (unclamped by candle open gap) */
  riskLevelPrice?: number;
  liquidationPrice?: number;
  leverage?: number;
  marginMode?: MarginMode;
  marginUsed?: number;
  /** True when this trade's alert was skipped by the Post-Win Alert Skip filter */
  alertSkipped?: boolean;
}

export type ChartMarkerKind =
  | 'longEntry'
  | 'shortEntry'
  | 'takeProfit'
  | 'stopLoss'
  | 'trailingStop'
  | 'liquidation'
  | 'signalExit'
  | 'alertSkipped';

export interface LiquidationEvent {
  tradeId: number;
  direction: 'long' | 'short';
  entryTime: number;
  time: number; // liquidation candle time (unix sec)
  entryPrice: number;
  liquidationPrice: number;
  leverage: number;
  marginMode: MarginMode;
  lossUsd: number;
  marginUsed: number;
}

export interface ChartMarker {
  time: number;
  position: 'belowBar' | 'aboveBar';
  color: string;
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  text: string;
  kind?: ChartMarkerKind;
  alertSkipped?: boolean;
}

export interface TrailingStopExitPoint {
  id: number;
  time: number;
  price: number;
  direction: 'long' | 'short';
}

export interface BacktestMetrics {
  netProfit: number;
  netProfitPct: number;
  finalEquity: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  grossProfit: number;
  grossLoss: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  buyAndHoldPct: number;
  liquidationCount?: number;
  totalLiquidatedLoss?: number;
  filteredEntryCount?: number;
  filteredEntryBreakdown?: FilteredEntryBreakdown;
}

export interface BacktestResult {
  strategyName: string;
  metrics: BacktestMetrics;
  trades: TradeRecord[];
  equityCurve: { time: number; value: number }[];
  plots: PlotLine[];
  markers: ChartMarker[];
  liquidations?: LiquidationEvent[];
  liveRiskLevels?: LiveRiskLevels | null;
  error?: string;
}

export interface StrategyPreset {
  id: string;
  name: string;
  description: string;
  code: string;
  recommendedTimeframe: Timeframe;
}
