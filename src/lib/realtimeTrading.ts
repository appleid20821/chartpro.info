import { useEffect, useRef, useState } from 'react';
import type { TradingExchangeId } from './chartStylePrefs';

export interface LiveQuote {
  symbol: string;
  bid: number;
  ask: number;
  mid: number;
  updatedAt: number;
  direction: 'up' | 'down' | 'flat';
}

export type TradeMarketMode = 'spot' | 'futures';
export type TradeMarginMode = 'isolated' | 'cross';
export type TradeOrderType = 'market' | 'limit';
export type PositionSide = 'long' | 'short';
export type ExecutionMode = 'lbank_live' | 'mexc_live' | 'tabdeal_live' | 'bingx_live' | 'hyperliquid_live' | 'webhook_live' | 'paper';

export type TradeHistorySource = 'server_alert' | 'manual' | 'exchange_sync';
export type TradePriceSource = 'exchange_fill' | 'exchange_position' | 'estimated';

export interface LivePosition {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string; // e.g. ETHUSDT
  exchange: TradingExchangeId;
  executionMode: ExecutionMode;
  marketMode: TradeMarketMode;
  side: PositionSide;
  leverage: number;
  marginMode: TradeMarginMode;
  entryPrice: number;
  siteEntryPrice?: number; // Site/chart price at the moment the order was requested
  quantity: number; // base asset quantity (e.g. ETH)
  notionalUsd: number; // quantity * entryPrice
  marginUsd: number; // notionalUsd / leverage (for spot, equals notionalUsd)
  liquidationPrice: number | null; // null for spot
  openedAt: number;
  exchangeOrderId?: string;
  apiProfileId?: string;
  apiProfileName?: string;
}

export interface LiveOpenOrder {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  exchange: TradingExchangeId;
  executionMode: ExecutionMode;
  marketMode: TradeMarketMode;
  side: PositionSide;
  leverage: number;
  marginMode: TradeMarginMode;
  orderType: 'limit';
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId?: string;
}

export interface ClosedTradeRecord {
  id: string;
  pairLabel: string;
  symbol: string;
  exchange: TradingExchangeId;
  executionMode: ExecutionMode;
  marketMode: TradeMarketMode;
  side: PositionSide;
  leverage: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  marginUsd?: number;
  realizedPnlUsd: number;
  realizedRoiPct: number;
  openedAt: number;
  closedAt: number;
  closeReason: 'manual' | 'liquidation' | 'reverse' | 'alert_exit' | 'exchange_sync';
  // Source & Alert attribution
  source?: TradeHistorySource;
  alertId?: string;
  alertName?: string;
  apiProfileId?: string;
  apiProfileName?: string;
  exitReason?: string;
  orderId?: string;
  // Site (Alert / Signal) vs Exchange (Actual Executed Trade) comparison
  siteEntryPrice?: number;
  siteExitPrice?: number;
  sitePnlUsd?: number;
  siteRoiPct?: number;
  exchangeEntryPrice?: number;
  exchangeExitPrice?: number;
  exchangePnlUsd?: number;
  exchangeRoiPct?: number;
  entryDiffUsd?: number;
  entryDiffPct?: number;
  exitDiffUsd?: number;
  exitDiffPct?: number;
  pnlDiffUsd?: number;
  roiDiffPct?: number;
  feeUsd?: number;
  priceSource?: TradePriceSource;
}

export interface TradingBookState {
  positions: LivePosition[];
  openOrders: LiveOpenOrder[];
  history: ClosedTradeRecord[];
}

export function mergeTradeHistoryRecords(
  localHistory: ClosedTradeRecord[],
  serverHistory: ClosedTradeRecord[],
  maxItems = 150
): ClosedTradeRecord[] {
  const byId = new Map<string, ClosedTradeRecord>();
  const score = (r: ClosedTradeRecord): number => {
    let s = 0;
    if (r.source === 'server_alert') s += 4;
    if (typeof r.siteEntryPrice === 'number' && typeof r.exchangeEntryPrice === 'number') s += 3;
    if (r.priceSource === 'exchange_fill') s += 2;
    if (r.alertName) s += 1;
    if (r.apiProfileName) s += 1;
    return s;
  };
  for (const rec of [...serverHistory, ...localHistory]) {
    if (!rec || !rec.id) continue;
    const prev = byId.get(rec.id);
    if (!prev || score(rec) > score(prev)) {
      byId.set(rec.id, rec);
    }
  }
  const all = Array.from(byId.values()).sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
  // Deduplicate generic exchange_sync records when a richer server_alert or manual record exists for the same trade within ±25s
  const deduped: ClosedTradeRecord[] = [];
  for (const item of all) {
    if (item.source === 'exchange_sync') {
      const symA = item.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const hasRicherTwin = deduped.some((existing) => {
        if (existing.source === 'exchange_sync') return false;
        const symB = existing.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
        return (
          existing.exchange === item.exchange &&
          existing.side === item.side &&
          symA === symB &&
          Math.abs((existing.closedAt || 0) - (item.closedAt || 0)) <= 25_000
        );
      });
      if (hasRicherTwin) continue;
    }
    deduped.push(item);
    if (deduped.length >= maxItems) break;
  }
  return deduped;
}

