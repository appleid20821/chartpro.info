import type { Candle, ForexCategory, MarketPair, Ticker24h } from '../types/market.ts';
import {
  getApiAuthHeaders,
  getApiBaseUrl,
  getApiExtraConfig,
  getApiSecret,
  isApiEnabled,
} from './apiRegistry.ts';

export interface ForexInstrumentSpec {
  symbol: string; // Compact uppercase key, e.g. 'EURUSD', 'XAUUSD'
  displayPair: string; // e.g. 'EUR / USD', 'XAU / USD'
  baseSymbol: string;
  quoteSymbol: string;
  baseName: string;
  category: ForexCategory;
  oandaInstrument: string; // e.g. 'EUR_USD', 'XAU_USD'
  yahooTicker: string; // e.g. 'EURUSD=X', 'GC=F'
  twelveDataSymbol: string; // e.g. 'EUR/USD', 'XAU/USD'
  decimals: number;
  aliases: string[]; // English + Persian search aliases
}

export const FOREX_CATALOG: ForexInstrumentSpec[] = [
  // Precious Metals & Commodities
  {
    symbol: 'XAUUSD',
    displayPair: 'XAU / USD',
    baseSymbol: 'XAU',
    quoteSymbol: 'USD',
    baseName: 'Gold Spot',
    category: 'metal',
    oandaInstrument: 'XAU_USD',
    yahooTicker: 'GC=F',
    twelveDataSymbol: 'XAU/USD',
    decimals: 2,
    aliases: ['gold', 'xau', 'xauusd', 'طلا', 'انس', 'انس طلا', 'طلای جهانی', 'اونس', 'metal', 'forex', 'فارکس'],
  },
  {
    symbol: 'XAGUSD',
    displayPair: 'XAG / USD',
    baseSymbol: 'XAG',
    quoteSymbol: 'USD',
    baseName: 'Silver Spot',
    category: 'metal',
    oandaInstrument: 'XAG_USD',
    yahooTicker: 'SI=F',
    twelveDataSymbol: 'XAG/USD',
    decimals: 3,
    aliases: ['silver', 'xag', 'xagusd', 'نقره', 'metal', 'forex', 'فارکس'],
  },
  {
    symbol: 'WTIUSD',
    displayPair: 'WTI / USD',
    baseSymbol: 'WTI',
    quoteSymbol: 'USD',
    baseName: 'Crude Oil WTI',
    category: 'metal',
    oandaInstrument: 'WTICO_USD',
    yahooTicker: 'CL=F',
    twelveDataSymbol: 'WTI/USD',
    decimals: 2,
    aliases: ['oil', 'usoil', 'wti', 'crude', 'نفت', 'نفت خام', 'forex', 'فارکس'],
  },

  // Major Forex Pairs
  {
    symbol: 'EURUSD',
    displayPair: 'EUR / USD',
    baseSymbol: 'EUR',
    quoteSymbol: 'USD',
    baseName: 'Euro / US Dollar',
    category: 'major',
    oandaInstrument: 'EUR_USD',
    yahooTicker: 'EURUSD=X',
    twelveDataSymbol: 'EUR/USD',
    decimals: 5,
    aliases: ['eur', 'euro', 'eurusd', 'یورو', 'یورو دلار', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'GBPUSD',
    displayPair: 'GBP / USD',
    baseSymbol: 'GBP',
    quoteSymbol: 'USD',
    baseName: 'British Pound / US Dollar',
    category: 'major',
    oandaInstrument: 'GBP_USD',
    yahooTicker: 'GBPUSD=X',
    twelveDataSymbol: 'GBP/USD',
    decimals: 5,
    aliases: ['gbp', 'pound', 'cable', 'gbpusd', 'پوند', 'پوند دلار', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'USDJPY',
    displayPair: 'USD / JPY',
    baseSymbol: 'USD',
    quoteSymbol: 'JPY',
    baseName: 'US Dollar / Japanese Yen',
    category: 'major',
    oandaInstrument: 'USD_JPY',
    yahooTicker: 'USDJPY=X',
    twelveDataSymbol: 'USD/JPY',
    decimals: 3,
    aliases: ['jpy', 'yen', 'usdjpy', 'ین', 'دلار ین', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'USDCHF',
    displayPair: 'USD / CHF',
    baseSymbol: 'USD',
    quoteSymbol: 'CHF',
    baseName: 'US Dollar / Swiss Franc',
    category: 'major',
    oandaInstrument: 'USD_CHF',
    yahooTicker: 'USDCHF=X',
    twelveDataSymbol: 'USD/CHF',
    decimals: 5,
    aliases: ['chf', 'franc', 'swiss', 'usdchf', 'فرانک', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'AUDUSD',
    displayPair: 'AUD / USD',
    baseSymbol: 'AUD',
    quoteSymbol: 'USD',
    baseName: 'Australian Dollar / US Dollar',
    category: 'major',
    oandaInstrument: 'AUD_USD',
    yahooTicker: 'AUDUSD=X',
    twelveDataSymbol: 'AUD/USD',
    decimals: 5,
    aliases: ['aud', 'aussie', 'audusd', 'دلار استرالیا', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'USDCAD',
    displayPair: 'USD / CAD',
    baseSymbol: 'USD',
    quoteSymbol: 'CAD',
    baseName: 'US Dollar / Canadian Dollar',
    category: 'major',
    oandaInstrument: 'USD_CAD',
    yahooTicker: 'USDCAD=X',
    twelveDataSymbol: 'USD/CAD',
    decimals: 5,
    aliases: ['cad', 'loonie', 'usdcad', 'دلار کانادا', 'forex', 'فارکس', 'fx'],
  },
  {
    symbol: 'NZDUSD',
    displayPair: 'NZD / USD',
    baseSymbol: 'NZD',
    quoteSymbol: 'USD',
    baseName: 'New Zealand Dollar / US Dollar',
    category: 'major',
    oandaInstrument: 'NZD_USD',
    yahooTicker: 'NZDUSD=X',
    twelveDataSymbol: 'NZD/USD',
    decimals: 5,
    aliases: ['nzd', 'kiwi', 'nzdusd', 'دلار نیوزیلند', 'forex', 'فارکس', 'fx'],
  },

  // Minor Crosses
  {
    symbol: 'EURGBP',
    displayPair: 'EUR / GBP',
    baseSymbol: 'EUR',
    quoteSymbol: 'GBP',
    baseName: 'Euro / British Pound',
    category: 'minor',
    oandaInstrument: 'EUR_GBP',
    yahooTicker: 'EURGBP=X',
    twelveDataSymbol: 'EUR/GBP',
    decimals: 5,
    aliases: ['eurgbp', 'یورو پوند', 'forex', 'فارکس'],
  },
  {
    symbol: 'EURJPY',
    displayPair: 'EUR / JPY',
    baseSymbol: 'EUR',
    quoteSymbol: 'JPY',
    baseName: 'Euro / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'EUR_JPY',
    yahooTicker: 'EURJPY=X',
    twelveDataSymbol: 'EUR/JPY',
    decimals: 3,
    aliases: ['eurjpy', 'یورو ین', 'forex', 'فارکس'],
  },
  {
    symbol: 'GBPJPY',
    displayPair: 'GBP / JPY',
    baseSymbol: 'GBP',
    quoteSymbol: 'JPY',
    baseName: 'British Pound / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'GBP_JPY',
    yahooTicker: 'GBPJPY=X',
    twelveDataSymbol: 'GBP/JPY',
    decimals: 3,
    aliases: ['gbpjpy', 'پوند ین', 'forex', 'فارکس'],
  },
  {
    symbol: 'EURCHF',
    displayPair: 'EUR / CHF',
    baseSymbol: 'EUR',
    quoteSymbol: 'CHF',
    baseName: 'Euro / Swiss Franc',
    category: 'minor',
    oandaInstrument: 'EUR_CHF',
    yahooTicker: 'EURCHF=X',
    twelveDataSymbol: 'EUR/CHF',
    decimals: 5,
    aliases: ['eurchf', 'forex', 'فارکس'],
  },
  {
    symbol: 'EURAUD',
    displayPair: 'EUR / AUD',
    baseSymbol: 'EUR',
    quoteSymbol: 'AUD',
    baseName: 'Euro / Australian Dollar',
    category: 'minor',
    oandaInstrument: 'EUR_AUD',
    yahooTicker: 'EURAUD=X',
    twelveDataSymbol: 'EUR/AUD',
    decimals: 5,
    aliases: ['euraud', 'forex', 'فارکس'],
  },
  {
    symbol: 'EURCAD',
    displayPair: 'EUR / CAD',
    baseSymbol: 'EUR',
    quoteSymbol: 'CAD',
    baseName: 'Euro / Canadian Dollar',
    category: 'minor',
    oandaInstrument: 'EUR_CAD',
    yahooTicker: 'EURCAD=X',
    twelveDataSymbol: 'EUR/CAD',
    decimals: 5,
    aliases: ['eurcad', 'forex', 'فارکس'],
  },
  {
    symbol: 'GBPAUD',
    displayPair: 'GBP / AUD',
    baseSymbol: 'GBP',
    quoteSymbol: 'AUD',
    baseName: 'British Pound / Australian Dollar',
    category: 'minor',
    oandaInstrument: 'GBP_AUD',
    yahooTicker: 'GBPAUD=X',
    twelveDataSymbol: 'GBP/AUD',
    decimals: 5,
    aliases: ['gbpaud', 'forex', 'فارکس'],
  },
  {
    symbol: 'GBPCAD',
    displayPair: 'GBP / CAD',
    baseSymbol: 'GBP',
    quoteSymbol: 'CAD',
    baseName: 'British Pound / Canadian Dollar',
    category: 'minor',
    oandaInstrument: 'GBP_CAD',
    yahooTicker: 'GBPCAD=X',
    twelveDataSymbol: 'GBP/CAD',
    decimals: 5,
    aliases: ['gbpcad', 'forex', 'فارکس'],
  },
  {
    symbol: 'GBPCHF',
    displayPair: 'GBP / CHF',
    baseSymbol: 'GBP',
    quoteSymbol: 'CHF',
    baseName: 'British Pound / Swiss Franc',
    category: 'minor',
    oandaInstrument: 'GBP_CHF',
    yahooTicker: 'GBPCHF=X',
    twelveDataSymbol: 'GBP/CHF',
    decimals: 5,
    aliases: ['gbpchf', 'forex', 'فارکس'],
  },
  {
    symbol: 'AUDJPY',
    displayPair: 'AUD / JPY',
    baseSymbol: 'AUD',
    quoteSymbol: 'JPY',
    baseName: 'Australian Dollar / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'AUD_JPY',
    yahooTicker: 'AUDJPY=X',
    twelveDataSymbol: 'AUD/JPY',
    decimals: 3,
    aliases: ['audjpy', 'forex', 'فارکس'],
  },
  {
    symbol: 'CADJPY',
    displayPair: 'CAD / JPY',
    baseSymbol: 'CAD',
    quoteSymbol: 'JPY',
    baseName: 'Canadian Dollar / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'CAD_JPY',
    yahooTicker: 'CADJPY=X',
    twelveDataSymbol: 'CAD/JPY',
    decimals: 3,
    aliases: ['cadjpy', 'forex', 'فارکس'],
  },
  {
    symbol: 'CHFJPY',
    displayPair: 'CHF / JPY',
    baseSymbol: 'CHF',
    quoteSymbol: 'JPY',
    baseName: 'Swiss Franc / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'CHF_JPY',
    yahooTicker: 'CHFJPY=X',
    twelveDataSymbol: 'CHF/JPY',
    decimals: 3,
    aliases: ['chfjpy', 'forex', 'فارکس'],
  },
  {
    symbol: 'AUDCAD',
    displayPair: 'AUD / CAD',
    baseSymbol: 'AUD',
    quoteSymbol: 'CAD',
    baseName: 'Australian Dollar / Canadian Dollar',
    category: 'minor',
    oandaInstrument: 'AUD_CAD',
    yahooTicker: 'AUDCAD=X',
    twelveDataSymbol: 'AUD/CAD',
    decimals: 5,
    aliases: ['audcad', 'forex', 'فارکس'],
  },
  {
    symbol: 'NZDJPY',
    displayPair: 'NZD / JPY',
    baseSymbol: 'NZD',
    quoteSymbol: 'JPY',
    baseName: 'New Zealand Dollar / Japanese Yen',
    category: 'minor',
    oandaInstrument: 'NZD_JPY',
    yahooTicker: 'NZDJPY=X',
    twelveDataSymbol: 'NZD/JPY',
    decimals: 3,
    aliases: ['nzdjpy', 'forex', 'فارکس'],
  },

  // Exotics
  {
    symbol: 'USDTRY',
    displayPair: 'USD / TRY',
    baseSymbol: 'USD',
    quoteSymbol: 'TRY',
    baseName: 'US Dollar / Turkish Lira',
    category: 'exotic',
    oandaInstrument: 'USD_TRY',
    yahooTicker: 'USDTRY=X',
    twelveDataSymbol: 'USD/TRY',
    decimals: 4,
    aliases: ['try', 'lira', 'usdtry', 'لیر', 'لیر ترکیه', 'forex', 'فارکس'],
  },
  {
    symbol: 'USDMXN',
    displayPair: 'USD / MXN',
    baseSymbol: 'USD',
    quoteSymbol: 'MXN',
    baseName: 'US Dollar / Mexican Peso',
    category: 'exotic',
    oandaInstrument: 'USD_MXN',
    yahooTicker: 'USDMXN=X',
    twelveDataSymbol: 'USD/MXN',
    decimals: 4,
    aliases: ['mxn', 'peso', 'usdmxn', 'پزو', 'forex', 'فارکس'],
  },
];

const FOREX_BY_SYMBOL = new Map<string, ForexInstrumentSpec>(
  FOREX_CATALOG.map((spec) => [spec.symbol, spec])
);
const FOREX_BY_OANDA = new Map<string, ForexInstrumentSpec>(
  FOREX_CATALOG.map((spec) => [spec.oandaInstrument, spec])
);

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface ForexIntervalSpec {
  stepSec: number;
  oandaGranularity: string;
  yahooInterval: string;
  yahooRange: string;
  resampleSec?: number;
  twelveDataInterval: string;
}

const FOREX_INTERVAL_MAP: Record<string, ForexIntervalSpec> = {
  '1m': {
    stepSec: 60,
    oandaGranularity: 'M1',
    yahooInterval: '1m',
    yahooRange: '7d',
    twelveDataInterval: '1min',
  },
  '5m': {
    stepSec: 300,
    oandaGranularity: 'M5',
    yahooInterval: '5m',
    yahooRange: '60d',
    twelveDataInterval: '5min',
  },
  '15m': {
    stepSec: 900,
    oandaGranularity: 'M15',
    yahooInterval: '15m',
    yahooRange: '60d',
    twelveDataInterval: '15min',
  },
  '30m': {
    stepSec: 1800,
    oandaGranularity: 'M30',
    yahooInterval: '30m',
    yahooRange: '60d',
    twelveDataInterval: '30min',
  },
  '1h': {
    stepSec: 3600,
    oandaGranularity: 'H1',
    yahooInterval: '1h',
    yahooRange: '730d',
    twelveDataInterval: '1h',
  },
  '4h': {
    stepSec: 14400,
    oandaGranularity: 'H4',
    yahooInterval: '1h',
    yahooRange: '730d',
    resampleSec: 14400,
    twelveDataInterval: '4h',
  },
  '1d': {
    stepSec: 86400,
    oandaGranularity: 'D',
    yahooInterval: '1d',
    yahooRange: 'max',
    twelveDataInterval: '1day',
  },
  '1w': {
    stepSec: 604800,
    oandaGranularity: 'W',
    yahooInterval: '1wk',
    yahooRange: 'max',
    twelveDataInterval: '1week',
  },
};

// ---------------- OANDA v20 Configuration & Shared Stream ----------------

function getOandaConfig(): {
  enabled: boolean;
  token: string;
  accountId: string;
  env: 'practice' | 'live';
  restBase: string;
  streamBase: string;
  label: string;
} {
  const token = getApiSecret('oanda');
  const extra = getApiExtraConfig('oanda');
  const accountId = extra.accountId;
  const env: 'practice' | 'live' = extra.envMode === 'live' ? 'live' : 'practice';
  const restBase = getApiBaseUrl('oanda');
  const streamBase =
    env === 'live' ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com';
  return {
    enabled: token.length >= 16 && isApiEnabled('oanda'),
    token,
    accountId,
    env,
    restBase,
    streamBase,
    label: env === 'live' ? 'OANDA Live' : 'OANDA Forex',
  };
}

function getTwelveDataKey(): string {
  if (!isApiEnabled('twelvedata')) return '';
  return getApiSecret('twelvedata');
}

export function resolveForexSpec(rawSymbol: string): ForexInstrumentSpec | null {
  const clean = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return null;
  if (clean === 'GOLD') return FOREX_BY_SYMBOL.get('XAUUSD') ?? null;
  if (clean === 'SILVER') return FOREX_BY_SYMBOL.get('XAGUSD') ?? null;
  if (clean === 'USOIL' || clean === 'OIL' || clean === 'WTICOUSD') return FOREX_BY_SYMBOL.get('WTIUSD') ?? null;
  return FOREX_BY_SYMBOL.get(clean) ?? null;
}

export function isForexSymbol(rawSymbol: string): boolean {
  return resolveForexSpec(rawSymbol) !== null;
}

// ---------------- Shared Live Quote & Stream Fan-Out Cache ----------------

interface CachedForexQuote {
  symbol: string;
  lastPrice: number;
  bidPrice?: number;
  askPrice?: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  priceChange: number;
  priceChangePercent: number;
  volume: number;
  source: string;
  updatedAt: number;
}

const liveQuoteCache = new Map<string, CachedForexQuote>();
const inFlightTickerFetches = new Map<string, Promise<Ticker24h>>();
const liveBarCache = new Map<string, { updatedAt: number; source: string; candles: Candle[] }>();
const inFlightLiveBarFetches = new Map<string, Promise<{ source: string; candles: Candle[] }>>();
const swissquoteBboCache = new Map<string, { updatedAt: number; bid: number; ask: number }>();

async function fetchSwissquoteBbo(
  spec: ForexInstrumentSpec,
  anchorPrice?: number
): Promise<{ bidPrice: number; askPrice: number } | null> {
  const cached = swissquoteBboCache.get(spec.symbol);
  let bid = 0;
  let ask = 0;
  if (cached && Date.now() - cached.updatedAt < 3_000) {
    bid = cached.bid;
    ask = cached.ask;
  } else {
    try {
      const url = `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${encodeURIComponent(spec.baseSymbol)}/${encodeURIComponent(spec.quoteSymbol)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2_500);
      try {
        const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) return null;
        const rows = (await res.json()) as Array<{
          spreadProfilePrices?: Array<{ spreadProfile?: string; bid?: number; ask?: number }>;
        }>;
        if (!Array.isArray(rows) || rows.length === 0) return null;
        for (const r of rows) {
          const profiles = r?.spreadProfilePrices;
          if (!Array.isArray(profiles) || profiles.length === 0) continue;
          const pick =
            profiles.find((p) => p.spreadProfile === 'prime') ??
            profiles.find((p) => p.spreadProfile === 'premium') ??
            profiles[0];
          const b = Number(pick?.bid);
          const a = Number(pick?.ask);
          if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a >= b) {
            bid = b;
            ask = a;
            break;
          }
        }
      } finally {
        clearTimeout(timer);
      }
      if (bid > 0 && ask >= bid) {
        swissquoteBboCache.set(spec.symbol, { updatedAt: Date.now(), bid, ask });
      }
    } catch {
      return null;
    }
  }

  if (!(bid > 0 && ask >= bid)) return null;
  // If chart candles use futures basis (e.g. Gold GC=F vs Spot XAU/USD), preserve exact live spread centered on anchorPrice
  if (anchorPrice && Number.isFinite(anchorPrice) && anchorPrice > 0) {
    const mid = (bid + ask) / 2;
    if (Math.abs(mid - anchorPrice) / anchorPrice > 0.0015) {
      const halfSpread = (ask - bid) / 2;
      return { bidPrice: anchorPrice - halfSpread, askPrice: anchorPrice + halfSpread };
    }
  }
  return { bidPrice: bid, askPrice: ask };
}

// Shared OANDA Pricing Stream state (1 upstream connection for unlimited connected users)
let oandaStreamStarted = false;
let oandaStreamActive = false;
let oandaStreamReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let oandaStreamBackoffMs = 3_000;

function ensureOandaPricingStream(): void {
  const cfg = getOandaConfig();
  if (!cfg.enabled || !cfg.accountId) return;
  if (oandaStreamStarted) return;
  oandaStreamStarted = true;

  const connect = async () => {
    const curCfg = getOandaConfig();
    if (!curCfg.enabled || !curCfg.accountId) {
      oandaStreamStarted = false;
      oandaStreamActive = false;
      return;
    }

    const instruments = FOREX_CATALOG.map((s) => s.oandaInstrument).join(',');
    const url = `${curCfg.streamBase}/v3/accounts/${encodeURIComponent(curCfg.accountId)}/pricing/stream?instruments=${encodeURIComponent(instruments)}`;
    const controller = new AbortController();

    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${curCfg.token}`,
          Accept: 'application/octet-stream',
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`OANDA stream HTTP ${res.status}`);
      }

      oandaStreamActive = true;
      oandaStreamBackoffMs = 3_000;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nlIdx = buf.indexOf('\n');
        while (nlIdx >= 0) {
          const line = buf.slice(0, nlIdx).trim();
          buf = buf.slice(nlIdx + 1);
          nlIdx = buf.indexOf('\n');
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as {
              type?: string;
              instrument?: string;
              closeoutBid?: string;
              closeoutAsk?: string;
              bids?: Array<{ price: string }>;
              asks?: Array<{ price: string }>;
            };
            if (msg.type === 'PRICE' && msg.instrument) {
              const spec = FOREX_BY_OANDA.get(msg.instrument);
              if (!spec) continue;
              const bid = Number(msg.bids?.[0]?.price ?? msg.closeoutBid ?? 0);
              const ask = Number(msg.asks?.[0]?.price ?? msg.closeoutAsk ?? 0);
              const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid || ask;
              if (Number.isFinite(mid) && mid > 0) {
                const prev = liveQuoteCache.get(spec.symbol);
                const openPrice = prev && prev.openPrice > 0 ? prev.openPrice : mid;
                const highPrice = prev && prev.highPrice > 0 ? Math.max(prev.highPrice, mid) : mid;
                const lowPrice = prev && prev.lowPrice > 0 ? Math.min(prev.lowPrice, mid) : mid;
                const change = mid - openPrice;
                const pct = openPrice > 0 ? (change / openPrice) * 100 : 0;
                liveQuoteCache.set(spec.symbol, {
                  symbol: spec.symbol,
                  lastPrice: mid,
                  bidPrice: Number.isFinite(bid) && bid > 0 ? bid : undefined,
                  askPrice: Number.isFinite(ask) && ask > 0 ? ask : undefined,
                  openPrice,
                  highPrice,
                  lowPrice,
                  priceChange: change,
                  priceChangePercent: pct,
                  volume: (prev?.volume ?? 0) + 1,
                  source: curCfg.label,
                  updatedAt: Date.now(),
                });
              }
            }
          } catch {
            // ignore malformed heartbeat / partial line
          }
        }
      }
    } catch {
      // fall through to reconnect
    } finally {
      oandaStreamActive = false;
      controller.abort();
      if (oandaStreamReconnectTimer) clearTimeout(oandaStreamReconnectTimer);
      const wait = oandaStreamBackoffMs;
      oandaStreamBackoffMs = Math.min(60_000, Math.round(oandaStreamBackoffMs * 1.7));
      oandaStreamReconnectTimer = setTimeout(() => {
        void connect();
      }, wait);
    }
  };

  void connect();
}

// ---------------- Low-Level Fetch & Resample Helpers ----------------

async function fetchJsonTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10_000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function resampleForexCandles(candles: Candle[], targetSec: number): Candle[] {
  if (candles.length === 0 || targetSec <= 0) return candles;
  const buckets = new Map<number, Candle>();
  for (const c of candles) {
    const b = Math.floor(c.time / targetSec) * targetSec;
    const prev = buckets.get(b);
    if (!prev) {
      buckets.set(b, {
        time: b,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

// ---------------- Provider 1: OANDA v20 REST Candles ----------------

interface OandaCandlesResponse {
  candles?: Array<{
    complete?: boolean;
    volume?: number;
    time?: string;
    mid?: { o: string; h: string; l: string; c: string };
  }>;
}

function parseOandaCandleRow(row: NonNullable<OandaCandlesResponse['candles']>[number]): Candle | null {
  if (!row.time || !row.mid) return null;
  const timeSec = Math.floor(Number(row.time) || Date.parse(row.time) / 1000);
  const o = Number(row.mid.o);
  const h = Number(row.mid.h);
  const l = Number(row.mid.l);
  const c = Number(row.mid.c);
  const v = Number(row.volume ?? 0);
  if (!Number.isFinite(timeSec) || !Number.isFinite(o) || !Number.isFinite(c) || c <= 0) return null;
  return {
    time: timeSec,
    open: o,
    high: Number.isFinite(h) ? h : Math.max(o, c),
    low: Number.isFinite(l) ? l : Math.min(o, c),
    close: c,
    volume: Number.isFinite(v) && v >= 0 ? v : 0,
  };
}

async function fetchOandaCandles(
  spec: ForexInstrumentSpec,
  intervalKey: string,
  targetLimit: number,
  options?: {
    startMs?: number;
    endMs?: number;
    onProgress?: (loaded: number, target: number) => void;
    isAborted?: () => boolean;
  }
): Promise<{ candles: Candle[]; source: string } | null> {
  const cfg = getOandaConfig();
  if (!cfg.enabled) return null;

  const iv = FOREX_INTERVAL_MAP[intervalKey] ?? FOREX_INTERVAL_MAP['15m'];
  const headers = {
    Authorization: `Bearer ${cfg.token}`,
    'Accept-Datetime-Format': 'UNIX',
  };

  const byTime = new Map<number, Candle>();
  let cursorToSec = options?.endMs ? Math.floor(options.endMs / 1000) : Math.floor(Date.now() / 1000);
  const minFromSec = options?.startMs ? Math.floor(options.startMs / 1000) : 0;
  const maxRequests = options?.startMs ? 60 : Math.min(40, Math.ceil(targetLimit / 4500) + 1);

  for (let page = 0; page < maxRequests; page++) {
    if (options?.isAborted?.()) break;
    const batchCount = options?.startMs
      ? 5000
      : Math.min(5000, Math.max(100, targetLimit - byTime.size + 10));

    const params = new URLSearchParams({
      granularity: iv.oandaGranularity,
      price: 'M',
      count: String(batchCount),
      to: String(cursorToSec),
    });
    const url = `${cfg.restBase}/v3/instruments/${encodeURIComponent(spec.oandaInstrument)}/candles?${params.toString()}`;

    try {
      const data = await fetchJsonTimeout<OandaCandlesResponse>(url, headers, 12_000);
      const rows = Array.isArray(data.candles) ? data.candles : [];
      if (rows.length === 0) break;

      let oldestSec = Infinity;
      let added = 0;
      for (const r of rows) {
        const parsed = parseOandaCandleRow(r);
        if (!parsed) continue;
        if (minFromSec > 0 && parsed.time < minFromSec) continue;
        if (!byTime.has(parsed.time)) {
          byTime.set(parsed.time, parsed);
          added++;
        }
        if (parsed.time < oldestSec) oldestSec = parsed.time;
      }

      options?.onProgress?.(byTime.size, targetLimit);

      if (!Number.isFinite(oldestSec) || added === 0) break;
      if (minFromSec > 0 && oldestSec <= minFromSec) break;
      if (!options?.startMs && byTime.size >= targetLimit) break;
      if (rows.length < Math.min(batchCount, 200)) break;

      cursorToSec = oldestSec - 1;
    } catch {
      if (byTime.size > 0) break;
      return null;
    }
  }

  if (byTime.size === 0) return null;
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return { candles: sorted, source: cfg.label };
}

// ---------------- Provider 2: Twelve Data REST (Optional Key) ----------------

interface TwelveDataResponse {
  status?: string;
  values?: Array<{
    datetime: string;
    open: string;
    high: string;
    low: string;
    close: string;
    volume?: string;
  }>;
}

async function fetchTwelveDataCandles(
  spec: ForexInstrumentSpec,
  intervalKey: string,
  targetLimit: number,
  options?: { startMs?: number; endMs?: number }
): Promise<{ candles: Candle[]; source: string } | null> {
  const apiKey = getTwelveDataKey();
  if (!apiKey) return null;

  const iv = FOREX_INTERVAL_MAP[intervalKey] ?? FOREX_INTERVAL_MAP['15m'];
  const params = new URLSearchParams({
    symbol: spec.twelveDataSymbol,
    interval: iv.twelveDataInterval,
    outputsize: String(Math.min(5000, Math.max(100, targetLimit))),
    timezone: 'UTC',
    apikey: apiKey,
  });
  if (options?.startMs) {
    params.set('start_date', new Date(options.startMs).toISOString().slice(0, 19).replace('T', ' '));
  }
  if (options?.endMs) {
    params.set('end_date', new Date(options.endMs).toISOString().slice(0, 19).replace('T', ' '));
  }

  try {
    const url = `${getApiBaseUrl('twelvedata')}/time_series?${params.toString()}`;
    const data = await fetchJsonTimeout<TwelveDataResponse>(url, { Accept: 'application/json' }, 12_000);
    if (!Array.isArray(data.values) || data.values.length === 0) return null;
    const out: Candle[] = [];
    for (const v of data.values) {
      const iso = v.datetime.includes(' ') ? v.datetime.replace(' ', 'T') + 'Z' : `${v.datetime}T00:00:00Z`;
      const timeSec = Math.floor(Date.parse(iso) / 1000);
      const o = Number(v.open);
      const h = Number(v.high);
      const l = Number(v.low);
      const c = Number(v.close);
      const vol = Number(v.volume ?? 0);
      if (!Number.isFinite(timeSec) || !Number.isFinite(o) || !Number.isFinite(c) || c <= 0) continue;
      out.push({
        time: timeSec,
        open: o,
        high: Number.isFinite(h) ? h : Math.max(o, c),
        low: Number.isFinite(l) ? l : Math.min(o, c),
        close: c,
        volume: Number.isFinite(vol) && vol >= 0 ? vol : 0,
      });
    }
    if (out.length === 0) return null;
    out.sort((a, b) => a.time - b.time);
    return { candles: out, source: 'Twelve Data' };
  } catch {
    return null;
  }
}

// ---------------- Provider 3: Free Zero-Key Yahoo Finance v8 JSON ----------------

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function parseYahooResult(data: YahooChartResponse, spec: ForexInstrumentSpec): {
  candles: Candle[];
  quote: CachedForexQuote | null;
} {
  const result = data.chart?.result?.[0];
  if (!result) return { candles: [], quote: null };

  const timestamps = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0];
  const opens = q?.open ?? [];
  const highs = q?.high ?? [];
  const lows = q?.low ?? [];
  const closes = q?.close ?? [];
  const volumes = q?.volume ?? [];

  const candles: Candle[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const v = volumes[i];
    if (
      typeof t !== 'number' ||
      typeof o !== 'number' ||
      typeof c !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(c) ||
      o <= 0 ||
      c <= 0
    ) {
      continue;
    }
    const safeH = typeof h === 'number' && Number.isFinite(h) && h > 0 ? Math.max(h, o, c) : Math.max(o, c);
    const safeL = typeof l === 'number' && Number.isFinite(l) && l > 0 ? Math.min(l, o, c) : Math.min(o, c);
    const safeV = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
    candles.push({
      time: t,
      open: o,
      high: safeH,
      low: safeL,
      close: c,
      volume: safeV,
    });
  }

  candles.sort((a, b) => a.time - b.time);

  const meta = result.meta;
  const lastCandle = candles[candles.length - 1];
  const lastPrice = Number(meta?.regularMarketPrice ?? lastCandle?.close ?? 0);
  const prevClose = Number(meta?.previousClose ?? meta?.chartPreviousClose ?? candles[0]?.open ?? lastPrice);
  const highPrice = Number(meta?.regularMarketDayHigh ?? lastCandle?.high ?? lastPrice);
  const lowPrice = Number(meta?.regularMarketDayLow ?? lastCandle?.low ?? lastPrice);
  const volume = Number(meta?.regularMarketVolume ?? lastCandle?.volume ?? 0);

  let quote: CachedForexQuote | null = null;
  if (Number.isFinite(lastPrice) && lastPrice > 0) {
    const change = lastPrice - (prevClose > 0 ? prevClose : lastPrice);
    const pct = prevClose > 0 ? (change / prevClose) * 100 : 0;
    quote = {
      symbol: spec.symbol,
      lastPrice,
      openPrice: prevClose > 0 ? prevClose : lastPrice,
      highPrice: Number.isFinite(highPrice) && highPrice > 0 ? highPrice : lastPrice,
      lowPrice: Number.isFinite(lowPrice) && lowPrice > 0 ? lowPrice : lastPrice,
      priceChange: change,
      priceChangePercent: pct,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      source: 'Forex · Yahoo',
      updatedAt: Date.now(),
    };
  }

  return { candles, quote };
}

async function fetchYahooCandles(
  spec: ForexInstrumentSpec,
  intervalKey: string,
  options?: { rangeOverride?: string; startMs?: number; endMs?: number }
): Promise<{ candles: Candle[]; quote: CachedForexQuote | null; source: string }> {
  if (!isApiEnabled('yahoo_forex')) {
    throw new Error('فید Yahoo Finance توسط مدیر سایت غیرفعال شده است.');
  }
  const iv = FOREX_INTERVAL_MAP[intervalKey] ?? FOREX_INTERVAL_MAP['15m'];
  const params = new URLSearchParams({
    interval: iv.yahooInterval,
    includePrePost: 'false',
  });

  if (options?.startMs && options?.endMs) {
    const nowSec = Math.floor(Date.now() / 1000);
    // Respect Yahoo intraday lookback windows so Yahoo returns data instead of 400
    let maxLookbackSec = 86400 * 365 * 25;
    if (iv.yahooInterval === '1m') maxLookbackSec = 86400 * 7;
    else if (iv.yahooInterval === '5m' || iv.yahooInterval === '15m' || iv.yahooInterval === '30m') {
      maxLookbackSec = 86400 * 59;
    } else if (iv.yahooInterval === '1h') {
      maxLookbackSec = 86400 * 725;
    }
    const p1 = Math.max(nowSec - maxLookbackSec, Math.floor(options.startMs / 1000));
    const p2 = Math.min(nowSec, Math.floor(options.endMs / 1000));
    if (p1 < p2) {
      params.set('period1', String(p1));
      params.set('period2', String(p2));
    } else {
      params.set('range', iv.yahooRange);
    }
  } else {
    params.set('range', options?.rangeOverride ?? iv.yahooRange);
  }

  const customYahooBase = getApiBaseUrl('yahoo_forex');
  const hosts = Array.from(
    new Set([customYahooBase, 'https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'])
  );
  const yahooExtraHeaders = getApiAuthHeaders('yahoo_forex');
  let lastErr: Error | null = null;

  for (const host of hosts) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(spec.yahooTicker)}?${params.toString()}`;
      const data = await fetchJsonTimeout<YahooChartResponse>(
        url,
        {
          'User-Agent': YAHOO_UA,
          Accept: 'application/json',
          ...yahooExtraHeaders,
        },
        10_000
      );
      const parsed = parseYahooResult(data, spec);
      const finalCandles = iv.resampleSec
        ? resampleForexCandles(parsed.candles, iv.resampleSec)
        : parsed.candles;
      if (parsed.quote && !oandaStreamActive) {
        liveQuoteCache.set(spec.symbol, parsed.quote);
      }
      return {
        candles: finalCandles,
        quote: parsed.quote,
        source: spec.category === 'metal' ? 'COMEX · Yahoo' : 'Forex · Yahoo',
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr ?? new Error(`دریافت کندل‌های فارکس برای ${spec.displayPair} ناموفق بود.`);
}

// ---------------- Public Shared Forex APIs ----------------

export async function fetchForexHistoricalCandles(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  options?: {
    startMs?: number;
    endMs?: number;
    onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void;
    isAborted?: () => boolean;
  }
): Promise<{ candles: Candle[]; source: string }> {
  const spec = resolveForexSpec(symbol);
  if (!spec) {
    throw new Error(`نماد فارکس ${symbol} پشتیبانی نمی‌شود.`);
  }

  ensureOandaPricingStream();

  // 1. Prefer OANDA v20 when OANDA_API_TOKEN is configured (deep paginated history + tick volume)
  const oandaRes = await fetchOandaCandles(spec, intervalKey, requestedLimit, {
    startMs: options?.startMs,
    endMs: options?.endMs,
    isAborted: options?.isAborted,
    onProgress: (loaded, target) => {
      options?.onProgress?.({
        loaded,
        target,
        pct: Math.min(95, Math.round((loaded / Math.max(1, target)) * 100)),
        source: getOandaConfig().label,
        fromCache: false,
      });
    },
  });
  if (oandaRes && oandaRes.candles.length >= 10) {
    return oandaRes;
  }

  // 2. Optional Twelve Data if API key is configured
  const tdRes = await fetchTwelveDataCandles(spec, intervalKey, requestedLimit, {
    startMs: options?.startMs,
    endMs: options?.endMs,
  });
  if (tdRes && tdRes.candles.length >= 10) {
    options?.onProgress?.({
      loaded: tdRes.candles.length,
      target: Math.min(requestedLimit, tdRes.candles.length),
      pct: 100,
      source: tdRes.source,
      fromCache: false,
    });
    return tdRes;
  }

  // 3. Free zero-key Yahoo Finance v8 JSON (always works out-of-the-box!)
  options?.onProgress?.({
    loaded: 0,
    target: requestedLimit,
    pct: 35,
    source: spec.category === 'metal' ? 'COMEX · Yahoo' : 'Forex · Yahoo',
    fromCache: false,
  });

  const yahooRes = await fetchYahooCandles(spec, intervalKey, {
    startMs: options?.startMs,
    endMs: options?.endMs,
  });

  if (yahooRes.candles.length === 0) {
    throw new Error(`کندلی برای ${spec.displayPair} دریافت نشد.`);
  }

  options?.onProgress?.({
    loaded: yahooRes.candles.length,
    target: yahooRes.candles.length,
    pct: 100,
    source: yahooRes.source,
    fromCache: false,
  });

  return { candles: yahooRes.candles, source: yahooRes.source };
}

export async function fetchForexTicker(symbol: string): Promise<Ticker24h> {
  const spec = resolveForexSpec(symbol);
  if (!spec) {
    throw new Error(`نماد فارکس ${symbol} یافت نشد.`);
  }

  ensureOandaPricingStream();

  const cached = liveQuoteCache.get(spec.symbol);
  const ttlMs = oandaStreamActive ? 60_000 : 4_000;
  if (cached && Date.now() - cached.updatedAt < ttlMs && cached.lastPrice > 0) {
    let bidPrice = cached.bidPrice;
    let askPrice = cached.askPrice;
    if (!(bidPrice && askPrice)) {
      const bbo = await fetchSwissquoteBbo(spec, cached.lastPrice).catch(() => null);
      if (bbo) {
        bidPrice = bbo.bidPrice;
        askPrice = bbo.askPrice;
        cached.bidPrice = bidPrice;
        cached.askPrice = askPrice;
      }
    }
    return {
      symbol: spec.displayPair,
      exchange: cached.source,
      lastPrice: cached.lastPrice,
      bidPrice,
      askPrice,
      priceChange: cached.priceChange,
      priceChangePercent: cached.priceChangePercent,
      highPrice: cached.highPrice,
      lowPrice: cached.lowPrice,
      volume: cached.volume,
      quoteVolume: 0,
      openPrice: cached.openPrice,
      updatedAt: cached.updatedAt,
    };
  }

  const existingPromise = inFlightTickerFetches.get(spec.symbol);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<Ticker24h> => {
    // Try OANDA REST daily candle + latest M1 price if OANDA token is configured
    const oandaCfg = getOandaConfig();
    if (oandaCfg.enabled) {
      try {
        const headers = {
          Authorization: `Bearer ${oandaCfg.token}`,
          'Accept-Datetime-Format': 'UNIX',
        };
        const url = `${oandaCfg.restBase}/v3/instruments/${encodeURIComponent(spec.oandaInstrument)}/candles?granularity=D&count=2&price=M`;
        const data = await fetchJsonTimeout<OandaCandlesResponse>(url, headers, 6_000);
        const rows = (data.candles ?? []).map(parseOandaCandleRow).filter((c): c is Candle => c !== null);
        const latest = rows[rows.length - 1];
        const prev = rows.length >= 2 ? rows[rows.length - 2] : latest;
        if (latest && latest.close > 0) {
          const openPrice = prev?.close || latest.open;
          const change = latest.close - openPrice;
          const pct = openPrice > 0 ? (change / openPrice) * 100 : 0;
          const bbo = await fetchSwissquoteBbo(spec, latest.close).catch(() => null);
          const quote: CachedForexQuote = {
            symbol: spec.symbol,
            lastPrice: latest.close,
            bidPrice: bbo?.bidPrice,
            askPrice: bbo?.askPrice,
            openPrice,
            highPrice: latest.high,
            lowPrice: latest.low,
            priceChange: change,
            priceChangePercent: pct,
            volume: latest.volume,
            source: oandaCfg.label,
            updatedAt: Date.now(),
          };
          liveQuoteCache.set(spec.symbol, quote);
          return {
            symbol: spec.displayPair,
            exchange: quote.source,
            lastPrice: quote.lastPrice,
            bidPrice: quote.bidPrice,
            askPrice: quote.askPrice,
            priceChange: quote.priceChange,
            priceChangePercent: quote.priceChangePercent,
            highPrice: quote.highPrice,
            lowPrice: quote.lowPrice,
            volume: quote.volume,
            quoteVolume: 0,
            openPrice: quote.openPrice,
            updatedAt: quote.updatedAt,
          };
        }
      } catch {
        // fallback to Yahoo Finance
      }
    }

    const yahoo = await fetchYahooCandles(spec, '1m', { rangeOverride: '1d' });
    const q = yahoo.quote;
    if (!q) {
      throw new Error(`قیمت زنده ${spec.displayPair} در دسترس نیست.`);
    }
    const bbo = await fetchSwissquoteBbo(spec, q.lastPrice).catch(() => null);
    if (bbo) {
      q.bidPrice = bbo.bidPrice;
      q.askPrice = bbo.askPrice;
    }
    return {
      symbol: spec.displayPair,
      exchange: q.source,
      lastPrice: q.lastPrice,
      bidPrice: bbo?.bidPrice,
      askPrice: bbo?.askPrice,
      priceChange: q.priceChange,
      priceChangePercent: q.priceChangePercent,
      highPrice: q.highPrice,
      lowPrice: q.lowPrice,
      volume: q.volume,
      quoteVolume: 0,
      openPrice: q.openPrice,
      updatedAt: q.updatedAt,
    };
  })().finally(() => {
    inFlightTickerFetches.delete(spec.symbol);
  });

  inFlightTickerFetches.set(spec.symbol, task);
  return task;
}

/**
 * Shared live candle + ticker snapshot for SSE /api/stream fan-out.
 * Deduplicates upstream calls across all concurrent viewers watching the same pair/timeframe.
 */
export async function fetchForexLiveUpdate(
  symbol: string,
  intervalKey: string
): Promise<{ ticker: Ticker24h; candles: Candle[] }> {
  const spec = resolveForexSpec(symbol);
  if (!spec) {
    throw new Error(`نماد فارکس ${symbol} یافت نشد.`);
  }

  ensureOandaPricingStream();

  const iv = FOREX_INTERVAL_MAP[intervalKey] ?? FOREX_INTERVAL_MAP['15m'];
  const barKey = `${spec.symbol}:${intervalKey}`;
  const now = Date.now();
  const cachedBars = liveBarCache.get(barKey);
  const barTtlMs = intervalKey === '1m' ? 4_000 : 8_000;

  let recentCandles: Candle[] = cachedBars?.candles ?? [];

  if (!cachedBars || now - cachedBars.updatedAt >= barTtlMs) {
    let fetchPromise = inFlightLiveBarFetches.get(barKey);
    if (!fetchPromise) {
      fetchPromise = (async () => {
        // Prefer OANDA when configured
        const oandaRes = await fetchOandaCandles(spec, intervalKey, 4);
        if (oandaRes && oandaRes.candles.length > 0) {
          const tail = oandaRes.candles.slice(-3);
          liveBarCache.set(barKey, { updatedAt: Date.now(), source: oandaRes.source, candles: tail });
          return { source: oandaRes.source, candles: tail };
        }

        const quickRange =
          iv.yahooInterval === '1m'
            ? '1d'
            : iv.yahooInterval === '5m' || iv.yahooInterval === '15m' || iv.yahooInterval === '30m'
              ? '5d'
              : iv.yahooInterval === '1h'
                ? '5d'
                : '1mo';
        const yRes = await fetchYahooCandles(spec, intervalKey, { rangeOverride: quickRange });
        const tail = yRes.candles.slice(-3);
        liveBarCache.set(barKey, { updatedAt: Date.now(), source: yRes.source, candles: tail });
        return { source: yRes.source, candles: tail };
      })().finally(() => {
        inFlightLiveBarFetches.delete(barKey);
      });
      inFlightLiveBarFetches.set(barKey, fetchPromise);
    }

    try {
      const fresh = await fetchPromise;
      recentCandles = fresh.candles;
    } catch {
      // keep stale bar if available
    }
  }

  const ticker = await fetchForexTicker(spec.symbol);

  // Merge latest live stream price into the current timeframe bucket for instant tick movement
  const outCandles = recentCandles.map((c) => ({ ...c }));
  if (ticker.lastPrice > 0) {
    const bucketSec = Math.floor(Date.now() / 1000 / iv.stepSec) * iv.stepSec;
    const last = outCandles[outCandles.length - 1];
    if (last && last.time === bucketSec) {
      last.high = Math.max(last.high, ticker.lastPrice);
      last.low = Math.min(last.low, ticker.lastPrice);
      last.close = ticker.lastPrice;
    } else if (!last || bucketSec > last.time) {
      // Only create a synthetic current candle during active forex sessions (avoid weekend flat bars)
      const dayUtc = new Date().getUTCDay();
      const hourUtc = new Date().getUTCHours();
      const isWeekendClosed =
        dayUtc === 6 || (dayUtc === 5 && hourUtc >= 22) || (dayUtc === 0 && hourUtc < 21);
      if (!isWeekendClosed) {
        const openPx = last ? last.close : ticker.lastPrice;
        outCandles.push({
          time: bucketSec,
          open: openPx,
          high: Math.max(openPx, ticker.lastPrice),
          low: Math.min(openPx, ticker.lastPrice),
          close: ticker.lastPrice,
          volume: 0,
        });
      }
    }
  }

  return { ticker, candles: outCandles.slice(-2) };
}

// ---------------- Forex Search & Screener Snapshot (Shared Cache) ----------------

let screenerRefreshedAt = 0;
let screenerInFlight: Promise<void> | null = null;

async function refreshForexScreenerQuotes(forceFresh = false): Promise<void> {
  const now = Date.now();
  if (!forceFresh && now - screenerRefreshedAt < 45_000) return;
  if (oandaStreamActive && liveQuoteCache.size >= 10) {
    screenerRefreshedAt = now;
    return;
  }
  if (screenerInFlight) return screenerInFlight;

  screenerInFlight = (async () => {
    const oandaCfg = getOandaConfig();
    if (oandaCfg.enabled && oandaCfg.accountId) {
      try {
        const instruments = FOREX_CATALOG.map((s) => s.oandaInstrument).join(',');
        const url = `${oandaCfg.restBase}/v3/accounts/${encodeURIComponent(oandaCfg.accountId)}/pricing?instruments=${encodeURIComponent(instruments)}`;
        const payload = await fetchJsonTimeout<{
          prices?: Array<{
            instrument?: string;
            closeoutBid?: string;
            closeoutAsk?: string;
            bids?: Array<{ price: string }>;
            asks?: Array<{ price: string }>;
          }>;
        }>(url, { Authorization: `Bearer ${oandaCfg.token}` }, 7_000);
        for (const p of payload.prices ?? []) {
          if (!p.instrument) continue;
          const spec = FOREX_BY_OANDA.get(p.instrument);
          if (!spec) continue;
          const bid = Number(p.bids?.[0]?.price ?? p.closeoutBid ?? 0);
          const ask = Number(p.asks?.[0]?.price ?? p.closeoutAsk ?? 0);
          const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid || ask;
          if (mid > 0) {
            const prev = liveQuoteCache.get(spec.symbol);
            const openPrice = prev?.openPrice || mid;
            const change = mid - openPrice;
            const pct = openPrice > 0 ? (change / openPrice) * 100 : 0;
            liveQuoteCache.set(spec.symbol, {
              symbol: spec.symbol,
              lastPrice: mid,
              bidPrice: Number.isFinite(bid) && bid > 0 ? bid : undefined,
              askPrice: Number.isFinite(ask) && ask > 0 ? ask : undefined,
              openPrice,
              highPrice: Math.max(prev?.highPrice || mid, mid),
              lowPrice: Math.min(prev?.lowPrice || mid, mid),
              priceChange: change,
              priceChangePercent: pct,
              volume: prev?.volume ?? 0,
              source: oandaCfg.label,
              updatedAt: Date.now(),
            });
          }
        }
        screenerRefreshedAt = Date.now();
        return;
      } catch {
        // fall back to Yahoo Finance batch refresh
      }
    }

    // Batch-fetch top quotes concurrently in small groups from Yahoo Finance (cached 45s for all users)
    const batchSize = 6;
    for (let i = 0; i < FOREX_CATALOG.length; i += batchSize) {
      const slice = FOREX_CATALOG.slice(i, i + batchSize);
      await Promise.all(
        slice.map((spec) =>
          fetchYahooCandles(spec, '1d', { rangeOverride: '5d' }).catch(() => null)
        )
      );
    }
    screenerRefreshedAt = Date.now();
  })().finally(() => {
    screenerInFlight = null;
  });

  return screenerInFlight;
}

export function forexSpecToMarketPair(spec: ForexInstrumentSpec): MarketPair {
  const q = liveQuoteCache.get(spec.symbol);
  const oandaEnabled = getOandaConfig().enabled;
  const sourceLabel = q?.source ?? (oandaEnabled ? getOandaConfig().label : spec.category === 'metal' ? 'COMEX · Forex' : 'Forex · Spot');
  return {
    id: `forex:${spec.symbol}`,
    marketType: 'forex',
    symbol: spec.symbol,
    displayPair: spec.displayPair,
    baseSymbol: spec.baseSymbol,
    quoteSymbol: spec.quoteSymbol,
    baseName: spec.baseName,
    forexCategory: spec.category,
    forexSource: sourceLabel,
    priceDecimals: spec.decimals,
    priceUsd: q?.lastPrice,
    priceChange24h: q?.priceChangePercent,
    volume24hUsd: q?.volume,
  };
}

export async function searchForexPairs(query: string, forceFresh = false): Promise<MarketPair[]> {
  ensureOandaPricingStream();

  // Warm quotes without blocking overly long (max 2.5s wait on very first cold search)
  if (screenerRefreshedAt === 0 || forceFresh) {
    await Promise.race([
      refreshForexScreenerQuotes(forceFresh),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  } else {
    void refreshForexScreenerQuotes(false);
  }

  const trimmed = query.trim();
  if (!trimmed) {
    return FOREX_CATALOG.map(forexSpecToMarketPair);
  }

  const lower = trimmed.toLowerCase();
  const compact = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');

  const scored: { spec: ForexInstrumentSpec; score: number }[] = [];
  for (const spec of FOREX_CATALOG) {
    let score = 0;
    if (compact && spec.symbol === compact) score = 1000;
    else if (compact && (spec.baseSymbol === compact || spec.quoteSymbol === compact)) score = 900;
    else if (spec.aliases.some((a) => a === lower)) score = 920;
    else if (compact && spec.symbol.startsWith(compact)) score = 820;
    else if (spec.baseName.toLowerCase().includes(lower)) score = 760;
    else if (spec.aliases.some((a) => a.includes(lower) || lower.includes(a))) score = 720;
    else if (compact.length >= 2 && spec.symbol.includes(compact)) score = 650;

    if (score > 0) {
      const catBoost = spec.category === 'metal' ? 25 : spec.category === 'major' ? 20 : 0;
      scored.push({ spec, score: score + catBoost });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => forexSpecToMarketPair(s.spec));
}
