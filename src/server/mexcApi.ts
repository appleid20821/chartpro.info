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
import { getServerOutboundIp, readAlertOwnerHash } from './lbankApi.ts';

export type MexcMarketMode = 'spot' | 'futures';
export type MexcOrderSizeUnit = 'usdt' | 'base';
export type MexcMarginMode = 'isolated' | 'cross';

export interface MexcCredentialRecord {
  ownerHash: string;
  apiKeyEnc: string;
  apiSecretEnc: string;
  apiKeyMasked: string;
  marketMode: MexcMarketMode;
  orderSizeUnit: MexcOrderSizeUnit;
  leverage: number;
  marginMode: MexcMarginMode;
  updatedAt: number;
}

interface MexcStoreFile {
  version: 1;
  records: MexcCredentialRecord[];
}

export interface MexcPublicStatus {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: MexcMarketMode;
  orderSizeUnit: MexcOrderSizeUnit;
  leverage: number;
  marginMode: MexcMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface MexcTestResult {
  ok: boolean;
  marketMode: MexcMarketMode;
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  summaryFa: string;
  error?: string;
}

export interface MexcOrderExecutionInput {
  ownerHash?: string;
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
  marketModeOverride?: MexcMarketMode;
  leverageOverride?: number;
  marginModeOverride?: MexcMarginMode;
  orderSizeUnitOverride?: MexcOrderSizeUnit;
  credentialOverride?: {
    apiKey: string;
    apiSecret: string;
    marketMode: MexcMarketMode;
    orderSizeUnit: MexcOrderSizeUnit;
    leverage: number;
    marginMode: MexcMarginMode;
  };
}

export interface MexcOrderExecutionResult {
  ok: boolean;
  status?: number;
  orderId?: string;
  alreadyClosed?: boolean;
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

export interface MexcLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: MexcMarginMode;
  entryPrice: number;
  holdVol: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
  positionId?: number;
}

export interface MexcLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: MexcMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface MexcLivePositionsResponse {
  ok: boolean;
  configured: boolean;
  positions: MexcLivePositionSnapshot[];
  openOrders: MexcLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

interface MexcSpotSymbolSpec {
  symbol: string;
  baseStep: number;
  baseDecimals: number;
  quoteDecimals: number;
  minQuoteAmount: number;
  fetchedAt: number;
}

interface MexcFuturesContractSpec {
  symbol: string;
  contractSize: number;
  priceUnit: number;
  priceScale: number;
  minVol: number;
  maxVol: number;
  fetchedAt: number;
}

const MEXC_SPOT_BASE = 'https://api.mexc.com';
const MEXC_FUTURES_BASE = 'https://contract.mexc.com';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const POLL_RATE_MAX_PER_MIN = 240;
const rateBuckets = new Map<string, number[]>();
const pollRateBuckets = new Map<string, number[]>();
const livePositionsCache = new Map<
  string,
  { fetchedAt: number; payload: MexcLivePositionsResponse }
>();
const livePositionsInFlight = new Map<string, Promise<MexcLivePositionsResponse>>();

function checkPollRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = pollRateBuckets.get(ip) ?? [];
  const fresh = prev.filter((t) => now - t < RATE_WINDOW_MS);
  if (fresh.length >= POLL_RATE_MAX_PER_MIN) {
    pollRateBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  pollRateBuckets.set(ip, fresh);
  return true;
}

const spotSpecCache = new Map<string, MexcSpotSymbolSpec>();
const futuresSpecCache = new Map<string, MexcFuturesContractSpec>();

let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedRecords: MexcCredentialRecord[] = [];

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
  return path.join(activeCacheDir, 'mexc-credentials.enc.json');
}

function loadStoreFromDisk(): void {
  if (!activeCacheDir) return;
  const storePath = getStorePath();
  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<MexcStoreFile>;
      if (Array.isArray(parsed.records)) {
        cachedRecords = parsed.records.filter(
          (r): r is MexcCredentialRecord =>
            Boolean(
              r &&
                typeof r.ownerHash === 'string' &&
                typeof r.apiKeyEnc === 'string' &&
                typeof r.apiSecretEnc === 'string'
            )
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
    const payload: MexcStoreFile = {
      version: 1,
      records: cachedRecords.slice(0, 200),
    };
    writeJsonAtomic(getStorePath(), payload);
  } catch {
    // ignore disk errors
  }
}

export function hasMexcCredentials(ownerHash: string | null | undefined): boolean {
  if (!ownerHash) return false;
  return cachedRecords.some((r) => r.ownerHash === ownerHash);
}

export function getMexcAccountTradingConfig(ownerHash: string | null | undefined): {
  marketMode: MexcMarketMode;
  leverage: number;
  orderSizeUnit: MexcOrderSizeUnit;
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
  record: MexcCredentialRecord;
} | null {
  if (!activeEncKey) return null;
  const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
  if (!record) return null;
  const apiKey = decryptSecret(record.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(record.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, record };
}

export function getDecryptedMexcLegacyRecord(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  marketMode: MexcMarketMode;
  orderSizeUnit: MexcOrderSizeUnit;
  leverage: number;
  marginMode: MexcMarginMode;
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

export function setMexcActiveCredentialsFromProfile(
  ownerHash: string,
  params: {
    apiKey: string;
    apiSecret: string;
    marketMode: MexcMarketMode;
    orderSizeUnit: MexcOrderSizeUnit;
    leverage: number;
    marginMode: MexcMarginMode;
  }
): void {
  if (!ownerHash || !activeEncKey) return;
  const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
  const next: MexcCredentialRecord = {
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
  livePositionsCache.delete(ownerHash);
  persistStoreToDisk();
}

function stripPerpSuffix(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\.PS$/i, '')
    .replace(/\.P$/i, '')
    .replace(/[\s_-]*(PERPETUAL|PERP|FUTURES|SWAP)$/i, '')
    .trim();
}

function resolveMexcSymbols(
  pairLabel: string,
  rawSymbol?: string,
  symbolOverride?: string
): { base: string; quote: string; spotSymbol: string; futuresSymbol: string } {
  const override = stripPerpSuffix(symbolOverride || '');
  if (override) {
    const upper = override.toUpperCase();
    if (upper.includes('_')) {
      const [rawB, rawQ] = upper.split('_');
      const b = stripPerpSuffix(rawB || '').replace(/[^A-Z0-9]/g, '') || 'ETH';
      const q = stripPerpSuffix(rawQ || '').replace(/[^A-Z0-9]/g, '') || 'USDT';
      return {
        base: b,
        quote: q,
        spotSymbol: `${b}${q}`,
        futuresSymbol: `${b}_${q}`,
      };
    }
    if (upper.includes('/')) {
      const [rawB, rawQ] = upper.split('/');
      const b = stripPerpSuffix(rawB || '').replace(/[^A-Z0-9]/g, '') || 'ETH';
      const q = stripPerpSuffix(rawQ || '').replace(/[^A-Z0-9]/g, '') || 'USDT';
      return {
        base: b,
        quote: q,
        spotSymbol: `${b}${q}`,
        futuresSymbol: `${b}_${q}`,
      };
    }
    const clean = upper.replace(/[^A-Z0-9]/g, '');
    const quotes = ['USDT', 'USDC', 'BTC', 'ETH'];
    for (const q of quotes) {
      if (clean.endsWith(q) && clean.length > q.length) {
        const b = clean.slice(0, clean.length - q.length);
        return {
          base: b,
          quote: q,
          spotSymbol: `${b}${q}`,
          futuresSymbol: `${b}_${q}`,
        };
      }
    }
    return {
      base: clean || 'ETH',
      quote: 'USDT',
      spotSymbol: clean || 'ETHUSDT',
      futuresSymbol: `${clean || 'ETH'}_USDT`,
    };
  }

  const normalizedLabel = stripPerpSuffix(pairLabel || '');
  const slashParts = normalizedLabel
    .split('/')
    .map((p) => stripPerpSuffix(p).replace(/[^A-Za-z0-9]/g, '').toUpperCase())
    .filter(Boolean);
  if (slashParts.length >= 2) {
    const base = slashParts[0];
    const quote = slashParts[1];
    return {
      base,
      quote,
      spotSymbol: `${base}${quote}`,
      futuresSymbol: `${base}_${quote}`,
    };
  }

  const normalizedRaw = stripPerpSuffix(rawSymbol || '');
  if (normalizedRaw.includes('_')) {
    const [rawB, rawQ] = normalizedRaw.split('_');
    const base = stripPerpSuffix(rawB || '').replace(/[^A-Z0-9]/g, '');
    const quote = stripPerpSuffix(rawQ || '').replace(/[^A-Z0-9]/g, '');
    if (base && quote) {
      return {
        base,
        quote,
        spotSymbol: `${base}${quote}`,
        futuresSymbol: `${base}_${quote}`,
      };
    }
  }

  const clean = stripPerpSuffix(rawSymbol || pairLabel).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const quotes = ['USDT', 'USDC', 'FDUSD', 'USD', 'BTC', 'ETH'];
  for (const q of quotes) {
    if (clean.endsWith(q) && clean.length > q.length) {
      const base = clean.slice(0, clean.length - q.length);
      return {
        base,
        quote: q,
        spotSymbol: `${base}${q}`,
        futuresSymbol: `${base}_${q}`,
      };
    }
  }
  return {
    base: clean || 'ETH',
    quote: 'USDT',
    spotSymbol: `${clean || 'ETH'}USDT`,
    futuresSymbol: `${clean || 'ETH'}_USDT`,
  };
}

function decimalsFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0 || step >= 1) return 0;
  const s = step.toExponential();
  if (s.includes('e-')) {
    const exp = Number(s.split('e-')[1]);
    return Number.isFinite(exp) ? Math.min(10, Math.max(0, exp)) : 4;
  }
  const str = String(step);
  const dot = str.indexOf('.');
  return dot >= 0 ? str.length - dot - 1 : 0;
}

function trimZeros(val: string): string {
  if (!val.includes('.')) return val;
  return val.replace(/\.?0+$/, '');
}

function formatPriceByDecimals(price: number, decimals?: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  const d =
    typeof decimals === 'number' && Number.isFinite(decimals) && decimals >= 0
      ? Math.min(10, decimals)
      : price >= 1000
        ? 2
        : price >= 1
          ? 4
          : price >= 0.01
            ? 6
            : 8;
  return trimZeros(price.toFixed(d));
}

function formatQtyByStep(qty: number, step: number, decimals: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  const safeStep = Number.isFinite(step) && step > 0 ? step : Math.pow(10, -decimals);
  const floored = Math.floor((qty + 1e-12) / safeStep) * safeStep;
  const d = Math.max(0, Math.min(8, decimals));
  return trimZeros(floored.toFixed(d));
}

function translateMexcErrorFa(code: number | string | undefined, rawMsg: string | undefined, isFutures: boolean): string {
  const numCode = Number(code);
  const msg = String(rawMsg || '').trim();
  const msgLower = msg.toLowerCase();

  // MEXC Futures known restriction on standard accounts
  if (
    isFutures &&
    (numCode === 604 ||
      numCode === 511 ||
      numCode === 1002 ||
      msgLower.includes('maintenance') ||
      msgLower.includes('temporarily disabled') ||
      msgLower.includes('not open') ||
      msgLower.includes('api trading is not supported'))
  ) {
    return `صرافی مکسی ثبت سفارش خودکار روی فیوچرز را برای اکانت‌های عادی محدود کرده است (کد ${code ?? '604'}${msg ? `: ${msg}` : ''}). برای سفارش مستقیم بدون واسطه در MEXC، نوع بازار را روی «اسپات (Spot)» بگذارید یا اکانت VIP/مجاز فیوچرز MEXC استفاده کنید.`;
  }

  // MEXC Regional / Geo-restriction (e.g. US Google Cloud preview IP blocked by MEXC)
  if (
    numCode === 11444 ||
    msgLower.includes('does not support this business') ||
    msgLower.includes('restricted region') ||
    msgLower.includes('not available in your country')
  ) {
    return `آی‌پی فعلی سرور در منطقه محدودشده صرافی MEXC (مثل آی‌پی آمریکا در پیش‌نمایش گوگل) قرار دارد (کد ${code ?? '11444'}). پس از انتقال/آپدیت سایت روی سرور آلمان شما و اضافه کردن آی‌پی سرور آلمان به API مکسی، سفارش مستقیم بدون محدودیت ثبت می‌شود.`;
  }

  // Auth / Signature / IP / Timestamp errors (Spot & Futures)
  if (numCode === 700002 || msgLower.includes('signature for this request is not valid') || msgLower.includes('signature verification failed')) {
    return `امضای HMAC-SHA256 توسط MEXC رد شد (کد ${code}). لطفاً کلید API Secret را بدون فاصله اضافه دوباره وارد و ذخیره کنید.`;
  }
  if (numCode === 700003 || msgLower.includes('timestamp for this request is outside of the recvwindow')) {
    return `اختلاف زمان سرور با MEXC (کد ${code}). لطفاً مجدداً تلاش کنید.`;
  }
  if (numCode === 700006 || msgLower.includes('ip') && (msgLower.includes('white') || msgLower.includes('not in') || msgLower.includes('invalid'))) {
    return `آی‌پی سرور در لیست مجاز API Key صرافی MEXC نیست (کد ${code}). آی‌پی سرور نمایش‌داده‌شده در پنل را به تنظیمات API در سایت MEXC اضافه کنید.`;
  }
  if (numCode === 700007 || numCode === 401 || numCode === 10072 || msgLower.includes('no permission') || msgLower.includes('api-key format invalid') || msgLower.includes('access key')) {
    return `کلید API صرافی MEXC نامعتبر است یا دسترسی معامله (Trade) برای آن فعال نشده است (کد ${code ?? 401}${msg ? `: ${msg}` : ''}).`;
  }
  if (numCode === 30004 || numCode === 2005 || msgLower.includes('insufficient') || msgLower.includes('balance')) {
    return `موجودی حساب MEXC برای این سفارش کافی نیست (کد ${code}${msg ? `: ${msg}` : ''}).`;
  }
  if (numCode === 30005 || msgLower.includes('oversold')) {
    return `مقدار فروش بیشتر از موجودی قابل معامله در MEXC است (کد ${code}).`;
  }
  if (numCode === 10007 || numCode === 10001 || numCode === -1121 || msgLower.includes('invalid symbol') || msgLower.includes('bad symbol')) {
    return `نماد معاملاتی در صرافی MEXC پشتیبانی نمی‌شود یا اشتباه است (کد ${code}${msg ? `: ${msg}` : ''}).`;
  }
  if (numCode === 30002 || numCode === 30029 || numCode === 10101 || msgLower.includes('min') || msgLower.includes('quantity') || msgLower.includes('notional')) {
    return `حجم سفارش کمتر از حداقل مجاز صرافی MEXC است (کد ${code}${msg ? `: ${msg}` : ''}). حجم سفارش را افزایش دهید.`;
  }

  return msg
    ? `خطای صرافی MEXC${code !== undefined && code !== '' ? ` (کد ${code})` : ''}: ${msg}`
    : `صرافی MEXC درخواست را رد کرد${code !== undefined && code !== '' ? ` (کد ${code})` : ''}.`;
}

// ---------------- MEXC SPOT V3 HMAC-SHA256 CLIENT ----------------

function signMexcSpotQuery(params: Record<string, string>, apiSecret: string): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  const query = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');
  return `${query}&signature=${signature}`;
}

async function callMexcSpotPrivate(
  method: 'GET' | 'POST' | 'DELETE',
  endpointPath: string,
  apiKey: string,
  apiSecret: string,
  params: Record<string, string> = {}
): Promise<{ ok: boolean; httpStatus: number; data?: Record<string, unknown>; errorFa?: string }> {
  const fullParams: Record<string, string> = {
    ...params,
    recvWindow: '10000',
    timestamp: String(Date.now()),
  };
  const signedQuery = signMexcSpotQuery(fullParams, apiSecret);
  const url = `${MEXC_SPOT_BASE}${endpointPath}?${signedQuery}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'X-MEXC-APIKEY': apiKey,
        'User-Agent': 'ETHLab-MEXC-Direct/1.0',
      },
    });
    const rawText = (await res.text().catch(() => '')).trim();
    let parsed: Record<string, unknown> = {};
    if (rawText.startsWith('{')) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        // leave empty
      }
    }

    if (res.ok && parsed.code === undefined) {
      return { ok: true, httpStatus: res.status, data: parsed };
    }

    // Some MEXC endpoints return HTTP 200 with { code: 0, ... } or error { code: 700002, msg: '...' }
    if (res.ok && (parsed.code === 0 || parsed.code === '0' || parsed.code === 200)) {
      return { ok: true, httpStatus: res.status, data: parsed };
    }

    const errCode = (parsed.code as number | string | undefined) ?? res.status;
    const errMsg = typeof parsed.msg === 'string' ? parsed.msg : typeof parsed.message === 'string' ? parsed.message : rawText.slice(0, 140);
    return {
      ok: false,
      httpStatus: res.status,
      data: parsed,
      errorFa: translateMexcErrorFa(errCode, errMsg, false),
    };
  } catch {
    return {
      ok: false,
      httpStatus: 0,
      errorFa: 'عدم دسترسی به سرور MEXC Spot (Timeout یا خطای شبکه).',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getMexcSpotSymbolSpec(spotSymbol: string): Promise<MexcSpotSymbolSpec | null> {
  const key = spotSymbol.toUpperCase();
  const cached = spotSpecCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) {
    return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `${MEXC_SPOT_BASE}/api/v3/exchangeInfo?symbol=${encodeURIComponent(key)}`,
      { signal: controller.signal, redirect: 'manual' }
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as {
      symbols?: Array<{
        symbol?: string;
        baseAssetPrecision?: number;
        quotePrecision?: number;
        quoteAssetPrecision?: number;
        baseSizePrecision?: string;
        quoteAmountPrecision?: string;
      }>;
    };
    const info = Array.isArray(json.symbols) ? json.symbols[0] : undefined;
    if (!info) return null;

    const stepNum = Number(info.baseSizePrecision);
    const baseDecimals =
      Number.isFinite(stepNum) && stepNum > 0
        ? decimalsFromStep(stepNum)
        : Number.isFinite(Number(info.baseAssetPrecision))
          ? Math.min(8, Math.max(0, Number(info.baseAssetPrecision)))
          : 4;
    const baseStep = Number.isFinite(stepNum) && stepNum > 0 ? stepNum : Math.pow(10, -baseDecimals);
    const quoteDecimals = Number.isFinite(Number(info.quotePrecision))
      ? Math.min(8, Math.max(0, Number(info.quotePrecision)))
      : 4;
    const minQuoteAmount = Number.isFinite(Number(info.quoteAmountPrecision))
      ? Math.max(1, Number(info.quoteAmountPrecision))
      : 1;

    const spec: MexcSpotSymbolSpec = {
      symbol: key,
      baseStep,
      baseDecimals,
      quoteDecimals,
      minQuoteAmount,
      fetchedAt: Date.now(),
    };
    spotSpecCache.set(key, spec);
    return spec;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- MEXC FUTURES V1 HMAC-SHA256 CLIENT ----------------

async function callMexcFuturesPrivate(
  method: 'GET' | 'POST',
  endpointPath: string,
  apiKey: string,
  apiSecret: string,
  payload?: Record<string, unknown> | unknown[]
): Promise<{ ok: boolean; httpStatus: number; data?: unknown; errorFa?: string }> {
  const reqTime = String(Date.now());
  let paramStr = '';
  let url = `${MEXC_FUTURES_BASE}${endpointPath}`;
  let bodyStr: string | undefined;

  if (method === 'GET') {
    if (payload && !Array.isArray(payload)) {
      const keys = Object.keys(payload)
        .filter((k) => payload[k] !== undefined && payload[k] !== null && payload[k] !== '')
        .sort();
      paramStr = keys.map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(payload[k]))}`).join('&');
      if (paramStr) {
        url = `${url}?${paramStr}`;
      }
    }
  } else {
    bodyStr = JSON.stringify(payload ?? {});
    paramStr = bodyStr;
  }

  const signTarget = `${apiKey}${reqTime}${paramStr}`;
  const signature = crypto.createHmac('sha256', apiSecret).update(signTarget).digest('hex');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        ApiKey: apiKey,
        'Request-Time': reqTime,
        Signature: signature,
        'Content-Type': 'application/json',
        'User-Agent': 'ETHLab-MEXC-Direct/1.0',
      },
      body: method === 'POST' ? bodyStr : undefined,
    });
    const rawText = (await res.text().catch(() => '')).trim();
    let parsed: Record<string, unknown> = {};
    if (rawText.startsWith('{')) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        // leave empty
      }
    }

    if (res.ok && (parsed.success === true || parsed.code === 0)) {
      return { ok: true, httpStatus: res.status, data: parsed.data };
    }

    const errCode = (parsed.code as number | string | undefined) ?? res.status;
    const errMsg =
      typeof parsed.message === 'string'
        ? parsed.message
        : typeof parsed.msg === 'string'
          ? parsed.msg
          : rawText.slice(0, 140);
    return {
      ok: false,
      httpStatus: res.status,
      data: parsed,
      errorFa: translateMexcErrorFa(errCode, errMsg, true),
    };
  } catch {
    return {
      ok: false,
      httpStatus: 0,
      errorFa: 'عدم دسترسی به سرور MEXC Futures (Timeout یا خطای شبکه).',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getMexcFuturesContractSpec(futuresSymbol: string): Promise<MexcFuturesContractSpec | null> {
  const key = futuresSymbol.toUpperCase();
  const cached = futuresSpecCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) {
    return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `${MEXC_FUTURES_BASE}/api/v1/contract/detail?symbol=${encodeURIComponent(key)}`,
      { signal: controller.signal, redirect: 'manual' }
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      data?: {
        symbol?: string;
        contractSize?: number;
        priceUnit?: number;
        priceScale?: number;
        minVol?: number;
        maxVol?: number;
      };
    };
    const d = json.data;
    if (!d || typeof d !== 'object') return null;

    const spec: MexcFuturesContractSpec = {
      symbol: key,
      contractSize: Number(d.contractSize) > 0 ? Number(d.contractSize) : 0.01,
      priceUnit: Number(d.priceUnit) > 0 ? Number(d.priceUnit) : 0.01,
      priceScale: Number.isFinite(Number(d.priceScale)) ? Math.max(0, Math.min(8, Number(d.priceScale))) : 2,
      minVol: Number(d.minVol) > 0 ? Math.ceil(Number(d.minVol)) : 1,
      maxVol: Number(d.maxVol) > 0 ? Math.floor(Number(d.maxVol)) : 1_000_000,
      fetchedAt: Date.now(),
    };
    futuresSpecCache.set(key, spec);
    return spec;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- PUBLIC TEST / EXECUTE / CANCEL OPERATIONS ----------------

export async function testMexcConnection(params: {
  apiKey: string;
  apiSecret: string;
  marketMode: MexcMarketMode;
}): Promise<MexcTestResult> {
  const { apiKey, apiSecret, marketMode } = params;

  if (marketMode === 'spot') {
    const res = await callMexcSpotPrivate('GET', '/api/v3/account', apiKey, apiSecret);
    if (!res.ok) {
      return {
        ok: false,
        marketMode: 'spot',
        statusCode: res.httpStatus,
        summaryFa: res.errorFa || 'اتصال به MEXC Spot ناموفق بود.',
        error: res.errorFa || 'اتصال به MEXC Spot ناموفق بود.',
      };
    }

    const balances = Array.isArray(res.data?.balances)
      ? (res.data?.balances as Array<{ asset?: string; free?: string; locked?: string }>)
      : [];
    const usdt = balances.find((b) => String(b.asset || '').toUpperCase() === 'USDT');
    const freeNum = Number(usdt?.free ?? 0) || 0;
    const lockedNum = Number(usdt?.locked ?? 0) || 0;
    const totalNum = freeNum + lockedNum;

    return {
      ok: true,
      marketMode: 'spot',
      statusCode: res.httpStatus,
      usdtAvailable: freeNum.toFixed(2),
      usdtTotal: totalNum.toFixed(2),
      summaryFa: `اتصال به MEXC Spot (HMAC-SHA256) برقرار شد · موجودی آزاد USDT: ${freeNum.toFixed(2)}`,
    };
  }

  // Futures account assets check (try direct /asset/USDT first, fallback to /assets)
  const singleRes = await callMexcFuturesPrivate('GET', '/api/v1/private/account/asset/USDT', apiKey, apiSecret);
  if (singleRes.ok && singleRes.data && typeof singleRes.data === 'object' && !Array.isArray(singleRes.data)) {
    const u = singleRes.data as { availableBalance?: number; equity?: number };
    const avail = Number(u.availableBalance ?? 0) || 0;
    const total = Number(u.equity ?? avail) || 0;
    return {
      ok: true,
      marketMode: 'futures',
      statusCode: singleRes.httpStatus,
      usdtAvailable: avail.toFixed(2),
      usdtTotal: total.toFixed(2),
      summaryFa: `اتصال به MEXC Futures برقرار شد · موجودی آزاد USDT: ${avail.toFixed(2)} (توجه: مکسی ارسال سفارش API فیوچرز را روی اکانت‌های عادی محدود می‌کند)`,
    };
  }

  const res = await callMexcFuturesPrivate('GET', '/api/v1/private/account/assets', apiKey, apiSecret);
  if (!res.ok) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: res.httpStatus,
      summaryFa: res.errorFa || 'اتصال به MEXC Futures ناموفق بود.',
      error: res.errorFa || 'اتصال به MEXC Futures ناموفق بود.',
    };
  }

  const assets = Array.isArray(res.data)
    ? (res.data as Array<{ currency?: string; availableBalance?: number; equity?: number }>)
    : [];
  const usdt = assets.find((a) => String(a.currency || '').toUpperCase() === 'USDT');
  const avail = Number(usdt?.availableBalance ?? 0) || 0;
  const total = Number(usdt?.equity ?? avail) || 0;

  return {
    ok: true,
    marketMode: 'futures',
    statusCode: res.httpStatus,
    usdtAvailable: avail.toFixed(2),
    usdtTotal: total.toFixed(2),
    summaryFa: `اتصال به MEXC Futures برقرار شد · موجودی آزاد USDT: ${avail.toFixed(2)} (توجه: مکسی ارسال سفارش API فیوچرز را روی اکانت‌های عادی محدود می‌کند)`,
  };
}

