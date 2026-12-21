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

export type BingxOrderSizeUnit = 'usdt' | 'base';
export type BingxMarginMode = 'isolated' | 'cross';

export interface BingxCredentialRecord {
  ownerHash: string;
  apiKeyEnc: string;
  apiSecretEnc: string;
  apiKeyMasked: string;
  orderSizeUnit: BingxOrderSizeUnit;
  leverage: number;
  marginMode: BingxMarginMode;
  updatedAt: number;
}

interface BingxStoreFile {
  version: 1;
  records: BingxCredentialRecord[];
}

export interface BingxPublicStatus {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: 'futures';
  orderSizeUnit: BingxOrderSizeUnit;
  leverage: number;
  marginMode: BingxMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface BingxTestResult {
  ok: boolean;
  marketMode: 'futures';
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  openPositionsCount?: number;
  dualSidePosition?: boolean;
  summaryFa: string;
  error?: string;
}

export interface BingxOrderExecutionInput {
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
  marketModeOverride?: 'spot' | 'futures';
  leverageOverride?: number;
  marginModeOverride?: BingxMarginMode;
  orderSizeUnitOverride?: BingxOrderSizeUnit;
  credentialOverride?: {
    apiKey: string;
    apiSecret: string;
    orderSizeUnit: BingxOrderSizeUnit;
    leverage: number;
    marginMode: BingxMarginMode;
  };
}

export interface BingxOrderExecutionResult {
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

export interface BingxLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: BingxMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface BingxLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: BingxMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface BingxLivePositionsResponse {
  ok: boolean;
  configured: boolean;
  positions: BingxLivePositionSnapshot[];
  openOrders: BingxLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

interface BingxContractSpec {
  symbol: string; // e.g. BTC-USDT
  compactKey: string; // e.g. BTCUSDT
  asset: string; // e.g. BTC
  currency: string; // e.g. USDT
  quantityPrecision: number;
  pricePrecision: number;
  minQty: number;
  minUsdt: number;
  qtyStep: number;
  maxLongLeverage: number;
  maxShortLeverage: number;
}

const BINGX_API_BASE = 'https://open-api.bingx.com';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const POLL_RATE_MAX_PER_MIN = 240;
const CONTRACT_CACHE_TTL_MS = 5 * 60_000;
const DUAL_SIDE_CACHE_TTL_MS = 60_000;

const rateBuckets = new Map<string, number[]>();
const pollRateBuckets = new Map<string, number[]>();
const dualSideCache = new Map<string, { dualSide: boolean; fetchedAt: number }>();
const livePositionsCache = new Map<string, { fetchedAt: number; payload: BingxLivePositionsResponse }>();
const livePositionsInFlight = new Map<string, Promise<BingxLivePositionsResponse>>();

let contractCache: { fetchedAt: number; byCompact: Map<string, BingxContractSpec>; bySymbol: Map<string, BingxContractSpec> } | null = null;
let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedRecords: BingxCredentialRecord[] = [];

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

function checkPollRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = pollRateBuckets.get(ip) ?? [];
  const fresh = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (fresh.length >= POLL_RATE_MAX_PER_MIN) {
    pollRateBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  pollRateBuckets.set(ip, fresh);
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

function decryptSecret(encoded: string, key: Buffer): string {
  if (!encoded) return '';
  const parts = encoded.split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const enc = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskApiKey(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 8) return clean ? `${clean.slice(0, 2)}••••` : '';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function clampLeverage(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 10;
  return Math.max(1, Math.min(125, n));
}

function normalizeMarginMode(raw: unknown): BingxMarginMode {
  return String(raw || '').toLowerCase() === 'cross' ? 'cross' : 'isolated';
}

function normalizeSizeUnit(raw: unknown): BingxOrderSizeUnit {
  return String(raw || '').toLowerCase() === 'base' ? 'base' : 'usdt';
}

function getStorePath(): string {
  return path.join(activeCacheDir, 'bingx-credentials.json');
}

function loadStore(cacheDir: string): void {
  activeCacheDir = cacheDir;
  activeEncKey = getOrCreateEncryptionKey(cacheDir);
  const storePath = getStorePath();
  try {
    if (!fs.existsSync(storePath)) {
      cachedRecords = [];
      return;
    }
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BingxStoreFile>;
    if (Array.isArray(parsed.records)) {
      cachedRecords = parsed.records.filter(
        (r): r is BingxCredentialRecord =>
          Boolean(r && typeof r.ownerHash === 'string' && r.apiKeyEnc && r.apiSecretEnc)
      );
    } else {
      cachedRecords = [];
    }
  } catch {
    cachedRecords = [];
  }
}

function persistStore(): void {
  if (!activeCacheDir) return;
  try {
    fs.mkdirSync(activeCacheDir, { recursive: true });
    const payload: BingxStoreFile = {
      version: 1,
      records: cachedRecords,
    };
    const target = getStorePath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (err) {
    console.warn('[BingX API] Failed to persist credentials store:', err instanceof Error ? err.message : String(err));
  }
}

function findRecord(ownerHash: string): BingxCredentialRecord | undefined {
  return cachedRecords.find((r) => r.ownerHash === ownerHash);
}

function getDecryptedCredentials(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  record: BingxCredentialRecord;
} | null {
  if (!activeEncKey) return null;
  const rec = findRecord(ownerHash);
  if (!rec) return null;
  const apiKey = decryptSecret(rec.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(rec.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, record: rec };
}

export function getDecryptedBingxLegacyRecord(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  orderSizeUnit: BingxOrderSizeUnit;
  leverage: number;
  marginMode: BingxMarginMode;
  updatedAt: number;
} | null {
  const c = getDecryptedCredentials(ownerHash);
  if (!c) return null;
  return {
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    orderSizeUnit: c.record.orderSizeUnit,
    leverage: c.record.leverage,
    marginMode: c.record.marginMode,
    updatedAt: c.record.updatedAt,
  };
}

export function setBingxActiveCredentialsFromProfile(
  ownerHash: string,
  params: {
    apiKey: string;
    apiSecret: string;
    orderSizeUnit: BingxOrderSizeUnit;
    leverage: number;
    marginMode: BingxMarginMode;
  }
): void {
  if (!ownerHash || !activeEncKey) return;
  const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
  const next: BingxCredentialRecord = {
    ownerHash,
    apiKeyEnc: encryptSecret(params.apiKey, activeEncKey),
    apiSecretEnc: encryptSecret(params.apiSecret, activeEncKey),
    apiKeyMasked: maskApiKey(params.apiKey),
    orderSizeUnit: normalizeSizeUnit(params.orderSizeUnit),
    leverage: clampLeverage(params.leverage),
    marginMode: normalizeMarginMode(params.marginMode),
    updatedAt: Date.now(),
  };
  if (idx >= 0) cachedRecords[idx] = next;
  else cachedRecords.push(next);
  livePositionsCache.delete(ownerHash);
  persistStore();
}

export function hasBingxCredentials(ownerHash: string): boolean {
  return Boolean(ownerHash && findRecord(ownerHash));
}

export function getBingxAccountTradingConfig(ownerHash: string): {
  configured: boolean;
  marketMode: 'futures';
  leverage: number;
  marginMode: BingxMarginMode;
  orderSizeUnit: BingxOrderSizeUnit;
} | null {
  if (!ownerHash) return null;
  const rec = findRecord(ownerHash);
  if (!rec) return null;
  return {
    configured: true,
    marketMode: 'futures',
    leverage: clampLeverage(rec.leverage),
    marginMode: normalizeMarginMode(rec.marginMode),
    orderSizeUnit: normalizeSizeUnit(rec.orderSizeUnit),
  };
}

function toPublicStatus(rec: BingxCredentialRecord | undefined, serverIp: string | null): BingxPublicStatus {
  if (!rec) {
    return {
      configured: false,
      apiKeyMasked: '',
      marketMode: 'futures',
      orderSizeUnit: 'usdt',
      leverage: 10,
      marginMode: 'isolated',
      updatedAt: null,
      serverIp,
    };
  }
  return {
    configured: true,
    apiKeyMasked: rec.apiKeyMasked,
    marketMode: 'futures',
    orderSizeUnit: normalizeSizeUnit(rec.orderSizeUnit),
    leverage: clampLeverage(rec.leverage),
    marginMode: normalizeMarginMode(rec.marginMode),
    updatedAt: rec.updatedAt || null,
    serverIp,
  };
}

function parseFiniteNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function trimZeros(str: string): string {
  if (!str.includes('.')) return str;
  return str.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function formatByPrecision(value: number, precision: number, step = 0): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const safePrec = Math.max(0, Math.min(8, Math.round(precision)));
  let adjusted = value;
  if (step > 0 && Number.isFinite(step)) {
    adjusted = Math.floor(value / step + 1e-12) * step;
  }
  return trimZeros(adjusted.toFixed(safePrec));
}

function buildBingxSignedQuery(params: Record<string, string | number | boolean | undefined>, apiSecret: string): string {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const s = String(v).trim();
    if (!s) continue;
    clean[k] = s;
  }
  clean.timestamp = String(Date.now());
  if (!clean.recvWindow) {
    clean.recvWindow = '10000';
  }
  const sortedKeys = Object.keys(clean).sort();
  const payload = sortedKeys.map((k) => `${k}=${encodeURIComponent(clean[k])}`).join('&');
  const signature = crypto.createHmac('sha256', apiSecret).update(payload).digest('hex');
  return `${payload}&signature=${signature}`;
}

interface BingxRawResponse<T = unknown> {
  ok: boolean;
  httpStatus: number;
  code: number;
  msg: string;
  data: T;
}

function parseBingxJsonSafe(text: string): Record<string, unknown> {
  if (!text) return {};
  // Preserve 64-bit integer IDs (e.g. 19-digit BingX orderId/positionId) before JSON.parse
  // so IEEE-754 double precision never rounds the trailing digits.
  const safeText = text.replace(
    /"(?:\\.|[^"\\])*"|(:\s*)(\d{16,})(?=\s*[,}\]])/g,
    (match, colonPrefix?: string, bigIntDigits?: string) => {
      if (colonPrefix && bigIntDigits) {
        return `${colonPrefix}"${bigIntDigits}"`;
      }
      return match;
    }
  );
  return JSON.parse(safeText) as Record<string, unknown>;
}

async function callBingxPrivate<T = unknown>(
  method: 'GET' | 'POST' | 'DELETE',
  endpoint: string,
  apiKey: string,
  apiSecret: string,
  params: Record<string, string | number | boolean | undefined> = {}
): Promise<BingxRawResponse<T>> {
  const qs = buildBingxSignedQuery(params, apiSecret);
  const url = `${BINGX_API_BASE}${endpoint}?${qs}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'X-BX-APIKEY': apiKey.trim(),
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = parseBingxJsonSafe(text);
    } catch {
      parsed = { code: -1, msg: text.slice(0, 180) || `HTTP ${res.status}` };
    }
    const code = typeof parsed.code === 'number' ? parsed.code : res.ok ? 0 : -1;
    const msg = typeof parsed.msg === 'string' ? parsed.msg : typeof parsed.message === 'string' ? parsed.message : '';
    const ok = res.ok && code === 0;
    return {
      ok,
      httpStatus: res.status,
      code,
      msg,
      data: parsed.data as T,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      httpStatus: isAbort ? 504 : 502,
      code: -1,
      msg: isAbort ? 'Timeout connecting to BingX API' : err instanceof Error ? err.message : 'Network error',
      data: null as T,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callBingxPublic<T = unknown>(endpoint: string): Promise<BingxRawResponse<T>> {
  const url = `${BINGX_API_BASE}${endpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = parseBingxJsonSafe(text);
    } catch {
      parsed = { code: -1, msg: text.slice(0, 180) || `HTTP ${res.status}` };
    }
    const code = typeof parsed.code === 'number' ? parsed.code : res.ok ? 0 : -1;
    const msg = typeof parsed.msg === 'string' ? parsed.msg : '';
    return {
      ok: res.ok && code === 0,
      httpStatus: res.status,
      code,
      msg,
      data: parsed.data as T,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      httpStatus: isAbort ? 504 : 502,
      code: -1,
      msg: isAbort ? 'Timeout connecting to BingX API' : err instanceof Error ? err.message : 'Network error',
      data: null as T,
    };
  } finally {
    clearTimeout(timer);
  }
}

function translateBingxErrorFa(code: number, rawMsg: string): string {
  const msg = (rawMsg || '').trim();
  const lower = msg.toLowerCase();

  if (code === 100001 || lower.includes('signature')) {
    return 'امضای Secret Key توسط BingX رد شد (کد 100001). لطفاً صحت Secret Key را بدون فاصله اضافی بررسی کنید.';
  }
  if (code === 100413 || lower.includes('invalid api-key') || lower.includes('api key')) {
    return 'کلید API BingX نامعتبر است (کد 100413). لطفاً API Key را دوباره بررسی و ذخیره کنید.';
  }
  if (code === 100419 || lower.includes('ip') && (lower.includes('whitelist') || lower.includes('restrict') || lower.includes('not allowed'))) {
    return 'آی‌پی سرور در لیست مجاز کلید API بینگ‌اکس ثبت نشده است (کد 100419). آی‌پی سرور را از کادر بالا کپی کرده و در تنظیمات API BingX مجاز کنید.';
  }
  if (code === 100421 || lower.includes('timestamp')) {
    return 'اختلاف زمان سرور با BingX رخ داد (کد 100421). لطفاً مجدداً تلاش کنید.';
  }
  if (code === 101204 || lower.includes('insufficient') || lower.includes('balance not enough') || lower.includes('margin is not enough')) {
    return 'موجودی آزاد در کیف پول USDⓈ-M Perp Futures صرافی BingX کافی نیست. مطمئن شوید USDT را به حساب Perpetual Futures منتقل کرده‌اید.';
  }
  if (code === 80001 && (lower.includes('permission') || lower.includes('perpetual') || lower.includes('trade'))) {
    return 'دسترسی معامله فیوچرز (Perpetual Futures Trading) روی این کلید API در BingX فعال نیست.';
  }
  if (code === 101400 || lower.includes('positionside') || lower.includes('position side')) {
    return `عدم تطابق حالت پوزیشن (Hedge / One-Way) در BingX (${msg || `کد ${code}`}).`;
  }
  if (lower.includes('minimum') || lower.includes('min qty') || lower.includes('min amount') || lower.includes('less than')) {
    return `حجم سفارش کمتر از حداقل مجاز صرافی BingX است (${msg}). حجم دلاری یا اهرم را افزایش دهید.`;
  }
  if (code === -1 && lower.includes('timeout')) {
    return 'پاسخ از سرور صرافی BingX به موقع دریافت نشد (Timeout). لطفاً دوباره تلاش کنید.';
  }
  return msg
    ? `خطای فیوچرز BingX (کد ${code}): ${msg}`
    : `درخواست توسط صرافی BingX رد شد (کد ${code}).`;
}

async function getBingxContracts(): Promise<{
  byCompact: Map<string, BingxContractSpec>;
  bySymbol: Map<string, BingxContractSpec>;
}> {
  const now = Date.now();
  if (contractCache && now - contractCache.fetchedAt < CONTRACT_CACHE_TTL_MS && contractCache.bySymbol.size > 0) {
    return contractCache;
  }

  const res = await callBingxPublic<Array<Record<string, unknown>>>('/openApi/swap/v2/quote/contracts');
  if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
    const byCompact = new Map<string, BingxContractSpec>();
    const bySymbol = new Map<string, BingxContractSpec>();

    for (const item of res.data) {
      const symbol = String(item.symbol || '').trim().toUpperCase();
      if (!symbol || !symbol.includes('-')) continue;
      const [assetRaw, currencyRaw] = symbol.split('-');
      const compactKey = `${assetRaw}${currencyRaw}`.replace(/[^A-Z0-9]/g, '');
      const rawQtyPrec = Number(item.quantityPrecision);
      const quantityPrecision =
        item.quantityPrecision !== undefined && item.quantityPrecision !== null && Number.isFinite(rawQtyPrec)
          ? Math.max(0, Math.min(8, Math.round(rawQtyPrec)))
          : 3;
      const rawPricePrec = Number(item.pricePrecision);
      const pricePrecision =
        item.pricePrecision !== undefined && item.pricePrecision !== null && Number.isFinite(rawPricePrec)
          ? Math.max(0, Math.min(8, Math.round(rawPricePrec)))
          : 4;
      const precStep = Math.pow(10, -quantityPrecision);
      const rawMinQty = parseFiniteNum(item.tradeMinQuantity);
      const minQty = rawMinQty > 0 ? rawMinQty : precStep;
      const minUsdt = parseFiniteNum(item.tradeMinUSDT);
      const maxLongLeverage = Math.max(1, Math.round(parseFiniteNum(item.maxLongLeverage) || 125));
      const maxShortLeverage = Math.max(1, Math.round(parseFiniteNum(item.maxShortLeverage) || 125));

      const spec: BingxContractSpec = {
        symbol,
        compactKey,
        asset: String(item.asset || assetRaw).toUpperCase(),
        currency: String(item.currency || currencyRaw).toUpperCase(),
        quantityPrecision,
        pricePrecision,
        minQty,
        minUsdt,
        qtyStep: precStep,
        maxLongLeverage,
        maxShortLeverage,
      };
      bySymbol.set(symbol, spec);
      byCompact.set(compactKey, spec);
    }

    contractCache = { fetchedAt: now, byCompact, bySymbol };
    return contractCache;
  }

