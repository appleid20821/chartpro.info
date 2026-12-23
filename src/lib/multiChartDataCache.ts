import type { BacktestResult, Candle, MarketPair, BacktestSettings, Timeframe } from '../types/market';

interface CachedCandlesEntry {
  candles: Candle[];
  source: string;
  fetchedAtMs: number;
}

interface CachedFullHistoryEntry {
  candles: Candle[];
  source: string;
  effectiveLimit: number;
  fetchedAtMs: number;
}

const CACHE_TTL_MS = 90_000;
const FULL_HISTORY_TTL_MS = 180_000;
const MAX_FULL_HISTORY_ENTRIES = 16;
const MAX_FULL_HISTORY_CANDLES = 350_000;
const MAX_TOTAL_FULL_HISTORY_CANDLES = 650_000;
const MAX_TILE_FETCH_CANDLES = 10_000;
const MAX_CONCURRENT_FETCHES = 8;
const MAX_BACKTEST_CACHE_ENTRIES = 32;

const candleCache = new Map<string, CachedCandlesEntry>();
const fullHistoryCache = new Map<string, CachedFullHistoryEntry>();
const inFlightRequests = new Map<string, Promise<CachedCandlesEntry>>();
const backtestResultCache = new Map<string, BacktestResult>();
const settingsHashCache = new WeakMap<BacktestSettings, string>();

let activeFetches = 0;
const waitQueue: Array<() => void> = [];

function fnv1aHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function getSettingsSignature(settings: BacktestSettings): string {
  const cached = settingsHashCache.get(settings);
  if (cached !== undefined) return cached;
  const sig = fnv1aHash(JSON.stringify(settings));
  settingsHashCache.set(settings, sig);
  return sig;
}

function buildBacktestCacheKey(
  candles: Candle[],
  script: string,
  settings: BacktestSettings,
  lockedKey = ''
): string | null {
  const len = candles.length;
  if (len === 0) return null;
  const first = candles[0];
  const last = candles[len - 1];
  const mid = candles[len >> 1];
  const scriptSig = `${script.length}:${fnv1aHash(script)}`;
  const settingsSig = getSettingsSignature(settings);
  return `${len}:${first.time}:${mid.time}:${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}|${scriptSig}|${settingsSig}|${lockedKey}`;
}

export function getCachedBacktestResult(
  candles: Candle[],
  script: string,
  settings: BacktestSettings,
  lockedKey = ''
): BacktestResult | null {
  const key = buildBacktestCacheKey(candles, script, settings, lockedKey);
  if (!key) return null;
  const hit = backtestResultCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  backtestResultCache.delete(key);
  backtestResultCache.set(key, hit);
  return hit;
}

export function setCachedBacktestResult(
  candles: Candle[],
  script: string,
  settings: BacktestSettings,
  result: BacktestResult,
  lockedKey = ''
): void {
  const key = buildBacktestCacheKey(candles, script, settings, lockedKey);
  if (!key) return;
  backtestResultCache.delete(key);
  backtestResultCache.set(key, result);
  while (backtestResultCache.size > MAX_BACKTEST_CACHE_ENTRIES) {
    const oldestKey = backtestResultCache.keys().next().value;
    if (oldestKey === undefined) break;
    backtestResultCache.delete(oldestKey);
  }
}

function acquireSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeFetches++;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeFetches = Math.max(0, activeFetches - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export function buildMultiChartMarketQuery(pair: MarketPair): string {
  const params = new URLSearchParams();
  params.set('marketType', pair.marketType);
  if (pair.marketType === 'dex' && pair.chainId && pair.pairAddress) {
    params.set('chainId', pair.chainId);
    params.set('pairAddress', pair.pairAddress);
  } else {
    params.set('symbol', pair.symbol || 'ETHUSDT');
  }
  return params.toString();
}

export function makeMultiChartCacheKey(pair: MarketPair, timeframe: Timeframe): string {
  const idPart =
    pair.marketType === 'dex' && pair.chainId && pair.pairAddress
      ? `dex:${pair.chainId}:${pair.pairAddress.toLowerCase()}`
      : `${pair.marketType}:${(pair.symbol || pair.id || 'ETHUSDT').toUpperCase()}`;
  return `${idPart}::${timeframe}`;
}

export function getCachedPaneCandles(pair: MarketPair, timeframe: Timeframe): CachedCandlesEntry | null {
  const key = makeMultiChartCacheKey(pair, timeframe);
  const light = candleCache.get(key);
  if (light && light.candles.length > 0) {
    return light;
  }
  const full = fullHistoryCache.get(key);
  if (full && full.candles.length > 0) {
    const slice =
      full.candles.length > 1500 ? full.candles.slice(full.candles.length - 1500) : full.candles;
    return { candles: slice, source: full.source, fetchedAtMs: full.fetchedAtMs };
  }
  return null;
}

export function seedCachedPaneCandles(
  pair: MarketPair,
  timeframe: Timeframe,
  candles: Candle[],
  source = 'Market API'
): void {
  if (!candles || candles.length === 0) return;
  // Store up to the latest 1,500 candles for instant pane switching without bloating memory
  const slice = candles.length > 1500 ? candles.slice(candles.length - 1500) : candles;
  candleCache.set(makeMultiChartCacheKey(pair, timeframe), {
    candles: slice,
    source,
    fetchedAtMs: Date.now(),
  });
}

function getTotalFullHistoryCandles(): number {
  let total = 0;
  for (const entry of fullHistoryCache.values()) {
    total += entry.candles.length;
  }
  return total;
}

export function seedFullPaneHistory(
  pair: MarketPair,
  timeframe: Timeframe,
  effectiveLimit: number,
  candles: Candle[],
  source = 'Market API'
): void {
  if (!candles || candles.length === 0) return;
  const key = makeMultiChartCacheKey(pair, timeframe);
  const now = Date.now();
  const existing = fullHistoryCache.get(key);
  const existingIsFreshAndRicher =
    Boolean(existing) &&
    now - existing!.fetchedAtMs < FULL_HISTORY_TTL_MS &&
    (existing!.candles.length > candles.length ||
      (existing!.candles.length === candles.length && existing!.effectiveLimit > effectiveLimit));

  // Keep full history in memory for instant zero-reload switching without letting smaller tile fetches downgrade richer cached history
  if (!existingIsFreshAndRicher && candles.length <= MAX_FULL_HISTORY_CANDLES) {
    // Refresh insertion order for simple LRU eviction across up to 16 panes & bounded total candles
    fullHistoryCache.delete(key);
    fullHistoryCache.set(key, {
      candles,
      source,
      effectiveLimit: Math.max(effectiveLimit, candles.length),
      fetchedAtMs: now,
    });
    while (
      fullHistoryCache.size > MAX_FULL_HISTORY_ENTRIES ||
      (fullHistoryCache.size > 1 && getTotalFullHistoryCandles() > MAX_TOTAL_FULL_HISTORY_CANDLES)
    ) {
      const oldestKey = fullHistoryCache.keys().next().value;
      if (oldestKey === undefined || oldestKey === key) break;
      fullHistoryCache.delete(oldestKey);
    }
  }
  seedCachedPaneCandles(pair, timeframe, candles, source);
}

export function getCachedFullPaneHistory(
  pair: MarketPair,
  timeframe: Timeframe,
  effectiveLimit: number
): CachedFullHistoryEntry | null {
  const key = makeMultiChartCacheKey(pair, timeframe);
  const entry = fullHistoryCache.get(key);
  if (!entry || entry.candles.length === 0) return null;
  if (Date.now() - entry.fetchedAtMs > FULL_HISTORY_TTL_MS) return null;
  if (entry.effectiveLimit < effectiveLimit && entry.candles.length < effectiveLimit) {
    return null;
  }
  if (effectiveLimit > 0 && entry.candles.length > effectiveLimit) {
    return {
      ...entry,
      candles: entry.candles.slice(entry.candles.length - effectiveLimit),
      effectiveLimit,
    };
  }
  return entry;
}

export function mergeLiveTickIntoCandles(
  existing: Candle[],
  incoming: Candle[],
  livePrice?: number | null,
  maxKeep = 1500
): { candles: Candle[]; latest: Candle | null; addedNewBar: boolean } {
  if (existing.length === 0) {
    if (incoming.length === 0) return { candles: existing, latest: null, addedNewBar: false };
    const sorted = [...incoming].sort((a, b) => a.time - b.time);
    return { candles: sorted, latest: sorted[sorted.length - 1], addedNewBar: true };
  }

  let next = existing;
  let cloned = false;
  let addedNewBar = false;
  const ensureClone = () => {
    if (!cloned) {
      next = existing.slice();
      cloned = true;
    }
  };

  for (let i = 0; i < incoming.length; i++) {
    const c = incoming[i];
    if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.close)) continue;
    const lastIdx = next.length - 1;
    const last = next[lastIdx];
    if (c.time > last.time) {
      ensureClone();
      next.push(c);
      addedNewBar = true;
    } else if (c.time === last.time) {
      ensureClone();
      next[lastIdx] = {
        ...c,
        high: Math.max(last.high, c.high),
        low: Math.min(last.low, c.low),
        volume: Math.max(c.volume, Number.isFinite(last.volume) ? last.volume : 0),
      };
    } else if (lastIdx >= 1 && next[lastIdx - 1].time === c.time) {
      ensureClone();
      next[lastIdx - 1] = c;
    }
  }

  if (typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0 && next.length > 0) {
    const lastIdx = next.length - 1;
    const last = next[lastIdx];
    if (last.close !== livePrice || livePrice > last.high || livePrice < last.low) {
      ensureClone();
      next[lastIdx] = {
        ...last,
        close: livePrice,
        high: Math.max(last.high, livePrice),
        low: Math.min(last.low, livePrice),
      };
    }
  }

  if (cloned && next.length > maxKeep) {
    next = next.slice(next.length - maxKeep);
  }

  return {
    candles: next,
    latest: next.length > 0 ? next[next.length - 1] : null,
    addedNewBar,
  };
}

