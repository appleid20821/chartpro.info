import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request } from 'express';
import {
  clampLimitOffsetPct,
  computeExchangeOrderPrice,
  computeSignedLimitOrderPrice,
  normalizeExchangeOrderType,
  normalizeLimitOffsetMode,
  type ExchangeOrderType,
  type LimitOffsetMode,
} from '../lib/exchangeWebhooks.ts';

const LBANK_SPOT_BASE = 'https://api.lbkex.com';
const LBANK_FUTURES_BASE = 'https://lbkperp.lbank.com';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const rateBuckets = new Map<string, number[]>();

export type LBankMarketMode = 'spot' | 'futures';
export type LBankOrderSizeUnit = 'usdt' | 'base';
export type LBankMarginMode = 'isolated' | 'cross';

export interface LBankCredentialRecord {
  ownerHash: string;
  apiKeyEnc: string;
  apiSecretEnc: string;
  apiKeyMasked: string;
  marketMode: LBankMarketMode;
  orderSizeUnit: LBankOrderSizeUnit;
  leverage: number;
  marginMode: LBankMarginMode;
  updatedAt: number;
}

interface LBankStoreFile {
  version: 1;
  records: LBankCredentialRecord[];
}

export interface LBankPublicStatus {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: LBankMarketMode;
  orderSizeUnit: LBankOrderSizeUnit;
  leverage: number;
  marginMode: LBankMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface LBankTestResult {
  ok: boolean;
  marketMode: LBankMarketMode;
  usdtAvailable?: string;
  usdtTotal?: string;
  summaryFa: string;
  error?: string;
  statusCode?: number;
}

export interface LBankOrderExecutionInput {
  ownerHash?: string | null;
  isTest?: boolean;
  pairLabel: string;
  symbol?: string;
  symbolOverride?: string;
  action: 'buy' | 'sell';
  orderType: ExchangeOrderType;
  price: number;
  limitOffsetPct?: number;
  signedLimitOffset?: number;
  limitOffsetMode?: LimitOffsetMode;
  orderSize?: string;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
  marketModeOverride?: LBankMarketMode;
  leverageOverride?: number;
  marginModeOverride?: LBankMarginMode;
  orderSizeUnitOverride?: LBankOrderSizeUnit;
  credentialOverride?: {
    apiKey: string;
    apiSecret: string;
    marketMode: LBankMarketMode;
    orderSizeUnit: LBankOrderSizeUnit;
    leverage: number;
    marginMode: LBankMarginMode;
  };
}

export interface LBankOrderExecutionResult {
  ok: boolean;
  status?: number;
  orderId?: string;
  summaryFa?: string;
  error?: string;
  executedPrice?: number;
  filledQty?: number;
  notionalUsd?: number;
  marginUsd?: number;
  leverage?: number;
  realizedPnlUsd?: number;
  feeUsd?: number;
  priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
  reversedClose?: {
    direction: 'long' | 'short';
    entryPrice?: number;
    exitPrice?: number;
    quantity?: number;
    leverage?: number;
    realizedPnlUsd?: number;
    feeUsd?: number;
    priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
  };
}

interface FuturesInstrumentSpec {
  symbol: string;
  volumeTick: number;
  priceTick: number;
  minOrderVolume: number;
}

let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedRecords: LBankCredentialRecord[] = [];
let cachedServerIp: { ip: string | null; fetchedAt: number } = { ip: null, fetchedAt: 0 };
let cachedFuturesInstruments: { map: Map<string, FuturesInstrumentSpec>; fetchedAt: number } = {
  map: new Map(),
  fetchedAt: 0,
};

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(ip) ?? [];
  const fresh = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (fresh.length >= RATE_MAX_PER_MIN) {
    rateBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  rateBuckets.set(ip, fresh);
  return true;
}

export function hashAlertOwnerKey(rawKey: string): string {
  return crypto.createHash('sha256').update(`ethlab_alert_owner_v1:${rawKey}`).digest('hex');
}

export function readAlertOwnerHash(req: Request): string | null {
  const header = req.headers['x-alert-owner-key'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 128) return null;
  return hashAlertOwnerKey(trimmed);
}

function getOrCreateEncryptionKey(cacheDir: string): Buffer {
  const envKey = (process.env.ALERT_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  const keyPath = path.join(cacheDir, '.alert-key');
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, fresh.toString('hex'), { mode: 0o600 });
    return fresh;
  } catch {
    return crypto.createHash('sha256').update(`fallback:${cacheDir}`).digest();
  }
}

function encryptSecret(plain: string, key: Buffer): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

function decryptSecret(encoded: string | undefined, key: Buffer): string {
  if (!encoded) return '';
  try {
    const parts = encoded.split('.');
    if (parts.length !== 3) return '';
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function writeJsonAtomic(targetPath: string, data: unknown): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);
}

function maskApiKey(apiKey: string): string {
  const clean = apiKey.trim();
  if (clean.length <= 8) return '••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function getStorePath(): string {
  return path.join(activeCacheDir, 'lbank-credentials.enc.json');
}

function loadStoreFromDisk(): void {
  if (!activeCacheDir) return;
  const storePath = getStorePath();
  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<LBankStoreFile>;
      if (Array.isArray(parsed.records)) {
        cachedRecords = parsed.records.filter(
          (r): r is LBankCredentialRecord =>
            Boolean(r && typeof r.ownerHash === 'string' && typeof r.apiKeyEnc === 'string' && typeof r.apiSecretEnc === 'string')
        );
      }
    }
  } catch {
    cachedRecords = [];
  }
}

function persistStoreToDisk(): void {
  if (!activeCacheDir) return;
  try {
    if (!fs.existsSync(activeCacheDir)) {
      fs.mkdirSync(activeCacheDir, { recursive: true });
    }
    const payload: LBankStoreFile = {
      version: 1,
      records: cachedRecords.slice(0, 200),
    };
    writeJsonAtomic(getStorePath(), payload);
  } catch {
    // ignore disk errors
  }
}