export const TRADING_EXCHANGE_META: Array<{
  id: TradingExchangeId;
  name: string;
  shortName: string;
  supportsSpot: boolean;
  supportsFutures: boolean;
  isDirectApi?: boolean;
}> = [
  { id: 'lbank', name: 'LBank (اتصال مستقیم API)', shortName: 'LBank', supportsSpot: true, supportsFutures: true, isDirectApi: true },
  { id: 'okx', name: 'OKX', shortName: 'OKX', supportsSpot: true, supportsFutures: true },
  { id: 'bybit', name: 'Bybit', shortName: 'Bybit', supportsSpot: true, supportsFutures: true },
  { id: 'bitget', name: 'Bitget', shortName: 'Bitget', supportsSpot: true, supportsFutures: true },
  { id: 'mexc', name: 'MEXC (اتصال مستقیم API)', shortName: 'MEXC', supportsSpot: true, supportsFutures: true, isDirectApi: true },
  { id: 'tabdeal', name: 'تبدیل Tabdeal (اتصال مستقیم فیوچرز)', shortName: 'تبدیل', supportsSpot: false, supportsFutures: true, isDirectApi: true },
  { id: 'bingx', name: 'BingX (اتصال مستقیم فیوچرز)', shortName: 'BingX', supportsSpot: false, supportsFutures: true, isDirectApi: true },
  { id: 'hyperliquid', name: 'Hyperliquid (اتصال مستقیم فیوچرز)', shortName: 'Hyperliquid', supportsSpot: false, supportsFutures: true, isDirectApi: true },
  { id: 'pionex_bingx', name: 'BingX / Pionex (وبهوک)', shortName: 'Pionex', supportsSpot: true, supportsFutures: true },
  { id: 'threecommas', name: '3Commas / Binance', shortName: '3Commas', supportsSpot: true, supportsFutures: true },
  { id: 'paper', name: 'حالت شبیه‌ساز فوری (Paper)', shortName: 'شبیه‌ساز', supportsSpot: true, supportsFutures: true },
];

export function getTradingExchangeShortName(id: TradingExchangeId): string {
  return TRADING_EXCHANGE_META.find((e) => e.id === id)?.shortName || id.toUpperCase();
}

export function normalizeBinanceWsSymbol(rawSymbol: string | undefined, pairLabel: string): string {
  const clean = (rawSymbol || pairLabel)
    .trim()
    .replace(/\.PS$/i, '')
    .replace(/\.P$/i, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return clean || 'ETHUSDT';
}

export function computeLiquidationPrice(
  entryPrice: number,
  side: PositionSide,
  leverage: number,
  marketMode: TradeMarketMode
): number | null {
  if (marketMode !== 'futures' || !Number.isFinite(entryPrice) || entryPrice <= 0) return null;
  const lev = Math.max(1, Math.min(125, leverage));
  // Standard ~0.5% maintenance margin approximation
  const mmr = 0.005;
  if (side === 'long') {
    const liq = entryPrice * (1 - 1 / lev + mmr);
    return liq > 0 ? liq : null;
  }
  return entryPrice * (1 + 1 / lev - mmr);
}

export function computePositionPnl(
  pos: LivePosition,
  markPrice: number
): { pnlUsd: number; roiPct: number } {
  if (!Number.isFinite(markPrice) || markPrice <= 0 || !Number.isFinite(pos.entryPrice) || pos.entryPrice <= 0) {
    return { pnlUsd: 0, roiPct: 0 };
  }
  const diff = pos.side === 'long' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
  const pnlUsd = diff * pos.quantity;
  const baseMargin = pos.marginUsd > 0 ? pos.marginUsd : pos.notionalUsd;
  const roiPct = baseMargin > 0 ? (pnlUsd / baseMargin) * 100 : 0;
  return { pnlUsd, roiPct };
}

function getBookStorageKey(scopeKey: string): string {
  const safe = (scopeKey || 'guest').replace(/[^a-zA-Z0-9:_-]/g, '_');
  return `ethlab_live_trading_book_v1_${safe}`;
}

export function loadTradingBook(scopeKey: string): TradingBookState {
  try {
    const raw = window.localStorage.getItem(getBookStorageKey(scopeKey));
    if (!raw) return { positions: [], openOrders: [], history: [] };
    const parsed = JSON.parse(raw) as Partial<TradingBookState>;
    return {
      positions: Array.isArray(parsed.positions) ? parsed.positions.slice(0, 60) : [],
      openOrders: Array.isArray(parsed.openOrders) ? parsed.openOrders.slice(0, 60) : [],
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 120) : [],
    };
  } catch {
    return { positions: [], openOrders: [], history: [] };
  }
}

