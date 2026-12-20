import type { Candle, MarketPair } from '../types/market.ts';
import { getApiBaseUrl } from './apiRegistry.ts';
import { tabdealFetchJson } from './iranProxy.ts';

const TABDEAL_FAPI_DEFAULT = 'https://api1.tabdeal.org';
const TABDEAL_WEB_UDF_BASE = 'https://api-web.tabdeal.org';
const FAPI_SYMBOL_RE = /^[A-Z0-9]{4,28}$/;

const INTERVAL_TO_TABDEAL: Record<string, { api: string; udf: string; sec: number }> = {
  '1m': { api: '1m', udf: '1', sec: 60 },
  '5m': { api: '5m', udf: '5', sec: 300 },
  '15m': { api: '15m', udf: '15', sec: 900 },
  '30m': { api: '30m', udf: '30', sec: 1800 },
  '1h': { api: '1h', udf: '60', sec: 3600 },
  '4h': { api: '4h', udf: '240', sec: 14400 },
  '1d': { api: '1d', udf: '1D', sec: 86400 },
  '1w': { api: '1w', udf: '1W', sec: 604800 },
};

const POPULAR_TABDEAL_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'BNBUSDT',
  'DOGEUSDT',
  'TONUSDT',
  'SUIUSDT',
  'ADAUSDT',
  'TRXUSDT',
  'LINKUSDT',
  'AVAXUSDT',
  'PEPEUSDT',
  'SHIBUSDT',
  'LTCUSDT',
  'NEARUSDT',
  'ARBUSDT',
  'OPUSDT',
  'APTUSDT',
  'DOTUSDT',
  'INJUSDT',
  'BCHUSDT',
  'AAVEUSDT',
  'UNIUSDT',
  'RENDERUSDT',
  'FETUSDT',
];

const KNOWN_FUTURES_NAMES: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  BNB: 'BNB',
  XRP: 'XRP',
  DOGE: 'Dogecoin',
  PEPE: 'Pepe',
  SUI: 'Sui',
  TON: 'Toncoin',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  ARB: 'Arbitrum',
  ADA: 'Cardano',
  TRX: 'TRON',
  WIF: 'dogwifhat',
  SHIB: 'Shiba Inu',
  DOT: 'Polkadot',
  UNI: 'Uniswap',
  OP: 'Optimism',
  NEAR: 'NEAR Protocol',
  APT: 'Aptos',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  AAVE: 'Aave',
  INJ: 'Injective',
  BONK: 'Bonk',
  FLOKI: 'FLOKI',
  TAO: 'Bittensor',
  RENDER: 'Render',
  FET: 'Artificial Superintelligence',
  KAS: 'Kaspa',
  HBAR: 'Hedera',
  XLM: 'Stellar',
  ATOM: 'Cosmos',
  FIL: 'Filecoin',
  POL: 'Polygon',
  NOT: 'Notcoin',
  DOGS: 'DOGS',
  HMSTR: 'Hamster Kombat',
};

export interface TabdealFuturesCatalogEntry {
  symbol: string; // e.g. BTCUSDT
  baseSymbol: string; // e.g. BTC
  quoteSymbol: string; // e.g. USDT
  baseName?: string;
  lastPrice: number;
  priceChangePercent: number;
  quoteVolume: number;
  volume24: number;
  high24Price: number;
  low24Price: number;
  priceScale?: number;
}

export interface TabdealFuturesTickerPayload {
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
  updatedAt: number;
}

interface RawTabdealSymbolInfo {
  symbol?: string;
  pair?: string;
  baseAsset?: string;
  quoteAsset?: string;
  status?: string;
  contractStatus?: string;
  pricePrecision?: number;
  filters?: Array<{ filterType?: string; tickSize?: string }>;
}

interface RawTabdealPlotMarketInfo {
  symbol?: string;
  name?: string;
  name_fa?: string;
  high?: string | number;
  low?: string | number;
  open?: string | number;
  volume?: string | number;
  price?: string | number;
  price_precision?: string | number;
  leverage?: string | number;
}

let exchangeMetaCache: {
  updatedAt: number;
  bySymbol: Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>;
} | null = null;

