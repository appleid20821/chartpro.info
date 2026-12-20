import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import type {
  AdminApiCategory,
  AdminApiHealth,
  AdminApiItem,
  AdminApiUpdatePatch,
} from '../types/access.ts';
import { tabdealHttpRequest } from './iranProxy.ts';

export type ManagedApiId =
  | 'oanda'
  | 'yahoo_forex'
  | 'twelvedata'
  | 'binance_vision'
  | 'mexc'
  | 'tabdeal'
  | 'dexscreener'
  | 'geckoterminal'
  | 'dexpaprika'
  | 'tradingstrategy'
  | 'thegraph'
  | 'telegram'
  | 'firebase';

interface ManagedApiDefinition {
  id: ManagedApiId;
  name: string;
  category: AdminApiCategory;
  endpointHost: string;
  defaultBaseUrl: string;
  description: string;
  authMode: 'none' | 'optional_env' | 'config_file';
  envVars: string[];
  defaultTimeoutMs: number;
  defaultCacheTtlSec: number;
  probeUrl: () => string | null;
  probeHeaders?: () => Record<string, string>;
}

interface PersistedApiOverride {
  enabled: boolean;
  timeoutMs: number;
  cacheTtlSec: number;
  note: string;
  updatedAtMs: number;
  customBaseUrl?: string;
  apiKeyEnc?: string;
  accountId?: string;
  envMode?: 'practice' | 'live';
  authHeaderName?: string;
}

interface PersistedApiConfigFile {
  version: 1;
  overrides: Partial<Record<ManagedApiId, PersistedApiOverride>>;
}

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const HEADER_NAME_RE = /^[A-Za-z0-9-]{2,64}$/;

const healthMap = new Map<ManagedApiId, AdminApiHealth>();
let activeCacheDir = path.resolve(process.cwd(), '.cache');
let cachedOverrides: Partial<Record<ManagedApiId, PersistedApiOverride>> | null = null;
let cachedEncKey: Buffer | null = null;
let cachedEncKeyDir = '';

function getConfigFilePath(cacheDir: string): string {
  return path.resolve(cacheDir, 'admin-api-config.json');
}

function getKeyFilePath(cacheDir: string): string {
  return path.resolve(cacheDir, '.api-registry-key');
}

