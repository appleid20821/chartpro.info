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
import { getApiBaseUrl } from './apiRegistry.ts';
import { tabdealHttpRequest } from './iranProxy.ts';
import { getServerOutboundIp, readAlertOwnerHash } from './lbankApi.ts';
import { normalizeTabdealFuturesSymbol } from './tabdealFuturesFeed.ts';

export type TabdealOrderSizeUnit = 'usdt' | 'base';
export type TabdealMarginMode = 'isolated' | 'cross';

export interface TabdealCredentialRecord {
  ownerHash: string;
  apiKeyEnc: string;
  apiSecretEnc: string;
  apiKeyMasked: string;
  orderSizeUnit: TabdealOrderSizeUnit;
  leverage: number;
  marginMode: TabdealMarginMode;
  updatedAt: number;
}

interface TabdealStoreFile {
  version: 1;
  records: TabdealCredentialRecord[];
}

export interface TabdealPublicStatus {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: 'futures';
  orderSizeUnit: TabdealOrderSizeUnit;
  leverage: number;
  marginMode: TabdealMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface TabdealWalletAssetBalance {
  asset: string;
  available: number;
  total: number;
}

export interface TabdealOtherWalletSummary {
  wallet: 'spot' | 'funding' | 'isolated_margin';
  labelFa: string;
  assets: TabdealWalletAssetBalance[];
}

export interface TabdealTestResult {
  ok: boolean;
  marketMode: 'futures';
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  openPositionsCount?: number;
  canTrade?: boolean;
  futuresAssets?: TabdealWalletAssetBalance[];
  otherWallets?: TabdealOtherWalletSummary[];
  summaryFa: string;
  error?: string;
}

export interface TabdealOrderExecutionInput {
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
  marginModeOverride?: TabdealMarginMode;
  orderSizeUnitOverride?: TabdealOrderSizeUnit;
  credentialOverride?: {
    apiKey: string;
    apiSecret: string;
    orderSizeUnit: TabdealOrderSizeUnit;
    leverage: number;
    marginMode: TabdealMarginMode;
  };
}

export interface TabdealOrderExecutionResult {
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

export interface TabdealLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: TabdealMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface TabdealLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: TabdealMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface TabdealLivePositionsResponse {
  ok: boolean;
  configured: boolean;
  positions: TabdealLivePositionSnapshot[];
  openOrders: TabdealLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

interface TabdealFuturesSymbolSpec {
  symbol: string;
  rawSymbol: string;
  qtyStep: number;
  qtyDecimals: number;
  minQty: number;
  priceTick: number;
  priceDecimals: number;
  fetchedAt: number;
}

const TABDEAL_FAPI_DEFAULT = 'https://api1.tabdeal.org';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const POLL_RATE_MAX_PER_MIN = 240;

const rateBuckets = new Map<string, number[]>();
const pollRateBuckets = new Map<string, number[]>();
const specCache = new Map<string, TabdealFuturesSymbolSpec>();
const livePositionsCache = new Map<string, { fetchedAt: number; payload: TabdealLivePositionsResponse }>();
const livePositionsInFlight = new Map<string, Promise<TabdealLivePositionsResponse>>();

let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedRecords: TabdealCredentialRecord[] = [];

function getTabdealBaseUrl(): string {
  return (getApiBaseUrl('tabdeal') || TABDEAL_FAPI_DEFAULT).replace(/\/+$/, '');
}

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
  const fresh = prev.filter((t) => now - t < RATE_WINDOW_MS);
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
  return path.join(activeCacheDir, 'tabdeal-credentials.enc.json');
}

function loadStoreFromDisk(): void {
  if (!activeCacheDir) return;
  const storePath = getStorePath();
  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<TabdealStoreFile>;
      if (Array.isArray(parsed.records)) {
        cachedRecords = parsed.records.filter(
          (r): r is TabdealCredentialRecord =>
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
    const payload: TabdealStoreFile = {
      version: 1,
      records: cachedRecords.slice(0, 200),
    };
    writeJsonAtomic(getStorePath(), payload);
  } catch {
    // ignore disk errors
  }
}

export function hasTabdealCredentials(ownerHash: string | null | undefined): boolean {
  if (!ownerHash) return false;
  return cachedRecords.some((r) => r.ownerHash === ownerHash);
}

export function getTabdealAccountTradingConfig(ownerHash: string | null | undefined): {
  marketMode: 'futures';
  leverage: number;
  orderSizeUnit: TabdealOrderSizeUnit;
} | null {
  if (!ownerHash) return null;
  const rec = cachedRecords.find((r) => r.ownerHash === ownerHash);
  if (!rec) return null;
  return {
    marketMode: 'futures',
    leverage: Math.max(1, Math.min(125, Math.round(rec.leverage || 10))),
    orderSizeUnit: rec.orderSizeUnit,
  };
}

function getDecryptedCredentials(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  record: TabdealCredentialRecord;
} | null {
  if (!activeEncKey) return null;
  const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
  if (!record) return null;
  const apiKey = decryptSecret(record.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(record.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, record };
}

export function getDecryptedTabdealLegacyRecord(ownerHash: string): {
  apiKey: string;
  apiSecret: string;
  orderSizeUnit: TabdealOrderSizeUnit;
  leverage: number;
  marginMode: TabdealMarginMode;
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

export function setTabdealActiveCredentialsFromProfile(
  ownerHash: string,
  params: {
    apiKey: string;
    apiSecret: string;
    orderSizeUnit: TabdealOrderSizeUnit;
    leverage: number;
    marginMode: TabdealMarginMode;
  }
): void {
  if (!ownerHash || !activeEncKey) return;
  const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
  const next: TabdealCredentialRecord = {
    ownerHash,
    apiKeyEnc: encryptSecret(params.apiKey, activeEncKey),
    apiSecretEnc: encryptSecret(params.apiSecret, activeEncKey),
    apiKeyMasked: maskApiKey(params.apiKey),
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

function resolveTabdealSymbol(
  pairLabel: string,
  rawSymbol?: string,
  symbolOverride?: string
): { base: string; quote: string; symbol: string; underscoreSymbol: string } {
  const candidates = [symbolOverride, rawSymbol, pairLabel];
  for (const cand of candidates) {
    if (!cand || !String(cand).trim()) continue;
    const norm = normalizeTabdealFuturesSymbol(String(cand));
    if (norm) {
      for (const q of ['USDT', 'IRT', 'TMN', 'USDC', 'USD']) {
        if (norm.endsWith(q) && norm.length > q.length) {
          const base = norm.slice(0, -q.length);
          return { base, quote: q, symbol: norm, underscoreSymbol: `${base}_${q}` };
        }
      }
      return { base: norm, quote: 'USDT', symbol: `${norm}USDT`, underscoreSymbol: `${norm}_USDT` };
    }
  }
  return { base: 'BTC', quote: 'USDT', symbol: 'BTCUSDT', underscoreSymbol: 'BTC_USDT' };
}

function decimalsFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0 || step >= 1) return 0;
  const s = step.toExponential();
  if (s.includes('e-')) {
    const exp = Number(s.split('e-')[1]);
    return Number.isFinite(exp) ? Math.min(8, Math.max(0, exp)) : 3;
  }
  const str = String(step);
  const dot = str.indexOf('.');
  return dot >= 0 ? Math.min(8, str.length - dot - 1) : 0;
}

function trimZeros(val: string): string {
  if (!val.includes('.')) return val;
  return val.replace(/\.?0+$/, '');
}

function formatPriceByTick(price: number, tick: number, decimals: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  const safeTick = Number.isFinite(tick) && tick > 0 ? tick : Math.pow(10, -decimals);
  const rounded = Math.round(price / safeTick) * safeTick;
  return trimZeros(rounded.toFixed(Math.max(0, Math.min(8, decimals))));
}

function formatQtyByStep(qty: number, step: number, decimals: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  const safeStep = Number.isFinite(step) && step > 0 ? step : Math.pow(10, -decimals);
  const floored = Math.floor((qty + 1e-12) / safeStep) * safeStep;
  return trimZeros(floored.toFixed(Math.max(0, Math.min(8, decimals))));
}

function translateTabdealErrorFa(code: number | string | undefined, rawMsg: string | undefined): string {
  const numCode = Number(code);
  const msg = String(rawMsg || '').trim();
  const msgLower = msg.toLowerCase();

  if (numCode === -1022 || numCode === 1103 || msgLower.includes('signature for this request is not valid') || msgLower.includes('invalid signature')) {
    return `امضای HMAC-SHA256 توسط صرافی تبدیل رد شد (کد ${code ?? 1103}). لطفاً API Secret را بدون فاصله اضافه بررسی و دوباره ذخیره کنید.`;
  }
  if (numCode === -1021 || numCode === 1101 || numCode === 1102 || msgLower.includes('timestamp for this request is outside of the recvwindow')) {
    return `اختلاف زمان سرور با صرافی تبدیل رخ داد (کد ${code ?? 1101}). لطفاً مجدداً تلاش کنید.`;
  }
  if (
    numCode === -2015 ||
    numCode === -2014 ||
    numCode === 1100 ||
    numCode === 401 ||
    numCode === 403 ||
    msgLower.includes('api-key') ||
    msgLower.includes('permission') ||
    msgLower.includes('access denied')
  ) {
    return `دسترسی کلید API توسط صرافی تبدیل رد شد (کد ${code ?? 401}${msg ? `: ${msg}` : ''}). لطفاً مطمئن شوید دسترسی «معامله / اهرم پیشرفته» روی کلید فعال است و در صورت محدودیت IP در تنظیمات کلید، آی‌پی سرور را مجاز کرده‌اید.`;
  }
  if (numCode === -2019 || numCode === -2018 || msgLower.includes('margin is insufficient') || msgLower.includes('insufficient') || msgLower.includes('balance')) {
    return `موجودی کیف پول فیوچرز صرافی تبدیل برای این سفارش کافی نیست (کد ${code}${msg ? `: ${msg}` : ''}).`;
  }
  if (numCode === 1207 || msgLower.includes('futures not active')) {
    return `معاملات «اهرم حرفه‌ای (فیوچرز)» روی حساب تبدیل شما هنوز فعال نشده است (کد ${code ?? 1207}${msg ? `: ${msg}` : ''}). لطفاً در پنل تبدیل ابتدا بخش اهرم حرفه‌ای را فعال کنید.`;
  }
  if (numCode === -1121 || numCode === 1206 || numCode === 1208 || msgLower.includes('invalid symbol')) {
    return `نماد معاملاتی در فیوچرز صرافی تبدیل پشتیبانی نمی‌شود یا اشتباه است (کد ${code ?? -1121}${msg ? `: ${msg}` : ''}).`;
  }
  if (numCode === -4164 || numCode === -1013 || msgLower.includes('notional') || msgLower.includes('lot_size') || msgLower.includes('min')) {
    return `حجم سفارش کمتر از حداقل مجاز صرافی تبدیل است (کد ${code}${msg ? `: ${msg}` : ''}). حجم سفارش یا اهرم را افزایش دهید.`;
  }
  if (numCode === -2022 || msgLower.includes('reduceonly order is rejected')) {
    return `در صرافی تبدیل پوزیشن بازی برای بستن در این نماد یافت نشد (کد ${code ?? -2022}).`;
  }

  return msg
    ? `خطای صرافی تبدیل${code !== undefined && code !== '' ? ` (کد ${code})` : ''}: ${msg}`
    : `صرافی تبدیل درخواست را رد کرد${code !== undefined && code !== '' ? ` (کد ${code})` : ''}.`;
}

async function callTabdealFapiPrivate(
  method: 'GET' | 'POST' | 'DELETE',
  endpointPath: string,
  apiKey: string,
  apiSecret: string,
  params: Record<string, string | number | boolean | undefined> = {}
): Promise<{ ok: boolean; httpStatus: number; data?: unknown; errorFa?: string; rawCode?: number | string; rawMsg?: string }> {
  const entries = Object.entries({
    ...params,
    recvWindow: '10000',
    timestamp: String(Date.now()),
  }).filter(([, v]) => v !== undefined && v !== '');

  const query = entries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');
  const signedPayload = `${query}&signature=${signature}`;
  // Per official Tabdeal API (tabdeal-python Client): GET and DELETE pass signed params in the query string,
  // while POST passes signed params as an application/x-www-form-urlencoded request body (otherwise Tabdeal returns code 1100).
  const isFormBodyMethod = method === 'POST';
  const targetUrl = isFormBodyMethod
    ? `${getTabdealBaseUrl()}${endpointPath}`
    : `${getTabdealBaseUrl()}${endpointPath}?${signedPayload}`;

  try {
    const res = await tabdealHttpRequest({
      url: targetUrl,
      method,
      timeoutMs: 9500,
      headers: {
        'X-MBX-APIKEY': apiKey,
        Accept: 'application/json',
        ...(isFormBodyMethod ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: isFormBodyMethod ? signedPayload : undefined,
    });
    const rawText = (res.text || '').trim();
    let parsed: unknown = undefined;
    if (rawText.startsWith('{') || rawText.startsWith('[')) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // leave undefined
      }
    }

    if (res.ok) {
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.code === 'number' && obj.code < 0) {
          const msg = typeof obj.msg === 'string' ? obj.msg : typeof obj.message === 'string' ? obj.message : '';
          return {
            ok: false,
            httpStatus: res.status,
            data: parsed,
            rawCode: obj.code,
            rawMsg: msg,
            errorFa: translateTabdealErrorFa(obj.code, msg),
          };
        }
      }
      return { ok: true, httpStatus: res.status, data: parsed ?? {} };
    }

    const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    const errCode = (obj.code as number | string | undefined) ?? res.status;
    const isHtmlResponse = /^\s*(<!doctype|<html|<head|<body)/i.test(rawText);
    const errMsg =
      typeof obj.msg === 'string'
        ? obj.msg
        : typeof obj.message === 'string'
          ? obj.message
          : typeof obj.detail === 'string'
            ? obj.detail
            : isHtmlResponse
              ? res.status === 404
                ? `مسیر API (${endpointPath}) یافت نشد.`
                : `پاسخ غیرJSON از سرور تبدیل (HTTP ${res.status}).`
              : rawText.slice(0, 180);

    if (method !== 'GET') {
      console.log(
        `[Tabdeal] ${method} ${endpointPath} symbol=${String(params.symbol ?? '-')} status=${res.status} code=${String(errCode)} msg="${errMsg.slice(0, 140)}"`
      );
    }

    return {
      ok: false,
      httpStatus: res.status,
      data: parsed,
      rawCode: errCode,
      rawMsg: errMsg,
      errorFa: translateTabdealErrorFa(errCode, errMsg),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    return {
      ok: false,
      httpStatus: 0,
      errorFa: detail
        ? `عدم دسترسی به صرافی تبدیل (${detail}).`
        : 'عدم دسترسی به سرور فیوچرز صرافی تبدیل (Timeout یا محدودیت شبکه).',
    };
  }
}

async function callTabdealFapiWithFallback(
  method: 'GET' | 'POST' | 'DELETE',
  endpointPaths: string[],
  apiKey: string,
  apiSecret: string,
  params: Record<string, string | number | boolean | undefined> = {},
  alternateSymbol?: string
): Promise<{ ok: boolean; httpStatus: number; data?: unknown; errorFa?: string; rawCode?: number | string; rawMsg?: string }> {
  let lastRes: { ok: boolean; httpStatus: number; data?: unknown; errorFa?: string; rawCode?: number | string; rawMsg?: string } = {
    ok: false,
    httpStatus: 404,
    errorFa: 'مسیر API صرافی تبدیل یافت نشد.',
  };

  for (const endpointPath of endpointPaths) {
    const res = await callTabdealFapiPrivate(method, endpointPath, apiKey, apiSecret, params);
    lastRes = res;
    if (res.ok) return res;

    // Retry with alternate symbol format ONLY when Tabdeal explicitly reports an invalid symbol/market error
    // (never on generic HTTP 400 errors like insufficient margin or invalid quantity, which would otherwise be masked by 1208).
    const codeNum = Number(res.rawCode);
    const rawMsgLower = (res.rawMsg || '').toLowerCase();
    const isSymbolErr =
      alternateSymbol &&
      typeof params.symbol === 'string' &&
      params.symbol !== alternateSymbol &&
      (codeNum === -1121 ||
        codeNum === 1206 ||
        codeNum === 1208 ||
        rawMsgLower.includes('invalid symbol') ||
        rawMsgLower.includes('market not found'));
    if (isSymbolErr) {
      const altRes = await callTabdealFapiPrivate(method, endpointPath, apiKey, apiSecret, {
        ...params,
        symbol: alternateSymbol,
      });
      if (altRes.ok) return altRes;
      // Only prefer altRes if it moved past the symbol error into a more specific validation error
      const altCode = Number(altRes.rawCode);
      if (altCode !== 1208 && altCode !== -1121 && altCode !== 1206) {
        lastRes = altRes;
      }
    }

    if (res.httpStatus !== 404) {
      return lastRes;
    }
  }

  return lastRes;
}

async function getTabdealFuturesSymbolSpec(symbol: string, alternateSymbol?: string): Promise<TabdealFuturesSymbolSpec> {
  const key = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cached = specCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) {
    return cached;
  }

  const fallback: TabdealFuturesSymbolSpec = {
    symbol: key,
    rawSymbol: alternateSymbol || key,
    qtyStep: 0.001,
    qtyDecimals: 3,
    minQty: 0.001,
    priceTick: 0.01,
    priceDecimals: 2,
    fetchedAt: Date.now(),
  };

  try {
    const res = await tabdealHttpRequest({
      url: `${getTabdealBaseUrl()}/r/fapi/v1/exchangeInfo`,
      method: 'GET',
      timeoutMs: 6500,
    });
    if (!res.ok) return fallback;

    const json = JSON.parse(res.text) as {
      symbols?: Array<{
        symbol?: string;
        pricePrecision?: number;
        quantityPrecision?: number;
        filters?: Array<{
          filterType?: string;
          stepSize?: string;
          minQty?: string;
          tickSize?: string;
        }>;
      }>;
    };
    const list = Array.isArray(json?.symbols) ? json.symbols : [];
    const now = Date.now();
    for (const item of list) {
      const rawSymbol = String(item.symbol || '').trim().toUpperCase();
      const sym = rawSymbol.replace(/[^A-Z0-9]/g, '');
      if (!sym) continue;
      const lot = item.filters?.find((f) => f.filterType === 'LOT_SIZE');
      const priceFilter = item.filters?.find((f) => f.filterType === 'PRICE_FILTER');
      const qtyStepNum = Number(lot?.stepSize);
      const qtyDecimals =
        Number.isFinite(qtyStepNum) && qtyStepNum > 0
          ? decimalsFromStep(qtyStepNum)
          : Number.isFinite(Number(item.quantityPrecision))
            ? Math.max(0, Math.min(8, Number(item.quantityPrecision)))
            : 3;
      const qtyStep = Number.isFinite(qtyStepNum) && qtyStepNum > 0 ? qtyStepNum : Math.pow(10, -qtyDecimals);
      const minQtyNum = Number(lot?.minQty);
      const minQty = Number.isFinite(minQtyNum) && minQtyNum > 0 ? minQtyNum : qtyStep;

      const priceTickNum = Number(priceFilter?.tickSize);
      const priceDecimals =
        Number.isFinite(priceTickNum) && priceTickNum > 0
          ? decimalsFromStep(priceTickNum)
          : Number.isFinite(Number(item.pricePrecision))
            ? Math.max(0, Math.min(8, Number(item.pricePrecision)))
            : 2;
      const priceTick =
        Number.isFinite(priceTickNum) && priceTickNum > 0 ? priceTickNum : Math.pow(10, -priceDecimals);

      specCache.set(sym, {
        symbol: sym,
        rawSymbol,
        qtyStep,
        qtyDecimals,
        minQty,
        priceTick,
        priceDecimals,
        fetchedAt: now,
      });
    }

    return specCache.get(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function pickFirstFiniteNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    if (!(key in obj)) continue;
    const val = parseFiniteNumber(obj[key]);
    if (val !== null) return val;
  }
  return null;
}

function pickMaxFiniteNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  let best: number | null = null;
  for (const key of keys) {
    if (!(key in obj)) continue;
    const val = parseFiniteNumber(obj[key]);
    if (val !== null && (best === null || val > best)) {
      best = val;
    }
  }
  return best;
}

function extractAssetRows(payload: unknown, depth = 0): Array<Record<string, unknown>> {
  if (!payload || depth > 3) return [];
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))
    );
  }
  if (typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;

  for (const wrapperKey of ['assets', 'balances', 'wallets', 'data', 'result', 'items', 'list']) {
    if (wrapperKey in obj && obj[wrapperKey] !== undefined && obj[wrapperKey] !== null) {
      const nested = extractAssetRows(obj[wrapperKey], depth + 1);
      if (nested.length > 0) return nested;
    }
  }

  // Single asset record (e.g. { asset: "USDT", walletBalance: "100" })
  if (
    typeof obj.asset === 'string' ||
    typeof obj.currency === 'string' ||
    typeof obj.coin === 'string' ||
    typeof obj.symbol === 'string'
  ) {
    return [obj];
  }

  // Dictionary map keyed by asset symbol (e.g. { USDT: { walletBalance: "100" }, IRT: { ... } })
  const mapped: Array<Record<string, unknown>> = [];
  for (const [k, v] of Object.entries(obj)) {
    if (!/^[A-Za-z0-9]{2,12}$/.test(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const rec = v as Record<string, unknown>;
      if (
        'walletBalance' in rec ||
        'availableBalance' in rec ||
        'balance' in rec ||
        'free' in rec ||
        'total' in rec ||
        'available' in rec ||
        'wallet_balance' in rec ||
        'available_balance' in rec
      ) {
        mapped.push({ asset: k.toUpperCase(), ...rec });
      }
    }
  }
  return mapped;
}

function parseTabdealAssetBalanceRow(row: Record<string, unknown>): TabdealWalletAssetBalance | null {
  const rawTicker = row.asset ?? row.currency ?? row.coin ?? row.currency_code ?? row.symbol ?? row.name;
  const asset = typeof rawTicker === 'string' ? rawTicker.trim().toUpperCase() : '';
  if (!asset || asset.length > 16) return null;

  const avail = pickFirstFiniteNumber(row, [
    'availableBalance',
    'available_balance',
    'available',
    'free',
    'withdrawAvailable',
    'withdraw_available',
    'maxWithdrawAmount',
    'max_withdraw_amount',
  ]);
  const walletMax = pickMaxFiniteNumber(row, [
    'walletBalance',
    'wallet_balance',
    'marginBalance',
    'margin_balance',
    'crossWalletBalance',
    'cross_wallet_balance',
    'balance',
    'equity',
    'total',
    'totalAsset',
    'total_asset',
    'netAsset',
    'net_asset',
  ]);
  const locked =
    pickFirstFiniteNumber(row, [
      'locked',
      'freeze',
      'frozen',
      'positionInitialMargin',
      'openOrderInitialMargin',
      'initialMargin',
    ]) ?? 0;

  const safeAvail = Math.max(0, avail ?? 0);
  const derivedFromFreeLocked = avail !== null ? Math.max(0, safeAvail + Math.max(0, locked)) : 0;
  const safeTotal = Math.max(safeAvail, walletMax ?? 0, derivedFromFreeLocked);

  return {
    asset,
    available: avail !== null ? safeAvail : safeTotal,
    total: safeTotal,
  };
}

function mergeAssetBalances(
  target: Map<string, TabdealWalletAssetBalance>,
  rows: Array<Record<string, unknown>>
): void {
  for (const row of rows) {
    const parsed = parseTabdealAssetBalanceRow(row);
    if (!parsed) continue;
    const prev = target.get(parsed.asset);
    if (!prev) {
      target.set(parsed.asset, parsed);
    } else {
      target.set(parsed.asset, {
        asset: parsed.asset,
        available: Math.max(prev.available, parsed.available),
        total: Math.max(prev.total, parsed.total),
      });
    }
  }
}

function formatAssetAmountShort(asset: string, amount: number): string {
  const upper = asset.toUpperCase();
  if (upper === 'IRT' || upper === 'TMN') {
    return `${Math.round(amount).toLocaleString('en-US')} ${upper}`;
  }
  if (upper === 'USDT' || upper === 'USDC' || upper === 'USD') {
    return `${amount.toFixed(2)} ${upper}`;
  }
  const decimals = amount >= 100 ? 2 : amount >= 1 ? 4 : 6;
  return `${trimZeros(amount.toFixed(decimals))} ${upper}`;
}

async function probeTabdealOtherWallets(
  apiKey: string,
  apiSecret: string
): Promise<TabdealOtherWalletSummary[]> {
  const [spotRes, fundingRes, isoMarginRes] = await Promise.all([
    callTabdealFapiPrivate('GET', '/r/api/v1/account', apiKey, apiSecret).catch(() => ({
      ok: false,
      httpStatus: 0,
      data: undefined,
    })),
    callTabdealFapiPrivate('GET', '/r/api/v1/asset/get-funding-asset', apiKey, apiSecret).catch(() => ({
      ok: false,
      httpStatus: 0,
      data: undefined,
    })),
    callTabdealFapiPrivate('GET', '/api/v1/margin/isolated/account', apiKey, apiSecret).catch(() => ({
      ok: false,
      httpStatus: 0,
      data: undefined,
    })),
  ]);

  const found: TabdealOtherWalletSummary[] = [];

  if (spotRes.ok && spotRes.data) {
    const map = new Map<string, TabdealWalletAssetBalance>();
    mergeAssetBalances(map, extractAssetRows(spotRes.data));
    const nonZero = [...map.values()]
      .filter((a) => a.total > 0.00001 || a.available > 0.00001)
      .sort((a, b) => (a.asset === 'USDT' ? -1 : b.asset === 'USDT' ? 1 : b.total - a.total))
      .slice(0, 4);
    if (nonZero.length > 0) {
      found.push({ wallet: 'spot', labelFa: 'کیف پول اسپات (اصلی)', assets: nonZero });
    }
  }

  if (fundingRes.ok && fundingRes.data) {
    const map = new Map<string, TabdealWalletAssetBalance>();
    mergeAssetBalances(map, extractAssetRows(fundingRes.data));
    const nonZero = [...map.values()]
      .filter((a) => a.total > 0.00001 || a.available > 0.00001)
      .sort((a, b) => (a.asset === 'USDT' ? -1 : b.asset === 'USDT' ? 1 : b.total - a.total))
      .slice(0, 4);
    if (nonZero.length > 0) {
      found.push({ wallet: 'funding', labelFa: 'کیف پول فاندینگ', assets: nonZero });
    }
  }

  if (isoMarginRes.ok && isoMarginRes.data) {
    const map = new Map<string, TabdealWalletAssetBalance>();
    const rawObj =
      isoMarginRes.data && typeof isoMarginRes.data === 'object'
        ? (isoMarginRes.data as { assets?: unknown })
        : {};
    const pairs = Array.isArray(rawObj.assets) ? rawObj.assets : [];
    for (const entry of pairs) {
      if (!entry || typeof entry !== 'object') continue;
      const pairObj = entry as { baseAsset?: unknown; quoteAsset?: unknown };
      for (const side of [pairObj.quoteAsset, pairObj.baseAsset]) {
        if (!side || typeof side !== 'object') continue;
        const parsed = parseTabdealAssetBalanceRow(side as Record<string, unknown>);
        if (!parsed || (parsed.total <= 0.00001 && parsed.available <= 0.00001)) continue;
        const prev = map.get(parsed.asset);
        if (!prev) {
          map.set(parsed.asset, { ...parsed });
        } else {
          map.set(parsed.asset, {
            asset: parsed.asset,
            available: prev.available + parsed.available,
            total: prev.total + parsed.total,
          });
        }
      }
    }
    const nonZero = [...map.values()]
      .filter((a) => a.total > 0.00001 || a.available > 0.00001)
      .sort((a, b) => (a.asset === 'USDT' ? -1 : b.asset === 'USDT' ? 1 : b.total - a.total))
      .slice(0, 4);
    if (nonZero.length > 0) {
      found.push({ wallet: 'isolated_margin', labelFa: 'اهرم آسان (مارجین ایزوله)', assets: nonZero });
    }
  }

  return found;
}

export async function testTabdealConnection(params: {
  apiKey: string;
  apiSecret: string;
}): Promise<TabdealTestResult> {
  const { apiKey, apiSecret } = params;

  // Query BOTH /r/fapi/v3/balance and /r/fapi/v3/account in parallel so empty/partial responses on one
  // are automatically supplemented by the other, and we also capture open positions & canTrade status.
  const [balRes, accRes] = await Promise.all([
    callTabdealFapiWithFallback(
      'GET',
      ['/r/fapi/v3/balance', '/r/fapi/v2/balance', '/r/fapi/v1/balance'],
      apiKey,
      apiSecret
    ),
    callTabdealFapiWithFallback(
      'GET',
      ['/r/fapi/v3/account', '/r/fapi/v1/account'],
      apiKey,
      apiSecret
    ),
  ]);

  if (!balRes.ok && !accRes.ok) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: balRes.httpStatus || accRes.httpStatus,
      summaryFa: balRes.errorFa || accRes.errorFa || 'اتصال به فیوچرز صرافی تبدیل ناموفق بود.',
      error: balRes.errorFa || accRes.errorFa || 'اتصال به فیوچرز صرافی تبدیل ناموفق بود.',
    };
  }

  const futuresMap = new Map<string, TabdealWalletAssetBalance>();
  if (balRes.ok && balRes.data !== undefined) {
    mergeAssetBalances(futuresMap, extractAssetRows(balRes.data));
  }

  let openPositionsCount = 0;
  let openPositionsMarginUsd = 0;
  let canTrade: boolean | undefined;

  if (accRes.ok && accRes.data && typeof accRes.data === 'object') {
    const accObj = accRes.data as Record<string, unknown>;
    if (typeof accObj.canTrade === 'boolean') {
      canTrade = accObj.canTrade;
    }
    mergeAssetBalances(futuresMap, extractAssetRows(accObj));

    // Also inspect top-level account totals (e.g. totalWalletBalance / availableBalance / totalMarginBalance)
    const topAvail = pickFirstFiniteNumber(accObj, [
      'availableBalance',
      'available_balance',
      'maxWithdrawAmount',
      'max_withdraw_amount',
    ]);
    const topTotal = pickMaxFiniteNumber(accObj, [
      'totalWalletBalance',
      'total_wallet_balance',
      'totalMarginBalance',
      'total_margin_balance',
      'totalCrossWalletBalance',
      'total_cross_wallet_balance',
      'walletBalance',
      'wallet_balance',
    ]);
    if ((topAvail !== null && topAvail > 0) || (topTotal !== null && topTotal > 0)) {
      const prevUsdt = futuresMap.get('USDT');
      const nextAvail = Math.max(prevUsdt?.available ?? 0, Math.max(0, topAvail ?? 0));
      const nextTotal = Math.max(prevUsdt?.total ?? 0, nextAvail, Math.max(0, topTotal ?? 0));
      futuresMap.set('USDT', {
        asset: 'USDT',
        available: nextAvail,
        total: nextTotal,
      });
    }

    if (Array.isArray(accObj.positions)) {
      for (const p of accObj.positions) {
        if (!p || typeof p !== 'object') continue;
        const pos = p as Record<string, unknown>;
        const amt = parseFiniteNumber(pos.positionAmt ?? pos.position_amt ?? pos.qty ?? pos.amount) ?? 0;
        if (Math.abs(amt) > 0) {
          openPositionsCount += 1;
          const m =
            pickMaxFiniteNumber(pos, ['isolatedMargin', 'isolated_margin', 'initialMargin', 'initial_margin', 'positionInitialMargin']) ??
            0;
          if (m > 0) openPositionsMarginUsd += m;
        }
      }
    }
  }

  const usdt = futuresMap.get('USDT');
  const rawAvail = usdt?.available ?? 0;
  const total = Math.max(usdt?.total ?? 0, rawAvail, openPositionsMarginUsd);
  const futuresAssets = [...futuresMap.values()].filter((a) => a.total > 0.00001 || a.available > 0.00001);
  const nonUsdtFutures = futuresAssets.filter((a) => a.asset !== 'USDT');

  // Tabdeal's /r/fapi/v3/balance & /account can return availableBalance="0" even when walletBalance > 0
  // and no position/order is open. Verify open orders before concluding funds are locked.
  let openOrdersCount = 0;
  if (rawAvail <= 0.00001 && total > 0.00001) {
    const ordRes = await callTabdealFapiWithFallback(
      'GET',
      ['/r/fapi/v1/openOrders', '/r/fapi/v3/openOrders'],
      apiKey,
      apiSecret
    ).catch(() => ({ ok: false, httpStatus: 0, data: undefined }));
    if (ordRes.ok && Array.isArray(ordRes.data)) {
      openOrdersCount = ordRes.data.length;
    }
  }

  const hasActiveLock = openPositionsCount > 0 || openOrdersCount > 0;
  const avail =
    rawAvail <= 0.00001 && total > 0.00001 && !hasActiveLock
      ? total
      : rawAvail;

  const formatUsdtPrecise = (val: number): string => {
    if (val > 0 && val < 100 && Math.abs(val * 100 - Math.round(val * 100)) > 0.005) {
      return val.toFixed(3);
    }
    return val.toFixed(2);
  };

  // If Futures USDT is 0, check Spot / Funding / Isolated Margin (اهرم آسان) so we can immediately tell
  // the user if their funds are sitting in another Tabdeal wallet.
  let otherWallets: TabdealOtherWalletSummary[] = [];
  if (avail <= 0.00001 && total <= 0.00001) {
    otherWallets = await probeTabdealOtherWallets(apiKey, apiSecret);
  }

  // Safe structural diagnostic log (never logs API keys, secrets, or signatures)
  const balShape = Array.isArray(balRes.data)
    ? `array(${balRes.data.length})`
    : balRes.data && typeof balRes.data === 'object'
      ? `obj(${Object.keys(balRes.data as Record<string, unknown>).slice(0, 6).join(',')})`
      : typeof balRes.data;
  const accKeys =
    accRes.data && typeof accRes.data === 'object' && !Array.isArray(accRes.data)
      ? Object.keys(accRes.data as Record<string, unknown>).slice(0, 8).join(',')
      : typeof accRes.data;
  console.log(
    `[Tabdeal] testConnection bal=${balRes.httpStatus}/${balShape} acc=${accRes.httpStatus}/${accKeys} rawAvail=${rawAvail.toFixed(3)} effAvail=${avail.toFixed(3)} total=${total.toFixed(3)} openPos=${openPositionsCount} openOrd=${openOrdersCount} otherWallets=${otherWallets.map((w) => w.wallet).join(',') || 'none'}`
  );

  const summaryParts: string[] = [];
  if (avail > 0.00001) {
    if (total > avail + 0.009) {
      summaryParts.push(
        `اتصال به فیوچرز تبدیل برقرار شد · موجودی آزاد USDT: ${formatUsdtPrecise(avail)} (کل کیف فیوچرز: ${formatUsdtPrecise(total)} USDT)`
      );
    } else {
      summaryParts.push(`اتصال به فیوچرز تبدیل برقرار شد · موجودی آزاد USDT: ${formatUsdtPrecise(avail)}`);
    }
  } else if (total > 0.00001) {
    const lockReason =
      openPositionsCount > 0 && openOrdersCount > 0
        ? `${openPositionsCount} پوزیشن باز و ${openOrdersCount} سفارش باز`
        : openPositionsCount > 0
          ? `${openPositionsCount} پوزیشن باز`
          : `${openOrdersCount} سفارش باز`;
    summaryParts.push(
      `اتصال به فیوچرز تبدیل برقرار شد · موجودی آزاد USDT: 0.00 · کل موجودی کیف فیوچرز: ${formatUsdtPrecise(total)} USDT (درگیر در ${lockReason})`
    );
  } else if (nonUsdtFutures.length > 0) {
    const otherList = nonUsdtFutures
      .slice(0, 3)
      .map((a) => formatAssetAmountShort(a.asset, a.total))
      .join('، ');
    summaryParts.push(
      `اتصال به فیوچرز تبدیل برقرار شد · موجودی USDT فیوچرز: 0.00 · سایر دارایی‌های کیف فیوچرز: ${otherList}`
    );
  } else if (otherWallets.length > 0) {
    const walletText = otherWallets
      .map((w) => `${w.labelFa}: ${w.assets.slice(0, 2).map((a) => formatAssetAmountShort(a.asset, a.total)).join('، ')}`)
      .join(' | ');
    summaryParts.push(
      `اتصال به فیوچرز تبدیل برقرار شد · موجودی کیف «اهرم حرفه‌ای (فیوچرز)» 0.00 USDT است — موجودی در سایر کیف‌ها یافت شد: ${walletText}. برای معامله خودکار فیوچرز، USDT را در تبدیل به «اهرم حرفه‌ای» منتقل کنید.`
    );
  } else {
    summaryParts.push(
      `اتصال به فیوچرز تبدیل برقرار شد · موجودی آزاد USDT در «اهرم حرفه‌ای (فیوچرز)»: 0.00 (توجه: اگر دارایی شما در «اهرم آسان / مارجین» یا «کیف پول اصلی» است، برای اتصال API فیوچرز باید به کیف پول «اهرم حرفه‌ای» منتقل شود).`
    );
  }

  if (canTrade === false) {
    summaryParts.push('هشدار: دسترسی معامله (canTrade) روی حساب/کلید فیوچرز غیرفعال است.');
  }

  return {
    ok: true,
    marketMode: 'futures',
    statusCode: balRes.ok ? balRes.httpStatus : accRes.httpStatus,
    usdtAvailable: formatUsdtPrecise(avail),
    usdtTotal: formatUsdtPrecise(total),
    openPositionsCount,
    canTrade,
    futuresAssets,
    otherWallets: otherWallets.length > 0 ? otherWallets : undefined,
    summaryFa: summaryParts.join(' · '),
  };
}