  if (contractCache) return contractCache;
  return { byCompact: new Map(), bySymbol: new Map() };
}

function normalizePairToBingxCandidates(rawSymbol?: string, pairLabel?: string): {
  primaryHyphen: string;
  compact: string;
  base: string;
  quote: string;
} {
  const source = (rawSymbol || pairLabel || '').trim().toUpperCase();
  const stripped = source
    .replace(/^(TABDEAL_FUTURES:|MEXC_FUTURES:|BINGX_FUTURES:|CEX:)/i, '')
    .replace(/\.P$/i, '')
    .replace(/PERP$/i, '')
    .trim();

  if (stripped.includes('-') || stripped.includes('/') || stripped.includes('_')) {
    const parts = stripped.split(/[-/_]+/).filter(Boolean);
    if (parts.length >= 2) {
      const base = parts[0].replace(/[^A-Z0-9]/g, '');
      const quote = parts[1].replace(/[^A-Z0-9]/g, '') || 'USDT';
      return {
        primaryHyphen: `${base}-${quote}`,
        compact: `${base}${quote}`,
        base,
        quote,
      };
    }
  }

  const compact = stripped.replace(/[^A-Z0-9]/g, '');
  for (const q of ['USDT', 'USDC', 'USD']) {
    if (compact.endsWith(q) && compact.length > q.length) {
      const base = compact.slice(0, -q.length);
      return {
        primaryHyphen: `${base}-${q}`,
        compact,
        base,
        quote: q,
      };
    }
  }

  return {
    primaryHyphen: compact ? `${compact}-USDT` : 'BTC-USDT',
    compact: compact ? `${compact}USDT` : 'BTCUSDT',
    base: compact || 'BTC',
    quote: 'USDT',
  };
}

async function resolveBingxContract(rawSymbol?: string, pairLabel?: string): Promise<{
  symbol: string;
  base: string;
  quote: string;
  spec: BingxContractSpec | null;
  verifiedMissing: boolean;
}> {
  const norm = normalizePairToBingxCandidates(rawSymbol, pairLabel);
  const { byCompact, bySymbol } = await getBingxContracts();

  const direct = bySymbol.get(norm.primaryHyphen) ?? byCompact.get(norm.compact);
  if (direct) {
    return {
      symbol: direct.symbol,
      base: direct.asset,
      quote: direct.currency,
      spec: direct,
      verifiedMissing: false,
    };
  }

  // Handle 1000-prefixed meme coins on BingX (e.g. PEPEUSDT -> 1000PEPE-USDT)
  if (!norm.base.startsWith('1000')) {
    const kSymbol = `1000${norm.base}-${norm.quote}`;
    const kSpec = bySymbol.get(kSymbol) ?? byCompact.get(`1000${norm.base}${norm.quote}`);
    if (kSpec) {
      return {
        symbol: kSpec.symbol,
        base: kSpec.asset,
        quote: kSpec.currency,
        spec: kSpec,
        verifiedMissing: false,
      };
    }
  } else {
    const plainBase = norm.base.slice(4);
    const pSpec = bySymbol.get(`${plainBase}-${norm.quote}`);
    if (pSpec) {
      return {
        symbol: pSpec.symbol,
        base: pSpec.asset,
        quote: pSpec.currency,
        spec: pSpec,
        verifiedMissing: false,
      };
    }
  }

  return {
    symbol: norm.primaryHyphen,
    base: norm.base,
    quote: norm.quote,
    spec: null,
    verifiedMissing: bySymbol.size > 0,
  };
}

async function fetchBingxDualSideMode(
  apiKey: string,
  apiSecret: string,
  ownerKeyForCache?: string,
  forceRefresh = false
): Promise<boolean> {
  const now = Date.now();
  if (ownerKeyForCache && !forceRefresh) {
    const cached = dualSideCache.get(ownerKeyForCache);
    if (cached && now - cached.fetchedAt < DUAL_SIDE_CACHE_TTL_MS) {
      return cached.dualSide;
    }
  }

  const res = await callBingxPrivate<{ dualSidePosition?: boolean | string }>(
    'GET',
    '/openApi/swap/v1/positionSide/dual',
    apiKey,
    apiSecret
  );

  // BingX USD-M Perp defaults to Hedge Mode (dualSidePosition: true)
  let dualSide = true;
  if (res.ok && res.data && typeof res.data === 'object') {
    const raw = (res.data as Record<string, unknown>).dualSidePosition;
    if (typeof raw === 'boolean') {
      dualSide = raw;
    } else if (typeof raw === 'string') {
      dualSide = raw.toLowerCase() === 'true';
    }
  }

  if (ownerKeyForCache) {
    dualSideCache.set(ownerKeyForCache, { dualSide, fetchedAt: now });
  }
  return dualSide;
}

async function fetchBingxLastPrice(symbol: string): Promise<number> {
  const res = await callBingxPublic<{ price?: string | number; symbol?: string }>(
    `/openApi/swap/v2/quote/price?symbol=${encodeURIComponent(symbol)}`
  );
  if (res.ok && res.data) {
    const p = parseFiniteNum((res.data as Record<string, unknown>).price);
    if (p > 0) return p;
  }
  return 0;
}

function extractUsdtBalanceFromPayload(data: unknown): { available: number; total: number } {
  if (!data || typeof data !== 'object') return { available: 0, total: 0 };
  const obj = data as Record<string, unknown>;
  const balanceNode = obj.balance ?? obj;

  const pickRecord = (rec: Record<string, unknown>) => {
    const available = parseFiniteNum(rec.availableMargin ?? rec.availableBalance ?? rec.available);
    const equity = parseFiniteNum(rec.equity);
    const balance = parseFiniteNum(rec.balance);
    const used = parseFiniteNum(rec.usedMargin);
    const total = equity > 0 ? equity : balance > 0 ? balance : available + used;
    return { available, total: Math.max(total, available) };
  };

  if (Array.isArray(balanceNode)) {
    const usdt = balanceNode.find(
      (x) => x && typeof x === 'object' && String((x as Record<string, unknown>).asset || '').toUpperCase() === 'USDT'
    ) as Record<string, unknown> | undefined;
    if (usdt) return pickRecord(usdt);
    return { available: 0, total: 0 };
  }

  if (balanceNode && typeof balanceNode === 'object') {
    return pickRecord(balanceNode as Record<string, unknown>);
  }
  return { available: 0, total: 0 };
}

interface ParsedBingxPosition {
  positionId: string;
  symbol: string;
  side: 'long' | 'short';
  absQty: number;
  availableQty: number;
  entryPrice: number;
  markPrice: number;
  leverage: number;
  marginMode: BingxMarginMode;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

function parseBingxPositionsArray(raw: unknown): ParsedBingxPosition[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).positions)
      ? ((raw as Record<string, unknown>).positions as unknown[])
      : [];