async function fetchMexcOpenFuturesPosition(
  apiKey: string,
  apiSecret: string,
  futuresSymbol: string,
  positionType: 1 | 2
): Promise<{
  verified: boolean;
  found: boolean;
  holdVol: number;
  positionId?: number;
  openType?: 1 | 2;
  entryPrice?: number;
  leverage?: number;
}> {
  const res = await callMexcFuturesPrivate('GET', '/api/v1/private/position/open_positions', apiKey, apiSecret, {
    symbol: futuresSymbol,
  });
  if (!res.ok || !Array.isArray(res.data)) {
    return { verified: false, found: false, holdVol: 0 };
  }
  const list = res.data as Array<{
    symbol?: string;
    positionType?: number;
    holdVol?: number;
    positionId?: number;
    openType?: number;
    holdAvgPrice?: number;
    openAvgPrice?: number;
    leverage?: number;
  }>;
  const match = list.find(
    (p) =>
      String(p.symbol || '').toUpperCase() === futuresSymbol.toUpperCase() &&
      Number(p.positionType) === positionType &&
      Number(p.holdVol) > 0
  );
  if (!match) {
    return { verified: true, found: false, holdVol: 0 };
  }
  const holdVol = Number(match.holdVol);
  if (!Number.isFinite(holdVol) || holdVol <= 0) {
    return { verified: true, found: false, holdVol: 0 };
  }
  const posId = Number(match.positionId);
  const rawOpenType = Number(match.openType);
  const rawEntry = Number(match.holdAvgPrice ?? match.openAvgPrice ?? 0);
  const rawLev = Number(match.leverage ?? 0);
  return {
    verified: true,
    found: true,
    holdVol,
    positionId: Number.isFinite(posId) && posId > 0 ? posId : undefined,
    openType: rawOpenType === 1 ? 1 : rawOpenType === 2 ? 2 : undefined,
    entryPrice: Number.isFinite(rawEntry) && rawEntry > 0 ? rawEntry : undefined,
    leverage: Number.isFinite(rawLev) && rawLev > 0 ? rawLev : undefined,
  };
}