interface RawTabdealPositionRisk {
  symbol?: string;
  positionAmt?: string | number;
  positionSide?: string;
  position_side?: string;
  side?: string;
  direction?: string;
  positionType?: string;
  position_type?: string;
  isLong?: boolean;
  is_long?: boolean;
  notional?: string | number;
  entryPrice?: string | number;
  markPrice?: string | number;
  unRealizedProfit?: string | number;
  unrealizedProfit?: string | number;
  leverage?: string | number;
  isolatedMargin?: string | number;
  initialMargin?: string | number;
  marginType?: string;
  liquidationPrice?: string | number;
  updateTime?: number;
}

const knownPositionSideCache = new Map<string, { side: 'long' | 'short'; updatedAt: number }>();
const inferredSideFromHistoryCache = new Map<
  string,
  { side: 'long' | 'short'; tradeTime: number; fetchedAt: number }
>();
const loggedPositionKeys = new Set<string>();

function clearSymbolSideHistoryCache(ownerHash: string, sym: string): void {
  const prefix = `${ownerHash}:${sym}:`;
  for (const k of inferredSideFromHistoryCache.keys()) {
    if (k.startsWith(prefix)) inferredSideFromHistoryCache.delete(k);
  }
}

/**
 * Returns `'long'` or `'short'` ONLY when the positionRisk/account row itself unambiguously
 * encodes direction; returns `null` when Tabdeal returns unsigned `positionAmt > 0` with
 * `positionSide: "BOTH"` and zeroed `liquidationPrice` / `unRealizedProfit`.
 */