export function saveTradingBook(scopeKey: string, state: TradingBookState): void {
  try {
    window.localStorage.setItem(
      getBookStorageKey(scopeKey),
      JSON.stringify({
        positions: state.positions.slice(0, 60),
        openOrders: state.openOrders.slice(0, 60),
        history: state.history.slice(0, 120),
      })
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Ultra-low-latency millisecond WebSocket bookTicker feed for CEX crypto pairs.
 * Streams best bid/ask on every single exchange tick (~10-50ms latency) and batches
 * React re-renders via requestAnimationFrame so PnL and Bid/Ask buttons update smoothly at 60fps.
 * Falls back transparently to the active pair's livePrice for DEX/Forex pairs or offline WebSockets.
 */
export function useRealtimeBookPrices(params: {
  activeSymbol: string;
  activeMarketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  fallbackPrice: number | null;
  extraSymbols: string[];
}): Record<string, LiveQuote> {
  const { activeSymbol, activeMarketType, fallbackPrice, extraSymbols } = params;
  const [quotes, setQuotes] = useState<Record<string, LiveQuote>>({});
  const quotesRef = useRef<Record<string, LiveQuote>>({});
  const rafRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

  const scheduleFlush = () => {
    dirtyRef.current = true;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      setQuotes({ ...quotesRef.current });
    });
  };

  // Keep fallbackPrice synced immediately for active pair (especially DEX/Forex or before WS first tick)
  useEffect(() => {
    if (!activeSymbol || !fallbackPrice || !Number.isFinite(fallbackPrice) || fallbackPrice <= 0) return;
    const sym = activeSymbol.toUpperCase();
    const prev = quotesRef.current[sym];
    const now = Date.now();
    // If CEX WebSocket pushed a fresh tick within the last 2.5 seconds, prefer the faster WS tick
    if (activeMarketType === 'cex' && prev && now - prev.updatedAt < 2500 && prev.bid !== prev.ask) {
      return;
    }
    const spread = fallbackPrice * 0.00005;
    const dir: 'up' | 'down' | 'flat' =
      prev && prev.mid > 0 ? (fallbackPrice > prev.mid ? 'up' : fallbackPrice < prev.mid ? 'down' : 'flat') : 'flat';
    quotesRef.current[sym] = {
      symbol: sym,
      bid: Math.max(0.00000001, fallbackPrice - spread),
      ask: fallbackPrice + spread,
      mid: fallbackPrice,
      updatedAt: now,
      direction: dir,
    };
    scheduleFlush();
  }, [activeSymbol, activeMarketType, fallbackPrice]);

  // Unique CEX symbols to subscribe to via real-time WebSocket
  const streamKey = (() => {
    const set = new Set<string>();
    if (activeMarketType === 'cex' && /^[A-Z0-9]{4,20}$/.test(activeSymbol.toUpperCase())) {
      set.add(activeSymbol.toUpperCase());
    }
    for (const raw of extraSymbols) {
      const s = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (/^[A-Z0-9]{4,20}$/.test(s) && (s.endsWith('USDT') || s.endsWith('USDC') || s.endsWith('FDUSD') || s.endsWith('BTC'))) {
        set.add(s);
      }
    }
    return Array.from(set).sort().slice(0, 16).join(',');
  })();

  useEffect(() => {
    if (!streamKey) return;
    const symbols = streamKey.split(',').filter(Boolean);
    if (symbols.length === 0) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const streams = symbols.map((s) => `${s.toLowerCase()}@bookTicker`).join('/');
      const url = `wss://stream.binance.com:9443/stream?streams=${streams}`;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as {
            data?: { s?: string; b?: string; a?: string };
            s?: string;
            b?: string;
            a?: string;
          };
          const payload = parsed.data ?? parsed;
          const sym = String(payload.s || '').toUpperCase();
          const bid = Number(payload.b);
          const ask = Number(payload.a);
          if (!sym || !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return;
          const mid = (bid + ask) / 2;
          const prev = quotesRef.current[sym];
          const dir: 'up' | 'down' | 'flat' =
            prev && prev.mid > 0 ? (mid > prev.mid ? 'up' : mid < prev.mid ? 'down' : prev.direction) : 'flat';
          quotesRef.current[sym] = {
            symbol: sym,
            bid,
            ask,
            mid,
            updatedAt: Date.now(),
            direction: dir,
          };
          scheduleFlush();
        } catch {
          // ignore malformed ws payload
        }
      };

      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (closed) return;
        reconnectTimer = window.setTimeout(connect, 3500);
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [streamKey]);

  return quotes;
}