let catalogCache: {
  updatedAt: number;
  entries: TabdealFuturesCatalogEntry[];
  bySymbol: Map<string, TabdealFuturesCatalogEntry>;
} | null = null;
let catalogInFlight: Promise<Map<string, TabdealFuturesCatalogEntry>> | null = null;

function getTabdealBaseUrl(): string {
  return (getApiBaseUrl('tabdeal') || TABDEAL_FAPI_DEFAULT).replace(/\/+$/, '');
}

export function clearTabdealFuturesCache(): void {
  exchangeMetaCache = null;
  catalogCache = null;
}

function decimalsFromTickSize(tickSize: string | undefined): number | undefined {
  if (!tickSize) return undefined;
  const num = Number(tickSize);
  if (!Number.isFinite(num) || num <= 0 || num >= 1) return undefined;
  const trimmed = tickSize.replace(/0+$/, '');
  const dot = trimmed.indexOf('.');
  if (dot >= 0) return Math.min(10, trimmed.length - dot - 1);
  return undefined;
}

function splitTabdealBaseQuote(symbol: string): { baseSymbol: string; quoteSymbol: string } {
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (const q of ['USDT', 'IRT', 'TMN', 'USDC', 'USD', 'BTC', 'ETH']) {
    if (upper.endsWith(q) && upper.length > q.length) {
      return { baseSymbol: upper.slice(0, -q.length), quoteSymbol: q };
    }
  }
  return { baseSymbol: upper || 'BTC', quoteSymbol: 'USDT' };
}

/**
 * Normalize user/chart pair strings ("BTCUSDT", "BTC_USDT", "BTC / USDT.P", "tabdeal_futures:ETHUSDT")
 * into Tabdeal Futures FAPI symbol (e.g. "ETHUSDT").
 */
export function normalizeTabdealFuturesSymbol(raw: string): string | null {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^TABDEAL_FUTURES:/i, '')
    .replace(/^MEXC_FUTURES:/i, '')
    .replace(/^CEX:/i, '')
    .replace(/\.PS$/i, '')
    .replace(/\.P$/i, '')
    .replace(/\s*(PERP|PERPETUAL|FUTURES|SWAP)\s*$/i, '')
    .replace(/[/_-\s]+/g, '');

  if (!cleaned || !FAPI_SYMBOL_RE.test(cleaned)) {
    return null;
  }

  for (const q of ['USDT', 'IRT', 'TMN', 'USDC', 'USD']) {
    if (cleaned.endsWith(q) && cleaned.length > q.length) {
      return cleaned;
    }
  }
  return `${cleaned}USDT`;
}

async function fetchTabdealExchangeMeta(
  forceFresh = false
): Promise<Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>> {
  const now = Date.now();
  if (!forceFresh && exchangeMetaCache && now - exchangeMetaCache.updatedAt < 10 * 60_000) {
    return exchangeMetaCache.bySymbol;
  }
  const base = getTabdealBaseUrl();
  const payload = await tabdealFetchJson<{ symbols?: RawTabdealSymbolInfo[] } | RawTabdealSymbolInfo[]>(
    `${base}/r/fapi/v1/exchangeInfo`,
    { timeoutMs: 8000, retries: 1 }
  );
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.symbols)
      ? payload.symbols
      : [];

  const bySymbol = new Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>();
  for (const item of rawList) {
    const status = String(item.status || item.contractStatus || 'TRADING').toUpperCase();
    if (status && status !== 'TRADING' && status !== 'ACTIVE' && status !== 'OPEN') continue;
    const sym = String(item.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!FAPI_SYMBOL_RE.test(sym)) continue;
    const fallbackSplit = splitTabdealBaseQuote(sym);
    const baseSymbol = (item.baseAsset || fallbackSplit.baseSymbol).toUpperCase();
    const quoteSymbol = (item.quoteAsset || fallbackSplit.quoteSymbol).toUpperCase();
    const priceFilter = Array.isArray(item.filters)
      ? item.filters.find((f) => f.filterType === 'PRICE_FILTER')
      : undefined;
    const priceScale =
      decimalsFromTickSize(priceFilter?.tickSize) ??
      (typeof item.pricePrecision === 'number' && Number.isFinite(item.pricePrecision)
        ? Math.max(0, Math.min(10, item.pricePrecision))
        : undefined);
    bySymbol.set(sym, { baseSymbol, quoteSymbol, priceScale });
  }
  exchangeMetaCache = { updatedAt: Date.now(), bySymbol };
  return bySymbol;
}