export function hasLBankCredentials(ownerHash: string | null | undefined): boolean {
  if (!ownerHash) return false;
  return cachedRecords.some((r) => r.ownerHash === ownerHash);
}

export function getLBankAccountTradingConfig(ownerHash: string | null | undefined): {
  marketMode: LBankMarketMode;
  leverage: number;
  orderSizeUnit: LBankOrderSizeUnit;
} | null {
  if (!ownerHash) return null;
  const rec = cachedRecords.find((r) => r.ownerHash === ownerHash);
  if (!rec) return null;
  return {
    marketMode: rec.marketMode,
    leverage: Math.max(1, Math.min(125, Math.round(rec.leverage || 1))),
    orderSizeUnit: rec.orderSizeUnit,
  };
}

function getDecryptedCredentials(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  record: LBankCredentialRecord;
} | null {
  if (!activeEncKey) return null;
  const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
  if (!record) return null;
  const apiKey = decryptSecret(record.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(record.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, record };
}

export function getDecryptedLBankLegacyRecord(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  marketMode: LBankMarketMode;
  orderSizeUnit: LBankOrderSizeUnit;
  leverage: number;
  marginMode: LBankMarginMode;
  updatedAt: number;
} | null {
  const c = getDecryptedCredentials(ownerHash);
  if (!c) return null;
  return {
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    marketMode: c.record.marketMode,
    orderSizeUnit: c.record.orderSizeUnit,
    leverage: c.record.leverage,
    marginMode: c.record.marginMode,
    updatedAt: c.record.updatedAt,
  };
}

export function setLBankActiveCredentialsFromProfile(
  ownerHash: string,
  params: {
    apiKey: string;
    apiSecret: string;
    marketMode: LBankMarketMode;
    orderSizeUnit: LBankOrderSizeUnit;
    leverage: number;
    marginMode: LBankMarginMode;
  }
): void {
  if (!ownerHash || !activeEncKey) return;
  const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
  const next: LBankCredentialRecord = {
    ownerHash,
    apiKeyEnc: encryptSecret(params.apiKey, activeEncKey),
    apiSecretEnc: encryptSecret(params.apiSecret, activeEncKey),
    apiKeyMasked: maskApiKey(params.apiKey),
    marketMode: params.marketMode === 'futures' ? 'futures' : 'spot',
    orderSizeUnit: params.orderSizeUnit === 'base' ? 'base' : 'usdt',
    leverage: Math.max(1, Math.min(125, Math.round(params.leverage || 10))),
    marginMode: params.marginMode === 'cross' ? 'cross' : 'isolated',
    updatedAt: Date.now(),
  };
  if (idx >= 0) cachedRecords[idx] = next;
  else cachedRecords.push(next);
  persistStoreToDisk();
}

/**
 * Fetches this server's public outbound IPv4 address (cached 10 minutes) so users can
 * whitelist it in LBank's required API IP Address field.
 */
export async function getServerOutboundIp(): Promise<string | null> {
  const now = Date.now();
  if (cachedServerIp.ip && now - cachedServerIp.fetchedAt < 10 * 60_000) {
    return cachedServerIp.ip;
  }

  const sources = [
    { url: 'https://api.ipify.org?format=json', isJson: true },
    { url: 'https://api4.my-ip.io/v2/ip.json', isJson: true },
    { url: 'https://ifconfig.me/ip', isJson: false },
  ];

  for (const src of sources) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(src.url, { signal: controller.signal, redirect: 'manual' });
      if (!res.ok) continue;
      let candidate = '';
      if (src.isJson) {
        const j = (await res.json().catch(() => ({}))) as { ip?: string };
        candidate = String(j.ip || '').trim();
      } else {
        candidate = (await res.text()).trim();
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate)) {
        cachedServerIp = { ip: candidate, fetchedAt: now };
        return candidate;
      }
    } catch {
      // try next source
    } finally {
      clearTimeout(timer);
    }
  }
  return cachedServerIp.ip;
}

function createLBankNonce(): string {
  return crypto.randomBytes(20).toString('hex').slice(0, 35);
}

/**
 * Computes LBank V2 HmacSHA256 signature:
 * 1. Merge request params + { echostr, signature_method: 'HmacSHA256', timestamp }
 * 2. Sort keys by ASCII code, join as k1=v1&k2=v2
 * 3. Uppercase MD5 hex digest of the query string
 * 4. HMAC-SHA256(md5Upper, apiSecret) -> lowercase hex
 */
function buildLBankHmacSignature(
  params: Record<string, string>,
  apiSecret: string,
  timestamp: string,
  echostr: string
): string {
  const merged: Record<string, string> = {
    ...params,
    echostr,
    signature_method: 'HmacSHA256',
    timestamp,
  };
  const sortedKeys = Object.keys(merged).sort();
  const queryString = sortedKeys.map((k) => `${k}=${merged[k]}`).join('&');
  const md5Upper = crypto.createHash('md5').update(queryString, 'utf8').digest('hex').toUpperCase();
  return crypto.createHmac('sha256', apiSecret).update(md5Upper, 'utf8').digest('hex');
}