export async function fetchAllMexcLivePositionsAndOrders(
  ownerHash: string,
  forceFresh = false
): Promise<MexcLivePositionsResponse> {
  const creds = getDecryptedCredentials(ownerHash);
  if (!creds) {
    return {
      ok: true,
      configured: false,
      positions: [],
      openOrders: [],
      ordersSynced: true,
      syncedAt: Date.now(),
    };
  }

  const now = Date.now();
  const cached = livePositionsCache.get(ownerHash);
  if (!forceFresh && cached && now - cached.fetchedAt < 350) {
    return cached.payload;
  }

  const existingFlight = livePositionsInFlight.get(ownerHash);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<MexcLivePositionsResponse> => {
    const [posRes, ordRes] = await Promise.all([
      callMexcFuturesPrivate('GET', '/api/v1/private/position/open_positions', creds.apiKey, creds.apiSecret, {}),
      callMexcFuturesPrivate(
        'GET',
        '/api/v1/private/order/list/open_orders',
        creds.apiKey,
        creds.apiSecret,
        { page_num: 1, page_size: 50 }
      ).catch(() => ({ ok: false, httpStatus: 0, data: null as unknown })),
    ]);

    if (!posRes.ok || !Array.isArray(posRes.data)) {
      return {
        ok: false,
        configured: true,
        positions: [],
        openOrders: [],
        ordersSynced: false,
        syncedAt: Date.now(),
        error: posRes.errorFa || 'دریافت پوزیشن‌های باز از MEXC ناموفق بود.',
      };
    }

    const rawPositions = posRes.data as Array<{
      symbol?: string;
      positionType?: number;
      openType?: number;
      holdVol?: number;
      openAvgPrice?: number;
      holdAvgPrice?: number;
      leverage?: number;
      im?: number;
      oim?: number;
      liquidatePrice?: number;
      positionId?: number;
      createTime?: number;
      updateTime?: number;
    }>;

    const activeRawPositions = rawPositions.filter(
      (p) => typeof p.symbol === 'string' && p.symbol.includes('_') && Number(p.holdVol) > 0
    );

    // Resolve contractSize for all active symbols in parallel (cached 10 min after first call)
    const uniqueSymbols = Array.from(
      new Set<string>([
        ...activeRawPositions.map((p) => String(p.symbol).toUpperCase()),
        ...(ordRes.ok && Array.isArray(ordRes.data)
          ? (ordRes.data as Array<{ symbol?: string }>)
              .map((o) => String(o.symbol || '').toUpperCase())
              .filter((s) => s.includes('_'))
          : []),
      ])
    );

    const specPairs = await Promise.all(
      uniqueSymbols.map(async (sym) => [sym, await getMexcFuturesContractSpec(sym).catch(() => null)] as const)
    );
    const specMap = new Map(specPairs);

    const positions: MexcLivePositionSnapshot[] = [];
    for (const p of activeRawPositions) {
      const sym = String(p.symbol).toUpperCase();
      const [base = sym, quote = 'USDT'] = sym.split('_');
      const posType = Number(p.positionType);
      const side: 'long' | 'short' = posType === 2 ? 'short' : 'long';
      const holdVol = Number(p.holdVol);
      const spec = specMap.get(sym);
      const contractSize = spec?.contractSize && spec.contractSize > 0 ? spec.contractSize : 1;
      const entryPrice = Number(p.openAvgPrice || p.holdAvgPrice || 0);
      const leverage = Math.max(1, Math.round(Number(p.leverage) || creds.record.leverage || 10));
      const marginMode: MexcMarginMode = Number(p.openType) === 2 ? 'cross' : 'isolated';
      const quantity = holdVol * contractSize;
      const notionalUsd = entryPrice > 0 ? quantity * entryPrice : 0;
      const rawIm = Number(p.im ?? p.oim ?? 0);
      const marginUsd =
        Number.isFinite(rawIm) && rawIm > 0
          ? rawIm
          : leverage > 0
            ? notionalUsd / leverage
            : notionalUsd;
      const rawLiq = Number(p.liquidatePrice ?? 0);
      const liquidationPrice = Number.isFinite(rawLiq) && rawLiq > 0 ? rawLiq : null;
      const rawCreated = Number(p.createTime || p.updateTime || Date.now());
      const openedAt = rawCreated > 1e11 ? rawCreated : rawCreated * 1000;
      const posId = Number(p.positionId);

      positions.push({
        id: `mexc_fut:${sym}:${side}`,
        pairId: `mexc_futures:${sym}`,
        pairLabel: `${base} / ${quote}.P`,
        symbol: sym,
        side,
        leverage,
        marginMode,
        entryPrice: Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 0,
        holdVol,
        quantity,
        notionalUsd,
        marginUsd,
        liquidationPrice,
        openedAt: Number.isFinite(openedAt) && openedAt > 0 ? openedAt : Date.now(),
        positionId: Number.isFinite(posId) && posId > 0 ? posId : undefined,
      });
    }

    const openOrders: MexcLiveOpenOrderSnapshot[] = [];
    const ordersSynced = Boolean(ordRes.ok && Array.isArray(ordRes.data));
    if (ordersSynced) {
      const rawOrders = ordRes.data as Array<{
        orderId?: string | number;
        symbol?: string;
        side?: number;
        openType?: number;
        leverage?: number;
        price?: number;
        vol?: number;
        dealVol?: number;
        orderMargin?: number;
        createTime?: number;
        state?: number;
      }>;
      for (const o of rawOrders) {
        const sym = String(o.symbol || '').toUpperCase();
        if (!sym.includes('_') || !o.orderId) continue;
        const remainVol = Math.max(0, Number(o.vol || 0) - Number(o.dealVol || 0));
        if (remainVol <= 0) continue;
        const [base = sym, quote = 'USDT'] = sym.split('_');
        const spec = specMap.get(sym);
        const contractSize = spec?.contractSize && spec.contractSize > 0 ? spec.contractSize : 1;
        const limitPrice = Number(o.price || 0);
        if (!Number.isFinite(limitPrice) || limitPrice <= 0) continue;
        const leverage = Math.max(1, Math.round(Number(o.leverage) || creds.record.leverage || 10));
        const marginMode: MexcMarginMode = Number(o.openType) === 2 ? 'cross' : 'isolated';
        const sideCode = Number(o.side);
        const side: 'long' | 'short' = sideCode === 1 || sideCode === 2 ? 'long' : 'short';
        const quantity = remainVol * contractSize;
        const notionalUsd = quantity * limitPrice;
        const rawMargin = Number(o.orderMargin || 0);
        const marginUsd = rawMargin > 0 ? rawMargin : notionalUsd / leverage;
        const rawCreated = Number(o.createTime || Date.now());
        const createdAt = rawCreated > 1e11 ? rawCreated : rawCreated * 1000;
        const orderIdStr = String(o.orderId);

        openOrders.push({
          id: `mexc_ord:${orderIdStr}`,
          pairId: `mexc_futures:${sym}`,
          pairLabel: `${base} / ${quote}.P`,
          symbol: sym,
          side,
          leverage,
          marginMode,
          limitPrice,
          quantity,
          notionalUsd,
          marginUsd,
          createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
          exchangeOrderId: orderIdStr,
        });
      }
    }

    const payload: MexcLivePositionsResponse = {
      ok: true,
      configured: true,
      positions,
      openOrders,
      ordersSynced,
      syncedAt: Date.now(),
    };
    livePositionsCache.set(ownerHash, { fetchedAt: Date.now(), payload });
    return payload;
  })().finally(() => {
    livePositionsInFlight.delete(ownerHash);
  });

  livePositionsInFlight.set(ownerHash, task);
  return task;
}

