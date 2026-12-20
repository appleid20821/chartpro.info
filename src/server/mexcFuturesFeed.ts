import type { Candle, MarketPair } from '../types/market.ts';

const MEXC_FUTURES_BASE = 'https://contract.mexc.com';
const FUTURES_SYMBOL_RE = /^[A-Z0-9]{1,20}_[A-Z0-9]{2,12}$/;

const INTERVAL_TO_MEXC_FUTURES: Record<string, { api: string; sec: number }> = {
  '1m': { api: 'Min1', sec: 60 },
  '5m': { api: 'Min5', sec: 300 },
  '15m': { api: 'Min15', sec: 900 },
  '30m': { api: 'Min30', sec: 1800 },
  '1h': { api: 'Min60', sec: 3600 },
  '4h': { api: 'Hour4', sec: 14400 },
  '1d': { api: 'Day1', sec: 86400 },
  '1w': { api: 'Week1', sec: 604800 },
};

const POPULAR_FUTURES_SYMBOLS = [
  'BTC_USDT',
  'ETH_USDT',
  'SOL_USDT',
  'XRP_USDT',
  'BNB_USDT',
  'DOGE_USDT',
  'SUI_USDT',
  'ADA_USDT',
  'LINK_USDT',
  'AVAX_USDT',
  'PEPE_USDT',
  'TON_USDT',
  'LTC_USDT',
  'ARB_USDT',
  'NEAR_USDT',
  'TRX_USDT',
  'WIF_USDT',
  'TAO_USDT',
  'AAVE_USDT',
  'UNI_USDT',
  'OP_USDT',
  'APT_USDT',
  'DOT_USDT',
  'INJ_USDT',
  'HBAR_USDT',
  'BCH_USDT',
  'KAS_USDT',
  'SHIB_USDT',
  'RENDER_USDT',
  'FET_USDT',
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
};

export interface MexcFuturesCatalogEntry {
  symbol: string; // e.g. ETH_USDT
  baseSymbol: string; // e.g. ETH
  quoteSymbol: string; // e.g. USDT
  baseName?: string;
  lastPrice: number;
  priceChangePercent: number;
  quoteVolume: number; // amount24 (USDT volume)
  volume24: number;
  high24Price: number;
  low24Price: number;
  fundingRate?: number;
  priceScale?: number;
}

export interface MexcFuturesTickerPayload {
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

interface RawContractDetail {
  symbol?: string;
  baseCoin?: string;
  quoteCoin?: string;
  state?: number;
  priceScale?: number;
}

interface RawContractTicker {
  symbol?: string;
  lastPrice?: number;
  bid1?: number;
  ask1?: number;
  volume24?: number;
  amount24?: number;
  lower24Price?: number;
  high24Price?: number;
  riseFallRate?: number;
  riseFallValue?: number;
  fairPrice?: number;
  indexPrice?: number;
  fundingRate?: number;
  timestamp?: number;
}

interface RawKlineData {
  time?: number[];
  open?: number[];
  high?: number[];
  low?: number[];
  close?: number[];
  vol?: number[];
  amount?: number[];
}

let contractMetaCache: {
  updatedAt: number;
  bySymbol: Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>;
} | null = null;

let futuresCatalogCache: {
  updatedAt: number;
  entries: MexcFuturesCatalogEntry[];
  bySymbol: Map<string, MexcFuturesCatalogEntry>;
} | null = null;
let futuresCatalogInFlight: Promise<Map<string, MexcFuturesCatalogEntry>> | null = null;

export function clearMexcFuturesCache(): void {
  contractMetaCache = null;
  futuresCatalogCache = null;
}

/**
 * Strictly normalize any user/app crypto pair string (e.g. "ETH_USDT", "ETHUSDT", "ETH / USDT.P", "BTC/USDT")
 * into a valid MEXC Futures contract symbol like "ETH_USDT".
 */
export function normalizeMexcFuturesSymbol(raw: string): string | null {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^MEXC_FUTURES:/i, '')
    .replace(/^CEX:/i, '')
    .replace(/\.P$/i, '')
    .replace(/\s*(PERP|PERPETUAL|FUTURES|SWAP)\s*$/i, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  // Already has separator like ETH_USDT, ETH/USDT, ETH-USDT
  const sepMatch = cleaned.match(/^([A-Z0-9]{1,20})[/_-]([A-Z0-9]{2,12})$/);
  if (sepMatch) {
    const sym = `${sepMatch[1]}_${sepMatch[2]}`;
    return FUTURES_SYMBOL_RE.test(sym) ? sym : null;
  }

  // Compact form like ETHUSDT, BTCUSDC, SOLUSD
  const compact = cleaned.replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{3,28}$/.test(compact)) return null;
  for (const quote of ['USDT', 'USDC', 'USD']) {
    if (compact.endsWith(quote) && compact.length > quote.length) {
      const base = compact.slice(0, -quote.length);
      const sym = `${base}_${quote}`;
      return FUTURES_SYMBOL_RE.test(sym) ? sym : null;
    }
  }
  return null;
}