async function fetchLBankServerTimestamp(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${LBANK_SPOT_BASE}/v2/timestamp.do`, {
      signal: controller.signal,
      redirect: 'manual',
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { data?: number | string };
      const ts = Number(json.data);
      if (Number.isFinite(ts) && ts > 1_600_000_000_000) {
        return String(Math.floor(ts));
      }
    }
  } catch {
    // fallback to local time
  } finally {
    clearTimeout(timer);
  }
  return String(Date.now());
}

function translateLBankError(errorCode: number | string | undefined, rawMsg?: string): string {
  const code = Number(errorCode);
  switch (code) {
    case 10001:
      return 'پارامترهای ارسالی به LBank ناقص یا نامعتبر هستند (کد 10001).';
    case 10002:
      return 'تایید امضای دیجیتال در LBank ناموفق بود؛ کلید API Secret را بررسی کنید (کد 10002).';
    case 10003:
      return 'امضای درخواست نامعتبر است؛ روش تایید کلید باید HmacSHA256 باشد (کد 10003).';
    case 10004:
      return 'درخواست بیش از حد سریع ارسال شده است (محدودیت نرخ LBank - کد 10004).';
    case 10005:
      return 'کلید API Key در صرافی LBank یافت نشد یا حذف شده است (کد 10005).';
    case 10007:
      return 'امضای HmacSHA256 با کلید API Secret مطابقت ندارد؛ لطفاً API Secret را مجدداً وارد کنید (کد 10007).';
    case 10008:
      return 'آی‌پی این سرور در لیست IP Address مجاز کلید API شما در LBank ثبت نشده است (کد 10008). IP نمایش‌داده‌شده را در تنظیمات API صرافی LBank اضافه کنید.';
    case 10009:
      return 'این کلید API دسترسی معامله ندارد؛ تیک Spot / Futures را در پنل LBank فعال کنید (کد 10009).';
    case 10010:
      return 'موجودی حساب LBank برای ثبت این سفارش کافی نیست (کد 10010).';
    case 10016:
      return 'جفت‌ارز درخواستی در صرافی LBank پشتیبانی نمی‌شود یا نماد آن متفاوت است (کد 10016).';
    case 10018:
      return 'مقدار سفارش کمتر از حداقل مجاز صرافی LBank است (کد 10018).';
    case 10025:
      return 'موجودی کافی نیست (کد 10025).';
    case 10029:
      return 'مقدار یا قیمت سفارش با دقت مجاز LBank مطابقت ندارد (کد 10029).';
    case 10033:
      return 'اختلاف زمان سرور با LBank بیش از حد مجاز است (کد 10033).';
    default: {
      const msg = (rawMsg || '').trim();
      if (msg) {
        return `خطای صرافی LBank${Number.isFinite(code) && code > 0 ? ` (کد ${code})` : ''}: ${msg}`;
      }
      return `خطای صرافی LBank${Number.isFinite(code) && code > 0 ? ` (کد ${code})` : ''}.`;
    }
  }
}

async function callLBankSpotPrivate(
  endpointPath: string,
  apiKey: string,
  apiSecret: string,
  extraParams: Record<string, string>
): Promise<{
  ok: boolean;
  httpStatus: number;
  data?: unknown;
  errorCode?: number;
  rawMsg?: string;
  errorFa?: string;
}> {
  const timestamp = await fetchLBankServerTimestamp();
  const echostr = createLBankNonce();

  const bodyParams: Record<string, string> = {
    api_key: apiKey,
    ...extraParams,
  };
  const sign = buildLBankHmacSignature(bodyParams, apiSecret, timestamp, echostr);

  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(bodyParams)) {
    form.append(k, v);
  }
  form.append('sign', sign);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${LBANK_SPOT_BASE}${endpointPath}`, {
      method: 'POST',
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        timestamp,
        signature_method: 'HmacSHA256',
        echostr,
      },
      body: form.toString(),
    });

    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.status === 403) {
        return {
          ok: false,
          httpStatus: 403,
          errorFa: 'دسترسی به سرور LBank از آی‌پی فعلی مسدود شده است (HTTP 403).',
        };
      }
      return {
        ok: false,
        httpStatus: res.status,
        errorFa: `پاسخ نامعتبر از LBank Spot (HTTP ${res.status}).`,
      };
    }

    const isSuccess = json.result === true || json.result === 'true';
    const errorCode = typeof json.error_code === 'number' ? json.error_code : Number(json.error_code ?? 0);
    const rawMsg = typeof json.msg === 'string' ? json.msg : '';

    if (res.ok && isSuccess) {
      return { ok: true, httpStatus: res.status, data: json.data, errorCode: 0, rawMsg };
    }

    return {
      ok: false,
      httpStatus: res.status,
      errorCode,
      rawMsg,
      errorFa: translateLBankError(errorCode, rawMsg),
    };
  } catch {
    return {
      ok: false,
      httpStatus: 0,
      errorFa: 'خطا در برقراری ارتباط با سرور LBank Spot (Timeout).',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFuturesInstruments(): Promise<Map<string, FuturesInstrumentSpec>> {
  const now = Date.now();
  if (cachedFuturesInstruments.map.size > 0 && now - cachedFuturesInstruments.fetchedAt < 15 * 60_000) {
    return cachedFuturesInstruments.map;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${LBANK_FUTURES_BASE}/cfd/openApi/v1/pub/instrument?productGroup=SwapU`, {
      signal: controller.signal,
      redirect: 'manual',
    });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as {
        data?: Array<{
          symbol?: string;
          volumeTick?: number | string;
          priceTick?: number | string;
          minOrderVolume?: number | string;
        }>;
      };
      if (Array.isArray(json.data)) {
        const map = new Map<string, FuturesInstrumentSpec>();
        for (const item of json.data) {
          const sym = String(item.symbol || '').toUpperCase();
          if (!sym) continue;
          map.set(sym, {
            symbol: sym,
            volumeTick: Number(item.volumeTick) || 0.001,
            priceTick: Number(item.priceTick) || 0.01,
            minOrderVolume: Number(item.minOrderVolume) || 0.001,
          });
        }
        if (map.size > 0) {
          cachedFuturesInstruments = { map, fetchedAt: now };
        }
      }
    }
  } catch {
    // use existing cache
  } finally {
    clearTimeout(timer);
  }
  return cachedFuturesInstruments.map;
}

async function callLBankFuturesPrivate(
  method: 'GET' | 'POST',
  endpointPath: string,
  apiKey: string,
  apiSecret: string,
  params: Record<string, string>
): Promise<{
  ok: boolean;
  httpStatus: number;
  data?: unknown;
  errorCode?: number;
  rawMsg?: string;
  errorFa?: string;
}> {
  const timestamp = await fetchLBankServerTimestamp();
  const echostr = createLBankNonce();

  const signedParams: Record<string, string> = {
    api_key: apiKey,
    ...params,
  };
  const sign = buildLBankHmacSignature(signedParams, apiSecret, timestamp, echostr);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    let url = `${LBANK_FUTURES_BASE}${endpointPath}`;
    let bodyStr: string | undefined;
    const headers: Record<string, string> = {
      timestamp,
      signature_method: 'HmacSHA256',
      echostr,
      api_key: apiKey,
      sign,
    };

    if (method === 'GET') {
      const qs = new URLSearchParams({ ...signedParams, sign }).toString();
      url = `${url}?${qs}`;
    } else {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify({ ...signedParams, sign });
    }

    const res = await fetch(url, {
      method,
      signal: controller.signal,
      redirect: 'manual',
      headers,
      body: bodyStr,
    });

    const text = await res.text();
    if (res.status === 403 && text.toLowerCase().includes('openresty')) {
      return {
        ok: false,
        httpStatus: 403,
        errorFa:
          'درگاه فیوچرز LBank (lbkperp.lbank.com) دسترسی از آی‌پی فعلی سرور (آمریکا) را با کد 403 محدود کرده است. برای معاملات اسپات LBank همینجا کار می‌کند، و برای فیوچرز LBank کافی است اپلیکیشن روی سرور VPS غیرامریکایی (اروپا/آسیا) اجرا شود.',
      };
    }

    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        httpStatus: res.status,
        errorFa: `پاسخ غیرمنتظره از LBank Futures (HTTP ${res.status}).`,
      };
    }

    const isSuccess = json.result === true || json.result === 'true' || Number(json.error_code) === 0;
    const errorCode = Number(json.error_code ?? 0);
    const rawMsg = typeof json.msg === 'string' ? json.msg : typeof json.message === 'string' ? json.message : '';

    if (res.ok && isSuccess) {
      return { ok: true, httpStatus: res.status, data: json.data, errorCode: 0, rawMsg };
    }

    return {
      ok: false,
      httpStatus: res.status,
      errorCode,
      rawMsg,
      errorFa: translateLBankError(errorCode, rawMsg),
    };
  } catch {
    return {
      ok: false,
      httpStatus: 0,
      errorFa: 'خطا در برقراری ارتباط با سرور LBank Futures (Timeout).',
    };
  } finally {
    clearTimeout(timer);
  }
}

function stripLBankPerpSuffix(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\.PS$/i, '')
    .replace(/\.P$/i, '')
    .replace(/[\s_-]*(PERPETUAL|PERP|FUTURES|SWAP)$/i, '')
    .trim();
}

function resolveLBankSymbols(pairLabel: string, rawSymbol?: string, symbolOverride?: string): {
  spotSymbol: string;
  futuresSymbol: string;
  base: string;
  quote: string;
} {
  const override = stripLBankPerpSuffix(symbolOverride || '');
  if (override) {
    const cleanOverride = override.replace(/[/\-\s]+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
    if (cleanOverride.includes('_')) {
      const [b, q] = cleanOverride.split('_');
      const base = (stripLBankPerpSuffix(b || '') || 'ETH').toUpperCase();
      const quote = (stripLBankPerpSuffix(q || '') || 'USDT').toUpperCase();
      return {
        spotSymbol: `${base.toLowerCase()}_${quote.toLowerCase()}`,
        futuresSymbol: `${base}${quote}`,
        base,
        quote,
      };
    }
    const upper = cleanOverride.toUpperCase();
    const knownQuotes = ['USDT', 'USDC', 'BTC', 'ETH'];
    for (const q of knownQuotes) {
      if (upper.endsWith(q) && upper.length > q.length) {
        const base = upper.slice(0, upper.length - q.length);
        return {
          spotSymbol: `${base.toLowerCase()}_${q.toLowerCase()}`,
          futuresSymbol: `${base}${q}`,
          base,
          quote: q,
        };
      }
    }
  }

  const slashParts = stripLBankPerpSuffix(pairLabel || '')
    .split('/')
    .map((p) => stripLBankPerpSuffix(p).replace(/[^A-Za-z0-9]/g, '').toUpperCase())
    .filter(Boolean);
  if (slashParts.length >= 2) {
    const base = slashParts[0];
    const quote = slashParts[1];
    return {
      spotSymbol: `${base.toLowerCase()}_${quote.toLowerCase()}`,
      futuresSymbol: `${base}${quote}`,
      base,
      quote,
    };
  }

  const clean = stripLBankPerpSuffix(rawSymbol || pairLabel).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const knownQuotes = ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH'];
  for (const q of knownQuotes) {
    if (clean.endsWith(q) && clean.length > q.length) {
      const base = clean.slice(0, clean.length - q.length);
      return {
        spotSymbol: `${base.toLowerCase()}_${q.toLowerCase()}`,
        futuresSymbol: `${base}${q}`,
        base,
        quote: q,
      };
    }
  }

  return {
    spotSymbol: 'eth_usdt',
    futuresSymbol: 'ETHUSDT',
    base: 'ETH',
    quote: 'USDT',
  };
}

function roundToStep(value: number, step: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (!Number.isFinite(step) || step <= 0) {
    return value >= 100 ? value.toFixed(2) : value >= 1 ? value.toFixed(4) : value.toFixed(6);
  }
  const decimals = Math.max(0, Math.min(8, Math.round(-Math.log10(step))));
  const floored = Math.floor(value / step) * step;
  return floored.toFixed(decimals).replace(/\.?0+$/, '') || '0';
}

function formatSpotPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(4);
  if (price >= 0.1) return price.toFixed(5);
  return price.toFixed(8).replace(/0+$/, '');
}

function formatSpotQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 1000) return qty.toFixed(2);
  if (qty >= 1) return qty.toFixed(4);
  return qty.toFixed(6).replace(/0+$/, '');
}

/**
 * Safely tests LBank authentication & fetches account balance WITHOUT placing any order.
 */
export async function testLBankConnection(params: {
  apiKey: string;
  apiSecret: string;
  marketMode: LBankMarketMode;
}): Promise<LBankTestResult> {
  const { apiKey, apiSecret, marketMode } = params;

  if (marketMode === 'spot') {
    const res = await callLBankSpotPrivate('/v2/supplement/user_info_account.do', apiKey, apiSecret, {});
    if (!res.ok) {
      return {
        ok: false,
        marketMode: 'spot',
        statusCode: res.httpStatus,
        summaryFa: res.errorFa || 'اتصال به LBank Spot ناموفق بود.',
        error: res.errorFa || 'اتصال به LBank Spot ناموفق بود.',
      };
    }

    // Parse USDT balance from LBank v2 supplement response
    const data = (res.data || {}) as {
      balances?: Array<{ asset?: string; free?: string; locked?: string }>;
      free?: Record<string, string>;
    };
    let usdtFree = '0';
    let usdtLocked = '0';
    if (Array.isArray(data.balances)) {
      const usdt = data.balances.find((b) => String(b.asset || '').toUpperCase() === 'USDT');
      if (usdt) {
        usdtFree = String(usdt.free || '0');
        usdtLocked = String(usdt.locked || '0');
      }
    } else if (data.free && typeof data.free === 'object') {
      usdtFree = String(data.free.usdt ?? data.free.USDT ?? '0');
    }

    const totalNum = (Number(usdtFree) || 0) + (Number(usdtLocked) || 0);
    return {
      ok: true,
      marketMode: 'spot',
      statusCode: res.httpStatus,
      usdtAvailable: usdtFree,
      usdtTotal: totalNum.toFixed(2),
      summaryFa: `اتصال به LBank Spot برقرار شد · موجودی آزاد USDT: ${Number(usdtFree || 0).toFixed(2)}`,
    };
  }

  // Futures SwapU balance test
  const res = await callLBankFuturesPrivate('GET', '/cfd/openApi/v1/prv/account', apiKey, apiSecret, {
    asset: 'USDT',
    productGroup: 'SwapU',
  });
  if (!res.ok) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: res.httpStatus,
      summaryFa: res.errorFa || 'اتصال به LBank Futures ناموفق بود.',
      error: res.errorFa || 'اتصال به LBank Futures ناموفق بود.',
    };
  }

  const data = (res.data || {}) as {
    availableBalance?: string | number;
    walletBalance?: string | number;
    cashBalance?: string | number;
  };
  const avail = Number(data.availableBalance ?? data.cashBalance ?? 0);
  const total = Number(data.walletBalance ?? avail);

  return {
    ok: true,
    marketMode: 'futures',
    statusCode: res.httpStatus,
    usdtAvailable: avail.toFixed(2),
    usdtTotal: total.toFixed(2),
    summaryFa: `اتصال به LBank Futures (SwapU) برقرار شد · موجودی آزاد USDT: ${avail.toFixed(2)}`,
  };
}

/**
 * Executes a real LBank Spot or Futures order (or runs a safe read-only auth check when isTest=true).
 */
export async function executeLBankOrder(input: LBankOrderExecutionInput): Promise<LBankOrderExecutionResult> {
  if (!input.ownerHash) {
    return {
      ok: false,
      error: 'شناسه کاربر برای دسترسی به کلید API صرافی LBank یافت نشد.',
    };
  }

  const creds = input.credentialOverride
    ? {
        apiKey: input.credentialOverride.apiKey,
        apiSecret: input.credentialOverride.apiSecret,
        record: {
          ownerHash: input.ownerHash,
          apiKeyEnc: '',
          apiSecretEnc: '',
          apiKeyMasked: '',
          marketMode: input.credentialOverride.marketMode,
          orderSizeUnit: input.credentialOverride.orderSizeUnit,
          leverage: input.credentialOverride.leverage,
          marginMode: input.credentialOverride.marginMode,
          updatedAt: Date.now(),
        },
      }
    : getDecryptedCredentials(input.ownerHash);
  if (!creds) {
    return {
      ok: false,
      error: 'کلیدهای API صرافی LBank هنوز روی سرور ذخیره نشده‌اند. ابتدا API Key و API Secret را در بخش تنظیمات LBank ذخیره کنید.',
    };
  }

  const { apiKey, apiSecret, record } = creds;
  const marketMode: LBankMarketMode =
    input.marketModeOverride === 'futures'
      ? 'futures'
      : input.marketModeOverride === 'spot'
        ? 'spot'
        : record.marketMode;
  const orderSizeUnit: LBankOrderSizeUnit =
    input.orderSizeUnitOverride === 'base'
      ? 'base'
      : input.orderSizeUnitOverride === 'usdt'
        ? 'usdt'
        : record.orderSizeUnit;
  const marginMode: LBankMarginMode =
    input.marginModeOverride === 'cross'
      ? 'cross'
      : input.marginModeOverride === 'isolated'
        ? 'isolated'
        : record.marginMode;
  const rawLevOverride = Number(input.leverageOverride);
  const leverage =
    Number.isFinite(rawLevOverride) && rawLevOverride >= 1
      ? Math.max(1, Math.min(125, Math.round(rawLevOverride)))
      : Math.max(1, Math.min(125, Math.round(record.leverage || 10)));

  const orderType = normalizeExchangeOrderType(input.orderType);
  const limitOffsetPct = clampLimitOffsetPct(input.limitOffsetPct ?? 0);
  const offsetMode = normalizeLimitOffsetMode(input.limitOffsetMode);
  const resolved = resolveLBankSymbols(input.pairLabel, input.symbol, input.symbolOverride);
  const targetPrice =
    input.signedLimitOffset !== undefined
      ? computeSignedLimitOrderPrice(input.price, orderType, input.signedLimitOffset, offsetMode)
      : computeExchangeOrderPrice(input.price, input.action, orderType, limitOffsetPct);
  const rawOrderSize = Number(String(input.orderSize || '10').trim());

  if (!Number.isFinite(rawOrderSize) || rawOrderSize <= 0) {
    return {
      ok: false,
      error: 'حجم سفارش LBank باید عددی بزرگ‌تر از صفر باشد.',
    };
  }

  // SAFETY: Test button NEVER submits a real-money order! It validates auth + shows dry-run preview.
  if (input.isTest) {
    const check = await testLBankConnection({
      apiKey,
      apiSecret,
      marketMode,
    });
    if (!check.ok) {
      return {
        ok: false,
        status: check.statusCode,
        error: check.error,
      };
    }
    const symLabel = marketMode === 'spot' ? resolved.spotSymbol : resolved.futuresSymbol;
    const actionFa = input.action === 'buy' ? 'خرید (Buy)' : 'فروش (Sell)';
    const unitFa = orderSizeUnit === 'usdt' ? 'USDT' : resolved.base;
    return {
      ok: true,
      status: 200,
      summaryFa: `${check.summaryFa} · پیش‌نمایش تست بدون ثبت سفارش واقعی: ${actionFa} ${rawOrderSize} ${unitFa} روی ${symLabel} (${orderType === 'limit' ? `لیمیت $${formatSpotPrice(targetPrice)}` : 'مارکت'})`,
    };
  }

  // ---------------- SPOT V2 ORDER ----------------
  if (marketMode === 'spot') {
    const params: Record<string, string> = {
      symbol: resolved.spotSymbol,
    };

    if (orderType === 'market') {
      if (input.action === 'buy') {
        // LBank V2 buy_market: `price` is total quote (USDT) spend, `amount` must be omitted!
        const usdtSpend =
          orderSizeUnit === 'usdt'
            ? rawOrderSize
            : input.price > 0
              ? rawOrderSize * input.price
              : rawOrderSize;
        params.type = 'buy_market';
        params.price = formatSpotQty(usdtSpend);
      } else {
        // LBank V2 sell_market: `amount` is base asset quantity, `price` must be omitted!
        const baseQty =
          orderSizeUnit === 'base'
            ? rawOrderSize
            : input.price > 0
              ? rawOrderSize / input.price
              : 0;
        if (!Number.isFinite(baseQty) || baseQty <= 0) {
          return { ok: false, error: 'قیمت معتبر برای محاسبه حجم فروش مارکت LBank در دسترس نیست.' };
        }
        params.type = 'sell_market';
        params.amount = formatSpotQty(baseQty);
      }
    } else {
      // Limit order (`buy` or `sell`): both `price` and `amount` (base qty) are required
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
        return { ok: false, error: 'قیمت سفارش لیمیت LBank معتبر نیست.' };
      }
      const baseQty = orderSizeUnit === 'base' ? rawOrderSize : rawOrderSize / targetPrice;
      params.type = input.action === 'buy' ? 'buy' : 'sell';
      params.price = formatSpotPrice(targetPrice);
      params.amount = formatSpotQty(baseQty);
    }

    const res = await callLBankSpotPrivate('/v2/supplement/create_order.do', apiKey, apiSecret, params);
    if (!res.ok) {
      return {
        ok: false,
        status: res.httpStatus,
        error: res.errorFa || 'ثبت سفارش در LBank Spot ناموفق بود.',
      };
    }

    const data = (res.data || {}) as { order_id?: string; avg_price?: string | number; price?: string | number; deal_amount?: string | number };
    const fillPx = Number(data.avg_price ?? data.price ?? 0);
    const executedPrice = Number.isFinite(fillPx) && fillPx > 0 ? fillPx : targetPrice > 0 ? targetPrice : input.price;
    const dealQty = Number(data.deal_amount ?? 0);
    const filledQty =
      Number.isFinite(dealQty) && dealQty > 0
        ? dealQty
        : orderSizeUnit === 'base'
          ? rawOrderSize
          : executedPrice > 0
            ? rawOrderSize / executedPrice
            : undefined;
    return {
      ok: true,
      status: res.httpStatus,
      orderId: data.order_id,
      executedPrice: executedPrice > 0 ? executedPrice : undefined,
      filledQty: filledQty && filledQty > 0 ? filledQty : undefined,
      notionalUsd: filledQty && executedPrice > 0 ? filledQty * executedPrice : undefined,
      marginUsd: filledQty && executedPrice > 0 ? filledQty * executedPrice : undefined,
      leverage: 1,
      priceSource: Number.isFinite(fillPx) && fillPx > 0 ? 'exchange_fill' : 'estimated',
      summaryFa: `سفارش LBank Spot ثبت شد (${resolved.spotSymbol} · ${params.type}${data.order_id ? ` · ID: ${data.order_id}` : ''})`,
    };
  }

  // ---------------- FUTURES (SwapU) ORDER ----------------
  const instruments = await fetchFuturesInstruments();
  const spec = instruments.get(resolved.futuresSymbol);
  const priceForSizing = targetPrice > 0 ? targetPrice : input.price;
  const rawBaseVolume =
    orderSizeUnit === 'base'
      ? rawOrderSize
      : priceForSizing > 0
        ? (rawOrderSize * Math.max(1, leverage)) / priceForSizing
        : 0;

  const formattedVol = spec ? roundToStep(rawBaseVolume, spec.volumeTick) : formatSpotQty(rawBaseVolume);
  const volNum = Number(formattedVol);
  if (!Number.isFinite(volNum) || volNum <= 0) {
    return {
      ok: false,
      error: `حجم محاسبه‌شده برای قرارداد فیوچرز ${resolved.futuresSymbol} کمتر از حداقل مجاز LBank است.`,
    };
  }
  if (spec && volNum < spec.minOrderVolume) {
    return {
      ok: false,
      error: `حداقل حجم مجاز ${resolved.futuresSymbol} در فیوچرز LBank برابر ${spec.minOrderVolume} است (حجم فعلی: ${formattedVol}).`,
    };
  }

  const direction = input.isExit
    ? input.closedDirection === 'short' || input.action === 'buy'
      ? 'close_short'
      : 'close_long'
    : input.action === 'buy'
      ? 'open_long'
      : 'open_short';

  const futuresParams: Record<string, string> = {
    symbol: resolved.futuresSymbol,
    productGroup: 'SwapU',
    direction,
    volume: formattedVol,
    orderType: orderType === 'limit' ? 'limit' : 'market',
    openType: marginMode,
    leverage: String(leverage),
  };

  if (orderType === 'limit' && targetPrice > 0) {
    futuresParams.price = spec ? roundToStep(targetPrice, spec.priceTick) : formatSpotPrice(targetPrice);
  }

  const res = await callLBankFuturesPrivate('POST', '/cfd/openApi/v1/prv/orderInsert', apiKey, apiSecret, futuresParams);
  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'ثبت سفارش در LBank Futures ناموفق بود.',
    };
  }

  const data = (res.data || {}) as { orderId?: string; order_id?: string; avgPrice?: string | number; price?: string | number };
  const orderId = data.orderId || data.order_id;
  const rawFill = Number(data.avgPrice ?? data.price ?? 0);
  const executedPrice = Number.isFinite(rawFill) && rawFill > 0 ? rawFill : priceForSizing;
  const notionalUsd = volNum > 0 && executedPrice > 0 ? volNum * executedPrice : undefined;
  const marginUsd = notionalUsd && leverage > 0 ? notionalUsd / leverage : undefined;
  const orderTypeLabelFa =
    orderType === 'limit' && futuresParams.price ? `لیمیت $${futuresParams.price}` : 'مارکت';
  return {
    ok: true,
    status: res.httpStatus,
    orderId,
    executedPrice: executedPrice > 0 ? executedPrice : undefined,
    filledQty: volNum > 0 ? volNum : undefined,
    notionalUsd,
    marginUsd,
    leverage,
    priceSource: Number.isFinite(rawFill) && rawFill > 0 ? 'exchange_fill' : 'estimated',
    summaryFa: `سفارش فیوچرز LBank ثبت شد (${resolved.futuresSymbol} · ${direction} · ${orderTypeLabelFa} · ${leverage}x · حجم ${formattedVol})`,
  };
}

/**
 * Cancels an open LBank Spot or Futures order by orderId.
 */
export async function cancelLBankOrder(input: {
  ownerHash: string;
  pairLabel: string;
  symbol?: string;
  marketMode: LBankMarketMode;
  orderId: string;
}): Promise<LBankOrderExecutionResult> {
  const creds = getDecryptedCredentials(input.ownerHash);
  if (!creds) {
    return {
      ok: false,
      error: 'کلیدهای API صرافی LBank روی سرور ذخیره نشده‌اند.',
    };
  }

  const resolved = resolveLBankSymbols(input.pairLabel, input.symbol);
  if (input.marketMode === 'spot') {
    const res = await callLBankSpotPrivate('/v2/supplement/cancel_order.do', creds.apiKey, creds.apiSecret, {
      symbol: resolved.spotSymbol,
      order_id: input.orderId,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.httpStatus,
        error: res.errorFa || 'لغو سفارش در LBank Spot ناموفق بود.',
      };
    }
    return {
      ok: true,
      status: res.httpStatus,
      orderId: input.orderId,
      summaryFa: `سفارش LBank Spot لغو شد (${input.orderId})`,
    };
  }

  const res = await callLBankFuturesPrivate('POST', '/cfd/openApi/v1/prv/orderCancel', creds.apiKey, creds.apiSecret, {
    symbol: resolved.futuresSymbol,
    productGroup: 'SwapU',
    orderId: input.orderId,
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'لغو سفارش در LBank Futures ناموفق بود.',
    };
  }
  return {
    ok: true,
    status: res.httpStatus,
    orderId: input.orderId,
    summaryFa: `سفارش فیوچرز LBank لغو شد (${input.orderId})`,
  };
}

export function registerLBankRoutes(app: Express, cacheDir: string): void {
  activeCacheDir = cacheDir;
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  activeEncKey = getOrCreateEncryptionKey(cacheDir);
  loadStoreFromDisk();

  // 1. Get LBank status (masked key + server outbound IP; NEVER returns apiSecret)
  app.get('/api/lbank/status', async (req, res) => {
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
    const serverIp = await getServerOutboundIp();

    const status: LBankPublicStatus = {
      configured: Boolean(record),
      apiKeyMasked: record?.apiKeyMasked || '',
      marketMode: record?.marketMode || 'spot',
      orderSizeUnit: record?.orderSizeUnit || 'usdt',
      leverage: record?.leverage || 10,
      marginMode: record?.marginMode || 'isolated',
      updatedAt: record?.updatedAt || null,
      serverIp,
    };

    res.json({ ok: true, status });
  });

  // 2. Save / update encrypted LBank credentials on server
  app.post('/api/lbank/credentials', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash || !activeEncKey) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const body = (req.body || {}) as {
      apiKey?: string;
      apiSecret?: string;
      marketMode?: string;
      orderSizeUnit?: string;
      leverage?: number;
      marginMode?: string;
    };

    const existing = cachedRecords.find((r) => r.ownerHash === ownerHash);
    const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const rawSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';

    // Allow updating marketMode/leverage/orderSizeUnit without re-entering key/secret if already saved
    let apiKeyEnc = existing?.apiKeyEnc || '';
    let apiSecretEnc = existing?.apiSecretEnc || '';
    let apiKeyMasked = existing?.apiKeyMasked || '';

    if (rawKey || rawSecret) {
      if (!/^[A-Za-z0-9\-_]{8,128}$/.test(rawKey)) {
        res.status(400).json({ ok: false, error: 'فرمت API Key صرافی LBank معتبر نیست.' });
        return;
      }
      if (rawSecret.length < 12 || rawSecret.length > 256 || /\s/.test(rawSecret)) {
        res.status(400).json({ ok: false, error: 'فرمت API Secret صرافی LBank معتبر نیست.' });
        return;
      }
      apiKeyEnc = encryptSecret(rawKey, activeEncKey);
      apiSecretEnc = encryptSecret(rawSecret, activeEncKey);
      apiKeyMasked = maskApiKey(rawKey);
    } else if (!existing) {
      res.status(400).json({ ok: false, error: 'لطفاً هر دو فیلد API Key و API Secret صرافی LBank را وارد کنید.' });
      return;
    }

    const marketMode: LBankMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';
    const orderSizeUnit: LBankOrderSizeUnit = body.orderSizeUnit === 'base' ? 'base' : 'usdt';
    const marginMode: LBankMarginMode = body.marginMode === 'cross' ? 'cross' : 'isolated';
    const rawLev = Number(body.leverage ?? existing?.leverage ?? 10);
    const leverage = Number.isFinite(rawLev) ? Math.max(1, Math.min(125, Math.round(rawLev))) : 10;

    const updated: LBankCredentialRecord = {
      ownerHash,
      apiKeyEnc,
      apiSecretEnc,
      apiKeyMasked,
      marketMode,
      orderSizeUnit,
      leverage,
      marginMode,
      updatedAt: Date.now(),
    };

    const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
    if (idx >= 0) {
      cachedRecords[idx] = updated;
    } else {
      cachedRecords.unshift(updated);
    }
    persistStoreToDisk();

    const serverIp = await getServerOutboundIp();
    res.json({
      ok: true,
      status: {
        configured: true,
        apiKeyMasked: updated.apiKeyMasked,
        marketMode: updated.marketMode,
        orderSizeUnit: updated.orderSizeUnit,
        leverage: updated.leverage,
        marginMode: updated.marginMode,
        updatedAt: updated.updatedAt,
        serverIp,
      } satisfies LBankPublicStatus,
    });
  });

  // 3. Delete stored credentials
  app.delete('/api/lbank/credentials', (req, res) => {
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }
    const before = cachedRecords.length;
    cachedRecords = cachedRecords.filter((r) => r.ownerHash !== ownerHash);
    if (cachedRecords.length !== before) {
      persistStoreToDisk();
    }
    res.json({ ok: true });
  });

  // 4. Safe read-only connection & balance test (NEVER opens a trade)
  app.post('/api/lbank/test', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const body = (req.body || {}) as {
      apiKey?: string;
      apiSecret?: string;
      marketMode?: string;
    };

    let apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    let apiSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';
    let marketMode: LBankMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';

    if (!apiKey || !apiSecret) {
      const stored = getDecryptedCredentials(ownerHash);
      if (!stored) {
        res.status(400).json({
          ok: false,
          error: 'ابتدا API Key و API Secret صرافی LBank را وارد یا ذخیره کنید.',
        });
        return;
      }
      apiKey = stored.apiKey;
      apiSecret = stored.apiSecret;
      if (body.marketMode !== 'spot' && body.marketMode !== 'futures') {
        marketMode = stored.record.marketMode;
      }
    }

    const result = await testLBankConnection({ apiKey, apiSecret, marketMode });
    res.json(result);
  });

  // 5. Execute a manual Spot/Futures order from the on-chart Quick Trade Bar
  app.post('/api/lbank/trade/order', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const body = (req.body || {}) as {
      pairLabel?: string;
      symbol?: string;
      action?: string;
      orderType?: string;
      marketMode?: string;
      price?: number;
      orderSize?: string | number;
      leverage?: number;
      marginMode?: string;
      isExit?: boolean;
      closedDirection?: string;
    };

    const pairLabel = typeof body.pairLabel === 'string' ? body.pairLabel.trim().slice(0, 40) : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 40) : undefined;
    if (!pairLabel && !symbol) {
      res.status(400).json({ ok: false, error: 'نماد معاملاتی مشخص نشده است.' });
      return;
    }

    if (body.action !== 'buy' && body.action !== 'sell') {
      res.status(400).json({ ok: false, error: 'جهت معامله باید buy یا sell باشد.' });
      return;
    }

    const orderType: ExchangeOrderType = body.orderType === 'limit' ? 'limit' : 'market';
    const marketModeOverride: LBankMarketMode | undefined =
      body.marketMode === 'futures' ? 'futures' : body.marketMode === 'spot' ? 'spot' : undefined;
    const marginModeOverride: LBankMarginMode | undefined =
      body.marginMode === 'cross' ? 'cross' : body.marginMode === 'isolated' ? 'isolated' : undefined;

    const priceNum = Number(body.price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      res.status(400).json({ ok: false, error: 'قیمت معتبر برای ثبت سفارش ارسال نشده است.' });
      return;
    }

    const sizeNum = Number(body.orderSize);
    if (!Number.isFinite(sizeNum) || sizeNum <= 0 || sizeNum > 1_000_000) {
      res.status(400).json({ ok: false, error: 'حجم سفارش باید عددی مثبت و معتبر باشد.' });
      return;
    }

    const rawLev = Number(body.leverage);
    const leverageOverride =
      Number.isFinite(rawLev) && rawLev >= 1 ? Math.max(1, Math.min(125, Math.round(rawLev))) : undefined;

    const result = await executeLBankOrder({
      ownerHash,
      isTest: false,
      pairLabel: pairLabel || symbol || 'ETH/USDT',
      symbol,
      action: body.action,
      orderType,
      price: priceNum,
      orderSize: String(sizeNum),
      isExit: Boolean(body.isExit),
      closedDirection:
        body.closedDirection === 'long' || body.closedDirection === 'short' ? body.closedDirection : undefined,
      marketModeOverride,
      leverageOverride,
      marginModeOverride,
      orderSizeUnitOverride: 'usdt',
    });

    res.status(result.ok ? 200 : 400).json(result);
  });

  // 6. Cancel an open Spot/Futures order by orderId
  app.post('/api/lbank/trade/cancel', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const body = (req.body || {}) as {
      pairLabel?: string;
      symbol?: string;
      marketMode?: string;
      orderId?: string;
    };

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!/^[A-Za-z0-9\-_]{3,80}$/.test(orderId)) {
      res.status(400).json({ ok: false, error: 'شناسه سفارش معتبر نیست.' });
      return;
    }

    const pairLabel = typeof body.pairLabel === 'string' ? body.pairLabel.trim().slice(0, 40) : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 40) : undefined;
    const marketMode: LBankMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';

    const result = await cancelLBankOrder({
      ownerHash,
      pairLabel: pairLabel || symbol || 'ETH/USDT',
      symbol,
      marketMode,
      orderId,
    });

    res.status(result.ok ? 200 : 400).json(result);
  });
}