export async function executeMexcOrder(input: MexcOrderExecutionInput): Promise<MexcOrderExecutionResult> {
  if (!input.ownerHash) {
    return {
      ok: false,
      error: 'شناسه کاربر برای دسترسی به کلید API صرافی MEXC یافت نشد.',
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
      error: 'کلیدهای API صرافی MEXC هنوز روی سرور ذخیره نشده‌اند. ابتدا API Key و API Secret را در بخش تنظیمات MEXC ذخیره کنید.',
    };
  }

  const { apiKey, apiSecret, record } = creds;
  const marketMode: MexcMarketMode =
    input.marketModeOverride === 'futures'
      ? 'futures'
      : input.marketModeOverride === 'spot'
        ? 'spot'
        : record.marketMode;
  const orderSizeUnit: MexcOrderSizeUnit =
    input.orderSizeUnitOverride === 'base'
      ? 'base'
      : input.orderSizeUnitOverride === 'usdt'
        ? 'usdt'
        : record.orderSizeUnit;
  const marginMode: MexcMarginMode =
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
  const resolved = resolveMexcSymbols(input.pairLabel, input.symbol, input.symbolOverride);
  const targetPrice =
    input.signedLimitOffset !== undefined
      ? computeSignedLimitOrderPrice(input.price, orderType, input.signedLimitOffset, offsetMode)
      : computeExchangeOrderPrice(input.price, input.action, orderType, limitOffsetPct);
  const rawOrderSizeText = String(input.orderSize ?? '10')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/,/g, '')
    .replace(/[^\d.]/g, '')
    .trim();
  const rawOrderSize = Number(rawOrderSizeText || '10');

  if (!Number.isFinite(rawOrderSize) || rawOrderSize <= 0) {
    return {
      ok: false,
      error: 'حجم سفارش MEXC باید عددی بزرگ‌تر از صفر باشد.',
    };
  }

  // SAFETY: Test dispatch button validates credentials & shows exact dry-run preview without spending real funds
  if (input.isTest) {
    const check = await testMexcConnection({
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
    const actionFa = input.action === 'buy' ? 'خرید (BUY)' : 'فروش (SELL)';
    const unitFa = orderSizeUnit === 'usdt' ? 'USDT' : resolved.base;
    return {
      ok: true,
      status: 200,
      summaryFa: `${check.summaryFa} · پیش‌نمایش تست بدون ثبت سفارش واقعی: ${actionFa} ${rawOrderSize} ${unitFa} روی ${symLabel} (${orderType === 'limit' ? `لیمیت $${formatPriceByDecimals(targetPrice)}` : 'مارکت'})`,
    };
  }

  // ---------------- SPOT V3 ORDER (POST /api/v3/order) ----------------
  if (marketMode === 'spot') {
    const spec = await getMexcSpotSymbolSpec(resolved.spotSymbol);
    const baseDecimals = spec?.baseDecimals ?? 4;
    const baseStep = spec?.baseStep ?? 0.0001;
    const quoteDecimals = spec?.quoteDecimals;
    const side = input.action === 'sell' ? 'SELL' : 'BUY';

    const params: Record<string, string> = {
      symbol: resolved.spotSymbol,
      side,
      type: orderType === 'limit' ? 'LIMIT' : 'MARKET',
    };

    if (orderType === 'market') {
      if (orderSizeUnit === 'usdt' && side === 'BUY') {
        if (spec && rawOrderSize < spec.minQuoteAmount) {
          return {
            ok: false,
            error: `حداقل حجم سفارش ${resolved.spotSymbol} در MEXC Spot برابر ${spec.minQuoteAmount} USDT است.`,
          };
        }
        params.quoteOrderQty = trimZeros(rawOrderSize.toFixed(2));
      } else {
        const baseQty = orderSizeUnit === 'usdt' ? rawOrderSize / targetPrice : rawOrderSize;
        const formattedQty = formatQtyByStep(baseQty, baseStep, baseDecimals);
        if (Number(formattedQty) <= 0) {
          return {
            ok: false,
            error: `مقدار محاسبه‌شده برای ${resolved.spotSymbol} کمتر از حداقل دقت مجاز MEXC Spot است.`,
          };
        }
        params.quantity = formattedQty;
      }
    } else {
      const baseQty = orderSizeUnit === 'usdt' ? rawOrderSize / targetPrice : rawOrderSize;
      const formattedQty = formatQtyByStep(baseQty, baseStep, baseDecimals);
      const formattedPrice = formatPriceByDecimals(targetPrice, quoteDecimals);
      if (Number(formattedQty) <= 0 || Number(formattedPrice) <= 0) {
        return {
          ok: false,
          error: `قیمت یا مقدار سفارش لیمیت برای ${resolved.spotSymbol} معتبر نیست.`,
        };
      }
      params.timeInForce = 'GTC';
      params.quantity = formattedQty;
      params.price = formattedPrice;
    }

    const res = await callMexcSpotPrivate('POST', '/api/v3/order', apiKey, apiSecret, params);
    if (!res.ok) {
      console.log(
        `[MEXC] Spot order FAILED symbol=${resolved.spotSymbol} side=${side} type=${params.type} err="${res.errorFa || 'unknown'}"`
      );
      return {
        ok: false,
        status: res.httpStatus,
        error: res.errorFa || 'ثبت سفارش در MEXC Spot ناموفق بود.',
      };
    }

    const spotData = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>;
    const orderId = spotData.orderId ? String(spotData.orderId) : undefined;
    const spotExecQty = Number(spotData.executedQty ?? spotData.origQty ?? 0);
    const spotCumQuote = Number(spotData.cummulativeQuoteQty ?? 0);
    const spotRawPx = Number(spotData.price ?? 0);
    const spotFillPx =
      Number.isFinite(spotCumQuote) && spotCumQuote > 0 && Number.isFinite(spotExecQty) && spotExecQty > 0
        ? spotCumQuote / spotExecQty
        : Number.isFinite(spotRawPx) && spotRawPx > 0
          ? spotRawPx
          : targetPrice;
    const spotHasFill =
      (Number.isFinite(spotCumQuote) && spotCumQuote > 0 && Number.isFinite(spotExecQty) && spotExecQty > 0) ||
      (Number.isFinite(spotRawPx) && spotRawPx > 0);
    const resolvedSpotQty =
      Number.isFinite(spotExecQty) && spotExecQty > 0
        ? spotExecQty
        : spotFillPx > 0
          ? rawOrderSize / spotFillPx
          : undefined;
    console.log(
      `[MEXC] Spot order OK symbol=${resolved.spotSymbol} side=${side} type=${params.type} orderId=${orderId || '-'}`
    );
    return {
      ok: true,
      status: res.httpStatus,
      orderId,
      executedPrice: spotFillPx > 0 ? spotFillPx : undefined,
      filledQty: resolvedSpotQty,
      notionalUsd: resolvedSpotQty && spotFillPx > 0 ? resolvedSpotQty * spotFillPx : undefined,
      marginUsd: resolvedSpotQty && spotFillPx > 0 ? resolvedSpotQty * spotFillPx : undefined,
      leverage: 1,
      priceSource: spotHasFill ? 'exchange_fill' : 'estimated',
      summaryFa: `سفارش MEXC Spot ثبت شد (${resolved.spotSymbol} · ${side} ${params.type}${orderId ? ` · ID: ${orderId}` : ''})`,
    };
  }

  // ---------------- FUTURES V1 ORDER (POST /api/v1/private/order/submit) ----------------
  const spec = await getMexcFuturesContractSpec(resolved.futuresSymbol);
  const contractSize = spec?.contractSize ?? 0.01;
  const minVol = spec?.minVol ?? 1;
  const priceScale = spec?.priceScale ?? 2;

  const baseQty =
    orderSizeUnit === 'usdt' ? (rawOrderSize * leverage) / targetPrice : rawOrderSize;
  const volRaw = Math.round(baseQty / contractSize);
  const vol = Math.max(0, volRaw);

  if (!input.isExit && vol < minVol) {
    return {
      ok: false,
      error: `حجم محاسبه‌شده برای قرارداد فیوچرز ${resolved.futuresSymbol} (${vol} قرارداد) کمتر از حداقل مجاز MEXC (${minVol} قرارداد، هر قرارداد ${contractSize} ${resolved.base}) است.`,
    };
  }

  // MEXC Futures side: 1=Open Long, 2=Close Short, 3=Open Short, 4=Close Long
  let sideCode: number;
  if (input.isExit) {
    if (input.closedDirection === 'short') sideCode = 2;
    else if (input.closedDirection === 'long') sideCode = 4;
    else sideCode = input.action === 'buy' ? 2 : 4;
  } else {
    sideCode = input.action === 'buy' ? 1 : 3;
  }

  let openType: 1 | 2 = marginMode === 'cross' ? 2 : 1; // 1: Isolated, 2: Cross
  const positionType: 1 | 2 = sideCode === 1 || sideCode === 4 ? 1 : 2; // 1: Long, 2: Short

  let finalVol = vol;
  let positionId: number | undefined;
  let reversedOppositeNote = '';
  let closedEntryPrice: number | undefined;
  let closedLeverage: number | undefined;
  let reversedClose: MexcOrderExecutionResult['reversedClose'];

  const formattedPriceNum = Number(formatPriceByDecimals(targetPrice, priceScale));

  const queryMexcFuturesOrderFill = async (ordId: string | undefined): Promise<{
    avgPrice?: number;
    dealVol?: number;
    profit?: number;
    feeUsd?: number;
  }> => {
    if (!ordId) return {};
    try {
      const detail = await callMexcFuturesPrivate(
        'GET',
        `/api/v1/private/order/get/${encodeURIComponent(ordId)}`,
        apiKey,
        apiSecret
      );
      if (!detail.ok || !detail.data || typeof detail.data !== 'object') return {};
      const d = detail.data as Record<string, unknown>;
      const avgPx = Number(d.dealAvgPrice ?? d.price ?? 0);
      const dVol = Number(d.dealVol ?? 0);
      const profit = Number(d.profit);
      const takerFee = Math.abs(Number(d.takerFee ?? 0));
      const makerFee = Math.abs(Number(d.makerFee ?? 0));
      const feeSum = (Number.isFinite(takerFee) ? takerFee : 0) + (Number.isFinite(makerFee) ? makerFee : 0);
      return {
        avgPrice: Number.isFinite(avgPx) && avgPx > 0 ? avgPx : undefined,
        dealVol: Number.isFinite(dVol) && dVol > 0 ? dVol : undefined,
        profit: Number.isFinite(profit) ? profit : undefined,
        feeUsd: feeSum > 0 ? feeSum : undefined,
      };
    } catch {
      return {};
    }
  };

  if (input.isExit) {
    // Sync exact live holdVol & openType from MEXC open_positions so closing leaves zero leftover contracts
    const livePos = await fetchMexcOpenFuturesPosition(apiKey, apiSecret, resolved.futuresSymbol, positionType);
    if (livePos.verified && !livePos.found) {
      livePositionsCache.delete(input.ownerHash);
      return {
        ok: true,
        status: 200,
        alreadyClosed: true,
        summaryFa: `پوزیشن ${resolved.futuresSymbol} قبلاً در صرافی MEXC بسته شده است و از لیست پاک شد.`,
      };
    }
    if (livePos.found && livePos.holdVol > 0) {
      finalVol = livePos.holdVol;
      positionId = livePos.positionId;
      closedEntryPrice = livePos.entryPrice;
      closedLeverage = livePos.leverage;
      if (livePos.openType) openType = livePos.openType;
    }
    if (finalVol < minVol) {
      return {
        ok: false,
        error: `حجم بستن پوزیشن ${resolved.futuresSymbol} (${finalVol} قرارداد) کمتر از حداقل مجاز MEXC (${minVol} قرارداد) است.`,
      };
    }
  } else {
    // If an opposite Futures position is currently open on MEXC (strategy reversal), close it cleanly first
    const oppositePositionType: 1 | 2 = positionType === 1 ? 2 : 1;
    const oppositePos = await fetchMexcOpenFuturesPosition(
      apiKey,
      apiSecret,
      resolved.futuresSymbol,
      oppositePositionType
    ).catch(() => ({
      verified: false,
      found: false,
      holdVol: 0,
      positionId: undefined as number | undefined,
      openType: undefined as (1 | 2) | undefined,
      entryPrice: undefined as number | undefined,
      leverage: undefined as number | undefined,
    }));
    if (oppositePos.found && oppositePos.holdVol > 0) {
      const closeOppositeSide = oppositePositionType === 1 ? 4 : 2;
      const closeRes = await callMexcFuturesPrivate('POST', '/api/v1/private/order/submit', apiKey, apiSecret, {
        symbol: resolved.futuresSymbol,
        price: formattedPriceNum,
        vol: oppositePos.holdVol,
        leverage,
        side: closeOppositeSide,
        type: 5, // Market close to cleanly flip position
        openType: oppositePos.openType ?? openType,
        reduceOnly: true,
        ...(oppositePos.positionId ? { positionId: oppositePos.positionId } : {}),
      }).catch(() => null);
      if (closeRes?.ok) {
        reversedOppositeNote = ` (پوزیشن ${oppositePositionType === 1 ? 'Long' : 'Short'} قبلی بسته شد)`;
        const oppOrderId =
          typeof closeRes.data === 'string' || typeof closeRes.data === 'number'
            ? String(closeRes.data)
            : closeRes.data && typeof closeRes.data === 'object' && 'orderId' in closeRes.data
              ? String((closeRes.data as { orderId?: string | number }).orderId || '')
              : undefined;
        const oppFill = await queryMexcFuturesOrderFill(oppOrderId);
        const oppQty = (oppFill.dealVol ?? oppositePos.holdVol) * contractSize;
        reversedClose = {
          direction: oppositePositionType === 1 ? 'long' : 'short',
          entryPrice: oppositePos.entryPrice,
          exitPrice: oppFill.avgPrice ?? targetPrice,
          quantity: oppQty > 0 ? oppQty : undefined,
          leverage: oppositePos.leverage ?? leverage,
          realizedPnlUsd: oppFill.profit,
          feeUsd: oppFill.feeUsd,
          priceSource: oppFill.avgPrice ? 'exchange_fill' : 'estimated',
        };
      }
    }

    // Best-effort leverage & margin mode sync prior to entry (matches MEXC Contract V1 workflow)
    await callMexcFuturesPrivate('POST', '/api/v1/private/position/change_leverage', apiKey, apiSecret, {
      symbol: resolved.futuresSymbol,
      leverage,
      openType,
      positionType,
    }).catch(() => undefined);
  }

  const futuresPayload: Record<string, unknown> = {
    symbol: resolved.futuresSymbol,
    price: formattedPriceNum,
    vol: finalVol,
    leverage,
    side: sideCode,
    type: orderType === 'limit' ? 1 : 5, // 1: Price limited order, 5: Market order
    openType,
    ...(positionId ? { positionId } : {}),
    ...(input.isExit ? { reduceOnly: true } : {}),
  };

  const res = await callMexcFuturesPrivate(
    'POST',
    '/api/v1/private/order/submit',
    apiKey,
    apiSecret,
    futuresPayload
  );
  if (!res.ok) {
    console.log(
      `[MEXC] Futures order FAILED symbol=${resolved.futuresSymbol} side=${sideCode} type=${futuresPayload.type} vol=${finalVol} lev=${leverage} openType=${openType} err="${res.errorFa || 'unknown'}"`
    );
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'ثبت سفارش در MEXC Futures ناموفق بود.',
    };
  }

  const orderId =
    typeof res.data === 'string' || typeof res.data === 'number'
      ? String(res.data)
      : res.data && typeof res.data === 'object' && 'orderId' in res.data
        ? String((res.data as { orderId?: string | number }).orderId || '')
        : undefined;
  const sideFa =
    sideCode === 1 ? 'Open Long' : sideCode === 2 ? 'Close Short' : sideCode === 3 ? 'Open Short' : 'Close Long';
  console.log(
    `[MEXC] Futures order OK symbol=${resolved.futuresSymbol} side=${sideFa} type=${futuresPayload.type} vol=${finalVol} lev=${leverage} orderId=${orderId || '-'}`
  );

  livePositionsCache.delete(input.ownerHash);
  const fillInfo = orderType === 'market' ? await queryMexcFuturesOrderFill(orderId) : {};
  const executedPrice = fillInfo.avgPrice ?? (orderType === 'limit' ? formattedPriceNum : targetPrice);
  const filledQty = (fillInfo.dealVol ?? finalVol) * contractSize;
  const effectiveLev = input.isExit ? (closedLeverage ?? leverage) : leverage;
  const notionalUsd = filledQty > 0 && executedPrice > 0 ? filledQty * executedPrice : undefined;
  const marginUsd = notionalUsd && effectiveLev > 0 ? notionalUsd / effectiveLev : undefined;
  let realizedPnlUsd = fillInfo.profit;
  if (realizedPnlUsd === undefined && input.isExit && closedEntryPrice && executedPrice > 0 && filledQty > 0) {
    const dirSign = positionType === 1 ? 1 : -1;
    realizedPnlUsd = (executedPrice - closedEntryPrice) * filledQty * dirSign;
  }

  const orderTypeLabelFa = orderType === 'limit' ? `لیمیت $${formattedPriceNum}` : 'مارکت';
  return {
    ok: true,
    status: res.httpStatus,
    orderId: orderId || undefined,
    executedPrice: executedPrice > 0 ? executedPrice : undefined,
    filledQty: filledQty > 0 ? filledQty : undefined,
    notionalUsd,
    marginUsd,
    leverage: effectiveLev,
    realizedPnlUsd,
    feeUsd: fillInfo.feeUsd,
    priceSource: fillInfo.avgPrice ? 'exchange_fill' : 'estimated',
    reversedClose,
    summaryFa: `سفارش فیوچرز MEXC ثبت شد (${resolved.futuresSymbol} · ${sideFa} · ${orderTypeLabelFa} · ${leverage}x · ${finalVol} قرارداد${orderId ? ` · ID: ${orderId}` : ''})${reversedOppositeNote}`,
  };
}