async function fetchFuturesJson<T>(urlPath: string, timeoutMs = 7000, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${MEXC_FUTURES_BASE}${urlPath}`, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ETHLab-Chart/1.0',
        },
      });
      if (!res.ok) {
        throw new Error(`MEXC Futures HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('MEXC Futures request failed');
}

async function getContractMetaMap(
  forceFresh = false
): Promise<Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>> {
  const now = Date.now();
  if (!forceFresh && contractMetaCache && now - contractMetaCache.updatedAt < 10 * 60_000) {
    return contractMetaCache.bySymbol;
  }
  const payload = await fetchFuturesJson<{ success?: boolean; data?: RawContractDetail[] }>(
    '/api/v1/contract/detail',
    8000,
    1
  );
  const bySymbol = new Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>();
  if (Array.isArray(payload.data)) {
    for (const item of payload.data) {
      if (item.state !== 0) continue; // only active trading contracts
      const sym = typeof item.symbol === 'string' ? item.symbol.toUpperCase() : '';
      if (!FUTURES_SYMBOL_RE.test(sym)) continue;
      const parts = sym.split('_');
      const baseSymbol = (item.baseCoin || parts[0] || '').toUpperCase();
      const quoteSymbol = (item.quoteCoin || parts[1] || 'USDT').toUpperCase();
      if (!baseSymbol || !quoteSymbol) continue;
      bySymbol.set(sym, {
        baseSymbol,
        quoteSymbol,
        priceScale: typeof item.priceScale === 'number' && Number.isFinite(item.priceScale) ? item.priceScale : undefined,
      });
    }
  }
  contractMetaCache = { updatedAt: Date.now(), bySymbol };
  return bySymbol;
}