  const out: ParsedBingxPosition[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const rawAmt = parseFiniteNum(p.positionAmt ?? p.quantity ?? p.positionQty);
    const absQty = Math.abs(rawAmt);
    if (absQty <= 0) continue;

    const symbol = String(p.symbol || '').trim().toUpperCase();
    if (!symbol) continue;

    const posSideStr = String(p.positionSide || '').trim().toUpperCase();
    let side: 'long' | 'short';
    if (posSideStr === 'LONG') {
      side = 'long';
    } else if (posSideStr === 'SHORT') {
      side = 'short';
    } else {
      side = rawAmt < 0 ? 'short' : 'long';
    }

    const availableQty = Math.abs(parseFiniteNum(p.availableAmt)) || absQty;
    const entryPrice = parseFiniteNum(p.avgPrice ?? p.entryPrice);
    const markPrice = parseFiniteNum(p.markPrice) || entryPrice;
    const leverage = clampLeverage(p.leverage || 10);
    const isolatedRaw = p.isolated;
    const marginMode: BingxMarginMode =
      isolatedRaw === false || String(isolatedRaw || '').toLowerCase() === 'false'
        ? 'cross'
        : 'isolated';
    const marginUsd = parseFiniteNum(p.initialMargin ?? p.margin);
    const liqNum = parseFiniteNum(p.liquidationPrice);
    const openedAt = parseFiniteNum(p.createTime ?? p.updateTime) || Date.now();
    const positionId = String(p.positionId || `${symbol}_${side}`);

    out.push({
      positionId,
      symbol,
      side,
      absQty,
      availableQty,
      entryPrice,
      markPrice,
      leverage,
      marginMode,
      marginUsd,
      liquidationPrice: liqNum > 0 ? liqNum : null,
      openedAt,
    });
  }
  return out;
}

export async function testBingxConnection(params: {
  apiKey: string;
  apiSecret: string;
  ownerHash?: string;
}): Promise<BingxTestResult> {
  const [balRes, posRes, dualSide] = await Promise.all([
    callBingxPrivate('GET', '/openApi/swap/v2/user/balance', params.apiKey, params.apiSecret),
    callBingxPrivate('GET', '/openApi/swap/v2/user/positions', params.apiKey, params.apiSecret),
    fetchBingxDualSideMode(params.apiKey, params.apiSecret, params.ownerHash, true).catch(() => true),
  ]);

  if (!balRes.ok) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: balRes.httpStatus,
      summaryFa: '',
      error: translateBingxErrorFa(balRes.code, balRes.msg),
    };
  }

  const { available, total } = extractUsdtBalanceFromPayload(balRes.data);
  const openPositions = posRes.ok ? parseBingxPositionsArray(posRes.data) : [];
  const modeLabel = dualSide ? 'Hedge Mode' : 'One-Way Mode';

  const summaryFa = `اتصال به فیوچرز BingX (USDⓈ-M) برقرار شد · موجودی آزاد: ${available.toFixed(2)} USDT · کل موجودی: ${total.toFixed(2)} USDT · ${openPositions.length} پوزیشن باز · حالت ${modeLabel}`;

  return {
    ok: true,
    marketMode: 'futures',
    statusCode: 200,
    usdtAvailable: available.toFixed(2),
    usdtTotal: total.toFixed(2),
    openPositionsCount: openPositions.length,
    dualSidePosition: dualSide,
    summaryFa,
  };
}

