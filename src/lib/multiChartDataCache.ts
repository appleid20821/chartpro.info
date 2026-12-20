import type { Candle, MarketPair, Timeframe } from '../types/market';

interface CachedCandlesEntry {
  candles: Candle[];
  source: string;
  fetchedAtMs: number;
}

const CACHE_TTL_MS = 20_000;
const MAX_CONCURRENT_FETCHES = 6;

const candleCache = new Map<string, CachedCandlesEntry>();
const inFlightRequests = new Map<string, Promise<CachedCandlesEntry>>();

let activeFetches = 0;
const waitQueue: Array<() => void> = [];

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
  return candleCache.get(makeMultiChartCacheKey(pair, timeframe)) ?? null;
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
  const existing = candleCache.get(key);
  if (!existing || existing.candles.length === 0) return null;
  const merged = mergeLiveTickIntoCandles(existing.candles, incoming, livePrice, 1500);
  if (merged.candles !== existing.candles) {
    candleCache.set(key, {
      ...existing,
      candles: merged.candles,
      fetchedAtMs: Date.now(),
    });
  }
  return merged.latest;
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
  desiredLimit = 500,
  forceRefresh = false
): Promise<CachedCandlesEntry> {
  const key = makeMultiChartCacheKey(pair, timeframe);
  const existing = candleCache.get(key);
  if (!forceRefresh && existing && Date.now() - existing.fetchedAtMs < CACHE_TTL_MS && existing.candles.length >= 30) {
    return existing;
  }

  const inflight = inFlightRequests.get(key);
  if (inflight) return inflight;

  const limit = Math.min(1000, Math.max(200, desiredLimit));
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
        candleCache.set(key, entry);
      }
      return entry;
    } finally {
      releaseSlot();
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, reqPromise);
  return reqPromise;
}
