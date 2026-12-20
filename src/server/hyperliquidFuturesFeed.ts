import type { Candle, MarketPair } from '../types/market.ts';

const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

interface HyperliquidUniverseAsset {
  name: string;
  szDecimals: number;
  maxLeverage?: number;
  onlyIsolated?: boolean;
  isDelisted?: boolean;
}

interface HyperliquidAssetCtx {
  funding?: string;
  openInterest?: string;
  prevDayPx?: string;
  dayNtlVlm?: string;
  premium?: string;
  oraclePx?: string;
  markPx?: string;
  midPx?: string | null;
  impactPxs?: [string, string] | null;
  dayBaseVlm?: string;
}

interface HyperliquidCandleItem {
  t: number; // open time ms
  T: number; // close time ms
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n?: number;
}

export interface HyperliquidPerpCatalogItem {
  coin: string;
  baseSymbol: string;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  priceUsd: number;
  markPx: number;
  oraclePx: number;
  midPx: number;
  bidPrice: number;
  askPrice: number;
  prevDayPx: number;
  priceChange24h: number;
  volume24hUsd: number;
  volume24hBase: number;
  openInterest: number;
  fundingRate: number;
  priceDecimals: number;
}

export interface HyperliquidFuturesTickerPayload {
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

export interface HyperliquidArchiveMapping {
  coin: string;
  binanceSymbols: string[];
  mexcFuturesSymbols: string[];
  initialPriceScale: number;
}

const HL_INTERVAL_MAP: Record<string, { apiInterval: string; stepSec: number }> = {
  '1m': { apiInterval: '1m', stepSec: 60 },
  '5m': { apiInterval: '5m', stepSec: 300 },
  '15m': { apiInterval: '15m', stepSec: 900 },
  '30m': { apiInterval: '30m', stepSec: 1800 },
  '1h': { apiInterval: '1h', stepSec: 3600 },
  '4h': { apiInterval: '4h', stepSec: 14_400 },
  '1d': { apiInterval: '1d', stepSec: 86_400 },
  '1w': { apiInterval: '1w', stepSec: 604_800 },
};

const POPULAR_HL_COINS: readonly string[] = [
  'BTC',
  'ETH',
  'SOL',
  'HYPE',
  'XRP',
  'DOGE',
  'SUI',
  'AVAX',
  'LINK',
  'BNB',
  'ARB',
  'OP',
  'AAVE',
  'ADA',
  'LTC',
  'kPEPE',
  'WIF',
  'FARTCOIN',
  'PAXG',
  'TON',
  'TRX',
  'APT',
  'NEAR',
  'UNI',
  'INJ',
  'TIA',
  'SEI',
  'ONDO',
  'ENA',
  'PENDLE',
  'kSHIB',
  'kBONK',
  'kFLOKI',
  'PENGU',
  'TRUMP',
  'VIRTUAL',
  'TAO',
  'FET',
  'RENDER',
  'ZEC',
];

const COIN_FRIENDLY_NAMES: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  HYPE: 'Hyperliquid',
  XRP: 'Ripple',
  DOGE: 'Dogecoin',
  SUI: 'Sui',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  BNB: 'BNB',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  AAVE: 'Aave',
  ADA: 'Cardano',
  LTC: 'Litecoin',
  kPEPE: '1000PEPE',
  kSHIB: '1000SHIB',
  kBONK: '1000BONK',
  kFLOKI: '1000FLOKI',
  kLUNC: '1000LUNC',
  kNEIRO: '1000NEIRO',
  PAXG: 'PAX Gold',
  TON: 'Toncoin',
  TRX: 'TRON',
  APT: 'Aptos',
  NEAR: 'NEAR Protocol',
  UNI: 'Uniswap',
  INJ: 'Injective',
  TAO: 'Bittensor',
  PURR: 'Purr',
};

const K_PREFIX_COINS = new Set(['kPEPE', 'kSHIB', 'kBONK', 'kFLOKI', 'kLUNC', 'kNEIRO', 'kDOGS']);

interface CatalogCacheState {
  updatedAt: number;
  byCoin: Map<string, HyperliquidPerpCatalogItem>;
  byUpper: Map<string, HyperliquidPerpCatalogItem>;
  ordered: HyperliquidPerpCatalogItem[];
}

let catalogCache: CatalogCacheState | null = null;
let catalogInFlight: Promise<CatalogCacheState> | null = null;