export async function fetchBingxLivePositionsForOwner(
  ownerHash: string,
  options?: { forceFresh?: boolean }
): Promise<BingxLivePositionsResponse> {
  const creds = getDecryptedCredentials(ownerHash);
  if (!creds) {
    return {
      ok: true,
      configured: false,
      positions: [],
      openOrders: [],
      ordersSynced: false,
      syncedAt: Date.now(),
    };
  }

  const now = Date.now();
  const cached = livePositionsCache.get(ownerHash);
  if (!options?.forceFresh && cached && now - cached.fetchedAt < 2_000) {
    return cached.payload;
  }

  const inflight = livePositionsInFlight.get(ownerHash);
  if (inflight && !options?.forceFresh) {
    return inflight;
  }

  const task = (async (): Promise<BingxLivePositionsResponse> => {
    const [posRes, ordRes] = await Promise.all([
      callBingxPrivate('GET', '/openApi/swap/v2/user/positions', creds.apiKey, creds.apiSecret),
      callBingxPrivate<{ orders?: Array<Record<string, unknown>> }>(
        'GET',
        '/openApi/swap/v2/trade/openOrders',
        creds.apiKey,
        creds.apiSecret
      ),
    ]);

    if (!posRes.ok) {
      return {
        ok: false,
        configured: true,
        positions: [],
        openOrders: [],
        ordersSynced: false,
        syncedAt: Date.now(),
        error: translateBingxErrorFa(posRes.code, posRes.msg),
      };
    }

    const parsedPositions = parseBingxPositionsArray(posRes.data);
    const positions: BingxLivePositionSnapshot[] = parsedPositions.map((p) => {
      const [base = p.symbol, quote = 'USDT'] = p.symbol.split('-');
      const compact = `${base}${quote}`;
      const refPrice = p.entryPrice > 0 ? p.entryPrice : p.markPrice;
      const notionalUsd = refPrice > 0 ? p.absQty * refPrice : 0;
      const marginUsd = p.marginUsd > 0 ? p.marginUsd : p.leverage > 0 ? notionalUsd / p.leverage : notionalUsd;
      return {
        id: `bingx_live_${p.symbol}_${p.side}`,
        pairId: compact,
        pairLabel: `${base}/${quote}`,
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        marginMode: p.marginMode,
        entryPrice: p.entryPrice,
        quantity: p.absQty,
        notionalUsd,
        marginUsd,
        liquidationPrice: p.liquidationPrice,
        openedAt: p.openedAt,
      };
    });

    const openOrders: BingxLiveOpenOrderSnapshot[] = [];
    const ordersSynced = ordRes.ok;
    if (ordRes.ok && ordRes.data) {
      const rawOrders = Array.isArray(ordRes.data)
        ? ordRes.data
        : Array.isArray((ordRes.data as Record<string, unknown>).orders)
          ? ((ordRes.data as Record<string, unknown>).orders as Array<Record<string, unknown>>)
          : [];

      for (const o of rawOrders) {
        const orderId = String(o.orderIdStr ?? o.orderId ?? o.orderID ?? '').trim();
        const symbol = String(o.symbol || '').trim().toUpperCase();
        if (!orderId || !symbol) continue;
        const [base = symbol, quote = 'USDT'] = symbol.split('-');
        const compact = `${base}${quote}`;
        const origQty = parseFiniteNum(o.origQty ?? o.quantity);
        const execQty = parseFiniteNum(o.executedQty);
        const remQty = Math.max(0, origQty - execQty) || origQty;
        const limitPrice = parseFiniteNum(o.price ?? o.stopPrice);
        const posSideStr = String(o.positionSide || '').toUpperCase();
        const sideStr = String(o.side || '').toUpperCase();
        const side: 'long' | 'short' =
          posSideStr === 'SHORT' ? 'short' : posSideStr === 'LONG' ? 'long' : sideStr === 'SELL' ? 'short' : 'long';
        const orderLev = parseFiniteNum(o.leverage);
        const lev = orderLev > 0 ? clampLeverage(orderLev) : clampLeverage(creds.record.leverage);
        const notionalUsd = limitPrice > 0 && remQty > 0 ? limitPrice * remQty : 0;
        const marginUsd = lev > 0 ? notionalUsd / lev : notionalUsd;
        openOrders.push({
          id: `bingx_ord_${orderId}`,
          pairId: compact,
          pairLabel: `${base}/${quote}`,
          symbol,
          side,
          leverage: lev,
          marginMode: normalizeMarginMode(creds.record.marginMode),
          limitPrice,
          quantity: remQty,
          notionalUsd,
          marginUsd,
          createdAt: parseFiniteNum(o.time ?? o.updateTime) || Date.now(),
          exchangeOrderId: orderId,
        });
      }
    }

    const payload: BingxLivePositionsResponse = {
      ok: true,
      configured: true,
      positions,
      openOrders,
      ordersSynced,
      syncedAt: Date.now(),
    };
    livePositionsCache.set(ownerHash, { fetchedAt: Date.now(), payload });
    return payload;
  })();

  livePositionsInFlight.set(ownerHash, task);
  try {
    return await task;
  } finally {
    if (livePositionsInFlight.get(ownerHash) === task) {
      livePositionsInFlight.delete(ownerHash);
    }
  }
}