export async function getTabdealFuturesCatalog(
  forceFresh = false
): Promise<Map<string, TabdealFuturesCatalogEntry>> {
  const now = Date.now();
  if (!forceFresh && catalogCache && now - catalogCache.updatedAt < 25_000) {
    return catalogCache.bySymbol;
  }
  if (!forceFresh && catalogInFlight) {
    return catalogInFlight;
  }

  const task = (async (): Promise<Map<string, TabdealFuturesCatalogEntry>> => {
    const base = getTabdealBaseUrl();
    const [metaMap, marketsPayload] = await Promise.all([
      fetchTabdealExchangeMeta(forceFresh).catch(
        () => new Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>()
      ),
      tabdealFetchJson<RawTabdealPlotMarketInfo[] | { data?: RawTabdealPlotMarketInfo[] }>(
        `${base}/r/plots/market_information/`,
        { timeoutMs: 8000, retries: 1 }
      ).catch(() => [] as RawTabdealPlotMarketInfo[]),
    ]);

    const rawMarkets = Array.isArray(marketsPayload)
      ? marketsPayload
      : Array.isArray(marketsPayload?.data)
        ? marketsPayload.data
        : [];

    const marketBySym = new Map<string, RawTabdealPlotMarketInfo>();
    for (const row of rawMarkets) {
      const sym = String(row.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!sym) continue;
      marketBySym.set(sym, row);
    }

    const bySymbol = new Map<string, TabdealFuturesCatalogEntry>();
    const targetSyms = metaMap.size > 0 ? Array.from(metaMap.keys()) : Array.from(marketBySym.keys());

    for (const sym of targetSyms) {
      if (!FAPI_SYMBOL_RE.test(sym)) continue;
      const meta = metaMap.get(sym);
      const split = splitTabdealBaseQuote(sym);
      const baseSymbol = meta?.baseSymbol || split.baseSymbol;
      const quoteSymbol = meta?.quoteSymbol || split.quoteSymbol;
      if (metaMap.size === 0 && quoteSymbol !== 'USDT') continue;

      const m = marketBySym.get(sym);
      const lastPrice = Number(m?.price ?? 0);
      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

      const openPrice = Number(m?.open ?? lastPrice);
      const high24 = Number(m?.high ?? lastPrice);
      const low24 = Number(m?.low ?? lastPrice);
      const volume24 = Number(m?.volume ?? 0);
      const pct =
        Number.isFinite(openPrice) && openPrice > 0
          ? ((lastPrice - openPrice) / openPrice) * 100
          : 0;
      const quoteVolume =
        Number.isFinite(volume24) && volume24 >= 0 ? volume24 * lastPrice : 0;
      const precNum = Number(m?.price_precision);
      const priceScale =
        meta?.priceScale ??
        (Number.isFinite(precNum) && precNum >= 0 ? Math.min(10, Math.round(precNum)) : undefined);

      bySymbol.set(sym, {
        symbol: sym,
        baseSymbol,
        quoteSymbol,
        baseName: KNOWN_FUTURES_NAMES[baseSymbol] || m?.name,
        lastPrice,
        priceChangePercent: Number.isFinite(pct) ? pct : 0,
        quoteVolume: Number.isFinite(quoteVolume) && quoteVolume >= 0 ? quoteVolume : 0,
        volume24: Number.isFinite(volume24) && volume24 >= 0 ? volume24 : 0,
        high24Price: Number.isFinite(high24) && high24 > 0 ? high24 : lastPrice,
        low24Price: Number.isFinite(low24) && low24 > 0 ? low24 : lastPrice,
        priceScale,
      });
    }

    const entries = Array.from(bySymbol.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    catalogCache = { updatedAt: Date.now(), entries, bySymbol };
    return bySymbol;
  })().finally(() => {
    catalogInFlight = null;
  });

  catalogInFlight = task;
  return task;
}

export function tabdealCatalogEntryToMarketPair(entry: TabdealFuturesCatalogEntry): MarketPair {
  return {
    id: `tabdeal_futures:${entry.symbol}`,
    marketType: 'tabdeal_futures',
    displayPair: `${entry.baseSymbol} / ${entry.quoteSymbol}.P`,
    baseSymbol: entry.baseSymbol,
    quoteSymbol: entry.quoteSymbol,
    baseName: entry.baseName,
    symbol: entry.symbol,
    cexSources: ['tabdeal'],
    priceDecimals: entry.priceScale,
    priceUsd: entry.lastPrice,
    priceChange24h: entry.priceChangePercent,
    volume24hUsd: entry.quoteVolume,
  };
}

export async function searchTabdealFuturesPairs(
  query: string,
  extraTokens?: Set<string>,
  forceFresh = false
): Promise<MarketPair[]> {
  const catalog = await getTabdealFuturesCatalog(forceFresh);
  const trimmed = query.trim();

  if (!trimmed) {
    const out: MarketPair[] = [];
    const seen = new Set<string>();
    for (const sym of POPULAR_TABDEAL_SYMBOLS) {
      const entry = catalog.get(sym);
      if (entry) {
        out.push(tabdealCatalogEntryToMarketPair(entry));
        seen.add(sym);
      }
    }
    const byVol =
      catalogCache?.entries ??
      Array.from(catalog.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    for (const entry of byVol) {
      if (seen.has(entry.symbol)) continue;
      out.push(tabdealCatalogEntryToMarketPair(entry));
      seen.add(entry.symbol);
    }
    return out;
  }

  const lowerQ = trimmed.toLowerCase();
  const isGenericTabdealQuery = /^(tabdeal|tabdil|تبدیل|صرافی\s*تبدیل|فیوچرز\s*تبدیل|تبدیل\s*فیوچرز|futures|perp|فیوچرز|فیوچر)$/i.test(
    trimmed
  );
  if (isGenericTabdealQuery) {
    const byVol =
      catalogCache?.entries ??
      Array.from(catalog.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    return byVol.map(tabdealCatalogEntryToMarketPair);
  }

  const tokens = new Set<string>();
  const compactUpper = trimmed
    .toUpperCase()
    .replace(/\.P$/i, '')
    .replace(/(PERP|FUTURES|TABDEAL)$/i, '')
    .replace(/[^A-Z0-9]/g, '');
  if (compactUpper.length > 0) tokens.add(compactUpper);
  const normSym = normalizeTabdealFuturesSymbol(trimmed);
  if (normSym) tokens.add(normSym);
  if (extraTokens) {
    for (const t of extraTokens) {
      if (t) tokens.add(t.toUpperCase());
    }
  }

  const scored: { entry: TabdealFuturesCatalogEntry; score: number }[] = [];
  for (const entry of catalog.values()) {
    let rank = 0;
    const nameLower = (entry.baseName ?? '').toLowerCase();

    for (const tok of tokens) {
      let r = 0;
      if (entry.symbol === tok) r = 1000;
      else if (entry.baseSymbol === tok && entry.quoteSymbol === 'USDT') r = 950;
      else if (entry.baseSymbol === tok) r = 880;
      else if (nameLower && nameLower === lowerQ && entry.quoteSymbol === 'USDT') r = 850;
      else if (entry.symbol.startsWith(tok)) r = 720;
      else if (entry.baseSymbol.startsWith(tok)) r = 680;
      else if (nameLower && nameLower.includes(lowerQ)) r = 600;
      else if (tok.length >= 3 && entry.symbol.includes(tok)) r = 450;
      if (r > rank) rank = r;
    }

    if (rank > 0) {
      const quoteBoost = entry.quoteSymbol === 'USDT' ? 40 : 0;
      const volBoost = Math.min(35, Math.log10(Math.max(1, entry.quoteVolume)) * 3.5);
      scored.push({ entry, score: rank + quoteBoost + volBoost });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 500).map((s) => tabdealCatalogEntryToMarketPair(s.entry));
}

export async function fetchTabdealFuturesTicker(symbol: string): Promise<TabdealFuturesTickerPayload> {
  const sym = normalizeTabdealFuturesSymbol(symbol);
  if (!sym) {
    throw new Error('نماد فیوچرز صرافی تبدیل نامعتبر است.');
  }

  const base = getTabdealBaseUrl();
  const split = splitTabdealBaseQuote(sym);
  const underscoreSym = `${split.baseSymbol}_${split.quoteSymbol}`;

  const [catalog, depthRes] = await Promise.all([
    getTabdealFuturesCatalog(false).catch(() => new Map<string, TabdealFuturesCatalogEntry>()),
    tabdealFetchJson<{ bids?: Array<[string, string]>; asks?: Array<[string, string]> }>(
      `${base}/r/fapi/v1/depth?symbol=${encodeURIComponent(underscoreSym)}&limit=5`,
      { timeoutMs: 4500, retries: 0 }
    ).catch(() => null),
  ]);

  const entry = catalog.get(sym);
  const bidPrice = Number(depthRes?.bids?.[0]?.[0] ?? 0);
  const askPrice = Number(depthRes?.asks?.[0]?.[0] ?? 0);
  const midDepthPrice =
    Number.isFinite(bidPrice) && bidPrice > 0 && Number.isFinite(askPrice) && askPrice > 0
      ? (bidPrice + askPrice) / 2
      : Number.isFinite(bidPrice) && bidPrice > 0
        ? bidPrice
        : Number.isFinite(askPrice) && askPrice > 0
          ? askPrice
          : 0;

  let lastPrice = midDepthPrice > 0 ? midDepthPrice : entry?.lastPrice ?? 0;

  if (!Number.isFinite(lastPrice) || lastPrice <= 0) {
    const latest = await fetchTabdealFuturesLatestCandles(sym, '1m', 2).catch(() => []);
    lastPrice = latest[latest.length - 1]?.close ?? 0;
  }

  if (!Number.isFinite(lastPrice) || lastPrice <= 0) {
    throw new Error(`تیکر فیوچرز تبدیل برای ${sym} در دسترس نیست.`);
  }

  const priceChangePercent = entry?.priceChangePercent ?? 0;
  const priceChange =
    priceChangePercent !== -100 ? lastPrice - lastPrice / (1 + priceChangePercent / 100) : 0;
  const openPrice = Math.max(0.00000001, lastPrice - priceChange);

  return {
    symbol: sym,
    exchange: 'Tabdeal Futures',
    lastPrice,
    bidPrice: Number.isFinite(bidPrice) && bidPrice > 0 ? bidPrice : undefined,
    askPrice: Number.isFinite(askPrice) && askPrice > 0 ? askPrice : undefined,
    priceChange,
    priceChangePercent,
    highPrice: entry?.high24Price && entry.high24Price > 0 ? Math.max(entry.high24Price, lastPrice) : lastPrice,
    lowPrice: entry?.low24Price && entry.low24Price > 0 ? Math.min(entry.low24Price, lastPrice) : lastPrice,
    volume: entry?.volume24 ?? 0,
    quoteVolume: entry?.quoteVolume ?? 0,
    openPrice,
    updatedAt: Date.now(),
  };
}

function parseTabdealKlineRows(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  for (const row of raw) {
    if (Array.isArray(row)) {
      const rawT = Number(row[0]);
      const t = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
      const o = Number(row[1]);
      const h = Number(row[2]);
      const l = Number(row[3]);
      const c = Number(row[4]);
      const v = Number(row[5] ?? 0);
      if (!Number.isFinite(t) || t <= 0) continue;
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
      out.push({
        time: t,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    } else if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      const rawT = Number(obj.openTime ?? obj.time ?? obj.t ?? 0);
      const t = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
      const o = Number(obj.open ?? obj.o);
      const h = Number(obj.high ?? obj.h);
      const l = Number(obj.low ?? obj.l);
      const c = Number(obj.close ?? obj.c);
      const v = Number(obj.volume ?? obj.v ?? 0);
      if (!Number.isFinite(t) || t <= 0) continue;
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
      out.push({
        time: t,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

function parseUdfCandles(payload: unknown): Candle[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as {
    s?: string;
    t?: number[];
    o?: number[];
    h?: number[];
    l?: number[];
    c?: number[];
    v?: number[];
    data?: unknown[];
  };
  if (Array.isArray(p.data) && p.data.length > 0) {
    return parseTabdealKlineRows(p.data);
  }
  if (!Array.isArray(p.t) || p.t.length === 0) return [];
  const out: Candle[] = [];
  for (let i = 0; i < p.t.length; i++) {
    const rawT = Number(p.t[i]);
    const t = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
    const o = Number(p.o?.[i]);
    const h = Number(p.h?.[i]);
    const l = Number(p.l?.[i]);
    const c = Number(p.c?.[i]);
    const v = Number(p.v?.[i] ?? 0);
    if (!Number.isFinite(t) || t <= 0) continue;
    if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    out.push({
      time: t,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

async function fetchTabdealCandleWindow(
  sym: string,
  iv: { api: string; udf: string; sec: number },
  startMs: number,
  endMs: number,
  limit = 1000
): Promise<{ candles: Candle[]; source: string }> {
  const base = getTabdealBaseUrl();
  const split = splitTabdealBaseQuote(sym);
  const udfSym = `${split.baseSymbol}_${split.quoteSymbol}`;
  const fromSec = Math.floor(startMs / 1000);
  const toSec = Math.floor(endMs / 1000);

  // 1. Primary: Official Tabdeal plots history on configured base host (api1.tabdeal.org)
  try {
    const plotsPayload = await tabdealFetchJson<unknown>(
      `${base}/r/plots/history/?symbol=${encodeURIComponent(udfSym)}&resolution=${encodeURIComponent(iv.udf)}&from=${fromSec}&to=${toSec}`,
      { timeoutMs: 8000, retries: 1 }
    );
    const parsed = parseUdfCandles(plotsPayload);
    if (parsed.length > 0) {
      return { candles: parsed, source: 'Tabdeal Futures' };
    }
  } catch {
    // try fallback hosts below
  }

  // 2. Fallback: Tabdeal Web TradingView UDF plots history
  if (base !== TABDEAL_WEB_UDF_BASE) {
    try {
      const udfPayload = await tabdealFetchJson<unknown>(
        `${TABDEAL_WEB_UDF_BASE}/r/plots/history/?symbol=${encodeURIComponent(udfSym)}&resolution=${encodeURIComponent(iv.udf)}&from=${fromSec}&to=${toSec}`,
        { timeoutMs: 8000, retries: 0 }
      );
      const parsed = parseUdfCandles(udfPayload);
      if (parsed.length > 0) {
        return { candles: parsed, source: 'Tabdeal UDF' };
      }
    } catch {
      // ignore
    }
  }

  // 3. Fallback: Binance-style FAPI klines if enabled on mirror
  try {
    const rows = await tabdealFetchJson<unknown>(
      `${base}/r/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(iv.api)}&startTime=${Math.floor(startMs)}&endTime=${Math.floor(endMs)}&limit=${limit}`,
      { timeoutMs: 6000, retries: 0 }
    );
    const parsed = parseTabdealKlineRows(rows);
    if (parsed.length > 0) {
      return { candles: parsed, source: 'Tabdeal Futures' };
    }
  } catch {
    // ignore
  }

  return { candles: [], source: 'Tabdeal Futures' };
}

export async function fetchTabdealFuturesLatestCandles(
  symbol: string,
  intervalKey: string,
  count = 4
): Promise<Candle[]> {
  const sym = normalizeTabdealFuturesSymbol(symbol);
  if (!sym) return [];
  const iv = INTERVAL_TO_TABDEAL[intervalKey] ?? INTERVAL_TO_TABDEAL['15m'];
  const nowMs = Date.now();
  const res = await fetchTabdealCandleWindow(
    sym,
    iv,
    nowMs - iv.sec * 1000 * Math.max(12, count + 6),
    nowMs + iv.sec * 1000,
    Math.max(12, count + 6)
  ).catch(() => ({ candles: [] as Candle[], source: 'Tabdeal Futures' }));
  return res.candles.slice(-Math.max(2, count));
}

export async function fetchTabdealFuturesHistoricalCandles(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  options?: {
    startMs?: number;
    endMs?: number;
    isAborted?: () => boolean;
    onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void;
  }
): Promise<{ candles: Candle[]; source: string }> {
  const sym = normalizeTabdealFuturesSymbol(symbol);
  if (!sym) {
    throw new Error('نماد فیوچرز صرافی تبدیل نامعتبر است.');
  }
  const iv = INTERVAL_TO_TABDEAL[intervalKey];
  if (!iv) {
    throw new Error(`تایم‌فریم ${intervalKey} برای فیوچرز تبدیل پشتیبانی نمی‌شود (از 1m به بالا انتخاب کنید).`);
  }

  const MAX_BARS_PER_REQ = 990;
  const target = Math.min(300_000, Math.max(100, Math.floor(requestedLimit)));
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedNowEndSec = (Math.floor(nowSec / iv.sec) + 1) * iv.sec;
  const endSec =
    options?.endMs && Number.isFinite(options.endMs)
      ? Math.min(alignedNowEndSec, Math.ceil(options.endMs / 1000 / iv.sec) * iv.sec)
      : alignedNowEndSec;
  const explicitStartSec =
    options?.startMs && Number.isFinite(options.startMs) ? Math.floor(options.startMs / 1000) : null;

  const spanBars = explicitStartSec
    ? Math.min(300_000, Math.max(100, Math.ceil((endSec - explicitStartSec) / iv.sec) + 10))
    : target + 20;
  const totalWindows = Math.min(320, Math.max(1, Math.ceil(spanBars / MAX_BARS_PER_REQ)));

  const windows: Array<{ startMs: number; endMs: number }> = [];
  let cursorEndSec = endSec;
  const minEpochSec = explicitStartSec ?? Math.floor(Date.UTC(2020, 0, 1) / 1000);

  for (let w = 0; w < totalWindows; w++) {
    if (cursorEndSec <= minEpochSec) break;
    const winStartSec = Math.max(minEpochSec, cursorEndSec - iv.sec * MAX_BARS_PER_REQ);
    windows.push({ startMs: winStartSec * 1000, endMs: cursorEndSec * 1000 });
    if (winStartSec <= minEpochSec) break;
    cursorEndSec = winStartSec;
  }

  const byTime = new Map<number, Candle>();
  const CONCURRENCY = 4;
  let consecutiveEmptyBatches = 0;
  let resolvedSource = 'Tabdeal Futures';

  for (let i = 0; i < windows.length; i += CONCURRENCY) {
    if (options?.isAborted?.()) break;
    const batch = windows.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((win) =>
        fetchTabdealCandleWindow(sym, iv, win.startMs, win.endMs, 1000).catch(() => ({
          candles: [] as Candle[],
          source: 'Tabdeal Futures',
        }))
      )
    );

    let batchAdded = 0;
    for (const res of results) {
      if (res.candles.length > 0) {
        resolvedSource = res.source;
      }
      for (const c of res.candles) {
        if (!byTime.has(c.time)) batchAdded++;
        byTime.set(c.time, c);
      }
    }

    const loaded = byTime.size;
    const pct = Math.min(95, Math.max(5, Math.round((loaded / Math.max(1, spanBars)) * 95)));
    options?.onProgress?.({
      loaded,
      target: spanBars,
      pct,
      source: resolvedSource,
      fromCache: false,
    });

    if (batchAdded === 0) {
      consecutiveEmptyBatches++;
      if (consecutiveEmptyBatches >= 2) break;
    } else {
      consecutiveEmptyBatches = 0;
    }

    if (!explicitStartSec && loaded >= target) break;
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  if (candles.length === 0) {
    throw new Error(
      `کندل تاریخی برای قرارداد فیوچرز ${sym} در صرافی تبدیل دریافت نشد. اگر آی‌پی سرور محدود شده، از منوی مدیریت > پراکسی HTTP ایران را فعال کنید.`
    );
  }
  return {
    candles: !explicitStartSec && candles.length > target ? candles.slice(-target) : candles,
    source: resolvedSource,
  };
}