function getOrCreateEncryptionKey(cacheDir: string): Buffer {
  if (cachedEncKey && cachedEncKeyDir === cacheDir) {
    return cachedEncKey;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const keyPath = getKeyFilePath(cacheDir);
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedEncKey = Buffer.from(hex, 'hex');
        cachedEncKeyDir = cacheDir;
        return cachedEncKey;
      }
    }
  } catch {
    // regenerate below if unreadable
  }
  const key = crypto.randomBytes(32);
  const tmpPath = `${keyPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, keyPath);
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // ignore chmod failure on platforms without POSIX perms
  }
  cachedEncKey = key;
  cachedEncKeyDir = cacheDir;
  return key;
}

function encryptSecret(plain: string, cacheDir: string): string {
  const key = getOrCreateEncryptionKey(cacheDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(encoded: string | undefined, cacheDir: string): string {
  if (!encoded || typeof encoded !== 'string') return '';
  if (!encoded.startsWith('v1:')) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  try {
    const key = getOrCreateEncryptionKey(cacheDir);
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `••••••${trimmed.slice(-4)}`;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // link-local
    }
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    }
    return false;
  }
  return true;
}

export async function assertPublicHttpsBaseUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) {
    throw new Error('آدرس پایه API نامعتبر است.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('فرمت آدرس API معتبر نیست (باید با https:// شروع شود).');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('فقط آدرس‌های امن HTTPS برای APIها مجاز هستند.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('آدرس API نباید شامل نام کاربری یا رمز عبور باشد.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('آدرس پایه API نباید شامل Query String یا Hash باشد.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('آدرس‌های داخلی یا محلی (Localhost/Internal) برای API مجاز نیستند.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('آدرس IP خصوصی یا رزروشده برای API مجاز نیست.');
    }
  } else {
    let resolved: Array<{ address: string }>;
    try {
      resolved = await dns.lookup(host, { all: true });
    } catch {
      throw new Error(`دامنه «${host}» قابل شناسایی (DNS) نیست.`);
    }
    if (!resolved || resolved.length === 0) {
      throw new Error(`دامنه «${host}» به آدرس IP معتبری اشاره نمی‌کند.`);
    }
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error('دامنه انتخاب‌شده به آدرس شبکه داخلی اشاره می‌کند و مسدود شد.');
      }
    }
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function loadOverrides(cacheDir: string): Partial<Record<ManagedApiId, PersistedApiOverride>> {
  const dirChanged = activeCacheDir !== cacheDir;
  activeCacheDir = cacheDir;
  if (cachedOverrides && !dirChanged) return cachedOverrides;
  const filePath = getConfigFilePath(cacheDir);
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedApiConfigFile>;
      if (raw && raw.overrides && typeof raw.overrides === 'object') {
        cachedOverrides = raw.overrides;
        return cachedOverrides;
      }
    }
  } catch {
    // ignore corrupt config
  }
  cachedOverrides = {};
  return cachedOverrides;
}

function saveOverrides(
  cacheDir: string,
  overrides: Partial<Record<ManagedApiId, PersistedApiOverride>>
): void {
  activeCacheDir = cacheDir;
  cachedOverrides = overrides;
  fs.mkdirSync(cacheDir, { recursive: true });
  const filePath = getConfigFilePath(cacheDir);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload: PersistedApiConfigFile = { version: 1, overrides };
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
}

export function getApiExtraConfig(id: ManagedApiId): {
  accountId: string;
  envMode: 'practice' | 'live';
  authHeaderName: string;
} {
  const overrides = loadOverrides(activeCacheDir);
  const ov = overrides[id];
  const envOandaAcc = id === 'oanda' ? (process.env.OANDA_ACCOUNT_ID || '').trim() : '';
  const envOandaMode: 'practice' | 'live' =
    id === 'oanda' && (process.env.OANDA_ENV || 'practice').trim().toLowerCase() === 'live'
      ? 'live'
      : 'practice';

  return {
    accountId: (ov?.accountId || '').trim() || envOandaAcc,
    envMode: ov?.envMode === 'live' || ov?.envMode === 'practice' ? ov.envMode : envOandaMode,
    authHeaderName: (ov?.authHeaderName || '').trim(),
  };
}

export function getApiSecret(id: ManagedApiId): string {
  const def = API_DEF_MAP.get(id);
  const overrides = loadOverrides(activeCacheDir);
  const ov = overrides[id];
  const stored = decryptSecret(ov?.apiKeyEnc, activeCacheDir).trim();
  if (stored) return stored;
  const primaryVar = def?.envVars[0];
  if (primaryVar) {
    return (process.env[primaryVar] || '').trim();
  }
  return '';
}

export function getApiBaseUrl(id: ManagedApiId): string {
  const def = API_DEF_MAP.get(id);
  if (!def) return '';
  const overrides = loadOverrides(activeCacheDir);
  const ov = overrides[id];
  if (ov?.customBaseUrl && ov.customBaseUrl.trim()) {
    return ov.customBaseUrl.trim().replace(/\/+$/, '');
  }
  if (id === 'oanda') {
    const extra = getApiExtraConfig('oanda');
    return extra.envMode === 'live'
      ? 'https://api-fxtrade.oanda.com'
      : 'https://api-fxpractice.oanda.com';
  }
  return def.defaultBaseUrl;
}

export function getApiAuthHeaders(id: ManagedApiId): Record<string, string> {
  const secret = getApiSecret(id);
  if (!secret) return {};
  const extra = getApiExtraConfig(id);
  if (id === 'oanda') {
    return {
      Authorization: `Bearer ${secret}`,
      'Accept-Datetime-Format': 'UNIX',
    };
  }
  if (id === 'twelvedata' || id === 'telegram' || id === 'thegraph' || id === 'firebase') {
    return {};
  }
  const headerName = extra.authHeaderName && HEADER_NAME_RE.test(extra.authHeaderName)
    ? extra.authHeaderName
    : 'x-api-key';
  if (headerName.toLowerCase() === 'authorization') {
    return {
      Authorization: /^bearer\s+/i.test(secret) ? secret : `Bearer ${secret}`,
    };
  }
  return { [headerName]: secret };
}

const API_DEFINITIONS: ManagedApiDefinition[] = [
  {
    id: 'oanda',
    name: 'OANDA v20 (Forex & Gold)',
    category: 'forex',
    endpointHost: 'api-fxpractice.oanda.com',
    defaultBaseUrl: 'https://api-fxpractice.oanda.com',
    description: 'دیتای لایو استریم و تاریخچه عمیق ۵٬۰۰۰ کندلی فارکس و طلا (اکانت دمو یا واقعی)',
    authMode: 'optional_env',
    envVars: ['OANDA_API_TOKEN', 'OANDA_ACCOUNT_ID', 'OANDA_ENV'],
    defaultTimeoutMs: 12000,
    defaultCacheTtlSec: 120,
    probeUrl: () => {
      const token = getApiSecret('oanda');
      if (!token) return null;
      const base = getApiBaseUrl('oanda');
      return `${base}/v3/instruments/EUR_USD/candles?granularity=M15&count=2&price=M`;
    },
    probeHeaders: () => ({
      Authorization: `Bearer ${getApiSecret('oanda')}`,
      'Accept-Datetime-Format': 'UNIX',
    }),
  },
  {
    id: 'yahoo_forex',
    name: 'Yahoo Finance v8 (Forex & Gold Free)',
    category: 'forex',
    endpointHost: 'query1.finance.yahoo.com',
    defaultBaseUrl: 'https://query1.finance.yahoo.com',
    description: 'فید رایگان بدون کلید برای جفت‌ارزهای فارکس، انس جهانی طلا (GC=F)، نقره و نفت',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 10000,
    defaultCacheTtlSec: 120,
    probeUrl: () => `${getApiBaseUrl('yahoo_forex')}/v8/finance/chart/EURUSD=X?interval=15m&range=1d`,
    probeHeaders: () => ({
      'User-Agent': YAHOO_UA,
      Accept: 'application/json',
      ...getApiAuthHeaders('yahoo_forex'),
    }),
  },
  {
    id: 'twelvedata',
    name: 'Twelve Data (Forex Backup)',
    category: 'forex',
    endpointHost: 'api.twelvedata.com',
    defaultBaseUrl: 'https://api.twelvedata.com',
    description: 'منبع پشتیبان کندل‌های فارکس و کالا در صورت تنظیم کلید API',
    authMode: 'optional_env',
    envVars: ['TWELVEDATA_API_KEY'],
    defaultTimeoutMs: 12000,
    defaultCacheTtlSec: 180,
    probeUrl: () => {
      const key = getApiSecret('twelvedata');
      if (!key) return null;
      return `${getApiBaseUrl('twelvedata')}/time_series?symbol=EUR/USD&interval=15min&outputsize=2&apikey=${encodeURIComponent(key)}`;
    },
  },
  {
    id: 'binance_vision',
    name: 'Binance Vision (CEX Spot & Archive)',
    category: 'cex',
    endpointHost: 'data-api.binance.vision',
    defaultBaseUrl: 'https://data-api.binance.vision',
    description: 'کندل‌های لحظه‌ای و آرشیو عمیق چندساله تا ۳٬۰۰۰٬۰۰۰ کندل ارزهای دیجیتال',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 8000,
    defaultCacheTtlSec: 60,
    probeUrl: () => `${getApiBaseUrl('binance_vision')}/api/v3/ping`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('binance_vision') }),
  },
  {
    id: 'mexc',
    name: 'MEXC Spot API',
    category: 'cex',
    endpointHost: 'api.mexc.com',
    defaultBaseUrl: 'https://api.mexc.com',
    description: 'قیمت زنده، تیکر ۲۴ ساعته و لیست کامل جفت‌ارزهای صرافی MEXC',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 6000,
    defaultCacheTtlSec: 60,
    probeUrl: () => `${getApiBaseUrl('mexc')}/api/v3/ping`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('mexc') }),
  },
  {
    id: 'tabdeal',
    name: 'Tabdeal Futures (FAPI Iran)',
    category: 'cex',
    endpointHost: 'api1.tabdeal.org',
    defaultBaseUrl: 'https://api1.tabdeal.org',
    description: 'کندل‌های تاریخی، تیکر لحظه‌ای و معاملات مستقیم فیوچرز اهرم پیشرفته صرافی ایرانی تبدیل (با پشتیبانی پراکسی ایران)',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 8000,
    defaultCacheTtlSec: 60,
    probeUrl: () => `${getApiBaseUrl('tabdeal')}/r/fapi/v1/time`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('tabdeal') }),
  },
  {
    id: 'dexscreener',
    name: 'DexScreener API',
    category: 'dex',
    endpointHost: 'api.dexscreener.com',
    defaultBaseUrl: 'https://api.dexscreener.com',
    description: 'جستجوی استخرهای DEX، نقدینگی، حجم ۵ دقیقه و تیکر لحظه‌ای توکن‌های آن‌چین',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 8000,
    defaultCacheTtlSec: 45,
    probeUrl: () => `${getApiBaseUrl('dexscreener')}/latest/dex/search?q=WETH`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('dexscreener') }),
  },
  {
    id: 'geckoterminal',
    name: 'GeckoTerminal API',
    category: 'dex',
    endpointHost: 'api.geckoterminal.com',
    defaultBaseUrl: 'https://api.geckoterminal.com',
    description: 'کندل‌های OHLCV، فی تایر و اطلاعات استخرهای صرافی غیرمتمرکز روی شبکه‌های مختلف',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 8000,
    defaultCacheTtlSec: 60,
    probeUrl: () => `${getApiBaseUrl('geckoterminal')}/api/v2/networks?page=1`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('geckoterminal') }),
  },
  {
    id: 'dexpaprika',
    name: 'DexPaprika Multi-Chain Index',
    category: 'dex',
    endpointHost: 'api.dexpaprika.com',
    defaultBaseUrl: 'https://api.dexpaprika.com',
    description: 'ایندکس صفحه‌بندی‌شده تا ۱٬۰۰۰ استخر در هر شبکه بلاکچین برای اسکرینر بازار',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 9000,
    defaultCacheTtlSec: 90,
    probeUrl: () => `${getApiBaseUrl('dexpaprika')}/networks`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('dexpaprika') }),
  },
  {
    id: 'tradingstrategy',
    name: 'TradingStrategy.ai (EVM DEX)',
    category: 'dex',
    endpointHost: 'tradingstrategy.ai',
    defaultBaseUrl: 'https://tradingstrategy.ai',
    description: 'تاریخچه رایگان و چندساله کندل استخرهای Uniswap و PancakeSwap روی EVM',
    authMode: 'none',
    envVars: [],
    defaultTimeoutMs: 10000,
    defaultCacheTtlSec: 300,
    probeUrl: () => `${getApiBaseUrl('tradingstrategy')}/api/chains`,
    probeHeaders: () => ({ Accept: 'application/json', ...getApiAuthHeaders('tradingstrategy') }),
  },
  {
    id: 'thegraph',
    name: 'The Graph / Pinax Token API',
    category: 'dex',
    endpointHost: 'api.pinax.network',
    defaultBaseUrl: 'https://api.pinax.network',
    description: 'تاریخچه دقیق OHLCV آن‌چین شبکه‌های EVM (در صورت تنظیم کلید API)',
    authMode: 'optional_env',
    envVars: ['THEGRAPH_TOKEN_API_KEY'],
    defaultTimeoutMs: 10000,
    defaultCacheTtlSec: 300,
    probeUrl: () => {
      const key = getApiSecret('thegraph');
      if (!key) return null;
      const overrides = loadOverrides(activeCacheDir);
      const custom = overrides.thegraph?.customBaseUrl?.trim();
      if (custom) return custom;
      return 'https://auth.thegraph.market/v1/auth/issue';
    },
  },
  {
    id: 'telegram',
    name: 'Telegram Bot API (Alerts)',
    category: 'alerts',
    endpointHost: 'api.telegram.org',
    defaultBaseUrl: 'https://api.telegram.org',
    description: 'ارسال خودکار هشدارهای قیمت، والیوم، اسیلاتور و پاین اسکریپت ۲۴/۷ به تلگرام',
    authMode: 'optional_env',
    envVars: ['TELEGRAM_BOT_TOKEN'],
    defaultTimeoutMs: 7000,
    defaultCacheTtlSec: 0,
    probeUrl: () => {
      const base = getApiBaseUrl('telegram');
      const token = getApiSecret('telegram');
      if (!token) return base;
      return `${base}/bot${encodeURIComponent(token)}/getMe`;
    },
  },
  {
    id: 'firebase',
    name: 'Firebase Auth & Firestore',
    category: 'auth',
    endpointHost: 'firestore.googleapis.com',
    defaultBaseUrl: 'https://firestore.googleapis.com',
    description: 'ورود با حساب گوگل و همگام‌سازی ابری اسکریپت‌ها و تنظیمات کاربران',
    authMode: 'config_file',
    envVars: [],
    defaultTimeoutMs: 8000,
    defaultCacheTtlSec: 0,
    probeUrl: () => {
      const overrides = loadOverrides(activeCacheDir);
      const custom = overrides.firebase?.customBaseUrl?.trim();
      if (custom) return custom;
      return 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
    },
  },
];

const API_DEF_MAP = new Map<ManagedApiId, ManagedApiDefinition>(
  API_DEFINITIONS.map((d) => [d.id, d])
);

export function initApiRegistry(cacheDir: string): void {
  loadOverrides(cacheDir);
}

export function isValidManagedApiId(id: string): id is ManagedApiId {
  return API_DEF_MAP.has(id as ManagedApiId);
}

export function isApiEnabled(id: ManagedApiId): boolean {
  const overrides = loadOverrides(activeCacheDir);
  const ov = overrides[id];
  return ov ? ov.enabled !== false : true;
}

export function getApiTimeoutMs(id: ManagedApiId): number {
  const def = API_DEF_MAP.get(id);
  const overrides = loadOverrides(activeCacheDir);
  const ov = overrides[id];
  if (ov && Number.isFinite(ov.timeoutMs) && ov.timeoutMs >= 1500 && ov.timeoutMs <= 60000) {
    return ov.timeoutMs;
  }
  return def?.defaultTimeoutMs ?? 10000;
}

export function resolveManagedApiIdForUrl(url: string): ManagedApiId | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'api.mexc.com') return 'mexc';
    if (host === 'api1.tabdeal.org' || host === 'api-web.tabdeal.org') return 'tabdeal';
    if (host === 'data-api.binance.vision' || host === 'data.binance.vision') return 'binance_vision';
    if (host === 'api.dexscreener.com') return 'dexscreener';
    if (host === 'api.geckoterminal.com') return 'geckoterminal';
    if (host === 'api.dexpaprika.com') return 'dexpaprika';
    if (host === 'tradingstrategy.ai' || host.endsWith('.tradingstrategy.ai')) return 'tradingstrategy';
    if (host === 'api.pinax.network' || host === 'auth.thegraph.market') return 'thegraph';
    if (host === 'api-fxpractice.oanda.com' || host === 'api-fxtrade.oanda.com') return 'oanda';
    if (host === 'query1.finance.yahoo.com' || host === 'query2.finance.yahoo.com') return 'yahoo_forex';
    if (host === 'api.twelvedata.com') return 'twelvedata';
    if (host === 'api.telegram.org') return 'telegram';

    const overrides = loadOverrides(activeCacheDir);
    for (const def of API_DEFINITIONS) {
      const custom = overrides[def.id]?.customBaseUrl?.trim();
      if (!custom) continue;
      try {
        if (new URL(custom).hostname.toLowerCase() === host) {
          return def.id;
        }
      } catch {
        // ignore invalid custom URL
      }
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export function rewriteManagedApiUrl(url: string): {
  url: string;
  managedApiId: ManagedApiId | null;
} {
  const managedApiId = resolveManagedApiIdForUrl(url);
  if (!managedApiId) {
    return { url, managedApiId: null };
  }
  const overrides = loadOverrides(activeCacheDir);
  const customBase = overrides[managedApiId]?.customBaseUrl?.trim().replace(/\/+$/, '');
  if (!customBase) {
    return { url, managedApiId };
  }
  const def = API_DEF_MAP.get(managedApiId);
  if (!def) return { url, managedApiId };
  try {
    const parsed = new URL(url);
    const defaultOrigin = new URL(def.defaultBaseUrl).origin;
    if (parsed.origin === defaultOrigin) {
      return {
        url: `${customBase}${parsed.pathname}${parsed.search}`,
        managedApiId,
      };
    }
  } catch {
    // fallback to original URL
  }
  return { url, managedApiId };
}

function computeSecretState(
  def: ManagedApiDefinition,
  ov: PersistedApiOverride | undefined,
  cacheDir: string
): {
  configured: boolean;
  statusText: string;
  hasStoredSecret: boolean;
  secretMasked: string;
  secretSource: 'admin' | 'env' | 'none';
} {
  const storedDecrypted = decryptSecret(ov?.apiKeyEnc, cacheDir).trim();
  const hasStoredSecret = storedDecrypted.length > 0;
  const primaryVar = def.envVars[0];
  const envSecret = primaryVar ? (process.env[primaryVar] || '').trim() : '';
  const hasEnvSecret = envSecret.length > 0;

  const secretSource: 'admin' | 'env' | 'none' = hasStoredSecret
    ? 'admin'
    : hasEnvSecret
      ? 'env'
      : 'none';
  const effectiveSecret = hasStoredSecret ? storedDecrypted : envSecret;
  const secretMasked = effectiveSecret ? maskSecret(effectiveSecret) : '';

  if (def.authMode === 'none') {
    return {
      configured: true,
      statusText: hasStoredSecret
        ? 'کلید اختصاصی ذخیره شده (پنل مدیریت)'
        : 'رایگان بدون نیاز به کلید',
      hasStoredSecret,
      secretMasked,
      secretSource,
    };
  }
  if (def.authMode === 'config_file') {
    const fbPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const exists = fs.existsSync(fbPath);
    return {
      configured: exists || hasStoredSecret,
      statusText: hasStoredSecret
        ? 'پیکربندی شده (پنل مدیریت)'
        : exists
          ? 'پیکربندی شده (Firebase Config)'
          : 'پیکربندی نشده',
      hasStoredSecret,
      secretMasked,
      secretSource,
    };
  }

  if (def.id === 'oanda') {
    const extra = getApiExtraConfig('oanda');
    const hasAcc = extra.accountId.length > 0;
    const envLabel = extra.envMode === 'live' ? 'Live' : 'Demo';
    const srcLabel = secretSource === 'admin' ? 'پنل' : 'ENV';
    if (effectiveSecret && hasAcc) {
      return {
        configured: true,
        statusText: `متصل (${envLabel} · ${srcLabel})`,
        hasStoredSecret,
        secretMasked,
        secretSource,
      };
    }
    if (effectiveSecret) {
      return {
        configured: true,
        statusText: `توکن تنظیم شده (${envLabel} · ${srcLabel})`,
        hasStoredSecret,
        secretMasked,
        secretSource,
      };
    }
    return {
      configured: false,
      statusText: 'تنظیم نشده (اختیاری)',
      hasStoredSecret: false,
      secretMasked: '',
      secretSource: 'none',
    };
  }

  if (secretSource === 'admin') {
    return {
      configured: true,
      statusText: 'تنظیم شده در پنل مدیریت (رمزنگاری‌شده)',
      hasStoredSecret: true,
      secretMasked,
      secretSource: 'admin',
    };
  }
  if (secretSource === 'env') {
    return {
      configured: true,
      statusText: 'تنظیم شده در سرور (ENV)',
      hasStoredSecret: false,
      secretMasked,
      secretSource: 'env',
    };
  }
  return {
    configured: false,
    statusText: 'تنظیم نشده (اختیاری)',
    hasStoredSecret: false,
    secretMasked: '',
    secretSource: 'none',
  };
}

export function listManagedApis(cacheDir: string): AdminApiItem[] {
  const overrides = loadOverrides(cacheDir);
  return API_DEFINITIONS.map((def) => {
    const ov = overrides[def.id];
    const secretState = computeSecretState(def, ov, cacheDir);
    const extra = getApiExtraConfig(def.id);
    const baseUrl = getApiBaseUrl(def.id);
    let endpointHost = def.endpointHost;
    try {
      endpointHost = new URL(baseUrl).host || def.endpointHost;
    } catch {
      endpointHost = def.endpointHost;
    }
    return {
      id: def.id,
      name: def.name,
      category: def.category,
      endpointHost,
      defaultBaseUrl: def.defaultBaseUrl,
      baseUrl,
      customBaseUrl: (ov?.customBaseUrl || '').trim(),
      description: def.description,
      authMode: def.authMode,
      envVars: def.envVars,
      secretConfigured: secretState.configured,
      secretStatusText: secretState.statusText,
      hasStoredSecret: secretState.hasStoredSecret,
      secretMasked: secretState.secretMasked,
      secretSource: secretState.secretSource,
      accountId: extra.accountId,
      envMode: extra.envMode,
      authHeaderName: extra.authHeaderName,
      enabled: ov ? ov.enabled !== false : true,
      timeoutMs: ov?.timeoutMs ?? def.defaultTimeoutMs,
      cacheTtlSec: ov?.cacheTtlSec ?? def.defaultCacheTtlSec,
      note: ov?.note ?? '',
      updatedAtMs: ov?.updatedAtMs ?? null,
      health: healthMap.get(def.id) ?? null,
    };
  });
}

export async function updateManagedApi(
  cacheDir: string,
  id: ManagedApiId,
  patch: AdminApiUpdatePatch
): Promise<AdminApiItem[]> {
  const def = API_DEF_MAP.get(id);
  if (!def) throw new Error('شناسه API نامعتبر است.');

  const overrides = { ...loadOverrides(cacheDir) };
  const prev = overrides[id];

  const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : (prev?.enabled ?? true);
  const rawTimeout =
    typeof patch.timeoutMs === 'number' ? patch.timeoutMs : (prev?.timeoutMs ?? def.defaultTimeoutMs);
  const timeoutMs = Math.min(
    60000,
    Math.max(1500, Math.round(Number.isFinite(rawTimeout) ? rawTimeout : def.defaultTimeoutMs))
  );

  const rawTtl =
    typeof patch.cacheTtlSec === 'number'
      ? patch.cacheTtlSec
      : (prev?.cacheTtlSec ?? def.defaultCacheTtlSec);
  const cacheTtlSec = Math.min(
    86400,
    Math.max(0, Math.round(Number.isFinite(rawTtl) ? rawTtl : def.defaultCacheTtlSec))
  );

  const note = typeof patch.note === 'string' ? patch.note.trim().slice(0, 200) : (prev?.note ?? '');

  let customBaseUrl = prev?.customBaseUrl;
  if (patch.resetBaseUrl === true) {
    customBaseUrl = undefined;
  } else if (typeof patch.customBaseUrl === 'string') {
    const trimmedUrl = patch.customBaseUrl.trim();
    if (!trimmedUrl || trimmedUrl.replace(/\/+$/, '') === def.defaultBaseUrl) {
      customBaseUrl = undefined;
    } else {
      customBaseUrl = await assertPublicHttpsBaseUrl(trimmedUrl);
    }
  }

  let apiKeyEnc = prev?.apiKeyEnc;
  if (patch.clearApiKey === true) {
    apiKeyEnc = undefined;
  } else if (typeof patch.apiKey === 'string') {
    const trimmedKey = patch.apiKey.trim();
    if (trimmedKey.length > 0) {
      if (trimmedKey.length > 512) {
        throw new Error('طول کلید API بیش از حد مجاز است.');
      }
      apiKeyEnc = encryptSecret(trimmedKey, cacheDir);
    }
  }

  let accountId = prev?.accountId;
  if (typeof patch.accountId === 'string') {
    const cleanAcc = patch.accountId.trim().slice(0, 80);
    accountId = cleanAcc || undefined;
  }

  let envMode = prev?.envMode;
  if (patch.envMode === 'live' || patch.envMode === 'practice') {
    envMode = patch.envMode;
  }

  let authHeaderName = prev?.authHeaderName;
  if (typeof patch.authHeaderName === 'string') {
    const cleanHeader = patch.authHeaderName.trim();
    if (!cleanHeader) {
      authHeaderName = undefined;
    } else if (!HEADER_NAME_RE.test(cleanHeader)) {
      throw new Error('نام هدر کلید API نامعتبر است (مثلاً x-api-key یا Authorization).');
    } else {
      authHeaderName = cleanHeader;
    }
  }

  overrides[id] = {
    enabled,
    timeoutMs,
    cacheTtlSec,
    note,
    updatedAtMs: Date.now(),
    ...(customBaseUrl ? { customBaseUrl } : {}),
    ...(apiKeyEnc ? { apiKeyEnc } : {}),
    ...(accountId ? { accountId } : {}),
    ...(envMode ? { envMode } : {}),
    ...(authHeaderName ? { authHeaderName } : {}),
  };

  saveOverrides(cacheDir, overrides);
  return listManagedApis(cacheDir);
}

export async function testManagedApi(cacheDir: string, id: ManagedApiId): Promise<AdminApiHealth> {
  const def = API_DEF_MAP.get(id);
  if (!def) {
    throw new Error('شناسه API نامعتبر است.');
  }

  const overrides = loadOverrides(cacheDir);
  const ov = overrides[id];
  const timeoutMs = ov?.timeoutMs ?? def.defaultTimeoutMs;
  const url = def.probeUrl();
  const checkedAtMs = Date.now();

  if (!url) {
    const res: AdminApiHealth = {
      status: 'unconfigured',
      statusCode: null,
      latencyMs: null,
      checkedAtMs,
      message: `کلید API (${def.envVars[0] || 'API Key'}) تنظیم نشده است.`,
    };
    healthMap.set(id, res);
    return res;
  }

  // Re-validate custom URLs against DNS rebinding before outbound probe
  if (ov?.customBaseUrl) {
    try {
      await assertPublicHttpsBaseUrl(ov.customBaseUrl);
    } catch (err) {
      const health: AdminApiHealth = {
        status: 'error',
        statusCode: null,
        latencyMs: null,
        checkedAtMs: Date.now(),
        message: err instanceof Error ? err.message : 'آدرس API امن نیست.',
      };
      healthMap.set(id, health);
      return health;
    }
  }

  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 10000));

  try {
    const headers = def.probeHeaders ? def.probeHeaders() : { Accept: 'application/json' };
    if (id === 'tabdeal') {
      const proxied = await tabdealHttpRequest({
        url,
        headers,
        timeoutMs: Math.min(timeoutMs, 10000),
      });
      const latencyMs = Date.now() - t0;
      const health: AdminApiHealth = {
        status: proxied.ok ? 'online' : 'error',
        statusCode: proxied.status,
        latencyMs,
        checkedAtMs: Date.now(),
        message: proxied.ok
          ? `پاسخ موفق${proxied.usedProxy ? ' (از طریق پراکسی ایران)' : ''} در ${latencyMs} میلی‌ثانیه`
          : `پاسخ خطا از صرافی تبدیل (HTTP ${proxied.status})`,
      };
      healthMap.set(id, health);
      return health;
    }

    const response = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - t0;

    // For unauthenticated Telegram root ping, 200/302/404 still confirms network reachability
    const hasTgToken = Boolean(getApiSecret('telegram'));
    const isReachable =
      response.ok || (id === 'telegram' && !hasTgToken && response.status < 500);

    const health: AdminApiHealth = {
      status: isReachable ? 'online' : 'error',
      statusCode: response.status,
      latencyMs,
      checkedAtMs: Date.now(),
      message: isReachable
        ? `پاسخ موفق در ${latencyMs} میلی‌ثانیه`
        : response.status >= 500
          ? `اختلال موقت در سرور سایت مبدا (HTTP ${response.status})`
          : `پاسخ خطا از سرور مقصد (HTTP ${response.status})`,
    };
    healthMap.set(id, health);
    return health;
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const health: AdminApiHealth = {
      status: 'offline',
      statusCode: null,
      latencyMs,
      checkedAtMs: Date.now(),
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'زمان انتظار به پایان رسید (Timeout)'
          : 'اتصال به سرور مقصد برقرار نشد',
    };
    healthMap.set(id, health);
    return health;
  } finally {
    clearTimeout(timer);
  }
}

export async function testAllManagedApis(cacheDir: string): Promise<AdminApiItem[]> {
  await Promise.all(API_DEFINITIONS.map((def) => testManagedApi(cacheDir, def.id).catch(() => null)));
  return listManagedApis(cacheDir);
}