export async function getMexcFuturesCatalog(forceFresh = false): Promise<Map<string, MexcFuturesCatalogEntry>> {
  const now = Date.now();
  if (!forceFresh && futuresCatalogCache && now - futuresCatalogCache.updatedAt < 25_000) {
    return futuresCatalogCache.bySymbol;
  }
  if (!forceFresh && futuresCatalogInFlight) {
    return futuresCatalogInFlight;
  }

  const task = (async (): Promise<Map<string, MexcFuturesCatalogEntry>> => {
    const [metaMap, tickerPayload] = await Promise.all([
      getContractMetaMap(false).catch(() => new Map<string, { baseSymbol: string; quoteSymbol: string; priceScale?: number }>()),
      fetchFuturesJson<{ success?: boolean; data?: RawContractTicker[] }>('/api/v1/contract/ticker', 8000, 1),
    ]);

    const bySymbol = new Map<string, MexcFuturesCatalogEntry>();
    const list = Array.isArray(tickerPayload.data) ? tickerPayload.data : [];

    for (const row of list) {
      const sym = typeof row.symbol === 'string' ? row.symbol.toUpperCase() : '';
      if (!FUTURES_SYMBOL_RE.test(sym)) continue;
      // If detail metadata loaded, skip inactive contracts
      if (metaMap.size > 0 && !metaMap.has(sym)) continue;
      const meta = metaMap.get(sym);
      const parts = sym.split('_');
      const baseSymbol = meta?.baseSymbol || parts[0];
      const quoteSymbol = meta?.quoteSymbol || parts[1];
      if (!baseSymbol || !quoteSymbol) continue;

      const lastPrice = Number(row.lastPrice ?? 0);
      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
      const riseFallRate = Number(row.riseFallRate ?? 0);
      const amount24 = Number(row.amount24 ?? 0);
      const volume24 = Number(row.volume24 ?? 0);
      const high24 = Number(row.high24Price ?? lastPrice);
      const low24 = Number(row.lower24Price ?? lastPrice);

      bySymbol.set(sym, {
        symbol: sym,
        baseSymbol,
        quoteSymbol,
        baseName: KNOWN_FUTURES_NAMES[baseSymbol],
        lastPrice,
        priceChangePercent: Number.isFinite(riseFallRate) ? riseFallRate * 100 : 0,
        quoteVolume: Number.isFinite(amount24) && amount24 >= 0 ? amount24 : 0,
        volume24: Number.isFinite(volume24) && volume24 >= 0 ? volume24 : 0,
        high24Price: Number.isFinite(high24) ? high24 : lastPrice,
        low24Price: Number.isFinite(low24) ? low24 : lastPrice,
        fundingRate: typeof row.fundingRate === 'number' && Number.isFinite(row.fundingRate) ? row.fundingRate : undefined,
        priceScale: meta?.priceScale,
      });
    }

    const entries = Array.from(bySymbol.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    futuresCatalogCache = { updatedAt: Date.now(), entries, bySymbol };
    return bySymbol;
  })().finally(() => {
    futuresCatalogInFlight = null;
  });

  futuresCatalogInFlight = task;
  return task;
}

export function futuresCatalogEntryToMarketPair(entry: MexcFuturesCatalogEntry): MarketPair {
  return {
    id: `mexc_futures:${entry.symbol}`,
    marketType: 'mexc_futures',
    displayPair: `${entry.baseSymbol} / ${entry.quoteSymbol}.P`,
    baseSymbol: entry.baseSymbol,
    quoteSymbol: entry.quoteSymbol,
    baseName: entry.baseName,
    symbol: entry.symbol,
    cexSources: ['mexc'],
    priceDecimals: entry.priceScale,
    priceUsd: entry.lastPrice,
    priceChange24h: entry.priceChangePercent,
    volume24hUsd: entry.quoteVolume,
  };
}

export async function searchMexcFuturesPairs(
  query: string,
  extraTokens?: Set<string>,
  forceFresh = false
): Promise<MarketPair[]> {
  const catalog = await getMexcFuturesCatalog(forceFresh);
  const trimmed = query.trim();

  if (!trimmed) {
    const out: MarketPair[] = [];
    const seen = new Set<string>();
    for (const sym of POPULAR_FUTURES_SYMBOLS) {
      const entry = catalog.get(sym);
      if (entry) {
        out.push(futuresCatalogEntryToMarketPair(entry));
        seen.add(sym);
      }
    }
    const byVol = futuresCatalogCache?.entries ?? Array.from(catalog.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    for (const entry of byVol) {
      if (seen.has(entry.symbol)) continue;
      out.push(futuresCatalogEntryToMarketPair(entry));
      seen.add(entry.symbol);
    }
    return out;
  }

  const lowerQ = trimmed.toLowerCase();
  const isGenericFuturesQuery = /^(futures|perp|perpetual|mexc\s*futures?|فیوچرز|فیوچر|فیوچرز\s*مکسی|مکسی\s*فیوچرز)$/i.test(
    trimmed
  );
  if (isGenericFuturesQuery) {
    const byVol = futuresCatalogCache?.entries ?? Array.from(catalog.values()).sort((a, b) => b.quoteVolume - a.quoteVolume);
    return byVol.map(futuresCatalogEntryToMarketPair);
  }

  const tokens = new Set<string>();
  const compactUpper = trimmed
    .toUpperCase()
    .replace(/\.P$/i, '')
    .replace(/(PERP|FUTURES)$/i, '')
    .replace(/[^A-Z0-9]/g, '');
  if (compactUpper.length > 0) tokens.add(compactUpper);
  const normSym = normalizeMexcFuturesSymbol(trimmed);
  if (normSym) tokens.add(normSym);
  if (extraTokens) {
    for (const t of extraTokens) {
      if (t) tokens.add(t.toUpperCase());
    }
  }

  const scored: { entry: MexcFuturesCatalogEntry; score: number }[] = [];
  for (const entry of catalog.values()) {
    let rank = 0;
    const compactSym = entry.symbol.replace('_', '');
    const nameLower = (entry.baseName ?? '').toLowerCase();

    for (const tok of tokens) {
      let r = 0;
      if (entry.symbol === tok || compactSym === tok) r = 1000;
      else if (entry.baseSymbol === tok && entry.quoteSymbol === 'USDT') r = 950;
      else if (entry.baseSymbol === tok) r = 880;
      else if (nameLower && nameLower === lowerQ && entry.quoteSymbol === 'USDT') r = 850;
      else if (compactSym.startsWith(tok) || entry.symbol.startsWith(tok)) r = 720;
      else if (entry.baseSymbol.startsWith(tok)) r = 680;
      else if (nameLower && nameLower.includes(lowerQ)) r = 600;
      else if (tok.length >= 3 && compactSym.includes(tok)) r = 450;
      if (r > rank) rank = r;
    }

    if (rank > 0) {
      const quoteBoost = entry.quoteSymbol === 'USDT' ? 40 : entry.quoteSymbol === 'USDC' ? 20 : 0;
      const volBoost = Math.min(35, Math.log10(Math.max(1, entry.quoteVolume)) * 3.5);
      scored.push({ entry, score: rank + quoteBoost + volBoost });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 500).map((s) => futuresCatalogEntryToMarketPair(s.entry));
}

export async function fetchMexcFuturesTicker(symbol: string): Promise<MexcFuturesTickerPayload> {
  const sym = normalizeMexcFuturesSymbol(symbol);
  if (!sym) {
    throw new Error('نماد فیوچرز MEXC نامعتبر است.');
  }

  const payload = await fetchFuturesJson<{ success?: boolean; data?: RawContractTicker }>(
    `/api/v1/contract/ticker?symbol=${encodeURIComponent(sym)}`,
    6000,
    1
  );
  const row = payload.data;
  if (!row || typeof row.lastPrice !== 'number' || !Number.isFinite(row.lastPrice) || row.lastPrice <= 0) {
    throw new Error(`تیکر فیوچرز MEXC برای ${sym} در دسترس نیست.`);
  }

  const lastPrice = row.lastPrice;
  const riseFallRate = Number(row.riseFallRate ?? 0);
  const priceChangePercent = Number.isFinite(riseFallRate) ? riseFallRate * 100 : 0;
  const priceChange =
    typeof row.riseFallValue === 'number' && Number.isFinite(row.riseFallValue)
      ? row.riseFallValue
      : priceChangePercent !== -100
        ? lastPrice - lastPrice / (1 + priceChangePercent / 100)
        : 0;
  const openPrice = lastPrice - priceChange;

  const bidPrice = typeof row.bid1 === 'number' && Number.isFinite(row.bid1) && row.bid1 > 0 ? row.bid1 : undefined;
  const askPrice = typeof row.ask1 === 'number' && Number.isFinite(row.ask1) && row.ask1 > 0 ? row.ask1 : undefined;

  return {
    symbol: row.symbol || sym,
    exchange: 'MEXC Futures',
    lastPrice,
    bidPrice,
    askPrice,
    priceChange,
    priceChangePercent,
    highPrice: typeof row.high24Price === 'number' && Number.isFinite(row.high24Price) ? row.high24Price : lastPrice,
    lowPrice: typeof row.lower24Price === 'number' && Number.isFinite(row.lower24Price) ? row.lower24Price : lastPrice,
    volume: typeof row.volume24 === 'number' && Number.isFinite(row.volume24) ? row.volume24 : 0,
    quoteVolume: typeof row.amount24 === 'number' && Number.isFinite(row.amount24) ? row.amount24 : 0,
    openPrice: Number.isFinite(openPrice) && openPrice > 0 ? openPrice : lastPrice,
    updatedAt: Date.now(),
  };
}

function parseKlineColumns(data: RawKlineData | undefined): Candle[] {
  if (!data || !Array.isArray(data.time) || data.time.length === 0) return [];
  const times = data.time;
  const opens = Array.isArray(data.open) ? data.open : [];
  const highs = Array.isArray(data.high) ? data.high : [];
  const lows = Array.isArray(data.low) ? data.low : [];
  const closes = Array.isArray(data.close) ? data.close : [];
  const vols = Array.isArray(data.vol) ? data.vol : [];

  const out: Candle[] = [];
  for (let i = 0; i < times.length; i++) {
    const rawT = Number(times[i]);
    const t = rawT > 1e12 ? Math.floor(rawT / 1000) : Math.floor(rawT);
    const o = Number(opens[i]);
    const h = Number(highs[i]);
    const l = Number(lows[i]);
    const c = Number(closes[i]);
    const v = Number(vols[i] ?? 0);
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

export async function fetchMexcFuturesLatestCandles(
  symbol: string,
  intervalKey: string,
  count = 4
): Promise<Candle[]> {
  const sym = normalizeMexcFuturesSymbol(symbol);
  if (!sym) return [];
  const iv = INTERVAL_TO_MEXC_FUTURES[intervalKey] ?? INTERVAL_TO_MEXC_FUTURES['15m'];
  const nowSec = Math.floor(Date.now() / 1000);
  const startSec = nowSec - iv.sec * Math.max(4, count + 2);
  const payload = await fetchFuturesJson<{ success?: boolean; data?: RawKlineData }>(
    `/api/v1/contract/kline/${encodeURIComponent(sym)}?interval=${encodeURIComponent(iv.api)}&start=${startSec}&end=${nowSec + iv.sec}`,
    5000,
    1
  );
  const candles = parseKlineColumns(payload.data);
  return candles.slice(-Math.max(2, count));
}

export async function fetchMexcFuturesHistoricalCandles(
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
  const sym = normalizeMexcFuturesSymbol(symbol);
  if (!sym) {
    throw new Error('نماد فیوچرز MEXC نامعتبر است.');
  }
  const iv = INTERVAL_TO_MEXC_FUTURES[intervalKey];
  if (!iv) {
    throw new Error(`تایم‌فریم ${intervalKey} برای فیوچرز MEXC پشتیبانی نمی‌شود (از 1m به بالا انتخاب کنید).`);
  }

  // MEXC Futures returns at most ~2000 bars per request and treats boundaries strictly;
  // use 1990-bar overlapping windows aligned to candle buckets so ZERO candles are ever dropped at window edges.
  const MAX_BARS_PER_REQ = 1990;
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
  const totalWindows = Math.min(165, Math.max(1, Math.ceil(spanBars / MAX_BARS_PER_REQ)));

  const windows: Array<{ start: number; end: number }> = [];
  let cursorEnd = endSec;
  const minEpochSec = explicitStartSec ?? Math.floor(Date.UTC(2019, 0, 1) / 1000);

  for (let w = 0; w < totalWindows; w++) {
    if (cursorEnd <= minEpochSec) break;
    const winStart = Math.max(minEpochSec, cursorEnd - iv.sec * MAX_BARS_PER_REQ);
    windows.push({ start: winStart, end: cursorEnd });
    if (winStart <= minEpochSec) break;
    cursorEnd = winStart;
  }

  const byTime = new Map<number, Candle>();
  const CONCURRENCY = 5;
  let consecutiveEmptyBatches = 0;

  for (let i = 0; i < windows.length; i += CONCURRENCY) {
    if (options?.isAborted?.()) break;
    const batch = windows.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (win) => {
        try {
          const payload = await fetchFuturesJson<{ success?: boolean; data?: RawKlineData }>(
            `/api/v1/contract/kline/${encodeURIComponent(sym)}?interval=${encodeURIComponent(iv.api)}&start=${win.start}&end=${win.end}`,
            8000,
            1
          );
          return parseKlineColumns(payload.data);
        } catch {
          return [] as Candle[];
        }
      })
    );

    let batchAdded = 0;
    for (const rows of results) {
      for (const c of rows) {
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
      source: 'MEXC Futures',
      fromCache: false,
    });

    if (batchAdded === 0) {
      consecutiveEmptyBatches++;
      if (consecutiveEmptyBatches >= 2) break; // reached contract inception
    } else {
      consecutiveEmptyBatches = 0;
    }

    if (!explicitStartSec && loaded >= target) break;
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  if (candles.length === 0) {
    throw new Error(`کندل تاریخی برای قرارداد فیوچرز ${sym} در MEXC یافت نشد.`);
  }
  return {
    candles: !explicitStartSec && candles.length > target ? candles.slice(-target) : candles,
    source: 'MEXC Futures',
  };
}
