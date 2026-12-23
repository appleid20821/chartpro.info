import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import type { ActiveIndicatorConfig } from './technicalIndicators';
import { DEFAULT_CHART_STYLE, type ChartStyleConfig } from './chartStylePrefs';

export type ChartGridLayout = 1 | 2 | 4 | 8 | 16;

export interface ChartGridLayoutMeta {
  count: ChartGridLayout;
  cols: number;
  rows: number;
  label: string;
  shortLabel: string;
  vipOnly: boolean;
}

export const CHART_GRID_LAYOUTS: ChartGridLayoutMeta[] = [
  { count: 1, cols: 1, rows: 1, label: 'تک چارت (۱×۱)', shortLabel: '1', vipOnly: false },
  { count: 2, cols: 2, rows: 1, label: 'دو چارت همزمان (۲×۱)', shortLabel: '2', vipOnly: false },
  { count: 4, cols: 2, rows: 2, label: 'چهار چارت همزمان (۲×۲)', shortLabel: '4', vipOnly: true },
  { count: 8, cols: 4, rows: 2, label: 'هشت چارت همزمان (۴×۲)', shortLabel: '8', vipOnly: true },
  { count: 16, cols: 4, rows: 4, label: 'شانزده چارت همزمان (۴×۴)', shortLabel: '16', vipOnly: true },
];

export const MAX_MULTI_CHARTS = 16;

function makeCexPair(base: string, name: string): MarketPair {
  return {
    id: `cex:${base}USDT`,
    marketType: 'cex',
    displayPair: `${base} / USDT`,
    baseSymbol: base,
    quoteSymbol: 'USDT',
    baseName: name,
    symbol: `${base}USDT`,
    cexSources: ['binance', 'mexc'],
  };
}

export const MULTI_CHART_DEFAULT_PAIRS: MarketPair[] = [
  makeCexPair('ETH', 'Ethereum'),
  makeCexPair('BTC', 'Bitcoin'),
  makeCexPair('SOL', 'Solana'),
  makeCexPair('BNB', 'BNB'),
  makeCexPair('XRP', 'XRP'),
  makeCexPair('DOGE', 'Dogecoin'),
  makeCexPair('ADA', 'Cardano'),
  makeCexPair('AVAX', 'Avalanche'),
  makeCexPair('LINK', 'Chainlink'),
  makeCexPair('SUI', 'Sui'),
  makeCexPair('TON', 'Toncoin'),
  makeCexPair('ARB', 'Arbitrum'),
  makeCexPair('OP', 'Optimism'),
  makeCexPair('NEAR', 'NEAR Protocol'),
  makeCexPair('LTC', 'Litecoin'),
  makeCexPair('PEPE', 'Pepe'),
];

export interface ChartPaneConfig {
  index: number;
  pair: MarketPair;
  timeframe: Timeframe;
  historyLimit: number;
  script: string;
  appliedScript: string;
  activePresetId: string;
  activeSavedScriptId: string | null;
  activeCatalogScriptId: string | null;
  settings: BacktestSettings;
  activeIndicators: ActiveIndicatorConfig[];
  showVolume: boolean;
  showIndicators: boolean;
  showMarkers: boolean;
  showForexSessions: boolean;
  chartStyle: ChartStyleConfig;
  selectedTimezone: string;
}

export interface PersistedMultiChartState {
  layout: ChartGridLayout;
  activePaneIndex: number;
  panes: ChartPaneConfig[];
  allLive?: boolean;
  syncCrosshair?: boolean;
}