function resolveTabdealPositionSideExplicit(row: RawTabdealPositionRisk, amt: number): 'long' | 'short' | null {
  if (typeof row.isLong === 'boolean') return row.isLong ? 'long' : 'short';
  if (typeof row.is_long === 'boolean') return row.is_long ? 'long' : 'short';

  const rawSide = String(
    row.positionSide ?? row.position_side ?? row.side ?? row.direction ?? row.positionType ?? row.position_type ?? ''
  )
    .trim()
    .toUpperCase();
  if (rawSide === 'SHORT' || rawSide === 'SELL' || rawSide === 'S' || rawSide === '-1') {
    return 'short';
  }
  if (rawSide === 'LONG' || rawSide === 'BUY' || rawSide === 'L' || rawSide === '1') {
    return 'long';
  }
  if (amt < 0) return 'short';

  const notional = Number(row.notional ?? 0);
  if (Number.isFinite(notional) && notional < 0) return 'short';

  const entryPrice = Number(row.entryPrice ?? 0);
  const liqPrice = Number(row.liquidationPrice ?? 0);
  if (Number.isFinite(entryPrice) && entryPrice > 0 && Number.isFinite(liqPrice) && liqPrice > 0) {
    if (liqPrice > entryPrice) return 'short';
    if (liqPrice < entryPrice) return 'long';
  }

  const markPrice = Number(row.markPrice ?? 0);
  const upnl = Number(row.unRealizedProfit ?? row.unrealizedProfit ?? 0);
  if (
    Number.isFinite(entryPrice) &&
    entryPrice > 0 &&
    Number.isFinite(markPrice) &&
    markPrice > 0 &&
    Number.isFinite(upnl) &&
    upnl !== 0 &&
    Math.abs(markPrice - entryPrice) > entryPrice * 1e-6
  ) {
    return (markPrice - entryPrice) * upnl < 0 ? 'short' : 'long';
  }

  return null;
}