export async function executeBingxOrder(
  input: BingxOrderExecutionInput
): Promise<BingxOrderExecutionResult> {
  if (!input.ownerHash) {
    return {
      ok: false,
      status: 400,
      error: 'شناسه کاربر برای ارسال سفارش به BingX مشخص نیست.',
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
      status: 400,
      error: 'کلیدهای API صرافی BingX ثبت نشده‌اند. ابتدا در تنظیمات صرافی BingX کلید خود را ذخیره کنید.',
    };
  }

  const { apiKey, apiSecret, record } = creds;
  const orderSizeUnit = normalizeSizeUnit(input.orderSizeUnitOverride ?? record.orderSizeUnit);
  const leverage = clampLeverage(input.leverageOverride ?? record.leverage);
  const marginMode = normalizeMarginMode(input.marginModeOverride ?? record.marginMode);
  const orderType = normalizeExchangeOrderType(input.orderType);

  const rawSymbol = (input.symbolOverride || input.symbol || '').trim();
  const resolved = await resolveBingxContract(rawSymbol, input.pairLabel);
  if (resolved.verifiedMissing) {
    return {
      ok: false,
      status: 400,
      error: `نماد ${resolved.symbol} در لیست قراردادهای فیوچرز USDⓈ-M صرافی BingX یافت نشد.`,
    };
  }

  const rawOrderSize = Number(input.orderSize ?? '10');
  if (!input.isExit && (!Number.isFinite(rawOrderSize) || rawOrderSize <= 0)) {
    return {
      ok: false,
      status: 400,
      error: 'مقدار حجم سفارش (Order Size) معتبر نیست.',
    };
  }

  if (input.isTest) {
    const check = await testBingxConnection({ apiKey, apiSecret, ownerHash: input.ownerHash });
    if (!check.ok) {
      return {
        ok: false,
        status: check.statusCode,
        error: check.error,
      };
    }
    const actionFa = input.action === 'buy' ? 'خرید (BUY)' : 'فروش (SELL)';
    const unitFa = orderSizeUnit === 'usdt' ? 'USDT' : resolved.base;
    return {
      ok: true,
      status: 200,
      summaryFa: `${check.summaryFa} · پیش‌نمایش تست فیوچرز BingX: ${actionFa} ${rawOrderSize} ${unitFa} (${leverage}x) روی ${resolved.symbol}`,
    };
  }

  let refPrice = Number(input.price);
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    refPrice = await fetchBingxLastPrice(resolved.symbol);
  }
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    return {
      ok: false,
      status: 400,
      error: `قیمت مرجع برای محاسبه حجم سفارش روی ${resolved.symbol} در دسترس نیست.`,
    };
  }

  let targetPrice = refPrice;
  if (orderType === 'limit') {
    if (typeof input.signedLimitOffset === 'number' && Number.isFinite(input.signedLimitOffset) && input.signedLimitOffset !== 0) {
      targetPrice = computeSignedLimitOrderPrice(
        refPrice,
        'limit',
        input.signedLimitOffset,
        normalizeLimitOffsetMode(input.limitOffsetMode)
      );
    } else if (typeof input.limitOffsetPct === 'number' && Number.isFinite(input.limitOffsetPct) && input.limitOffsetPct > 0) {
      targetPrice = computeExchangeOrderPrice(
        refPrice,
        input.action,
        'limit',
        clampLimitOffsetPct(input.limitOffsetPct)
      );
    }
  }

  const spec = resolved.spec;
  const qtyPrecision = spec?.quantityPrecision ?? 3;
  const pricePrecision = spec?.pricePrecision ?? 4;
  const qtyStep = spec?.qtyStep ?? Math.pow(10, -qtyPrecision);
  const minQty = spec?.minQty ?? qtyStep;
  const maxLevForSide =
    input.action === 'buy'
      ? (spec?.maxLongLeverage ?? 125)
      : (spec?.maxShortLeverage ?? 125);
  const safeLeverage = Math.min(leverage, maxLevForSide);

  let dualSide = await fetchBingxDualSideMode(apiKey, apiSecret, input.ownerHash);

  const placeBingxOrderWithAutoMode = async (args: {
    side: 'BUY' | 'SELL';
    posSide: 'LONG' | 'SHORT';
    type: 'MARKET' | 'LIMIT';
    quantity: string;
    price?: string;
    isClose: boolean;
  }): Promise<BingxRawResponse<Record<string, unknown>>> => {
    const buildParams = (useDual: boolean): Record<string, string> => {
      const p: Record<string, string> = {
        symbol: resolved.symbol,
        side: args.side,
        positionSide: useDual ? args.posSide : 'BOTH',
        type: args.type,
        quantity: args.quantity,
      };
      if (args.type === 'LIMIT' && args.price) {
        p.price = args.price;
        p.timeInForce = 'GTC';
      }
      // BingX allows reduceOnly ONLY in One-Way mode (positionSide=BOTH)
      if (args.isClose && !useDual) {
        p.reduceOnly = 'true';
      }
      return p;
    };

    const first = await callBingxPrivate<Record<string, unknown>>(
      'POST',
      '/openApi/swap/v2/trade/order',
      apiKey,
      apiSecret,
      buildParams(dualSide)
    );

    if (
      !first.ok &&
      (first.code === 101400 ||
        first.msg.toLowerCase().includes('positionside') ||
        first.msg.toLowerCase().includes('position side') ||
        first.msg.toLowerCase().includes('one-way') ||
        first.msg.toLowerCase().includes('hedge'))
    ) {
      dualSide = !dualSide;
      if (input.ownerHash) {
        dualSideCache.set(input.ownerHash, { dualSide, fetchedAt: Date.now() });
      }
      return callBingxPrivate<Record<string, unknown>>(
        'POST',
        '/openApi/swap/v2/trade/order',
        apiKey,
        apiSecret,
        buildParams(dualSide)
      );
    }

    return first;
  };

  // Fetch current positions on this symbol
  const posRes = await callBingxPrivate(
    'GET',
    '/openApi/swap/v2/user/positions',
    apiKey,
    apiSecret,
    { symbol: resolved.symbol }
  );
  const symbolPositions = posRes.ok
    ? parseBingxPositionsArray(posRes.data).filter((p) => p.symbol === resolved.symbol)
    : [];

  if (input.isExit) {
    const targetSideToClose: 'long' | 'short' =
      input.closedDirection ?? (input.action === 'buy' ? 'short' : 'long');
    const matching =
      symbolPositions.find((p) => p.side === targetSideToClose) ??
      (symbolPositions.length === 1 ? symbolPositions[0] : undefined);

    if (!matching || matching.absQty <= 0) {
      if (!posRes.ok) {
        return {
          ok: false,
          status: posRes.httpStatus,
          error: translateBingxErrorFa(posRes.code, posRes.msg),
        };
      }
      livePositionsCache.delete(input.ownerHash);
      return {
        ok: true,
        status: 200,
        alreadyClosed: true,
        summaryFa: `پوزیشن باز ${targetSideToClose === 'long' ? 'Long' : 'Short'} روی ${resolved.symbol} در BingX یافت نشد (قبلاً بسته شده است).`,
      };
    }

    const closeQty =
      formatByPrecision(matching.availableQty || matching.absQty, qtyPrecision, qtyStep) ||
      trimZeros(String(matching.absQty));
    const closeApiSide: 'BUY' | 'SELL' = matching.side === 'short' ? 'BUY' : 'SELL';
    const closePosSide: 'LONG' | 'SHORT' = matching.side === 'short' ? 'SHORT' : 'LONG';
    const formattedPrice = orderType === 'limit' ? formatByPrecision(targetPrice, pricePrecision) : undefined;

    const closeRes = await placeBingxOrderWithAutoMode({
      side: closeApiSide,
      posSide: closePosSide,
      type: orderType === 'limit' ? 'LIMIT' : 'MARKET',
      quantity: closeQty,
      price: formattedPrice,
      isClose: true,
    });

    if (!closeRes.ok) {
      return {
        ok: false,
        status: closeRes.httpStatus,
        error: translateBingxErrorFa(closeRes.code, closeRes.msg),
      };
    }

    livePositionsCache.delete(input.ownerHash);
    const orderObj = (closeRes.data && typeof closeRes.data === 'object' && 'order' in closeRes.data
      ? (closeRes.data as { order?: Record<string, unknown> }).order
      : closeRes.data) as Record<string, unknown> | undefined;
    const orderId = String(orderObj?.orderIdStr ?? orderObj?.orderId ?? orderObj?.orderID ?? '');
    let fillPx = parseFiniteNum(orderObj?.avgPrice ?? orderObj?.price);
    let fillQty = parseFiniteNum(orderObj?.executedQty ?? orderObj?.quantity);
    let rawProfit = orderObj?.profit !== undefined ? Number(orderObj.profit) : NaN;
    let rawFee = Math.abs(parseFiniteNum(orderObj?.commission));
    if (fillPx <= 0 && orderId && orderType === 'market') {
      const ordLookup = await callBingxPrivate<Record<string, unknown>>(
        'GET',
        '/openApi/swap/v2/trade/order',
        apiKey,
        apiSecret,
        { symbol: resolved.symbol, orderId }
      ).catch(() => null);
      if (ordLookup?.ok && ordLookup.data && typeof ordLookup.data === 'object') {
        const looked = ('order' in ordLookup.data
          ? (ordLookup.data as { order?: Record<string, unknown> }).order
          : ordLookup.data) as Record<string, unknown> | undefined;
        fillPx = parseFiniteNum(looked?.avgPrice ?? looked?.price) || fillPx;
        fillQty = parseFiniteNum(looked?.executedQty) || fillQty;
        if (!Number.isFinite(rawProfit) && looked?.profit !== undefined) rawProfit = Number(looked.profit);
        if (rawFee <= 0) rawFee = Math.abs(parseFiniteNum(looked?.commission));
      }
    }
    const executedPrice = fillPx > 0 ? fillPx : targetPrice;
    const filledQty = fillQty > 0 ? fillQty : Number(closeQty) || matching.absQty;
    const effLev = matching.leverage || safeLeverage;
    const notionalUsd = filledQty > 0 && executedPrice > 0 ? filledQty * executedPrice : undefined;
    const marginUsd = notionalUsd && effLev > 0 ? notionalUsd / effLev : matching.marginUsd || undefined;
    const realizedPnlUsd = Number.isFinite(rawProfit)
      ? rawProfit
      : matching.entryPrice > 0 && executedPrice > 0 && filledQty > 0
        ? (matching.side === 'long' ? executedPrice - matching.entryPrice : matching.entryPrice - executedPrice) * filledQty
        : undefined;

    return {
      ok: true,
      status: 200,
      orderId,
      executedPrice: executedPrice > 0 ? executedPrice : undefined,
      filledQty: filledQty > 0 ? filledQty : undefined,
      notionalUsd,
      marginUsd,
      leverage: effLev,
      realizedPnlUsd,
      feeUsd: rawFee > 0 ? rawFee : undefined,
      priceSource: fillPx > 0 ? 'exchange_fill' : 'estimated',
      summaryFa: `پوزیشن ${matching.side === 'long' ? 'Long' : 'Short'} روی ${resolved.symbol} در فیوچرز BingX بسته شد (${closeQty} ${resolved.base}${orderId ? ` · #${orderId}` : ''})`,
    };
  }

  // Opening a new position
  const baseQty = orderSizeUnit === 'usdt' ? (rawOrderSize * safeLeverage) / targetPrice : rawOrderSize;
  const formattedQty = formatByPrecision(baseQty, qtyPrecision, qtyStep);
  const numericQty = Number(formattedQty);

  if (!Number.isFinite(numericQty) || numericQty <= 0 || numericQty < minQty) {
    return {
      ok: false,
      status: 400,
      error: `حجم محاسبه‌شده (${formattedQty || '0'} ${resolved.base}) کمتر از حداقل مجاز ${resolved.symbol} در فیوچرز BingX (${minQty} ${resolved.base}) است.`,
    };
  }
  if (spec && spec.minUsdt > 0 && numericQty * targetPrice < spec.minUsdt * 0.99) {
    return {
      ok: false,
      status: 400,
      error: `ارزش پوزیشن (${(numericQty * targetPrice).toFixed(2)} USDT) کمتر از حداقل مجاز ${resolved.symbol} در BingX (${spec.minUsdt} USDT) است.`,
    };
  }

  const incomingDir: 'long' | 'short' = input.action === 'buy' ? 'long' : 'short';
  const oppositeDir: 'long' | 'short' = incomingDir === 'long' ? 'short' : 'long';
  let reversedOppositeNote = '';
  let reversedClose: BingxOrderExecutionResult['reversedClose'];

  // Close opposite open position first so strategy reversals flip cleanly in Hedge Mode
  const oppositePos = symbolPositions.find((p) => p.side === oppositeDir);
  if (oppositePos && oppositePos.absQty > 0) {
    const oppQty =
      formatByPrecision(oppositePos.availableQty || oppositePos.absQty, qtyPrecision, qtyStep) ||
      trimZeros(String(oppositePos.absQty));
    const oppCloseRes = await placeBingxOrderWithAutoMode({
      side: oppositeDir === 'long' ? 'SELL' : 'BUY',
      posSide: oppositeDir === 'long' ? 'LONG' : 'SHORT',
      type: 'MARKET',
      quantity: oppQty,
      isClose: true,
    }).catch(() => null);
    if (oppCloseRes?.ok) {
      reversedOppositeNote = ` (پوزیشن ${oppositeDir === 'long' ? 'Long' : 'Short'} قبلی بسته شد)`;
      const oppOrderObj = (oppCloseRes.data && typeof oppCloseRes.data === 'object' && 'order' in oppCloseRes.data
        ? (oppCloseRes.data as { order?: Record<string, unknown> }).order
        : oppCloseRes.data) as Record<string, unknown> | undefined;
      const oppFillPx = parseFiniteNum(oppOrderObj?.avgPrice ?? oppOrderObj?.price);
      const oppExecQty = parseFiniteNum(oppOrderObj?.executedQty) || oppositePos.absQty;
      const oppProfit = oppOrderObj?.profit !== undefined ? Number(oppOrderObj.profit) : NaN;
      const oppFee = Math.abs(parseFiniteNum(oppOrderObj?.commission));
      const resolvedOppExit = oppFillPx > 0 ? oppFillPx : targetPrice;
      reversedClose = {
        direction: oppositeDir,
        entryPrice: oppositePos.entryPrice > 0 ? oppositePos.entryPrice : undefined,
        exitPrice: resolvedOppExit > 0 ? resolvedOppExit : undefined,
        quantity: oppExecQty > 0 ? oppExecQty : undefined,
        leverage: oppositePos.leverage || safeLeverage,
        realizedPnlUsd: Number.isFinite(oppProfit)
          ? oppProfit
          : oppositePos.entryPrice > 0 && resolvedOppExit > 0 && oppExecQty > 0
            ? (oppositeDir === 'long' ? resolvedOppExit - oppositePos.entryPrice : oppositePos.entryPrice - resolvedOppExit) * oppExecQty
            : undefined,
        feeUsd: oppFee > 0 ? oppFee : undefined,
        priceSource: oppFillPx > 0 ? 'exchange_fill' : 'estimated',
      };
    }
  }

  // Sync margin type (ISOLATED / CROSSED) & leverage best-effort before opening
  await callBingxPrivate('POST', '/openApi/swap/v2/trade/marginType', apiKey, apiSecret, {
    symbol: resolved.symbol,
    marginType: marginMode === 'cross' ? 'CROSSED' : 'ISOLATED',
  }).catch(() => null);

  const levSide = dualSide ? (incomingDir === 'long' ? 'LONG' : 'SHORT') : 'BOTH';
  const levRes = await callBingxPrivate('POST', '/openApi/swap/v2/trade/leverage', apiKey, apiSecret, {
    symbol: resolved.symbol,
    side: levSide,
    leverage: safeLeverage,
  }).catch(() => null);

  if (levRes && !levRes.ok && levSide !== 'BOTH' && levRes.msg.toLowerCase().includes('side')) {
    await callBingxPrivate('POST', '/openApi/swap/v2/trade/leverage', apiKey, apiSecret, {
      symbol: resolved.symbol,
      side: 'BOTH',
      leverage: safeLeverage,
    }).catch(() => null);
  }

  const formattedPrice = orderType === 'limit' ? formatByPrecision(targetPrice, pricePrecision) : undefined;
  const openRes = await placeBingxOrderWithAutoMode({
    side: incomingDir === 'long' ? 'BUY' : 'SELL',
    posSide: incomingDir === 'long' ? 'LONG' : 'SHORT',
    type: orderType === 'limit' ? 'LIMIT' : 'MARKET',
    quantity: formattedQty,
    price: formattedPrice,
    isClose: false,
  });

  if (!openRes.ok) {
    return {
      ok: false,
      status: openRes.httpStatus,
      error: translateBingxErrorFa(openRes.code, openRes.msg),
    };
  }

  livePositionsCache.delete(input.ownerHash);
  const orderObj = (openRes.data && typeof openRes.data === 'object' && 'order' in openRes.data
    ? (openRes.data as { order?: Record<string, unknown> }).order
    : openRes.data) as Record<string, unknown> | undefined;
  const orderId = String(orderObj?.orderIdStr ?? orderObj?.orderId ?? orderObj?.orderID ?? '');
  let openFillPx = parseFiniteNum(orderObj?.avgPrice ?? orderObj?.price);
  let openFillQty = parseFiniteNum(orderObj?.executedQty ?? orderObj?.quantity);
  let openFee = Math.abs(parseFiniteNum(orderObj?.commission));
  if (openFillPx <= 0 && orderId && orderType === 'market') {
    const ordLookup = await callBingxPrivate<Record<string, unknown>>(
      'GET',
      '/openApi/swap/v2/trade/order',
      apiKey,
      apiSecret,
      { symbol: resolved.symbol, orderId }
    ).catch(() => null);
    if (ordLookup?.ok && ordLookup.data && typeof ordLookup.data === 'object') {
      const looked = ('order' in ordLookup.data
        ? (ordLookup.data as { order?: Record<string, unknown> }).order
        : ordLookup.data) as Record<string, unknown> | undefined;
      openFillPx = parseFiniteNum(looked?.avgPrice ?? looked?.price) || openFillPx;
      openFillQty = parseFiniteNum(looked?.executedQty) || openFillQty;
      if (openFee <= 0) openFee = Math.abs(parseFiniteNum(looked?.commission));
    }
  }
  const executedPrice = openFillPx > 0 ? openFillPx : orderType === 'limit' ? Number(formattedPrice) || targetPrice : targetPrice;
  const filledQty = openFillQty > 0 ? openFillQty : numericQty;
  const notionalUsd = filledQty > 0 && executedPrice > 0 ? filledQty * executedPrice : undefined;
  const marginUsd = notionalUsd && safeLeverage > 0 ? notionalUsd / safeLeverage : undefined;
  const dirLabel = incomingDir === 'long' ? 'Long (خرید)' : 'Short (فروش)';

  return {
    ok: true,
    status: 200,
    orderId,
    executedPrice: executedPrice > 0 ? executedPrice : undefined,
    filledQty: filledQty > 0 ? filledQty : undefined,
    notionalUsd,
    marginUsd,
    leverage: safeLeverage,
    feeUsd: openFee > 0 ? openFee : undefined,
    priceSource: openFillPx > 0 ? 'exchange_fill' : 'estimated',
    reversedClose,
    summaryFa: `سفارش ${dirLabel} ${orderType === 'limit' ? 'Limit' : 'Market'} روی ${resolved.symbol} در فیوچرز BingX ثبت شد (${formattedQty} ${resolved.base} · اهرم ${safeLeverage}x${orderId ? ` · #${orderId}` : ''})${reversedOppositeNote}`,
  };
}

