import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import {
  runPineBacktestFromBuffer,
  runPineBacktestFromColumns,
  type SeriesColumns,
} from './src/lib/pineEngine.ts';
import { registerAccountRoutes } from './src/server/accountStore.ts';
import { registerNftRoutes } from './src/server/nftStore.ts';
import { registerAccessControlRoutes } from './src/server/accessControl.ts';
import { registerChatSystem } from './src/server/chatStore.ts';
import { registerSshTerminalWs } from './src/server/sshTerminal.ts';
import { createDebugHttpMiddleware, registerDebugConsole } from './src/server/debugLogStore.ts';
import { registerPineCatalogRoutes } from './src/server/pineCatalogStore.ts';
import { registerStrategyOptimizerRoutes } from './src/server/strategyOptimizer.ts';
import {
  getApiAuthHeaders,
  getApiBaseUrl,
  getApiSecret,
  getApiTimeoutMs,
  isApiEnabled,
  rewriteManagedApiUrl,
} from './src/server/apiRegistry.ts';
import { registerAlertRoutes } from './src/server/alertDispatch.ts';
import { registerAlertEngine } from './src/server/alertEngine.ts';
import { registerLBankRoutes } from './src/server/lbankApi.ts';
import { registerMexcRoutes } from './src/server/mexcApi.ts';
import { registerTabdealRoutes } from './src/server/tabdealApi.ts';
import { registerBingxRoutes } from './src/server/bingxApi.ts';
import { registerHyperliquidRoutes } from './src/server/hyperliquidApi.ts';
import { registerExchangeProfileRoutes } from './src/server/exchangeProfilesStore.ts';
import { registerIptvProxyRoutes } from './src/server/iptvProxy.ts';
import { registerIptvRecorderRoutes } from './src/server/iptvRecorder.ts';
import { registerMasterBackupRoutes } from './src/server/masterBackupStore.ts';
import {
  buildRobotsTxt,
  buildSitemapXml,
  injectSiteSeoIntoHtml,
} from './src/server/siteSettingsStore.ts';
import {
  fetchForexHistoricalCandles,
  fetchForexLiveUpdate,
  fetchForexTicker,
  resolveForexSpec,
  searchForexPairs,
} from './src/server/forexFeed.ts';
import { getDexLiquidityProfile } from './src/server/dexLiquidityProfile.ts';
import { registerAdminDexRebalanceRoutes } from './src/server/dexRebalanceEngine.ts';
import {
  clearMexcFuturesCache,
  fetchMexcFuturesHistoricalCandles,
  fetchMexcFuturesLatestCandles,
  fetchMexcFuturesTicker,
  normalizeMexcFuturesSymbol,
  searchMexcFuturesPairs,
} from './src/server/mexcFuturesFeed.ts';
import {
  clearTabdealFuturesCache,
  fetchTabdealFuturesHistoricalCandles,
  fetchTabdealFuturesLatestCandles,
  fetchTabdealFuturesTicker,
  normalizeTabdealFuturesSymbol,
  searchTabdealFuturesPairs,
} from './src/server/tabdealFuturesFeed.ts';
import {
  calibrateHyperliquidStitchScale,
  clearHyperliquidFuturesCache,
  fetchHyperliquidFuturesLatestCandles,
  fetchHyperliquidFuturesNativeCandles,
  fetchHyperliquidFuturesTicker,
  normalizeHyperliquidFuturesSymbol,
  resolveExactHyperliquidCoin,
  resolveHyperliquidArchiveMapping,
  searchHyperliquidFuturesPairs,
} from './src/server/hyperliquidFuturesFeed.ts';
import type { BacktestSettings, MarketPair, MarketType, TrailingStopType } from './src/types/market.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local .env file if present (platform environment variables always take precedence)
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    const rawEnv = fs.readFileSync(envFile, 'utf8');
    for (const line of rawEnv.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k && process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
  }
} catch {
  // ignore local .env load errors
}

const app = express();
const httpServer = http.createServer(app);
app.use((_req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});
const defaultJsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (req.path.startsWith('/api/workspace/master-backups')) {
    return next();
  }
  return defaultJsonParser(req, res, next);
});
app.use(createDebugHttpMiddleware());

const PORT = Number(process.env.PORT) || 3000;

const MEXC_BASE = 'https://api.mexc.com';
const BINANCE_VISION_API = 'https://data-api.binance.vision';
const BINANCE_VISION_ZIP = 'https://data.binance.vision/data/spot/monthly/klines';
const DEXSCREENER_API = 'https://api.dexscreener.com';
const GECKOTERMINAL_API = 'https://api.geckoterminal.com/api/v2';
const DEXPAPRIKA_API = 'https://api.dexpaprika.com';
const TRADINGSTRATEGY_API = 'https://tradingstrategy.ai/api';
const THEGRAPH_AUTH_URL = 'https://auth.thegraph.market/v1/auth/issue';
const THEGRAPH_TOKEN_API_BASE = 'https://api.pinax.network';

const DEFAULT_SYMBOL = 'ETHUSDT';
const CRYPTO_GENESIS_MS = Date.UTC(2017, 7, 17, 0, 0, 0);
const FREE_MAX_CHART_CANDLES = 300_000;
const MAX_CHART_CANDLES = 3_000_000;
const FLOATS_PER_CANDLE = 6; // timeSec, open, high, low, close, volume
const BYTES_PER_CANDLE = FLOATS_PER_CANDLE * 8;
const DEEP_WINDOW_DEFAULT = 50_000;

const CACHE_DIR = path.resolve(__dirname, '.cache');
const MONTHS_CACHE_DIR = path.resolve(CACHE_DIR, 'months');
if (!fs.existsSync(MONTHS_CACHE_DIR)) {
  fs.mkdirSync(MONTHS_CACHE_DIR, { recursive: true });
}
registerAccountRoutes(app, CACHE_DIR);
registerNftRoutes(app);
registerAlertRoutes(app);
registerLBankRoutes(app, CACHE_DIR);
registerMexcRoutes(app, CACHE_DIR);
registerTabdealRoutes(app, CACHE_DIR);
registerBingxRoutes(app, CACHE_DIR);
registerHyperliquidRoutes(app, CACHE_DIR);
registerExchangeProfileRoutes(app, CACHE_DIR);
registerIptvProxyRoutes(app);
const accessControl = registerAccessControlRoutes(app, CACHE_DIR, {
  onClearCaches: () => {
    const clearedMemoryEntries = memoryDatasets.size;
    memoryDatasets.clear();
    cexCatalogCache = null;
    clearMexcFuturesCache();
    clearTabdealFuturesCache();
    clearHyperliquidFuturesCache();
    let clearedDiskFiles = 0;
    try {
      const entries = fs.readdirSync(CACHE_DIR);
      for (const name of entries) {
        if (!name.endsWith('.f64') && !name.endsWith('.json.tmp')) continue;
        try {
          fs.unlinkSync(path.join(CACHE_DIR, name));
          clearedDiskFiles++;
        } catch {
          // ignore individual file errors
        }
      }
    } catch {
      // ignore directory errors
    }
    return { clearedMemoryEntries, clearedDiskFiles };
  },
});
registerChatSystem(app, httpServer, CACHE_DIR, accessControl);
registerSshTerminalWs(httpServer, accessControl);
registerDebugConsole(app, httpServer, CACHE_DIR, accessControl);
registerPineCatalogRoutes(app, CACHE_DIR, accessControl);
registerIptvRecorderRoutes(app, CACHE_DIR, accessControl);
registerMasterBackupRoutes(app, CACHE_DIR, accessControl);

const SYMBOL_REGEX = /^[A-Z0-9]{2,24}$/;
const CHAIN_REGEX = /^[a-z0-9-]{2,32}$/;
const ADDRESS_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

const DEX_CHAIN_TO_GECKO: Record<string, { geckoNetwork: string; label: string }> = {
  ethereum: { geckoNetwork: 'eth', label: 'Ethereum' },
  solana: { geckoNetwork: 'solana', label: 'Solana' },
  bsc: { geckoNetwork: 'bsc', label: 'BNB Chain' },
  base: { geckoNetwork: 'base', label: 'Base' },
  arbitrum: { geckoNetwork: 'arbitrum', label: 'Arbitrum' },
  polygon: { geckoNetwork: 'polygon_pos', label: 'Polygon' },
  avalanche: { geckoNetwork: 'avax', label: 'Avalanche' },
  optimism: { geckoNetwork: 'optimism', label: 'Optimism' },
  fantom: { geckoNetwork: 'ftm', label: 'Fantom' },
  ton: { geckoNetwork: 'ton', label: 'TON' },
  sui: { geckoNetwork: 'sui-network', label: 'Sui' },
  linea: { geckoNetwork: 'linea', label: 'Linea' },
  blast: { geckoNetwork: 'blast', label: 'Blast' },
  scroll: { geckoNetwork: 'scroll', label: 'Scroll' },
  mantle: { geckoNetwork: 'mantle', label: 'Mantle' },
  zksync: { geckoNetwork: 'zksync', label: 'zkSync' },
  cronos: { geckoNetwork: 'cro', label: 'Cronos' },
  sei: { geckoNetwork: 'sei-evm', label: 'Sei' },
  celo: { geckoNetwork: 'celo', label: 'Celo' },
  gnosis: { geckoNetwork: 'xdai', label: 'Gnosis' },
  sonic: { geckoNetwork: 'sonic', label: 'Sonic' },
  berachain: { geckoNetwork: 'berachain', label: 'Berachain' },
  hyperevm: { geckoNetwork: 'hyperevm', label: 'HyperEVM' },
  pulsechain: { geckoNetwork: 'pulsechain', label: 'PulseChain' },
  tron: { geckoNetwork: 'tron', label: 'Tron' },
  aptos: { geckoNetwork: 'aptos', label: 'Aptos' },
  robinhood: { geckoNetwork: 'robinhood', label: 'Robinhood' },
  elysium: { geckoNetwork: 'elysium', label: 'Elysium' },
};

const DEX_CHAIN_TO_TRADINGSTRATEGY: Record<string, string> = {
  ethereum: 'ethereum',
  bsc: 'binance',
  base: 'base',
  arbitrum: 'arbitrum',
  polygon: 'polygon',
  avalanche: 'avalanche',
  berachain: 'berachain',
  unichain: 'unichain',
};

const INTERVAL_TO_TRADINGSTRATEGY: Record<string, { bucket: string; stepSec: number; resampleSec?: number }> = {
  '1m': { bucket: '1m', stepSec: 60 },
  '5m': { bucket: '5m', stepSec: 300 },
  '15m': { bucket: '15m', stepSec: 900 },
  '30m': { bucket: '15m', stepSec: 900, resampleSec: 1800 },
  '1h': { bucket: '1h', stepSec: 3600 },
  '4h': { bucket: '4h', stepSec: 14400 },
  '1d': { bucket: '1d', stepSec: 86400 },
  '1w': { bucket: '7d', stepSec: 604800 },
};

const DEX_CHAIN_TO_PINAX: Record<string, string> = {
  ethereum: 'mainnet',
  bsc: 'bsc',
  base: 'base',
  arbitrum: 'arbitrum-one',
  polygon: 'polygon',
  optimism: 'optimism',
  avalanche: 'avalanche',
  unichain: 'unichain',
  hyperevm: 'hyperevm',
};

const INTERVAL_TO_PINAX: Record<string, { interval: string; stepSec: number; resampleSec?: number }> = {
  '1m': { interval: '1m', stepSec: 60 },
  '5m': { interval: '5m', stepSec: 300 },
  '15m': { interval: '5m', stepSec: 300, resampleSec: 900 },
  '30m': { interval: '30m', stepSec: 1800 },
  '1h': { interval: '1h', stepSec: 3600 },
  '4h': { interval: '4h', stepSec: 14400 },
  '1d': { interval: '1d', stepSec: 86400 },
  '1w': { interval: '1w', stepSec: 604800 },
};

const KNOWN_QUOTE_ASSETS = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'SOL'];

const POPULAR_CEX_SYMBOLS = [
  'ETHUSDT',
  'BTCUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'PEPEUSDT',
  'SUIUSDT',
  'TONUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'ARBUSDT',
  'ADAUSDT',
  'TRXUSDT',
  'WIFUSDT',
  'SHIBUSDT',
];

const PERSIAN_QUERY_ALIASES: Record<string, string> = {
  'اتریوم': 'ETH',
  'اتر': 'ETH',
  'بیت کوین': 'BTC',
  'بیتکوین': 'BTC',
  'سولانا': 'SOL',
  'بی ان بی': 'BNB',
  'بایننس': 'BNB',
  'تتر': 'USDT',
  'پپه': 'PEPE',
  'دوج': 'DOGE',
  'دوج کوین': 'DOGE',
  'شیبا': 'SHIB',
  'پالیگان': 'polygon',
  'متیک': 'POL',
  'آربیتروم': 'arbitrum',
  'اربیتروم': 'arbitrum',
  'بیس': 'base',
  'آوالانچ': 'avalanche',
  'ترون': 'tron',
  'ریپل': 'XRP',
  'کاردانو': 'ADA',
  'سویی': 'SUI',
  'تون': 'TON',
  'یونی': 'UNI',
  'لینک': 'LINK',
  'چین لینک': 'LINK',
  'اپتیمیزم': 'optimism',
  'فانتوم': 'fantom',
  'سونیک': 'sonic',
  'رابینهود': 'robinhood',
  'رابین هود': 'robinhood',
  'رابین‌هود': 'robinhood',
  'الیسیوم': 'elysium',
  'السیوم': 'elysium',
  'الیزیوم': 'elysium',
};

interface ChainSearchProfile {
  network: string;
  strictChainFilter?: boolean;
  primaryTokenAddress?: string;
  wrappedTokens: { chainId: string; address: string }[];
  extraDexQueries: string[];
  geckoDexIds?: string[];
}

const ETH_PROFILE: ChainSearchProfile = {
  network: 'ethereum',
  primaryTokenAddress: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  wrappedTokens: [
    { chainId: 'ethereum', address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' },
    { chainId: 'base', address: '0x4200000000000000000000000000000000000006' },
    { chainId: 'arbitrum', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' },
    { chainId: 'optimism', address: '0x4200000000000000000000000000000000000006' },
    { chainId: 'bsc', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8' },
    { chainId: 'robinhood', address: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
  ],
  extraDexQueries: ['WETH', 'WETH USDC', 'WETH USDT'],
};

const SOL_PROFILE: ChainSearchProfile = {
  network: 'solana',
  primaryTokenAddress: 'So11111111111111111111111111111111111111112',
  wrappedTokens: [
    { chainId: 'solana', address: 'So11111111111111111111111111111111111111112' },
  ],
  extraDexQueries: ['SOL USDC', 'WSOL'],
};

const BNB_PROFILE: ChainSearchProfile = {
  network: 'bsc',
  primaryTokenAddress: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  wrappedTokens: [
    { chainId: 'bsc', address: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' },
  ],
  extraDexQueries: ['WBNB', 'WBNB USDT'],
};

const BASE_PROFILE: ChainSearchProfile = {
  network: 'base',
  strictChainFilter: true,
  primaryTokenAddress: '0x4200000000000000000000000000000000000006',
  wrappedTokens: [
    { chainId: 'base', address: '0x4200000000000000000000000000000000000006' },
  ],
  extraDexQueries: ['base WETH'],
};

const ROBINHOOD_PROFILE: ChainSearchProfile = {
  network: 'robinhood',
  strictChainFilter: true,
  primaryTokenAddress: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  wrappedTokens: [
    { chainId: 'robinhood', address: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
    { chainId: 'robinhood', address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168' },
  ],
  extraDexQueries: ['USDG'],
};

const ELYSIUM_PROFILE: ChainSearchProfile = {
  network: 'elysium',
  strictChainFilter: true,
  wrappedTokens: [
    { chainId: 'elysium', address: '0xba876237b0f021a6c6d852d6c26e107997cc5e81' },
    { chainId: 'elysium', address: '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65' },
    { chainId: 'elysium', address: '0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0' },
    { chainId: 'elysium', address: '0x063f7cc5339f92a5fd7baf3d22233044fda1f327' },
  ],
  extraDexQueries: ['WHYPE', 'KNTQ', 'MONTRA'],
  geckoDexIds: ['uniswap-v4-elysium', 'uniswap-v3-elysium', 'aero-slipstream-elysium', 'montra'],
};

const ARB_PROFILE: ChainSearchProfile = {
  network: 'arbitrum',
  primaryTokenAddress: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
  wrappedTokens: [
    { chainId: 'arbitrum', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' },
    { chainId: 'arbitrum', address: '0x912CE59144191C1204E64559FE8253a0e49E6548' },
  ],
  extraDexQueries: ['ARB USDC'],
};

const POLYGON_PROFILE: ChainSearchProfile = {
  network: 'polygon',
  primaryTokenAddress: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  wrappedTokens: [
    { chainId: 'polygon', address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270' },
  ],
  extraDexQueries: ['WPOL', 'WMATIC'],
};

const AVAX_PROFILE: ChainSearchProfile = {
  network: 'avalanche',
  primaryTokenAddress: '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7',
  wrappedTokens: [
    { chainId: 'avalanche', address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7' },
  ],
  extraDexQueries: ['WAVAX'],
};

const CHAIN_SEARCH_PROFILES: Record<string, ChainSearchProfile> = {
  eth: ETH_PROFILE,
  ethereum: ETH_PROFILE,
  weth: ETH_PROFILE,
  ether: ETH_PROFILE,
  sol: SOL_PROFILE,
  solana: SOL_PROFILE,
  wsol: SOL_PROFILE,
  bnb: BNB_PROFILE,
  bsc: BNB_PROFILE,
  wbnb: BNB_PROFILE,
  base: BASE_PROFILE,
  arb: ARB_PROFILE,
  arbitrum: ARB_PROFILE,
  pol: POLYGON_PROFILE,
  matic: POLYGON_PROFILE,
  polygon: POLYGON_PROFILE,
  avax: AVAX_PROFILE,
  avalanche: AVAX_PROFILE,
  op: { network: 'optimism', wrappedTokens: [], extraDexQueries: [] },
  optimism: { network: 'optimism', wrappedTokens: [], extraDexQueries: [] },
  sui: { network: 'sui', wrappedTokens: [], extraDexQueries: [] },
  ton: { network: 'ton', wrappedTokens: [], extraDexQueries: [] },
  linea: { network: 'linea', wrappedTokens: [], extraDexQueries: [] },
  scroll: { network: 'scroll', wrappedTokens: [], extraDexQueries: [] },
  zksync: { network: 'zksync', wrappedTokens: [], extraDexQueries: [] },
  sonic: { network: 'sonic', wrappedTokens: [], extraDexQueries: [] },
  mantle: { network: 'mantle', wrappedTokens: [], extraDexQueries: [] },
  tron: { network: 'tron', wrappedTokens: [], extraDexQueries: [] },
  trx: { network: 'tron', wrappedTokens: [], extraDexQueries: [] },
  apt: { network: 'aptos', wrappedTokens: [], extraDexQueries: [] },
  aptos: { network: 'aptos', wrappedTokens: [], extraDexQueries: [] },
  fantom: { network: 'fantom', wrappedTokens: [], extraDexQueries: [] },
  ftm: { network: 'fantom', wrappedTokens: [], extraDexQueries: [] },
  berachain: { network: 'berachain', strictChainFilter: true, wrappedTokens: [], extraDexQueries: [] },
  hyperevm: { network: 'hyperevm', strictChainFilter: true, wrappedTokens: [], extraDexQueries: [] },
  sei: { network: 'sei', strictChainFilter: true, wrappedTokens: [], extraDexQueries: [] },
  celo: { network: 'celo', strictChainFilter: true, wrappedTokens: [], extraDexQueries: [] },
  cronos: { network: 'cronos', strictChainFilter: true, wrappedTokens: [], extraDexQueries: [] },
  cro: { network: 'cronos', wrappedTokens: [], extraDexQueries: [] },
  robinhood: ROBINHOOD_PROFILE,
  robinhoodchain: ROBINHOOD_PROFILE,
  elysium: ELYSIUM_PROFILE,
};

const DEXPAPRIKA_SUPPORTED_NETWORKS = new Set<string>([
  'ethereum',
  'solana',
  'bsc',
  'base',
  'arbitrum',
  'polygon',
  'avalanche',
  'optimism',
  'fantom',
  'ton',
  'sui',
  'linea',
  'scroll',
  'mantle',
  'zksync',
  'cronos',
  'sei',
  'celo',
  'sonic',
  'berachain',
  'hyperevm',
  'tron',
  'aptos',
  'robinhood',
]);

const CURSOR_REGEX = /^volmax:\d+(?:\.\d{1,6})?$/;

function normalizeUserSearchQuery(raw: string): string {
  const trimmed = raw.trim().slice(0, 128);
  const direct = PERSIAN_QUERY_ALIASES[trimmed];
  if (direct) return direct;
  const compact = trimmed.replace(/\s+/g, ' ');
  return PERSIAN_QUERY_ALIASES[compact] ?? trimmed;
}

const KNOWN_COIN_NAMES: Record<string, string> = {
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
  MATIC: 'Polygon',
};

interface IntervalMeta {
  mexc: string;
  binance: string;
  ms: number;
  geckoTf: 'minute' | 'hour' | 'day';
  geckoAgg: number;
  resampleSec?: number;
  isSubMinute?: boolean;
  cexResampleSec?: number;
}

const INTERVAL_CONFIG: Record<string, IntervalMeta> = {
  '1s': { mexc: '1m', binance: '1s', ms: 1_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true },
  '5s': { mexc: '1m', binance: '1s', ms: 5_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true, cexResampleSec: 5 },
  '10s': { mexc: '1m', binance: '1s', ms: 10_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true, cexResampleSec: 10 },
  '15s': { mexc: '1m', binance: '1s', ms: 15_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true, cexResampleSec: 15 },
  '30s': { mexc: '1m', binance: '1s', ms: 30_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true, cexResampleSec: 30 },
  '45s': { mexc: '1m', binance: '1s', ms: 45_000, geckoTf: 'minute', geckoAgg: 1, isSubMinute: true, cexResampleSec: 45 },
  '1m': { mexc: '1m', binance: '1m', ms: 60_000, geckoTf: 'minute', geckoAgg: 1 },
  '5m': { mexc: '5m', binance: '5m', ms: 5 * 60_000, geckoTf: 'minute', geckoAgg: 5 },
  '15m': { mexc: '15m', binance: '15m', ms: 15 * 60_000, geckoTf: 'minute', geckoAgg: 15 },
  '30m': { mexc: '30m', binance: '30m', ms: 30 * 60_000, geckoTf: 'minute', geckoAgg: 15, resampleSec: 1800 },
  '1h': { mexc: '60m', binance: '1h', ms: 60 * 60_000, geckoTf: 'hour', geckoAgg: 1 },
  '4h': { mexc: '4h', binance: '4h', ms: 4 * 60 * 60_000, geckoTf: 'hour', geckoAgg: 4 },
  '1d': { mexc: '1d', binance: '1d', ms: 24 * 60 * 60_000, geckoTf: 'day', geckoAgg: 1 },
  '1w': { mexc: '1W', binance: '1w', ms: 7 * 24 * 60 * 60_000, geckoTf: 'day', geckoAgg: 1, resampleSec: 604800 },
};

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface TickerPayload {
  symbol: string;
  exchange: string;
  lastPrice: number;
  priceChange: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  volume5mUsd?: number;
  volume1hUsd?: number;
  openPrice: number;
  bidPrice?: number;
  askPrice?: number;
  liquidityUsd?: number;
  baseAddress?: string;
  quoteAddress?: string;
  pairAddress?: string;
  updatedAt: number;
}

interface RawTicker24h {
  symbol: string;
  lastPrice: string;
  bidPrice?: string;
  askPrice?: string;
  priceChange: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
  openPrice: string;
}

interface CexCatalogEntry {
  symbol: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseName?: string;
  cexSources: ('binance' | 'mexc')[];
  lastPrice: number;
  priceChangePercent: number;
  quoteVolume: number;
}

interface CachedDataset {
  cacheKey: string;
  interval: string;
  source: string;
  updatedAt: number;
  buffer: Float64Array;
  count: number;
}

interface MarketRequest {
  marketType: MarketType;
  symbol: string;
  chainId?: string;
  pairAddress?: string;
}

const memoryDatasets = new Map<string, CachedDataset>();
let cexCatalogCache: { updatedAt: number; entries: CexCatalogEntry[]; bySymbol: Map<string, CexCatalogEntry> } | null =
  null;
let cexCatalogInFlight: Promise<Map<string, CexCatalogEntry>> | null = null;

function safeCachePath(baseDir: string, fileName: string): string {
  const sanitized = fileName.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const resolved = path.resolve(baseDir, sanitized);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid cache file path');
  }
  return resolved;
}

function parseMarketQuery(query: Record<string, unknown>): MarketRequest {
  const rawType = typeof query.marketType === 'string' ? query.marketType.trim().toLowerCase() : 'cex';
  if (rawType === 'dex') {
    const chainId = typeof query.chainId === 'string' ? query.chainId.trim().toLowerCase() : '';
    const pairAddress = typeof query.pairAddress === 'string' ? query.pairAddress.trim() : '';
    if (!CHAIN_REGEX.test(chainId) || !(chainId in DEX_CHAIN_TO_GECKO)) {
      throw new Error('شبکه بلاکچین انتخاب‌شده پشتیبانی نمی‌شود.');
    }
    if (!ADDRESS_REGEX.test(pairAddress)) {
      throw new Error('آدرس جفت‌ارز (Pool Address) نامعتبر است.');
    }
    return {
      marketType: 'dex',
      symbol: `${chainId}:${pairAddress}`,
      chainId,
      pairAddress,
    };
  }

  if (rawType === 'forex') {
    const rawForexInput =
      typeof query.symbol === 'string' && query.symbol.trim()
        ? query.symbol.trim().toUpperCase()
        : 'EURUSD';
    const spec = resolveForexSpec(rawForexInput);
    if (!spec) {
      throw new Error('نماد فارکس انتخاب‌شده پشتیبانی نمی‌شود.');
    }
    return {
      marketType: 'forex',
      symbol: spec.symbol,
    };
  }

  if (rawType === 'mexc_futures') {
    const rawFutInput =
      typeof query.symbol === 'string' && query.symbol.trim()
        ? query.symbol.trim().toUpperCase()
        : 'ETH_USDT';
    const normSym = normalizeMexcFuturesSymbol(rawFutInput);
    if (!normSym) {
      throw new Error('نماد فیوچرز MEXC انتخاب‌شده نامعتبر است.');
    }
    return {
      marketType: 'mexc_futures',
      symbol: normSym,
    };
  }

  if (rawType === 'tabdeal_futures') {
    const rawFutInput =
      typeof query.symbol === 'string' && query.symbol.trim()
        ? query.symbol.trim().toUpperCase()
        : 'ETHUSDT';
    const normSym = normalizeTabdealFuturesSymbol(rawFutInput);
    if (!normSym) {
      throw new Error('نماد فیوچرز صرافی تبدیل نامعتبر است.');
    }
    return {
      marketType: 'tabdeal_futures',
      symbol: normSym,
    };
  }

  if (rawType === 'hyperliquid_futures') {
    const rawHlInput =
      typeof query.symbol === 'string' && query.symbol.trim()
        ? query.symbol.trim()
        : 'BTC';
    const normSym = normalizeHyperliquidFuturesSymbol(rawHlInput);
    if (!normSym) {
      throw new Error('نماد فیوچرز هایپرلیکویید نامعتبر است.');
    }
    return {
      marketType: 'hyperliquid_futures',
      symbol: normSym,
    };
  }

  const rawInput =
    typeof query.symbol === 'string' && query.symbol.trim()
      ? query.symbol.trim().toUpperCase()
      : DEFAULT_SYMBOL;
  if (!/^[A-Z0-9/_-]{2,26}$/.test(rawInput)) {
    throw new Error('نماد جفت‌ارز نامعتبر است.');
  }
  const rawSymbol = rawInput.replace(/[/_-]/g, '');
  if (!SYMBOL_REGEX.test(rawSymbol)) {
    throw new Error('نماد جفت‌ارز نامعتبر است.');
  }
  return {
    marketType: 'cex',
    symbol: rawSymbol,
  };
}

function makeDatasetCacheKey(market: MarketRequest, interval: string): string {
  if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
    const hash = crypto.createHash('sha256').update(market.pairAddress).digest('hex').slice(0, 20);
    return `dex_${market.chainId}_${hash}_${interval}`;
  }
  if (market.marketType === 'forex') {
    return `forex_${market.symbol.toLowerCase()}_${interval}`;
  }
  if (market.marketType === 'mexc_futures') {
    return `mexc_futures_${market.symbol.toLowerCase()}_${interval}`;
  }
  if (market.marketType === 'tabdeal_futures') {
    return `tabdeal_futures_${market.symbol.toLowerCase()}_${interval}`;
  }
  if (market.marketType === 'hyperliquid_futures') {
    return `hyperliquid_futures_${market.symbol.toLowerCase()}_${interval}`;
  }
  return `cex_${market.symbol.toLowerCase()}_${interval}`;
}

function getCacheFilePath(cacheKey: string): string {
  return safeCachePath(CACHE_DIR, `${cacheKey}.f64`);
}

function loadDiskCache(cacheKey: string, interval: string, defaultSource: string): CachedDataset | null {
  const existing = memoryDatasets.get(cacheKey);
  if (existing) return existing;

  const filePath = getCacheFilePath(cacheKey);
  if (!fs.existsSync(filePath)) return null;

  try {
    const raw = fs.readFileSync(filePath);
    if (raw.byteLength < FLOATS_PER_CANDLE * 8 || raw.byteLength % (FLOATS_PER_CANDLE * 8) !== 0) {
      return null;
    }
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const buffer = new Float64Array(copy.buffer);
    const count = buffer.length / FLOATS_PER_CANDLE;
    const stat = fs.statSync(filePath);
    const ds: CachedDataset = {
      cacheKey,
      interval,
      source: defaultSource,
      updatedAt: stat.mtimeMs,
      buffer,
      count,
    };
    memoryDatasets.set(cacheKey, ds);
    return ds;
  } catch {
    return null;
  }
}

function saveDiskCache(cacheKey: string, interval: string, candles: Candle[], source: string): CachedDataset {
  const buffer = new Float64Array(candles.length * FLOATS_PER_CANDLE);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const off = i * FLOATS_PER_CANDLE;
    buffer[off] = c.time;
    buffer[off + 1] = c.open;
    buffer[off + 2] = c.high;
    buffer[off + 3] = c.low;
    buffer[off + 4] = c.close;
    buffer[off + 5] = c.volume;
  }

  const filePath = getCacheFilePath(cacheKey);
  const nodeBuf = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  fs.writeFileSync(filePath, nodeBuf);

  const ds: CachedDataset = {
    cacheKey,
    interval,
    source,
    updatedAt: Date.now(),
    buffer,
    count: candles.length,
  };
  memoryDatasets.set(cacheKey, ds);
  return ds;
}

interface DeepDiskMeta {
  count: number;
  oldestTime: number;
  newestTime: number;
  source: string;
  updatedAt: number;
}

function getDeepCacheFilePath(cacheKey: string): string {
  return safeCachePath(CACHE_DIR, `${cacheKey}.deep.f64`);
}

function getDeepMetaFilePath(cacheKey: string): string {
  return safeCachePath(CACHE_DIR, `${cacheKey}.deep.meta.json`);
}

function loadDeepDiskMeta(cacheKey: string): DeepDiskMeta | null {
  const dataPath = getDeepCacheFilePath(cacheKey);
  const metaPath = getDeepMetaFilePath(cacheKey);
  if (!fs.existsSync(dataPath) || !fs.existsSync(metaPath)) return null;
  try {
    const stat = fs.statSync(dataPath);
    if (stat.size < BYTES_PER_CANDLE || stat.size % BYTES_PER_CANDLE !== 0) return null;
    const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<DeepDiskMeta>;
    const fileCandles = Math.floor(stat.size / BYTES_PER_CANDLE);
    if (!rawMeta || typeof rawMeta.count !== 'number' || rawMeta.count !== fileCandles) {
      return null;
    }
    return {
      count: fileCandles,
      oldestTime: Number(rawMeta.oldestTime) || 0,
      newestTime: Number(rawMeta.newestTime) || 0,
      source: typeof rawMeta.source === 'string' ? rawMeta.source : 'Binance Vision Archive (3M)',
      updatedAt: Number(rawMeta.updatedAt) || stat.mtimeMs,
    };
  } catch {
    return null;
  }
}

function readDeepDiskSlice(cacheKey: string, startCandle: number, takeCount: number): Buffer {
  const dataPath = getDeepCacheFilePath(cacheKey);
  const safeStart = Math.max(0, Math.floor(startCandle));
  const safeCount = Math.max(0, Math.floor(takeCount));
  if (safeCount === 0) return Buffer.alloc(0);

  const byteOffset = safeStart * BYTES_PER_CANDLE;
  const byteLength = safeCount * BYTES_PER_CANDLE;
  const out = Buffer.allocUnsafe(byteLength);
  const fd = fs.openSync(dataPath, 'r');
  try {
    let totalRead = 0;
    while (totalRead < byteLength) {
      const n = fs.readSync(fd, out, totalRead, byteLength - totalRead, byteOffset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    return totalRead === byteLength ? out : out.subarray(0, totalRead);
  } finally {
    fs.closeSync(fd);
  }
}

function readDeepDiskColumns(cacheKey: string, startCandle: number, takeCount: number): SeriesColumns {
  const dataPath = getDeepCacheFilePath(cacheKey);
  const safeStart = Math.max(0, Math.floor(startCandle));
  const safeCount = Math.max(0, Math.floor(takeCount));

  const times = new Float64Array(safeCount);
  const open = new Float64Array(safeCount);
  const high = new Float64Array(safeCount);
  const low = new Float64Array(safeCount);
  const close = new Float64Array(safeCount);
  const volume = new Float64Array(safeCount);

  if (safeCount === 0) {
    return { times, open, high, low, close, volume };
  }

  const CHUNK_CANDLES = 65_536;
  const chunkBuf = Buffer.allocUnsafe(CHUNK_CANDLES * BYTES_PER_CANDLE);
  const fd = fs.openSync(dataPath, 'r');
  let filled = 0;

  try {
    while (filled < safeCount) {
      const wantCandles = Math.min(CHUNK_CANDLES, safeCount - filled);
      const wantBytes = wantCandles * BYTES_PER_CANDLE;
      const fileOffset = (safeStart + filled) * BYTES_PER_CANDLE;
      let bytesRead = 0;
      while (bytesRead < wantBytes) {
        const n = fs.readSync(fd, chunkBuf, bytesRead, wantBytes - bytesRead, fileOffset + bytesRead);
        if (n <= 0) break;
        bytesRead += n;
      }
      const gotCandles = Math.floor(bytesRead / BYTES_PER_CANDLE);
      if (gotCandles <= 0) break;

      const floats = new Float64Array(
        chunkBuf.buffer,
        chunkBuf.byteOffset,
        gotCandles * FLOATS_PER_CANDLE
      );
      for (let i = 0; i < gotCandles; i++) {
        const off = i * FLOATS_PER_CANDLE;
        const dst = filled + i;
        times[dst] = floats[off];
        open[dst] = floats[off + 1];
        high[dst] = floats[off + 2];
        low[dst] = floats[off + 3];
        close[dst] = floats[off + 4];
        volume[dst] = floats[off + 5];
      }
      filled += gotCandles;
      if (gotCandles < wantCandles) break;
    }
  } finally {
    fs.closeSync(fd);
  }

  if (filled < safeCount) {
    return {
      times: times.subarray(0, filled),
      open: open.subarray(0, filled),
      high: high.subarray(0, filled),
      low: low.subarray(0, filled),
      close: close.subarray(0, filled),
      volume: volume.subarray(0, filled),
    };
  }
  return { times, open, high, low, close, volume };
}

function findDeepDiskTimeIndex(
  cacheKey: string,
  baseStartCandle: number,
  totalCount: number,
  targetTimeSec: number
): number {
  if (totalCount <= 1) return 0;
  const dataPath = getDeepCacheFilePath(cacheKey);
  const fd = fs.openSync(dataPath, 'r');
  const tmp = Buffer.allocUnsafe(8);

  const readTimeAt = (idx: number): number => {
    const fileOffset = (baseStartCandle + idx) * BYTES_PER_CANDLE;
    const n = fs.readSync(fd, tmp, 0, 8, fileOffset);
    if (n < 8) return 0;
    return tmp.readDoubleLE(0);
  };

  try {
    let lo = 0;
    let hi = totalCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const t = readTimeAt(mid);
      if (t < targetTimeSec) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) {
      const tCurr = readTimeAt(lo);
      const tPrev = readTimeAt(lo - 1);
      if (Math.abs(tPrev - targetTimeSec) < Math.abs(tCurr - targetTimeSec)) {
        return lo - 1;
      }
    }
    return lo;
  } finally {
    fs.closeSync(fd);
  }
}

function sanitizeServerBacktestSettings(raw?: Partial<BacktestSettings>): BacktestSettings {
  const clampNum = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const rawTrailType = raw?.trailingStopType;
  const validTrailType: TrailingStopType =
    rawTrailType === 'percent' ||
    rawTrailType === 'atr' ||
    rawTrailType === 'swing' ||
    rawTrailType === 'step' ||
    rawTrailType === 'parabolic'
      ? rawTrailType
      : 'percent';

  return {
    initialCapital: clampNum(raw?.initialCapital, 10000, 10, 100_000_000),
    positionSizeMode: raw?.positionSizeMode === 'fixed_usd' ? 'fixed_usd' : 'percent',
    positionSizePct: clampNum(raw?.positionSizePct, 100, 1, 100),
    positionSizeUsd: clampNum(raw?.positionSizeUsd, 1000, 1, 100_000_000),
    compoundProfit: Boolean(raw?.compoundProfit),
    commissionPct: clampNum(raw?.commissionPct, 0.05, 0, 5),
    stopLossPct: clampNum(raw?.stopLossPct, 0, 0, 99),
    takeProfitPct: clampNum(raw?.takeProfitPct, 0, 0, 1000),
    allowShort:
      raw?.tradeDirection === 'long_only'
        ? false
        : raw?.tradeDirection === 'short_only' || raw?.tradeDirection === 'both'
          ? true
          : (raw?.allowShort ?? true),
    tradeDirection:
      raw?.tradeDirection === 'long_only' ||
      raw?.tradeDirection === 'short_only' ||
      raw?.tradeDirection === 'both'
        ? raw.tradeDirection
        : raw?.allowShort === false
          ? 'long_only'
          : 'both',
    ignoreOppositeSignalExit: Boolean(raw?.ignoreOppositeSignalExit),
    reverseSignals: Boolean(raw?.reverseSignals),
    stopLossEnabled:
      typeof raw?.stopLossEnabled === 'boolean' ? raw.stopLossEnabled : undefined,
    takeProfitEnabled:
      typeof raw?.takeProfitEnabled === 'boolean' ? raw.takeProfitEnabled : undefined,
    trailingStopEnabled: Boolean(raw?.trailingStopEnabled),
    trailingStopType: validTrailType,
    trailingStopPct: clampNum(raw?.trailingStopPct, 2.0, 0.05, 50),
    trailingActivationPct: clampNum(raw?.trailingActivationPct, 0, 0, 200),
    trailingAtrPeriod: Math.round(clampNum(raw?.trailingAtrPeriod, 14, 2, 100)),
    trailingAtrMult: clampNum(raw?.trailingAtrMult, 2.5, 0.2, 15),
    trailingSwingLookback: Math.round(clampNum(raw?.trailingSwingLookback, 10, 2, 120)),
    trailingStepPct: clampNum(raw?.trailingStepPct, 1.0, 0.05, 30),
    trailingSarStep: clampNum(raw?.trailingSarStep, 0.02, 0.002, 0.2),
    trailingSarMax: clampNum(raw?.trailingSarMax, 0.2, 0.02, 0.5),
    showRiskLevelsOnChart: raw?.showRiskLevelsOnChart === true,
    liquidationEnabled: Boolean(raw?.liquidationEnabled),
    leverage: Math.round(clampNum(raw?.leverage, 10, 1, 125)),
    marginMode: raw?.marginMode === 'cross' ? 'cross' : 'isolated',
    entryPreCloseMs: Math.round(clampNum(raw?.entryPreCloseMs, 0, 0, 15000)),
  };
}

function bufferToCandleMap(buf: Float64Array): Map<number, Candle> {
  const map = new Map<number, Candle>();
  const count = buf.length / FLOATS_PER_CANDLE;
  for (let i = 0; i < count; i++) {
    const off = i * FLOATS_PER_CANDLE;
    const time = buf[off];
    map.set(time, {
      time,
      open: buf[off + 1],
      high: buf[off + 2],
      low: buf[off + 3],
      close: buf[off + 4],
      volume: buf[off + 5],
    });
  }
  return map;
}

async function fetchJsonWithRetry<T>(
  url: string,
  timeoutMs = 9000,
  retries = 3,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const { url: targetUrl, managedApiId } = rewriteManagedApiUrl(url);
  if (managedApiId && !isApiEnabled(managedApiId)) {
    throw new Error(`API ${managedApiId} توسط ادمین غیرفعال شده است.`);
  }
  const effectiveTimeoutMs = managedApiId ? getApiTimeoutMs(managedApiId) : timeoutMs;
  const managedAuthHeaders = managedApiId ? getApiAuthHeaders(managedApiId) : {};
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);
    try {
      const response = await fetch(targetUrl, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ETHLab-ChartClient/2.0',
          ...managedAuthHeaders,
          ...extraHeaders,
        },
      });
      if (response.status === 429) {
        const retryAfterSec = Number(response.headers.get('retry-after')) || 0;
        const waitMs = Math.min(8000, Math.max(1000 * (attempt + 1), retryAfterSec * 1000));
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        throw new Error('HTTP 429 (Rate limit exceeded)');
      }
      if (response.status >= 500) {
        throw new Error(`HTTP ${response.status}`);
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return (await response.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network request failed');
}

// ---------------- Global GeckoTerminal Priority Rate-Limiter & Cooldown Gate ----------------

const GECKO_WINDOW_MS = 60_000;
const GECKO_BG_MAX_PER_MIN = 12; // Reserve remaining ~18 req/min strictly for OHLCV charts & backtests
const GECKO_OHLCV_MIN_GAP_MS = 2250; // <= ~26 req/min ceiling to stay under GeckoTerminal's 30 req/min limit

const geckoReqTimestamps: number[] = [];
let geckoCooldownUntil = 0;
let geckoOhlcvActiveCount = 0;
let lastGeckoOhlcvAt = 0;
let geckoOhlcvChain: Promise<void> = Promise.resolve();

function pruneGeckoWindow(now: number): void {
  while (geckoReqTimestamps.length > 0 && now - geckoReqTimestamps[0] > GECKO_WINDOW_MS) {
    geckoReqTimestamps.shift();
  }
}

function recordGeckoRequest(): void {
  const now = Date.now();
  pruneGeckoWindow(now);
  geckoReqTimestamps.push(now);
}

function noteGeckoRateLimit(retryAfterSec: number, attempt: number): number {
  const fallbackMs = [5000, 10_000, 18_000, 28_000, 40_000][Math.min(attempt, 4)];
  const waitMs = Math.min(45_000, Math.max(fallbackMs, retryAfterSec * 1000));
  geckoCooldownUntil = Math.max(geckoCooldownUntil, Date.now() + waitMs);
  return waitMs;
}

async function sleepAbortable(ms: number, isAborted?: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (isAborted?.()) return;
    await new Promise((r) => setTimeout(r, Math.min(350, end - Date.now())));
  }
}

/**
 * Low-priority GeckoTerminal fetch for Search / Trending enrichment.
 * Automatically yields whenever a Chart/Backtest OHLCV job is active, GeckoTerminal is cooling down,
 * or background quota is already full — never burns chart/backtest quota or triggers 429 storms.
 */
async function fetchGeckoBackgroundJson<T>(url: string, timeoutMs = 7000): Promise<T | null> {
  const now = Date.now();
  pruneGeckoWindow(now);
  if (geckoOhlcvActiveCount > 0 || now < geckoCooldownUntil || geckoReqTimestamps.length >= GECKO_BG_MAX_PER_MIN) {
    return null;
  }

  recordGeckoRequest();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json;version=20230302',
        'User-Agent': 'ETHLab-ChartClient/2.0',
      },
    });
    if (response.status === 429) {
      const retryAfterSec = Number(response.headers.get('retry-after')) || 0;
      noteGeckoRateLimit(retryAfterSec, 1);
      return null;
    }
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * High-priority serialized GeckoTerminal OHLCV fetch for DEX Charts & DEX Range Backtests.
 * Enforces safe inter-request pacing and waits out Retry-After / progressive cooldowns cleanly.
 */
async function fetchGeckoOhlcvJson<T>(
  url: string,
  options?: {
    timeoutMs?: number;
    maxRetries?: number;
    isAborted?: () => boolean;
    onCooldownWait?: (waitSec: number) => void;
  }
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 14_000;
  const maxRetries = options?.maxRetries ?? 5;
  const isAborted = options?.isAborted;

  const runAttempt = async (): Promise<T> => {
    geckoOhlcvActiveCount++;
    try {
      let lastErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (isAborted?.()) {
          throw new Error('عملیات توسط کاربر لغو شد.');
        }

        // Wait out any active global GeckoTerminal cooldown
        const now = Date.now();
        if (geckoCooldownUntil > now) {
          const waitMs = geckoCooldownUntil - now;
          options?.onCooldownWait?.(Math.max(1, Math.ceil(waitMs / 1000)));
          await sleepAbortable(waitMs, isAborted);
          if (isAborted?.()) throw new Error('عملیات توسط کاربر لغو شد.');
        }

        // Polite pacing between consecutive OHLCV calls
        const gapLeft = GECKO_OHLCV_MIN_GAP_MS - (Date.now() - lastGeckoOhlcvAt);
        if (gapLeft > 0) {
          await sleepAbortable(gapLeft, isAborted);
          if (isAborted?.()) throw new Error('عملیات توسط کاربر لغو شد.');
        }

        lastGeckoOhlcvAt = Date.now();
        recordGeckoRequest();

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: 'application/json;version=20230302',
              'User-Agent': 'ETHLab-ChartClient/2.0',
            },
          });

          if (response.status === 429) {
            const retryAfterSec = Number(response.headers.get('retry-after')) || 0;
            const waitMs = noteGeckoRateLimit(retryAfterSec, attempt);
            if (attempt < maxRetries) {
              options?.onCooldownWait?.(Math.max(1, Math.ceil(waitMs / 1000)));
              await sleepAbortable(waitMs, isAborted);
              continue;
            }
            throw new Error('محدودیت موقت سرویس دیتای DEX (HTTP 429) — لطفاً چند ثانیه بعد دوباره تلاش کنید.');
          }

          if (response.status >= 400 && response.status < 500) {
            const clientErr = new Error(
              response.status === 404
                ? 'دیتای تاریخی کندل برای این استخر در سرویس DEX ثبت نشده است (HTTP 404).'
                : `HTTP ${response.status}`
            ) as Error & { noRetry?: boolean };
            clientErr.noRetry = true;
            throw clientErr;
          }

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }

          return (await response.json()) as T;
        } catch (err) {
          lastErr = err;
          if (
            err instanceof Error &&
            (err.message.includes('HTTP 429') || (err as Error & { noRetry?: boolean }).noRetry)
          ) {
            throw err;
          }
          if (attempt < maxRetries && !isAborted?.()) {
            await sleepAbortable(1000 * (attempt + 1), isAborted);
          }
        } finally {
          clearTimeout(timer);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('خطا در دریافت دیتای کندل DEX');
    } finally {
      geckoOhlcvActiveCount = Math.max(0, geckoOhlcvActiveCount - 1);
    }
  };

  // Serialize OHLCV requests through the global queue so concurrent chart/backtest calls never collide
  const nextPromise = geckoOhlcvChain.then(runAttempt, runAttempt);
  geckoOhlcvChain = nextPromise.then(
    () => undefined,
    () => undefined
  );
  return nextPromise;
}

function normalizeTimestampToSec(rawTs: number): number {
  if (rawTs > 1e14) return Math.floor(rawTs / 1_000_000);
  if (rawTs > 1e11) return Math.floor(rawTs / 1_000);
  return Math.floor(rawTs);
}

function parseKlineRow(row: unknown[]): Candle {
  return {
    time: normalizeTimestampToSec(Number(row[0])),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  };
}

function splitCexSymbol(symbol: string): { baseSymbol: string; quoteSymbol: string } | null {
  for (const quote of KNOWN_QUOTE_ASSETS) {
    if (symbol.endsWith(quote) && symbol.length > quote.length) {
      return {
        baseSymbol: symbol.slice(0, symbol.length - quote.length),
        quoteSymbol: quote,
      };
    }
  }
  return null;
}

// ---------------- Unified CEX Catalog (Binance Vision + MEXC) ----------------

async function getCexCatalog(forceFresh = false): Promise<Map<string, CexCatalogEntry>> {
  const now = Date.now();
  const maxAge = forceFresh ? 45_000 : 5 * 60_000;
  if (cexCatalogCache && now - cexCatalogCache.updatedAt < maxAge) {
    return cexCatalogCache.bySymbol;
  }
  if (cexCatalogInFlight) return cexCatalogInFlight;

  cexCatalogInFlight = (async () => {
    const bySymbol = new Map<string, CexCatalogEntry>();

    const [binanceRes, mexcRes] = await Promise.allSettled([
      fetchJsonWithRetry<RawTicker24h[]>(`${BINANCE_VISION_API}/api/v3/ticker/24hr`, 10_000, 1),
      fetchJsonWithRetry<RawTicker24h[]>(`${MEXC_BASE}/api/v3/ticker/24hr`, 10_000, 1),
    ]);

    if (binanceRes.status === 'fulfilled' && Array.isArray(binanceRes.value)) {
      for (const item of binanceRes.value) {
        if (!item.symbol || !SYMBOL_REGEX.test(item.symbol)) continue;
        const lastPrice = Number(item.lastPrice);
        const quoteVolume = Number(item.quoteVolume);
        if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
        const parts = splitCexSymbol(item.symbol);
        if (!parts) continue;
        bySymbol.set(item.symbol, {
          symbol: item.symbol,
          baseSymbol: parts.baseSymbol,
          quoteSymbol: parts.quoteSymbol,
          baseName: KNOWN_COIN_NAMES[parts.baseSymbol],
          cexSources: ['binance'],
          lastPrice,
          priceChangePercent: Number(item.priceChangePercent) || 0,
          quoteVolume: Number.isFinite(quoteVolume) ? quoteVolume : 0,
        });
      }
    }

    if (mexcRes.status === 'fulfilled' && Array.isArray(mexcRes.value)) {
      for (const item of mexcRes.value) {
        if (!item.symbol || !SYMBOL_REGEX.test(item.symbol)) continue;
        const lastPrice = Number(item.lastPrice);
        const quoteVolume = Number(item.quoteVolume);
        if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
        const parts = splitCexSymbol(item.symbol);
        if (!parts) continue;

        const existing = bySymbol.get(item.symbol);
        if (existing) {
          if (!existing.cexSources.includes('mexc')) {
            existing.cexSources.push('mexc');
          }
          if (existing.quoteVolume === 0 && Number.isFinite(quoteVolume)) {
            existing.quoteVolume = quoteVolume;
          }
        } else {
          bySymbol.set(item.symbol, {
            symbol: item.symbol,
            baseSymbol: parts.baseSymbol,
            quoteSymbol: parts.quoteSymbol,
            baseName: KNOWN_COIN_NAMES[parts.baseSymbol],
            cexSources: ['mexc'],
            lastPrice,
            // MEXC returns decimal ratio (e.g. 0.0132 = 1.32%)
            priceChangePercent: (Number(item.priceChangePercent) || 0) * 100,
            quoteVolume: Number.isFinite(quoteVolume) ? quoteVolume : 0,
          });
        }
      }
    }

    if (bySymbol.size > 0) {
      cexCatalogCache = {
        updatedAt: Date.now(),
        entries: Array.from(bySymbol.values()),
        bySymbol,
      };
    }
    return cexCatalogCache?.bySymbol ?? bySymbol;
  })().finally(() => {
    cexCatalogInFlight = null;
  });

  return cexCatalogInFlight;
}

function catalogEntryToMarketPair(entry: CexCatalogEntry): MarketPair {
  return {
    id: `cex:${entry.symbol}`,
    marketType: 'cex',
    displayPair: `${entry.baseSymbol} / ${entry.quoteSymbol}`,
    baseSymbol: entry.baseSymbol,
    quoteSymbol: entry.quoteSymbol,
    baseName: entry.baseName,
    symbol: entry.symbol,
    cexSources: entry.cexSources,
    priceUsd: entry.quoteSymbol === 'USDT' || entry.quoteSymbol === 'USDC' || entry.quoteSymbol === 'FDUSD'
      ? entry.lastPrice
      : entry.lastPrice,
    priceChange24h: entry.priceChangePercent,
    volume24hUsd: entry.quoteVolume,
  };
}

const GECKO_NETWORK_TO_CHAIN: Record<string, string> = Object.fromEntries(
  Object.entries(DEX_CHAIN_TO_GECKO).map(([chainId, meta]) => [meta.geckoNetwork, chainId])
);

interface DexScreenerPair {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  labels?: string[];
  pairCreatedAt?: number;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceNative?: string;
  txns?: { m5?: { buys?: number; sells?: number } };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity?: { usd?: number };
}

interface GeckoPoolItem {
  id: string;
  attributes?: {
    address?: string;
    name?: string;
    pool_created_at?: string;
    base_token_price_usd?: string;
    reserve_in_usd?: string;
    volume_usd?: { m5?: string; m15?: string; m30?: string; h1?: string; h6?: string; h24?: string };
    price_change_percentage?: { m5?: string; h1?: string; h6?: string; h24?: string };
    transactions?: { m5?: { buys?: number; sells?: number } };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

interface GeckoIncludedItem {
  id: string;
  type: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
  };
}

interface GeckoPoolResponse {
  data?: GeckoPoolItem[];
  included?: GeckoIncludedItem[];
}

function formatDexName(dexId: string, labels?: string[]): string {
  const pretty = dexId
    .split(/[-_]/g)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  const version = labels?.find((l) => /^v\d/i.test(l));
  return version && !pretty.toLowerCase().includes(version.toLowerCase()) ? `${pretty} ${version}` : pretty;
}

function inferProtocolFeeTier(
  dexId: string,
  labels?: string[]
): { pct: number | null; source: 'protocol' | 'unknown' } {
  const id = (dexId || '').toLowerCase();
  const labelStr = (labels ?? []).join(' ').toLowerCase();

  // Fixed-fee V2 / CPMM protocols
  if (id.includes('uniswap') && (id.includes('v2') || labelStr.includes('v2'))) {
    return { pct: 0.3, source: 'protocol' };
  }
  if (id.includes('sushiswap') && !id.includes('v3') && !labelStr.includes('v3')) {
    return { pct: 0.3, source: 'protocol' };
  }
  if (id.includes('quickswap') && (id.includes('v2') || labelStr.includes('v2'))) {
    return { pct: 0.3, source: 'protocol' };
  }
  if (id.includes('pancakeswap') && (id.includes('v2') || labelStr.includes('v2'))) {
    return { pct: 0.25, source: 'protocol' };
  }
  if (id === 'raydium' && !labelStr.includes('clmm')) {
    return { pct: 0.25, source: 'protocol' };
  }
  if (id.includes('raydium-cpmm') || id.includes('pumpswap') || id.includes('pump-fun')) {
    return { pct: 0.25, source: 'protocol' };
  }
  if ((id.includes('aerodrome') || id.includes('velodrome')) && !id.includes('slipstream')) {
    if (labelStr.includes('stable')) return { pct: 0.05, source: 'protocol' };
    return { pct: 0.3, source: 'protocol' };
  }
  if (id.includes('spookyswap') || id.includes('pangolin') || id.includes('camelot-v2')) {
    return { pct: 0.3, source: 'protocol' };
  }
  return { pct: null, source: 'unknown' };
}

function parseFeeTierFromPoolName(
  poolName: string,
  dexId: string
): { pct: number | null; source: 'exact' | 'protocol' | 'unknown' } {
  const match = poolName.match(/(\d+(?:\.\d+)?)\s*%/);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 20) {
      return { pct: parsed, source: 'exact' };
    }
  }
  return inferProtocolFeeTier(dexId);
}

function computePoolFees(
  vol: number | undefined,
  feeTierPct: number | null | undefined
): number | null {
  if (feeTierPct === null || feeTierPct === undefined || !Number.isFinite(feeTierPct)) return null;
  if (vol === undefined || !Number.isFinite(vol)) return null;
  return vol * (feeTierPct / 100);
}

function parseOptionalFinite(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function calcRateChangePct(currRate: number, prevRate: number): number | null {
  if (!Number.isFinite(currRate) || !Number.isFinite(prevRate)) return null;
  if (prevRate <= 0) {
    return currRate > 0 ? 999 : 0;
  }
  const pct = ((currRate - prevRate) / prevRate) * 100;
  if (!Number.isFinite(pct)) return null;
  return Math.max(-100, Math.min(9999, Math.round(pct * 10) / 10));
}

// Rolling in-memory 5m volume snapshots per pool (kept up to 75 minutes) for DexScreener-only fallback deltas
interface PoolFeeSnapshot {
  ts: number;
  vol5m: number;
}
const poolFeeSnapshotMap = new Map<string, PoolFeeSnapshot[]>();
const SNAPSHOT_MAX_AGE_MS = 75 * 60_000;
const SNAPSHOT_MAX_POOLS = 2500;

function recordPoolSnapshot(poolKey: string, vol5m: number | undefined): void {
  if (vol5m === undefined || !Number.isFinite(vol5m)) return;
  const now = Date.now();
  let list = poolFeeSnapshotMap.get(poolKey);
  if (!list) {
    if (poolFeeSnapshotMap.size >= SNAPSHOT_MAX_POOLS) {
      const oldestKey = poolFeeSnapshotMap.keys().next().value;
      if (oldestKey) poolFeeSnapshotMap.delete(oldestKey);
    }
    list = [];
    poolFeeSnapshotMap.set(poolKey, list);
  }
  // Avoid storing duplicates closer than 45s apart
  const last = list[list.length - 1];
  if (!last || now - last.ts >= 45_000) {
    list.push({ ts: now, vol5m });
  }
  // Prune entries older than 75 minutes
  while (list.length > 0 && now - list[0].ts > SNAPSHOT_MAX_AGE_MS) {
    list.shift();
  }
}

function getSnapshotDeltaPct(
  poolKey: string,
  currentVol5m: number | undefined,
  targetAgeMs: number,
  toleranceMs: number
): number | null {
  if (currentVol5m === undefined || !Number.isFinite(currentVol5m)) return null;
  const list = poolFeeSnapshotMap.get(poolKey);
  if (!list || list.length === 0) return null;
  const now = Date.now();
  let best: PoolFeeSnapshot | null = null;
  let bestDiff = Infinity;
  for (const snap of list) {
    const age = now - snap.ts;
    const diff = Math.abs(age - targetAgeMs);
    if (diff <= toleranceMs && diff < bestDiff) {
      bestDiff = diff;
      best = snap;
    }
  }
  if (!best) return null;
  return calcRateChangePct(currentVol5m, best.vol5m);
}

function computeFeeChangeMetrics(
  poolKey: string,
  vols: {
    m5?: number;
    m15?: number;
    m30?: number;
    h1?: number;
    h6?: number;
  }
): {
  feeChange10mPct: number | null;
  feeChange30mPct: number | null;
  feeChange1hPct: number | null;
} {
  recordPoolSnapshot(poolKey, vols.m5);

  // 10m fee change: exact (m5 vs prior 10m from m15) -> rolling 10m snapshot -> short-term rate (m5/5 vs prior 55m/55)
  let feeChange10mPct: number | null = null;
  if (vols.m5 !== undefined && vols.m15 !== undefined) {
    const currPerMin = vols.m5 / 5;
    const prev10mPerMin = Math.max(0, vols.m15 - vols.m5) / 10;
    feeChange10mPct = calcRateChangePct(currPerMin, prev10mPerMin);
  } else {
    feeChange10mPct = getSnapshotDeltaPct(poolKey, vols.m5, 10 * 60_000, 3 * 60_000);
    if (feeChange10mPct === null && vols.m5 !== undefined && vols.h1 !== undefined) {
      const currPerMin = vols.m5 / 5;
      const prev55mPerMin = Math.max(0, vols.h1 - vols.m5) / 55;
      feeChange10mPct = calcRateChangePct(currPerMin, prev55mPerMin);
    }
  }

  // 30m fee change: exact (m30 vs prior 30m from h1) -> rolling 30m snapshot -> 30m blended rate vs prior 5h baseline
  let feeChange30mPct: number | null = null;
  if (vols.m30 !== undefined && vols.h1 !== undefined) {
    const prev30m = Math.max(0, vols.h1 - vols.m30);
    feeChange30mPct = calcRateChangePct(vols.m30, prev30m);
  } else {
    feeChange30mPct = getSnapshotDeltaPct(poolKey, vols.m5, 30 * 60_000, 6 * 60_000);
    if (feeChange30mPct === null && vols.h1 !== undefined && vols.h6 !== undefined) {
      const m5 = vols.m5 ?? 0;
      const est30mPerMin = (m5 + Math.max(0, vols.h1 - m5) * (25 / 55)) / 30;
      const prev5hPerMin = Math.max(0, vols.h6 - vols.h1) / 300;
      feeChange30mPct = calcRateChangePct(est30mPerMin, prev5hPerMin);
    }
  }

  // 1h fee change: exact (h1 vs average hourly fees over prior 5h from h6) -> rolling 1h snapshot
  let feeChange1hPct: number | null = null;
  if (vols.h1 !== undefined && vols.h6 !== undefined) {
    const prev5hAvgPerHour = Math.max(0, vols.h6 - vols.h1) / 5;
    feeChange1hPct = calcRateChangePct(vols.h1, prev5hAvgPerHour);
  } else {
    feeChange1hPct = getSnapshotDeltaPct(poolKey, vols.m5, 60 * 60_000, 10 * 60_000);
  }

  return { feeChange10mPct, feeChange30mPct, feeChange1hPct };
}

function dexPairToMarketPair(p: DexScreenerPair): MarketPair | null {
  const chainId = (p.chainId ?? '').toLowerCase();
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
  if (!chainMeta || !p.pairAddress || !ADDRESS_REGEX.test(p.pairAddress)) return null;

  const baseSym = (p.baseToken?.symbol ?? '').trim() || 'TOKEN';
  const quoteSym = (p.quoteToken?.symbol ?? '').trim() || 'USD';
  // Drop spam tokens with absurdly long garbage symbols (e.g. 10KB spam tickers)
  if (baseSym.length > 32 || quoteSym.length > 32) return null;
  const priceUsd = Number(p.priceUsd);
  const vol24h = parseOptionalFinite(p.volume?.h24) ?? 0;
  const vol6h = parseOptionalFinite(p.volume?.h6);
  const vol1h = parseOptionalFinite(p.volume?.h1);
  const vol5m = parseOptionalFinite(p.volume?.m5) ?? 0;
  const liqUsd = Number(p.liquidity?.usd ?? 0);
  const change24h = Number(p.priceChange?.h24 ?? 0);
  const change5m = Number(p.priceChange?.m5);
  const tx5m = (Number(p.txns?.m5?.buys ?? 0) || 0) + (Number(p.txns?.m5?.sells ?? 0) || 0);
  const createdMs = typeof p.pairCreatedAt === 'number' && p.pairCreatedAt > 0 ? p.pairCreatedAt : undefined;

  const fee = inferProtocolFeeTier(p.dexId ?? '', p.labels);
  const poolKey = `${chainId}:${p.pairAddress.toLowerCase()}`;
  const feeChanges = computeFeeChangeMetrics(poolKey, {
    m5: vol5m,
    h1: vol1h,
    h6: vol6h,
  });

  return {
    id: `dex:${chainId}:${p.pairAddress}`,
    marketType: 'dex',
    displayPair: `${baseSym} / ${quoteSym}`,
    baseSymbol: baseSym,
    quoteSymbol: quoteSym,
    baseName: p.baseToken?.name || baseSym,
    chainId,
    chainLabel: chainMeta.label,
    dexId: p.dexId ?? 'dex',
    dexLabel: formatDexName(p.dexId ?? 'DEX', p.labels),
    pairAddress: p.pairAddress,
    baseAddress: p.baseToken?.address,
    quoteAddress: p.quoteToken?.address,
    priceUsd: Number.isFinite(priceUsd) ? priceUsd : undefined,
    priceChange5m: Number.isFinite(change5m) ? change5m : undefined,
    priceChange24h: Number.isFinite(change24h) ? change24h : undefined,
    volume24hUsd: vol24h,
    volume6hUsd: vol6h,
    volume1hUsd: vol1h,
    volume5mUsd: vol5m,
    liquidityUsd: Number.isFinite(liqUsd) ? liqUsd : 0,
    pairCreatedAt: createdMs,
    feeTierPct: fee.pct,
    feeTierSource: fee.source,
    fees5mUsd: computePoolFees(vol5m, fee.pct),
    fees30mUsd: null,
    fees1hUsd: computePoolFees(vol1h, fee.pct),
    fees24hUsd: computePoolFees(vol24h, fee.pct),
    feeChange10mPct: feeChanges.feeChange10mPct,
    feeChange30mPct: feeChanges.feeChange30mPct,
    feeChange1hPct: feeChanges.feeChange1hPct,
    txns5m: tx5m,
  };
}

function geckoPoolToMarketPair(
  item: GeckoPoolItem,
  includedMap: Map<string, GeckoIncludedItem>
): MarketPair | null {
  const attrs = item.attributes;
  const pairAddress = attrs?.address?.trim();
  if (!pairAddress || !ADDRESS_REGEX.test(pairAddress)) return null;

  // Extract gecko network cleanly by stripping `_${address}` suffix from item.id
  const suffix = `_${pairAddress}`;
  const geckoNet = item.id.endsWith(suffix)
    ? item.id.slice(0, item.id.length - suffix.length)
    : item.id.split('_')[0];
  const chainId = GECKO_NETWORK_TO_CHAIN[geckoNet];
  if (!chainId) return null;
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];

  const baseId = item.relationships?.base_token?.data?.id ?? '';
  const quoteId = item.relationships?.quote_token?.data?.id ?? '';
  const dexId = item.relationships?.dex?.data?.id ?? 'dex';

  const baseInc = includedMap.get(baseId);
  const quoteInc = includedMap.get(quoteId);
  const dexInc = includedMap.get(dexId);

  const rawPoolName = attrs?.name ?? '';
  const cleanNameParts = rawPoolName.replace(/\s+\d+(?:\.\d+)?%.*$/, '').split('/').map((s) => s.trim());
  const baseSym = baseInc?.attributes?.symbol || cleanNameParts[0] || 'TOKEN';
  const quoteSym = quoteInc?.attributes?.symbol || cleanNameParts[1] || 'USD';
  const baseName = baseInc?.attributes?.name || baseSym;
  const baseAddress = baseInc?.attributes?.address || (baseId.startsWith(`${geckoNet}_`) ? baseId.slice(geckoNet.length + 1) : undefined);
  const quoteAddress = quoteInc?.attributes?.address || (quoteId.startsWith(`${geckoNet}_`) ? quoteId.slice(geckoNet.length + 1) : undefined);

  const priceUsd = Number(attrs?.base_token_price_usd);
  const vol24h = parseOptionalFinite(attrs?.volume_usd?.h24) ?? 0;
  const vol6h = parseOptionalFinite(attrs?.volume_usd?.h6);
  const vol1h = parseOptionalFinite(attrs?.volume_usd?.h1);
  const vol30m = parseOptionalFinite(attrs?.volume_usd?.m30);
  const vol15m = parseOptionalFinite(attrs?.volume_usd?.m15);
  const vol5m = parseOptionalFinite(attrs?.volume_usd?.m5) ?? 0;
  const liqUsd = Number(attrs?.reserve_in_usd ?? 0);
  const change24h = Number(attrs?.price_change_percentage?.h24);
  const change5m = Number(attrs?.price_change_percentage?.m5);
  const tx5m = (Number(attrs?.transactions?.m5?.buys ?? 0) || 0) + (Number(attrs?.transactions?.m5?.sells ?? 0) || 0);
  const createdMs = attrs?.pool_created_at ? Date.parse(attrs.pool_created_at) : NaN;

  const fee = parseFeeTierFromPoolName(rawPoolName, dexId);
  const poolKey = `${chainId}:${pairAddress.toLowerCase()}`;
  const feeChanges = computeFeeChangeMetrics(poolKey, {
    m5: vol5m,
    m15: vol15m,
    m30: vol30m,
    h1: vol1h,
    h6: vol6h,
  });

  return {
    id: `dex:${chainId}:${pairAddress}`,
    marketType: 'dex',
    displayPair: `${baseSym} / ${quoteSym}`,
    baseSymbol: baseSym,
    quoteSymbol: quoteSym,
    baseName,
    chainId,
    chainLabel: chainMeta.label,
    dexId,
    dexLabel: dexInc?.attributes?.name || formatDexName(dexId),
    pairAddress,
    baseAddress,
    quoteAddress,
    priceUsd: Number.isFinite(priceUsd) ? priceUsd : undefined,
    priceChange5m: Number.isFinite(change5m) ? change5m : undefined,
    priceChange24h: Number.isFinite(change24h) ? change24h : undefined,
    volume24hUsd: vol24h,
    volume6hUsd: vol6h,
    volume1hUsd: vol1h,
    volume30mUsd: vol30m,
    volume15mUsd: vol15m,
    volume5mUsd: vol5m,
    liquidityUsd: Number.isFinite(liqUsd) ? liqUsd : 0,
    pairCreatedAt: Number.isFinite(createdMs) && createdMs > 0 ? createdMs : undefined,
    feeTierPct: fee.pct,
    feeTierSource: fee.source,
    fees5mUsd: computePoolFees(vol5m, fee.pct),
    fees30mUsd: computePoolFees(vol30m, fee.pct),
    fees1hUsd: computePoolFees(vol1h, fee.pct),
    fees24hUsd: computePoolFees(vol24h, fee.pct),
    feeChange10mPct: feeChanges.feeChange10mPct,
    feeChange30mPct: feeChanges.feeChange30mPct,
    feeChange1hPct: feeChanges.feeChange1hPct,
    txns5m: tx5m,
  };
}

function mergeDexPoolRecords(primary: MarketPair, secondary: MarketPair): MarketPair {
  // Prefer exact fee tier over protocol inference over unknown
  const rankFee = (s?: MarketPair['feeTierSource']) => (s === 'exact' ? 3 : s === 'protocol' ? 2 : 1);
  const useSecondaryFee = rankFee(secondary.feeTierSource) > rankFee(primary.feeTierSource);
  const feeTierPct = useSecondaryFee ? secondary.feeTierPct : primary.feeTierPct;
  const feeTierSource = useSecondaryFee ? secondary.feeTierSource : primary.feeTierSource;

  const vol5m =
    primary.volume5mUsd !== undefined && secondary.volume5mUsd !== undefined
      ? Math.max(primary.volume5mUsd, secondary.volume5mUsd)
      : primary.volume5mUsd ?? secondary.volume5mUsd;
  const vol15m = primary.volume15mUsd ?? secondary.volume15mUsd;
  const vol30m = primary.volume30mUsd ?? secondary.volume30mUsd;
  const vol1h =
    primary.volume1hUsd !== undefined && secondary.volume1hUsd !== undefined
      ? Math.max(primary.volume1hUsd, secondary.volume1hUsd)
      : primary.volume1hUsd ?? secondary.volume1hUsd;
  const vol6h =
    primary.volume6hUsd !== undefined && secondary.volume6hUsd !== undefined
      ? Math.max(primary.volume6hUsd, secondary.volume6hUsd)
      : primary.volume6hUsd ?? secondary.volume6hUsd;
  const vol24h = Math.max(primary.volume24hUsd ?? 0, secondary.volume24hUsd ?? 0);
  const liqUsd = Math.max(primary.liquidityUsd ?? 0, secondary.liquidityUsd ?? 0);
  const txns5m =
    primary.txns5m !== undefined && secondary.txns5m !== undefined
      ? Math.max(primary.txns5m, secondary.txns5m)
      : primary.txns5m ?? secondary.txns5m;
  const pairCreatedAt = primary.pairCreatedAt ?? secondary.pairCreatedAt;

  // Preserve internally consistent provider-level fee change percentages
  // (GeckoTerminal provides m15/m30 so secondary often carries exact 10m/30m ratios)
  const feeChange10mPct =
    secondary.volume15mUsd !== undefined
      ? secondary.feeChange10mPct ?? primary.feeChange10mPct ?? null
      : primary.feeChange10mPct ?? secondary.feeChange10mPct ?? null;
  const feeChange30mPct =
    secondary.volume30mUsd !== undefined
      ? secondary.feeChange30mPct ?? primary.feeChange30mPct ?? null
      : primary.feeChange30mPct ?? secondary.feeChange30mPct ?? null;
  const feeChange1hPct = primary.feeChange1hPct ?? secondary.feeChange1hPct ?? null;

  const primaryMissingSym = primary.baseSymbol === 'TOKEN' || primary.quoteSymbol === 'USD';
  const secondaryHasSym = secondary.baseSymbol !== 'TOKEN' && secondary.quoteSymbol !== 'USD';
  const useSecondaryIdentity = primaryMissingSym && secondaryHasSym;

  const baseSymbol = useSecondaryIdentity ? secondary.baseSymbol : primary.baseSymbol;
  const quoteSymbol = useSecondaryIdentity ? secondary.quoteSymbol : primary.quoteSymbol;
  const displayPair = useSecondaryIdentity ? secondary.displayPair : primary.displayPair;
  const baseName = useSecondaryIdentity
    ? secondary.baseName
    : primary.baseName && primary.baseName !== primary.baseSymbol
    ? primary.baseName
    : secondary.baseName;

  return {
    ...primary,
    displayPair,
    baseSymbol,
    quoteSymbol,
    baseName,
    baseAddress: useSecondaryIdentity
      ? secondary.baseAddress || primary.baseAddress
      : primary.baseAddress || secondary.baseAddress,
    quoteAddress: useSecondaryIdentity
      ? secondary.quoteAddress || primary.quoteAddress
      : primary.quoteAddress || secondary.quoteAddress,
    dexLabel: secondary.dexLabel && secondary.dexLabel.length > (primary.dexLabel?.length ?? 0)
      ? secondary.dexLabel
      : primary.dexLabel,
    priceUsd: primary.priceUsd ?? secondary.priceUsd,
    priceChange5m: primary.priceChange5m ?? secondary.priceChange5m,
    priceChange24h: primary.priceChange24h ?? secondary.priceChange24h,
    volume5mUsd: vol5m,
    volume15mUsd: vol15m,
    volume30mUsd: vol30m,
    volume1hUsd: vol1h,
    volume6hUsd: vol6h,
    volume24hUsd: vol24h,
    volume7dUsd:
      primary.volume7dUsd !== undefined && secondary.volume7dUsd !== undefined
        ? Math.max(primary.volume7dUsd, secondary.volume7dUsd)
        : primary.volume7dUsd ?? secondary.volume7dUsd,
    volume30dUsd:
      primary.volume30dUsd !== undefined && secondary.volume30dUsd !== undefined
        ? Math.max(primary.volume30dUsd, secondary.volume30dUsd)
        : primary.volume30dUsd ?? secondary.volume30dUsd,
    txns24h:
      primary.txns24h !== undefined && secondary.txns24h !== undefined
        ? Math.max(primary.txns24h, secondary.txns24h)
        : primary.txns24h ?? secondary.txns24h,
    liquidityUsd: liqUsd,
    txns5m,
    pairCreatedAt,
    feeTierPct,
    feeTierSource,
    fees5mUsd: computePoolFees(vol5m, feeTierPct),
    fees30mUsd: computePoolFees(vol30m, feeTierPct),
    fees1hUsd: computePoolFees(vol1h, feeTierPct),
    fees24hUsd: computePoolFees(vol24h, feeTierPct),
    feeChange10mPct,
    feeChange30mPct,
    feeChange1hPct,
  };
}

const geckoSearchCache = new Map<string, { updatedAt: number; pools: MarketPair[] }>();
let trendingDexCache: { updatedAt: number; pools: MarketPair[] } | null = null;

async function fetchGeckoPools(url: string): Promise<MarketPair[]> {
  try {
    const payload = await fetchGeckoBackgroundJson<GeckoPoolResponse>(url, 7000);
    if (!payload) return [];
    const incMap = new Map<string, GeckoIncludedItem>();
    if (Array.isArray(payload.included)) {
      for (const inc of payload.included) incMap.set(inc.id, inc);
    }
    const out: MarketPair[] = [];
    if (Array.isArray(payload.data)) {
      for (const item of payload.data) {
        const mapped = geckoPoolToMarketPair(item, incMap);
        if (mapped) out.push(mapped);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function getTrendingDexPools(forceFresh = false): Promise<MarketPair[]> {
  const now = Date.now();
  const ttl = forceFresh ? 45_000 : 120_000;
  if (trendingDexCache && now - trendingDexCache.updatedAt < ttl) {
    return trendingDexCache.pools;
  }
  const pools = await fetchGeckoPools(
    `${GECKOTERMINAL_API}/networks/trending_pools?include=base_token,quote_token,dex&page=1`
  );
  if (pools.length > 0) {
    trendingDexCache = { updatedAt: now, pools };
  }
  return trendingDexCache?.pools ?? pools;
}

async function searchGeckoPoolsCached(query: string, forceFresh = false): Promise<MarketPair[]> {
  const key = query.toLowerCase();
  const now = Date.now();
  const ttl = forceFresh ? 30_000 : 90_000;
  const cached = geckoSearchCache.get(key);
  if (cached && now - cached.updatedAt < ttl) {
    return cached.pools;
  }
  const pools = await fetchGeckoPools(
    `${GECKOTERMINAL_API}/search/pools?query=${encodeURIComponent(query)}&include=base_token,quote_token,dex&page=1`
  );
  if (pools.length > 0) {
    if (geckoSearchCache.size > 60) {
      const oldestKey = geckoSearchCache.keys().next().value;
      if (oldestKey) geckoSearchCache.delete(oldestKey);
    }
    geckoSearchCache.set(key, { updatedAt: now, pools });
  }
  return cached?.pools ?? pools;
}

const geckoNetworkPoolsCache = new Map<string, { updatedAt: number; pools: MarketPair[] }>();

async function fetchGeckoNetworkPoolsCached(
  chainId: string,
  geckoDexIds: string[] = [],
  forceFresh = false
): Promise<MarketPair[]> {
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
  if (!chainMeta) return [];

  const now = Date.now();
  const ttl = forceFresh ? 45_000 : 120_000;
  const cached = geckoNetworkPoolsCache.get(chainId);
  if (cached && now - cached.updatedAt < ttl) {
    return cached.pools;
  }

  const net = encodeURIComponent(chainMeta.geckoNetwork);
  // Conserve GeckoTerminal quota: chains already covered by DexPaprika only need 1 trending_pools call
  const urls = [
    `${GECKOTERMINAL_API}/networks/${net}/trending_pools?include=base_token,quote_token,dex&page=1`,
  ];
  if (!DEXPAPRIKA_SUPPORTED_NETWORKS.has(chainId)) {
    urls.push(`${GECKOTERMINAL_API}/networks/${net}/pools?include=base_token,quote_token,dex&page=1`);
    for (const dexId of geckoDexIds.slice(0, 2)) {
      urls.push(
        `${GECKOTERMINAL_API}/networks/${net}/dexes/${encodeURIComponent(dexId)}/pools?include=base_token,quote_token,dex&page=1`
      );
    }
  }

  const uniq = new Map<string, MarketPair>();
  for (let i = 0; i < urls.length; i += 2) {
    const slice = urls.slice(i, i + 2);
    const batches = await Promise.all(slice.map((u) => fetchGeckoPools(u)));
    for (const list of batches) {
      for (const p of list) {
        const key = `${p.chainId}:${(p.pairAddress ?? '').toLowerCase()}`;
        const existing = uniq.get(key);
        uniq.set(key, existing ? mergeDexPoolRecords(existing, p) : p);
      }
    }
  }

  const out = Array.from(uniq.values());
  if (out.length > 0) {
    if (geckoNetworkPoolsCache.size > 30) {
      const oldestKey = geckoNetworkPoolsCache.keys().next().value;
      if (oldestKey) geckoNetworkPoolsCache.delete(oldestKey);
    }
    geckoNetworkPoolsCache.set(chainId, { updatedAt: now, pools: out });
  }
  return out.length > 0 ? out : cached?.pools ?? [];
}

function isContractAddressQuery(q: string): boolean {
  if (/^0x[a-fA-F0-9]{30,66}$/.test(q)) return true;
  if (/^[1-9A-HJ-NP-Za-km-z]{32,48}$/.test(q) && !/^[A-Z0-9]+$/.test(q)) return true;
  return false;
}

// ---------------- DexPaprika Paginated Discovery & Batch Enrichment ----------------

interface DexPaprikaTokenInfo {
  id?: string;
  symbol?: string;
  name?: string;
}

interface DexPaprikaPoolItem {
  id?: string;
  dex_id?: string;
  dex_name?: string;
  chain?: string;
  volume_usd_24h?: number;
  volume_usd_7d?: number;
  volume_usd_30d?: number;
  created_at?: string;
  transactions_24h?: number;
  price_usd?: number;
  price_change_percentage_5m?: number;
  price_change_percentage_1h?: number;
  price_change_percentage_6h?: number;
  price_change_percentage_24h?: number;
  fee?: number | null;
  liquidity_usd?: number;
  tokens?: DexPaprikaTokenInfo[];
}

interface DexPaprikaSearchResponse {
  results?: DexPaprikaPoolItem[];
  has_next_page?: boolean;
  next_cursor?: string | null;
}

const STABLE_QUOTE_SYMBOLS = new Set([
  'USDT',
  'USDC',
  'DAI',
  'USDS',
  'USDE',
  'FDUSD',
  'BUSD',
  'PYUSD',
  'TUSD',
  'FRAX',
  'CRVUSD',
  'GHO',
]);

function dexPaprikaPoolToMarketPair(item: DexPaprikaPoolItem, fallbackNetwork: string): MarketPair | null {
  const pairAddress = (item.id ?? '').trim();
  const chainId = (item.chain ?? fallbackNetwork).toLowerCase();
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
  if (!chainMeta || !pairAddress || !ADDRESS_REGEX.test(pairAddress)) return null;

  const t0 = item.tokens?.[0];
  const t1 = item.tokens?.[1];
  let baseTok = t0;
  let quoteTok = t1;
  const s0 = (t0?.symbol ?? '').toUpperCase();
  const s1 = (t1?.symbol ?? '').toUpperCase();
  if (STABLE_QUOTE_SYMBOLS.has(s0) && !STABLE_QUOTE_SYMBOLS.has(s1) && s1.length > 0) {
    baseTok = t1;
    quoteTok = t0;
  }

  const baseSym = (baseTok?.symbol ?? '').trim() || 'TOKEN';
  const quoteSym = (quoteTok?.symbol ?? '').trim() || 'USD';
  if (baseSym.length > 32 || quoteSym.length > 32) return null;
  const baseName = (baseTok?.name ?? '').trim() || baseSym;
  const priceUsd = Number(item.price_usd);
  const vol24h = parseOptionalFinite(item.volume_usd_24h) ?? 0;
  const vol7d = parseOptionalFinite(item.volume_usd_7d);
  const vol30d = parseOptionalFinite(item.volume_usd_30d);
  const txns24h = parseOptionalFinite(item.transactions_24h);
  const liqUsd = parseOptionalFinite(item.liquidity_usd) ?? 0;
  const change24h = Number(item.price_change_percentage_24h);
  const change5m = Number(item.price_change_percentage_5m);
  const createdMs = item.created_at ? Date.parse(item.created_at) : NaN;

  let feePct: number | null = null;
  let feeSource: 'exact' | 'protocol' | 'unknown' = 'unknown';
  if (typeof item.fee === 'number' && Number.isFinite(item.fee) && item.fee > 0 && item.fee <= 20) {
    feePct = item.fee;
    feeSource = 'exact';
  } else {
    const inferred = inferProtocolFeeTier(item.dex_id ?? item.dex_name ?? '');
    feePct = inferred.pct;
    feeSource = inferred.source;
  }

  return {
    id: `dex:${chainId}:${pairAddress}`,
    marketType: 'dex',
    displayPair: `${baseSym} / ${quoteSym}`,
    baseSymbol: baseSym,
    quoteSymbol: quoteSym,
    baseName,
    chainId,
    chainLabel: chainMeta.label,
    dexId: item.dex_id ?? 'dex',
    dexLabel: item.dex_name || formatDexName(item.dex_id ?? 'DEX'),
    pairAddress,
    baseAddress: baseTok?.id,
    quoteAddress: quoteTok?.id,
    priceUsd: Number.isFinite(priceUsd) ? priceUsd : undefined,
    priceChange5m: Number.isFinite(change5m) ? change5m : undefined,
    priceChange24h: Number.isFinite(change24h) ? change24h : undefined,
    volume30dUsd: vol30d,
    volume7dUsd: vol7d,
    volume24hUsd: vol24h,
    txns24h,
    liquidityUsd: liqUsd,
    pairCreatedAt: Number.isFinite(createdMs) && createdMs > 0 ? createdMs : undefined,
    feeTierPct: feePct,
    feeTierSource: feeSource,
    fees5mUsd: null,
    fees30mUsd: null,
    fees1hUsd: null,
    fees24hUsd: computePoolFees(vol24h, feePct),
    feeChange10mPct: null,
    feeChange30mPct: null,
    feeChange1hPct: null,
  };
}

interface DexPaprikaPageResult {
  pools: MarketPair[];
  hasNextPage: boolean;
  nextCursor: string | null;
}

const dexPaprikaPageCache = new Map<string, { updatedAt: number; data: DexPaprikaPageResult }>();

async function fetchDexPaprikaPools(options: {
  network: string;
  tokenAddress?: string;
  cursor?: string;
  volumeMin?: number;
  volumeMax?: number;
  createdAfter?: string;
  orderBy?: 'volume_usd_24h' | 'volume_usd_7d' | 'volume_usd_30d' | 'txns_24h' | 'liquidity_usd' | 'created_at';
  detailed?: boolean;
  limit?: number;
  forceFresh?: boolean;
}): Promise<DexPaprikaPageResult> {
  const {
    network,
    tokenAddress,
    cursor,
    volumeMin,
    volumeMax,
    createdAfter,
    orderBy,
    detailed = true,
    forceFresh = false,
  } = options;
  const limit = Math.min(Math.max(options.limit ?? 100, 10), 100);
  if (!DEXPAPRIKA_SUPPORTED_NETWORKS.has(network)) {
    return { pools: [], hasNextPage: false, nextCursor: null };
  }
  if (tokenAddress && !ADDRESS_REGEX.test(tokenAddress)) {
    return { pools: [], hasNextPage: false, nextCursor: null };
  }
  if (cursor && !CURSOR_REGEX.test(cursor)) {
    return { pools: [], hasNextPage: false, nextCursor: null };
  }

  const cacheKey = `${network}:${tokenAddress ?? ''}:${cursor ?? ''}:${volumeMin ?? ''}:${volumeMax ?? ''}:${createdAfter ?? ''}:${orderBy ?? ''}:${detailed ? '1' : '0'}:${limit}`;
  const now = Date.now();
  const ttl = forceFresh ? 15_000 : 45_000;
  const cached = dexPaprikaPageCache.get(cacheKey);
  if (cached && now - cached.updatedAt < ttl) {
    return cached.data;
  }

  const params = new URLSearchParams({ limit: String(limit) });
  if (detailed) params.set('detailed', 'true');
  if (tokenAddress) params.set('token_address', tokenAddress);
  if (orderBy) params.set('order_by', orderBy);
  if (createdAfter) params.set('created_after', createdAfter);
  if (volumeMin !== undefined && Number.isFinite(volumeMin) && volumeMin > 0) {
    params.set('volume_usd_24h_min', String(volumeMin));
  }
  if (volumeMax !== undefined && Number.isFinite(volumeMax) && volumeMax > 0) {
    params.set('volume_usd_24h_max', String(volumeMax));
  }
  if (cursor && cursor.startsWith('volmax:')) {
    const volMaxNum = Number(cursor.slice('volmax:'.length));
    if (Number.isFinite(volMaxNum) && volMaxNum > 0) {
      params.set('volume_usd_24h_max', String(volMaxNum));
    }
  }

  try {
    const url = `${DEXPAPRIKA_API}/networks/${encodeURIComponent(network)}/pools/search?${params.toString()}`;
    const payload = await fetchJsonWithRetry<DexPaprikaSearchResponse>(url, 9000, 1);
    const out: MarketPair[] = [];
    let minVol = Infinity;
    if (Array.isArray(payload.results)) {
      for (const item of payload.results) {
        const v = Number(item.volume_usd_24h);
        if (Number.isFinite(v) && v >= 0 && v < minVol) minVol = v;
        const mapped = dexPaprikaPoolToMarketPair(item, network);
        if (mapped) out.push(mapped);
      }
    }

    // Keyset pagination by descending 24h volume (works keyless across thousands of pools)
    let nextCursor: string | null = null;
    if (
      Array.isArray(payload.results) &&
      payload.results.length >= limit &&
      Number.isFinite(minVol) &&
      minVol > 10
    ) {
      const nextMax = Math.max(0.01, minVol * 0.99999);
      nextCursor = `volmax:${nextMax.toFixed(4)}`;
    }

    const data: DexPaprikaPageResult = {
      pools: out,
      hasNextPage: Boolean(nextCursor),
      nextCursor,
    };
    if (out.length > 0) {
      if (dexPaprikaPageCache.size > 160) {
        const oldestKey = dexPaprikaPageCache.keys().next().value;
        if (oldestKey) dexPaprikaPageCache.delete(oldestKey);
      }
      dexPaprikaPageCache.set(cacheKey, { updatedAt: now, data });
    }
    return data;
  } catch {
    return { pools: [], hasNextPage: false, nextCursor: null };
  }
}

const VOLUME_BRACKETS_1000: { min?: number; max?: number }[] = [
  { min: 1_500_000 },
  { min: 450_000, max: 1_500_000 },
  { min: 160_000, max: 450_000 },
  { min: 65_000, max: 160_000 },
  { min: 28_000, max: 65_000 },
  { min: 12_000, max: 28_000 },
  { min: 5_500, max: 12_000 },
  { min: 2_500, max: 5_500 },
  { min: 1_000, max: 2_500 },
  { min: 350, max: 1_000 },
  { min: 100, max: 350 },
  { min: 15, max: 100 },
];

async function fetchDexPaprika1000Pools(
  network: string,
  forceFresh = false
): Promise<{ pools: MarketPair[]; nextCursor: string | null }> {
  if (!DEXPAPRIKA_SUPPORTED_NETWORKS.has(network)) {
    return { pools: [], nextCursor: null };
  }
  // Fire 12 parallel lightweight volume brackets (~1.0s total) for ~1,000–1,200 real pools on the network
  const pages = await Promise.all(
    VOLUME_BRACKETS_1000.map((b) =>
      fetchDexPaprikaPools({
        network,
        volumeMin: b.min,
        volumeMax: b.max,
        detailed: false,
        limit: 100,
        forceFresh,
      })
    )
  );

  const uniq = new Map<string, MarketPair>();
  let lowestVol = Infinity;
  for (const page of pages) {
    for (const p of page.pools) {
      const k = (p.pairAddress ?? '').toLowerCase();
      if (!uniq.has(k)) uniq.set(k, p);
      const v = p.volume24hUsd ?? 0;
      if (v > 0 && v < lowestVol) lowestVol = v;
    }
  }

  const nextCursor =
    Number.isFinite(lowestVol) && lowestVol > 10
      ? `volmax:${Math.max(0.01, lowestVol * 0.99999).toFixed(4)}`
      : null;

  return { pools: Array.from(uniq.values()), nextCursor };
}

// ---------------- On-Chain EVM RPC Batch fee() Reader (Zero Rate Limit) ----------------

const EVM_PUBLIC_RPC: Record<string, string> = {
  ethereum: 'https://ethereum-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
  arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
  bsc: 'https://bsc-rpc.publicnode.com',
  optimism: 'https://optimism-rpc.publicnode.com',
  polygon: 'https://polygon-bor-rpc.publicnode.com',
  avalanche: 'https://avalanche-c-chain-rpc.publicnode.com',
  fantom: 'https://fantom-rpc.publicnode.com',
  linea: 'https://linea-rpc.publicnode.com',
  scroll: 'https://scroll-rpc.publicnode.com',
  mantle: 'https://mantle-rpc.publicnode.com',
  sonic: 'https://sonic-rpc.publicnode.com',
  robinhood: 'https://rpc.mainnet.chain.robinhood.com',
  elysium: 'https://rpc.elysium.kinetiq.xyz',
};

// Pool fee tiers are immutable on-chain -> cache permanently in memory (bounded to 8,000 entries)
const onChainFeeCache = new Map<string, number | null>();
const EVM_ADDR_40_REGEX = /^0x[a-fA-F0-9]{40}$/;

async function enrichOnChainFeesEvm(
  mergedMap: Map<string, MarketPair>,
  chainId: string
): Promise<void> {
  const rpcUrl = EVM_PUBLIC_RPC[chainId];
  if (!rpcUrl) return;

  const needRpc: { key: string; address: string }[] = [];
  for (const [key, pool] of mergedMap.entries()) {
    if (pool.chainId !== chainId || !pool.pairAddress) continue;
    if (pool.feeTierPct !== null && pool.feeTierPct !== undefined && pool.feeTierSource === 'exact') {
      continue;
    }
    if (!EVM_ADDR_40_REGEX.test(pool.pairAddress)) continue;

    const cached = onChainFeeCache.get(key);
    if (cached !== undefined) {
      if (cached !== null) {
        applyExactFeeTier(mergedMap, key, cached);
      }
      continue;
    }
    needRpc.push({ key, address: pool.pairAddress });
  }

  if (needRpc.length === 0) return;

  // Send JSON-RPC batch eth_call for fee() (selector 0xddca3f43) in chunks of 80 with concurrency 6
  const CHUNK_SIZE = 80;
  const chunks: { key: string; address: string }[][] = [];
  for (let i = 0; i < needRpc.length; i += CHUNK_SIZE) {
    chunks.push(needRpc.slice(i, i + CHUNK_SIZE));
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      const body = chunk.map((item, idx) => ({
        jsonrpc: '2.0',
        id: idx,
        method: 'eth_call',
        params: [{ to: item.address, data: '0xddca3f43' }, 'latest'],
      }));
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const results = (await res.json()) as { id?: number; result?: string }[];
        if (!Array.isArray(results)) continue;

        for (const item of results) {
          const idx = typeof item.id === 'number' ? item.id : -1;
          const target = chunk[idx];
          if (!target) continue;

          let parsedPct: number | null = null;
          if (typeof item.result === 'string' && item.result.startsWith('0x') && item.result.length >= 66) {
            const big = BigInt(item.result.slice(0, 66));
            if (big > 0n && big <= 200_000n) {
              // Uniswap V3 / Pancake V3 / Sushi V3 / Aerodrome Slipstream / Algebra (1e6 = 100%)
              parsedPct = Number(big) / 10_000;
            } else if (big >= 100_000n && big <= 200_000_000n) {
              // Curve pool fee() (1e10 = 100%, e.g. 4000000 = 0.04%)
              const candidate = Number(big) / 1e8;
              if (candidate >= 0.001 && candidate <= 2) parsedPct = candidate;
            }
          }

          if (onChainFeeCache.size > 8000) {
            const firstKey = onChainFeeCache.keys().next().value;
            if (firstKey) onChainFeeCache.delete(firstKey);
          }
          onChainFeeCache.set(target.key, parsedPct);
          if (parsedPct !== null) {
            applyExactFeeTier(mergedMap, target.key, parsedPct);
          }
        }
      } catch {
        // tolerate transient RPC batch timeout
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(6, chunks.length) }, () => worker()));
}

function applyExactFeeTier(mergedMap: Map<string, MarketPair>, key: string, feePct: number): void {
  const pool = mergedMap.get(key);
  if (!pool) return;
  mergedMap.set(key, {
    ...pool,
    feeTierPct: feePct,
    feeTierSource: 'exact',
    fees5mUsd: computePoolFees(pool.volume5mUsd, feePct),
    fees30mUsd: computePoolFees(pool.volume30mUsd, feePct),
    fees1hUsd: computePoolFees(pool.volume1hUsd, feePct),
    fees24hUsd: computePoolFees(pool.volume24hUsd, feePct),
  });
}

async function fetchDexScreenerTokenPairs(chainId: string, tokenAddress: string): Promise<MarketPair[]> {
  if (!DEX_CHAIN_TO_GECKO[chainId] || !ADDRESS_REGEX.test(tokenAddress)) return [];
  try {
    const url = `${DEXSCREENER_API}/token-pairs/v1/${encodeURIComponent(chainId)}/${encodeURIComponent(tokenAddress)}`;
    const payload = await fetchJsonWithRetry<DexScreenerPair[] | { pairs?: DexScreenerPair[] }>(url, 7000, 1);
    const list = Array.isArray(payload) ? payload : Array.isArray(payload?.pairs) ? payload.pairs : [];
    const out: MarketPair[] = [];
    for (const dp of list) {
      const mapped = dexPairToMarketPair(dp);
      if (mapped) out.push(mapped);
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchDexScreenerPairsBatch(chainId: string, addresses: string[]): Promise<MarketPair[]> {
  if (!DEX_CHAIN_TO_GECKO[chainId] || addresses.length === 0) return [];
  const clean = addresses.filter((a) => ADDRESS_REGEX.test(a)).slice(0, 30);
  if (clean.length === 0) return [];
  try {
    const url = `${DEXSCREENER_API}/latest/dex/pairs/${encodeURIComponent(chainId)}/${clean.map(encodeURIComponent).join(',')}`;
    const payload = await fetchJsonWithRetry<{ pairs?: DexScreenerPair[] }>(url, 7000, 1);
    const list = Array.isArray(payload?.pairs) ? payload.pairs : [];
    const out: MarketPair[] = [];
    for (const dp of list) {
      const mapped = dexPairToMarketPair(dp);
      if (mapped) out.push(mapped);
    }
    return out;
  } catch {
    return [];
  }
}

async function enrichDexPoolsMap(
  mergedMap: Map<string, MarketPair>,
  primaryChainId: string,
  maxGeckoBatches = 3,
  maxDexScreenerBatches = 35
): Promise<void> {
  const chainMeta = DEX_CHAIN_TO_GECKO[primaryChainId];
  if (!chainMeta) return;

  // Pick all pools on primaryChainId missing short-window volumes, symbols, or fee telemetry (sorted by 24h volume)
  const candidates = Array.from(mergedMap.values())
    .filter(
      (p) =>
        p.chainId === primaryChainId &&
        p.pairAddress &&
        (p.baseSymbol === 'TOKEN' ||
          p.volume5mUsd === undefined ||
          p.feeChange10mPct === null ||
          p.feeChange10mPct === undefined ||
          p.feeTierPct === null ||
          p.feeTierPct === undefined)
    )
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0));

  if (candidates.length === 0) return;

  // Both 42-char EVM/Solana AND 66-char Uniswap V4 pool IDs work in DexScreener & GeckoTerminal multi!
  const allAddrs = candidates.map((p) => p.pairAddress!);
  const dsChunks: string[][] = [];
  for (let i = 0; i < maxDexScreenerBatches; i++) {
    const chunk = allAddrs.slice(i * 30, (i + 1) * 30);
    if (chunk.length === 0) break;
    dsChunks.push(chunk);
  }

  // 1. Run DexScreener batch pairs with concurrency 10 (up to 1,050 pools in ~1.2s!)
  const runDexScreenerAll = async () => {
    let idx = 0;
    const out: MarketPair[] = [];
    const worker = async () => {
      while (idx < dsChunks.length) {
        const chunk = dsChunks[idx++];
        const batch = await fetchDexScreenerPairsBatch(primaryChainId, chunk);
        for (const p of batch) out.push(p);
      }
    };
    await Promise.all(Array.from({ length: Math.min(10, dsChunks.length) }, () => worker()));
    return out;
  };

  // 2. Run GeckoTerminal multi-pool batches (top 90–120 pools -> exact m15/m30 + V3/V4 fee tiers)
  const runGeckoBatches = async () => {
    const out: MarketPair[] = [];
    for (let i = 0; i < maxGeckoBatches; i++) {
      const chunk = allAddrs.slice(i * 30, (i + 1) * 30);
      if (chunk.length === 0) break;
      const multiUrl = `${GECKOTERMINAL_API}/networks/${encodeURIComponent(chainMeta.geckoNetwork)}/pools/multi/${chunk.map(encodeURIComponent).join(',')}?include=base_token,quote_token,dex`;
      const batch = await fetchGeckoPools(multiUrl);
      for (const p of batch) out.push(p);
    }
    return out;
  };

  // Run DexScreener + GeckoTerminal in parallel, merge results, then resolve remaining exact fees on-chain via RPC!
  const [dsEnriched, geckoEnriched] = await Promise.all([runDexScreenerAll(), runGeckoBatches()]);

  for (const ep of dsEnriched) {
    const normKey = `${ep.chainId}:${(ep.pairAddress ?? '').toLowerCase()}`;
    const existing = mergedMap.get(normKey);
    if (existing) mergedMap.set(normKey, mergeDexPoolRecords(existing, ep));
  }
  for (const ep of geckoEnriched) {
    const normKey = `${ep.chainId}:${(ep.pairAddress ?? '').toLowerCase()}`;
    const existing = mergedMap.get(normKey);
    if (existing) mergedMap.set(normKey, mergeDexPoolRecords(existing, ep));
  }

  // 3. On-chain EVM RPC batch fee() call -> fills exact feeTierPct & recomputes 5m/1h/24h fees across ALL pools!
  await enrichOnChainFeesEvm(mergedMap, primaryChainId);
}

// ---------------- Pure-Node ZIP Extractor & Monthly Bulk Archive Loader ----------------

function extractSingleFileFromZip(buf: Buffer): Buffer {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Invalid ZIP header');
  }

  let compMethod = buf.readUInt16LE(8);
  let compSize = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  const dataOffset = 30 + nameLen + extraLen;

  if (compSize === 0) {
    const searchStart = Math.max(0, buf.length - 65557);
    let eocdPos = -1;
    for (let i = buf.length - 22; i >= searchStart; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos !== -1) {
      const cdOffset = buf.readUInt32LE(eocdPos + 16);
      if (cdOffset + 46 <= buf.length && buf.readUInt32LE(cdOffset) === 0x02014b50) {
        compMethod = buf.readUInt16LE(cdOffset + 10);
        compSize = buf.readUInt32LE(cdOffset + 20);
      }
    }
  }

  const compressed =
    compSize > 0 && dataOffset + compSize <= buf.length
      ? buf.subarray(dataOffset, dataOffset + compSize)
      : buf.subarray(dataOffset);

  if (compMethod === 0) return compressed;
  if (compMethod === 8) return zlib.inflateRawSync(compressed);
  throw new Error(`Unsupported ZIP compression method ${compMethod}`);
}

function parseCsvToFloat64(csvBuffer: Buffer): Float64Array {
  const text = csvBuffer.toString('utf8');
  const lines = text.split('\n');
  const out = new Float64Array(lines.length * FLOATS_PER_CANDLE);
  let written = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 15) continue;
    const c1 = line.indexOf(',');
    if (c1 === -1) continue;
    const c2 = line.indexOf(',', c1 + 1);
    const c3 = line.indexOf(',', c2 + 1);
    const c4 = line.indexOf(',', c3 + 1);
    const c5 = line.indexOf(',', c4 + 1);
    const c6 = line.indexOf(',', c5 + 1);
    if (c6 === -1) continue;

    const rawTs = Number(line.slice(0, c1));
    if (!Number.isFinite(rawTs)) continue;

    const o = Number(line.slice(c1 + 1, c2));
    const h = Number(line.slice(c2 + 1, c3));
    const l = Number(line.slice(c3 + 1, c4));
    const cl = Number(line.slice(c4 + 1, c5));
    const v = Number(line.slice(c5 + 1, c6));
    if (!Number.isFinite(cl)) continue;

    const off = written * FLOATS_PER_CANDLE;
    out[off] = normalizeTimestampToSec(rawTs);
    out[off + 1] = o;
    out[off + 2] = h;
    out[off + 3] = l;
    out[off + 4] = cl;
    out[off + 5] = v;
    written++;
  }

  return out.subarray(0, written * FLOATS_PER_CANDLE);
}

interface MonthSpec {
  year: number;
  month: number;
  ym: string;
  startMs: number;
  endMs: number;
  isCompletePastMonth: boolean;
}

function listMonthsInRange(startMs: number, endMs: number): MonthSpec[] {
  const now = new Date();
  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth() + 1;

  const s = new Date(startMs);
  let y = s.getUTCFullYear();
  let m = s.getUTCMonth() + 1;

  const e = new Date(endMs);
  const endY = e.getUTCFullYear();
  const endM = e.getUTCMonth() + 1;

  const list: MonthSpec[] = [];
  while (y < endY || (y === endY && m <= endM)) {
    const mStart = Date.UTC(y, m - 1, 1, 0, 0, 0);
    const mEnd = Date.UTC(y, m, 1, 0, 0, 0) - 1;
    const isCompletePastMonth = y < curY || (y === curY && m < curM);
    list.push({
      year: y,
      month: m,
      ym: `${y}-${String(m).padStart(2, '0')}`,
      startMs: mStart,
      endMs: mEnd,
      isCompletePastMonth,
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return list;
}

function getMonthCacheFile(symbol: string, interval: string, ym: string): string {
  return safeCachePath(MONTHS_CACHE_DIR, `${symbol}_${interval}_${ym}.f64`);
}

function readFloat64File(filePath: string): Float64Array | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath);
    if (raw.byteLength < FLOATS_PER_CANDLE * 8 || raw.byteLength % (FLOATS_PER_CANDLE * 8) !== 0) {
      return null;
    }
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    return new Float64Array(copy.buffer);
  } catch {
    return null;
  }
}

function writeFloat64File(filePath: string, arr: Float64Array): void {
  const nodeBuf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  fs.writeFileSync(filePath, nodeBuf);
}

async function fetchRangeViaRest(
  symbol: string,
  cfg: IntervalMeta,
  rangeStartMs: number,
  rangeEndMs: number,
  isAborted: () => boolean
): Promise<Float64Array> {
  const batchLimit = 1000;
  const spanMs = batchLimit * cfg.ms;
  const windows: { startMs: number; endMs: number }[] = [];

  let cursor = rangeStartMs;
  while (cursor <= rangeEndMs) {
    const wEnd = Math.min(rangeEndMs, cursor + spanMs - 1);
    windows.push({ startMs: Math.floor(cursor), endMs: Math.floor(wEnd) });
    cursor = wEnd + 1;
  }

  const collected = new Map<number, Candle>();
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < windows.length && !isAborted()) {
      const w = windows[nextIdx++];
      const url = `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${cfg.binance}&startTime=${w.startMs}&endTime=${w.endMs}&limit=${batchLimit}`;
      try {
        const rows = await fetchJsonWithRetry<unknown[][]>(url, 10_000, 3);
        if (Array.isArray(rows)) {
          for (const r of rows) {
            const c = parseKlineRow(r);
            if (Number.isFinite(c.time) && Number.isFinite(c.close)) {
              collected.set(c.time, c);
            }
          }
        }
      } catch {
        // tolerate transient chunk error
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, windows.length)) }, () => worker()));

  const sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
  const out = new Float64Array(sorted.length * FLOATS_PER_CANDLE);
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const off = i * FLOATS_PER_CANDLE;
    out[off] = c.time;
    out[off + 1] = c.open;
    out[off + 2] = c.high;
    out[off + 3] = c.low;
    out[off + 4] = c.close;
    out[off + 5] = c.volume;
  }
  return out;
}

async function loadMonthBuffer(
  symbol: string,
  intervalKey: string,
  cfg: IntervalMeta,
  spec: MonthSpec,
  reqStartMs: number,
  reqEndMs: number,
  isAborted: () => boolean
): Promise<Float64Array> {
  const cacheFile = getMonthCacheFile(symbol, intervalKey, spec.ym);

  if (spec.isCompletePastMonth) {
    const cached = readFloat64File(cacheFile);
    if (cached && cached.length > 0) return cached;

    const zipUrl = `${BINANCE_VISION_ZIP}/${encodeURIComponent(symbol)}/${cfg.binance}/${encodeURIComponent(symbol)}-${cfg.binance}-${spec.ym}.zip`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const res = await fetch(zipUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'ETHLab-ArchiveLoader/1.0' },
      });
      clearTimeout(timer);

      if (res.ok) {
        const zipBuf = Buffer.from(await res.arrayBuffer());
        const csvBuf = extractSingleFileFromZip(zipBuf);
        const f64 = parseCsvToFloat64(csvBuf);
        if (f64.length > 0) {
          writeFloat64File(cacheFile, f64);
          return f64;
        }
      } else if (res.status === 404) {
        // Older than 65 days & 404 means this coin was not yet listed in that month
        const ageDays = (Date.now() - spec.endMs) / 86_400_000;
        if (ageDays > 65) {
          return new Float64Array(0);
        }
      }
    } catch {
      // fall through to REST fallback below
    }
  }

  const effectiveStart = Math.max(spec.startMs, reqStartMs, CRYPTO_GENESIS_MS);
  const effectiveEnd = Math.min(spec.endMs, reqEndMs, Date.now());
  if (effectiveStart > effectiveEnd || isAborted()) {
    return new Float64Array(0);
  }

  const restF64 = await fetchRangeViaRest(symbol, cfg, effectiveStart, effectiveEnd, isAborted);

  if (spec.isCompletePastMonth && effectiveStart <= spec.startMs && effectiveEnd >= spec.endMs && restF64.length > 0) {
    writeFloat64File(cacheFile, restF64);
  }

  return restF64;
}

async function loadCustomDateRangeBuffer(
  symbol: string,
  intervalKey: string,
  startMs: number,
  endMs: number,
  isAborted: () => boolean,
  onProgress: (info: {
    completedMonths: number;
    totalMonths: number;
    currentMonth: string;
    candlesLoaded: number;
    pct: number;
  }) => void
): Promise<Float64Array> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['1m'];
  const clampedStart = Math.max(CRYPTO_GENESIS_MS, startMs);
  const clampedEnd = Math.min(Date.now(), endMs);
  const months = listMonthsInRange(clampedStart, clampedEnd);

  const monthBuffers: (Float64Array | null)[] = new Array(months.length).fill(null);
  let completedMonths = 0;
  let candlesLoaded = 0;
  let nextIdx = 0;
  const CONCURRENCY = 8;

  onProgress({
    completedMonths: 0,
    totalMonths: months.length,
    currentMonth: months[0]?.ym ?? '',
    candlesLoaded: 0,
    pct: 2,
  });

  const worker = async () => {
    while (nextIdx < months.length && !isAborted()) {
      const idx = nextIdx++;
      const spec = months[idx];
      const buf = await loadMonthBuffer(symbol, intervalKey, cfg, spec, clampedStart, clampedEnd, isAborted);
      monthBuffers[idx] = buf;
      completedMonths++;
      candlesLoaded += Math.floor(buf.length / FLOATS_PER_CANDLE);
      const pct = Math.min(92, Math.max(3, Math.round((completedMonths / Math.max(1, months.length)) * 92)));
      onProgress({
        completedMonths,
        totalMonths: months.length,
        currentMonth: spec.ym,
        candlesLoaded,
        pct,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, months.length)) }, () => worker()));

  if (isAborted()) return new Float64Array(0);

  const startSec = Math.floor(clampedStart / 1000);
  const endSec = Math.floor(clampedEnd / 1000);

  let totalFloats = 0;
  for (let i = 0; i < monthBuffers.length; i++) {
    const b = monthBuffers[i];
    if (b) totalFloats += b.length;
  }

  const merged = new Float64Array(totalFloats);
  let writeBar = 0;
  let lastTime = -1;

  for (let m = 0; m < monthBuffers.length; m++) {
    const b = monthBuffers[m];
    if (!b || b.length === 0) continue;
    const barCount = Math.floor(b.length / FLOATS_PER_CANDLE);
    for (let i = 0; i < barCount; i++) {
      const srcOff = i * FLOATS_PER_CANDLE;
      const t = b[srcOff];
      if (t < startSec || t > endSec || t <= lastTime) continue;
      const dstOff = writeBar * FLOATS_PER_CANDLE;
      merged[dstOff] = t;
      merged[dstOff + 1] = b[srcOff + 1];
      merged[dstOff + 2] = b[srcOff + 2];
      merged[dstOff + 3] = b[srcOff + 3];
      merged[dstOff + 4] = b[srcOff + 4];
      merged[dstOff + 5] = b[srcOff + 5];
      lastTime = t;
      writeBar++;
    }
  }

  return merged.subarray(0, writeBar * FLOATS_PER_CANDLE);
}

const DEX_FREE_LOOKBACK_MS = 180 * 86_400_000; // GeckoTerminal free OHLCV covers ~180 days
const DEX_THEGRAPH_GENESIS_MS = Date.UTC(2021, 0, 1, 0, 0, 0);

// ---------------- The Graph Market / Token API (Pinax) EVM DEX OHLCV Client ----------------

let theGraphJwtCache: { apiKey: string; token: string; expiresAtMs: number } | null = null;
let theGraphDetectedMaxLimit = 1000;
interface DexPairReference {
  priceUsd: number;
  priceNative: number;
  baseTokenAddress?: string;
  quoteTokenAddress?: string;
  dexId?: string;
  updatedAt: number;
}

const dexPriceScaleCache = new Map<string, DexPairReference>();

interface TradingStrategyPairInfo {
  pairId: number;
  exchangeType: string;
  exchangeSlug: string;
  exchangeName: string;
  poolAddress: string;
  baseTokenAddress: string;
  quoteTokenAddress: string;
  usdPriceLatest: number;
  isPriorityDex: boolean;
  isSiblingMatch: boolean;
}

const tradingStrategyPairCache = new Map<
  string,
  { info: TradingStrategyPairInfo | null; updatedAt: number }
>();

const COMMON_HUB_TOKENS = new Set<string>([
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', // WETH (ETH)
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', // USDC (ETH)
  '0xdac17f958d2ee523a2206206994597c13d831ec7', // USDT (ETH)
  '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', // WBTC (ETH)
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', // WBNB (BSC)
  '0x55d398326f99059ff775485246999027b3197955', // USDT (BSC)
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', // USDC (BSC)
  '0x4200000000000000000000000000000000000006', // WETH (Base/OP)
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', // USDC (Base)
  '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH (Arbitrum)
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831', // USDC (Arbitrum)
  '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', // USDT (Arbitrum)
  '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270', // WPOL (Polygon)
  '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', // USDC (Polygon)
  '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7', // WAVAX (Avalanche)
]);

function getTheGraphApiKey(): string | null {
  const key = getApiSecret('thegraph');
  return key.length > 8 ? key : null;
}

async function getTheGraphJwt(): Promise<string | null> {
  const apiKey = getTheGraphApiKey();
  if (!apiKey) return null;
  if (apiKey.startsWith('eyJ')) return apiKey;

  const now = Date.now();
  if (theGraphJwtCache && theGraphJwtCache.apiKey === apiKey && theGraphJwtCache.expiresAtMs > now + 60_000) {
    return theGraphJwtCache.token;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(THEGRAPH_AUTH_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ api_key: apiKey }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { token?: string; expires_at?: number };
    if (!json.token) return null;

    let expiresAtMs = now + 12 * 3600_000;
    if (typeof json.expires_at === 'number' && json.expires_at > 0) {
      expiresAtMs = json.expires_at > 1e12 ? json.expires_at : json.expires_at * 1000;
    } else {
      try {
        const parts = json.token.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { exp?: number };
          if (typeof payload.exp === 'number') expiresAtMs = payload.exp * 1000;
        }
      } catch {
        // use default 12h expiry
      }
    }
    theGraphJwtCache = { apiKey, token: json.token, expiresAtMs };
    return json.token;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface PinaxOhlcRow {
  datetime?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
}

function parsePinaxDatetimeSec(dt: string | undefined): number {
  if (!dt) return NaN;
  const iso = dt.includes('T') ? (dt.endsWith('Z') ? dt : `${dt}Z`) : `${dt.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

async function fetchPinaxOhlcPage(
  network: string,
  poolAddress: string,
  pinaxInterval: string,
  options: { endTimeSec?: number; startTimeSec?: number; limit?: number; isAborted?: () => boolean }
): Promise<{ candles: Candle[]; maxLimitDetected?: number; rateLimited?: boolean }> {
  const jwt = await getTheGraphJwt();
  if (!jwt) return { candles: [] };

  const attemptFetch = async (limit: number): Promise<Response> => {
    const params = new URLSearchParams({
      network,
      pool: poolAddress.toLowerCase(),
      interval: pinaxInterval,
      limit: String(limit),
    });
    if (options.startTimeSec !== undefined && Number.isFinite(options.startTimeSec)) {
      params.set('start_time', String(Math.floor(options.startTimeSec)));
    }
    if (options.endTimeSec !== undefined && Number.isFinite(options.endTimeSec)) {
      params.set('end_time', String(Math.floor(options.endTimeSec)));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      return await fetch(`${THEGRAPH_TOKEN_API_BASE}/v1/evm/pools/ohlc?${params.toString()}`, {
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: 'application/json',
          'User-Agent': 'ETHLab-ChartClient/2.0',
        },
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let limit = Math.min(options.limit ?? theGraphDetectedMaxLimit, theGraphDetectedMaxLimit);
  for (let retry = 0; retry < 3; retry++) {
    if (options.isAborted?.()) return { candles: [] };
    let res: Response;
    try {
      res = await attemptFetch(limit);
    } catch {
      if (retry < 2) {
        await sleepAbortable(450 * (retry + 1), options.isAborted);
        continue;
      }
      return { candles: [] };
    }

    if (res.status === 403) {
      const txt = await res.text().catch(() => '');
      const capMatch = txt.match(/exceeds maximum of\s+(\d+)\s+items/i);
      if (capMatch) {
        const cap = Math.max(1, Number(capMatch[1]));
        theGraphDetectedMaxLimit = Math.min(theGraphDetectedMaxLimit, cap);
        limit = theGraphDetectedMaxLimit;
        continue;
      }
      return { candles: [] };
    }

    if (res.status === 401) {
      theGraphJwtCache = null;
      return { candles: [] };
    }

    if (res.status === 429) {
      if (retry < 2) {
        await sleepAbortable(1200 * (retry + 1), options.isAborted);
        continue;
      }
      return { candles: [], rateLimited: true };
    }

    if (!res.ok) return { candles: [] };

    const json = (await res.json()) as { data?: PinaxOhlcRow[] };
    const rows = Array.isArray(json.data) ? json.data : [];
    const parsed: Candle[] = [];
    for (const row of rows) {
      const t = parsePinaxDatetimeSec(row.datetime);
      const o = Number(row.open);
      const h = Number(row.high);
      const l = Number(row.low);
      const c = Number(row.close);
      const v = Number(row.volume);
      if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
      const openVal = Number.isFinite(o) && o > 0 ? o : c;
      const highVal = Number.isFinite(h) && h > 0 ? Math.max(h, openVal, c) : Math.max(openVal, c);
      const lowVal = Number.isFinite(l) && l > 0 ? Math.min(l, openVal, c) : Math.min(openVal, c);
      parsed.push({
        time: t,
        open: openVal,
        high: highVal,
        low: lowVal,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
    return { candles: parsed, maxLimitDetected: theGraphDetectedMaxLimit };
  }
  return { candles: [] };
}

async function getDexUsdPriceReference(
  chainId: string,
  pairAddress: string
): Promise<DexPairReference | null> {
  const key = `${chainId}:${pairAddress.toLowerCase()}`;
  const cached = dexPriceScaleCache.get(key);
  if (cached && Date.now() - cached.updatedAt < 120_000) {
    return cached;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `${DEXSCREENER_API}/latest/dex/pairs/${encodeURIComponent(chainId)}/${encodeURIComponent(pairAddress)}`,
        { signal: controller.signal, headers: { 'User-Agent': 'ETHLab-ChartClient/2.0' } }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        pair?: {
          dexId?: string;
          priceUsd?: string;
          priceNative?: string;
          baseToken?: { address?: string };
          quoteToken?: { address?: string };
        };
        pairs?: Array<{
          dexId?: string;
          priceUsd?: string;
          priceNative?: string;
          baseToken?: { address?: string };
          quoteToken?: { address?: string };
        }>;
      };
      const pair = json.pairs?.[0] ?? json.pair;
      const priceUsd = Number(pair?.priceUsd);
      const priceNative = Number(pair?.priceNative);
      if (Number.isFinite(priceUsd) && priceUsd > 0) {
        const entry: DexPairReference = {
          priceUsd,
          priceNative: Number.isFinite(priceNative) && priceNative > 0 ? priceNative : priceUsd,
          baseTokenAddress: pair?.baseToken?.address?.toLowerCase(),
          quoteTokenAddress: pair?.quoteToken?.address?.toLowerCase(),
          dexId: pair?.dexId?.toLowerCase(),
          updatedAt: Date.now(),
        };
        dexPriceScaleCache.set(key, entry);
        return entry;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // ignore DexScreener reference failure
  }
  return null;
}

// ---------------- TradingStrategy.ai Free EVM DEX OHLCV Client (Priority 1: Uniswap & PancakeSwap) ----------------

interface TradingStrategyPairRow {
  pair_id?: number;
  exchange_type?: string;
  exchange_slug?: string;
  exchange_name?: string;
  pool_address?: string;
  base_token_address?: string;
  quote_token_address?: string;
  usd_price_latest?: number;
}

interface TradingStrategyCandleRow {
  ts?: string;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
}

let tradingStrategyOutageUntilMs = 0;

function getTradingStrategyApiRoot(): string {
  const base = getApiBaseUrl('tradingstrategy').replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

async function queryTradingStrategyPairsByToken(
  tsChain: string,
  tokenAddress: string,
  isAborted?: () => boolean
): Promise<TradingStrategyPairRow[]> {
  if (isAborted?.()) return [];
  if (!isApiEnabled('tradingstrategy') || Date.now() < tradingStrategyOutageUntilMs) return [];
  const params = new URLSearchParams({
    chain_slugs: tsChain,
    token_addresses: tokenAddress.toLowerCase(),
    sort: 'volume_30d',
    direction: 'desc',
    page_size: '50',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getApiTimeoutMs('tradingstrategy'));
  try {
    const res = await fetch(`${getTradingStrategyApiRoot()}/pairs?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ETHLab-ChartClient/2.0',
        ...getApiAuthHeaders('tradingstrategy'),
      },
    });
    if (res.status >= 500) {
      tradingStrategyOutageUntilMs = Date.now() + 120_000;
      return [];
    }
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: TradingStrategyPairRow[] };
    return Array.isArray(json.results) ? json.results : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function resolveTradingStrategyPair(
  chainId: string,
  pairAddress: string,
  isAborted?: () => boolean
): Promise<TradingStrategyPairInfo | null> {
  if (!isApiEnabled('tradingstrategy') || Date.now() < tradingStrategyOutageUntilMs) return null;
  const tsChain = DEX_CHAIN_TO_TRADINGSTRATEGY[chainId];
  if (!tsChain) return null;

  const lowerPool = pairAddress.toLowerCase();
  if (!/^0x[a-f0-9]{40,64}$/.test(lowerPool)) return null;

  const cacheKey = `${chainId}:${lowerPool}`;
  const cached = tradingStrategyPairCache.get(cacheKey);
  if (cached) {
    const ttl = cached.info ? 3_600_000 : 600_000;
    if (Date.now() - cached.updatedAt < ttl) {
      return cached.info;
    }
  }

  const dsRef = await getDexUsdPriceReference(chainId, pairAddress);
  if (!dsRef || (!dsRef.baseTokenAddress && !dsRef.quoteTokenAddress)) {
    return null;
  }

  // Query the less-common (non-hub) token first so exact pool_address shows up in 1 fast call
  const candidates: string[] = [];
  const baseAddr = dsRef.baseTokenAddress?.toLowerCase();
  const quoteAddr = dsRef.quoteTokenAddress?.toLowerCase();
  if (baseAddr && quoteAddr) {
    const baseIsHub = COMMON_HUB_TOKENS.has(baseAddr);
    const quoteIsHub = COMMON_HUB_TOKENS.has(quoteAddr);
    if (baseIsHub && !quoteIsHub) {
      candidates.push(quoteAddr, baseAddr);
    } else {
      candidates.push(baseAddr, quoteAddr);
    }
  } else if (baseAddr) {
    candidates.push(baseAddr);
  } else if (quoteAddr) {
    candidates.push(quoteAddr);
  }

  let matched: TradingStrategyPairRow | null = null;
  let isSiblingMatch = false;
  const collectedRows: TradingStrategyPairRow[] = [];

  for (const tokenAddr of candidates) {
    if (isAborted?.()) return null;
    const rows = await queryTradingStrategyPairsByToken(tsChain, tokenAddr, isAborted);
    collectedRows.push(...rows);
    // Exact pool contract address match guarantees zero pair/fee-tier ambiguity
    const exact = rows.find((r) => (r.pool_address || '').toLowerCase() === lowerPool);
    if (exact && typeof exact.pair_id === 'number' && exact.exchange_type) {
      matched = exact;
      isSiblingMatch = false;
      break;
    }
  }

  // Sibling Uniswap/PancakeSwap fallback for unindexed DEXes on the same chain (e.g. Aerodrome, Uniswap V4, Ramses):
  // Find the highest-volume Uniswap/PancakeSwap pool for the EXACT SAME baseToken with matching USD price (within 20%)
  if (!matched && baseAddr && !COMMON_HUB_TOKENS.has(baseAddr) && collectedRows.length > 0) {
    const siblingCandidates = collectedRows.filter((r) => {
      if (typeof r.pair_id !== 'number' || !r.exchange_type) return false;
      if ((r.base_token_address || '').toLowerCase() !== baseAddr) return false;
      const usd = Number(r.usd_price_latest);
      if (!Number.isFinite(usd) || usd <= 0 || dsRef.priceUsd <= 0) return false;
      return Math.abs(usd - dsRef.priceUsd) / dsRef.priceUsd <= 0.2;
    });

    if (siblingCandidates.length > 0) {
      siblingCandidates.sort((a, b) => {
        const aScore =
          (/uniswap|pancakeswap/i.test(a.exchange_slug || '') ? 4 : 0) +
          (quoteAddr && (a.quote_token_address || '').toLowerCase() === quoteAddr ? 2 : 0);
        const bScore =
          (/uniswap|pancakeswap/i.test(b.exchange_slug || '') ? 4 : 0) +
          (quoteAddr && (b.quote_token_address || '').toLowerCase() === quoteAddr ? 2 : 0);
        return bScore - aScore;
      });
      matched = siblingCandidates[0];
      isSiblingMatch = true;
    }
  }

  if (!matched || typeof matched.pair_id !== 'number' || !matched.exchange_type) {
    tradingStrategyPairCache.set(cacheKey, { info: null, updatedAt: Date.now() });
    return null;
  }

  const tsBase = (matched.base_token_address || '').toLowerCase();
  const tsQuote = (matched.quote_token_address || '').toLowerCase();
  const tsUsd = Number(matched.usd_price_latest);

  // Verify token price orientation matches DexScreener's baseToken so chart & live ticker never disagree
  const sameBaseToken = Boolean(baseAddr && tsBase && baseAddr === tsBase);
  const priceAligned =
    Number.isFinite(tsUsd) && tsUsd > 0 && dsRef.priceUsd > 0
      ? Math.abs(tsUsd - dsRef.priceUsd) / dsRef.priceUsd <= 0.55
      : sameBaseToken;

  if (!sameBaseToken && !priceAligned) {
    // Inverted base/quote orientation vs DexScreener -> let GeckoTerminal/TheGraph serve exact orientation
    tradingStrategyPairCache.set(cacheKey, { info: null, updatedAt: Date.now() });
    return null;
  }

  const exSlug = (matched.exchange_slug || '').toLowerCase();
  const exName = matched.exchange_name || matched.exchange_slug || matched.exchange_type;
  const isPriorityDex = /uniswap|pancakeswap/i.test(exSlug) || /uniswap|pancakeswap/i.test(exName);

  const info: TradingStrategyPairInfo = {
    pairId: matched.pair_id,
    exchangeType: matched.exchange_type,
    exchangeSlug: exSlug,
    exchangeName: exName,
    poolAddress: (matched.pool_address || lowerPool).toLowerCase(),
    baseTokenAddress: tsBase,
    quoteTokenAddress: tsQuote,
    usdPriceLatest: Number.isFinite(tsUsd) ? tsUsd : dsRef.priceUsd,
    isPriorityDex,
    isSiblingMatch,
  };
  tradingStrategyPairCache.set(cacheKey, { info, updatedAt: Date.now() });
  return info;
}

function formatTsIso(sec: number): string {
  return new Date(Math.floor(sec) * 1000).toISOString().slice(0, 19);
}

async function fetchTradingStrategyCandlePage(
  pairInfo: TradingStrategyPairInfo,
  bucket: string,
  startSec: number,
  endSec: number,
  isAborted?: () => boolean
): Promise<{ candles: Candle[]; rateLimited?: boolean }> {
  const params = new URLSearchParams({
    pair_id: String(pairInfo.pairId),
    exchange_type: pairInfo.exchangeType,
    time_bucket: bucket,
    start: formatTsIso(startSec),
    end: formatTsIso(endSec),
  });

  if (!isApiEnabled('tradingstrategy') || Date.now() < tradingStrategyOutageUntilMs) {
    return { candles: [] };
  }

  for (let retry = 0; retry < 3; retry++) {
    if (isAborted?.()) return { candles: [] };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(getApiTimeoutMs('tradingstrategy'), 12_000));
    let res: Response;
    try {
      res = await fetch(`${getTradingStrategyApiRoot()}/candles?${params.toString()}`, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ETHLab-ChartClient/2.0',
          ...getApiAuthHeaders('tradingstrategy'),
        },
      });
    } catch {
      clearTimeout(timer);
      if (retry < 2) {
        await sleepAbortable(600 * (retry + 1), isAborted);
        continue;
      }
      return { candles: [] };
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 500) {
      tradingStrategyOutageUntilMs = Date.now() + 120_000;
      return { candles: [] };
    }

    if (res.status === 429) {
      if (retry < 2) {
        await sleepAbortable(1500 * (retry + 1), isAborted);
        continue;
      }
      return { candles: [], rateLimited: true };
    }

    if (!res.ok) return { candles: [] };

    const json = (await res.json()) as Record<string, TradingStrategyCandleRow[]>;
    const rows = json[String(pairInfo.pairId)];
    if (!Array.isArray(rows) || rows.length === 0) {
      return { candles: [] };
    }

    const parsed: Candle[] = [];
    for (const row of rows) {
      const t = parsePinaxDatetimeSec(row.ts);
      const o = Number(row.o);
      const h = Number(row.h);
      const l = Number(row.l);
      const c = Number(row.c);
      const v = Number(row.v);
      if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
      const openVal = Number.isFinite(o) && o > 0 ? o : c;
      const highVal = Number.isFinite(h) && h > 0 ? Math.max(h, openVal, c) : Math.max(openVal, c);
      const lowVal = Number.isFinite(l) && l > 0 ? Math.min(l, openVal, c) : Math.min(openVal, c);
      parsed.push({
        time: t,
        open: openVal,
        high: highVal,
        low: lowVal,
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
    return { candles: parsed };
  }
  return { candles: [] };
}

async function fetchTradingStrategyPoolCandles(options: {
  chainId: string;
  pairAddress: string;
  intervalKey: string;
  targetBars: number;
  startSec?: number;
  endSec: number;
  maxPages: number;
  isAborted?: () => boolean;
  onProgress?: (info: {
    loaded: number;
    pct: number;
    completedPages: number;
    totalPages: number;
    dateLabel: string;
    pairInfo: TradingStrategyPairInfo;
  }) => void;
}): Promise<{ candles: Candle[]; pairInfo: TradingStrategyPairInfo | null }> {
  const tsCfg = INTERVAL_TO_TRADINGSTRATEGY[options.intervalKey];
  if (!tsCfg || !DEX_CHAIN_TO_TRADINGSTRATEGY[options.chainId]) {
    return { candles: [], pairInfo: null };
  }

  const pairInfo = await resolveTradingStrategyPair(options.chainId, options.pairAddress, options.isAborted);
  if (!pairInfo) {
    return { candles: [], pairInfo: null };
  }

  const genesisSec = Math.floor(DEX_THEGRAPH_GENESIS_MS / 1000);
  const rawTarget = tsCfg.resampleSec
    ? Math.ceil((options.targetBars * tsCfg.resampleSec) / tsCfg.stepSec)
    : options.targetBars;

  // TradingStrategy paginates forward up to 10,000 candles per request
  const initialStartSec =
    options.startSec !== undefined
      ? Math.max(genesisSec, Math.floor(options.startSec))
      : Math.max(genesisSec, Math.floor(options.endSec - Math.ceil(rawTarget * 1.15) * tsCfg.stepSec));

  const endSec = Math.floor(options.endSec);
  if (initialStartSec >= endSec) {
    return { candles: [], pairInfo };
  }

  const estSpanBars = Math.max(1, Math.ceil((endSec - initialStartSec) / tsCfg.stepSec));
  const estTotalPages = Math.min(options.maxPages, Math.max(1, Math.ceil(estSpanBars / 9900)));

  const collected = new Map<number, Candle>();
  let cursorStart = initialStartSec;
  let pagesDone = 0;

  while (pagesDone < options.maxPages && cursorStart < endSec && !options.isAborted?.()) {
    const page = await fetchTradingStrategyCandlePage(pairInfo, tsCfg.bucket, cursorStart, endSec, options.isAborted);
    pagesDone++;

    if (page.candles.length === 0) break;

    let newestSec = -Infinity;
    for (const c of page.candles) {
      collected.set(c.time, c);
      if (c.time > newestSec) newestSec = c.time;
    }

    const spanTotal = Math.max(1, endSec - initialStartSec);
    const spanCovered = Number.isFinite(newestSec) ? Math.min(spanTotal, Math.max(0, newestSec - initialStartSec)) : 0;
    const pct = Math.min(92, Math.max(12, Math.round((spanCovered / spanTotal) * 90)));

    options.onProgress?.({
      loaded: collected.size,
      pct,
      completedPages: pagesDone,
      totalPages: Math.max(estTotalPages, pagesDone),
      dateLabel: Number.isFinite(newestSec) ? new Date(newestSec * 1000).toISOString().slice(0, 10) : '',
      pairInfo,
    });

    if (page.rateLimited || page.candles.length < 9800 || !Number.isFinite(newestSec) || newestSec <= cursorStart) {
      break;
    }
    cursorStart = newestSec + tsCfg.stepSec;
  }

  // For chart sync (no explicit startSec): if a low-activity pool returned few bars in the recent window,
  // try one wider historical lookback down toward genesis so the chart isn't sparse
  if (
    options.startSec === undefined &&
    collected.size < Math.min(rawTarget, 250) &&
    initialStartSec > genesisSec &&
    pagesDone < options.maxPages &&
    !options.isAborted?.()
  ) {
    const widerStart = Math.max(genesisSec, initialStartSec - Math.max(rawTarget * 4, 2000) * tsCfg.stepSec);
    const extra = await fetchTradingStrategyCandlePage(
      pairInfo,
      tsCfg.bucket,
      widerStart,
      initialStartSec,
      options.isAborted
    );
    for (const c of extra.candles) {
      collected.set(c.time, c);
    }
  }

  let sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
  if (tsCfg.resampleSec) {
    sorted = resampleCandles(sorted, tsCfg.resampleSec);
  }
  return { candles: sorted, pairInfo };
}

function calibratePinaxCandlesToUsd(
  candles: Candle[],
  ref: { priceUsd: number; priceNative: number } | null
): Candle[] {
  if (!ref || candles.length === 0) return candles;
  let newest = candles[0];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time > newest.time) newest = candles[i];
  }
  const sample = newest.close;
  if (!Number.isFinite(sample) || sample <= 0) return candles;

  const relErr = (a: number, b: number) => (b > 0 ? Math.abs(a - b) / b : Infinity);
  const directUsdErr = relErr(sample, ref.priceUsd);
  const invUsdErr = relErr(1 / sample, ref.priceUsd);
  const directNativeErr = relErr(sample, ref.priceNative);
  const invNativeErr = relErr(1 / sample, ref.priceNative);

  let invert = false;
  let scale = 1;

  if (directUsdErr <= 0.4) {
    invert = false;
    scale = 1;
  } else if (invUsdErr <= 0.4) {
    invert = true;
    scale = 1;
  } else if (directNativeErr <= 0.4 && ref.priceNative > 0) {
    invert = false;
    scale = ref.priceUsd / ref.priceNative;
  } else if (invNativeErr <= 0.4 && ref.priceNative > 0) {
    invert = true;
    scale = ref.priceUsd / ref.priceNative;
  } else {
    return candles;
  }

  if (!invert && Math.abs(scale - 1) < 1e-6) return candles;

  return candles.map((c) => {
    if (invert) {
      const o = scale / c.open;
      const cl = scale / c.close;
      const hi = scale / c.low;
      const lo = scale / c.high;
      return {
        time: c.time,
        open: o,
        high: Math.max(hi, o, cl),
        low: Math.min(lo, o, cl),
        close: cl,
        volume: c.volume,
      };
    }
    return {
      time: c.time,
      open: c.open * scale,
      high: c.high * scale,
      low: c.low * scale,
      close: c.close * scale,
      volume: c.volume,
    };
  });
}

async function fetchTheGraphPoolCandles(options: {
  chainId: string;
  pairAddress: string;
  intervalKey: string;
  targetBars: number;
  startSec?: number;
  endSec: number;
  maxRequests: number;
  isAborted?: () => boolean;
  onProgress?: (info: { loaded: number; pct: number; completedPages: number; totalPages: number; dateLabel: string }) => void;
}): Promise<Candle[]> {
  const pinaxNet = DEX_CHAIN_TO_PINAX[options.chainId];
  const pinaxCfg = INTERVAL_TO_PINAX[options.intervalKey];
  if (!pinaxNet || !pinaxCfg || !getTheGraphApiKey()) return [];

  const rawTarget = pinaxCfg.resampleSec
    ? Math.ceil((options.targetBars * pinaxCfg.resampleSec) / pinaxCfg.stepSec)
    : options.targetBars;

  // Probe the newest window first (this also auto-detects free 10-item vs paid 1000-item limit)
  const firstPage = await fetchPinaxOhlcPage(pinaxNet, options.pairAddress, pinaxCfg.interval, {
    endTimeSec: options.endSec,
    limit: Math.min(rawTarget, theGraphDetectedMaxLimit),
    isAborted: options.isAborted,
  });

  if (firstPage.candles.length === 0) return [];

  const collected = new Map<number, Candle>();
  let oldestSec = Infinity;
  for (const c of firstPage.candles) {
    collected.set(c.time, c);
    if (c.time < oldestSec) oldestSec = c.time;
  }

  const pageSize = Math.max(1, theGraphDetectedMaxLimit);
  const estTotalPages = Math.min(
    options.maxRequests,
    Math.max(1, Math.ceil(rawTarget / pageSize))
  );

  options.onProgress?.({
    loaded: collected.size,
    pct: Math.min(92, Math.max(8, Math.round((1 / estTotalPages) * 90))),
    completedPages: 1,
    totalPages: estTotalPages,
    dateLabel: Number.isFinite(oldestSec) ? new Date(oldestSec * 1000).toISOString().slice(0, 10) : '',
  });

  let pagesDone = 1;
  let cursorEndSec = oldestSec - pinaxCfg.stepSec;
  const reachedStart = () =>
    options.startSec !== undefined && Number.isFinite(oldestSec) && oldestSec <= options.startSec;

  if (!reachedStart() && collected.size < rawTarget && pagesDone < estTotalPages) {
    // When pageSize is small (free tier = 10 items), fetch small parallel batches of 4 windows
    const batchSize = pageSize <= 50 ? 4 : 1;
    const windowSpanSec = pageSize * pinaxCfg.stepSec;
    let emptyStreak = 0;

    while (
      pagesDone < estTotalPages &&
      collected.size < rawTarget &&
      !reachedStart() &&
      cursorEndSec > Math.floor(DEX_THEGRAPH_GENESIS_MS / 1000) &&
      !options.isAborted?.()
    ) {
      const remainingPages = estTotalPages - pagesDone;
      const runBatch = Math.min(batchSize, remainingPages);
      const batchEnds: number[] = [];
      for (let b = 0; b < runBatch; b++) {
        const endCandidate = cursorEndSec - b * windowSpanSec;
        if (options.startSec !== undefined && endCandidate < options.startSec - windowSpanSec) break;
        if (endCandidate < Math.floor(DEX_THEGRAPH_GENESIS_MS / 1000)) break;
        batchEnds.push(endCandidate);
      }
      if (batchEnds.length === 0) break;

      const batchResults = await Promise.all(
        batchEnds.map((endT) =>
          fetchPinaxOhlcPage(pinaxNet, options.pairAddress, pinaxCfg.interval, {
            endTimeSec: endT,
            limit: pageSize,
            isAborted: options.isAborted,
          })
        )
      );

      let batchAdded = 0;
      let batchOldest = Infinity;
      let hitRateLimit = false;
      for (const r of batchResults) {
        if (r.rateLimited) hitRateLimit = true;
        for (const c of r.candles) {
          if (!collected.has(c.time)) batchAdded++;
          collected.set(c.time, c);
          if (c.time < batchOldest) batchOldest = c.time;
          if (c.time < oldestSec) oldestSec = c.time;
        }
      }

      pagesDone += batchEnds.length;
      options.onProgress?.({
        loaded: collected.size,
        pct: Math.min(92, Math.max(10, Math.round((pagesDone / estTotalPages) * 90))),
        completedPages: pagesDone,
        totalPages: estTotalPages,
        dateLabel: Number.isFinite(oldestSec) ? new Date(oldestSec * 1000).toISOString().slice(0, 10) : '',
      });

      if (hitRateLimit) break;

      if (batchAdded === 0) {
        emptyStreak++;
        if (emptyStreak >= 2) break;
        cursorEndSec -= batchEnds.length * windowSpanSec;
      } else {
        emptyStreak = 0;
        cursorEndSec = Number.isFinite(batchOldest)
          ? Math.min(batchOldest - pinaxCfg.stepSec, batchEnds[batchEnds.length - 1] - windowSpanSec)
          : batchEnds[batchEnds.length - 1] - windowSpanSec;
      }
    }
  }

  let rawSorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
  const priceRef = await getDexUsdPriceReference(options.chainId, options.pairAddress);
  rawSorted = calibratePinaxCandlesToUsd(rawSorted, priceRef);

  if (pinaxCfg.resampleSec) {
    rawSorted = resampleCandles(rawSorted, pinaxCfg.resampleSec);
  }
  return rawSorted;
}

function getDexBacktestCacheFile(chainId: string, pairAddress: string, intervalKey: string): string {
  const hash = crypto.createHash('sha256').update(pairAddress).digest('hex').slice(0, 20);
  return safeCachePath(CACHE_DIR, `dex_bt_${chainId}_${hash}_${intervalKey}.f64`);
}

function candlesToFloat64(candles: Candle[]): Float64Array {
  const out = new Float64Array(candles.length * FLOATS_PER_CANDLE);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const off = i * FLOATS_PER_CANDLE;
    out[off] = c.time;
    out[off + 1] = c.open;
    out[off + 2] = c.high;
    out[off + 3] = c.low;
    out[off + 4] = c.close;
    out[off + 5] = c.volume;
  }
  return out;
}

/**
 * Loads historical OHLCV candles for a DEX pool over a custom date range strictly for server-side backtesting,
 * with persistent disk caching and 3-tier priority:
 *   1) TradingStrategy.ai (FREE, multi-year back to 2021, 10,000 candles/req — PancakeSwap & Uniswap first)
 *   2) GeckoTerminal (FREE, up to 180 days, covers newly launched pools & non-EVM chains)
 *   3) The Graph Token API (last-resort EVM fallback when TradingStrategy.ai doesn't index the pool and GeckoTerminal can't cover the range)
 */
async function loadDexDateRangeBuffer(
  chainId: string,
  pairAddress: string,
  intervalKey: string,
  startMs: number,
  endMs: number,
  isAborted: () => boolean,
  onProgress: (info: {
    completedMonths: number;
    totalMonths: number;
    currentMonth: string;
    candlesLoaded: number;
    pct: number;
    unit: 'page';
  }) => void
): Promise<{ buffer: Float64Array; source: string }> {
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
  if (!chainMeta) {
    throw new Error(`شبکه ${chainId} برای بکتست تاریخی DEX پشتیبانی نمی‌شود.`);
  }

  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const nowMs = Date.now();
  const canUseTradingStrategy = Boolean(
    DEX_CHAIN_TO_TRADINGSTRATEGY[chainId] && INTERVAL_TO_TRADINGSTRATEGY[intervalKey]
  );
  const canUseTheGraph = Boolean(getTheGraphApiKey() && DEX_CHAIN_TO_PINAX[chainId] && INTERVAL_TO_PINAX[intervalKey]);
  const canUseMultiYear = canUseTradingStrategy || canUseTheGraph;
  const minAllowedMs = canUseMultiYear ? DEX_THEGRAPH_GENESIS_MS : nowMs - DEX_FREE_LOOKBACK_MS;
  const clampedStart = Math.max(minAllowedMs, startMs);
  const clampedEnd = Math.min(nowMs, endMs);
  if (clampedStart >= clampedEnd) {
    throw new Error(
      canUseMultiYear
        ? 'بازه تاریخ انتخاب‌شده معتبر نیست.'
        : 'بازه تاریخ انتخاب‌شده خارج از محدوده ۱۸۰ روز اخیر سرویس رایگان DEX است.'
    );
  }

  const startSec = Math.floor(clampedStart / 1000);
  const endSec = Math.floor(clampedEnd / 1000);
  const rawStepMs = cfg.resampleSec ? (cfg.geckoTf === 'minute' ? cfg.geckoAgg * 60_000 : 86_400_000) : cfg.ms;

  // ---------- PRIORITY 1: TradingStrategy.ai (FREE, 10,000 candles/req, multi-year Uniswap & PancakeSwap) ----------
  let tsFiltered: Candle[] = [];
  let tsSourceLabel = `TradingStrategy.ai (${chainMeta.label})`;
  let tsWasSibling = false;

  if (canUseTradingStrategy && !isAborted()) {
    const tsCacheFile = getDexBacktestCacheFile(chainId, pairAddress, `ts_${intervalKey}`);
    const tsMap = new Map<number, Candle>();
    const existingTsBuf = readFloat64File(tsCacheFile);
    if (existingTsBuf && existingTsBuf.length > 0) {
      for (const [t, c] of bufferToCandleMap(existingTsBuf)) tsMap.set(t, c);
    }

    let tsMin = Infinity;
    let tsMax = -Infinity;
    for (const t of tsMap.keys()) {
      if (t < tsMin) tsMin = t;
      if (t > tsMax) tsMax = t;
    }
    const tolSec = Math.max(120, Math.floor(cfg.ms / 1000) * 2);
    const tsCovered = tsMap.size >= 30 && tsMin <= startSec + tolSec && tsMax >= endSec - tolSec;

    if (!tsCovered) {
      const targetBars = Math.max(50, Math.ceil((clampedEnd - clampedStart) / cfg.ms) + 5);
      const tsRes = await fetchTradingStrategyPoolCandles({
        chainId,
        pairAddress,
        intervalKey,
        targetBars,
        startSec,
        endSec,
        maxPages: 25,
        isAborted,
        onProgress: (info) => {
          onProgress({
            completedMonths: info.completedPages,
            totalMonths: info.totalPages,
            currentMonth: info.dateLabel || new Date(clampedEnd).toISOString().slice(0, 10),
            candlesLoaded: info.loaded,
            pct: info.pct,
            unit: 'page',
          });
        },
      });

      if (tsRes.pairInfo) {
        tsWasSibling = tsRes.pairInfo.isSiblingMatch;
        tsSourceLabel = `TradingStrategy.ai (${tsRes.pairInfo.exchangeName})`;
      }

      if (tsRes.candles.length > 0) {
        for (const c of tsRes.candles) tsMap.set(c.time, c);
        const allSorted = Array.from(tsMap.values()).sort((a, b) => a.time - b.time);
        writeFloat64File(tsCacheFile, candlesToFloat64(allSorted));
      }
    }

    if (isAborted()) return { buffer: new Float64Array(0), source: tsSourceLabel };

    tsFiltered = Array.from(tsMap.values())
      .filter((c) => c.time >= startSec && c.time <= endSec)
      .sort((a, b) => a.time - b.time);

    const tsTailGapSec = tsFiltered.length > 0 ? endSec - tsFiltered[tsFiltered.length - 1].time : Infinity;
    const acceptableTailGapSec = Math.max(86_400 * 5, Math.floor(cfg.ms / 1000) * 10);
    if (!tsWasSibling && tsFiltered.length >= 20 && tsTailGapSec <= acceptableTailGapSec) {
      return { buffer: candlesToFloat64(tsFiltered), source: tsSourceLabel };
    }
  }

  // ---------- PRIORITY 2: GeckoTerminal (FREE, broad new-pool coverage, up to 180 days) ----------
  let geckoFiltered: Candle[] = [];
  const geckoRangeOverlaps = clampedEnd >= nowMs - DEX_FREE_LOOKBACK_MS - 86_400_000;

  if (geckoRangeOverlaps && !isAborted()) {
    const geckoStartSec = Math.max(startSec, Math.floor((nowMs - DEX_FREE_LOOKBACK_MS) / 1000));
    const geckoEstBars = Math.max(1, Math.ceil(((endSec - geckoStartSec) * 1000) / rawStepMs));
    const maxPages = Math.min(60, Math.max(1, Math.ceil(geckoEstBars / 950) + 1));

    const rawCacheKey = cfg.resampleSec ? `${cfg.geckoTf}_${cfg.geckoAgg}` : intervalKey;
    const cacheFile = getDexBacktestCacheFile(chainId, pairAddress, rawCacheKey);
    const collected = new Map<number, Candle>();

    const existingBuf = readFloat64File(cacheFile);
    if (existingBuf && existingBuf.length > 0) {
      for (const [t, c] of bufferToCandleMap(existingBuf)) collected.set(t, c);
    }

    if (!cfg.resampleSec) {
      const chartCacheKey = makeDatasetCacheKey(
        { marketType: 'dex', symbol: `${chainId}:${pairAddress}`, chainId, pairAddress },
        intervalKey
      );
      const chartBuf = readFloat64File(getCacheFilePath(chartCacheKey));
      if (chartBuf && chartBuf.length > 0) {
        for (const [t, c] of bufferToCandleMap(chartBuf)) collected.set(t, c);
      }
    }

    let cachedMinSec = Infinity;
    let cachedMaxSec = -Infinity;
    for (const t of collected.keys()) {
      if (t < cachedMinSec) cachedMinSec = t;
      if (t > cachedMaxSec) cachedMaxSec = t;
    }

    const freshToleranceSec = Math.max(120, Math.floor(rawStepMs / 1000) * 2);
    const alreadyCovered =
      collected.size >= 30 &&
      cachedMinSec <= geckoStartSec + freshToleranceSec &&
      cachedMaxSec >= endSec - freshToleranceSec;

    onProgress({
      completedMonths: alreadyCovered ? 1 : 0,
      totalMonths: alreadyCovered ? 1 : maxPages,
      currentMonth: new Date(clampedEnd).toISOString().slice(0, 10),
      candlesLoaded: collected.size,
      pct: alreadyCovered ? 90 : 3,
      unit: 'page',
    });

    if (!alreadyCovered) {
      let beforeTimestamp = endSec + Math.floor(rawStepMs / 1000);
      let pagesFetched = 0;
      let newBarsAdded = 0;

      try {
        for (let page = 0; page < maxPages && !isAborted(); page++) {
          if (
            Number.isFinite(cachedMinSec) &&
            cachedMinSec <= geckoStartSec + freshToleranceSec &&
            beforeTimestamp <= cachedMaxSec &&
            beforeTimestamp >= cachedMinSec
          ) {
            break;
          }

          const params = new URLSearchParams({
            aggregate: String(cfg.geckoAgg),
            limit: '1000',
            currency: 'usd',
            token: 'base',
            before_timestamp: String(beforeTimestamp),
          });

          const url = `${GECKOTERMINAL_API}/networks/${encodeURIComponent(chainMeta.geckoNetwork)}/pools/${encodeURIComponent(pairAddress)}/ohlcv/${cfg.geckoTf}?${params.toString()}`;
          let payload: { data?: { attributes?: { ohlcv_list?: number[][] } } };
          try {
            payload = await fetchGeckoOhlcvJson<{
              data?: { attributes?: { ohlcv_list?: number[][] } };
            }>(url, {
              timeoutMs: 14_000,
              maxRetries: 5,
              isAborted,
              onCooldownWait: (waitSec) => {
                onProgress({
                  completedMonths: pagesFetched,
                  totalMonths: maxPages,
                  currentMonth: `انتظار رفع محدودیت (${waitSec}s)`,
                  candlesLoaded: collected.size,
                  pct: Math.min(92, Math.max(5, Math.round((pagesFetched / Math.max(1, maxPages)) * 90))),
                  unit: 'page',
                });
              },
            });
          } catch (err) {
            const inWindowCount = Array.from(collected.keys()).filter((t) => t >= startSec && t <= endSec).length;
            if (inWindowCount >= 40 || canUseTheGraph) {
              break;
            }
            throw err;
          }

          const list = payload.data?.attributes?.ohlcv_list;
          pagesFetched++;
          if (!Array.isArray(list) || list.length === 0) break;

          let oldestSec = Infinity;
          for (const row of list) {
            if (!Array.isArray(row) || row.length < 6) continue;
            const t = normalizeTimestampToSec(Number(row[0]));
            const o = Number(row[1]);
            const h = Number(row[2]);
            const l = Number(row[3]);
            const cl = Number(row[4]);
            const v = Number(row[5]);
            if (!Number.isFinite(t) || !Number.isFinite(cl)) continue;
            if (t < oldestSec) oldestSec = t;
            if (!collected.has(t)) newBarsAdded++;
            collected.set(t, { time: t, open: o, high: h, low: l, close: cl, volume: Number.isFinite(v) ? v : 0 });
          }

          const reachedDate = Number.isFinite(oldestSec)
            ? new Date(oldestSec * 1000).toISOString().slice(0, 10)
            : '';
          const spanTotal = Math.max(1, endSec - geckoStartSec);
          const spanCovered = Number.isFinite(oldestSec) ? Math.min(spanTotal, Math.max(0, endSec - oldestSec)) : 0;
          const pct = Math.min(92, Math.max(5, Math.round((spanCovered / spanTotal) * 90)));

          onProgress({
            completedMonths: pagesFetched,
            totalMonths: maxPages,
            currentMonth: reachedDate,
            candlesLoaded: collected.size,
            pct,
            unit: 'page',
          });

          if (!Number.isFinite(oldestSec) || oldestSec <= geckoStartSec || list.length < 200 || oldestSec >= beforeTimestamp) {
            break;
          }

          beforeTimestamp = oldestSec;
        }
      } finally {
        if (newBarsAdded > 0 && collected.size > 0) {
          const allSorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
          writeFloat64File(cacheFile, candlesToFloat64(allSorted));
        }
      }
    }

    if (isAborted()) return { buffer: new Float64Array(0), source: `GeckoTerminal (${chainMeta.label})` };

    let sortedGecko = Array.from(collected.values()).sort((a, b) => a.time - b.time);
    if (cfg.resampleSec) {
      sortedGecko = resampleCandles(sortedGecko, cfg.resampleSec);
    }
    geckoFiltered = sortedGecko.filter((c) => c.time >= startSec && c.time <= endSec);

    // Merge TradingStrategy.ai history with GeckoTerminal exact-pool bars when either:
    //  a) TradingStrategy.ai had a stale tail (e.g. BSC), OR
    //  b) TradingStrategy.ai resolved a sibling Uniswap/PancakeSwap pool for an unindexed DEX (e.g. Aerodrome/V4)
    if (tsFiltered.length >= 20) {
      const merged = new Map<number, Candle>();
      for (const c of tsFiltered) merged.set(c.time, c);
      const tsLast = tsFiltered[tsFiltered.length - 1];
      const geckoLast = geckoFiltered[geckoFiltered.length - 1];
      const priceRatio =
        geckoLast && tsLast && tsLast.close > 0 && geckoLast.close > 0
          ? Math.max(geckoLast.close / tsLast.close, tsLast.close / geckoLast.close)
          : Infinity;
      if (priceRatio <= 4) {
        for (const c of geckoFiltered) {
          if (tsWasSibling || c.time > tsLast.time) {
            merged.set(c.time, c);
          }
        }
      }
      const combined = Array.from(merged.values()).sort((a, b) => a.time - b.time);
      return {
        buffer: candlesToFloat64(combined),
        source: priceRatio <= 4 ? `${tsSourceLabel} + GeckoTerminal` : tsSourceLabel,
      };
    }

    const requestedOlderThanGecko = clampedStart < nowMs - DEX_FREE_LOOKBACK_MS - 86_400_000;
    const geckoCoversRequestedStart =
      geckoFiltered.length >= 20 &&
      (!requestedOlderThanGecko || !canUseTheGraph || geckoFiltered[0].time <= startSec + Math.max(86_400, (cfg.ms / 1000) * 5));

    if (geckoCoversRequestedStart) {
      return { buffer: candlesToFloat64(geckoFiltered), source: `GeckoTerminal (${chainMeta.label})` };
    }
  }

  // If TradingStrategy.ai had history and GeckoTerminal couldn't overlap, still return TradingStrategy.ai if >=20 bars
  if (tsFiltered.length >= 20 && !canUseTheGraph) {
    return { buffer: candlesToFloat64(tsFiltered), source: tsSourceLabel };
  }

  // ---------- PRIORITY 3 (Last Resort): The Graph Token API ----------
  if (canUseTheGraph && !isAborted()) {
    const graphCacheFile = getDexBacktestCacheFile(chainId, pairAddress, `tg_${intervalKey}`);
    const graphMap = new Map<number, Candle>();
    const existingGraphBuf = readFloat64File(graphCacheFile);
    if (existingGraphBuf && existingGraphBuf.length > 0) {
      for (const [t, c] of bufferToCandleMap(existingGraphBuf)) graphMap.set(t, c);
    }

    let gMin = Infinity;
    let gMax = -Infinity;
    for (const t of graphMap.keys()) {
      if (t < gMin) gMin = t;
      if (t > gMax) gMax = t;
    }
    const tolSec = Math.max(120, Math.floor(cfg.ms / 1000) * 2);
    const graphCovered = graphMap.size >= 30 && gMin <= startSec + tolSec && gMax >= endSec - tolSec;

    if (!graphCovered) {
      const targetBars = Math.max(50, Math.ceil((clampedEnd - clampedStart) / cfg.ms) + 5);
      const graphCandles = await fetchTheGraphPoolCandles({
        chainId,
        pairAddress,
        intervalKey,
        targetBars,
        startSec,
        endSec,
        maxRequests: 80,
        isAborted,
        onProgress: (info) => {
          onProgress({
            completedMonths: info.completedPages,
            totalMonths: info.totalPages,
            currentMonth: info.dateLabel || new Date(clampedEnd).toISOString().slice(0, 10),
            candlesLoaded: info.loaded,
            pct: info.pct,
            unit: 'page',
          });
        },
      });

      if (graphCandles.length > 0) {
        for (const c of graphCandles) graphMap.set(c.time, c);
        const allSorted = Array.from(graphMap.values()).sort((a, b) => a.time - b.time);
        writeFloat64File(graphCacheFile, candlesToFloat64(allSorted));
      }
    }

    // Merge GeckoTerminal recent candles with The Graph older candles if GeckoTerminal had partial coverage
    if (geckoFiltered.length > 0) {
      for (const c of geckoFiltered) {
        if (!graphMap.has(c.time)) graphMap.set(c.time, c);
      }
    }

    const graphFiltered = Array.from(graphMap.values())
      .filter((c) => c.time >= startSec && c.time <= endSec)
      .sort((a, b) => a.time - b.time);

    if (graphFiltered.length >= 20) {
      return { buffer: candlesToFloat64(graphFiltered), source: `The Graph (${chainMeta.label})` };
    }
  }

  return {
    buffer: candlesToFloat64(geckoFiltered),
    source: `GeckoTerminal (${chainMeta.label})`,
  };
}

// ---------------- Chart Historical Sync (CEX & DEX) ----------------

function resampleCandles(sortedCandles: Candle[], bucketSec: number): Candle[] {
  if (sortedCandles.length === 0) return [];
  const out: Candle[] = [];
  let cur: Candle | null = null;
  let curBucket = -1;

  for (const c of sortedCandles) {
    const bucket = Math.floor(c.time / bucketSec) * bucketSec;
    if (cur && bucket === curBucket) {
      if (c.high > cur.high) cur.high = c.high;
      if (c.low < cur.low) cur.low = c.low;
      cur.close = c.close;
      cur.volume += c.volume;
    } else {
      if (cur) out.push(cur);
      curBucket = bucket;
      cur = { ...c, time: bucket };
    }
  }
  if (cur) out.push(cur);
  return out;
}

async function resolveCexVenues(symbol: string): Promise<{ hasBinance: boolean; hasMexc: boolean }> {
  if (symbol === DEFAULT_SYMBOL) {
    return { hasBinance: true, hasMexc: true };
  }
  try {
    const catalog = await getCexCatalog();
    const entry = catalog.get(symbol);
    if (entry) {
      return {
        hasBinance: entry.cexSources.includes('binance'),
        hasMexc: entry.cexSources.includes('mexc'),
      };
    }
  } catch {
    // fallback below
  }
  return { hasBinance: true, hasMexc: true };
}

async function syncHistoricalKlinesCex(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const targetLimit = Math.min(Math.max(requestedLimit, 100), MAX_CHART_CANDLES);
  const venues = await resolveCexVenues(symbol);

  const nowMs = Date.now();

  // Dedicated fast sub-minute (1s, 5s, 10s, 15s, 30s, 45s) sync from Binance 1s klines + exact OHLCV resampling
  if (cfg.isSubMinute) {
    const bucketSec = cfg.cexResampleSec ?? 1;
    // Cap raw 1s bars to 30,000 (~8.3 hours of 1s data -> 30 fast parallel requests)
    const maxRaw1sBars = 30_000;
    const desiredRaw1s = Math.min(maxRaw1sBars, Math.max(300, targetLimit * bucketSec));
    const subTargetCandles = Math.max(100, Math.floor(desiredRaw1s / bucketSec));
    const subSourceLabel = bucketSec === 1 ? 'Binance 1s Live' : `Binance 1s -> ${intervalKey}`;

    const cacheKey = makeDatasetCacheKey({ marketType: 'cex', symbol }, intervalKey);
    const cached = loadDiskCache(cacheKey, intervalKey, subSourceLabel);
    const cachedNewestMs =
      cached && cached.count > 0 ? cached.buffer[(cached.count - 1) * FLOATS_PER_CANDLE] * 1000 : 0;

    if (
      cached &&
      cached.count >= subTargetCandles * 0.92 &&
      nowMs - cachedNewestMs < Math.max(3_000, cfg.ms)
    ) {
      onProgress?.({
        loaded: Math.min(cached.count, subTargetCandles),
        target: subTargetCandles,
        pct: 100,
        source: cached.source,
        fromCache: true,
      });
      return cached;
    }

    const raw1sMap = new Map<number, Candle>();
    const batchLimit = 1000;
    const windowSpanMs = batchLimit * 1_000;
    const desiredStartMs = nowMs - desiredRaw1s * 1_000;
    const windows: { startMs: number; endMs: number }[] = [];
    let cursorEnd = nowMs;
    while (cursorEnd > desiredStartMs) {
      const cursorStart = Math.max(desiredStartMs, cursorEnd - windowSpanMs);
      windows.push({ startMs: Math.floor(cursorStart), endMs: Math.floor(cursorEnd) });
      cursorEnd = cursorStart - 1;
    }

    let nextIdx = 0;
    let completed = 0;
    const totalWindows = windows.length;
    const worker = async () => {
      while (nextIdx < totalWindows) {
        const w = windows[nextIdx++];
        const url = `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=1s&startTime=${w.startMs}&endTime=${w.endMs}&limit=${batchLimit}`;
        try {
          const rows = await fetchJsonWithRetry<unknown[][]>(url, 8_000, 2);
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const c = parseKlineRow(r);
              if (Number.isFinite(c.time) && Number.isFinite(c.close)) {
                raw1sMap.set(c.time, c);
              }
            }
          }
        } catch {
          // tolerate single chunk error
        }
        completed++;
        if (completed % 3 === 0 || completed === totalWindows) {
          const pct = Math.min(99, Math.round((completed / Math.max(1, totalWindows)) * 100));
          onProgress?.({
            loaded: Math.min(Math.floor(raw1sMap.size / bucketSec), subTargetCandles),
            target: subTargetCandles,
            pct,
            source: subSourceLabel,
            fromCache: false,
          });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(10, Math.max(1, totalWindows)) }, () => worker()));

    const sorted1s = Array.from(raw1sMap.values()).sort((a, b) => a.time - b.time);
    if (sorted1s.length === 0) {
      throw new Error(`کندل ثانیه‌ای (${intervalKey}) برای نماد ${symbol} در بایننس موجود نیست.`);
    }
    const finalBars = bucketSec > 1 ? resampleCandles(sorted1s, bucketSec) : sorted1s;
    const ds = saveDiskCache(cacheKey, intervalKey, finalBars.slice(-FREE_MAX_CHART_CANDLES), subSourceLabel);
    onProgress?.({
      loaded: ds.count,
      target: subTargetCandles,
      pct: 100,
      source: subSourceLabel,
      fromCache: false,
    });
    return ds;
  }

  const maxPossible = Math.max(100, Math.floor((nowMs - CRYPTO_GENESIS_MS) / cfg.ms));
  const effectiveTarget = Math.min(targetLimit, maxPossible);

  const useBinance = venues.hasBinance && (targetLimit > 3000 || !venues.hasMexc);
  const sourceLabel = useBinance
    ? venues.hasMexc
      ? 'Binance Vision + MEXC Live'
      : 'Binance Vision'
    : 'MEXC Spot';

  const cacheKey = makeDatasetCacheKey({ marketType: 'cex', symbol }, intervalKey);
  const cached = loadDiskCache(cacheKey, intervalKey, sourceLabel);
  const cachedNewestMs =
    cached && cached.count > 0 ? cached.buffer[(cached.count - 1) * FLOATS_PER_CANDLE] * 1000 : 0;

  if (
    cached &&
    cached.count >= effectiveTarget * 0.96 &&
    (!useBinance || cached.source.includes('Binance')) &&
    nowMs - cachedNewestMs < Math.max(45_000, cfg.ms)
  ) {
    onProgress?.({
      loaded: Math.min(cached.count, effectiveTarget),
      target: effectiveTarget,
      pct: 100,
      source: cached.source,
      fromCache: true,
    });
    return cached;
  }

  const collected =
    cached && (!useBinance || cached.source.includes('Binance'))
      ? bufferToCandleMap(cached.buffer)
      : new Map<number, Candle>();

  if (!useBinance) {
    const mexcTarget = Math.min(effectiveTarget, 20_000);
    let endTime: number = nowMs;
    const maxPages = Math.ceil(mexcTarget / 500) + 2;
    let fetched = 0;
    let prevEarliest = Infinity;

    for (let p = 0; p < maxPages && fetched < mexcTarget; p++) {
      const batch = Math.min(500, mexcTarget - fetched);
      const startTime = Math.max(CRYPTO_GENESIS_MS, endTime - batch * cfg.ms);
      const params = new URLSearchParams({
        symbol,
        interval: cfg.mexc,
        limit: String(batch),
        startTime: String(Math.floor(startTime)),
        endTime: String(Math.floor(endTime)),
      });

      const rows = await fetchJsonWithRetry<unknown[][]>(`${MEXC_BASE}/api/v3/klines?${params.toString()}`);
      if (!Array.isArray(rows) || rows.length === 0) break;

      let earliest = Infinity;
      for (const r of rows) {
        const openMs = Number(r[0]);
        if (openMs < earliest) earliest = openMs;
        const c = parseKlineRow(r);
        if (Number.isFinite(c.time) && Number.isFinite(c.close)) {
          collected.set(c.time, c);
        }
      }
      fetched += rows.length;
      onProgress?.({
        loaded: Math.min(collected.size, mexcTarget),
        target: mexcTarget,
        pct: Math.min(99, Math.round((fetched / mexcTarget) * 100)),
        source: sourceLabel,
        fromCache: false,
      });

      if (rows.length < batch || !Number.isFinite(earliest) || earliest >= prevEarliest) break;
      prevEarliest = earliest;
      endTime = earliest - 1;
    }

    const sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
    const trimmed = sorted.slice(-MAX_CHART_CANDLES);
    const ds = saveDiskCache(cacheKey, intervalKey, trimmed, sourceLabel);
    onProgress?.({
      loaded: Math.min(ds.count, effectiveTarget),
      target: effectiveTarget,
      pct: 100,
      source: sourceLabel,
      fromCache: false,
    });
    return ds;
  }

  // Parallel Binance Vision REST sync (up to 300,000 candles)
  const batchLimit = 1000;
  const windowSpanMs = batchLimit * cfg.ms;
  const desiredStartMs = Math.max(CRYPTO_GENESIS_MS, nowMs - effectiveTarget * cfg.ms);

  const windows: { startMs: number; endMs: number }[] = [];
  const cachedOldestMs =
    cached && cached.count > 0 && cached.source.includes('Binance')
      ? cached.buffer[0] * 1000
      : Infinity;

  let cursorEnd = nowMs;
  while (cursorEnd > desiredStartMs) {
    const cursorStart = Math.max(desiredStartMs, cursorEnd - windowSpanMs);
    const alreadyCovered =
      Number.isFinite(cachedOldestMs) &&
      cursorStart >= cachedOldestMs &&
      cursorEnd <= cachedNewestMs - cfg.ms;

    if (!alreadyCovered) {
      windows.push({ startMs: Math.floor(cursorStart), endMs: Math.floor(cursorEnd) });
    }
    cursorEnd = cursorStart - 1;
  }

  const totalWindows = windows.length;
  let completedWindows = 0;
  const CONCURRENCY = 10;
  let nextIdx = 0;

  onProgress?.({
    loaded: Math.min(collected.size, effectiveTarget),
    target: effectiveTarget,
    pct: totalWindows === 0 ? 100 : Math.min(95, Math.round((collected.size / effectiveTarget) * 100)),
    source: sourceLabel,
    fromCache: false,
  });

  const worker = async () => {
    while (nextIdx < totalWindows) {
      const idx = nextIdx++;
      const w = windows[idx];
      const url = `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${cfg.binance}&startTime=${w.startMs}&endTime=${w.endMs}&limit=${batchLimit}`;
      try {
        const rows = await fetchJsonWithRetry<unknown[][]>(url, 10_000, 3);
        if (Array.isArray(rows)) {
          for (const r of rows) {
            const c = parseKlineRow(r);
            if (Number.isFinite(c.time) && Number.isFinite(c.close)) {
              collected.set(c.time, c);
            }
          }
        }
      } catch {
        // tolerate individual window timeout
      }
      completedWindows++;
      if (completedWindows % 3 === 0 || completedWindows === totalWindows) {
        const pct = Math.min(99, Math.round((completedWindows / Math.max(1, totalWindows)) * 100));
        onProgress?.({
          loaded: Math.min(collected.size, effectiveTarget),
          target: effectiveTarget,
          pct,
          source: sourceLabel,
          fromCache: false,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, totalWindows)) }, () => worker()));

  const sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
  const trimmed = sorted.slice(-FREE_MAX_CHART_CANDLES);
  const ds = saveDiskCache(cacheKey, intervalKey, trimmed, sourceLabel);

  onProgress?.({
    loaded: Math.min(ds.count, effectiveTarget),
    target: effectiveTarget,
    pct: 100,
    source: sourceLabel,
    fromCache: false,
  });

  return ds;
}

/**
 * Memory-efficient disk-streaming archive sync for VIP deep chart history (up to 3,000,000 candles).
 * Streams monthly Binance Vision ZIPs directly to a flat binary .deep.f64 file on disk in small
 * batches so Node RAM stays tiny even for 3,000,000 1m candles.
 */
async function syncDeepHistoricalKlinesCex(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  isAborted: () => boolean,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<DeepDiskMeta> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const targetLimit = Math.min(Math.max(requestedLimit, FREE_MAX_CHART_CANDLES), MAX_CHART_CANDLES);
  const nowMs = Date.now();
  const maxPossible = Math.max(100, Math.floor((nowMs - CRYPTO_GENESIS_MS) / cfg.ms));
  const effectiveTarget = Math.min(targetLimit, maxPossible);

  const sourceLabel = 'Binance Vision Archive (VIP 3M)';
  const cacheKey = makeDatasetCacheKey({ marketType: 'cex', symbol }, intervalKey);
  const existing = loadDeepDiskMeta(cacheKey);
  const existingNewestMs = existing ? existing.newestTime * 1000 : 0;

  if (
    existing &&
    existing.count >= effectiveTarget * 0.96 &&
    nowMs - existingNewestMs < Math.max(90_000, cfg.ms * 2)
  ) {
    onProgress?.({
      loaded: Math.min(existing.count, effectiveTarget),
      target: effectiveTarget,
      pct: 100,
      source: existing.source,
      fromCache: true,
    });
    return existing;
  }

  const desiredStartMs = Math.max(CRYPTO_GENESIS_MS, nowMs - effectiveTarget * cfg.ms);
  const startSec = Math.floor(desiredStartMs / 1000);
  const endSec = Math.floor(nowMs / 1000);
  const months = listMonthsInRange(desiredStartMs, nowMs);

  const dataPath = getDeepCacheFilePath(cacheKey);
  const metaPath = getDeepMetaFilePath(cacheKey);
  const tmpPath = `${dataPath}.${process.pid}.${Date.now()}.tmp`;

  let totalWritten = 0;
  let lastTime = -1;
  let oldestTime = 0;
  let newestTime = 0;
  let completedMonths = 0;

  onProgress?.({
    loaded: 0,
    target: effectiveTarget,
    pct: 2,
    source: sourceLabel,
    fromCache: false,
  });

  const BATCH_SIZE = 6;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    for (let base = 0; base < months.length; base += BATCH_SIZE) {
      if (isAborted()) {
        throw new Error('همگام‌سازی لغو شد.');
      }
      const batch = months.slice(base, base + BATCH_SIZE);
      const buffers = await Promise.all(
        batch.map((spec) =>
          loadMonthBuffer(symbol, intervalKey, cfg, spec, desiredStartMs, nowMs, isAborted)
        )
      );

      for (let bIdx = 0; bIdx < buffers.length; bIdx++) {
        const b = buffers[bIdx];
        completedMonths++;
        if (b && b.length >= FLOATS_PER_CANDLE) {
          const barCount = Math.floor(b.length / FLOATS_PER_CANDLE);
          const filtered = new Float64Array(barCount * FLOATS_PER_CANDLE);
          let outBars = 0;
          for (let i = 0; i < barCount; i++) {
            const srcOff = i * FLOATS_PER_CANDLE;
            const t = b[srcOff];
            if (t < startSec || t > endSec || t <= lastTime) continue;
            const dstOff = outBars * FLOATS_PER_CANDLE;
            filtered[dstOff] = t;
            filtered[dstOff + 1] = b[srcOff + 1];
            filtered[dstOff + 2] = b[srcOff + 2];
            filtered[dstOff + 3] = b[srcOff + 3];
            filtered[dstOff + 4] = b[srcOff + 4];
            filtered[dstOff + 5] = b[srcOff + 5];
            if (oldestTime === 0) oldestTime = t;
            newestTime = t;
            lastTime = t;
            outBars++;
          }
          if (outBars > 0) {
            const view = Buffer.from(filtered.buffer, 0, outBars * BYTES_PER_CANDLE);
            fs.writeSync(fd, view);
            totalWritten += outBars;
          }
        }
        const pct = Math.min(97, Math.max(3, Math.round((completedMonths / Math.max(1, months.length)) * 96)));
        onProgress?.({
          loaded: Math.min(totalWritten, effectiveTarget),
          target: effectiveTarget,
          pct,
          source: sourceLabel,
          fromCache: false,
        });
      }
    }
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
  fs.closeSync(fd);

  let finalCount = totalWritten;
  if (totalWritten > effectiveTarget) {
    // Stream-copy only the trailing effectiveTarget candles in 4MB chunks
    const dropCandles = totalWritten - effectiveTarget;
    const dropBytes = dropCandles * BYTES_PER_CANDLE;
    const trimTmp = `${dataPath}.trim.${process.pid}.${Date.now()}.tmp`;
    const rFd = fs.openSync(tmpPath, 'r');
    const wFd = fs.openSync(trimTmp, 'w');
    const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
    try {
      let readPos = dropBytes;
      const totalBytes = totalWritten * BYTES_PER_CANDLE;
      let firstChunk = true;
      while (readPos < totalBytes) {
        const toRead = Math.min(chunk.length, totalBytes - readPos);
        const n = fs.readSync(rFd, chunk, 0, toRead, readPos);
        if (n <= 0) break;
        if (firstChunk && n >= 8) {
          oldestTime = chunk.readDoubleLE(0);
          firstChunk = false;
        }
        fs.writeSync(wFd, chunk, 0, n);
        readPos += n;
      }
    } finally {
      fs.closeSync(rFd);
      fs.closeSync(wFd);
    }
    fs.unlinkSync(tmpPath);
    fs.renameSync(trimTmp, dataPath);
    finalCount = effectiveTarget;
  } else {
    fs.renameSync(tmpPath, dataPath);
  }

  const meta: DeepDiskMeta = {
    count: finalCount,
    oldestTime,
    newestTime,
    source: sourceLabel,
    updatedAt: Date.now(),
  };
  const metaTmp = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(metaTmp, JSON.stringify(meta), 'utf8');
  fs.renameSync(metaTmp, metaPath);

  onProgress?.({
    loaded: finalCount,
    target: effectiveTarget,
    pct: 100,
    source: sourceLabel,
    fromCache: false,
  });

  return meta;
}

const inFlightDexSync = new Map<string, Promise<CachedDataset>>();

async function syncHistoricalKlinesDex(
  chainId: string,
  pairAddress: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
  if (!chainMeta) {
    throw new Error(`شبکه ${chainId} برای دریافت کندل پشتیبانی نمی‌شود.`);
  }

  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const sourceLabel = `GeckoTerminal (${chainMeta.label})`;
  const cacheKey = makeDatasetCacheKey(
    { marketType: 'dex', symbol: `${chainId}:${pairAddress}`, chainId, pairAddress },
    intervalKey
  );

  // Deduplicate simultaneous syncs for the exact same pool + timeframe
  const existingFlight = inFlightDexSync.get(cacheKey);
  if (existingFlight) {
    const ds = await existingFlight;
    onProgress?.({
      loaded: ds.count,
      target: ds.count,
      pct: 100,
      source: ds.source,
      fromCache: true,
    });
    return ds;
  }

  const dexTarget = Math.min(Math.max(requestedLimit, 100), 10_000);
  const canUseTradingStrategy = Boolean(
    DEX_CHAIN_TO_TRADINGSTRATEGY[chainId] && INTERVAL_TO_TRADINGSTRATEGY[intervalKey]
  );
  const canUseTheGraph = Boolean(getTheGraphApiKey() && DEX_CHAIN_TO_PINAX[chainId] && INTERVAL_TO_PINAX[intervalKey]);
  const defaultSourceLabel = canUseTradingStrategy
    ? `TradingStrategy.ai (${chainMeta.label})`
    : sourceLabel;
  const cached = loadDiskCache(cacheKey, intervalKey, defaultSourceLabel);
  const nowMs = Date.now();
  const cachedNewestMs =
    cached && cached.count > 0 ? cached.buffer[(cached.count - 1) * FLOATS_PER_CANDLE] * 1000 : 0;

  // Reuse cached chart candles for up to 5 minutes (live SSE stream updates the current candle via DexScreener)
  // If TradingStrategy.ai is available and existing cache has <500 bars while user wants deeper history, allow upgrade
  const cacheDeepEnough = !canUseTradingStrategy || (cached?.count ?? 0) >= Math.min(dexTarget, 500);
  if (cached && cached.count >= 50 && cacheDeepEnough && nowMs - cachedNewestMs < Math.max(300_000, cfg.ms * 2)) {
    onProgress?.({
      loaded: cached.count,
      target: Math.max(cached.count, dexTarget),
      pct: 100,
      source: cached.source || defaultSourceLabel,
      fromCache: true,
    });
    return cached;
  }

  const runSync = async (): Promise<CachedDataset> => {
    // Seed with existing disk cache so partial refreshes or rate limits never lose history
    const collected = new Map<number, Candle>();
    if (cached && cached.count > 0 && !cfg.resampleSec) {
      for (const [t, c] of bufferToCandleMap(cached.buffer)) {
        collected.set(t, c);
      }
    }

    // ---------- PRIORITY 1: TradingStrategy.ai (FREE, 10,000 candles/req, Uniswap & PancakeSwap EVM pools) ----------
    let tsStaleHistory: Candle[] = [];
    let tsStaleSourceLabel = `TradingStrategy.ai (${chainMeta.label})`;
    let tsStaleIsSibling = false;

    if (canUseTradingStrategy) {
      const tsRes = await fetchTradingStrategyPoolCandles({
        chainId,
        pairAddress,
        intervalKey,
        targetBars: dexTarget,
        endSec: Math.floor(Date.now() / 1000),
        maxPages: 3,
        onProgress: (info) => {
          onProgress?.({
            loaded: info.loaded,
            target: dexTarget,
            pct: info.pct,
            source: `TradingStrategy.ai (${info.pairInfo.exchangeName})`,
            fromCache: false,
          });
        },
      });

      if (tsRes.candles.length >= 10) {
        const tsSourceLabel = tsRes.pairInfo
          ? `TradingStrategy.ai (${tsRes.pairInfo.exchangeName})`
          : `TradingStrategy.ai (${chainMeta.label})`;
        const tsMap = new Map<number, Candle>();
        for (const c of tsRes.candles) tsMap.set(c.time, c);
        const sortedTs = Array.from(tsMap.values()).sort((a, b) => a.time - b.time);
        const newestTsSec = sortedTs[sortedTs.length - 1].time;
        const staleLimitSec = Math.max(Math.floor(cfg.ms / 1000) * 8, 48 * 3600);
        const isFresh = Math.floor(Date.now() / 1000) - newestTsSec <= staleLimitSec;
        const isSibling = Boolean(tsRes.pairInfo?.isSiblingMatch);

        if (isFresh && !isSibling) {
          const ds = saveDiskCache(cacheKey, intervalKey, sortedTs, tsSourceLabel);
          onProgress?.({
            loaded: ds.count,
            target: ds.count,
            pct: 100,
            source: tsSourceLabel,
            fromCache: false,
          });
          return ds;
        }

        // Either chain indexer lagged (e.g. BSC) OR matched a sibling Uniswap/PancakeSwap pool for an unindexed DEX (e.g. Aerodrome/V4):
        // keep deep TradingStrategy history and combine with dense exact-pool bars from GeckoTerminal!
        tsStaleHistory = sortedTs;
        tsStaleSourceLabel = tsSourceLabel;
        tsStaleIsSibling = isSibling;
      }
    }

    // ---------- PRIORITY 2: GeckoTerminal OHLCV (FREE, 1,000 candles/page, up to 5 pages = 5,000 candles) ----------
    const baseGeckoPages = Math.min(5, Math.max(cfg.resampleSec ? 2 : 1, Math.ceil(dexTarget / 1000)));
    const pages = tsStaleHistory.length >= 10 && !tsStaleIsSibling ? (cfg.resampleSec ? 2 : 1) : baseGeckoPages;
    let fetchedAnyPage = false;
    let geckoErr: unknown = null;
    // Auto-select token=base vs token=quote when topping up stale TradingStrategy.ai history so prices align 100%
    const fetchGeckoTail = async (tokenSide: 'base' | 'quote'): Promise<Candle[]> => {
      const sideMap = new Map<number, Candle>();
      let sideBefore: number | undefined = undefined;
      for (let p = 0; p < pages; p++) {
        const params = new URLSearchParams({
          aggregate: String(cfg.geckoAgg),
          limit: '1000',
          currency: 'usd',
          token: tokenSide,
        });
        if (sideBefore !== undefined) {
          params.set('before_timestamp', String(sideBefore));
        }

        const url = `${GECKOTERMINAL_API}/networks/${encodeURIComponent(chainMeta.geckoNetwork)}/pools/${encodeURIComponent(pairAddress)}/ohlcv/${cfg.geckoTf}?${params.toString()}`;
        let payload: { data?: { attributes?: { ohlcv_list?: number[][] } } };
        try {
          payload = await fetchGeckoOhlcvJson<{
            data?: { attributes?: { ohlcv_list?: number[][] } };
          }>(url, {
            timeoutMs: 12_000,
            maxRetries: 4,
            onCooldownWait: (waitSec) => {
              onProgress?.({
                loaded: collected.size,
                target: dexTarget,
                pct: Math.min(85, Math.max(10, Math.round((p / pages) * 80))),
                source: `در انتظار رفع محدودیت سرور (${waitSec}s)...`,
                fromCache: false,
              });
            },
          });
        } catch (err) {
          geckoErr = err;
          break;
        }

        const list = payload.data?.attributes?.ohlcv_list;
        if (!Array.isArray(list) || list.length === 0) break;
        fetchedAnyPage = true;

        let oldestSec = Infinity;
        for (const row of list) {
          if (!Array.isArray(row) || row.length < 6) continue;
          const t = normalizeTimestampToSec(Number(row[0]));
          const o = Number(row[1]);
          const h = Number(row[2]);
          const l = Number(row[3]);
          const cl = Number(row[4]);
          const v = Number(row[5]);
          if (!Number.isFinite(t) || !Number.isFinite(cl)) continue;
          if (t < oldestSec) oldestSec = t;
          sideMap.set(t, { time: t, open: o, high: h, low: l, close: cl, volume: Number.isFinite(v) ? v : 0 });
        }

        onProgress?.({
          loaded: sideMap.size + tsStaleHistory.length,
          target: dexTarget,
          pct: Math.min(95, Math.round(((p + 1) / pages) * 90)),
          source: tsStaleHistory.length > 0 ? `${tsStaleSourceLabel} + GeckoTerminal` : sourceLabel,
          fromCache: false,
        });

        if (list.length < 950 || !Number.isFinite(oldestSec)) break;
        sideBefore = oldestSec;
      }
      let out = Array.from(sideMap.values()).sort((a, b) => a.time - b.time);
      if (cfg.resampleSec) out = resampleCandles(out, cfg.resampleSec);
      return out;
    };

    let geckoBars = await fetchGeckoTail('base');
    if (tsStaleHistory.length >= 10 && geckoBars.length > 0) {
      const tsLast = tsStaleHistory[tsStaleHistory.length - 1];
      const geckoLast = geckoBars[geckoBars.length - 1];
      const ratio =
        tsLast.close > 0 && geckoLast.close > 0
          ? Math.max(geckoLast.close / tsLast.close, tsLast.close / geckoLast.close)
          : Infinity;
      if (ratio > 4) {
        // Pool token0/token1 on GeckoTerminal is reversed vs DexScreener/TradingStrategy -> try token=quote!
        const quoteBars = await fetchGeckoTail('quote');
        if (quoteBars.length > 0) {
          const qLast = quoteBars[quoteBars.length - 1];
          const qRatio =
            tsLast.close > 0 && qLast.close > 0
              ? Math.max(qLast.close / tsLast.close, tsLast.close / qLast.close)
              : Infinity;
          if (qRatio <= 4) {
            geckoBars = quoteBars;
          }
        }
      }
    }

    if (tsStaleHistory.length >= 10) {
      const merged = new Map<number, Candle>();
      for (const c of tsStaleHistory) merged.set(c.time, c);
      const tsLast = tsStaleHistory[tsStaleHistory.length - 1];
      let stitched = false;
      if (geckoBars.length > 0) {
        const gLast = geckoBars[geckoBars.length - 1];
        const ratio =
          tsLast.close > 0 && gLast.close > 0
            ? Math.max(gLast.close / tsLast.close, tsLast.close / gLast.close)
            : Infinity;
        if (ratio <= 4) {
          for (const c of geckoBars) {
            if (tsStaleIsSibling || c.time > tsLast.time) {
              merged.set(c.time, c);
              stitched = true;
            }
          }
        }
      }
      const combined = Array.from(merged.values()).sort((a, b) => a.time - b.time);
      const finalLabel = stitched ? `${tsStaleSourceLabel} + GeckoTerminal` : tsStaleSourceLabel;
      const ds = saveDiskCache(cacheKey, intervalKey, combined, finalLabel);
      onProgress?.({
        loaded: ds.count,
        target: ds.count,
        pct: 100,
        source: finalLabel,
        fromCache: false,
      });
      return ds;
    }

    for (const c of geckoBars) collected.set(c.time, c);

    if (fetchedAnyPage && collected.size >= 10) {
      const sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
      const ds = saveDiskCache(cacheKey, intervalKey, sorted, sourceLabel);
      onProgress?.({
        loaded: ds.count,
        target: ds.count,
        pct: 100,
        source: sourceLabel,
        fromCache: false,
      });
      return ds;
    }

    // ---------- PRIORITY 3 (Last Resort): The Graph Token API ----------
    if (canUseTheGraph) {
      const tgLabel = `The Graph (${chainMeta.label})`;
      const tgTarget = Math.min(dexTarget, theGraphDetectedMaxLimit <= 50 ? 250 : 10_000);
      const tgCandles = await fetchTheGraphPoolCandles({
        chainId,
        pairAddress,
        intervalKey,
        targetBars: tgTarget,
        endSec: Math.floor(Date.now() / 1000),
        maxRequests: theGraphDetectedMaxLimit <= 50 ? 28 : 20,
        onProgress: (info) => {
          onProgress?.({
            loaded: info.loaded,
            target: tgTarget,
            pct: info.pct,
            source: tgLabel,
            fromCache: false,
          });
        },
      });

      if (tgCandles.length >= 10) {
        for (const c of tgCandles) {
          collected.set(c.time, c);
        }
        const sortedTg = Array.from(collected.values()).sort((a, b) => a.time - b.time);
        const ds = saveDiskCache(cacheKey, intervalKey, sortedTg, tgLabel);
        onProgress?.({
          loaded: ds.count,
          target: ds.count,
          pct: 100,
          source: tgLabel,
          fromCache: false,
        });
        return ds;
      }
    }

    // Final graceful fallback to existing disk cache if all live providers failed
    if (cached && cached.count > 0) {
      onProgress?.({
        loaded: cached.count,
        target: cached.count,
        pct: 100,
        source: `${cached.source || sourceLabel} (کش محلی)`,
        fromCache: true,
      });
      return cached;
    }

    if (geckoErr) {
      throw geckoErr;
    }

    let sorted = Array.from(collected.values()).sort((a, b) => a.time - b.time);
    if (cfg.resampleSec) {
      sorted = resampleCandles(sorted, cfg.resampleSec);
    }
    if (sorted.length === 0) {
      throw new Error('کندل تاریخی برای این استخر DEX یافت نشد (ممکن است استخر تازه ساخته شده باشد).');
    }

    const ds = saveDiskCache(cacheKey, intervalKey, sorted, sourceLabel);
    onProgress?.({
      loaded: ds.count,
      target: ds.count,
      pct: 100,
      source: sourceLabel,
      fromCache: false,
    });
    return ds;
  };

  const promise = runSync().finally(() => {
    if (inFlightDexSync.get(cacheKey) === promise) {
      inFlightDexSync.delete(cacheKey);
    }
  });
  inFlightDexSync.set(cacheKey, promise);
  return promise;
}

const inFlightForexSync = new Map<string, Promise<CachedDataset>>();

async function syncHistoricalKlinesForex(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const cacheKey = `forex_${symbol.toLowerCase()}_${intervalKey}`;
  const existing = loadDiskCache(cacheKey, intervalKey, 'Forex · Yahoo');
  const maxStaleMs = Math.max(cfg.ms * 2, 120_000);

  if (existing && existing.count >= 50 && Date.now() - existing.updatedAt < maxStaleMs) {
    if (existing.count >= requestedLimit || !getApiSecret('oanda')) {
      onProgress?.({
        loaded: existing.count,
        target: existing.count,
        pct: 100,
        source: existing.source,
        fromCache: true,
      });
      return existing;
    }
  }

  const existingInFlight = inFlightForexSync.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<CachedDataset> => {
    const { candles: freshCandles, source } = await fetchForexHistoricalCandles(
      symbol,
      intervalKey,
      requestedLimit,
      { onProgress }
    );

    // Merge with any previously cached older candles on disk so history only deepens over time
    const byTime = new Map<number, Candle>();
    if (existing && existing.count > 0) {
      for (let i = 0; i < existing.count; i++) {
        const off = i * FLOATS_PER_CANDLE;
        byTime.set(existing.buffer[off], {
          time: existing.buffer[off],
          open: existing.buffer[off + 1],
          high: existing.buffer[off + 2],
          low: existing.buffer[off + 3],
          close: existing.buffer[off + 4],
          volume: existing.buffer[off + 5],
        });
      }
    }
    for (const c of freshCandles) {
      byTime.set(c.time, c);
    }

    const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    const trimmed =
      merged.length > FREE_MAX_CHART_CANDLES
        ? merged.slice(merged.length - FREE_MAX_CHART_CANDLES)
        : merged;

    const ds = saveDiskCache(cacheKey, intervalKey, trimmed, source);
    onProgress?.({
      loaded: ds.count,
      target: ds.count,
      pct: 100,
      source: ds.source,
      fromCache: false,
    });
    return ds;
  })().finally(() => {
    inFlightForexSync.delete(cacheKey);
  });

  inFlightForexSync.set(cacheKey, task);
  return task;
}

const inFlightMexcFuturesSync = new Map<string, Promise<CachedDataset>>();

async function syncHistoricalKlinesMexcFutures(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const cacheKey = `mexc_futures_${symbol.toLowerCase()}_${intervalKey}`;
  const existing = loadDiskCache(cacheKey, intervalKey, 'MEXC Futures');
  const maxStaleMs = Math.max(cfg.ms * 2, 60_000);
  const stepSec = Math.max(60, Math.round(cfg.ms / 1000));

  // Verify continuity of the requested tail so any legacy disk cache with 2000-bar window gaps auto-heals once
  let existingHasTailGap = false;
  if (existing && existing.count >= 2) {
    const checkCount = Math.min(existing.count, Math.max(requestedLimit, 2000));
    const startIdx = existing.count - checkCount;
    for (let i = startIdx + 1; i < existing.count; i++) {
      const dt = existing.buffer[i * FLOATS_PER_CANDLE] - existing.buffer[(i - 1) * FLOATS_PER_CANDLE];
      if (dt > stepSec && dt <= stepSec * 4) {
        existingHasTailGap = true;
        break;
      }
    }
  }

  if (existing && !existingHasTailGap && existing.count >= requestedLimit && Date.now() - existing.updatedAt < maxStaleMs) {
    onProgress?.({
      loaded: existing.count,
      target: existing.count,
      pct: 100,
      source: existing.source,
      fromCache: true,
    });
    return existing;
  }

  const existingInFlight = inFlightMexcFuturesSync.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<CachedDataset> => {
    const fetchLimit = existingHasTailGap ? Math.max(requestedLimit, existing?.count ?? 0) : requestedLimit;
    const { candles: freshCandles, source } = await fetchMexcFuturesHistoricalCandles(
      symbol,
      intervalKey,
      fetchLimit,
      { onProgress }
    );

    const byTime = new Map<number, Candle>();
    const freshOldest = freshCandles.length > 0 ? freshCandles[0].time : Infinity;
    if (existing && existing.count > 0 && !existingHasTailGap) {
      for (let i = 0; i < existing.count; i++) {
        const off = i * FLOATS_PER_CANDLE;
        const t = existing.buffer[off];
        if (t < freshOldest) {
          byTime.set(t, {
            time: t,
            open: existing.buffer[off + 1],
            high: existing.buffer[off + 2],
            low: existing.buffer[off + 3],
            close: existing.buffer[off + 4],
            volume: existing.buffer[off + 5],
          });
        }
      }
    }
    for (const c of freshCandles) {
      byTime.set(c.time, c);
    }

    const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    const trimmed =
      merged.length > FREE_MAX_CHART_CANDLES
        ? merged.slice(merged.length - FREE_MAX_CHART_CANDLES)
        : merged;

    const ds = saveDiskCache(cacheKey, intervalKey, trimmed, source);
    onProgress?.({
      loaded: ds.count,
      target: ds.count,
      pct: 100,
      source: ds.source,
      fromCache: false,
    });
    return ds;
  })().finally(() => {
    inFlightMexcFuturesSync.delete(cacheKey);
  });

  inFlightMexcFuturesSync.set(cacheKey, task);
  return task;
}

const inFlightTabdealFuturesSync = new Map<string, Promise<CachedDataset>>();

async function syncHistoricalKlinesTabdealFutures(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const cacheKey = `tabdeal_futures_${symbol.toLowerCase()}_${intervalKey}`;
  const existing = loadDiskCache(cacheKey, intervalKey, 'Tabdeal Futures');
  const maxStaleMs = Math.max(cfg.ms * 2, 60_000);

  if (existing && existing.count >= requestedLimit && Date.now() - existing.updatedAt < maxStaleMs) {
    onProgress?.({
      loaded: existing.count,
      target: existing.count,
      pct: 100,
      source: existing.source,
      fromCache: true,
    });
    return existing;
  }

  const existingInFlight = inFlightTabdealFuturesSync.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<CachedDataset> => {
    const { candles: freshCandles, source } = await fetchTabdealFuturesHistoricalCandles(
      symbol,
      intervalKey,
      requestedLimit,
      { onProgress }
    );

    const byTime = new Map<number, Candle>();
    const freshOldest = freshCandles.length > 0 ? freshCandles[0].time : Infinity;
    if (existing && existing.count > 0) {
      for (let i = 0; i < existing.count; i++) {
        const off = i * FLOATS_PER_CANDLE;
        const t = existing.buffer[off];
        if (t < freshOldest) {
          byTime.set(t, {
            time: t,
            open: existing.buffer[off + 1],
            high: existing.buffer[off + 2],
            low: existing.buffer[off + 3],
            close: existing.buffer[off + 4],
            volume: existing.buffer[off + 5],
          });
        }
      }
    }
    for (const c of freshCandles) {
      byTime.set(c.time, c);
    }

    const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    const trimmed =
      merged.length > FREE_MAX_CHART_CANDLES
        ? merged.slice(merged.length - FREE_MAX_CHART_CANDLES)
        : merged;

    const ds = saveDiskCache(cacheKey, intervalKey, trimmed, source);
    onProgress?.({
      loaded: ds.count,
      target: ds.count,
      pct: 100,
      source: ds.source,
      fromCache: false,
    });
    return ds;
  })().finally(() => {
    inFlightTabdealFuturesSync.delete(cacheKey);
  });

  inFlightTabdealFuturesSync.set(cacheKey, task);
  return task;
}

const inFlightHyperliquidFuturesSync = new Map<string, Promise<CachedDataset>>();

async function resolveHyperliquidBinanceBackfill(
  coin: string
): Promise<{ binanceSymbol: string; initialPriceScale: number } | null> {
  const mapping = resolveHyperliquidArchiveMapping(coin);
  try {
    const catalog = await getCexCatalog(false);
    for (const candidate of mapping.binanceSymbols) {
      const entry = catalog.get(candidate);
      if (entry && entry.cexSources.includes('binance')) {
        return { binanceSymbol: candidate, initialPriceScale: mapping.initialPriceScale };
      }
    }
  } catch {
    // ignore catalog miss; fallback probe below
  }
  return null;
}

function findBoundaryCloseBefore(buf: Float64Array, hlOldestTimeSec: number): number | null {
  const count = Math.floor(buf.length / FLOATS_PER_CANDLE);
  if (count === 0) return null;
  let lastValidClose: number | null = null;
  for (let i = 0; i < count; i++) {
    const off = i * FLOATS_PER_CANDLE;
    const t = buf[off];
    if (t <= hlOldestTimeSec) {
      lastValidClose = buf[off + 4];
    } else {
      break;
    }
  }
  return lastValidClose;
}

async function syncHistoricalKlinesHyperliquidFutures(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const coin = await resolveExactHyperliquidCoin(symbol);
  const cacheKey = `hyperliquid_futures_${coin.toLowerCase()}_${intervalKey}`;
  const existing = loadDiskCache(cacheKey, intervalKey, 'Hyperliquid Perp');
  const maxStaleMs = Math.max(cfg.ms * 2, 60_000);
  const clampedTarget = Math.min(Math.max(100, requestedLimit), FREE_MAX_CHART_CANDLES);

  if (existing && existing.count >= clampedTarget * 0.96 && Date.now() - existing.updatedAt < maxStaleMs) {
    onProgress?.({
      loaded: Math.min(existing.count, clampedTarget),
      target: clampedTarget,
      pct: 100,
      source: existing.source,
      fromCache: true,
    });
    return existing;
  }

  const existingInFlight = inFlightHyperliquidFuturesSync.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<CachedDataset> => {
    onProgress?.({
      loaded: 0,
      target: clampedTarget,
      pct: 5,
      source: 'Hyperliquid Perp',
      fromCache: false,
    });

    const { candles: nativeCandles } = await fetchHyperliquidFuturesNativeCandles(
      coin,
      intervalKey,
      Math.min(clampedTarget, 5000)
    );

    const byTime = new Map<number, Candle>();
    const hlOldest = nativeCandles.length > 0 ? nativeCandles[0] : null;
    const hlOldestSec = hlOldest ? hlOldest.time : Math.floor(Date.now() / 1000);
    const hlOldestMs = hlOldestSec * 1000;

    let sourceLabel = 'Hyperliquid Perp';

    // Preserve any previously cached older candles before the native Hyperliquid window
    if (existing && existing.count > 0) {
      for (let i = 0; i < existing.count; i++) {
        const off = i * FLOATS_PER_CANDLE;
        const t = existing.buffer[off];
        if (t < hlOldestSec) {
          byTime.set(t, {
            time: t,
            open: existing.buffer[off + 1],
            high: existing.buffer[off + 2],
            low: existing.buffer[off + 3],
            close: existing.buffer[off + 4],
            volume: existing.buffer[off + 5],
          });
        }
      }
      if (byTime.size > 0 && existing.source.includes('+')) {
        sourceLabel = existing.source;
      }
    }

    // Backfill older history up to requestedLimit when more than Hyperliquid's 5,000-bar window is requested
    const totalAvailableNow = byTime.size + nativeCandles.length;
    if (clampedTarget > totalAvailableNow + 50 && hlOldest) {
      const neededOlder = clampedTarget - nativeCandles.length;
      const desiredStartMs = Math.max(CRYPTO_GENESIS_MS, hlOldestMs - (neededOlder + 64) * cfg.ms);
      const binanceBackfill = await resolveHyperliquidBinanceBackfill(coin);
      let backfilledCount = 0;

      if (binanceBackfill) {
        const histBuf = await loadCustomDateRangeBuffer(
          binanceBackfill.binanceSymbol,
          intervalKey,
          desiredStartMs,
          hlOldestMs + cfg.ms * 2,
          () => false,
          (p) => {
            onProgress?.({
              loaded: Math.min(clampedTarget, p.candlesLoaded + nativeCandles.length),
              target: clampedTarget,
              pct: Math.min(95, Math.max(10, p.pct)),
              source: 'Hyperliquid Perp + Archive',
              fromCache: false,
            });
          }
        );

        const boundaryClose = findBoundaryCloseBefore(histBuf, hlOldestSec);
        const scale =
          boundaryClose !== null
            ? calibrateHyperliquidStitchScale(boundaryClose, hlOldest.open, binanceBackfill.initialPriceScale)
            : null;

        if (scale !== null && histBuf.length >= FLOATS_PER_CANDLE) {
          const invScale = 1 / scale;
          const barCount = Math.floor(histBuf.length / FLOATS_PER_CANDLE);
          for (let i = 0; i < barCount; i++) {
            const off = i * FLOATS_PER_CANDLE;
            const t = histBuf[off];
            if (t >= hlOldestSec) break;
            byTime.set(t, {
              time: t,
              open: histBuf[off + 1] * scale,
              high: histBuf[off + 2] * scale,
              low: histBuf[off + 3] * scale,
              close: histBuf[off + 4] * scale,
              volume: histBuf[off + 5] * invScale,
            });
            backfilledCount++;
          }
          if (backfilledCount > 0) {
            sourceLabel = 'Hyperliquid Perp + Archive';
          }
        }
      }

      // Fallback for Hyperliquid-native / non-Binance coins (e.g. HYPE, FARTCOIN, PURR, POPCAT): backfill via MEXC Futures
      if (backfilledCount === 0) {
        const mapping = resolveHyperliquidArchiveMapping(coin);
        for (const mexcSym of mapping.mexcFuturesSymbols) {
          try {
            const mexcHist = await fetchMexcFuturesHistoricalCandles(
              mexcSym,
              intervalKey,
              Math.min(neededOlder + 100, FREE_MAX_CHART_CANDLES),
              {
                startMs: desiredStartMs,
                endMs: hlOldestMs + cfg.ms * 2,
                onProgress: (p) => {
                  onProgress?.({
                    loaded: Math.min(clampedTarget, p.loaded + nativeCandles.length),
                    target: clampedTarget,
                    pct: Math.min(95, Math.max(10, p.pct)),
                    source: 'Hyperliquid Perp + Archive',
                    fromCache: false,
                  });
                },
              }
            );
            if (mexcHist.candles.length > 0) {
              let boundaryClose: number | null = null;
              for (const c of mexcHist.candles) {
                if (c.time <= hlOldestSec) boundaryClose = c.close;
                else break;
              }
              const scale =
                boundaryClose !== null
                  ? calibrateHyperliquidStitchScale(boundaryClose, hlOldest.open, mapping.initialPriceScale)
                  : null;
              if (scale !== null) {
                const invScale = 1 / scale;
                for (const c of mexcHist.candles) {
                  if (c.time >= hlOldestSec) break;
                  byTime.set(c.time, {
                    time: c.time,
                    open: c.open * scale,
                    high: c.high * scale,
                    low: c.low * scale,
                    close: c.close * scale,
                    volume: c.volume * invScale,
                  });
                  backfilledCount++;
                }
                if (backfilledCount > 0) {
                  sourceLabel = 'Hyperliquid Perp + Archive';
                  break;
                }
              }
            }
          } catch {
            // tolerate missing MEXC contract; keep native Hyperliquid candles
          }
        }
      }
    }

    // Native Hyperliquid candles always overwrite any overlapping timestamps at the live tail
    for (const c of nativeCandles) {
      byTime.set(c.time, c);
    }

    const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    const trimmed =
      merged.length > FREE_MAX_CHART_CANDLES
        ? merged.slice(merged.length - FREE_MAX_CHART_CANDLES)
        : merged;

    const ds = saveDiskCache(cacheKey, intervalKey, trimmed, sourceLabel);
    onProgress?.({
      loaded: ds.count,
      target: Math.min(clampedTarget, ds.count),
      pct: 100,
      source: ds.source,
      fromCache: false,
    });
    return ds;
  })().finally(() => {
    inFlightHyperliquidFuturesSync.delete(cacheKey);
  });

  inFlightHyperliquidFuturesSync.set(cacheKey, task);
  return task;
}

/**
 * Disk-backed 3,000,000-candle Hyperliquid Perpetuals history sync:
 * Streams monthly Binance Vision archive ZIPs (with automatic price-scale calibration for kPEPE/kSHIB/etc.,
 * or MEXC Futures fallback for Hyperliquid-native coins like HYPE/FARTCOIN) straight to .deep.f64 on disk,
 * then stitches the authoritative native Hyperliquid candleSnapshot bars cleanly at the live tail.
 */
async function syncDeepHistoricalKlinesHyperliquidFutures(
  symbol: string,
  intervalKey: string,
  requestedLimit: number,
  isAborted: () => boolean,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<DeepDiskMeta> {
  const cfg = INTERVAL_CONFIG[intervalKey] ?? INTERVAL_CONFIG['15m'];
  const coin = await resolveExactHyperliquidCoin(symbol);
  const targetLimit = Math.min(Math.max(requestedLimit, FREE_MAX_CHART_CANDLES), MAX_CHART_CANDLES);
  const nowMs = Date.now();
  const maxPossible = Math.max(100, Math.floor((nowMs - CRYPTO_GENESIS_MS) / cfg.ms));
  const effectiveTarget = Math.min(targetLimit, maxPossible);

  const sourceLabel = 'Hyperliquid Perp + Archive (3M)';
  const cacheKey = makeDatasetCacheKey({ marketType: 'hyperliquid_futures', symbol: coin }, intervalKey);
  const existing = loadDeepDiskMeta(cacheKey);
  const existingNewestMs = existing ? existing.newestTime * 1000 : 0;

  if (
    existing &&
    existing.count >= effectiveTarget * 0.96 &&
    nowMs - existingNewestMs < Math.max(90_000, cfg.ms * 2)
  ) {
    onProgress?.({
      loaded: Math.min(existing.count, effectiveTarget),
      target: effectiveTarget,
      pct: 100,
      source: existing.source,
      fromCache: true,
    });
    return existing;
  }

  onProgress?.({
    loaded: 0,
    target: effectiveTarget,
    pct: 2,
    source: sourceLabel,
    fromCache: false,
  });

  // 1. Always fetch authoritative native Hyperliquid candles first
  const { candles: nativeCandles } = await fetchHyperliquidFuturesNativeCandles(coin, intervalKey, 5000, {
    isAborted,
  });
  if (isAborted()) {
    throw new Error('همگام‌سازی لغو شد.');
  }

  const hlOldest = nativeCandles.length > 0 ? nativeCandles[0] : null;
  const hlOldestSec = hlOldest ? hlOldest.time : Math.floor(nowMs / 1000);
  const hlOldestMs = hlOldestSec * 1000;

  const desiredStartMs = Math.max(CRYPTO_GENESIS_MS, nowMs - effectiveTarget * cfg.ms);
  const startSec = Math.floor(desiredStartMs / 1000);

  const dataPath = getDeepCacheFilePath(cacheKey);
  const metaPath = getDeepMetaFilePath(cacheKey);
  const tmpPath = `${dataPath}.${process.pid}.${Date.now()}.tmp`;

  let totalWritten = 0;
  let lastTime = -1;
  let oldestTime = 0;
  let newestTime = 0;
  let finalSourceLabel = nativeCandles.length > 0 ? 'Hyperliquid Perp' : sourceLabel;

  const writeCandlesToFd = (fd: number, bars: Candle[]) => {
    if (bars.length === 0) return;
    const filtered = new Float64Array(bars.length * FLOATS_PER_CANDLE);
    let outBars = 0;
    for (let i = 0; i < bars.length; i++) {
      const c = bars[i];
      if (!Number.isFinite(c.time) || c.time <= lastTime) continue;
      const dstOff = outBars * FLOATS_PER_CANDLE;
      filtered[dstOff] = c.time;
      filtered[dstOff + 1] = c.open;
      filtered[dstOff + 2] = c.high;
      filtered[dstOff + 3] = c.low;
      filtered[dstOff + 4] = c.close;
      filtered[dstOff + 5] = c.volume;
      if (oldestTime === 0) oldestTime = c.time;
      newestTime = c.time;
      lastTime = c.time;
      outBars++;
    }
    if (outBars > 0) {
      fs.writeSync(fd, Buffer.from(filtered.buffer, 0, outBars * BYTES_PER_CANDLE));
      totalWritten += outBars;
    }
  };

  const binanceBackfill = hlOldest ? await resolveHyperliquidBinanceBackfill(coin) : null;
  let verifiedScale: number | null = null;

  if (binanceBackfill && hlOldest && desiredStartMs < hlOldestMs) {
    // Calibrate price scale using the single boundary month right before hlOldestMs
    const probeStartMs = Math.max(desiredStartMs, hlOldestMs - 32 * 86_400_000);
    const probeMonths = listMonthsInRange(probeStartMs, hlOldestMs + cfg.ms * 2);
    const lastProbeSpec = probeMonths[probeMonths.length - 1];
    if (lastProbeSpec) {
      const probeBuf = await loadMonthBuffer(
        binanceBackfill.binanceSymbol,
        intervalKey,
        cfg,
        lastProbeSpec,
        probeStartMs,
        hlOldestMs + cfg.ms * 2,
        isAborted
      );
      const boundaryClose = findBoundaryCloseBefore(probeBuf, hlOldestSec);
      if (boundaryClose !== null) {
        verifiedScale = calibrateHyperliquidStitchScale(
          boundaryClose,
          hlOldest.open,
          binanceBackfill.initialPriceScale
        );
      }
    }
  }

  const fd = fs.openSync(tmpPath, 'w');
  try {
    if (binanceBackfill && verifiedScale !== null && desiredStartMs < hlOldestMs) {
      const invScale = 1 / verifiedScale;
      const months = listMonthsInRange(desiredStartMs, hlOldestMs);
      let completedMonths = 0;
      const BATCH_SIZE = 6;

      for (let base = 0; base < months.length; base += BATCH_SIZE) {
        if (isAborted()) {
          throw new Error('همگام‌سازی لغو شد.');
        }
        const batch = months.slice(base, base + BATCH_SIZE);
        const buffers = await Promise.all(
          batch.map((spec) =>
            loadMonthBuffer(
              binanceBackfill.binanceSymbol,
              intervalKey,
              cfg,
              spec,
              desiredStartMs,
              hlOldestMs,
              isAborted
            )
          )
        );

        for (let bIdx = 0; bIdx < buffers.length; bIdx++) {
          const b = buffers[bIdx];
          completedMonths++;
          if (b && b.length >= FLOATS_PER_CANDLE) {
            const barCount = Math.floor(b.length / FLOATS_PER_CANDLE);
            const filtered = new Float64Array(barCount * FLOATS_PER_CANDLE);
            let outBars = 0;
            for (let i = 0; i < barCount; i++) {
              const srcOff = i * FLOATS_PER_CANDLE;
              const t = b[srcOff];
              if (t < startSec || t >= hlOldestSec || t <= lastTime) continue;
              const dstOff = outBars * FLOATS_PER_CANDLE;
              filtered[dstOff] = t;
              filtered[dstOff + 1] = b[srcOff + 1] * verifiedScale;
              filtered[dstOff + 2] = b[srcOff + 2] * verifiedScale;
              filtered[dstOff + 3] = b[srcOff + 3] * verifiedScale;
              filtered[dstOff + 4] = b[srcOff + 4] * verifiedScale;
              filtered[dstOff + 5] = b[srcOff + 5] * invScale;
              if (oldestTime === 0) oldestTime = t;
              newestTime = t;
              lastTime = t;
              outBars++;
            }
            if (outBars > 0) {
              fs.writeSync(fd, Buffer.from(filtered.buffer, 0, outBars * BYTES_PER_CANDLE));
              totalWritten += outBars;
              finalSourceLabel = sourceLabel;
            }
          }
          const pct = Math.min(96, Math.max(4, Math.round((completedMonths / Math.max(1, months.length)) * 95)));
          onProgress?.({
            loaded: Math.min(totalWritten + nativeCandles.length, effectiveTarget),
            target: effectiveTarget,
            pct,
            source: sourceLabel,
            fromCache: false,
          });
        }
      }
    } else if (hlOldest && desiredStartMs < hlOldestMs) {
      // Non-Binance coin (e.g. HYPE, FARTCOIN, PURR): backfill deep history via MEXC Futures before native HL tail
      const mapping = resolveHyperliquidArchiveMapping(coin);
      for (const mexcSym of mapping.mexcFuturesSymbols) {
        try {
          const mexcHist = await fetchMexcFuturesHistoricalCandles(
            mexcSym,
            intervalKey,
            Math.min(effectiveTarget, FREE_MAX_CHART_CANDLES),
            {
              startMs: desiredStartMs,
              endMs: hlOldestMs + cfg.ms * 2,
              isAborted,
              onProgress: (p) => {
                onProgress?.({
                  loaded: Math.min(effectiveTarget, p.loaded + nativeCandles.length),
                  target: effectiveTarget,
                  pct: Math.min(95, Math.max(6, p.pct)),
                  source: sourceLabel,
                  fromCache: false,
                });
              },
            }
          );
          if (mexcHist.candles.length > 0) {
            let boundaryClose: number | null = null;
            for (const c of mexcHist.candles) {
              if (c.time <= hlOldestSec) boundaryClose = c.close;
              else break;
            }
            const scale =
              boundaryClose !== null
                ? calibrateHyperliquidStitchScale(boundaryClose, hlOldest.open, mapping.initialPriceScale)
                : null;
            if (scale !== null) {
              const invScale = 1 / scale;
              const olderBars: Candle[] = [];
              for (const c of mexcHist.candles) {
                if (c.time >= hlOldestSec) break;
                if (c.time < startSec) continue;
                olderBars.push({
                  time: c.time,
                  open: c.open * scale,
                  high: c.high * scale,
                  low: c.low * scale,
                  close: c.close * scale,
                  volume: c.volume * invScale,
                });
              }
              writeCandlesToFd(fd, olderBars);
              if (olderBars.length > 0) {
                finalSourceLabel = 'Hyperliquid Perp + Archive';
                break;
              }
            }
          }
        } catch {
          // keep native Hyperliquid candles
        }
      }
    }

    // 2. Append authoritative native Hyperliquid candles at the tail
    writeCandlesToFd(fd, nativeCandles);
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
  fs.closeSync(fd);

  let finalCount = totalWritten;
  if (totalWritten > effectiveTarget) {
    const dropCandles = totalWritten - effectiveTarget;
    const dropBytes = dropCandles * BYTES_PER_CANDLE;
    const trimTmp = `${dataPath}.trim.${process.pid}.${Date.now()}.tmp`;
    const rFd = fs.openSync(tmpPath, 'r');
    const wFd = fs.openSync(trimTmp, 'w');
    const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
    try {
      let readPos = dropBytes;
      const totalBytes = totalWritten * BYTES_PER_CANDLE;
      let firstChunk = true;
      while (readPos < totalBytes) {
        const toRead = Math.min(chunk.length, totalBytes - readPos);
        const n = fs.readSync(rFd, chunk, 0, toRead, readPos);
        if (n <= 0) break;
        if (firstChunk && n >= 8) {
          oldestTime = chunk.readDoubleLE(0);
          firstChunk = false;
        }
        fs.writeSync(wFd, chunk, 0, n);
        readPos += n;
      }
    } finally {
      fs.closeSync(rFd);
      fs.closeSync(wFd);
    }
    fs.unlinkSync(tmpPath);
    fs.renameSync(trimTmp, dataPath);
    finalCount = effectiveTarget;
  } else {
    fs.renameSync(tmpPath, dataPath);
  }

  const meta: DeepDiskMeta = {
    count: finalCount,
    oldestTime,
    newestTime,
    source: finalSourceLabel,
    updatedAt: Date.now(),
  };
  const metaTmp = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(metaTmp, JSON.stringify(meta), 'utf8');
  fs.renameSync(metaTmp, metaPath);

  onProgress?.({
    loaded: finalCount,
    target: Math.min(effectiveTarget, finalCount),
    pct: 100,
    source: finalSourceLabel,
    fromCache: false,
  });

  return meta;
}

async function syncHistoricalKlines(
  market: MarketRequest,
  intervalKey: string,
  requestedLimit: number,
  onProgress?: (info: { loaded: number; target: number; pct: number; source: string; fromCache: boolean }) => void
): Promise<CachedDataset> {
  if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
    return syncHistoricalKlinesDex(market.chainId, market.pairAddress, intervalKey, requestedLimit, onProgress);
  }
  if (market.marketType === 'forex') {
    return syncHistoricalKlinesForex(market.symbol, intervalKey, requestedLimit, onProgress);
  }
  if (market.marketType === 'mexc_futures') {
    return syncHistoricalKlinesMexcFutures(market.symbol, intervalKey, requestedLimit, onProgress);
  }
  if (market.marketType === 'tabdeal_futures') {
    return syncHistoricalKlinesTabdealFutures(market.symbol, intervalKey, requestedLimit, onProgress);
  }
  if (market.marketType === 'hyperliquid_futures') {
    return syncHistoricalKlinesHyperliquidFutures(market.symbol, intervalKey, requestedLimit, onProgress);
  }
  return syncHistoricalKlinesCex(market.symbol, intervalKey, requestedLimit, onProgress);
}

// ---------------- Live Ticker & Stream Helpers ----------------

async function fetchCexTicker(symbol: string): Promise<TickerPayload> {
  const venues = await resolveCexVenues(symbol);

  if (venues.hasMexc) {
    try {
      const raw = await fetchJsonWithRetry<RawTicker24h>(
        `${MEXC_BASE}/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`,
        6000,
        1
      );
      if (raw && raw.lastPrice) {
        const bidPrice = Number(raw.bidPrice);
        const askPrice = Number(raw.askPrice);
        return {
          symbol: raw.symbol || symbol,
          exchange: 'MEXC Spot',
          lastPrice: Number(raw.lastPrice),
          bidPrice: Number.isFinite(bidPrice) && bidPrice > 0 ? bidPrice : undefined,
          askPrice: Number.isFinite(askPrice) && askPrice > 0 ? askPrice : undefined,
          priceChange: Number(raw.priceChange),
          priceChangePercent: Number(raw.priceChangePercent) * 100,
          highPrice: Number(raw.highPrice),
          lowPrice: Number(raw.lowPrice),
          volume: Number(raw.volume),
          quoteVolume: Number(raw.quoteVolume),
          openPrice: Number(raw.openPrice),
          updatedAt: Date.now(),
        };
      }
    } catch {
      // fall through to Binance Vision
    }
  }

  const raw = await fetchJsonWithRetry<RawTicker24h>(
    `${BINANCE_VISION_API}/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`,
    6000,
    1
  );
  const bidPrice = Number(raw.bidPrice);
  const askPrice = Number(raw.askPrice);
  return {
    symbol: raw.symbol || symbol,
    exchange: 'Binance Spot',
    lastPrice: Number(raw.lastPrice),
    bidPrice: Number.isFinite(bidPrice) && bidPrice > 0 ? bidPrice : undefined,
    askPrice: Number.isFinite(askPrice) && askPrice > 0 ? askPrice : undefined,
    priceChange: Number(raw.priceChange),
    priceChangePercent: Number(raw.priceChangePercent),
    highPrice: Number(raw.highPrice),
    lowPrice: Number(raw.lowPrice),
    volume: Number(raw.volume),
    quoteVolume: Number(raw.quoteVolume),
    openPrice: Number(raw.openPrice),
    updatedAt: Date.now(),
  };
}

async function fetchDexTicker(chainId: string, pairAddress: string): Promise<TickerPayload> {
  const url = `${DEXSCREENER_API}/latest/dex/pairs/${encodeURIComponent(chainId)}/${encodeURIComponent(pairAddress)}`;
  const data = await fetchJsonWithRetry<{ pairs?: DexScreenerPair[] }>(url, 7000, 1);
  const p = data.pairs?.[0];
  if (!p) {
    throw new Error('اطلاعات استخر DEX در دسترس نیست.');
  }
  const price = Number(p.priceUsd) || 0;
  const pct = Number(p.priceChange?.h24 ?? 0);
  const openPrice = pct !== -100 ? price / (1 + pct / 100) : price;
  const chainLabel = DEX_CHAIN_TO_GECKO[chainId]?.label ?? chainId;
  const dexLabel = formatDexName(p.dexId ?? 'DEX', p.labels);

  return {
    symbol: `${p.baseToken?.symbol ?? 'TOKEN'}/${p.quoteToken?.symbol ?? 'USD'}`,
    exchange: `${dexLabel} · ${chainLabel}`,
    lastPrice: price,
    priceChange: price - openPrice,
    priceChangePercent: pct,
    highPrice: price,
    lowPrice: price,
    volume: Number(p.volume?.m5 ?? 0),
    quoteVolume: Number(p.volume?.h24 ?? 0),
    volume5mUsd: Number(p.volume?.m5 ?? 0),
    volume1hUsd: Number(p.volume?.h1 ?? 0),
    openPrice,
    liquidityUsd: Number(p.liquidity?.usd ?? 0),
    baseAddress: p.baseToken?.address,
    quoteAddress: p.quoteToken?.address,
    pairAddress: p.pairAddress || pairAddress,
    updatedAt: Date.now(),
  };
}

async function fetchMarketTicker(market: MarketRequest): Promise<TickerPayload> {
  if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
    return fetchDexTicker(market.chainId, market.pairAddress);
  }
  if (market.marketType === 'forex') {
    return fetchForexTicker(market.symbol);
  }
  if (market.marketType === 'mexc_futures') {
    return fetchMexcFuturesTicker(market.symbol);
  }
  if (market.marketType === 'tabdeal_futures') {
    return fetchTabdealFuturesTicker(market.symbol);
  }
  if (market.marketType === 'hyperliquid_futures') {
    return fetchHyperliquidFuturesTicker(market.symbol);
  }
  return fetchCexTicker(market.symbol);
}

// ---------------- API Routes ----------------

/**
 * GET /api/search?q=...
 * Multi-source deep search across CEX (Binance + MEXC) AND on-chain DEX pools
 * (DexPaprika paginated index + DexScreener multi-chain fan-out + GeckoTerminal fee enrichment)
 * supporting Persian aliases, chain-wide browsing, coin symbols, pairs, and smart contracts.
 */
const ALL_DEX_CATALOG_NETWORKS = [
  'ethereum',
  'solana',
  'base',
  'bsc',
  'arbitrum',
  'polygon',
  'avalanche',
  'optimism',
  'sui',
  'ton',
  'sonic',
  'linea',
  'zksync',
  'mantle',
  'berachain',
  'hyperevm',
  'tron',
  'aptos',
  'cronos',
  'fantom',
  'scroll',
  'sei',
  'celo',
  'robinhood',
] as const;

interface MultiChainDexCatalogSnapshot {
  updatedAt: number;
  pools: MarketPair[];
  ethNextCursor: string | null;
  ethHasNextPage: boolean;
}

let allDexCatalogCache: MultiChainDexCatalogSnapshot | null = null;
let allDexCatalogInFlight: Promise<MultiChainDexCatalogSnapshot> | null = null;

async function getAllMultiChainDexPools(forceFresh = false): Promise<MultiChainDexCatalogSnapshot> {
  const now = Date.now();
  const freshTtl = forceFresh ? 45_000 : 180_000;
  const staleTtl = 10 * 60_000;

  if (allDexCatalogCache && now - allDexCatalogCache.updatedAt < freshTtl) {
    return allDexCatalogCache;
  }

  // Stale-while-revalidate: return cached multi-chain DEX list immediately while refreshing in background
  if (!forceFresh && allDexCatalogCache && now - allDexCatalogCache.updatedAt < staleTtl) {
    if (!allDexCatalogInFlight) {
      void getAllMultiChainDexPools(true).catch(() => undefined);
    }
    return allDexCatalogCache;
  }

  if (allDexCatalogInFlight) {
    return allDexCatalogInFlight;
  }

  const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), ms);
      promise
        .then((val) => {
          clearTimeout(timer);
          resolve(val);
        })
        .catch(() => {
          clearTimeout(timer);
          resolve(fallback);
        });
    });

  const task = (async (): Promise<MultiChainDexCatalogSnapshot> => {
    const mergedDexMap = new Map<string, MarketPair>();
    const ingest = (p: MarketPair) => {
      const key = `${p.chainId}:${(p.pairAddress ?? '').toLowerCase()}`;
      const existing = mergedDexMap.get(key);
      mergedDexMap.set(key, existing ? mergeDexPoolRecords(existing, p) : p);
    };

    const emptyPage: DexPaprikaPageResult = { pools: [], hasNextPage: false, nextCursor: null };
    const trendingPromise = withTimeout(getTrendingDexPools(forceFresh), 3500, [] as MarketPair[]);

    let ethNextCursor: string | null = null;
    let ethHasNextPage = false;

    // Fetch all major DEX networks in 2 fast parallel waves with a strict 4s per-network cap
    const BATCH_SIZE = 12;
    for (let i = 0; i < ALL_DEX_CATALOG_NETWORKS.length; i += BATCH_SIZE) {
      const batch = ALL_DEX_CATALOG_NETWORKS.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (network) => {
          const page = await withTimeout(
            fetchDexPaprikaPools({
              network,
              limit: 100,
              forceFresh,
            }),
            4000,
            emptyPage
          );
          return { network, page };
        })
      );
      for (const { network, page } of results) {
        if (network === 'ethereum') {
          ethNextCursor = page.nextCursor;
          ethHasNextPage = page.hasNextPage;
        }
        for (const pool of page.pools) ingest(pool);
      }
    }

    const trendingDex = await trendingPromise;
    for (const tp of trendingDex) ingest(tp);

    await withTimeout(enrichDexPoolsMap(mergedDexMap, 'ethereum', 1, 2), 2500, undefined);

    const cleaned: MarketPair[] = [];
    for (const pool of mergedDexMap.values()) {
      if (pool.baseSymbol === 'TOKEN' && pool.quoteSymbol === 'USD') continue;
      const vol24h = pool.volume24hUsd ?? 0;
      const liq = pool.liquidityUsd ?? 0;
      if (vol24h < 10 && liq < 100) continue;
      if (vol24h < 50 && liq > 500_000) continue;
      cleaned.push(pool);
    }

    cleaned.sort((a, b) => {
      const scoreA = (a.volume24hUsd ?? 0) * 4 + Math.min(a.liquidityUsd ?? 0, Math.max((a.volume24hUsd ?? 0) * 12, 25_000));
      const scoreB = (b.volume24hUsd ?? 0) * 4 + Math.min(b.liquidityUsd ?? 0, Math.max((b.volume24hUsd ?? 0) * 12, 25_000));
      return scoreB - scoreA;
    });

    const snapshot: MultiChainDexCatalogSnapshot = {
      updatedAt: Date.now(),
      pools: cleaned,
      ethNextCursor,
      ethHasNextPage,
    };
    if (cleaned.length > 0) {
      allDexCatalogCache = snapshot;
    }
    return allDexCatalogCache ?? snapshot;
  })().finally(() => {
    allDexCatalogInFlight = null;
  });

  allDexCatalogInFlight = task;
  return task;
}

// Warm multi-chain DEX catalog in the background shortly after server boot so first open is instant
setTimeout(() => {
  void getAllMultiChainDexPools(false).catch(() => undefined);
}, 2500);

app.get('/api/search', async (req, res) => {
  try {
    const rawInput = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 128) : '';
    const effectiveQ = normalizeUserSearchQuery(rawInput);
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const dexOnlyMode = req.query.dexOnly === '1' || req.query.dexOnly === 'true';

    // Empty query in DEX-only mode -> return ALL multi-chain DEX pools directly without CEX/Forex overhead
    if (!effectiveQ && dexOnlyMode) {
      const multiDex = await getAllMultiChainDexPools(forceFresh);
      const dexList = multiDex.pools;
      res.json({
        query: '',
        normalizedQuery: '',
        isContractQuery: false,
        cexCount: 0,
        mexcFuturesCount: 0,
        tabdealFuturesCount: 0,
        hyperliquidFuturesCount: 0,
        dexCount: dexList.length,
        forexCount: 0,
        updatedAt: Date.now(),
        pagination: {
          hasMore: multiDex.ethHasNextPage,
          nextCursor: multiDex.ethNextCursor,
          network: 'ethereum',
        },
        pairs: dexList,
      });
      return;
    }

    const catalog = await getCexCatalog(forceFresh);

    // Empty query -> ALL active CEX Spot pairs + MEXC Futures + Tabdeal Futures + Hyperliquid Perp + Forex + ALL multi-chain DEX pools
    if (!effectiveQ) {
      const allCex: MarketPair[] = [];
      const seenCex = new Set<string>();
      for (const sym of POPULAR_CEX_SYMBOLS) {
        const entry = catalog.get(sym);
        if (entry) {
          allCex.push(catalogEntryToMarketPair(entry));
          seenCex.add(sym);
        }
      }
      const remainingCex = Array.from(catalog.values())
        .filter((e) => !seenCex.has(e.symbol) && e.lastPrice > 0)
        .sort((a, b) => {
          const aUsdt = a.quoteSymbol === 'USDT' ? 1 : 0;
          const bUsdt = b.quoteSymbol === 'USDT' ? 1 : 0;
          if (aUsdt !== bUsdt) return bUsdt - aUsdt;
          return b.quoteVolume - a.quoteVolume;
        });
      for (const entry of remainingCex) {
        allCex.push(catalogEntryToMarketPair(entry));
      }
      const [multiDex, forexPairs, mexcFuturesPairs, tabdealFuturesPairs, hyperliquidFuturesPairs] = await Promise.all([
        getAllMultiChainDexPools(forceFresh),
        searchForexPairs('', forceFresh).catch(() => [] as MarketPair[]),
        searchMexcFuturesPairs('', undefined, forceFresh).catch(() => [] as MarketPair[]),
        searchTabdealFuturesPairs('', undefined, forceFresh).catch(() => [] as MarketPair[]),
        searchHyperliquidFuturesPairs('', undefined, forceFresh).catch(() => [] as MarketPair[]),
      ]);
      const dexList = multiDex.pools;

      res.json({
        query: '',
        normalizedQuery: '',
        isContractQuery: false,
        cexCount: allCex.length,
        mexcFuturesCount: mexcFuturesPairs.length,
        tabdealFuturesCount: tabdealFuturesPairs.length,
        hyperliquidFuturesCount: hyperliquidFuturesPairs.length,
        dexCount: dexList.length,
        forexCount: forexPairs.length,
        updatedAt: Date.now(),
        pagination: {
          hasMore: multiDex.ethHasNextPage,
          nextCursor: multiDex.ethNextCursor,
          network: 'ethereum',
        },
        pairs: [...allCex, ...mexcFuturesPairs, ...tabdealFuturesPairs, ...hyperliquidFuturesPairs, ...forexPairs, ...dexList],
      });
      return;
    }

    const isContract = isContractAddressQuery(effectiveQ);
    const compactUpper = effectiveQ.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const lowerQ = effectiveQ.toLowerCase();
    const chainProfile = !isContract ? CHAIN_SEARCH_PROFILES[lowerQ] : undefined;

    const mergedDexMap = new Map<string, MarketPair>();
    const ingestPool = (pool: MarketPair | null) => {
      if (!pool) return;
      const normKey = `${pool.chainId}:${(pool.pairAddress ?? '').toLowerCase()}`;
      const existing = mergedDexMap.get(normKey);
      mergedDexMap.set(normKey, existing ? mergeDexPoolRecords(existing, pool) : pool);
    };

    let pagination: {
      hasMore: boolean;
      nextCursor: string | null;
      network: string;
      tokenAddress?: string;
    } | null = null;

    if (chainProfile) {
      // Deep 1,000-pool chain / native-asset discovery (e.g. ETH / ethereum / اتریوم / SOL / BNB / Base / Arbitrum)
      const dsQueries = [effectiveQ, ...chainProfile.extraDexQueries];
      const [
        paprika1000,
        paprikaTokenPage,
        geckoPools,
        geckoNetPools,
        ...dsResults
      ] = await Promise.all([
        fetchDexPaprika1000Pools(chainProfile.network, forceFresh),
        chainProfile.primaryTokenAddress
          ? fetchDexPaprikaPools({
              network: chainProfile.network,
              tokenAddress: chainProfile.primaryTokenAddress,
              detailed: true,
              limit: 100,
              forceFresh,
            })
          : Promise.resolve<DexPaprikaPageResult>({ pools: [], hasNextPage: false, nextCursor: null }),
        searchGeckoPoolsCached(effectiveQ, forceFresh),
        fetchGeckoNetworkPoolsCached(chainProfile.network, chainProfile.geckoDexIds, forceFresh),
        ...dsQueries.map((dq) =>
          fetchJsonWithRetry<{ pairs?: DexScreenerPair[] }>(
            `${DEXSCREENER_API}/latest/dex/search?q=${encodeURIComponent(dq)}`,
            8000,
            1
          )
            .then((p) => (Array.isArray(p.pairs) ? p.pairs.map(dexPairToMarketPair) : []))
            .catch(() => [] as (MarketPair | null)[])
        ),
        ...chainProfile.wrappedTokens.map((wt) => fetchDexScreenerTokenPairs(wt.chainId, wt.address)),
      ]);

      // Ingest richest sources first (DexScreener + Gecko network/search + detailed token page), then 1,000-pool network index
      for (const batch of dsResults) {
        for (const p of batch) ingestPool(p);
      }
      for (const gp of geckoNetPools) ingestPool(gp);
      for (const gp of geckoPools) ingestPool(gp);
      for (const pp of paprikaTokenPage.pools) ingestPool(pp);
      for (const pp of paprika1000.pools) ingestPool(pp);

      // Full 3-layer batch enrichment: DexScreener (up to ~1,050 pools) + GeckoTerminal (top 30) + On-Chain RPC fee()!
      await enrichDexPoolsMap(mergedDexMap, chainProfile.network, 1, 36);

      // Also enrich on-chain fees for major secondary EVM chains in results
      await Promise.all(
        ['base', 'arbitrum', 'bsc', 'optimism', 'robinhood', 'elysium']
          .filter((ch) => ch !== chainProfile.network)
          .map((ch) => enrichOnChainFeesEvm(mergedDexMap, ch))
      );

      pagination = paprika1000.nextCursor
        ? {
            hasMore: true,
            nextCursor: paprika1000.nextCursor,
            network: chainProfile.network,
          }
        : null;
    } else {
      // General coin, pair, or smart contract search
      const [dexPayload, geckoPools] = await Promise.all([
        fetchJsonWithRetry<{ pairs?: DexScreenerPair[] }>(
          `${DEXSCREENER_API}/latest/dex/search?q=${encodeURIComponent(effectiveQ)}`,
          8000,
          1
        ).catch(() => ({ pairs: [] as DexScreenerPair[] })),
        searchGeckoPoolsCached(effectiveQ, forceFresh),
      ]);

      const rawDexPairs = Array.isArray(dexPayload.pairs) ? dexPayload.pairs : [];
      for (const dp of rawDexPairs) ingestPool(dexPairToMarketPair(dp));
      for (const gp of geckoPools) ingestPool(gp);

      // Follow-up deep expansion: find the primary token contract(s) and pull up to 100 pools from DexPaprika + DexScreener token-pairs
      const topTokenCandidates: { chainId: string; tokenAddress: string }[] = [];
      const seenTokenKeys = new Set<string>();
      const sortedInitial = Array.from(mergedDexMap.values()).sort(
        (a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)
      );

      for (const p of sortedInitial) {
        if (!p.chainId || !p.baseAddress || !ADDRESS_REGEX.test(p.baseAddress)) continue;
        const tKey = `${p.chainId}:${p.baseAddress.toLowerCase()}`;
        if (seenTokenKeys.has(tKey)) continue;
        // Prefer exact symbol or contract match
        const matchesQuery =
          isContract
            ? p.baseAddress.toLowerCase() === lowerQ || (p.pairAddress ?? '').toLowerCase() === lowerQ
            : p.baseSymbol.toUpperCase() === compactUpper || topTokenCandidates.length === 0;
        if (matchesQuery) {
          seenTokenKeys.add(tKey);
          topTokenCandidates.push({ chainId: p.chainId, tokenAddress: p.baseAddress });
          if (topTokenCandidates.length >= 2) break;
        }
      }

      if (topTokenCandidates.length > 0) {
        const primaryTok = topTokenCandidates[0];
        const [paprikaTokPage, ...dsTokenBatches] = await Promise.all([
          fetchDexPaprikaPools({
            network: primaryTok.chainId,
            tokenAddress: primaryTok.tokenAddress,
            detailed: true,
            limit: 100,
            forceFresh,
          }),
          ...topTokenCandidates.map((tc) => fetchDexScreenerTokenPairs(tc.chainId, tc.tokenAddress)),
        ]);

        for (const batch of dsTokenBatches) {
          for (const p of batch) ingestPool(p);
        }
        for (const pp of paprikaTokPage.pools) ingestPool(pp);

        await enrichDexPoolsMap(mergedDexMap, primaryTok.chainId, 2, 6);

        if (paprikaTokPage.hasNextPage) {
          pagination = {
            hasMore: true,
            nextCursor: paprikaTokPage.nextCursor,
            network: primaryTok.chainId,
            tokenAddress: primaryTok.tokenAddress,
          };
        }
      } else {
        // Enrich on-chain fees on top EVM chains present in results
        const chains = new Set(Array.from(mergedDexMap.values()).map((p) => p.chainId).filter(Boolean) as string[]);
        await Promise.all(Array.from(chains).slice(0, 4).map((ch) => enrichOnChainFeesEvm(mergedDexMap, ch)));
      }
    }

    const dexPairs: MarketPair[] = [];
    for (const pool of mergedDexMap.values()) {
      // When browsing a specific blockchain (Base, Robinhood, Elysium, etc.), keep pools strictly on that network
      if (chainProfile?.strictChainFilter && pool.chainId !== chainProfile.network) continue;
      // Skip unresolved placeholder rows or dust pools
      if (pool.baseSymbol === 'TOKEN' && pool.quoteSymbol === 'USD') continue;
      const vol24h = pool.volume24hUsd ?? 0;
      const liq = pool.liquidityUsd ?? 0;
      if (vol24h < 10 && liq < 100) continue;
      // Filter spam pools with fake inflated liquidity and near-zero volume
      if (vol24h < 50 && liq > 500_000) continue;
      dexPairs.push(pool);
    }

    // Spam-proof ranking: prioritize real 24h volume + capped real liquidity + primary chain relevance + complete fee telemetry
    const primaryNet = chainProfile?.network;
    const rankScore = (p: MarketPair): number => {
      const vol = p.volume24hUsd ?? 0;
      const liq = Math.min(p.liquidityUsd ?? 0, Math.max(vol * 12, 25_000));
      const chainMult = primaryNet && p.chainId === primaryNet ? 1.5 : 1.0;
      const telemetryBonus = (p.feeTierPct !== null && p.feeTierPct !== undefined ? 1.15 : 1.0) * (p.volume5mUsd !== undefined ? 1.1 : 1.0);
      return (vol * 4 + liq) * chainMult * telemetryBonus;
    };
    dexPairs.sort((a, b) => rankScore(b) - rankScore(a));
    const topDex = dexPairs.slice(0, 1000);

    // 2. Match CEX pairs (directly by query, OR via matched token symbol when user pasted a contract address!)
    const cexTokensToMatch = new Set<string>();
    if (!isContract && compactUpper.length > 0) {
      cexTokensToMatch.add(compactUpper);
      if (lowerQ === 'ethereum') cexTokensToMatch.add('ETH');
      else if (lowerQ === 'solana') cexTokensToMatch.add('SOL');
      else if (lowerQ === 'polygon') cexTokensToMatch.add('POL');
      else if (lowerQ === 'arbitrum') cexTokensToMatch.add('ARB');
      else if (lowerQ === 'avalanche') cexTokensToMatch.add('AVAX');
      else if (lowerQ === 'optimism') cexTokensToMatch.add('OP');
    }
    if (isContract && topDex.length > 0) {
      const primarySym = topDex[0].baseSymbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (primarySym.length >= 2) {
        cexTokensToMatch.add(primarySym);
      }
    }

    const scoredCex: { entry: CexCatalogEntry; score: number }[] = [];
    if (cexTokensToMatch.size > 0) {
      for (const entry of catalog.values()) {
        let rank = 0;
        const nameLower = (entry.baseName ?? '').toLowerCase();

        for (const token of cexTokensToMatch) {
          let r = 0;
          if (!isContract) {
            if (entry.symbol === token) r = 1000;
            else if (entry.baseSymbol === token && entry.quoteSymbol === 'USDT') r = 950;
            else if (entry.baseSymbol === token) r = 880;
            else if (entry.quoteSymbol === token) r = 820;
            else if (nameLower && nameLower === lowerQ && entry.quoteSymbol === 'USDT') r = 850;
            else if (entry.symbol.startsWith(token)) r = 720;
            else if (entry.baseSymbol.startsWith(token)) r = 680;
            else if (nameLower && nameLower.includes(lowerQ)) r = 600;
            else if (token.length >= 3 && entry.symbol.includes(token)) r = 450;
          } else {
            if (entry.baseSymbol === token && entry.quoteSymbol === 'USDT') r = 900;
            else if (entry.baseSymbol === token) r = 800;
          }
          if (r > rank) rank = r;
        }

        if (rank > 0) {
          const quoteBoost = entry.quoteSymbol === 'USDT' ? 40 : entry.quoteSymbol === 'USDC' ? 20 : 0;
          const binanceBoost = entry.cexSources.includes('binance') ? 15 : 0;
          const volBoost = Math.min(35, Math.log10(Math.max(1, entry.quoteVolume)) * 3.5);
          scoredCex.push({ entry, score: rank + quoteBoost + binanceBoost + volBoost });
        }
      }
    }

    scoredCex.sort((a, b) => b.score - a.score);
    const topCex = scoredCex.slice(0, 500).map((s) => catalogEntryToMarketPair(s.entry));
    const [topForex, topMexcFutures, topTabdealFutures, topHyperliquidFutures] = await Promise.all([
      !isContract
        ? searchForexPairs(rawInput || effectiveQ, forceFresh).catch(() => [] as MarketPair[])
        : Promise.resolve([] as MarketPair[]),
      searchMexcFuturesPairs(effectiveQ || rawInput, cexTokensToMatch, forceFresh).catch(() => [] as MarketPair[]),
      searchTabdealFuturesPairs(effectiveQ || rawInput, cexTokensToMatch, forceFresh).catch(() => [] as MarketPair[]),
      searchHyperliquidFuturesPairs(effectiveQ || rawInput, cexTokensToMatch, forceFresh).catch(() => [] as MarketPair[]),
    ]);

    const hasExactForex =
      topForex.length > 0 &&
      (resolveForexSpec(rawInput) !== null ||
        /^(forex|fx|gold|silver|xau|xag|فارکس|طلا|نقره|یورو|پوند|نفت)$/i.test(rawInput.trim()));
    const isHyperliquidIntent = /(hyperliquid|هایپرلیکویید|هایپر\s*لیکویید|^hl$|^هایپر$)/i.test(rawInput.trim());
    const isTabdealIntent = /(tabdeal|tabdil|تبدیل)/i.test(rawInput.trim());
    const isFuturesIntent =
      /(\.p$|perp|futures?|فیوچرز|فیوچر)/i.test(rawInput.trim());

    const pairs = isContract
      ? [...topDex, ...topCex, ...topHyperliquidFutures, ...topMexcFutures, ...topTabdealFutures]
      : hasExactForex
        ? [...topForex, ...topCex, ...topHyperliquidFutures, ...topMexcFutures, ...topTabdealFutures, ...topDex]
        : isHyperliquidIntent
          ? [...topHyperliquidFutures, ...topMexcFutures, ...topTabdealFutures, ...topCex, ...topForex, ...topDex]
          : isTabdealIntent
            ? [...topTabdealFutures, ...topHyperliquidFutures, ...topMexcFutures, ...topCex, ...topForex, ...topDex]
            : isFuturesIntent
              ? [...topHyperliquidFutures, ...topMexcFutures, ...topTabdealFutures, ...topCex, ...topForex, ...topDex]
              : [...topCex, ...topHyperliquidFutures, ...topMexcFutures, ...topTabdealFutures, ...topForex, ...topDex];

    res.json({
      query: rawInput,
      normalizedQuery: effectiveQ,
      isContractQuery: isContract,
      cexCount: topCex.length,
      mexcFuturesCount: topMexcFutures.length,
      tabdealFuturesCount: topTabdealFutures.length,
      hyperliquidFuturesCount: topHyperliquidFutures.length,
      dexCount: topDex.length,
      forexCount: topForex.length,
      updatedAt: Date.now(),
      pagination,
      pairs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطا در جستجوی ارزها';
    res.status(502).json({ error: message });
  }
});

/**
 * GET /api/search/more?network=ethereum&cursor=...&tokenAddress=...
 * Cursor-paginated loader fetching the next 100 on-chain DEX pools + batch fee/volume enrichment.
 */
app.get('/api/search/more', async (req, res) => {
  try {
    const network = typeof req.query.network === 'string' ? req.query.network.trim().toLowerCase() : '';
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
    const tokenAddress = typeof req.query.tokenAddress === 'string' ? req.query.tokenAddress.trim() : undefined;

    if (!DEXPAPRIKA_SUPPORTED_NETWORKS.has(network)) {
      res.status(400).json({ error: 'شبکه انتخاب‌شده معتبر نیست.' });
      return;
    }
    if (!cursor || !CURSOR_REGEX.test(cursor)) {
      res.status(400).json({ error: 'نشانگر صفحه‌بندی نامعتبر است.' });
      return;
    }
    if (tokenAddress && !ADDRESS_REGEX.test(tokenAddress)) {
      res.status(400).json({ error: 'آدرس توکن نامعتبر است.' });
      return;
    }

    const page = await fetchDexPaprikaPools({
      network,
      tokenAddress,
      cursor,
      limit: 100,
    });

    const mergedMap = new Map<string, MarketPair>();
    for (const p of page.pools) {
      const key = `${p.chainId}:${(p.pairAddress ?? '').toLowerCase()}`;
      mergedMap.set(key, p);
    }

    await enrichDexPoolsMap(mergedMap, network, 1, 3);
    const pairs = Array.from(mergedMap.values());

    res.json({
      dexCount: pairs.length,
      updatedAt: Date.now(),
      pagination: {
        hasMore: page.hasNextPage,
        nextCursor: page.nextCursor,
        network,
        tokenAddress,
      },
      pairs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطا در بارگذاری استخرهای بیشتر';
    res.status(502).json({ error: message });
  }
});

// ---------------- DEX Trending Aggregator (1 Day to 30 Days, Per Network) ----------------

const TRENDING_FEATURED_NETWORKS = [
  'ethereum',
  'base',
  'robinhood',
  'elysium',
  'solana',
  'bsc',
  'arbitrum',
  'polygon',
  'optimism',
  'avalanche',
] as const;

interface DexScreenerBoostItem {
  chainId?: string;
  tokenAddress?: string;
}

let dexBoostsCache: { updatedAt: number; items: DexScreenerBoostItem[] } | null = null;

async function fetchDexScreenerBoostedTokens(forceFresh = false): Promise<DexScreenerBoostItem[]> {
  const now = Date.now();
  const ttl = forceFresh ? 15_000 : 60_000;
  if (dexBoostsCache && now - dexBoostsCache.updatedAt < ttl) {
    return dexBoostsCache.items;
  }
  try {
    const list = await fetchJsonWithRetry<DexScreenerBoostItem[]>(
      `${DEXSCREENER_API}/token-boosts/top/v1`,
      6000,
      1
    );
    const items = Array.isArray(list) ? list : [];
    if (items.length > 0) {
      dexBoostsCache = { updatedAt: now, items };
    }
    return items;
  } catch {
    return dexBoostsCache?.items ?? [];
  }
}

interface DexTrendingCacheEntry {
  updatedAt: number;
  payload: {
    network: string;
    days: number;
    updatedAt: number;
    dexCount: number;
    chainCounts: Record<string, number>;
    pairs: MarketPair[];
  };
}

const dexTrendingCache = new Map<string, DexTrendingCacheEntry>();

function computeTrendingScore(p: MarketPair, days: number, nowMs: number): number {
  const vol24 = p.volume24hUsd ?? 0;
  const vol7 = p.volume7dUsd ?? vol24 * Math.min(7, days);
  const vol30 = p.volume30dUsd ?? vol7 * 3.5;
  const vol5m = p.volume5mUsd ?? 0;
  const liq = Math.min(p.liquidityUsd ?? 0, Math.max(vol24 * 12, 50_000));
  const txBoost = 1 + Math.min(0.6, Math.log10(Math.max(1, p.txns24h ?? 0)) * 0.12);
  const absChg = Math.min(200, Math.abs(p.priceChange24h ?? 0));
  const momentumBoost = 1 + absChg / 250;

  // Boost breakout pools launched inside the user's chosen timeframe window (1d..30d)
  const cutoffMs = nowMs - days * 86_400_000;
  const isLaunchedInWindow = typeof p.pairCreatedAt === 'number' && p.pairCreatedAt >= cutoffMs;
  const freshLaunchBoost = isLaunchedInWindow ? 1.45 : 1.0;

  // Pick timeframe-appropriate primary volume metric
  let windowVol = vol24;
  if (days <= 2) {
    windowVol = vol24 + vol5m * 36;
  } else if (days <= 10) {
    const ratio = days / 7;
    windowVol = vol7 * ratio;
  } else {
    const ratio = days / 30;
    windowVol = vol30 * ratio;
  }

  const telemetryBonus =
    (p.feeTierPct !== null && p.feeTierPct !== undefined ? 1.08 : 1.0) *
    (p.volume5mUsd !== undefined ? 1.05 : 1.0);

  return (windowVol * 4 + liq * 0.6) * txBoost * momentumBoost * freshLaunchBoost * telemetryBonus;
}

/**
 * GET /api/dex-plus/pool-profile?chainId=...&pairAddress=...
 * Returns the real on-chain V3/Algebra tick-by-tick liquidity distribution (or estimated depth profile)
 * plus live pool fee tier and volume windows for DEX Plus LP range simulation.
 */
app.get('/api/dex-plus/pool-profile', async (req, res) => {
  try {
    const chainId = typeof req.query.chainId === 'string' ? req.query.chainId.trim().toLowerCase() : '';
    const pairAddress = typeof req.query.pairAddress === 'string' ? req.query.pairAddress.trim() : '';
    if (!chainId || !/^[a-z0-9_-]{2,32}$/.test(chainId)) {
      res.status(400).json({ ok: false, error: 'شناسه شبکه (chainId) نامعتبر است.' });
      return;
    }
    if (!pairAddress || !ADDRESS_REGEX.test(pairAddress)) {
      res.status(400).json({ ok: false, error: 'آدرس استخر دکس نامعتبر است.' });
      return;
    }

    const baseAddress =
      typeof req.query.baseAddress === 'string' && ADDRESS_REGEX.test(req.query.baseAddress.trim())
        ? req.query.baseAddress.trim()
        : undefined;
    const quoteAddress =
      typeof req.query.quoteAddress === 'string' && ADDRESS_REGEX.test(req.query.quoteAddress.trim())
        ? req.query.quoteAddress.trim()
        : undefined;
    const priceUsdHint = Number(req.query.priceUsd);
    const liquidityUsdHint = Number(req.query.liquidityUsd);
    const feeTierPctHint = Number(req.query.feeTierPct);
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';

    const profile = await getDexLiquidityProfile({
      chainId,
      pairAddress,
      rpcUrl: EVM_PUBLIC_RPC[chainId],
      baseAddress,
      quoteAddress,
      priceUsdHint: Number.isFinite(priceUsdHint) && priceUsdHint > 0 ? priceUsdHint : undefined,
      liquidityUsdHint: Number.isFinite(liquidityUsdHint) && liquidityUsdHint > 0 ? liquidityUsdHint : undefined,
      feeTierPctHint: Number.isFinite(feeTierPctHint) && feeTierPctHint > 0 ? feeTierPctHint : undefined,
      forceFresh,
    });
    res.json(profile);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطا در خواندن پروفایل نقدینگی استخر';
    res.status(502).json({ ok: false, error: message });
  }
});

// Admin-Only DEX LP Liquidity Manager & Auto-Rebalance Engine (Uniswap V3/V4 + PancakeSwap V3/Infinity)
registerAdminDexRebalanceRoutes(app, CACHE_DIR, accessControl, EVM_PUBLIC_RPC);

/**
 * GET /api/dex-trending?network=all|base|robinhood|elysium|...&days=1..30&fresh=0|1
 * Multi-source DEX Trending screener separated by blockchain network and configurable 1d–30d window.
 */
app.get('/api/dex-trending', async (req, res) => {
  try {
    const rawNetwork = typeof req.query.network === 'string' ? req.query.network.trim().toLowerCase() : 'all';
    const network = rawNetwork === 'all' || rawNetwork === '' ? 'all' : rawNetwork;
    if (network !== 'all' && !(network in DEX_CHAIN_TO_GECKO)) {
      res.status(400).json({ error: 'شبکه انتخاب‌شده پشتیبانی نمی‌شود.' });
      return;
    }

    const rawDays = Number(req.query.days ?? 1);
    const days = Number.isFinite(rawDays) ? Math.min(30, Math.max(1, Math.round(rawDays))) : 1;
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';

    const cacheKey = `${network}:${days}`;
    const now = Date.now();
    const ttl = forceFresh ? 15_000 : 45_000;
    const cached = dexTrendingCache.get(cacheKey);
    if (cached && now - cached.updatedAt < ttl) {
      res.json(cached.payload);
      return;
    }

    const orderBy: 'volume_usd_24h' | 'volume_usd_7d' | 'volume_usd_30d' =
      days <= 2 ? 'volume_usd_24h' : days <= 14 ? 'volume_usd_7d' : 'volume_usd_30d';
    // Round cutoff to the nearest 10 minutes so DexPaprika cache keys stay warm across refreshes
    const roundedCutoffMs = Math.floor((now - days * 86_400_000) / 600_000) * 600_000;
    const createdAfterIso = new Date(roundedCutoffMs).toISOString();

    const mergedMap = new Map<string, MarketPair>();
    const ingest = (pool: MarketPair | null) => {
      if (!pool || !pool.chainId || !pool.pairAddress) return;
      if (network !== 'all' && pool.chainId !== network) return;
      const key = `${pool.chainId}:${pool.pairAddress.toLowerCase()}`;
      const existing = mergedMap.get(key);
      mergedMap.set(key, existing ? mergeDexPoolRecords(existing, pool) : pool);
    };

    const boostedList = await fetchDexScreenerBoostedTokens(forceFresh);

    if (network === 'all') {
      // Aggregate trending pools across all featured networks in parallel
      const dpNetworks = TRENDING_FEATURED_NETWORKS.filter((n) => DEXPAPRIKA_SUPPORTED_NETWORKS.has(n));
      const [
        globalGeckoTrending,
        elysiumGecko,
        ...perChainBatches
      ] = await Promise.all([
        getTrendingDexPools(forceFresh),
        fetchGeckoNetworkPoolsCached('elysium', ELYSIUM_PROFILE.geckoDexIds, forceFresh),
        ...dpNetworks.map((net) =>
          fetchDexPaprikaPools({
            network: net,
            orderBy,
            detailed: true,
            limit: 40,
            forceFresh,
          }).then((r) => r.pools)
        ),
        ...(['ethereum', 'base', 'robinhood', 'solana', 'bsc', 'arbitrum'] as const).map((net) =>
          fetchDexPaprikaPools({
            network: net,
            orderBy,
            createdAfter: createdAfterIso,
            detailed: true,
            limit: 30,
            forceFresh,
          }).then((r) => r.pools)
        ),
        ...ELYSIUM_PROFILE.wrappedTokens.map((wt) => fetchDexScreenerTokenPairs(wt.chainId, wt.address)),
      ]);

      for (const p of globalGeckoTrending) ingest(p);
      for (const p of elysiumGecko) ingest(p);
      for (const batch of perChainBatches) {
        for (const p of batch) ingest(p);
      }

      // Enrich top boosted tokens across supported chains (up to 6 tokens)
      const boostTargets: { chainId: string; address: string }[] = [];
      const seenBoost = new Set<string>();
      for (const b of boostedList) {
        const ch = (b.chainId ?? '').toLowerCase();
        const addr = (b.tokenAddress ?? '').trim();
        if (!ch || !(ch in DEX_CHAIN_TO_GECKO) || !ADDRESS_REGEX.test(addr)) continue;
        const k = `${ch}:${addr.toLowerCase()}`;
        if (seenBoost.has(k)) continue;
        seenBoost.add(k);
        boostTargets.push({ chainId: ch, address: addr });
        if (boostTargets.length >= 6) break;
      }
      const boostBatches = await Promise.all(
        boostTargets.map((t) => fetchDexScreenerTokenPairs(t.chainId, t.address))
      );
      for (const batch of boostBatches) {
        for (const p of batch) ingest(p);
      }

      // Enrich per featured network with DexScreener batch pairs + On-Chain RPC fees (skip Gecko multi burst on 10-chain fan-out to avoid 429 backoff)
      await Promise.all(
        TRENDING_FEATURED_NETWORKS.map((net) => enrichDexPoolsMap(mergedMap, net, 0, 2))
      );
    } else {
      // Dedicated single-network deep DEX Trending discovery
      const profile = CHAIN_SEARCH_PROFILES[network];
      const networkBoosts = boostedList
        .filter((b) => (b.chainId ?? '').toLowerCase() === network && b.tokenAddress && ADDRESS_REGEX.test(b.tokenAddress))
        .slice(0, 6);

      const tasks: Promise<MarketPair[]>[] = [
        fetchGeckoNetworkPoolsCached(network, profile?.geckoDexIds, forceFresh),
      ];

      if (DEXPAPRIKA_SUPPORTED_NETWORKS.has(network)) {
        tasks.push(
          fetchDexPaprikaPools({
            network,
            orderBy,
            detailed: true,
            limit: 100,
            forceFresh,
          }).then((r) => r.pools),
          fetchDexPaprikaPools({
            network,
            orderBy,
            createdAfter: createdAfterIso,
            detailed: true,
            limit: 100,
            forceFresh,
          }).then((r) => r.pools)
        );
      } else if (profile?.wrappedTokens.length) {
        for (const wt of profile.wrappedTokens) {
          tasks.push(fetchDexScreenerTokenPairs(wt.chainId, wt.address));
        }
      }

      for (const b of networkBoosts) {
        tasks.push(fetchDexScreenerTokenPairs(network, b.tokenAddress!));
      }

      const batches = await Promise.all(tasks);
      for (const batch of batches) {
        for (const p of batch) ingest(p);
      }

      await enrichDexPoolsMap(mergedMap, network, 1, 10);
    }

    const validPools: MarketPair[] = [];
    const chainCounts: Record<string, number> = {};
    for (const pool of mergedMap.values()) {
      if (pool.baseSymbol === 'TOKEN' && pool.quoteSymbol === 'USD') continue;
      if (pool.baseSymbol.length > 32 || pool.quoteSymbol.length > 32) continue;
      const vol24h = pool.volume24hUsd ?? 0;
      const vol7d = pool.volume7dUsd ?? 0;
      const vol30d = pool.volume30dUsd ?? 0;
      const liq = pool.liquidityUsd ?? 0;
      if (Math.max(vol24h, vol7d, vol30d) < 10 && liq < 100) continue;
      if (vol24h < 50 && vol7d < 200 && liq > 500_000) continue;
      validPools.push(pool);
      if (pool.chainId) {
        chainCounts[pool.chainId] = (chainCounts[pool.chainId] ?? 0) + 1;
      }
    }

    validPools.sort((a, b) => computeTrendingScore(b, days, now) - computeTrendingScore(a, days, now));
    const maxRows = network === 'all' ? 400 : 250;
    const pairs = validPools.slice(0, maxRows);

    const payload = {
      network,
      days,
      updatedAt: Date.now(),
      dexCount: pairs.length,
      chainCounts,
      pairs,
    };

    if (dexTrendingCache.size > 60) {
      const oldestKey = dexTrendingCache.keys().next().value;
      if (oldestKey) dexTrendingCache.delete(oldestKey);
    }
    dexTrendingCache.set(cacheKey, { updatedAt: now, payload });

    res.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطا در دریافت لیست دکس ترند';
    res.status(502).json({ error: message });
  }
});

/**
 * POST /api/backtest-range
 * Streams real-time SSE progress while fetching arbitrary date ranges on CEX pairs (2017–now)
 * OR on-chain DEX pools (up to 180 days via GeckoTerminal + disk cache) strictly for server-side backtesting.
 */
app.post('/api/backtest-range', async (req, res) => {
  const canUseRangeBacktest = await accessControl.checkRequestCanUseFeature(req, 'range_backtest');
  if (!canUseRangeBacktest) {
    res.status(403).json({
      error:
        'بکتست بازه تاریخ دستی مخصوص کاربران پرمیوم یا دوره ترایال ۷ روزه است. با جیمیل وارد شوید یا ولت دارای توکن را متصل کنید.',
      code: 'PREMIUM_REQUIRED',
    });
    return;
  }

  const body = req.body as {
    marketType?: string;
    symbol?: string;
    chainId?: string;
    pairAddress?: string;
    interval?: string;
    startDate?: string;
    endDate?: string;
    script?: string;
    settings?: BacktestSettings;
  };

  let market: MarketRequest;
  try {
    market = parseMarketQuery({
      marketType:
        body.marketType === 'dex'
          ? 'dex'
          : body.marketType === 'forex'
            ? 'forex'
            : body.marketType === 'mexc_futures'
              ? 'mexc_futures'
              : body.marketType === 'tabdeal_futures'
                ? 'tabdeal_futures'
                : body.marketType === 'hyperliquid_futures'
                  ? 'hyperliquid_futures'
                  : 'cex',
      symbol: body.symbol,
      chainId: body.chainId,
      pairAddress: body.pairAddress,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'مشخصات جفت‌ارز نامعتبر است.' });
    return;
  }

  const interval =
    typeof body.interval === 'string' && body.interval in INTERVAL_CONFIG ? body.interval : '15m';
  const startMs = Date.parse(`${body.startDate ?? '2019-01-01'}T00:00:00Z`);
  const endMs = Date.parse(`${body.endDate ?? new Date().toISOString().slice(0, 10)}T23:59:59Z`);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    res.status(400).json({ error: 'بازه تاریخ واردشده نامعتبر است (تاریخ شروع باید قبل از تاریخ پایان باشد).' });
    return;
  }

  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: 'کد استراتژی خالی است.' });
    return;
  }

  const settings = sanitizeServerBacktestSettings(body.settings);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let aborted = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      aborted = true;
    }
  });

  const sendEvent = (payload: unknown) => {
    if (!aborted) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const t0 = Date.now();
  try {
    let buffer: Float64Array;
    let dataSource = 'Binance Vision Archive';

    if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
      const dexRange = await loadDexDateRangeBuffer(
        market.chainId,
        market.pairAddress,
        interval,
        startMs,
        endMs,
        () => aborted,
        (progress) => {
          sendEvent({ type: 'progress', stage: 'downloading', ...progress });
        }
      );
      buffer = dexRange.buffer;
      dataSource = dexRange.source;
    } else if (market.marketType === 'forex') {
      const forexRange = await fetchForexHistoricalCandles(market.symbol, interval, 100_000, {
        startMs,
        endMs,
        isAborted: () => aborted,
        onProgress: (progress) => {
          sendEvent({
            type: 'progress',
            stage: 'downloading',
            candlesLoaded: progress.loaded,
            pct: Math.min(92, progress.pct),
          });
        },
      });
      const startSec = Math.floor(startMs / 1000);
      const endSec = Math.floor(endMs / 1000);
      const filtered = forexRange.candles.filter((c) => c.time >= startSec && c.time <= endSec);
      const chosen = filtered.length >= 30 ? filtered : forexRange.candles;
      buffer = new Float64Array(chosen.length * FLOATS_PER_CANDLE);
      for (let i = 0; i < chosen.length; i++) {
        const c = chosen[i];
        const off = i * FLOATS_PER_CANDLE;
        buffer[off] = c.time;
        buffer[off + 1] = c.open;
        buffer[off + 2] = c.high;
        buffer[off + 3] = c.low;
        buffer[off + 4] = c.close;
        buffer[off + 5] = c.volume;
      }
      dataSource = forexRange.source;
    } else if (market.marketType === 'mexc_futures' || market.marketType === 'tabdeal_futures') {
      const futRange =
        market.marketType === 'tabdeal_futures'
          ? await fetchTabdealFuturesHistoricalCandles(market.symbol, interval, 300_000, {
              startMs,
              endMs,
              isAborted: () => aborted,
              onProgress: (progress) => {
                sendEvent({
                  type: 'progress',
                  stage: 'downloading',
                  candlesLoaded: progress.loaded,
                  pct: Math.min(92, progress.pct),
                });
              },
            })
          : await fetchMexcFuturesHistoricalCandles(market.symbol, interval, 300_000, {
              startMs,
              endMs,
              isAborted: () => aborted,
              onProgress: (progress) => {
                sendEvent({
                  type: 'progress',
                  stage: 'downloading',
                  candlesLoaded: progress.loaded,
                  pct: Math.min(92, progress.pct),
                });
              },
            });
      const startSec = Math.floor(startMs / 1000);
      const endSec = Math.floor(endMs / 1000);
      const filtered = futRange.candles.filter((c) => c.time >= startSec && c.time <= endSec);
      const chosen = filtered.length >= 30 ? filtered : futRange.candles;
      buffer = new Float64Array(chosen.length * FLOATS_PER_CANDLE);
      for (let i = 0; i < chosen.length; i++) {
        const c = chosen[i];
        const off = i * FLOATS_PER_CANDLE;
        buffer[off] = c.time;
        buffer[off + 1] = c.open;
        buffer[off + 2] = c.high;
        buffer[off + 3] = c.low;
        buffer[off + 4] = c.close;
        buffer[off + 5] = c.volume;
      }
      dataSource = futRange.source;
    } else if (market.marketType === 'hyperliquid_futures') {
      const coin = await resolveExactHyperliquidCoin(market.symbol);
      const cfg = INTERVAL_CONFIG[interval] ?? INTERVAL_CONFIG['15m'];
      const { candles: nativeCandles } = await fetchHyperliquidFuturesNativeCandles(coin, interval, 5000, {
        isAborted: () => aborted,
      });
      const hlOldest = nativeCandles.length > 0 ? nativeCandles[0] : null;
      const hlOldestSec = hlOldest ? hlOldest.time : Math.floor(Date.now() / 1000);
      const startSec = Math.floor(startMs / 1000);
      const endSec = Math.floor(endMs / 1000);

      const byTime = new Map<number, Candle>();
      dataSource = 'Hyperliquid Perp';

      if (startSec < hlOldestSec && hlOldest) {
        const binanceBackfill = await resolveHyperliquidBinanceBackfill(coin);
        let backfilled = 0;
        if (binanceBackfill) {
          const histBuf = await loadCustomDateRangeBuffer(
            binanceBackfill.binanceSymbol,
            interval,
            startMs,
            Math.max(endMs, hlOldestSec * 1000 + cfg.ms * 2),
            () => aborted,
            (progress) => {
              sendEvent({ type: 'progress', stage: 'downloading', unit: 'month', ...progress });
            }
          );
          const boundaryClose = findBoundaryCloseBefore(histBuf, hlOldestSec);
          const scale =
            boundaryClose !== null
              ? calibrateHyperliquidStitchScale(boundaryClose, hlOldest.open, binanceBackfill.initialPriceScale)
              : null;
          if (scale !== null) {
            const invScale = 1 / scale;
            const barCount = Math.floor(histBuf.length / FLOATS_PER_CANDLE);
            for (let i = 0; i < barCount; i++) {
              const off = i * FLOATS_PER_CANDLE;
              const t = histBuf[off];
              if (t < startSec || t > endSec || t >= hlOldestSec) continue;
              byTime.set(t, {
                time: t,
                open: histBuf[off + 1] * scale,
                high: histBuf[off + 2] * scale,
                low: histBuf[off + 3] * scale,
                close: histBuf[off + 4] * scale,
                volume: histBuf[off + 5] * invScale,
              });
              backfilled++;
            }
            if (backfilled > 0) dataSource = 'Hyperliquid Perp + Archive';
          }
        }
        if (backfilled === 0) {
          const mapping = resolveHyperliquidArchiveMapping(coin);
          for (const mexcSym of mapping.mexcFuturesSymbols) {
            try {
              const mexcHist = await fetchMexcFuturesHistoricalCandles(mexcSym, interval, 300_000, {
                startMs,
                endMs: Math.max(endMs, hlOldestSec * 1000 + cfg.ms * 2),
                isAborted: () => aborted,
                onProgress: (progress) => {
                  sendEvent({
                    type: 'progress',
                    stage: 'downloading',
                    candlesLoaded: progress.loaded,
                    pct: Math.min(92, progress.pct),
                  });
                },
              });
              let boundaryClose: number | null = null;
              for (const c of mexcHist.candles) {
                if (c.time <= hlOldestSec) boundaryClose = c.close;
                else break;
              }
              const scale =
                boundaryClose !== null
                  ? calibrateHyperliquidStitchScale(boundaryClose, hlOldest.open, mapping.initialPriceScale)
                  : null;
              if (scale !== null) {
                const invScale = 1 / scale;
                for (const c of mexcHist.candles) {
                  if (c.time < startSec || c.time > endSec || c.time >= hlOldestSec) continue;
                  byTime.set(c.time, {
                    time: c.time,
                    open: c.open * scale,
                    high: c.high * scale,
                    low: c.low * scale,
                    close: c.close * scale,
                    volume: c.volume * invScale,
                  });
                  backfilled++;
                }
                if (backfilled > 0) {
                  dataSource = 'Hyperliquid Perp + Archive';
                  break;
                }
              }
            } catch {
              // ignore missing MEXC contract
            }
          }
        }
      }

      for (const c of nativeCandles) {
        if (c.time >= startSec && c.time <= endSec) {
          byTime.set(c.time, c);
        }
      }
      const chosen = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
      buffer = new Float64Array(chosen.length * FLOATS_PER_CANDLE);
      for (let i = 0; i < chosen.length; i++) {
        const c = chosen[i];
        const off = i * FLOATS_PER_CANDLE;
        buffer[off] = c.time;
        buffer[off + 1] = c.open;
        buffer[off + 2] = c.high;
        buffer[off + 3] = c.low;
        buffer[off + 4] = c.close;
        buffer[off + 5] = c.volume;
      }
    } else {
      buffer = await loadCustomDateRangeBuffer(
        market.symbol,
        interval,
        startMs,
        endMs,
        () => aborted,
        (progress) => {
          sendEvent({ type: 'progress', stage: 'downloading', unit: 'month', ...progress });
        }
      );
    }

    if (aborted) return;

    const candleCount = Math.floor(buffer.length / FLOATS_PER_CANDLE);
    if (candleCount < 30) {
      sendEvent({
        type: 'error',
        message:
          market.marketType === 'dex'
            ? 'در این بازه تاریخی کندل کافی برای این استخر DEX یافت نشد (ممکن است استخر در این بازه هنوز ساخته نشده باشد).'
            : market.marketType === 'forex'
              ? `در این بازه تاریخی کندل کافی برای ${market.symbol} در تایم‌فریم ${interval} موجود نیست (برای تایم‌فریم‌های کوتاه بدون کلید OANDA معمولاً ۶۰ روز اخیر در دسترس است).`
              : market.marketType === 'mexc_futures'
                ? `در این بازه تاریخی کندل کافی برای قرارداد فیوچرز ${market.symbol} در MEXC یافت نشد.`
                : market.marketType === 'tabdeal_futures'
                  ? `در این بازه تاریخی کندل کافی برای قرارداد فیوچرز ${market.symbol} در تبدیل یافت نشد.`
                  : market.marketType === 'hyperliquid_futures'
                    ? `در این بازه تاریخی کندل کافی برای قرارداد فیوچرز ${market.symbol} در هایپرلیکویید یافت نشد.`
                    : `در این بازه تاریخی کندل کافی برای ${market.symbol} در آرشیو یافت نشد (ممکن است تاریخ لیست شدن ارز جدیدتر باشد یا فقط در MEXC لیست باشد).`,
      });
      res.end();
      return;
    }

    sendEvent({
      type: 'progress',
      stage: 'running',
      candlesLoaded: candleCount,
      pct: 96,
    });

    await new Promise((r) => setImmediate(r));
    if (aborted) return;

    const result = runPineBacktestFromBuffer(body.script, buffer, settings, {
      includePlots: false,
      includeMarkers: false,
      maxTrades: 2000,
    });

    if (aborted) return;

    const oldestTime = buffer[0];
    const newestTime = buffer[(candleCount - 1) * FLOATS_PER_CANDLE];

    sendEvent({
      type: 'done',
      symbol: market.symbol,
      interval,
      candleCount,
      oldestTime,
      newestTime,
      elapsedMs: Date.now() - t0,
      source: dataSource,
      result,
    });
    res.end();
  } catch (err) {
    if (!aborted) {
      const message = err instanceof Error ? err.message : 'خطا در اجرای بکتست بازه تاریخی';
      sendEvent({ type: 'error', message });
      res.end();
    }
  }
});

/**
 * POST /api/backtest-deep
 * Runs the Pine Script strategy live on the ENTIRE selected chart history span
 * (e.g., all 3,000,000 cached candles on disk) so bottom backtest KPIs, equity/drawdown curve,
 * and trade list reflect the full selected range instead of only the 50K chart render window.
 */
app.post('/api/backtest-deep', async (req, res) => {
  const body = req.body as {
    marketType?: string;
    symbol?: string;
    chainId?: string;
    pairAddress?: string;
    interval?: string;
    limit?: number;
    script?: string;
    settings?: Partial<BacktestSettings>;
  };

  let market: MarketRequest;
  try {
    market = parseMarketQuery({
      marketType:
        body.marketType === 'dex'
          ? 'dex'
          : body.marketType === 'forex'
            ? 'forex'
            : body.marketType === 'mexc_futures'
              ? 'mexc_futures'
              : body.marketType === 'tabdeal_futures'
                ? 'tabdeal_futures'
                : body.marketType === 'hyperliquid_futures'
                  ? 'hyperliquid_futures'
                  : 'cex',
      symbol: body.symbol,
      chainId: body.chainId,
      pairAddress: body.pairAddress,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'مشخصات جفت‌ارز نامعتبر است.' });
    return;
  }

  const interval =
    typeof body.interval === 'string' && body.interval in INTERVAL_CONFIG ? body.interval : '15m';
  const limit = Math.min(MAX_CHART_CANDLES, Math.max(100, Math.floor(Number(body.limit) || 50_000)));

  if (limit > FREE_MAX_CHART_CANDLES) {
    const canUseDeep = await accessControl.checkRequestCanUseFeature(req, 'deep_history_3m');
    if (!canUseDeep) {
      res.status(403).json({
        error: 'بکتست کامل ۳,۰۰۰,۰۰۰ کندل مخصوص کاربران VIP است.',
        code: 'PREMIUM_REQUIRED',
      });
      return;
    }
  }

  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: 'کد استراتژی خالی است.' });
    return;
  }

  const settings = sanitizeServerBacktestSettings(body.settings);
  const t0 = Date.now();

  try {
    const cacheKey = makeDatasetCacheKey(market, interval);
    if ((market.marketType === 'cex' || market.marketType === 'hyperliquid_futures') && limit > FREE_MAX_CHART_CANDLES) {
      let meta = loadDeepDiskMeta(cacheKey);
      if (!meta || meta.count < 30) {
        meta =
          market.marketType === 'hyperliquid_futures'
            ? await syncDeepHistoricalKlinesHyperliquidFutures(market.symbol, interval, limit, () => false)
            : await syncDeepHistoricalKlinesCex(market.symbol, interval, limit, () => false);
      }
      const totalCount = Math.min(meta.count, limit);
      const fileStartCandle = Math.max(0, meta.count - totalCount);
      const cols = readDeepDiskColumns(cacheKey, fileStartCandle, totalCount);
      const actualCount = cols.close.length;
      if (actualCount < 30) {
        res.status(400).json({ error: 'کندل کافی برای اجرای بکتست کامل موجود نیست.' });
        return;
      }

      const result = runPineBacktestFromColumns(body.script, cols, settings, {
        includePlots: false,
        includeMarkers: false,
        maxTrades: 2000,
      });

      res.json({
        ok: true,
        symbol: market.symbol,
        interval,
        candleCount: actualCount,
        oldestTime: cols.times[0],
        newestTime: cols.times[actualCount - 1],
        durationMs: Date.now() - t0,
        source: meta.source,
        result,
      });
      return;
    }

    const effectiveLimit = Math.min(limit, FREE_MAX_CHART_CANDLES);
    const defaultSrc =
      market.marketType === 'dex'
        ? 'GeckoTerminal'
        : market.marketType === 'forex'
          ? 'Forex · Yahoo'
          : market.marketType === 'mexc_futures'
            ? 'MEXC Futures'
            : market.marketType === 'tabdeal_futures'
              ? 'Tabdeal Futures'
              : market.marketType === 'hyperliquid_futures'
                ? 'Hyperliquid Perp'
                : 'MEXC Spot';
    let ds = loadDiskCache(cacheKey, interval, defaultSrc);
    if (!ds || ds.count < Math.min(effectiveLimit, 100)) {
      ds = await syncHistoricalKlines(market, interval, effectiveLimit);
    }
    const takeCount = Math.min(ds.count, effectiveLimit);
    const startFloats = (ds.count - takeCount) * FLOATS_PER_CANDLE;
    const slice = ds.buffer.subarray(startFloats);
    const result = runPineBacktestFromBuffer(body.script, slice, settings, {
      includePlots: false,
      includeMarkers: false,
      maxTrades: 2000,
    });

    res.json({
      ok: true,
      symbol: market.symbol,
      interval,
      candleCount: takeCount,
      oldestTime: slice[0] || 0,
      newestTime: slice[(takeCount - 1) * FLOATS_PER_CANDLE] || 0,
      durationMs: Date.now() - t0,
      source: ds.source,
      result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطا در اجرای بکتست کامل روی سرور.';
    res.status(500).json({ error: message });
  }
});

// Server-side Strategy Parameter Auto-Optimizer (Random non-repeating search + sortable Excel export)
registerStrategyOptimizerRoutes(app, {
  cacheDir: CACHE_DIR,
  checkFeatureAccess: (req, featureId) => accessControl.checkRequestCanUseFeature(req, featureId),
  checkHasPremium: (req) => accessControl.checkRequestHasPremium(req),
  resolveOwnerKey: async (req) => {
    let baseOwner = '';
    try {
      const auth = await accessControl.resolveRequestChatAuth(req);
      if (auth?.authenticated && auth.email) {
        baseOwner = `email:${auth.email.toLowerCase()}`;
      }
    } catch {
      // fallback to wallet or client fingerprint
    }
    if (!baseOwner) {
      const walletHdr = String(req.headers['x-wallet-address'] || '').trim().toLowerCase();
      if (/^0x[a-f0-9]{40}$/.test(walletHdr)) {
        baseOwner = `wallet:${walletHdr}`;
      } else {
        const raw = `${req.ip || 'unknown'}|${String(req.headers['user-agent'] || '').slice(0, 80)}`;
        baseOwner = `guest:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
      }
    }
    const rawTabId = req.headers['x-workspace-tab-id'];
    const tabId = (Array.isArray(rawTabId) ? rawTabId[0] : String(rawTabId || '')).trim();
    if (tabId && tabId !== 'legacy' && /^[a-zA-Z0-9_\-]{2,64}$/.test(tabId)) {
      return `${baseOwner}:tab:${tabId}`;
    }
    return baseOwner;
  },
  sanitizeSettings: (raw) => sanitizeServerBacktestSettings(raw),
  isValidInterval: (interval) => interval in INTERVAL_CONFIG,
  loadCandles: async (marketInput, interval, candleCount, allowDeepHistory) => {
    const market = parseMarketQuery({
      marketType: marketInput.marketType,
      symbol: marketInput.symbol,
      chainId: marketInput.chainId,
      pairAddress: marketInput.pairAddress,
    });
    const cacheKey = makeDatasetCacheKey(market, interval);

    if ((market.marketType === 'cex' || market.marketType === 'hyperliquid_futures') && allowDeepHistory && candleCount > FREE_MAX_CHART_CANDLES) {
      let meta = loadDeepDiskMeta(cacheKey);
      if (!meta || meta.count < Math.min(candleCount, 100)) {
        meta =
          market.marketType === 'hyperliquid_futures'
            ? await syncDeepHistoricalKlinesHyperliquidFutures(market.symbol, interval, candleCount, () => false)
            : await syncDeepHistoricalKlinesCex(market.symbol, interval, candleCount, () => false);
      }
      const totalCount = Math.min(meta.count, candleCount);
      const fileStart = Math.max(0, meta.count - totalCount);
      const cols = readDeepDiskColumns(cacheKey, fileStart, totalCount);
      return {
        symbol: market.symbol,
        interval,
        candleCount: cols.close.length,
        columns: cols,
      };
    }

    const effectiveLimit = Math.min(candleCount, FREE_MAX_CHART_CANDLES);
    const defaultSrc =
      market.marketType === 'dex'
        ? 'GeckoTerminal'
        : market.marketType === 'forex'
          ? 'Forex · Yahoo'
          : market.marketType === 'mexc_futures'
            ? 'MEXC Futures'
            : market.marketType === 'tabdeal_futures'
              ? 'Tabdeal Futures'
              : market.marketType === 'hyperliquid_futures'
                ? 'Hyperliquid Perp'
                : 'MEXC Spot';
    let ds = loadDiskCache(cacheKey, interval, defaultSrc);
    if (!ds || ds.count < Math.min(effectiveLimit, 100)) {
      ds = await syncHistoricalKlines(market, interval, effectiveLimit);
    }
    const takeCount = Math.min(ds.count, effectiveLimit);
    const startFloats = (ds.count - takeCount) * FLOATS_PER_CANDLE;
    const slice = ds.buffer.subarray(startFloats);
    return {
      symbol: market.symbol,
      interval,
      candleCount: takeCount,
      buffer: slice,
    };
  },
});

// Per-account Strategy & Chart Profiles backup store (.cache/workspace-profiles.json)
// Automatically included in Admin JSON data backups, Full-Site .tar.gz backups, and Google Drive backups.
const WORKSPACE_PROFILES_FILE = path.resolve(CACHE_DIR, 'workspace-profiles.json');
const SAFE_PROFILE_ID_RE = /^[a-zA-Z0-9_\-]{3,128}$/;

function loadWorkspaceProfilesStore(): Record<string, unknown[]> {
  try {
    if (!fs.existsSync(WORKSPACE_PROFILES_FILE)) return {};
    const raw = JSON.parse(fs.readFileSync(WORKSPACE_PROFILES_FILE, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown[]>;
    }
  } catch {
    // ignore corrupted store
  }
  return {};
}

function saveWorkspaceProfilesStore(store: Record<string, unknown[]>): void {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  const tmpPath = `${WORKSPACE_PROFILES_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, WORKSPACE_PROFILES_FILE);
}

async function resolveProfileAccountKey(req: express.Request): Promise<string | null> {
  try {
    const auth = await accessControl.resolveRequestChatAuth(req);
    if (auth?.authenticated && auth.email) {
      return `email:${auth.email.toLowerCase()}`;
    }
  } catch {
    // fallback to wallet header
  }
  const walletHdr = String(req.headers['x-wallet-address'] || '').trim().toLowerCase();
  if (/^0x[a-f0-9]{40}$/.test(walletHdr)) {
    return `wallet:${walletHdr}`;
  }
  return null;
}

app.get('/api/profiles', async (req, res) => {
  const ownerKey = await resolveProfileAccountKey(req);
  if (!ownerKey) {
    res.json({ ok: true, profiles: [] });
    return;
  }
  const store = loadWorkspaceProfilesStore();
  const list = Array.isArray(store[ownerKey]) ? store[ownerKey] : [];
  res.json({ ok: true, profiles: list });
});

app.put('/api/profiles', async (req, res) => {
  if (req.headers['x-requested-with'] !== 'ETHLab') {
    res.status(403).json({ error: 'درخواست نامعتبر است.' });
    return;
  }
  const ownerKey = await resolveProfileAccountKey(req);
  if (!ownerKey) {
    res.status(401).json({ error: 'برای پشتیبان‌گیری روی سرور ابتدا وارد حساب کاربری شوید.' });
    return;
  }
  const body = (req.body ?? {}) as { profiles?: unknown };
  if (!Array.isArray(body.profiles)) {
    res.status(400).json({ error: 'فرمت لیست پروفایل‌ها نامعتبر است.' });
    return;
  }
  const cleanProfiles = body.profiles.filter((item): item is Record<string, unknown> => {
    if (!item || typeof item !== 'object') return false;
    const obj = item as Record<string, unknown>;
    return (
      typeof obj.id === 'string' &&
      SAFE_PROFILE_ID_RE.test(obj.id) &&
      typeof obj.name === 'string' &&
      obj.name.trim().length > 0
    );
  });
  try {
    const store = loadWorkspaceProfilesStore();
    store[ownerKey] = cleanProfiles;
    saveWorkspaceProfilesStore(store);
    res.json({ ok: true, count: cleanProfiles.length });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره بکاپ پروفایل‌ها روی سرور.' });
  }
});

// SSE Endpoint: Sync chart deep history for any CEX pair (up to 300k free, 3M VIP) or DEX pool
app.get('/api/sync-history', async (req, res) => {
  let market: MarketRequest;
  try {
    market = parseMarketQuery(req.query as Record<string, unknown>);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid market parameters' });
    return;
  }

  const interval =
    typeof req.query.interval === 'string' && req.query.interval in INTERVAL_CONFIG
      ? req.query.interval
      : '15m';
  const requestedLimit = Number(req.query.limit) || 1500;
  const limit = Math.min(MAX_CHART_CANDLES, Math.max(100, requestedLimit));

  if (limit > FREE_MAX_CHART_CANDLES) {
    const canUseDeep = await accessControl.checkRequestCanUseFeature(req, 'deep_history_3m');
    if (!canUseDeep) {
      res.status(403).json({
        error: 'مشاهده ۳,۰۰۰,۰۰۰ کندل مخصوص کاربران VIP است. لطفاً با جیمیل وارد شوید یا اشتراک پرمیوم فعال کنید.',
        code: 'PREMIUM_REQUIRED',
      });
      return;
    }
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  try {
    const syncCfg = INTERVAL_CONFIG[interval];
    if (syncCfg?.isSubMinute && market.marketType !== 'cex') {
      res.write(
        `data: ${JSON.stringify({
          type: 'error',
          message: `تایم‌فریم‌های ثانیه‌ای (${interval}) مخصوص بازار ارزهای دیجیتال (CEX) است. برای فارکس و دکس از 1m به بالا استفاده کنید.`,
        })}\n\n`
      );
      res.end();
      return;
    }

    if ((market.marketType === 'cex' || market.marketType === 'hyperliquid_futures') && limit > FREE_MAX_CHART_CANDLES && !syncCfg?.isSubMinute) {
      const meta =
        market.marketType === 'hyperliquid_futures'
          ? await syncDeepHistoricalKlinesHyperliquidFutures(
              market.symbol,
              interval,
              limit,
              () => closed,
              (progress) => {
                if (!closed) {
                  res.write(`data: ${JSON.stringify({ type: 'progress', ...progress })}\n\n`);
                }
              }
            )
          : await syncDeepHistoricalKlinesCex(
              market.symbol,
              interval,
              limit,
              () => closed,
              (progress) => {
                if (!closed) {
                  res.write(`data: ${JSON.stringify({ type: 'progress', ...progress })}\n\n`);
                }
              }
            );

      if (!closed) {
        const actualCount = Math.min(meta.count, limit);
        res.write(
          `data: ${JSON.stringify({
            type: 'done',
            interval,
            count: actualCount,
            totalCount: actualCount,
            source: meta.source,
            oldestTime: meta.oldestTime,
            newestTime: meta.newestTime,
            isDeep: true,
          })}\n\n`
        );
        res.end();
      }
      return;
    }

    const ds = await syncHistoricalKlines(market, interval, Math.min(limit, FREE_MAX_CHART_CANDLES), (progress) => {
      if (!closed) {
        res.write(`data: ${JSON.stringify({ type: 'progress', ...progress })}\n\n`);
      }
    });

    if (!closed) {
      const actualCount = Math.min(ds.count, limit);
      const startOffset = (ds.count - actualCount) * FLOATS_PER_CANDLE;
      const oldestTime = actualCount > 0 ? ds.buffer[startOffset] : 0;
      const newestTime = actualCount > 0 ? ds.buffer[(ds.count - 1) * FLOATS_PER_CANDLE] : 0;

      res.write(
        `data: ${JSON.stringify({
          type: 'done',
          interval,
          count: actualCount,
          totalCount: actualCount,
          source: ds.source,
          oldestTime,
          newestTime,
          isDeep: false,
        })}\n\n`
      );
      res.end();
    }
  } catch (err) {
    if (!closed) {
      const message = err instanceof Error ? err.message : 'Failed to sync historical candles';
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
      res.end();
    }
  }
});

// Binary Fast-Transfer Endpoint (supports full <=300k slices AND byte-range windowed slicing for 3M VIP datasets)
const klinesBinSyncAttemptMs = new Map<string, number>();
app.get('/api/klines-bin', async (req, res) => {
  let market: MarketRequest;
  try {
    market = parseMarketQuery(req.query as Record<string, unknown>);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid market parameters' });
    return;
  }

  try {
    const interval =
      typeof req.query.interval === 'string' && req.query.interval in INTERVAL_CONFIG
        ? req.query.interval
        : '15m';
    const intervalCfg = INTERVAL_CONFIG[interval];
    if (intervalCfg?.isSubMinute && market.marketType !== 'cex') {
      res.status(400).json({
        error: `تایم‌فریم‌های ثانیه‌ای (${interval}) مخصوص بازار ارزهای دیجیتال (CEX) است.`,
      });
      return;
    }
    const rawLimit = Math.min(MAX_CHART_CANDLES, Math.max(100, Number(req.query.limit) || 1500));
    const limit = intervalCfg?.isSubMinute ? Math.min(rawLimit, 30_000) : rawLimit;

    if (limit > FREE_MAX_CHART_CANDLES) {
      const canUseDeep = await accessControl.checkRequestCanUseFeature(req, 'deep_history_3m');
      if (!canUseDeep) {
        res.status(403).json({
          error: 'مشاهده ۳,۰۰۰,۰۰۰ کندل مخصوص کاربران VIP است.',
          code: 'PREMIUM_REQUIRED',
        });
        return;
      }

      if (market.marketType === 'cex' || market.marketType === 'hyperliquid_futures') {
        const cacheKey = makeDatasetCacheKey(market, interval);
        let meta = loadDeepDiskMeta(cacheKey);
        if (!meta || meta.count < 10) {
          meta =
            market.marketType === 'hyperliquid_futures'
              ? await syncDeepHistoricalKlinesHyperliquidFutures(market.symbol, interval, limit, () => false)
              : await syncDeepHistoricalKlinesCex(market.symbol, interval, limit, () => false);
        }
        const totalCount = Math.min(meta.count, limit);
        const requestedWindow = Number(req.query.window);
        const windowSize =
          Number.isFinite(requestedWindow) && requestedWindow > 0
            ? Math.min(FREE_MAX_CHART_CANDLES, Math.max(1000, Math.floor(requestedWindow)))
            : Math.min(totalCount, DEEP_WINDOW_DEFAULT);
        const sliceCount = Math.min(totalCount, windowSize);
        const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : NaN;
        const rawTargetTime = req.query.targetTime !== undefined ? Number(req.query.targetTime) : NaN;
        const maxOffset = Math.max(0, totalCount - sliceCount);
        const baseStartCandle = Math.max(0, meta.count - totalCount);
        let sliceOffset: number;
        if (Number.isFinite(rawTargetTime) && rawTargetTime > 0) {
          const foundIdx = findDeepDiskTimeIndex(cacheKey, baseStartCandle, totalCount, rawTargetTime);
          sliceOffset = Math.min(maxOffset, Math.max(0, foundIdx - Math.floor(sliceCount / 2)));
        } else if (Number.isFinite(rawOffset)) {
          sliceOffset = Math.min(maxOffset, Math.max(0, Math.floor(rawOffset)));
        } else {
          sliceOffset = maxOffset;
        }

        const fileStartCandle = baseStartCandle + sliceOffset;
        const outBuf = readDeepDiskSlice(cacheKey, fileStartCandle, sliceCount);

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Candle-Count', String(Math.floor(outBuf.byteLength / BYTES_PER_CANDLE)));
        res.setHeader('X-Total-Candles', String(totalCount));
        res.setHeader('X-Window-Offset', String(sliceOffset));
        res.setHeader('X-Data-Source', meta.source);
        res.send(outBuf);
        return;
      }
    }

    const effectiveLimit = Math.min(limit, FREE_MAX_CHART_CANDLES);
    const cacheKey = makeDatasetCacheKey(market, interval);
    const defaultSrc =
      market.marketType === 'dex'
        ? 'GeckoTerminal'
        : market.marketType === 'forex'
          ? 'Forex · Yahoo'
          : market.marketType === 'mexc_futures'
            ? 'MEXC Futures'
            : market.marketType === 'tabdeal_futures'
              ? 'Tabdeal Futures'
              : market.marketType === 'hyperliquid_futures'
                ? 'Hyperliquid Perp'
                : 'MEXC Spot';
    let ds = loadDiskCache(cacheKey, interval, defaultSrc);
    const nowMs = Date.now();
    const attemptKey = `${cacheKey}:${effectiveLimit}`;
    const lastAttemptMs = klinesBinSyncAttemptMs.get(attemptKey) ?? 0;
    const needsMoreBars =
      !ds ||
      ds.count < Math.min(effectiveLimit, 100) ||
      (ds.count < effectiveLimit && nowMs - lastAttemptMs > 5 * 60_000);
    const isStale = Boolean(
      ds && intervalCfg && nowMs - ds.updatedAt > Math.max(intervalCfg.ms * 2, 120_000)
    );
    if (!ds || needsMoreBars || isStale) {
      klinesBinSyncAttemptMs.set(attemptKey, nowMs);
      if (klinesBinSyncAttemptMs.size > 400) {
        const oldest = klinesBinSyncAttemptMs.keys().next().value;
        if (oldest !== undefined) klinesBinSyncAttemptMs.delete(oldest);
      }
      ds = await syncHistoricalKlines(market, interval, effectiveLimit);
    }

    const takeCount = Math.min(ds.count, effectiveLimit);
    const startFloats = (ds.count - takeCount) * FLOATS_PER_CANDLE;
    const slice = ds.buffer.subarray(startFloats);
    const outBuf = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Candle-Count', String(takeCount));
    res.setHeader('X-Total-Candles', String(takeCount));
    res.setHeader('X-Window-Offset', '0');
    res.setHeader('X-Data-Source', ds.source);
    res.send(outBuf);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to serve binary klines';
    res.status(502).json({ error: message });
  }
});

app.get('/api/klines', async (req, res) => {
  let market: MarketRequest;
  try {
    market = parseMarketQuery(req.query as Record<string, unknown>);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid market parameters' });
    return;
  }

  try {
    const interval =
      typeof req.query.interval === 'string' && req.query.interval in INTERVAL_CONFIG
        ? req.query.interval
        : '15m';
    const limit = Math.min(10_000, Math.max(100, Number(req.query.limit) || 1000));
    const ds = await syncHistoricalKlines(market, interval, limit);
    const takeCount = Math.min(ds.count, limit);
    const startIdx = ds.count - takeCount;

    const candles: Candle[] = new Array(takeCount);
    for (let i = 0; i < takeCount; i++) {
      const off = (startIdx + i) * FLOATS_PER_CANDLE;
      candles[i] = {
        time: ds.buffer[off],
        open: ds.buffer[off + 1],
        high: ds.buffer[off + 2],
        low: ds.buffer[off + 3],
        close: ds.buffer[off + 4],
        volume: ds.buffer[off + 5],
      };
    }

    res.json({
      symbol: market.symbol,
      exchange: ds.source,
      interval,
      count: candles.length,
      candles,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch candles';
    res.status(502).json({ error: message });
  }
});

app.get('/api/ticker', async (req, res) => {
  let market: MarketRequest;
  try {
    market = parseMarketQuery(req.query as Record<string, unknown>);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid market parameters' });
    return;
  }

  try {
    const ticker = await fetchMarketTicker(market);
    res.json(ticker);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch ticker';
    res.status(502).json({ error: message });
  }
});

app.get('/api/stream', (req, res) => {
  let market: MarketRequest;
  try {
    market = parseMarketQuery(req.query as Record<string, unknown>);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid market parameters' });
    return;
  }

  const interval =
    typeof req.query.interval === 'string' && req.query.interval in INTERVAL_CONFIG
      ? req.query.interval
      : '15m';
  const cfg = INTERVAL_CONFIG[interval];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  let lastDexCandle: Candle | null = null;
  let prevDexCandle: Candle | null = null;
  let lastTickerQuoteVol: number | null = null;
  let lastTickerVol5m: number | null = null;
  let lastGeckoLiveSyncAt = 0;

  const fetchLatestDexBars = async (chainId: string, pairAddress: string): Promise<Candle[]> => {
    const chainMeta = DEX_CHAIN_TO_GECKO[chainId];
    if (!chainMeta) return [];
    const params = new URLSearchParams({
      aggregate: String(cfg.geckoAgg),
      limit: '4',
      currency: 'usd',
      token: 'base',
    });
    const url = `${GECKOTERMINAL_API}/networks/${encodeURIComponent(chainMeta.geckoNetwork)}/pools/${encodeURIComponent(pairAddress)}/ohlcv/${cfg.geckoTf}?${params.toString()}`;
    const payload = await fetchGeckoBackgroundJson<{
      data?: { attributes?: { ohlcv_list?: number[][] } };
    }>(url, 6500);
    const list = payload?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(list) || list.length === 0) return [];
    const parsed: Candle[] = [];
    for (const row of list) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const t = normalizeTimestampToSec(Number(row[0]));
      const o = Number(row[1]);
      const h = Number(row[2]);
      const l = Number(row[3]);
      const cl = Number(row[4]);
      const v = Number(row[5]);
      if (!Number.isFinite(t) || !Number.isFinite(cl)) continue;
      parsed.push({
        time: t,
        open: o,
        high: h,
        low: l,
        close: cl,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
    parsed.sort((a, b) => a.time - b.time);
    if (cfg.resampleSec) {
      return resampleCandles(parsed, cfg.resampleSec);
    }
    return parsed;
  };

  const pushUpdate = async () => {
    if (closed) return;
    try {
      if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
        const ticker = await fetchDexTicker(market.chainId, market.pairAddress);
        if (closed) return;

        const nowMs = Date.now();
        const intervalSec = Math.floor(cfg.ms / 1000);
        const bucketSec = Math.floor(nowMs / cfg.ms) * intervalSec;
        const price = ticker.lastPrice;

        // Compute live USD volume delta from DexScreener ticker snapshots
        const currQuoteVol = Number.isFinite(ticker.quoteVolume) ? ticker.quoteVolume : 0;
        const currVol5m = Number.isFinite(ticker.volume5mUsd) ? (ticker.volume5mUsd as number) : 0;
        let deltaVolUsd = 0;
        if (lastTickerQuoteVol !== null && currQuoteVol > lastTickerQuoteVol) {
          deltaVolUsd = Math.max(deltaVolUsd, currQuoteVol - lastTickerQuoteVol);
        }
        if (lastTickerVol5m !== null && currVol5m > lastTickerVol5m) {
          deltaVolUsd = Math.max(deltaVolUsd, currVol5m - lastTickerVol5m);
        }
        // Guard against anomalous jumps (e.g. feed switch)
        if (deltaVolUsd > Math.max(currVol5m * 3, 50_000_000)) {
          deltaVolUsd = 0;
        }
        lastTickerQuoteVol = currQuoteVol;
        lastTickerVol5m = currVol5m;

        const isNewBucket = !lastDexCandle || lastDexCandle.time !== bucketSec;

        if (price > 0) {
          if (!isNewBucket && lastDexCandle) {
            lastDexCandle = {
              ...lastDexCandle,
              high: Math.max(lastDexCandle.high, price),
              low: Math.min(lastDexCandle.low, price),
              close: price,
              volume: (Number.isFinite(lastDexCandle.volume) ? lastDexCandle.volume : 0) + deltaVolUsd,
            };
          } else {
            if (lastDexCandle && lastDexCandle.time < bucketSec) {
              prevDexCandle = { ...lastDexCandle };
            }
            // Seed from cache's latest candle if same bucket
            const cacheKey = makeDatasetCacheKey(market, interval);
            const ds = memoryDatasets.get(cacheKey);
            const lastBarIdx = ds && ds.count > 0 ? (ds.count - 1) * FLOATS_PER_CANDLE : -1;
            if (ds && lastBarIdx >= 0 && ds.buffer[lastBarIdx] === bucketSec) {
              lastDexCandle = {
                time: bucketSec,
                open: ds.buffer[lastBarIdx + 1],
                high: Math.max(ds.buffer[lastBarIdx + 2], price),
                low: Math.min(ds.buffer[lastBarIdx + 3], price),
                close: price,
                volume: (Number.isFinite(ds.buffer[lastBarIdx + 5]) ? ds.buffer[lastBarIdx + 5] : 0) + deltaVolUsd,
              };
            } else {
              // Estimate initial volume from delta or proportional 5m flow until GeckoTerminal syncs exact bar volume
              const fallbackInitVol =
                deltaVolUsd > 0
                  ? deltaVolUsd
                  : currVol5m > 0
                    ? Math.max(0, (currVol5m / 300) * Math.min(intervalSec, Math.max(6, Math.floor((nowMs / 1000) - bucketSec))))
                    : 0;
              lastDexCandle = {
                time: bucketSec,
                open: lastDexCandle ? lastDexCandle.close : price,
                high: price,
                low: price,
                close: price,
                volume: fallbackInitVol,
              };
            }
          }
        }

        // Periodically reconcile exact on-chain OHLCV & volume from GeckoTerminal (every 18s or on new bucket)
        if (nowMs - lastGeckoLiveSyncAt >= 18_000 || (isNewBucket && nowMs - lastGeckoLiveSyncAt >= 6000)) {
          lastGeckoLiveSyncAt = nowMs;
          const geckoBars = await fetchLatestDexBars(market.chainId, market.pairAddress).catch(() => []);
          if (!closed && geckoBars.length > 0) {
            const matchCurr = geckoBars.find((b) => b.time === bucketSec);
            const matchPrev = prevDexCandle
              ? geckoBars.find((b) => b.time === prevDexCandle!.time)
              : geckoBars.length >= 2
                ? geckoBars[geckoBars.length - 2]
                : undefined;

            if (matchPrev && (!lastDexCandle || matchPrev.time < lastDexCandle.time)) {
              prevDexCandle = {
                ...matchPrev,
                volume: Math.max(matchPrev.volume, prevDexCandle?.time === matchPrev.time ? prevDexCandle.volume : 0),
              };
            }
            if (matchCurr && lastDexCandle) {
              // Keep live price orientation consistent with DexScreener ticker
              const ratio = matchCurr.close > 0 && price > 0 ? price / matchCurr.close : 1;
              if (ratio > 0.25 && ratio < 4) {
                lastDexCandle = {
                  time: bucketSec,
                  open: matchCurr.open,
                  high: Math.max(matchCurr.high, lastDexCandle.high, price),
                  low: Math.min(matchCurr.low, lastDexCandle.low, price),
                  close: price > 0 ? price : matchCurr.close,
                  volume: Math.max(matchCurr.volume, lastDexCandle.volume),
                };
              } else if (matchCurr.volume > 0) {
                lastDexCandle = {
                  ...lastDexCandle,
                  volume: Math.max(matchCurr.volume, lastDexCandle.volume),
                };
              }
            }
          }
        }

        const outCandles: Candle[] = [];
        if (prevDexCandle && (!lastDexCandle || prevDexCandle.time < lastDexCandle.time)) {
          outCandles.push(prevDexCandle);
        }
        if (lastDexCandle) {
          outCandles.push(lastDexCandle);
        }

        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles: outCandles,
          })}\n\n`
        );
        return;
      }

      if (market.marketType === 'forex') {
        const { ticker, candles } = await fetchForexLiveUpdate(market.symbol, interval);
        if (closed) return;
        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles,
          })}\n\n`
        );
        return;
      }

      if (market.marketType === 'mexc_futures') {
        const [latestCandles, ticker] = await Promise.all([
          fetchMexcFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
          fetchMexcFuturesTicker(market.symbol),
        ]);
        if (closed) return;
        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles: latestCandles,
          })}\n\n`
        );
        return;
      }

      if (market.marketType === 'tabdeal_futures') {
        const [latestCandles, ticker] = await Promise.all([
          fetchTabdealFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
          fetchTabdealFuturesTicker(market.symbol),
        ]);
        if (closed) return;
        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles: latestCandles,
          })}\n\n`
        );
        return;
      }

      if (market.marketType === 'hyperliquid_futures') {
        const [latestCandles, ticker] = await Promise.all([
          fetchHyperliquidFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
          fetchHyperliquidFuturesTicker(market.symbol),
        ]);
        if (closed) return;
        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles: latestCandles,
          })}\n\n`
        );
        return;
      }

      // CEX real-time tick (sub-minute 1s-45s via Binance 1s klines, or >=1m via MEXC/Binance)
      if (cfg.isSubMinute) {
        const bucketSec = cfg.cexResampleSec ?? 1;
        const rawCount = Math.min(180, bucketSec * 2 + 10);
        const [raw1sKlines, ticker] = await Promise.all([
          fetchJsonWithRetry<unknown[][]>(
            `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=1s&limit=${rawCount}`,
            4000,
            0
          ).catch(() => [] as unknown[][]),
          fetchCexTicker(market.symbol),
        ]);

        if (closed) return;

        const parsed1s = Array.isArray(raw1sKlines)
          ? raw1sKlines.map(parseKlineRow).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close)).sort((a, b) => a.time - b.time)
          : [];
        const latestCandles =
          bucketSec > 1 ? resampleCandles(parsed1s, bucketSec).slice(-2) : parsed1s.slice(-3);

        res.write(
          `data: ${JSON.stringify({
            type: 'tick',
            interval,
            ticker,
            candles: latestCandles,
          })}\n\n`
        );
        return;
      }

      const venues = await resolveCexVenues(market.symbol);
      const klineUrl = venues.hasMexc
        ? `${MEXC_BASE}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.mexc}&limit=2`
        : `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=2`;

      const [rawKlines, ticker] = await Promise.all([
        fetchJsonWithRetry<unknown[][]>(klineUrl, 5000, 0).catch(() =>
          venues.hasBinance
            ? fetchJsonWithRetry<unknown[][]>(
                `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=2`,
                5000,
                0
              )
            : ([] as unknown[][])
        ),
        fetchCexTicker(market.symbol),
      ]);

      if (closed) return;

      const latestCandles = Array.isArray(rawKlines)
        ? rawKlines.map(parseKlineRow).sort((a, b) => a.time - b.time)
        : [];

      res.write(
        `data: ${JSON.stringify({
          type: 'tick',
          interval,
          ticker,
          candles: latestCandles,
        })}\n\n`
      );
    } catch (err) {
      if (!closed) {
        const message = err instanceof Error ? err.message : 'Stream fetch error';
        res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
      }
    }
  };

  void pushUpdate();
  const pollMs =
    market.marketType === 'dex'
      ? 6000
      : market.marketType === 'forex'
        ? 3500
        : cfg.isSubMinute
          ? 1000
          : 2500;
  const timer = setInterval(() => {
    void pushUpdate();
  }, pollMs);

  req.on('close', () => {
    closed = true;
    clearInterval(timer);
  });
});

// Multiplexed real-time SSE stream for up to 16 multi-chart panes over ONE connection
// (avoids browser HTTP/1.1 6-connection-per-origin limit while keeping all 16 charts live!)
interface MultiStreamMicroCacheEntry {
  fetchedAt: number;
  price: number | null;
  candles: Candle[];
}
const multiStreamMicroCache = new Map<string, MultiStreamMicroCacheEntry>();
const MULTI_STREAM_MICRO_TTL_MS = 850;

app.get('/api/multi-stream', (req, res) => {
  const rawItemsParam = typeof req.query.items === 'string' ? req.query.items : '';
  if (!rawItemsParam || rawItemsParam.length > 8192) {
    res.status(400).json({ error: 'Invalid or missing items parameter' });
    return;
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawItemsParam);
  } catch {
    res.status(400).json({ error: 'Malformed items JSON' });
    return;
  }
  if (!Array.isArray(parsedRaw) || parsedRaw.length === 0) {
    res.status(400).json({ error: 'items must be a non-empty array' });
    return;
  }

  interface SubItem {
    key: string;
    market: MarketRequest;
    interval: string;
    cfg: (typeof INTERVAL_CONFIG)[string];
    pollMs: number;
    lastAttemptAt: number;
    inFlight: boolean;
  }

  const subs: SubItem[] = [];
  const seenKeys = new Set<string>();

  for (const entry of parsedRaw.slice(0, 16)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const key = typeof obj.key === 'string' ? obj.key.trim().slice(0, 160) : '';
    if (!key || seenKeys.has(key)) continue;

    let market: MarketRequest;
    try {
      market = parseMarketQuery({
        marketType: obj.marketType,
        symbol: obj.symbol,
        chainId: obj.chainId,
        pairAddress: obj.pairAddress,
      });
    } catch {
      continue;
    }

    const interval =
      typeof obj.interval === 'string' && obj.interval in INTERVAL_CONFIG
        ? obj.interval
        : '15m';
    const cfg = INTERVAL_CONFIG[interval];
    const pollMs =
      market.marketType === 'dex'
        ? 3_000
        : market.marketType === 'forex'
          ? 2_000
          : cfg.isSubMinute
            ? 1_000
            : 1_200;

    seenKeys.add(key);
    subs.push({
      key,
      market,
      interval,
      cfg,
      pollMs,
      lastAttemptAt: 0,
      inFlight: false,
    });
  }

  if (subs.length === 0) {
    res.status(400).json({ error: 'No valid market items provided' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let closed = false;
  let activeCount = 0;
  const MAX_CONCURRENT = 16;

  const dexStates = new Map<
    string,
    { lastCandle: Candle | null; prevCandle: Candle | null; lastQuoteVol: number | null; lastVol5m: number | null }
  >();

  const fetchOneSub = async (sub: SubItem): Promise<{ price: number | null; candles: Candle[] } | null> => {
    const nowMs = Date.now();
    // Reuse recent micro-cache across tabs/clients for non-DEX (DEX maintains incremental state per connection)
    if (sub.market.marketType !== 'dex') {
      const cached = multiStreamMicroCache.get(sub.key);
      if (cached && nowMs - cached.fetchedAt < MULTI_STREAM_MICRO_TTL_MS) {
        return { price: cached.price, candles: cached.candles };
      }
    }

    const { market, interval, cfg } = sub;
    const intervalSec = Math.max(1, Math.floor(cfg.ms / 1000));
    const currentBucketSec = Math.floor(nowMs / 1000 / intervalSec) * intervalSec;

    if (market.marketType === 'dex' && market.chainId && market.pairAddress) {
      const ticker = await fetchDexTicker(market.chainId, market.pairAddress);
      const price = ticker.lastPrice;
      const st = dexStates.get(sub.key) ?? {
        lastCandle: null,
        prevCandle: null,
        lastQuoteVol: null,
        lastVol5m: null,
      };
      const currQuoteVol = Number.isFinite(ticker.quoteVolume) ? ticker.quoteVolume : 0;
      const currVol5m = Number.isFinite(ticker.volume5mUsd) ? (ticker.volume5mUsd as number) : 0;
      let deltaVolUsd = 0;
      if (st.lastQuoteVol !== null && currQuoteVol > st.lastQuoteVol) {
        deltaVolUsd = Math.max(deltaVolUsd, currQuoteVol - st.lastQuoteVol);
      }
      if (st.lastVol5m !== null && currVol5m > st.lastVol5m) {
        deltaVolUsd = Math.max(deltaVolUsd, currVol5m - st.lastVol5m);
      }
      if (deltaVolUsd > Math.max(currVol5m * 3, 50_000_000)) deltaVolUsd = 0;
      st.lastQuoteVol = currQuoteVol;
      st.lastVol5m = currVol5m;

      if (price > 0) {
        if (st.lastCandle && st.lastCandle.time === currentBucketSec) {
          st.lastCandle = {
            ...st.lastCandle,
            high: Math.max(st.lastCandle.high, price),
            low: Math.min(st.lastCandle.low, price),
            close: price,
            volume: (Number.isFinite(st.lastCandle.volume) ? st.lastCandle.volume : 0) + deltaVolUsd,
          };
        } else {
          if (st.lastCandle && st.lastCandle.time < currentBucketSec) {
            st.prevCandle = { ...st.lastCandle };
          }
          const cacheKey = makeDatasetCacheKey(market, interval);
          const ds = memoryDatasets.get(cacheKey);
          const lastBarIdx = ds && ds.count > 0 ? (ds.count - 1) * FLOATS_PER_CANDLE : -1;
          if (ds && lastBarIdx >= 0 && ds.buffer[lastBarIdx] === currentBucketSec) {
            st.lastCandle = {
              time: currentBucketSec,
              open: ds.buffer[lastBarIdx + 1],
              high: Math.max(ds.buffer[lastBarIdx + 2], price),
              low: Math.min(ds.buffer[lastBarIdx + 3], price),
              close: price,
              volume: (Number.isFinite(ds.buffer[lastBarIdx + 5]) ? ds.buffer[lastBarIdx + 5] : 0) + deltaVolUsd,
            };
          } else {
            st.lastCandle = {
              time: currentBucketSec,
              open: st.lastCandle ? st.lastCandle.close : price,
              high: price,
              low: price,
              close: price,
              volume: deltaVolUsd,
            };
          }
        }
      }
      dexStates.set(sub.key, st);
      const out: Candle[] = [];
      if (st.prevCandle && (!st.lastCandle || st.prevCandle.time < st.lastCandle.time)) {
        out.push(st.prevCandle);
      }
      if (st.lastCandle) out.push(st.lastCandle);
      return { price: Number.isFinite(price) && price > 0 ? price : null, candles: out };
    }

    if (market.marketType === 'forex') {
      const { ticker, candles } = await fetchForexLiveUpdate(market.symbol, interval);
      const price = Number.isFinite(ticker?.lastPrice) && ticker.lastPrice > 0 ? ticker.lastPrice : null;
      const out = Array.isArray(candles) ? candles : [];
      multiStreamMicroCache.set(sub.key, { fetchedAt: Date.now(), price, candles: out });
      return { price, candles: out };
    }

    if (
      market.marketType === 'mexc_futures' ||
      market.marketType === 'tabdeal_futures' ||
      market.marketType === 'hyperliquid_futures'
    ) {
      const [latestCandles, ticker] =
        market.marketType === 'tabdeal_futures'
          ? await Promise.all([
              fetchTabdealFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
              fetchTabdealFuturesTicker(market.symbol).catch(() => null),
            ])
          : market.marketType === 'hyperliquid_futures'
            ? await Promise.all([
                fetchHyperliquidFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
                fetchHyperliquidFuturesTicker(market.symbol).catch(() => null),
              ])
            : await Promise.all([
                fetchMexcFuturesLatestCandles(market.symbol, interval, 3).catch(() => [] as Candle[]),
                fetchMexcFuturesTicker(market.symbol).catch(() => null),
              ]);
      const price =
        ticker && Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0
          ? ticker.lastPrice
          : latestCandles.length > 0
            ? latestCandles[latestCandles.length - 1].close
            : null;
      const out = latestCandles.map((c) => ({ ...c }));
      if (price !== null && out.length > 0) {
        const last = out[out.length - 1];
        if (last.time >= currentBucketSec) {
          out[out.length - 1] = {
            ...last,
            close: price,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
          };
        }
      }
      multiStreamMicroCache.set(sub.key, { fetchedAt: Date.now(), price, candles: out });
      return { price, candles: out };
    }

    // CEX (sub-minute 1s..45s or standard >=1m)
    if (cfg.isSubMinute) {
      const bucketSec = cfg.cexResampleSec ?? 1;
      const rawCount = Math.min(180, bucketSec * 2 + 10);
      const [raw1sKlines, ticker] = await Promise.all([
        fetchJsonWithRetry<unknown[][]>(
          `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=1s&limit=${rawCount}`,
          4000,
          0
        ).catch(() => [] as unknown[][]),
        fetchCexTicker(market.symbol).catch(() => null),
      ]);
      const parsed1s = Array.isArray(raw1sKlines)
        ? raw1sKlines
            .map(parseKlineRow)
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
            .sort((a, b) => a.time - b.time)
        : [];
      const out =
        bucketSec > 1 ? resampleCandles(parsed1s, bucketSec).slice(-2) : parsed1s.slice(-3);
      const price =
        ticker && Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0
          ? ticker.lastPrice
          : out.length > 0
            ? out[out.length - 1].close
            : null;
      multiStreamMicroCache.set(sub.key, { fetchedAt: Date.now(), price, candles: out });
      return { price, candles: out };
    }

    const venues = await resolveCexVenues(market.symbol);
    const klineUrl = venues.hasMexc
      ? `${MEXC_BASE}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.mexc}&limit=2`
      : `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=2`;

    const [rawKlines, ticker] = await Promise.all([
      fetchJsonWithRetry<unknown[][]>(klineUrl, 4500, 0).catch(() =>
        venues.hasBinance
          ? fetchJsonWithRetry<unknown[][]>(
              `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=2`,
              4500,
              0
            ).catch(() => [] as unknown[][])
          : ([] as unknown[][])
      ),
      fetchCexTicker(market.symbol).catch(() => null),
    ]);
    const out = Array.isArray(rawKlines)
      ? rawKlines.map(parseKlineRow).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close)).sort((a, b) => a.time - b.time)
      : [];
    const price =
      ticker && Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0
        ? ticker.lastPrice
        : out.length > 0
          ? out[out.length - 1].close
          : null;
    if (price !== null && out.length > 0) {
      const last = out[out.length - 1];
      if (last.time >= currentBucketSec) {
        out[out.length - 1] = {
          ...last,
          close: price,
          high: Math.max(last.high, price),
          low: Math.min(last.low, price),
        };
      }
    }
    multiStreamMicroCache.set(sub.key, { fetchedAt: Date.now(), price, candles: out });
    return { price, candles: out };
  };

  const pumpDue = () => {
    if (closed) return;
    const now = Date.now();
    for (const sub of subs) {
      if (closed) break;
      if (activeCount >= MAX_CONCURRENT) break;
      if (sub.inFlight) continue;
      if (sub.lastAttemptAt > 0 && now - sub.lastAttemptAt < sub.pollMs) continue;

      sub.inFlight = true;
      sub.lastAttemptAt = now;
      activeCount++;

      void fetchOneSub(sub)
        .then((result) => {
          if (closed || !result) return;
          if (result.candles.length === 0 && result.price === null) return;
          try {
            res.write(
              `data: ${JSON.stringify({
                type: 'tick',
                key: sub.key,
                interval: sub.interval,
                price: result.price,
                candles: result.candles,
              })}\n\n`
            );
          } catch {
            closed = true;
          }
        })
        .catch(() => {
          // Non-fatal: retry on next poll interval for this individual tile
        })
        .finally(() => {
          sub.inFlight = false;
          activeCount = Math.max(0, activeCount - 1);
        });
    }
  };

  pumpDue();
  const pumpTimer = setInterval(pumpDue, 350);
  const keepAliveTimer = setInterval(() => {
    if (closed) return;
    try {
      res.write(`: ping\n\n`);
    } catch {
      closed = true;
    }
  }, 15_000);

  req.on('close', () => {
    closed = true;
    clearInterval(pumpTimer);
    clearInterval(keepAliveTimer);
  });
});

// 24/7 Server-Side Background Alert Engine (stays active when browsers are closed)
const fetchAlertLatestCandles = async (
  market: { marketType: MarketType; symbol: string; chainId?: string; pairAddress?: string },
  timeframe: string
): Promise<Candle[]> => {
  const safeInterval = timeframe in INTERVAL_CONFIG ? timeframe : '15m';
  const cfg = INTERVAL_CONFIG[safeInterval] ?? INTERVAL_CONFIG['15m'];
  try {
    if (market.marketType === 'forex') {
      const { candles } = await fetchForexLiveUpdate(market.symbol, safeInterval);
      return Array.isArray(candles) ? candles : [];
    }
    if (market.marketType === 'mexc_futures') {
      return await fetchMexcFuturesLatestCandles(market.symbol, safeInterval, 5);
    }
    if (market.marketType === 'tabdeal_futures') {
      return await fetchTabdealFuturesLatestCandles(market.symbol, safeInterval, 5);
    }
    if (market.marketType === 'hyperliquid_futures') {
      return await fetchHyperliquidFuturesLatestCandles(market.symbol, safeInterval, 5);
    }
    if (market.marketType === 'cex') {
      if (cfg.isSubMinute) {
        const bucketSec = cfg.cexResampleSec ?? 1;
        const rawCount = Math.min(180, bucketSec * 3 + 10);
        const raw1s = await fetchJsonWithRetry<unknown[][]>(
          `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=1s&limit=${rawCount}`,
          4000,
          0
        ).catch(() => [] as unknown[][]);
        if (Array.isArray(raw1s) && raw1s.length > 0) {
          const parsed1s = raw1s
            .map(parseKlineRow)
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
            .sort((a, b) => a.time - b.time);
          return bucketSec > 1 ? resampleCandles(parsed1s, bucketSec).slice(-3) : parsed1s.slice(-3);
        }
        return [];
      }
      const venues = await resolveCexVenues(market.symbol);
      const primaryUrl = venues.hasMexc
        ? `${MEXC_BASE}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.mexc}&limit=3`
        : `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=3`;
      const rawKlines = await fetchJsonWithRetry<unknown[][]>(primaryUrl, 4500, 0).catch(() =>
        venues.hasBinance
          ? fetchJsonWithRetry<unknown[][]>(
              `${BINANCE_VISION_API}/api/v3/klines?symbol=${encodeURIComponent(market.symbol)}&interval=${cfg.binance}&limit=3`,
              4500,
              0
            )
          : ([] as unknown[][])
      );
      if (Array.isArray(rawKlines) && rawKlines.length > 0) {
        return rawKlines.map(parseKlineRow).sort((a, b) => a.time - b.time);
      }
    }
  } catch {
    // ignore transient live kline errors; ticker livePrice patch still applies
  }
  return [];
};

registerAlertEngine(app, CACHE_DIR, {
  fetchLivePrice: async (market) => {
    try {
      const ticker = await fetchMarketTicker(market);
      return Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0 ? ticker.lastPrice : null;
    } catch {
      return null;
    }
  },
  fetchLatestCandles: async (market, timeframe) => fetchAlertLatestCandles(market, timeframe),
  fetchRecentCandles: async (market, timeframe, limit) => {
    const safeInterval = timeframe in INTERVAL_CONFIG ? timeframe : '15m';
    const safeLimit = Math.min(1500, Math.max(100, limit));
    const [ds, liveBars] = await Promise.all([
      syncHistoricalKlines(market, safeInterval, safeLimit),
      fetchAlertLatestCandles(market, safeInterval),
    ]);
    const takeCount = Math.min(ds.count, safeLimit);
    const startIdx = ds.count - takeCount;
    const out: Candle[] = new Array(takeCount);
    for (let i = 0; i < takeCount; i++) {
      const off = (startIdx + i) * FLOATS_PER_CANDLE;
      out[i] = {
        time: ds.buffer[off],
        open: ds.buffer[off + 1],
        high: ds.buffer[off + 2],
        low: ds.buffer[off + 3],
        close: ds.buffer[off + 4],
        volume: ds.buffer[off + 5],
      };
    }
    const tfSec = Math.max(1, Math.round((INTERVAL_CONFIG[safeInterval]?.ms ?? 900_000) / 1000));
    const currentBucketSec = Math.floor(Date.now() / 1000 / tfSec) * tfSec;
    for (const lb of liveBars) {
      if (!Number.isFinite(lb.time) || lb.time <= 0) continue;
      const last = out[out.length - 1];
      if (!last || lb.time > last.time) {
        out.push(lb);
      } else {
        const idx = out.findIndex((c) => c.time === lb.time);
        if (idx >= 0) {
          out[idx] =
            lb.time < currentBucketSec
              ? lb
              : {
                  ...lb,
                  high: Math.max(out[idx].high, lb.high),
                  low: Math.min(out[idx].low, lb.low),
                };
        }
      }
    }
    return out.length > safeLimit ? out.slice(-safeLimit) : out;
  },
});

function resolveRequestOrigin(req: express.Request): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && protoHeader.split(',')[0].trim()
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'https';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '';
  if (host && /^[a-z0-9.:-]+$/i.test(host)) {
    return `${proto}://${host}`;
  }
  return process.env.APP_URL || '';
}

app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(buildRobotsTxt(resolveRequestOrigin(req)));
});

app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(buildSitemapXml(resolveRequestOrigin(req)));
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.use('*', async (req, res, next) => {
      if (req.method !== 'GET' || req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf8');
        html = injectSiteSeoIntoHtml(html, resolveRequestOrigin(req));
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      try {
        const rawHtml = fs.readFileSync(indexPath, 'utf8');
        const html = injectSiteSeoIntoHtml(rawHtml, resolveRequestOrigin(req));
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).send(html);
      } catch {
        res.sendFile(indexPath);
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ETHLab server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