interface NormalizedTabdealFill {
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  realizedPnl: number;
  time: number;
}

async function inferTabdealPositionSideFromHistory(params: {
  apiKey: string;
  apiSecret: string;
  ownerHash?: string;
  sym: string;
  underscoreSym: string;
  qty: number;
  entryPrice: number;
}): Promise<{ side: 'long' | 'short'; tradeTime: number } | null> {
  const { apiKey, apiSecret, ownerHash, sym, underscoreSym, qty, entryPrice } = params;
  const cacheKey = ownerHash ? `${ownerHash}:${sym}:${qty.toFixed(6)}:${entryPrice.toFixed(6)}` : '';
  const now = Date.now();
  if (cacheKey) {
    const cached = inferredSideFromHistoryCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < 45_000) {
      return { side: cached.side, tradeTime: cached.tradeTime };
    }
  }

  const fills: NormalizedTabdealFill[] = [];

  const tradesRes = await callTabdealFapiWithFallback(
    'GET',
    ['/r/fapi/v1/userTrades', '/r/fapi/v3/userTrades'],
    apiKey,
    apiSecret,
    { symbol: underscoreSym, limit: 30 },
    sym
  ).catch(() => ({ ok: false, httpStatus: 0, data: undefined }));

  if (tradesRes.ok && Array.isArray(tradesRes.data)) {
    for (const raw of tradesRes.data as Array<Record<string, unknown>>) {
      const s = String(raw.side ?? '').trim().toUpperCase();
      const buyerFlag = raw.buyer;
      const side: 'BUY' | 'SELL' | null =
        s === 'BUY' || s === 'LONG'
          ? 'BUY'
          : s === 'SELL' || s === 'SHORT'
            ? 'SELL'
            : typeof buyerFlag === 'boolean'
              ? buyerFlag
                ? 'BUY'
                : 'SELL'
              : null;
      if (!side) continue;
      const fillQty = Number(raw.qty ?? raw.executedQty ?? raw.quantity ?? 0);
      const fillPrice = Number(raw.price ?? raw.avgPrice ?? 0);
      const realizedPnl = Number(raw.realizedPnl ?? raw.realized_pnl ?? 0) || 0;
      const rawTime = Number(raw.time ?? raw.updateTime ?? raw.timestamp ?? 0);
      const time = rawTime > 1e11 ? rawTime : rawTime * 1000;
      if (Number.isFinite(fillQty) && fillQty > 0) {
        fills.push({
          side,
          qty: fillQty,
          price: Number.isFinite(fillPrice) ? fillPrice : 0,
          realizedPnl,
          time: Number.isFinite(time) ? time : 0,
        });
      }
    }
  }

  if (fills.length === 0) {
    const ordersRes = await callTabdealFapiWithFallback(
      'GET',
      ['/r/fapi/v1/allOrders', '/r/fapi/v3/allOrders'],
      apiKey,
      apiSecret,
      { symbol: underscoreSym, limit: 30 },
      sym
    ).catch(() => ({ ok: false, httpStatus: 0, data: undefined }));

    if (ordersRes.ok && Array.isArray(ordersRes.data)) {
      for (const raw of ordersRes.data as Array<Record<string, unknown>>) {
        const status = String(raw.status ?? '').trim().toUpperCase();
        const execQty = Number(raw.executedQty ?? raw.cumQty ?? 0);
        if (execQty <= 0 && status !== 'FILLED' && status !== 'PARTIALLY_FILLED') continue;
        const s = String(raw.side ?? '').trim().toUpperCase();
        const side: 'BUY' | 'SELL' | null =
          s === 'BUY' || s === 'LONG' ? 'BUY' : s === 'SELL' || s === 'SHORT' ? 'SELL' : null;
        if (!side) continue;
        const fillPrice = Number(raw.avgPrice ?? raw.price ?? 0);
        const rawTime = Number(raw.updateTime ?? raw.time ?? 0);
        const time = rawTime > 1e11 ? rawTime : rawTime * 1000;
        fills.push({
          side,
          qty: execQty > 0 ? execQty : Number(raw.origQty ?? 0) || qty,
          price: Number.isFinite(fillPrice) ? fillPrice : 0,
          realizedPnl: 0,
          time: Number.isFinite(time) ? time : 0,
        });
      }
    }
  }

  if (fills.length === 0) return null;

  // Sort newest first
  fills.sort((a, b) => b.time - a.time);

  // Prefer the newest non-closing fill whose fill price matches entryPrice, then newest non-closing fill, then newest fill
  const openingFills = fills.filter((f) => Math.abs(f.realizedPnl) < 1e-8);
  const entryMatched =
    entryPrice > 0
      ? openingFills.find((f) => f.price > 0 && Math.abs(f.price - entryPrice) / entryPrice <= 0.005)
      : undefined;
  const chosen = entryMatched ?? openingFills[0] ?? fills[0];
  const side: 'long' | 'short' = chosen.side === 'SELL' ? 'short' : 'long';

  if (cacheKey) {
    inferredSideFromHistoryCache.set(cacheKey, { side, tradeTime: chosen.time, fetchedAt: now });
  }
  return { side, tradeTime: chosen.time };
}