export async function cancelMexcOrder(input: {
  ownerHash?: string;
  pairLabel: string;
  symbol?: string;
  marketMode: MexcMarketMode;
  orderId: string;
}): Promise<MexcOrderExecutionResult> {
  if (!input.ownerHash) {
    return { ok: false, error: 'شناسه کاربر یافت نشد.' };
  }
  const creds = getDecryptedCredentials(input.ownerHash);
  if (!creds) {
    return { ok: false, error: 'کلیدهای API صرافی MEXC روی سرور ذخیره نشده‌اند.' };
  }

  const resolved = resolveMexcSymbols(input.pairLabel, input.symbol);
  if (input.marketMode === 'spot') {
    const res = await callMexcSpotPrivate('DELETE', '/api/v3/order', creds.apiKey, creds.apiSecret, {
      symbol: resolved.spotSymbol,
      orderId: input.orderId,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.httpStatus,
        error: res.errorFa || 'لغو سفارش در MEXC Spot ناموفق بود.',
      };
    }
    return {
      ok: true,
      status: res.httpStatus,
      orderId: input.orderId,
      summaryFa: `سفارش MEXC Spot لغو شد (${input.orderId})`,
    };
  }

  const res = await callMexcFuturesPrivate(
    'POST',
    '/api/v1/private/order/cancel',
    creds.apiKey,
    creds.apiSecret,
    [input.orderId]
  );
  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'لغو سفارش در MEXC Futures ناموفق بود.',
    };
  }
  return {
    ok: true,
    status: res.httpStatus,
    orderId: input.orderId,
    summaryFa: `سفارش فیوچرز MEXC لغو شد (${input.orderId})`,
  };
}

