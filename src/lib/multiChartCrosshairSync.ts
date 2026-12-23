import type { Candle } from '../types/market';

export interface SyncedCrosshairEvent {
  scopeKey: string;
  sourceId: string;
  /** Hovered candle timestamp in Unix seconds, or null when pointer leaves */
  time: number | null;
}

type CrosshairListener = (event: SyncedCrosshairEvent) => void;

const listenersByScope = new Map<string, Set<CrosshairListener>>();

export function subscribeSyncedCrosshair(
  scopeKey: string,
  listener: CrosshairListener
): () => void {
  let set = listenersByScope.get(scopeKey);
  if (!set) {
    set = new Set();
    listenersByScope.set(scopeKey, set);
  }
  set.add(listener);
  return () => {
    const current = listenersByScope.get(scopeKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByScope.delete(scopeKey);
    }
  };
}

export function publishSyncedCrosshair(event: SyncedCrosshairEvent): void {
  const set = listenersByScope.get(event.scopeKey);
  if (!set || set.size === 0) return;
  for (const listener of set) {
    listener(event);
  }
}

/**
 * Finds the exact or containing candle for a synced timestamp in O(log N).
 * Handles both identical timeframes (exact match) and mixed timeframes
 * (e.g., hovering 10:45 on a 1m chart highlights the 10:00 candle on a 1h chart, just like TradingView).
 */
export function findSyncedCandleAtTime(candles: Candle[], targetTime: number): Candle | null {
  const len = candles.length;
  if (len === 0 || !Number.isFinite(targetTime)) return null;

  const first = candles[0];
  const last = candles[len - 1];
  const stepSec =
    len >= 2
      ? Math.max(
          1,
          Math.min(
            Math.abs(candles[len - 1].time - candles[len - 2].time) || 60,
            Math.abs(candles[1].time - candles[0].time) || 60
          )
        )
      : 3600;

  if (targetTime < first.time - stepSec || targetTime > last.time + stepSec * 1.5) {
    return null;
  }
  if (targetTime <= first.time) return first;
  if (targetTime >= last.time) return last;

  let lo = 0;
  let hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = candles[mid].time;
    if (t === targetTime) return candles[mid];
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }

  // `hi` is the greatest index with candles[hi].time < targetTime (the containing candle)
  return candles[Math.max(0, hi)];
}