export function createDefaultPane(
  index: number,
  seed: {
    pair?: MarketPair;
    timeframe: Timeframe;
    historyLimit: number;
    script: string;
    appliedScript?: string;
    activePresetId: string;
    activeSavedScriptId: string | null;
    activeCatalogScriptId: string | null;
    settings: BacktestSettings;
    activeIndicators?: ActiveIndicatorConfig[];
    showVolume?: boolean;
    showIndicators?: boolean;
    showMarkers?: boolean;
    showForexSessions?: boolean;
    chartStyle?: ChartStyleConfig;
    selectedTimezone?: string;
  }
): ChartPaneConfig {
  const defaultPair = MULTI_CHART_DEFAULT_PAIRS[index % MULTI_CHART_DEFAULT_PAIRS.length];
  return {
    index,
    pair: seed.pair ? { ...seed.pair } : { ...defaultPair },
    timeframe: seed.timeframe,
    historyLimit: seed.historyLimit,
    script: seed.script,
    appliedScript: seed.appliedScript ?? seed.script,
    activePresetId: seed.activePresetId,
    activeSavedScriptId: seed.activeSavedScriptId,
    activeCatalogScriptId: seed.activeCatalogScriptId,
    settings: { ...seed.settings },
    activeIndicators: seed.activeIndicators ? seed.activeIndicators.map((ind) => ({ ...ind, params: { ...ind.params } })) : [],
    showVolume: seed.showVolume ?? false,
    showIndicators: seed.showIndicators ?? false,
    showMarkers: seed.showMarkers ?? true,
    showForexSessions: seed.showForexSessions ?? false,
    chartStyle: seed.chartStyle ? { ...seed.chartStyle } : { ...DEFAULT_CHART_STYLE },
    selectedTimezone: seed.selectedTimezone ?? 'Asia/Tehran',
  };
}

export function ensureSixteenPanes(
  existing: ChartPaneConfig[],
  baseSeed: Parameters<typeof createDefaultPane>[1]
): ChartPaneConfig[] {
  const out: ChartPaneConfig[] = [];
  for (let i = 0; i < MAX_MULTI_CHARTS; i++) {
    const found = existing[i];
    if (found && found.pair && found.pair.displayPair && typeof found.script === 'string') {
      out.push({
        ...createDefaultPane(i, baseSeed),
        ...found,
        index: i,
        settings: { ...baseSeed.settings, ...(found.settings || {}) },
        chartStyle: { ...DEFAULT_CHART_STYLE, ...(found.chartStyle || {}) },
        activeIndicators: Array.isArray(found.activeIndicators) ? found.activeIndicators : [],
      });
    } else {
      // Pane 0 inherits baseSeed.pair; panes 1..15 start with diverse popular pairs
      out.push(
        createDefaultPane(i, {
          ...baseSeed,
          pair: i === 0 ? baseSeed.pair : MULTI_CHART_DEFAULT_PAIRS[i % MULTI_CHART_DEFAULT_PAIRS.length],
        })
      );
    }
  }
  return out;
}

function storageKeyForScope(scopeKey: string): string {
  const safe = scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160) || 'guest';
  return `ethlab_multichart_v1_${safe}`;
}

export function loadMultiChartWorkspace(
  scopeKey: string,
  baseSeed: Parameters<typeof createDefaultPane>[1]
): PersistedMultiChartState {
  const fallback: PersistedMultiChartState = {
    layout: 1,
    activePaneIndex: 0,
    panes: ensureSixteenPanes([], baseSeed),
    allLive: true,
    syncCrosshair: true,
  };
  try {
    const raw = window.localStorage.getItem(storageKeyForScope(scopeKey));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedMultiChartState>;
    const validLayouts: ChartGridLayout[] = [1, 2, 4, 8, 16];
    const layout: ChartGridLayout = validLayouts.includes(parsed.layout as ChartGridLayout)
      ? (parsed.layout as ChartGridLayout)
      : 1;
    const panes = ensureSixteenPanes(Array.isArray(parsed.panes) ? parsed.panes : [], baseSeed);
    const rawIdx = typeof parsed.activePaneIndex === 'number' ? Math.floor(parsed.activePaneIndex) : 0;
    const activePaneIndex = Math.max(0, Math.min(layout - 1, rawIdx));
    const allLive = typeof parsed.allLive === 'boolean' ? parsed.allLive : true;
    const syncCrosshair = typeof parsed.syncCrosshair === 'boolean' ? parsed.syncCrosshair : true;
    return { layout, activePaneIndex, panes, allLive, syncCrosshair };
  } catch {
    return fallback;
  }
}

export function saveMultiChartWorkspace(scopeKey: string, state: PersistedMultiChartState): void {
  try {
    window.localStorage.setItem(storageKeyForScope(scopeKey), JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
