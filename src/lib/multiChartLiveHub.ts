import type { Candle, MarketPair, Timeframe } from '../types/market';
import {
  applyMultiChartLiveTick,
  makeMultiChartCacheKey,
} from './multiChartDataCache';

export interface MultiChartLiveTickPayload {
  key: string;
  interval: Timeframe;
  price: number | null;
  candles: Candle[];
}

type TickListener = (payload: MultiChartLiveTickPayload) => void;

interface SubscriptionBucket {
  key: string;
  pair: MarketPair;
  timeframe: Timeframe;
  listeners: Set<TickListener>;
}

const buckets = new Map<string, SubscriptionBucket>();

let eventSource: EventSource | null = null;
let activeSignature = '';
let syncTimer: number | null = null;
let reconnectTimer: number | null = null;
let reconnectDelayMs = 1_200;
let visibilityBound = false;

function buildStreamSpec() {
  const items: Array<{
    key: string;
    marketType: MarketPair['marketType'];
    symbol?: string;
    chainId?: string;
    pairAddress?: string;
    interval: Timeframe;
  }> = [];

  for (const bucket of buckets.values()) {
    if (bucket.listeners.size === 0) continue;
    if (items.length >= 16) break;
    items.push({
      key: bucket.key,
      marketType: bucket.pair.marketType,
      symbol: bucket.pair.marketType === 'dex' ? undefined : (bucket.pair.symbol || 'ETHUSDT'),
      chainId: bucket.pair.marketType === 'dex' ? bucket.pair.chainId : undefined,
      pairAddress: bucket.pair.marketType === 'dex' ? bucket.pair.pairAddress : undefined,
      interval: bucket.timeframe,
    });
  }

  items.sort((a, b) => a.key.localeCompare(b.key));
  const signature = items.map((i) => i.key).join('|');
  return { items, signature };
}

function closeStream() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (eventSource) {
    try {
      eventSource.close();
    } catch {
      // ignore
    }
    eventSource = null;
  }
  activeSignature = '';
}

function ensureVisibilityListener() {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      closeStream();
    } else if (buckets.size > 0) {
      scheduleSync(80);
    }
  });
}

function syncStreamNow() {
  syncTimer = null;
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    closeStream();
    return;
  }

  const { items, signature } = buildStreamSpec();
  if (items.length === 0) {
    closeStream();
    return;
  }
  if (signature === activeSignature && eventSource && eventSource.readyState !== EventSource.CLOSED) {
    return;
  }

  closeStream();
  activeSignature = signature;

  const url = `/api/multi-stream?items=${encodeURIComponent(JSON.stringify(items))}`;
  const es = new EventSource(url);
  eventSource = es;

  es.onopen = () => {
    reconnectDelayMs = 1_200;
  };

  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data) as {
        type?: string;
        key?: string;
        interval?: Timeframe;
        price?: number | null;
        candles?: Candle[];
      };
      if (msg.type !== 'tick' || typeof msg.key !== 'string') return;
      const bucket = buckets.get(msg.key);
      if (!bucket || bucket.listeners.size === 0) return;

      const candles = Array.isArray(msg.candles) ? msg.candles : [];
      const price = typeof msg.price === 'number' && Number.isFinite(msg.price) && msg.price > 0 ? msg.price : null;
      if (candles.length === 0 && price === null) return;

      // Keep shared pane cache fresh for instant pane switching
      applyMultiChartLiveTick(bucket.pair, bucket.timeframe, candles, price);

      const payload: MultiChartLiveTickPayload = {
        key: msg.key,
        interval: bucket.timeframe,
        price,
        candles,
      };
      for (const listener of bucket.listeners) {
        try {
          listener(payload);
        } catch {
          // isolate individual tile errors
        }
      }
    } catch {
      // ignore malformed SSE frame
    }
  };

  es.onerror = () => {
    if (eventSource !== es) return;
    closeStream();
    if (buckets.size === 0) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const wait = reconnectDelayMs;
    reconnectDelayMs = Math.min(10_000, Math.round(reconnectDelayMs * 1.6));
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      syncStreamNow();
    }, wait);
  };
}

function scheduleSync(delayMs = 100) {
  if (typeof window === 'undefined') return;
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
  }
  syncTimer = window.setTimeout(syncStreamNow, delayMs);
}

/**
 * Subscribe a MultiChartTile to the shared single-connection real-time multiplexed SSE stream.
 * Supports all 16 panes simultaneously without hitting browser HTTP connection limits.
 */
export function subscribeMultiChartLive(
  pair: MarketPair,
  timeframe: Timeframe,
  listener: TickListener
): () => void {
  ensureVisibilityListener();
  const key = makeMultiChartCacheKey(pair, timeframe);
  let bucket = buckets.get(key);
  const isNewBucket = !bucket;
  if (!bucket) {
    bucket = {
      key,
      pair,
      timeframe,
      listeners: new Set(),
    };
    buckets.set(key, bucket);
  } else {
    bucket.pair = pair;
  }
  bucket.listeners.add(listener);

  if (isNewBucket || !eventSource) {
    scheduleSync(90);
  }

  return () => {
    const existing = buckets.get(key);
    if (!existing) return;
    existing.listeners.delete(listener);
    if (existing.listeners.size === 0) {
      buckets.delete(key);
      scheduleSync(120);
    }
  };
}