export function registerMexcRoutes(app: Express, cacheDir: string): void {
  activeCacheDir = cacheDir;
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  activeEncKey = getOrCreateEncryptionKey(cacheDir);
  loadStoreFromDisk();

  // 1. Get MEXC status (masked key + server outbound IP; NEVER returns apiSecret)
  app.get('/api/mexc/status', async (req, res) => {
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
    const serverIp = await getServerOutboundIp();

    const status: MexcPublicStatus = {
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

  // 2. Save / update encrypted MEXC credentials on server
  app.post('/api/mexc/credentials', async (req, res) => {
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

    let apiKeyEnc = existing?.apiKeyEnc || '';
    let apiSecretEnc = existing?.apiSecretEnc || '';
    let apiKeyMasked = existing?.apiKeyMasked || '';

    if (rawKey || rawSecret) {
      if (!/^[A-Za-z0-9\-_]{8,128}$/.test(rawKey)) {
        res.status(400).json({ ok: false, error: 'فرمت API Key (Access Key) صرافی MEXC معتبر نیست.' });
        return;
      }
      if (rawSecret.length < 12 || rawSecret.length > 256 || /\s/.test(rawSecret)) {
        res.status(400).json({ ok: false, error: 'فرمت API Secret (Secret Key) صرافی MEXC معتبر نیست.' });
        return;
      }
      apiKeyEnc = encryptSecret(rawKey, activeEncKey);
      apiSecretEnc = encryptSecret(rawSecret, activeEncKey);
      apiKeyMasked = maskApiKey(rawKey);
    } else if (!existing) {
      res.status(400).json({ ok: false, error: 'لطفاً هر دو فیلد API Key و API Secret صرافی MEXC را وارد کنید.' });
      return;
    }

    const marketMode: MexcMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';
    const orderSizeUnit: MexcOrderSizeUnit = body.orderSizeUnit === 'base' ? 'base' : 'usdt';
    const marginMode: MexcMarginMode = body.marginMode === 'cross' ? 'cross' : 'isolated';
    const rawLev = Number(body.leverage ?? existing?.leverage ?? 10);
    const leverage = Number.isFinite(rawLev) ? Math.max(1, Math.min(125, Math.round(rawLev))) : 10;

    const updated: MexcCredentialRecord = {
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
      } satisfies MexcPublicStatus,
    });
  });

  // 3. Delete stored MEXC credentials
  app.delete('/api/mexc/credentials', (req, res) => {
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
  app.post('/api/mexc/test', async (req, res) => {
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
    let marketMode: MexcMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';

    if (!apiKey || !apiSecret) {
      const stored = getDecryptedCredentials(ownerHash);
      if (!stored) {
        res.status(400).json({
          ok: false,
          error: 'ابتدا API Key و API Secret صرافی MEXC را وارد یا ذخیره کنید.',
        });
        return;
      }
      apiKey = stored.apiKey;
      apiSecret = stored.apiSecret;
      if (body.marketMode !== 'spot' && body.marketMode !== 'futures') {
        marketMode = stored.record.marketMode;
      }
    }

    const result = await testMexcConnection({ apiKey, apiSecret, marketMode });
    res.json(result);
  });

  // 5. Execute a manual Spot/Futures order from the on-chart Quick Trade Bar
  app.post('/api/mexc/trade/order', async (req, res) => {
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
    const marketModeOverride: MexcMarketMode | undefined =
      body.marketMode === 'futures' ? 'futures' : body.marketMode === 'spot' ? 'spot' : undefined;
    const marginModeOverride: MexcMarginMode | undefined =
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

    const result = await executeMexcOrder({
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
  app.post('/api/mexc/trade/cancel', async (req, res) => {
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
    if (!/^[A-Za-z0-9\-_.]{3,80}$/.test(orderId)) {
      res.status(400).json({ ok: false, error: 'شناسه سفارش معتبر نیست.' });
      return;
    }

    const pairLabel = typeof body.pairLabel === 'string' ? body.pairLabel.trim().slice(0, 40) : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 40) : undefined;
    const marketMode: MexcMarketMode = body.marketMode === 'futures' ? 'futures' : 'spot';

    const result = await cancelMexcOrder({
      ownerHash,
      pairLabel: pairLabel || symbol || 'ETH/USDT',
      symbol,
      marketMode,
      orderId,
    });

    if (result.ok) {
      livePositionsCache.delete(ownerHash);
    }
    res.status(result.ok ? 200 : 400).json(result);
  });

  // 7. Real-time live MEXC Futures open positions & open orders monitor (polled every ~500ms)
  app.get('/api/mexc/positions', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkPollRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌های مانیتور لحظه‌ای بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const snapshot = await fetchAllMexcLivePositionsAndOrders(ownerHash, forceFresh);
    res.status(snapshot.ok ? 200 : 502).json(snapshot);
  });
}