async function postHyperliquidInfo<T>(body: Record<string, unknown>, timeoutMs = 10_000, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(HYPERLIQUID_INFO_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'ETHLab-HyperliquidFeed/1.0',
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Unexpected redirect (${res.status}) from Hyperliquid info API`);
      }
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        throw new Error(`Hyperliquid info HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Hyperliquid info request failed');
}

function inferPriceDecimals(price: number, szDecimals: number): number {
  if (!Number.isFinite(price) || price <= 0) return 4;
  // Hyperliquid rule: up to 5 significant figures, max (6 - szDecimals) decimals for perps
  const maxBySz = Math.max(0, Math.min(8, 6 - Math.max(0, szDecimals)));
  if (price >= 10_000) return Math.min(2, maxBySz || 1);
  if (price >= 1000) return Math.min(2, Math.max(1, maxBySz));
  if (price >= 100) return Math.min(3, Math.max(2, maxBySz));
  if (price >= 1) return Math.min(4, Math.max(2, maxBySz));
  if (price >= 0.01) return Math.min(5, Math.max(4, maxBySz));
  if (price >= 0.0001) return Math.min(6, Math.max(5, maxBySz));
  return 8;
}

export async function getHyperliquidFuturesCatalog(forceFresh = false, maxAgeMs = 25_000): Promise<CatalogCacheState> {
  const now = Date.now();
  const freshTtl = forceFresh ? 2_000 : maxAgeMs;
  const staleTtl = 10 * 60_000;

  if (catalogCache && now - catalogCache.updatedAt < freshTtl) {
    return catalogCache;
  }

  if (!forceFresh && catalogCache && now - catalogCache.updatedAt < staleTtl) {
    if (!catalogInFlight) {
      void getHyperliquidFuturesCatalog(true).catch(() => undefined);
    }
    return catalogCache;
  }

  if (catalogInFlight) return catalogInFlight;

  const task = (async (): Promise<CatalogCacheState> => {
    const raw = await postHyperliquidInfo<[ { universe?: HyperliquidUniverseAsset[] }, HyperliquidAssetCtx[] ]>(
      { type: 'metaAndAssetCtxs' },
      12_000,
      2
    );

    const universe = Array.isArray(raw?.[0]?.universe) ? raw[0].universe : [];
    const ctxs = Array.isArray(raw?.[1]) ? raw[1] : [];

    const byCoin = new Map<string, HyperliquidPerpCatalogItem>();
    const byUpper = new Map<string, HyperliquidPerpCatalogItem>();
    const items: HyperliquidPerpCatalogItem[] = [];

    for (let i = 0; i < universe.length; i++) {
      const meta = universe[i];
      if (!meta || !meta.name || meta.isDelisted) continue;
      const coin = String(meta.name).trim();
      if (!coin || !/^[A-Za-z0-9_-]{1,24}$/.test(coin)) continue;

      const ctx = ctxs[i] ?? {};
      const markPx = Number(ctx.markPx);
      const oraclePx = Number(ctx.oraclePx);
      const midPx = Number(ctx.midPx);
      const priceUsd =
        Number.isFinite(markPx) && markPx > 0
          ? markPx
          : Number.isFinite(midPx) && midPx > 0
            ? midPx
            : Number.isFinite(oraclePx) && oraclePx > 0
              ? oraclePx
              : 0;
      if (priceUsd <= 0) continue;

      const prevDayPx = Number(ctx.prevDayPx);
      const priceChange24h =
        Number.isFinite(prevDayPx) && prevDayPx > 0
          ? ((priceUsd - prevDayPx) / prevDayPx) * 100
          : 0;
      const volume24hUsd = Number.isFinite(Number(ctx.dayNtlVlm)) ? Number(ctx.dayNtlVlm) : 0;
      const volume24hBase = Number.isFinite(Number(ctx.dayBaseVlm)) ? Number(ctx.dayBaseVlm) : 0;
      const openInterest = Number.isFinite(Number(ctx.openInterest)) ? Number(ctx.openInterest) : 0;
      const fundingRate = Number.isFinite(Number(ctx.funding)) ? Number(ctx.funding) : 0;

      const bidRaw = Array.isArray(ctx.impactPxs) ? Number(ctx.impactPxs[0]) : NaN;
      const askRaw = Array.isArray(ctx.impactPxs) ? Number(ctx.impactPxs[1]) : NaN;
      const bidPrice = Number.isFinite(bidRaw) && bidRaw > 0 ? bidRaw : priceUsd;
      const askPrice = Number.isFinite(askRaw) && askRaw > 0 ? askRaw : priceUsd;

      const szDecimals = Number.isFinite(meta.szDecimals) ? meta.szDecimals : 2;
      const maxLeverage = Number.isFinite(meta.maxLeverage) && (meta.maxLeverage ?? 0) > 0 ? Number(meta.maxLeverage) : 20;

      const item: HyperliquidPerpCatalogItem = {
        coin,
        baseSymbol: coin,
        szDecimals,
        maxLeverage,
        onlyIsolated: Boolean(meta.onlyIsolated),
        priceUsd,
        markPx: Number.isFinite(markPx) && markPx > 0 ? markPx : priceUsd,
        oraclePx: Number.isFinite(oraclePx) && oraclePx > 0 ? oraclePx : priceUsd,
        midPx: Number.isFinite(midPx) && midPx > 0 ? midPx : priceUsd,
        bidPrice,
        askPrice,
        prevDayPx: Number.isFinite(prevDayPx) && prevDayPx > 0 ? prevDayPx : priceUsd,
        priceChange24h,
        volume24hUsd,
        volume24hBase,
        openInterest,
        fundingRate,
        priceDecimals: inferPriceDecimals(priceUsd, szDecimals),
      };

      byCoin.set(coin, item);
      byUpper.set(coin.toUpperCase(), item);
      items.push(item);
    }

    const popularRank = new Map<string, number>();
    POPULAR_HL_COINS.forEach((c, idx) => popularRank.set(c.toUpperCase(), idx));

    items.sort((a, b) => {
      const ra = popularRank.get(a.coin.toUpperCase());
      const rb = popularRank.get(b.coin.toUpperCase());
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return b.volume24hUsd - a.volume24hUsd;
    });

    const snapshot: CatalogCacheState = {
      updatedAt: Date.now(),
      byCoin,
      byUpper,
      ordered: items,
    };

    if (items.length > 0) {
      catalogCache = snapshot;
    }
    return catalogCache ?? snapshot;
  })().finally(() => {
    catalogInFlight = null;
  });

  catalogInFlight = task;
  return task;
}

export function clearHyperliquidFuturesCache(): void {
  catalogCache = null;
  catalogInFlight = null;
}

/**
 * Normalizes any user/API symbol input into the exact case-sensitive Hyperliquid coin identifier
 * (e.g. "BTC", "ETH", "HYPE", "kPEPE", "kSHIB").
 */
export function normalizeHyperliquidFuturesSymbol(rawInput: string): string | null {
  if (typeof rawInput !== 'string') return null;
  let cleaned = rawInput.trim();
  if (!cleaned) return null;

  // Strip market prefixes like HYPERLIQUID_FUTURES:BTC or HL:BTC
  cleaned = cleaned.replace(/^(hyperliquid_futures|hyperliquid|hl)\s*:/i, '').trim();
  // Strip trailing .P / PERP
  cleaned = cleaned.replace(/\.P$/i, '').replace(/[-/_]?PERP$/i, '');
  // Strip quote suffix like /USDC, -USDC, _USDT, USDC, USDT (preserve base coin)
  cleaned = cleaned.replace(/[-/_](USDC|USDT|USD)$/i, '');
  if (/^[A-Za-z0-9]{2,16}(USDC|USDT)$/i.test(cleaned) && cleaned.length > 4) {
    cleaned = cleaned.replace(/(USDC|USDT)$/i, '');
  }
  cleaned = cleaned.replace(/[^A-Za-z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 24) return null;

  // Map 1000PEPE -> kPEPE etc.
  const upper = cleaned.toUpperCase();
  if (upper.startsWith('1000') && upper.length > 4) {
    const kCandidate = `k${upper.slice(4)}`;
    if (catalogCache?.byCoin.has(kCandidate) || K_PREFIX_COINS.has(kCandidate)) {
      return kCandidate;
    }
  }

  // Exact match in cached catalog (preserves exact Hyperliquid case like kPEPE, kSHIB)
  if (catalogCache) {
    const exact = catalogCache.byCoin.get(cleaned) ?? catalogCache.byUpper.get(upper);
    if (exact) return exact.coin;
    const kMatch = catalogCache.byCoin.get(`k${upper}`);
    if (kMatch) return kMatch.coin;
  }

  // Preserve known k-prefix casing even before catalog warms up
  if (/^k[A-Z0-9]{2,12}$/.test(cleaned)) {
    return cleaned;
  }
  if (upper.startsWith('K') && K_PREFIX_COINS.has(`k${upper.slice(1)}`)) {
    return `k${upper.slice(1)}`;
  }

  return upper;
}

export function hyperliquidItemToMarketPair(item: HyperliquidPerpCatalogItem): MarketPair {
  const friendly = COIN_FRIENDLY_NAMES[item.coin];
  const levLabel = `Hyperliquid Perp · ${item.maxLeverage}x`;
  return {
    id: `hyperliquid_futures:${item.coin}`,
    marketType: 'hyperliquid_futures',
    displayPair: `${item.coin} / USDC.P`,
    baseSymbol: item.coin,
    quoteSymbol: 'USDC',
    baseName: friendly ? `${friendly} · ${levLabel}` : levLabel,
    symbol: item.coin,
    cexSources: ['hyperliquid'],
    priceUsd: item.priceUsd,
    priceChange24h: item.priceChange24h,
    volume24hUsd: item.volume24hUsd,
    priceDecimals: item.priceDecimals,
  };
}

export async function searchHyperliquidFuturesPairs(
  rawQuery: string,
  extraTokens?: Set<string>,
  forceFresh = false
): Promise<MarketPair[]> {
  const catalog = await getHyperliquidFuturesCatalog(forceFresh);
  const q = (rawQuery ?? '').trim();

  if (!q && (!extraTokens || extraTokens.size === 0)) {
    return catalog.ordered.map(hyperliquidItemToMarketPair);
  }

  const lowerQ = q.toLowerCase();
  const isVenueQuery = /^(hyperliquid|hyper|hl|هایپرلیکویید|هایپر\s*لیکویید|هایپر|فیوچرز\s*هایپر)$/i.test(q);
  if (isVenueQuery) {
    return catalog.ordered.map(hyperliquidItemToMarketPair);
  }

  const tokens = new Set<string>();
  const stripped = q
    .replace(/\.p$/i, '')
    .replace(/(hyperliquid|hyper|hl|perp|futures?|هایپرلیکویید|هایپر|فیوچرز)/gi, '')
    .trim();
  const compactUpper = stripped.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compactUpper.length > 0) {
    tokens.add(compactUpper);
    if (compactUpper.endsWith('USDT') && compactUpper.length > 4) {
      tokens.add(compactUpper.slice(0, -4));
    }
    if (compactUpper.endsWith('USDC') && compactUpper.length > 4) {
      tokens.add(compactUpper.slice(0, -4));
    }
    if (compactUpper.startsWith('1000') && compactUpper.length > 4) {
      tokens.add(`K${compactUpper.slice(4)}`);
      tokens.add(compactUpper.slice(4));
    }
  }
  if (extraTokens) {
    for (const t of extraTokens) {
      if (t) tokens.add(t.toUpperCase());
    }
  }

  // Persian quick aliases
  if (/طلا|gold|xau/i.test(q)) tokens.add('PAXG');
  if (/بیت\s*کوین|bitcoin/i.test(q)) tokens.add('BTC');
  if (/اتریوم|ethereum/i.test(q)) tokens.add('ETH');
  if (/سولانا|solana/i.test(q)) tokens.add('SOL');
  if (/هایپ/i.test(q)) tokens.add('HYPE');

  const scored: { item: HyperliquidPerpCatalogItem; score: number }[] = [];

  for (const item of catalog.ordered) {
    const coinUpper = item.coin.toUpperCase();
    const coinNoK = item.coin.startsWith('k') ? item.coin.slice(1).toUpperCase() : coinUpper;
    const friendlyLower = (COIN_FRIENDLY_NAMES[item.coin] ?? '').toLowerCase();
    let rank = 0;

    for (const tok of tokens) {
      let r = 0;
      if (coinUpper === tok || `${coinUpper}USDC` === tok || `${coinUpper}USDT` === tok) r = 1000;
      else if (coinNoK === tok || `1000${coinNoK}` === tok) r = 950;
      else if (coinUpper.startsWith(tok) || coinNoK.startsWith(tok)) r = 740;
      else if (tok.length >= 2 && (coinUpper.includes(tok) || coinNoK.includes(tok))) r = 520;
      if (r > rank) rank = r;
    }

    if (rank === 0 && lowerQ.length >= 2 && friendlyLower && friendlyLower.includes(lowerQ)) {
      rank = 620;
    }

    if (rank > 0) {
      const volBoost = Math.min(40, Math.log10(Math.max(1, item.volume24hUsd)) * 3.8);
      scored.push({ item, score: rank + volBoost });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 250).map((s) => hyperliquidItemToMarketPair(s.item));
}

export async function fetchHyperliquidFuturesTicker(rawSymbol: string): Promise<HyperliquidFuturesTickerPayload> {
  // Fast 2-second TTL for live ticker & SSE updates
  const catalog = await getHyperliquidFuturesCatalog(false, 2_000);
  const coin = normalizeHyperliquidFuturesSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
  const item =
    catalog.byCoin.get(coin) ??
    catalog.byUpper.get(coin.toUpperCase()) ??
    catalog.byCoin.get(`k${coin.toUpperCase()}`);

  if (!item) {
    throw new Error(`نماد ${rawSymbol} در بازار فیوچرز هایپرلیکویید یافت نشد.`);
  }

  const priceChange = item.priceUsd - item.prevDayPx;
  const highApprox = Math.max(item.priceUsd, item.prevDayPx, item.askPrice);
  const lowApprox = Math.min(item.priceUsd, item.prevDayPx, item.bidPrice);

  return {
    symbol: item.coin,
    exchange: 'Hyperliquid Perp',
    lastPrice: item.priceUsd,
    priceChange,
    priceChangePercent: item.priceChange24h,
    highPrice: highApprox,
    lowPrice: lowApprox,
    volume: item.volume24hBase,
    quoteVolume: item.volume24hUsd,
    openPrice: item.prevDayPx,
    bidPrice: item.bidPrice,
    askPrice: item.askPrice,
    updatedAt: Date.now(),
  };
}

function parseHyperliquidCandles(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  for (const row of raw as HyperliquidCandleItem[]) {
    if (!row || typeof row !== 'object') continue;
    const tMs = Number(row.t);
    const o = Number(row.o);
    const h = Number(row.h);
    const l = Number(row.l);
    const c = Number(row.c);
    const v = Number(row.v);
    if (!Number.isFinite(tMs) || !Number.isFinite(o) || !Number.isFinite(c) || o <= 0 || c <= 0) continue;
    const high = Number.isFinite(h) && h > 0 ? Math.max(h, o, c) : Math.max(o, c);
    const low = Number.isFinite(l) && l > 0 ? Math.min(l, o, c) : Math.min(o, c);
    out.push({
      time: Math.floor(tMs / 1000),
      open: o,
      high,
      low,
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }
  out.sort((a, b) => a.time - b.time);
  // Deduplicate timestamps (keep last)
  const deduped: Candle[] = [];
  for (const bar of out) {
    if (deduped.length > 0 && deduped[deduped.length - 1].time === bar.time) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

/**
 * Resolves the exact Hyperliquid coin casing using the live catalog (important for kPEPE, kSHIB, etc.)
 */
export async function resolveExactHyperliquidCoin(rawSymbol: string): Promise<string> {
  try {
    const catalog = await getHyperliquidFuturesCatalog(false, 60_000);
    const norm = normalizeHyperliquidFuturesSymbol(rawSymbol);
    if (norm) {
      const hit =
        catalog.byCoin.get(norm) ??
        catalog.byUpper.get(norm.toUpperCase()) ??
        catalog.byCoin.get(`k${norm.toUpperCase()}`);
      if (hit) return hit.coin;
      return norm;
    }
  } catch {
    // fall back to offline normalization
  }
  return normalizeHyperliquidFuturesSymbol(rawSymbol) ?? rawSymbol.trim().toUpperCase();
}

export async function fetchHyperliquidFuturesLatestCandles(
  rawSymbol: string,
  intervalKey: string,
  count = 5
): Promise<Candle[]> {
  const cfg = HL_INTERVAL_MAP[intervalKey] ?? HL_INTERVAL_MAP['15m'];
  const coin = await resolveExactHyperliquidCoin(rawSymbol);
  const safeCount = Math.min(5000, Math.max(2, Math.floor(count)));
  const endTime = Date.now();
  const startTime = Math.max(0, endTime - (safeCount + 2) * cfg.stepSec * 1000);

  const raw = await postHyperliquidInfo<HyperliquidCandleItem[]>(
    {
      type: 'candleSnapshot',
      req: {
        coin,
        interval: cfg.apiInterval,
        startTime,
        endTime,
      },
    },
    8_000,
    1
  );

  const parsed = parseHyperliquidCandles(raw);
  return parsed.length > safeCount ? parsed.slice(parsed.length - safeCount) : parsed;
}

/**
 * Fetches all available native candles from Hyperliquid's official candleSnapshot endpoint
 * (up to ~5,000 most recent candles per interval, or bounded by startMs/endMs).
 */
export async function fetchHyperliquidFuturesNativeCandles(
  rawSymbol: string,
  intervalKey: string,
  requestedLimit: number,
  options?: {
    startMs?: number;
    endMs?: number;
    isAborted?: () => boolean;
  }
): Promise<{ coin: string; candles: Candle[] }> {
  const cfg = HL_INTERVAL_MAP[intervalKey] ?? HL_INTERVAL_MAP['15m'];
  const coin = await resolveExactHyperliquidCoin(rawSymbol);
  const nowMs = Date.now();
  const endMs = Math.min(nowMs, options?.endMs ?? nowMs);
  const maxNativeBars = Math.min(Math.max(100, requestedLimit), 5000);
  const defaultStartMs = Math.max(Date.UTC(2023, 0, 1), endMs - maxNativeBars * cfg.stepSec * 1000);
  const startMs = options?.startMs !== undefined ? Math.max(options.startMs, defaultStartMs) : defaultStartMs;

  if (options?.isAborted?.() || startMs >= endMs) {
    return { coin, candles: [] };
  }

  const raw = await postHyperliquidInfo<HyperliquidCandleItem[]>(
    {
      type: 'candleSnapshot',
      req: {
        coin,
        interval: cfg.apiInterval,
        startTime: startMs,
        endTime: endMs,
      },
    },
    12_000,
    2
  );

  const candles = parseHyperliquidCandles(raw);
  return { coin, candles };
}

/**
 * Maps a Hyperliquid perpetual coin to historical archive candidates (Binance Vision + MEXC Futures)
 * so charts and backtests can seamlessly stitch up to 3,000,000 candles BEFORE Hyperliquid's 5,000-bar retention window.
 */
export function resolveHyperliquidArchiveMapping(coin: string): HyperliquidArchiveMapping {
  const clean = coin.trim();
  const kMatch = /^k([A-Z0-9]{2,14})$/.exec(clean);
  if (kMatch) {
    const rawBase = kMatch[1];
    return {
      coin: clean,
      binanceSymbols: [`${rawBase}USDT`, `${rawBase}USDC`],
      mexcFuturesSymbols: [`${rawBase}_USDT`],
      initialPriceScale: 1000,
    };
  }

  const upper = clean.toUpperCase();
  // Map known Hyperliquid ticker aliases to Binance/MEXC equivalents
  const aliasMap: Record<string, string[]> = {
    POL: ['POLUSDT', 'MATICUSDT'],
    RNDR: ['RENDERUSDT', 'RNDRUSDT'],
    RENDER: ['RENDERUSDT', 'RNDRUSDT'],
    S: ['SUSDT', 'FTMUSDT'],
  };

  const binanceSymbols = aliasMap[upper] ? [...aliasMap[upper]] : [`${upper}USDT`, `${upper}USDC`];
  const mexcFuturesSymbols = [`${upper}_USDT`];

  return {
    coin: clean,
    binanceSymbols,
    mexcFuturesSymbols,
    initialPriceScale: 1,
  };
}

/**
 * Calibrates and validates the price scaling factor between historical archive candles and
 * native Hyperliquid candles at the stitch boundary. Returns null if prices are incompatible.
 */
export function calibrateHyperliquidStitchScale(
  histCloseAtBoundary: number,
  hlOpenAtBoundary: number,
  initialScale: number
): number | null {
  if (!Number.isFinite(histCloseAtBoundary) || histCloseAtBoundary <= 0) return null;
  if (!Number.isFinite(hlOpenAtBoundary) || hlOpenAtBoundary <= 0) return null;

  const baseScale = Number.isFinite(initialScale) && initialScale > 0 ? initialScale : 1;
  const scaledHist = histCloseAtBoundary * baseScale;
  const ratio = hlOpenAtBoundary / scaledHist;

  // Direct match (within reasonable spot/perp basis & gap tolerance)
  if (ratio >= 0.45 && ratio <= 2.2) {
    return baseScale;
  }
  // Auto-detect 1000x denomination (e.g. kPEPE vs PEPE)
  if (ratio >= 450 && ratio <= 2200) {
    return baseScale * 1000;
  }
  // Auto-detect 1/1000x denomination
  if (ratio >= 0.00045 && ratio <= 0.0022) {
    return baseScale / 1000;
  }
  // Incompatible asset sharing a ticker name -> refuse corrupt stitch
  return null;
}