export async function cancelBingxOrder(params: {
  ownerHash: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<BingxOrderExecutionResult> {
  const creds = getDecryptedCredentials(params.ownerHash);
  if (!creds) {
    return { ok: false, status: 400, error: 'کلیدهای API صرافی BingX ثبت نشده‌اند.' };
  }
  const cleanOrderId = String(params.orderId || '').trim();
  if (!cleanOrderId || !/^[a-zA-Z0-9_-]{1,64}$/.test(cleanOrderId)) {
    return { ok: false, status: 400, error: 'شناسه سفارش معتبر نیست.' };
  }

  const resolved = await resolveBingxContract(params.symbol, params.pairLabel);
  let res = await callBingxPrivate(
    'DELETE',
    '/openApi/swap/v2/trade/order',
    creds.apiKey,
    creds.apiSecret,
    {
      symbol: resolved.symbol,
      orderId: cleanOrderId,
    }
  );

  // If BingX reports "order not exist" (109400), verify against live openOrders:
  // 1) handle any pre-fix JS-rounded 19-digit orderId by matching its 13-digit prefix,
  // 2) or confirm the order was already filled/cancelled on BingX so the UI clears cleanly.
  if (!res.ok && (res.code === 109400 || res.msg.toLowerCase().includes('not exist'))) {
    const openRes = await callBingxPrivate<{ orders?: Array<Record<string, unknown>> }>(
      'GET',
      '/openApi/swap/v2/trade/openOrders',
      creds.apiKey,
      creds.apiSecret,
      { symbol: resolved.symbol }
    );
    if (openRes.ok && openRes.data) {
      const rawOrders = Array.isArray(openRes.data)
        ? openRes.data
        : Array.isArray((openRes.data as Record<string, unknown>).orders)
          ? ((openRes.data as Record<string, unknown>).orders as Array<Record<string, unknown>>)
          : [];
      const prefix = cleanOrderId.length >= 15 ? cleanOrderId.slice(0, 13) : '';
      const matched = rawOrders.find((o) => {
        const oid = String(o.orderIdStr ?? o.orderId ?? o.orderID ?? '').trim();
        return oid === cleanOrderId || (prefix && oid.startsWith(prefix));
      });
      if (matched) {
        const exactId = String(matched.orderIdStr ?? matched.orderId ?? matched.orderID ?? '').trim();
        if (exactId && exactId !== cleanOrderId) {
          res = await callBingxPrivate(
            'DELETE',
            '/openApi/swap/v2/trade/order',
            creds.apiKey,
            creds.apiSecret,
            {
              symbol: resolved.symbol,
              orderId: exactId,
            }
          );
          if (res.ok) {
            livePositionsCache.delete(params.ownerHash);
            return {
              ok: true,
              status: 200,
              orderId: exactId,
              summaryFa: `سفارش #${exactId} روی ${resolved.symbol} در فیوچرز BingX لغو شد.`,
            };
          }
        }
      } else {
        livePositionsCache.delete(params.ownerHash);
        return {
          ok: true,
          status: 200,
          alreadyClosed: true,
          orderId: cleanOrderId,
          summaryFa: `سفارش روی ${resolved.symbol} قبلاً در BingX لغو یا اجرا شده است.`,
        };
      }
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: translateBingxErrorFa(res.code, res.msg),
    };
  }

  livePositionsCache.delete(params.ownerHash);
  return {
    ok: true,
    status: 200,
    orderId: cleanOrderId,
    summaryFa: `سفارش #${cleanOrderId} روی ${resolved.symbol} در فیوچرز BingX لغو شد.`,
  };
}

export function registerBingxRoutes(app: Express, cacheDir: string): void {
  loadStore(cacheDir);

  // GET /api/bingx/status
  app.get('/api/bingx/status', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkPollRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است؛ لطفاً چند ثانیه بعد تلاش کنید.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    const serverIp = await getServerOutboundIp().catch(() => null);
    const rec = findRecord(ownerHash);
    return res.json({
      ok: true,
      status: toPublicStatus(rec, serverIp),
    });
  });

  // POST /api/bingx/credentials
  app.post('/api/bingx/credentials', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است؛ لطفاً چند ثانیه بعد تلاش کنید.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash || !activeEncKey) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const rawSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';
    const orderSizeUnit = normalizeSizeUnit(body.orderSizeUnit);
    const leverage = clampLeverage(body.leverage);
    const marginMode = normalizeMarginMode(body.marginMode);

    const existing = findRecord(ownerHash);

    if ((rawKey && !rawSecret) || (!rawKey && rawSecret)) {
      return res.status(400).json({
        ok: false,
        error: 'برای تغییر کلیدهای BingX باید هر دو فیلد API Key و Secret Key را هم‌زمان وارد کنید.',
      });
    }
    if (!existing && (!rawKey || !rawSecret)) {
      return res.status(400).json({
        ok: false,
        error: 'لطفاً هر دو فیلد API Key و Secret Key صرافی BingX را وارد کنید.',
      });
    }
    if (rawKey && (rawKey.length < 8 || rawKey.length > 256 || /\s/.test(rawKey))) {
      return res.status(400).json({ ok: false, error: 'فرمت API Key معتبر نیست (بدون فاصله اضافی وارد کنید).' });
    }
    if (rawSecret && (rawSecret.length < 8 || rawSecret.length > 256 || /\s/.test(rawSecret))) {
      return res.status(400).json({ ok: false, error: 'فرمت Secret Key معتبر نیست (بدون فاصله اضافی وارد کنید).' });
    }

    const nextRecord: BingxCredentialRecord = {
      ownerHash,
      apiKeyEnc: rawKey ? encryptSecret(rawKey, activeEncKey) : existing!.apiKeyEnc,
      apiSecretEnc: rawSecret ? encryptSecret(rawSecret, activeEncKey) : existing!.apiSecretEnc,
      apiKeyMasked: rawKey ? maskApiKey(rawKey) : existing!.apiKeyMasked,
      orderSizeUnit,
      leverage,
      marginMode,
      updatedAt: Date.now(),
    };

    const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
    if (idx >= 0) {
      cachedRecords[idx] = nextRecord;
    } else {
      cachedRecords.push(nextRecord);
    }
    persistStore();
    livePositionsCache.delete(ownerHash);
    dualSideCache.delete(ownerHash);

    const serverIp = await getServerOutboundIp().catch(() => null);
    return res.json({
      ok: true,
      status: toPublicStatus(nextRecord, serverIp),
    });
  });

  // DELETE /api/bingx/credentials
  app.delete('/api/bingx/credentials', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    cachedRecords = cachedRecords.filter((r) => r.ownerHash !== ownerHash);
    persistStore();
    livePositionsCache.delete(ownerHash);
    dualSideCache.delete(ownerHash);
    return res.json({ ok: true });
  });

  // POST /api/bingx/test
  app.post('/api/bingx/test', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است؛ لطفاً چند ثانیه بعد تلاش کنید.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const rawSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';

    if ((rawKey && !rawSecret) || (!rawKey && rawSecret)) {
      return res.status(400).json({
        ok: false,
        error: 'برای تست کلید جدید باید هر دو فیلد API Key و Secret Key را وارد کنید.',
      });
    }
    if (rawKey && (rawKey.length < 8 || rawKey.length > 256 || /\s/.test(rawKey))) {
      return res.status(400).json({ ok: false, error: 'فرمت API Key معتبر نیست.' });
    }
    if (rawSecret && (rawSecret.length < 8 || rawSecret.length > 256 || /\s/.test(rawSecret))) {
      return res.status(400).json({ ok: false, error: 'فرمت Secret Key معتبر نیست.' });
    }

    let apiKey = rawKey;
    let apiSecret = rawSecret;
    if (!apiKey || !apiSecret) {
      const saved = getDecryptedCredentials(ownerHash);
      if (!saved) {
        return res.status(400).json({
          ok: false,
          error: 'ابتدا API Key و Secret Key صرافی BingX را وارد یا ذخیره کنید.',
        });
      }
      apiKey = saved.apiKey;
      apiSecret = saved.apiSecret;
    }

    const result = await testBingxConnection({ apiKey, apiSecret, ownerHash });
    return res.status(result.ok ? 200 : result.statusCode || 400).json(result);
  });

  // GET /api/bingx/positions
  app.get('/api/bingx/positions', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkPollRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌های مانیتور زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const data = await fetchBingxLivePositionsForOwner(ownerHash, { forceFresh });
    return res.status(data.ok ? 200 : 502).json(data);
  });

  // POST /api/bingx/trade/order
  app.post('/api/bingx/trade/order', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌های معامله زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = String(body.action || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
    const orderType = normalizeExchangeOrderType(body.orderType);
    const pairLabel = typeof body.pairLabel === 'string' ? body.pairLabel.trim() : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim() : undefined;
    const price = Number(body.price);
    const orderSize = body.orderSize !== undefined ? String(body.orderSize) : '10';
    const isExit = Boolean(body.isExit);
    const closedDirection =
      body.closedDirection === 'long' || body.closedDirection === 'short'
        ? body.closedDirection
        : undefined;

    const result = await executeBingxOrder({
      ownerHash,
      pairLabel,
      symbol,
      action,
      orderType,
      price,
      orderSize,
      orderSizeUnitOverride: body.orderSizeUnit ? normalizeSizeUnit(body.orderSizeUnit) : undefined,
      leverageOverride: body.leverage !== undefined ? clampLeverage(body.leverage) : undefined,
      marginModeOverride: body.marginMode ? normalizeMarginMode(body.marginMode) : undefined,
      isExit,
      closedDirection,
    });

    return res.status(result.ok ? 200 : result.status || 400).json(result);
  });

  // POST /api/bingx/trade/cancel
  app.post('/api/bingx/trade/cancel', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await cancelBingxOrder({
      ownerHash,
      pairLabel: typeof body.pairLabel === 'string' ? body.pairLabel.trim() : '',
      symbol: typeof body.symbol === 'string' ? body.symbol.trim() : undefined,
      orderId: typeof body.orderId === 'string' ? body.orderId.trim() : String(body.orderId ?? ''),
    });
    return res.status(result.ok ? 200 : result.status || 400).json(result);
  });
}