async function resolveTabdealPositionSide(params: {
  row: RawTabdealPositionRisk;
  amt: number;
  apiKey: string;
  apiSecret: string;
  ownerHash?: string;
  sym: string;
  underscoreSym: string;
}): Promise<{ side: 'long' | 'short'; source: string }> {
  const { row, amt, apiKey, apiSecret, ownerHash, sym, underscoreSym } = params;
  const explicit = resolveTabdealPositionSideExplicit(row, amt);
  if (explicit) {
    return { side: explicit, source: 'explicit' };
  }

  const known = ownerHash ? knownPositionSideCache.get(`${ownerHash}:${sym}`) : undefined;
  const entryPrice = Number(row.entryPrice ?? 0) || 0;
  const fromHistory = await inferTabdealPositionSideFromHistory({
    apiKey,
    apiSecret,
    ownerHash,
    sym,
    underscoreSym,
    qty: Math.abs(amt),
    entryPrice,
  });

  // If we just opened an order in our app and Tabdeal's read-replica history hasn't indexed it yet, trust our immediate record
  if (known && Date.now() - known.updatedAt < 15_000) {
    if (!fromHistory || fromHistory.tradeTime < known.updatedAt - 3_000) {
      return { side: known.side, source: 'recent_order' };
    }
  }

  if (fromHistory) {
    if (ownerHash) {
      knownPositionSideCache.set(`${ownerHash}:${sym}`, { side: fromHistory.side, updatedAt: Date.now() });
    }
    return { side: fromHistory.side, source: 'history' };
  }

  if (known) {
    return { side: known.side, source: 'cached_order' };
  }

  return { side: 'long', source: 'fallback_default' };
}

async function fetchTabdealOpenSymbolPositions(
  apiKey: string,
  apiSecret: string,
  symbol: string,
  underscoreSymbol?: string,
  ownerHash?: string
): Promise<{
  verified: boolean;
  positions: Array<{
    side: 'long' | 'short';
    absQty: number;
    marginMode: TabdealMarginMode;
    entryPrice?: number;
    leverage?: number;
  }>;
}> {
  const cleanTarget = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const primarySym = underscoreSymbol || symbol;
  const fallbackSym = primarySym === symbol ? underscoreSymbol : symbol;
  let res = await callTabdealFapiWithFallback(
    'GET',
    ['/r/fapi/v3/positionRisk', '/r/fapi/v2/positionRisk', '/r/fapi/v1/positionRisk'],
    apiKey,
    apiSecret,
    { symbol: primarySym },
    fallbackSym
  );

  let rows: RawTabdealPositionRisk[] | null = Array.isArray(res.data)
    ? (res.data as RawTabdealPositionRisk[])
    : null;

  if (!res.ok || !rows) {
    const accRes = await callTabdealFapiPrivate('GET', '/r/fapi/v3/account', apiKey, apiSecret);
    if (accRes.ok && accRes.data && typeof accRes.data === 'object') {
      const accPositions = (accRes.data as { positions?: unknown }).positions;
      if (Array.isArray(accPositions)) {
        rows = accPositions as RawTabdealPositionRisk[];
        res = { ...accRes, ok: true };
      }
    }
  }

  if (!res.ok || !rows) {
    return { verified: false, positions: [] };
  }

  const out: Array<{
    side: 'long' | 'short';
    absQty: number;
    marginMode: TabdealMarginMode;
    entryPrice?: number;
    leverage?: number;
  }> = [];
  for (const r of rows) {
    const rClean = String(r.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rClean !== cleanTarget) continue;
    const amt = Number(r.positionAmt ?? 0);
    if (!Number.isFinite(amt) || amt === 0) continue;
    const marginMode: TabdealMarginMode =
      String(r.marginType || '').toLowerCase() === 'cross' || String(r.marginType || '').toLowerCase() === 'crossed'
        ? 'cross'
        : 'isolated';
    const resolvedSide = await resolveTabdealPositionSide({
      row: r,
      amt,
      apiKey,
      apiSecret,
      ownerHash,
      sym: cleanTarget,
      underscoreSym: primarySym,
    });
    const rawEntry = Number(r.entryPrice ?? 0);
    const rawLev = Number(r.leverage ?? 0);
    out.push({
      side: resolvedSide.side,
      absQty: Math.abs(amt),
      marginMode,
      entryPrice: Number.isFinite(rawEntry) && rawEntry > 0 ? rawEntry : undefined,
      leverage: Number.isFinite(rawLev) && rawLev > 0 ? rawLev : undefined,
    });
  }
  return { verified: true, positions: out };
}