export function applyMultiChartLiveTick(
  pair: MarketPair,
  timeframe: Timeframe,
  incoming: Candle[],
  livePrice?: number | null
): Candle | null {
  const key = makeMultiChartCacheKey(pair, timeframe);
  const nowMs = Date.now();
  let latest: Candle | null = null;

  const existing = candleCache.get(key);
  if (existing && existing.candles.length > 0) {
    const merged = mergeLiveTickIntoCandles(existing.candles, incoming, livePrice, 1500);
    latest = merged.latest;
    candleCache.set(key, {
      ...existing,
      candles: merged.candles,
      fetchedAtMs: nowMs,
    });
  }

  const fullExisting = fullHistoryCache.get(key);
  if (fullExisting && fullExisting.candles.length > 0) {
    const maxKeep = Math.max(fullExisting.candles.length + 5, fullExisting.effectiveLimit, 1500);
    const mergedFull = mergeLiveTickIntoCandles(
      fullExisting.candles,
      incoming,
      livePrice,
      Math.min(maxKeep, MAX_FULL_HISTORY_CANDLES)
    );
    if (!latest) latest = mergedFull.latest;
    fullHistoryCache.set(key, {
      ...fullExisting,
      candles: mergedFull.candles,
      fetchedAtMs: nowMs,
    });
  }

  return latest;
}

function decodeBin(arrayBuffer: ArrayBuffer): Candle[] {
  const f64 = new Float64Array(arrayBuffer);
  const count = Math.floor(f64.length / 6);
  const out = new Array<Candle>(count);
  for (let i = 0; i < count; i++) {
    const off = i * 6;
    out[i] = {
      time: f64[off],
      open: f64[off + 1],
      high: f64[off + 2],
      low: f64[off + 3],
      close: f64[off + 4],
      volume: f64[off + 5],
    };
  }
  return out;
}

export async function fetchMultiChartCandles(
  pair: MarketPair,
  timeframe: Timeframe,
  desiredLimit = 1500,
  forceRefresh = false
): Promise<CachedCandlesEntry> {
  const limit = Math.min(MAX_TILE_FETCH_CANDLES, Math.max(200, desiredLimit));
  const key = makeMultiChartCacheKey(pair, timeframe);

  if (!forceRefresh) {
    const fullHit = getCachedFullPaneHistory(pair, timeframe, limit);
    if (fullHit && fullHit.candles.length >= 30) {
      return {
        candles: fullHit.candles,
        source: fullHit.source,
        fetchedAtMs: fullHit.fetchedAtMs,
      };
    }
    const existing = candleCache.get(key);
    if (
      existing &&
      Date.now() - existing.fetchedAtMs < CACHE_TTL_MS &&
      existing.candles.length >= limit
    ) {
      return existing;
    }
  }

  const inflightKey = `${key}::${limit}`;
  const inflight = inFlightRequests.get(inflightKey);
  if (inflight) return inflight;

  const marketQs = buildMultiChartMarketQuery(pair);

  const reqPromise = (async (): Promise<CachedCandlesEntry> => {
    await acquireSlot();
    try {
      const res = await fetch(`/api/klines-bin?${marketQs}&interval=${timeframe}&limit=${limit}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const source = res.headers.get('X-Data-Source') || 'Market API';
      const buf = await res.arrayBuffer();
      const candles = decodeBin(buf);
      const entry: CachedCandlesEntry = {
        candles,
        source,
        fetchedAtMs: Date.now(),
      };
      if (candles.length > 0) {
        seedFullPaneHistory(pair, timeframe, limit, candles, source);
      }
      return entry;
    } finally {
      releaseSlot();
      inFlightRequests.delete(inflightKey);
    }
  })();

  inFlightRequests.set(inflightKey, reqPromise);
  return reqPromise;
}