export async function fetchAllTabdealLivePositionsAndOrders(
  ownerHash: string,
  forceFresh = false
): Promise<TabdealLivePositionsResponse> {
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
  if (!forceFresh && cached && now - cached.fetchedAt < 400) {
    return cached.payload;
  }

  const existingFlight = livePositionsInFlight.get(ownerHash);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<TabdealLivePositionsResponse> => {
    const [posResRaw, ordRes] = await Promise.all([
      callTabdealFapiWithFallback(
        'GET',
        ['/r/fapi/v3/positionRisk', '/r/fapi/v2/positionRisk', '/r/fapi/v1/positionRisk'],
        creds.apiKey,
        creds.apiSecret,
        {}
      ),
      callTabdealFapiWithFallback(
        'GET',
        ['/r/fapi/v1/openOrders', '/r/fapi/v3/openOrders'],
        creds.apiKey,
        creds.apiSecret,
        {}
      ).catch(() => ({
        ok: false,
        httpStatus: 0,
        data: null as unknown,
      })),
    ]);

    let rawPositions: RawTabdealPositionRisk[] | null =
      posResRaw.ok && Array.isArray(posResRaw.data)
        ? (posResRaw.data as RawTabdealPositionRisk[])
        : null;

    if (!rawPositions) {
      const accRes = await callTabdealFapiPrivate('GET', '/r/fapi/v3/account', creds.apiKey, creds.apiSecret);
      if (accRes.ok && accRes.data && typeof accRes.data === 'object') {
        const accPositions = (accRes.data as { positions?: unknown }).positions;
        if (Array.isArray(accPositions)) {
          rawPositions = accPositions as RawTabdealPositionRisk[];
        }
      }
    }

    if (!rawPositions) {
      return {
        ok: false,
        configured: true,
        positions: [],
        openOrders: [],
        ordersSynced: false,
        syncedAt: Date.now(),
        error: posResRaw.errorFa || 'دریافت پوزیشن‌های باز از فیوچرز تبدیل ناموفق بود.',
      };
    }
    const positions: TabdealLivePositionSnapshot[] = [];
    const activeOpenSymbols = new Set<string>();

    for (const p of rawPositions) {
      const sym = String(p.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const amt = Number(p.positionAmt ?? 0);
      if (!sym || !Number.isFinite(amt) || amt === 0) continue;
      activeOpenSymbols.add(sym);
      const resolved = resolveTabdealSymbol(sym, sym);
      const resolvedSide = await resolveTabdealPositionSide({
        row: p,
        amt,
        apiKey: creds.apiKey,
        apiSecret: creds.apiSecret,
        ownerHash,
        sym,
        underscoreSym: resolved.underscoreSymbol,
      });
      const side: 'long' | 'short' = resolvedSide.side;
      const quantity = Math.abs(amt);
      const entryPrice = Number(p.entryPrice ?? 0) || 0;
      const leverage = Math.max(1, Math.round(Number(p.leverage) || creds.record.leverage || 10));
      const marginMode: TabdealMarginMode =
        String(p.marginType || '').toLowerCase() === 'cross' || String(p.marginType || '').toLowerCase() === 'crossed'
          ? 'cross'
          : 'isolated';
      const notionalUsd = entryPrice > 0 ? quantity * entryPrice : 0;
      const rawMargin = Number(p.isolatedMargin ?? p.initialMargin ?? 0);
      const marginUsd =
        Number.isFinite(rawMargin) && rawMargin > 0
          ? rawMargin
          : leverage > 0
            ? notionalUsd / leverage
            : notionalUsd;
      const rawLiq = Number(p.liquidationPrice ?? 0);
      const liquidationPrice = Number.isFinite(rawLiq) && rawLiq > 0 ? rawLiq : null;
      const rawUpdated = Number(p.updateTime || Date.now());
      const openedAt = rawUpdated > 1e11 ? rawUpdated : rawUpdated * 1000;

      const logKey = `${sym}:${quantity.toFixed(5)}:${entryPrice.toFixed(4)}:${side}:${resolvedSide.source}`;
      if (!loggedPositionKeys.has(logKey)) {
        if (loggedPositionKeys.size > 100) loggedPositionKeys.clear();
        loggedPositionKeys.add(logKey);
        console.log(
          `[Tabdeal] Position resolved sym=${sym} amt=${amt} posSide=${String(p.positionSide ?? '')} liq=${String(p.liquidationPrice ?? '')} -> side=${side} (${resolvedSide.source})`
        );
      }

      positions.push({
        id: `tabdeal_fut:${sym}:${side}`,
        pairId: `tabdeal_futures:${sym}`,
        pairLabel: `${resolved.base} / ${resolved.quote}.P`,
        symbol: sym,
        side,
        leverage,
        marginMode,
        entryPrice: entryPrice > 0 ? entryPrice : 0,
        quantity,
        notionalUsd,
        marginUsd,
        liquidationPrice,
        openedAt: Number.isFinite(openedAt) && openedAt > 0 ? openedAt : Date.now(),
      });
    }

    // Clear tracked side memory for symbols that are no longer open
    const ownerPrefix = `${ownerHash}:`;
    for (const k of knownPositionSideCache.keys()) {
      if (!k.startsWith(ownerPrefix)) continue;
      const trackedSym = k.slice(ownerPrefix.length);
      if (!activeOpenSymbols.has(trackedSym)) {
        knownPositionSideCache.delete(k);
        clearSymbolSideHistoryCache(ownerHash, trackedSym);
      }
    }

    const openOrders: TabdealLiveOpenOrderSnapshot[] = [];
    const ordersSynced = Boolean(ordRes.ok && Array.isArray(ordRes.data));
    if (ordersSynced) {
      const rawOrders = ordRes.data as Array<{
        orderId?: string | number;
        symbol?: string;
        side?: string;
        positionSide?: string;
        price?: string | number;
        origQty?: string | number;
        executedQty?: string | number;
        time?: number;
        reduceOnly?: boolean;
      }>;
      for (const o of rawOrders) {
        const sym = String(o.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!sym || !o.orderId) continue;
        const remainQty = Math.max(0, Number(o.origQty || 0) - Number(o.executedQty || 0));
        const limitPrice = Number(o.price || 0);
        if (remainQty <= 0 || !Number.isFinite(limitPrice) || limitPrice <= 0) continue;
        const resolved = resolveTabdealSymbol(sym, sym);
        const side: 'long' | 'short' = String(o.side || '').toUpperCase() === 'SELL' ? 'short' : 'long';
        const leverage = Math.max(1, Math.round(creds.record.leverage || 10));
        const notionalUsd = remainQty * limitPrice;
        const marginUsd = notionalUsd / leverage;
        const rawTime = Number(o.time || Date.now());
        const createdAt = rawTime > 1e11 ? rawTime : rawTime * 1000;
        const orderIdStr = String(o.orderId);

        openOrders.push({
          id: `tabdeal_ord:${orderIdStr}`,
          pairId: `tabdeal_futures:${sym}`,
          pairLabel: `${resolved.base} / ${resolved.quote}.P`,
          symbol: sym,
          side,
          leverage,
          marginMode: creds.record.marginMode || 'isolated',
          limitPrice,
          quantity: remainQty,
          notionalUsd,
          marginUsd,
          createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
          exchangeOrderId: orderIdStr,
        });
      }
    }

    const payload: TabdealLivePositionsResponse = {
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

export async function executeTabdealOrder(
  input: TabdealOrderExecutionInput
): Promise<TabdealOrderExecutionResult> {
  if (!input.ownerHash) {
    return {
      ok: false,
      error: 'شناسه کاربر برای دسترسی به کلید API صرافی تبدیل یافت نشد.',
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
      error: 'کلیدهای API صرافی تبدیل هنوز روی سرور ذخیره نشده‌اند. ابتدا API Key و API Secret را ذخیره کنید.',
    };
  }

  const { apiKey, apiSecret, record } = creds;
  const orderSizeUnit: TabdealOrderSizeUnit =
    input.orderSizeUnitOverride === 'base'
      ? 'base'
      : input.orderSizeUnitOverride === 'usdt'
        ? 'usdt'
        : record.orderSizeUnit;
  const marginMode: TabdealMarginMode =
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
  const resolved = resolveTabdealSymbol(input.pairLabel, input.symbol, input.symbolOverride);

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
      error: 'حجم سفارش صرافی تبدیل باید عددی بزرگ‌تر از صفر باشد.',
    };
  }

  if (input.isTest) {
    const check = await testTabdealConnection({ apiKey, apiSecret });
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
      summaryFa: `${check.summaryFa} · پیش‌نمایش تست فیوچرز تبدیل: ${actionFa} ${rawOrderSize} ${unitFa} (${leverage}x) روی ${resolved.symbol}`,
    };
  }

  const spec = await getTabdealFuturesSymbolSpec(resolved.symbol, resolved.underscoreSymbol);
  const specKey = resolved.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (specCache.size > 0 && !specCache.has(specKey)) {
    return {
      ok: false,
      status: 400,
      error: `نماد ${resolved.underscoreSymbol} (${resolved.symbol}) در لیست بازارهای فیوچرز صرافی تبدیل پشتیبانی نمی‌شود.`,
    };
  }
  const apiSymbol = spec.rawSymbol || resolved.underscoreSymbol || resolved.symbol;
  const altSymbol = apiSymbol === resolved.symbol ? resolved.underscoreSymbol : resolved.symbol;
  const baseQty = orderSizeUnit === 'usdt' ? (rawOrderSize * leverage) / targetPrice : rawOrderSize;
  let formattedQty = formatQtyByStep(baseQty, spec.qtyStep, spec.qtyDecimals);
  const formattedPrice = formatPriceByTick(targetPrice, spec.priceTick, spec.priceDecimals);

  let apiSide: 'BUY' | 'SELL' = input.action === 'sell' ? 'SELL' : 'BUY';
  let reversedOppositeNote = '';
  let closedEntryPrice: number | undefined;
  let closedLeverage: number | undefined;
  let closedSideMatched: 'long' | 'short' | undefined;
  let reversedClose: TabdealOrderExecutionResult['reversedClose'];

  const parseTabdealOrderFill = (rawObj: Record<string, unknown> | undefined) => {
    if (!rawObj) return { avgPrice: undefined as number | undefined, execQty: undefined as number | undefined };
    const avg = Number(rawObj.avgPrice ?? 0);
    const execQty = Number(rawObj.executedQty ?? rawObj.origQty ?? 0);
    const cumQuote = Number(rawObj.cumQuote ?? 0);
    const px = Number(rawObj.price ?? 0);
    const resolvedPx =
      Number.isFinite(avg) && avg > 0
        ? avg
        : Number.isFinite(cumQuote) && cumQuote > 0 && Number.isFinite(execQty) && execQty > 0
          ? cumQuote / execQty
          : Number.isFinite(px) && px > 0
            ? px
            : undefined;
    return {
      avgPrice: resolvedPx,
      execQty: Number.isFinite(execQty) && execQty > 0 ? execQty : undefined,
    };
  };

  if (input.isExit) {
    const targetSideToClose: 'long' | 'short' =
      input.closedDirection ?? (input.action === 'buy' ? 'short' : 'long');
    const openInfo = await fetchTabdealOpenSymbolPositions(
      apiKey,
      apiSecret,
      resolved.symbol,
      resolved.underscoreSymbol,
      input.ownerHash
    );
    const matching = openInfo.positions.find((p) => p.side === targetSideToClose) ?? openInfo.positions[0];

    if (openInfo.verified && !matching) {
      livePositionsCache.delete(input.ownerHash);
      return {
        ok: true,
        status: 200,
        alreadyClosed: true,
        summaryFa: `پوزیشن ${resolved.symbol} قبلاً در فیوچرز تبدیل بسته شده است.`,
      };
    }

    if (!openInfo.verified) {
      return {
        ok: false,
        status: 502,
        error: `بررسی وضعیت پوزیشن باز ${resolved.symbol} در فیوچرز تبدیل ناموفق بود؛ برای جلوگیری از باز شدن معامله ناخواسته، لطفاً دوباره تلاش کنید.`,
      };
    }

    if (matching && matching.absQty > 0) {
      // Lock close side and quantity strictly to the verified live position on Tabdeal
      apiSide = matching.side === 'short' ? 'BUY' : 'SELL';
      closedSideMatched = matching.side;
      closedEntryPrice = matching.entryPrice;
      closedLeverage = matching.leverage;
      formattedQty = formatQtyByStep(matching.absQty, spec.qtyStep, spec.qtyDecimals) || trimZeros(String(matching.absQty));
    }
  } else {
    if (Number(formattedQty) <= 0 || Number(formattedQty) < spec.minQty) {
      return {
        ok: false,
        error: `مقدار محاسبه‌شده (${formattedQty || '0'} ${resolved.base}) کمتر از حداقل مجاز ${resolved.symbol} در فیوچرز تبدیل (${spec.minQty}) است.`,
      };
    }

    // Close opposite side if currently open so strategy reversals flip cleanly
    const incomingSide: 'long' | 'short' = apiSide === 'BUY' ? 'long' : 'short';
    const oppositeSide: 'long' | 'short' = incomingSide === 'long' ? 'short' : 'long';
    const openInfo = await fetchTabdealOpenSymbolPositions(
      apiKey,
      apiSecret,
      resolved.symbol,
      resolved.underscoreSymbol,
      input.ownerHash
    ).catch(() => ({
      verified: false,
      positions: [] as Array<{
        side: 'long' | 'short';
        absQty: number;
        marginMode: TabdealMarginMode;
        entryPrice?: number;
        leverage?: number;
      }>,
    }));
    const opposite = openInfo.positions.find((p) => p.side === oppositeSide);
    if (opposite && opposite.absQty > 0) {
      const oppCloseQty =
        formatQtyByStep(opposite.absQty, spec.qtyStep, spec.qtyDecimals) || trimZeros(String(opposite.absQty));
      const oppCloseSide: 'BUY' | 'SELL' = oppositeSide === 'long' ? 'SELL' : 'BUY';
      const closeRes = await callTabdealFapiWithFallback(
        'POST',
        ['/fapi/v1/order', '/r/fapi/v1/order'],
        apiKey,
        apiSecret,
        {
          symbol: apiSymbol,
          side: oppCloseSide,
          type: 'MARKET',
          quantity: oppCloseQty,
        },
        altSymbol
      ).catch(() => null);
      if (closeRes?.ok) {
        reversedOppositeNote = ` (پوزیشن ${oppositeSide === 'long' ? 'Long' : 'Short'} قبلی بسته شد)`;
        const oppObj =
          closeRes.data && typeof closeRes.data === 'object' ? (closeRes.data as Record<string, unknown>) : undefined;
        const oppFill = parseTabdealOrderFill(oppObj);
        const oppExitPx = oppFill.avgPrice ?? targetPrice;
        const oppQtyNum = oppFill.execQty ?? opposite.absQty;
        const oppPnl =
          opposite.entryPrice && oppExitPx > 0 && oppQtyNum > 0
            ? (oppositeSide === 'long' ? oppExitPx - opposite.entryPrice : opposite.entryPrice - oppExitPx) * oppQtyNum
            : undefined;
        reversedClose = {
          direction: oppositeSide,
          entryPrice: opposite.entryPrice,
          exitPrice: oppExitPx > 0 ? oppExitPx : undefined,
          quantity: oppQtyNum > 0 ? oppQtyNum : undefined,
          leverage: opposite.leverage ?? leverage,
          realizedPnlUsd: oppPnl,
          priceSource: oppFill.avgPrice ? 'exchange_fill' : 'estimated',
        };
      }
    }

    // Best-effort sync margin mode & leverage before opening order (write routes on Tabdeal use /fapi/v1/*)
    await callTabdealFapiWithFallback(
      'POST',
      ['/fapi/v1/marginType', '/r/fapi/v1/marginType'],
      apiKey,
      apiSecret,
      {
        symbol: apiSymbol,
        marginType: marginMode === 'cross' ? 'CROSSED' : 'ISOLATED',
      },
      altSymbol
    ).catch(() => undefined);

    await callTabdealFapiWithFallback(
      'POST',
      ['/fapi/v1/leverage', '/r/fapi/v1/leverage'],
      apiKey,
      apiSecret,
      {
        symbol: apiSymbol,
        leverage,
      },
      altSymbol
    ).catch(() => undefined);
  }

  if (Number(formattedQty) <= 0) {
    return {
      ok: false,
      error: `مقدار محاسبه‌شده برای ${resolved.symbol} در فیوچرز تبدیل معتبر نیست.`,
    };
  }

  // Per official Tabdeal Futures API docs, `reduceOnly` is unsupported on standard MARKET/LIMIT orders
  // (sending `reduceOnly=true` with type=MARKET causes Tabdeal's RO_MARKET/RO_GTC validation error).
  // For exits we already verified and locked the exact live open position side & quantity above.
  const orderParams: Record<string, string | number | boolean | undefined> = {
    symbol: apiSymbol,
    side: apiSide,
    type: orderType === 'limit' ? 'LIMIT' : 'MARKET',
    quantity: formattedQty,
    ...(orderType === 'limit' ? { price: formattedPrice, timeInForce: 'GTC' } : {}),
  };

  let res = await callTabdealFapiWithFallback(
    'POST',
    ['/fapi/v1/order', '/r/fapi/v1/order'],
    apiKey,
    apiSecret,
    orderParams,
    altSymbol
  );

  // If closing fails strictly due to locked margin (100% margin utilization), retry with Tabdeal's RO_MARKET/RO_GTC + reduceOnly=True
  if (!res.ok && input.isExit) {
    const errTxt = `${res.rawMsg || ''} ${res.errorFa || ''}`.toLowerCase();
    const isMarginErr =
      Number(res.rawCode) === -2019 ||
      Number(res.rawCode) === -2018 ||
      errTxt.includes('margin') ||
      errTxt.includes('balance') ||
      errTxt.includes('insufficient') ||
      errTxt.includes('کافی نیست');
    if (isMarginErr) {
      const roParams: Record<string, string | number | boolean | undefined> = {
        symbol: apiSymbol,
        side: apiSide,
        type: orderType === 'limit' ? 'RO_GTC' : 'RO_MARKET',
        quantity: formattedQty,
        reduceOnly: 'True',
        ...(orderType === 'limit' ? { price: formattedPrice } : {}),
      };
      const roRes = await callTabdealFapiWithFallback(
        'POST',
        ['/fapi/v1/order', '/r/fapi/v1/order'],
        apiKey,
        apiSecret,
        roParams,
        altSymbol
      );
      if (roRes.ok) {
        res = roRes;
      }
    }
  }

  if (!res.ok) {
    console.log(
      `[Tabdeal] Futures order FAILED symbol=${resolved.symbol} side=${apiSide} qty=${formattedQty} err="${res.errorFa || 'unknown'}"`
    );
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'ثبت سفارش در فیوچرز تبدیل ناموفق بود.',
    };
  }

  const resObj = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>;
  const orderId = resObj.orderId !== undefined && resObj.orderId !== null ? String(resObj.orderId) : undefined;
  let fill = parseTabdealOrderFill(resObj);
  if (!fill.avgPrice && orderId && orderType === 'market') {
    const ordLookup = await callTabdealFapiWithFallback(
      'GET',
      ['/r/fapi/v1/order', '/fapi/v1/order'],
      apiKey,
      apiSecret,
      { symbol: apiSymbol, orderId },
      altSymbol
    ).catch(() => null);
    if (ordLookup?.ok && ordLookup.data && typeof ordLookup.data === 'object') {
      fill = parseTabdealOrderFill(ordLookup.data as Record<string, unknown>);
    }
  }

  livePositionsCache.delete(input.ownerHash);
  clearSymbolSideHistoryCache(input.ownerHash, resolved.symbol);
  if (input.isExit) {
    knownPositionSideCache.delete(`${input.ownerHash}:${resolved.symbol}`);
  } else {
    knownPositionSideCache.set(`${input.ownerHash}:${resolved.symbol}`, {
      side: apiSide === 'BUY' ? 'long' : 'short',
      updatedAt: Date.now(),
    });
  }

  const executedPrice = fill.avgPrice ?? (orderType === 'limit' ? Number(formattedPrice) : targetPrice);
  const filledQty = fill.execQty ?? Number(formattedQty);
  const effectiveLev = input.isExit ? (closedLeverage ?? leverage) : leverage;
  const notionalUsd = filledQty > 0 && executedPrice > 0 ? filledQty * executedPrice : undefined;
  const marginUsd = notionalUsd && effectiveLev > 0 ? notionalUsd / effectiveLev : undefined;
  let realizedPnlUsd: number | undefined;
  if (input.isExit && closedEntryPrice && executedPrice > 0 && filledQty > 0) {
    const dir = closedSideMatched ?? (apiSide === 'BUY' ? 'short' : 'long');
    realizedPnlUsd = (dir === 'long' ? executedPrice - closedEntryPrice : closedEntryPrice - executedPrice) * filledQty;
  }

  const actionLabelFa = input.isExit
    ? apiSide === 'BUY'
      ? 'Close Short'
      : 'Close Long'
    : apiSide === 'BUY'
      ? 'Open Long'
      : 'Open Short';
  const orderTypeLabelFa = orderType === 'limit' ? `لیمیت $${formattedPrice}` : 'مارکت';

  console.log(
    `[Tabdeal] Futures order OK symbol=${resolved.symbol} side=${actionLabelFa} qty=${formattedQty} lev=${leverage} orderId=${orderId || '-'}`
  );

  return {
    ok: true,
    status: res.httpStatus,
    orderId,
    executedPrice: executedPrice > 0 ? executedPrice : undefined,
    filledQty: filledQty > 0 ? filledQty : undefined,
    notionalUsd,
    marginUsd,
    leverage: effectiveLev,
    realizedPnlUsd,
    priceSource: fill.avgPrice ? 'exchange_fill' : 'estimated',
    reversedClose,
    summaryFa: `سفارش فیوچرز تبدیل ثبت شد (${resolved.symbol} · ${actionLabelFa} · ${orderTypeLabelFa} · ${leverage}x · ${formattedQty} ${resolved.base}${orderId ? ` · ID: ${orderId}` : ''})${reversedOppositeNote}`,
  };
}

export async function cancelTabdealOrder(input: {
  ownerHash?: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<TabdealOrderExecutionResult> {
  if (!input.ownerHash) {
    return { ok: false, error: 'شناسه کاربر یافت نشد.' };
  }
  const creds = getDecryptedCredentials(input.ownerHash);
  if (!creds) {
    return { ok: false, error: 'کلیدهای API صرافی تبدیل روی سرور ذخیره نشده‌اند.' };
  }

  const resolved = resolveTabdealSymbol(input.pairLabel, input.symbol);
  const spec = await getTabdealFuturesSymbolSpec(resolved.symbol, resolved.underscoreSymbol);
  const apiSymbol = spec.rawSymbol || resolved.underscoreSymbol || resolved.symbol;
  const altSymbol = apiSymbol === resolved.symbol ? resolved.underscoreSymbol : resolved.symbol;
  const res = await callTabdealFapiWithFallback(
    'DELETE',
    ['/fapi/v1/order', '/r/fapi/v1/order'],
    creds.apiKey,
    creds.apiSecret,
    {
      symbol: apiSymbol,
      orderId: input.orderId,
    },
    altSymbol
  );

  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: res.errorFa || 'لغو سفارش در فیوچرز تبدیل ناموفق بود.',
    };
  }
  livePositionsCache.delete(input.ownerHash);
  return {
    ok: true,
    status: res.httpStatus,
    orderId: input.orderId,
    summaryFa: `سفارش فیوچرز تبدیل لغو شد (${input.orderId})`,
  };
}

export function registerTabdealRoutes(app: Express, cacheDir: string): void {
  activeCacheDir = cacheDir;
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  activeEncKey = getOrCreateEncryptionKey(cacheDir);
  loadStoreFromDisk();

  // 1. Get Tabdeal status (masked key + server IP; NEVER exposes secrets or proxy URL)
  app.get('/api/tabdeal/status', async (req, res) => {
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر معتبر نیست.' });
      return;
    }

    const record = cachedRecords.find((r) => r.ownerHash === ownerHash);
    const serverIp = await getServerOutboundIp();

    const status: TabdealPublicStatus = {
      configured: Boolean(record),
      apiKeyMasked: record?.apiKeyMasked || '',
      marketMode: 'futures',
      orderSizeUnit: record?.orderSizeUnit || 'usdt',
      leverage: record?.leverage || 10,
      marginMode: record?.marginMode || 'isolated',
      updatedAt: record?.updatedAt || null,
      serverIp,
    };

    res.json({ ok: true, status });
  });

  // 2. Save / update encrypted Tabdeal API credentials
  app.post('/api/tabdeal/credentials', async (req, res) => {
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
      if (!/^[A-Za-z0-9\-_=+]{8,160}$/.test(rawKey)) {
        res.status(400).json({ ok: false, error: 'فرمت API Key صرافی تبدیل معتبر نیست.' });
        return;
      }
      if (rawSecret.length < 12 || rawSecret.length > 256 || /\s/.test(rawSecret)) {
        res.status(400).json({ ok: false, error: 'فرمت API Secret صرافی تبدیل معتبر نیست.' });
        return;
      }
      apiKeyEnc = encryptSecret(rawKey, activeEncKey);
      apiSecretEnc = encryptSecret(rawSecret, activeEncKey);
      apiKeyMasked = maskApiKey(rawKey);
    } else if (!existing) {
      res.status(400).json({ ok: false, error: 'لطفاً هر دو فیلد API Key و API Secret صرافی تبدیل را وارد کنید.' });
      return;
    }

    const orderSizeUnit: TabdealOrderSizeUnit = body.orderSizeUnit === 'base' ? 'base' : 'usdt';
    const marginMode: TabdealMarginMode = body.marginMode === 'cross' ? 'cross' : 'isolated';
    const rawLev = Number(body.leverage ?? existing?.leverage ?? 10);
    const leverage = Number.isFinite(rawLev) ? Math.max(1, Math.min(125, Math.round(rawLev))) : 10;

    const updated: TabdealCredentialRecord = {
      ownerHash,
      apiKeyEnc,
      apiSecretEnc,
      apiKeyMasked,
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
        marketMode: 'futures',
        orderSizeUnit: updated.orderSizeUnit,
        leverage: updated.leverage,
        marginMode: updated.marginMode,
        updatedAt: updated.updatedAt,
        serverIp,
      } satisfies TabdealPublicStatus,
    });
  });

  // 3. Delete stored Tabdeal credentials
  app.delete('/api/tabdeal/credentials', (req, res) => {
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
    livePositionsCache.delete(ownerHash);
    res.json({ ok: true });
  });

  // 4. Safe read-only connection & USDT futures balance test
  app.post('/api/tabdeal/test', async (req, res) => {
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

    const body = (req.body || {}) as { apiKey?: string; apiSecret?: string };
    let apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    let apiSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';

    if (!apiKey || !apiSecret) {
      const stored = getDecryptedCredentials(ownerHash);
      if (!stored) {
        res.status(400).json({
          ok: false,
          error: 'ابتدا API Key و API Secret صرافی تبدیل را وارد یا ذخیره کنید.',
        });
        return;
      }
      apiKey = stored.apiKey;
      apiSecret = stored.apiSecret;
    }

    const result = await testTabdealConnection({ apiKey, apiSecret });
    res.json(result);
  });

  // 5. Execute manual Futures order from On-Chart Quick Trade Bar
  app.post('/api/tabdeal/trade/order', async (req, res) => {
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
      price?: number;
      orderSize?: string | number;
      orderSizeUnit?: string;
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
    const marginModeOverride: TabdealMarginMode | undefined =
      body.marginMode === 'cross' ? 'cross' : body.marginMode === 'isolated' ? 'isolated' : undefined;
    const orderSizeUnitOverride: TabdealOrderSizeUnit =
      body.orderSizeUnit === 'base' ? 'base' : 'usdt';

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

    const result = await executeTabdealOrder({
      ownerHash,
      isTest: false,
      pairLabel: pairLabel || symbol || 'BTC/USDT.P',
      symbol,
      action: body.action,
      orderType,
      price: priceNum,
      orderSize: String(sizeNum),
      isExit: Boolean(body.isExit),
      closedDirection:
        body.closedDirection === 'long' || body.closedDirection === 'short' ? body.closedDirection : undefined,
      marketModeOverride: 'futures',
      leverageOverride,
      marginModeOverride,
      orderSizeUnitOverride,
    });

    res.status(result.ok ? 200 : 400).json(result);
  });

  // 6. Cancel open Tabdeal Futures order by orderId
  app.post('/api/tabdeal/trade/cancel', async (req, res) => {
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
      orderId?: string;
    };

    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!/^[A-Za-z0-9\-_.]{1,80}$/.test(orderId)) {
      res.status(400).json({ ok: false, error: 'شناسه سفارش معتبر نیست.' });
      return;
    }

    const pairLabel = typeof body.pairLabel === 'string' ? body.pairLabel.trim().slice(0, 40) : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 40) : undefined;

    const result = await cancelTabdealOrder({
      ownerHash,
      pairLabel: pairLabel || symbol || 'BTC/USDT.P',
      symbol,
      orderId,
    });

    res.status(result.ok ? 200 : 400).json(result);
  });

  // 7. Live Tabdeal Futures open positions & open orders snapshot
  app.get('/api/tabdeal/positions', async (req, res) => {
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
    const snapshot = await fetchAllTabdealLivePositionsAndOrders(ownerHash, forceFresh);
    res.status(snapshot.ok ? 200 : 502).json(snapshot);
  });
}
