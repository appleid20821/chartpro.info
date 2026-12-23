import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request } from 'express';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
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

export type HyperliquidOrderSizeUnit = 'usdt' | 'base';
export type HyperliquidMarginMode = 'isolated' | 'cross';

export interface HyperliquidCredentialRecord {
  ownerHash: string;
  accountAddress: string; // Main 0x... wallet address (used for /info queries)
  apiPrivateKeyEnc: string; // AES-256-GCM encrypted API/Agent wallet private key
  apiWalletAddress: string; // Derived 0x... address of the API/Agent wallet
  accountAddressMasked: string;
  orderSizeUnit: HyperliquidOrderSizeUnit;
  leverage: number;
  marginMode: HyperliquidMarginMode;
  updatedAt: number;
}

interface HyperliquidStoreFile {
  version: 1;
  records: HyperliquidCredentialRecord[];
}

export interface HyperliquidPublicStatus {
  configured: boolean;
  accountAddressMasked: string;
  apiWalletAddressMasked: string;
  marketMode: 'futures';
  orderSizeUnit: HyperliquidOrderSizeUnit;
  leverage: number;
  marginMode: HyperliquidMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface HyperliquidTestResult {
  ok: boolean;
  marketMode: 'futures';
  statusCode?: number;
  usdcAvailable?: string;
  usdcTotal?: string;
  openPositionsCount?: number;
  agentAuthorized?: boolean;
  agentValidUntil?: number | null;
  resolvedAccountAddress?: string;
  accountMode?: string;
  summaryFa: string;
  error?: string;
}

export interface HyperliquidOrderExecutionInput {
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
  marginModeOverride?: HyperliquidMarginMode;
  orderSizeUnitOverride?: HyperliquidOrderSizeUnit;
  credentialOverride?: {
    accountAddress: string;
    apiPrivateKeyHex: string;
    orderSizeUnit: HyperliquidOrderSizeUnit;
    leverage: number;
    marginMode: HyperliquidMarginMode;
  };
}

export interface HyperliquidOrderExecutionResult {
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

export interface HyperliquidLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: HyperliquidMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface HyperliquidLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: HyperliquidMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface HyperliquidLivePositionsResponse {
  ok: boolean;
  configured: boolean;
  positions: HyperliquidLivePositionSnapshot[];
  openOrders: HyperliquidLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

interface HyperliquidAssetMeta {
  index: number;
  name: string; // e.g. BTC, ETH, SOL, kPEPE
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
}

const HYPERLIQUID_API_BASE = 'https://api.hyperliquid.xyz';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 30;
const POLL_RATE_MAX_PER_MIN = 240;
const META_CACHE_TTL_MS = 5 * 60_000;

const rateBuckets = new Map<string, number[]>();
const pollRateBuckets = new Map<string, number[]>();
const livePositionsCache = new Map<string, { fetchedAt: number; payload: HyperliquidLivePositionsResponse }>();
const livePositionsInFlight = new Map<string, Promise<HyperliquidLivePositionsResponse>>();

let metaCache: { fetchedAt: number; byName: Map<string, HyperliquidAssetMeta>; list: HyperliquidAssetMeta[] } | null = null;
let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedRecords: HyperliquidCredentialRecord[] = [];
let lastUsedNonce = 0;

function nextHyperliquidNonce(): number {
  const now = Date.now();
  lastUsedNonce = now > lastUsedNonce ? now : lastUsedNonce + 1;
  return lastUsedNonce;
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

function maskEthAddress(addr: string): string {
  const clean = addr.trim();
  if (clean.length < 12) return clean;
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

function normalizeEthAddress(raw: string): string | null {
  const clean = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) return null;
  return clean.toLowerCase();
}

function normalizePrivateKeyHex(raw: string): string | null {
  const clean = raw.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) return null;
  if (/^0{64}$/.test(clean)) return null;
  return clean.toLowerCase();
}

function deriveAddressFromPrivateKey(privHexNo0x: string): string {
  const privBytes = Buffer.from(privHexNo0x, 'hex');
  const pubUncompressed = secp256k1.getPublicKey(privBytes, false); // 65 bytes (0x04 + X + Y)
  const hash = keccak_256(pubUncompressed.slice(1));
  return `0x${Buffer.from(hash.slice(-20)).toString('hex')}`;
}

function clampLeverage(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 10;
  return Math.max(1, Math.min(50, n));
}

function normalizeMarginMode(raw: unknown): HyperliquidMarginMode {
  return String(raw || '').toLowerCase() === 'cross' ? 'cross' : 'isolated';
}

function normalizeSizeUnit(raw: unknown): HyperliquidOrderSizeUnit {
  return String(raw || '').toLowerCase() === 'base' ? 'base' : 'usdt';
}

function parseFiniteNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function getStorePath(): string {
  return path.join(activeCacheDir, 'hyperliquid-credentials.json');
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
    const parsed = JSON.parse(raw) as Partial<HyperliquidStoreFile>;
    if (Array.isArray(parsed.records)) {
      cachedRecords = parsed.records.filter(
        (r): r is HyperliquidCredentialRecord =>
          Boolean(
            r &&
              typeof r.ownerHash === 'string' &&
              typeof r.accountAddress === 'string' &&
              typeof r.apiPrivateKeyEnc === 'string'
          )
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
    const storePath = getStorePath();
    const tmpPath = `${storePath}.tmp`;
    const payload: HyperliquidStoreFile = {
      version: 1,
      records: cachedRecords,
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, storePath);
  } catch {
    // non-fatal
  }
}

function findRecord(ownerHash: string): HyperliquidCredentialRecord | undefined {
  return cachedRecords.find((r) => r.ownerHash === ownerHash);
}

function getDecryptedCredentials(ownerHash: string): {
  accountAddress: string;
  apiPrivateKeyHex: string;
  apiWalletAddress: string;
  record: HyperliquidCredentialRecord;
} | null {
  if (!activeEncKey) return null;
  const record = findRecord(ownerHash);
  if (!record) return null;
  const rawPriv = decryptSecret(record.apiPrivateKeyEnc, activeEncKey);
  const privHex = normalizePrivateKeyHex(rawPriv);
  if (!privHex || !record.accountAddress) return null;
  const apiWalletAddress = record.apiWalletAddress || deriveAddressFromPrivateKey(privHex);
  return {
    accountAddress: record.accountAddress,
    apiPrivateKeyHex: privHex,
    apiWalletAddress,
    record,
  };
}

export function getDecryptedHyperliquidLegacyRecord(ownerHash: string): {
  accountAddress: string;
  apiPrivateKeyHex: string;
  apiWalletAddress: string;
  orderSizeUnit: HyperliquidOrderSizeUnit;
  leverage: number;
  marginMode: HyperliquidMarginMode;
  updatedAt: number;
} | null {
  const c = getDecryptedCredentials(ownerHash);
  if (!c) return null;
  return {
    accountAddress: c.accountAddress,
    apiPrivateKeyHex: c.apiPrivateKeyHex,
    apiWalletAddress: c.apiWalletAddress,
    orderSizeUnit: c.record.orderSizeUnit,
    leverage: c.record.leverage,
    marginMode: c.record.marginMode,
    updatedAt: c.record.updatedAt,
  };
}

export function setHyperliquidActiveCredentialsFromProfile(
  ownerHash: string,
  params: {
    accountAddress: string;
    apiPrivateKeyHex: string;
    orderSizeUnit: HyperliquidOrderSizeUnit;
    leverage: number;
    marginMode: HyperliquidMarginMode;
  }
): void {
  if (!ownerHash || !activeEncKey) return;
  const privHex = normalizePrivateKeyHex(params.apiPrivateKeyHex);
  if (!privHex) return;
  const apiWalletAddress = deriveAddressFromPrivateKey(privHex);
  const accountAddress = normalizeEthAddress(params.accountAddress) || apiWalletAddress;
  const idx = cachedRecords.findIndex((r) => r.ownerHash === ownerHash);
  const next: HyperliquidCredentialRecord = {
    ownerHash,
    accountAddress,
    apiPrivateKeyEnc: encryptSecret(privHex, activeEncKey),
    apiWalletAddress,
    accountAddressMasked: maskEthAddress(accountAddress),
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

export function hasHyperliquidCredentials(ownerHash: string): boolean {
  return Boolean(findRecord(ownerHash));
}

export function getHyperliquidAccountTradingConfig(ownerHash: string): {
  configured: boolean;
  marketMode: 'futures';
  leverage: number;
  marginMode: HyperliquidMarginMode;
  orderSizeUnit: HyperliquidOrderSizeUnit;
} | null {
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

function toPublicStatus(
  rec: HyperliquidCredentialRecord | undefined,
  serverIp: string | null
): HyperliquidPublicStatus {
  if (!rec) {
    return {
      configured: false,
      accountAddressMasked: '',
      apiWalletAddressMasked: '',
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
    accountAddressMasked: rec.accountAddressMasked || maskEthAddress(rec.accountAddress),
    apiWalletAddressMasked: rec.apiWalletAddress ? maskEthAddress(rec.apiWalletAddress) : '',
    marketMode: 'futures',
    orderSizeUnit: normalizeSizeUnit(rec.orderSizeUnit),
    leverage: clampLeverage(rec.leverage),
    marginMode: normalizeMarginMode(rec.marginMode),
    updatedAt: rec.updatedAt || null,
    serverIp,
  };
}

/* -------------------------------------------------------------------------- */
/*  Minimal, spec-compliant MessagePack encoder (preserves JS property order)  */
/* -------------------------------------------------------------------------- */

function encodeMsgpack(value: unknown): Buffer {
  const chunks: Buffer[] = [];

  const write = (v: unknown): void => {
    if (v === null || v === undefined) {
      chunks.push(Buffer.from([0xc0]));
      return;
    }
    if (typeof v === 'boolean') {
      chunks.push(Buffer.from([v ? 0xc3 : 0xc2]));
      return;
    }
    if (typeof v === 'number') {
      if (Number.isInteger(v)) {
        if (v >= 0) {
          if (v <= 0x7f) {
            chunks.push(Buffer.from([v]));
          } else if (v <= 0xff) {
            chunks.push(Buffer.from([0xcc, v]));
          } else if (v <= 0xffff) {
            const b = Buffer.alloc(3);
            b[0] = 0xcd;
            b.writeUInt16BE(v, 1);
            chunks.push(b);
          } else if (v <= 0xffffffff) {
            const b = Buffer.alloc(5);
            b[0] = 0xce;
            b.writeUInt32BE(v, 1);
            chunks.push(b);
          } else {
            const b = Buffer.alloc(9);
            b[0] = 0xcf;
            b.writeBigUInt64BE(BigInt(v), 1);
            chunks.push(b);
          }
        } else if (v >= -32) {
          chunks.push(Buffer.from([v & 0xff]));
        } else if (v >= -128) {
          const b = Buffer.alloc(2);
          b[0] = 0xd0;
          b.writeInt8(v, 1);
          chunks.push(b);
        } else if (v >= -32768) {
          const b = Buffer.alloc(3);
          b[0] = 0xd1;
          b.writeInt16BE(v, 1);
          chunks.push(b);
        } else if (v >= -2147483648) {
          const b = Buffer.alloc(5);
          b[0] = 0xd2;
          b.writeInt32BE(v, 1);
          chunks.push(b);
        } else {
          const b = Buffer.alloc(9);
          b[0] = 0xd3;
          b.writeBigInt64BE(BigInt(v), 1);
          chunks.push(b);
        }
      } else {
        const b = Buffer.alloc(9);
        b[0] = 0xcb;
        b.writeDoubleBE(v, 1);
        chunks.push(b);
      }
      return;
    }
    if (typeof v === 'bigint') {
      const b = Buffer.alloc(9);
      if (v >= 0n) {
        b[0] = 0xcf;
        b.writeBigUInt64BE(v, 1);
      } else {
        b[0] = 0xd3;
        b.writeBigInt64BE(v, 1);
      }
      chunks.push(b);
      return;
    }
    if (typeof v === 'string') {
      const strBuf = Buffer.from(v, 'utf8');
      const len = strBuf.length;
      if (len <= 31) {
        chunks.push(Buffer.from([0xa0 | len]), strBuf);
      } else if (len <= 0xff) {
        chunks.push(Buffer.from([0xd9, len]), strBuf);
      } else if (len <= 0xffff) {
        const h = Buffer.alloc(3);
        h[0] = 0xda;
        h.writeUInt16BE(len, 1);
        chunks.push(h, strBuf);
      } else {
        const h = Buffer.alloc(5);
        h[0] = 0xdb;
        h.writeUInt32BE(len, 1);
        chunks.push(h, strBuf);
      }
      return;
    }
    if (Array.isArray(v)) {
      const len = v.length;
      if (len <= 15) {
        chunks.push(Buffer.from([0x90 | len]));
      } else if (len <= 0xffff) {
        const h = Buffer.alloc(3);
        h[0] = 0xdc;
        h.writeUInt16BE(len, 1);
        chunks.push(h);
      } else {
        const h = Buffer.alloc(5);
        h[0] = 0xdd;
        h.writeUInt32BE(len, 1);
        chunks.push(h);
      }
      for (const item of v) {
        write(item);
      }
      return;
    }
    if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
      const len = entries.length;
      if (len <= 15) {
        chunks.push(Buffer.from([0x80 | len]));
      } else if (len <= 0xffff) {
        const h = Buffer.alloc(3);
        h[0] = 0xde;
        h.writeUInt16BE(len, 1);
        chunks.push(h);
      } else {
        const h = Buffer.alloc(5);
        h[0] = 0xdf;
        h.writeUInt32BE(len, 1);
        chunks.push(h);
      }
      for (const [k, val] of entries) {
        write(k);
        write(val);
      }
      return;
    }
    throw new Error(`Unsupported msgpack value type: ${typeof v}`);
  };

  write(value);
  return Buffer.concat(chunks);
}

/* -------------------------------------------------------------------------- */
/*  Hyperliquid EIP-712 Phantom Agent L1 Action Signer                        */
/* -------------------------------------------------------------------------- */

const EIP712_DOMAIN_TYPEHASH = Buffer.from(
  keccak_256(
    Buffer.from('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)', 'utf8')
  )
);
const EIP712_AGENT_TYPEHASH = Buffer.from(
  keccak_256(Buffer.from('Agent(string source,bytes32 connectionId)', 'utf8'))
);
const EIP712_EXCHANGE_DOMAIN_SEPARATOR = (() => {
  const nameHash = Buffer.from(keccak_256(Buffer.from('Exchange', 'utf8')));
  const versionHash = Buffer.from(keccak_256(Buffer.from('1', 'utf8')));
  const chainIdWord = Buffer.alloc(32);
  chainIdWord.writeBigUInt64BE(1337n, 24);
  const verifyingContractWord = Buffer.alloc(32); // 0x0000...0000
  return Buffer.from(
    keccak_256(
      Buffer.concat([
        EIP712_DOMAIN_TYPEHASH,
        nameHash,
        versionHash,
        chainIdWord,
        verifyingContractWord,
      ])
    )
  );
})();
const MAINNET_SOURCE_HASH = Buffer.from(keccak_256(Buffer.from('a', 'utf8')));

function signHyperliquidL1Action(
  action: Record<string, unknown>,
  nonce: number,
  privHexNo0x: string
): { r: string; s: string; v: number } {
  const encodedAction = encodeMsgpack(action);
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(BigInt(nonce), 0);
  const vaultMarker = Buffer.from([0x00]); // no vaultAddress

  const connectionId = Buffer.from(
    keccak_256(Buffer.concat([encodedAction, nonceBuf, vaultMarker]))
  );

  const structHash = Buffer.from(
    keccak_256(Buffer.concat([EIP712_AGENT_TYPEHASH, MAINNET_SOURCE_HASH, connectionId]))
  );

  const digest = keccak_256(
    Buffer.concat([Buffer.from([0x19, 0x01]), EIP712_EXCHANGE_DOMAIN_SEPARATOR, structHash])
  );

  const privBytes = Buffer.from(privHexNo0x, 'hex');
  const recoveredSig = secp256k1.sign(digest, privBytes, {
    prehash: false,
    lowS: true,
    format: 'recovered',
  });

  const v = 27 + recoveredSig[0];
  const r = `0x${Buffer.from(recoveredSig.slice(1, 33)).toString('hex')}`;
  const s = `0x${Buffer.from(recoveredSig.slice(33, 65)).toString('hex')}`;
  return { r, s, v };
}

/* -------------------------------------------------------------------------- */
/*  Hyperliquid REST transport (/info & /exchange)                            */
/* -------------------------------------------------------------------------- */

async function callHyperliquidInfo<T = unknown>(
  body: Record<string, unknown>,
  timeoutMs = 10_000
): Promise<{ ok: boolean; httpStatus: number; data: T | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${HYPERLIQUID_API_BASE}/info`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        data: null,
        error: text.slice(0, 200) || `HTTP ${res.status}`,
      };
    }
    const parsed = text ? (JSON.parse(text) as T) : null;
    return { ok: true, httpStatus: res.status, data: parsed };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      httpStatus: isAbort ? 504 : 502,
      data: null,
      error: isAbort ? 'Timeout connecting to Hyperliquid' : err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callHyperliquidExchange(
  action: Record<string, unknown>,
  privHexNo0x: string
): Promise<{ ok: boolean; httpStatus: number; response?: unknown; error?: string }> {
  const nonce = nextHyperliquidNonce();
  const signature = signHyperliquidL1Action(action, nonce, privHexNo0x);
  const payload = {
    action,
    nonce,
    signature,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${HYPERLIQUID_API_BASE}/exchange`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      return {
        ok: false,
        httpStatus: res.status,
        error: text.slice(0, 200) || `HTTP ${res.status}`,
      };
    }
    if (!res.ok || parsed.status !== 'ok') {
      const errMsg =
        typeof parsed.response === 'string'
          ? parsed.response
          : typeof parsed.error === 'string'
            ? parsed.error
            : JSON.stringify(parsed.response ?? parsed).slice(0, 220);
      return { ok: false, httpStatus: res.status, response: parsed.response, error: errMsg };
    }
    return { ok: true, httpStatus: res.status, response: parsed.response };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      httpStatus: isAbort ? 504 : 502,
      error: isAbort ? 'Timeout connecting to Hyperliquid Exchange' : err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

function translateHyperliquidErrorFa(rawMsg: string): string {
  const msg = (rawMsg || '').trim();
  const lower = msg.toLowerCase();
  if (lower.includes('does not exist') && lower.includes('user')) {
    return 'این کیف پول در Hyperliquid هنوز فعال نیست یا موجودی USDC ندارد. ابتدا از طریق دکمه Deposit در app.hyperliquid.xyz مقداری USDC واریز کنید.';
  }
  if (lower.includes('agent') && (lower.includes('does not exist') || lower.includes('not registered') || lower.includes('expired') || lower.includes('unauthorized'))) {
    return 'کلید API Wallet در Hyperliquid تایید (Authorize) نشده یا منقضی شده است. در صفحه app.hyperliquid.xyz/API کلید را Authorize کنید و آدرس کیف پول اصلی خود را درست وارد نمایید.';
  }
  if (lower.includes('insufficient margin') || lower.includes('not enough') || lower.includes('insufficient')) {
    return 'موجودی آزاد (USDC) در حساب فیوچرز Hyperliquid برای این سفارش کافی نیست.';
  }
  if (lower.includes('minimum') || lower.includes('10') && lower.includes('value')) {
    return `حداقل ارزش سفارش در Hyperliquid معادل ۱۰ دلار (با احتساب اهرم) است (${msg}).`;
  }
  if (lower.includes('tick') || lower.includes('divisible') || lower.includes('invalid price')) {
    return `قیمت سفارش با دقت مجاز Hyperliquid مطابقت نداشت (${msg}).`;
  }
  if (lower.includes('order could not immediately match') || lower.includes('no liquidity')) {
    return 'سفارش مارکت (IOC) در محدوده قیمت فعلی پر نشد؛ لطفاً مجدداً تلاش کنید.';
  }
  if (lower.includes('reduce only') || lower.includes('reduceonly')) {
    return `سفارش بستن پوزیشن رد شد (${msg}).`;
  }
  if (lower.includes('timeout')) {
    return 'پاسخ از سرور Hyperliquid به موقع دریافت نشد (Timeout).';
  }
  return msg ? `خطای Hyperliquid: ${msg}` : 'درخواست توسط صرافی Hyperliquid رد شد.';
}

/* -------------------------------------------------------------------------- */
/*  Hyperliquid Asset Metadata, Symbol Resolution & Tick/Precision Formatting */
/* -------------------------------------------------------------------------- */

async function getHyperliquidMeta(): Promise<{
  byName: Map<string, HyperliquidAssetMeta>;
  list: HyperliquidAssetMeta[];
}> {
  const now = Date.now();
  if (metaCache && now - metaCache.fetchedAt < META_CACHE_TTL_MS && metaCache.list.length > 0) {
    return metaCache;
  }

  const res = await callHyperliquidInfo<{
    universe?: Array<{
      name?: string;
      szDecimals?: number;
      maxLeverage?: number;
      onlyIsolated?: boolean;
    }>;
  }>({ type: 'meta' });

  if (res.ok && res.data && Array.isArray(res.data.universe)) {
    const byName = new Map<string, HyperliquidAssetMeta>();
    const list: HyperliquidAssetMeta[] = [];
    res.data.universe.forEach((item, index) => {
      const name = String(item.name || '').trim();
      if (!name) return;
      const meta: HyperliquidAssetMeta = {
        index,
        name,
        szDecimals: Number.isFinite(Number(item.szDecimals)) ? Math.max(0, Math.min(6, Math.round(Number(item.szDecimals)))) : 2,
        maxLeverage: Number.isFinite(Number(item.maxLeverage)) ? Math.max(1, Math.round(Number(item.maxLeverage))) : 20,
        onlyIsolated: Boolean(item.onlyIsolated),
      };
      byName.set(name.toUpperCase(), meta);
      list.push(meta);
    });
    metaCache = { fetchedAt: now, byName, list };
    return metaCache;
  }

  if (metaCache) return metaCache;
  return { byName: new Map(), list: [] };
}

function extractBaseCoinCandidate(rawSymbol?: string, pairLabel?: string): string {
  const src = (rawSymbol || pairLabel || '').trim().toUpperCase();
  const stripped = src
    .replace(/^(TABDEAL_FUTURES:|MEXC_FUTURES:|BINGX_FUTURES:|HYPERLIQUID_FUTURES:|CEX:)/i, '')
    .replace(/\.P$/i, '')
    .replace(/PERP$/i, '')
    .trim();

  if (stripped.includes('/') || stripped.includes('-') || stripped.includes('_')) {
    const parts = stripped.split(/[-/_]+/).filter(Boolean);
    if (parts[0]) return parts[0].replace(/[^A-Z0-9]/g, '');
  }

  const compact = stripped.replace(/[^A-Z0-9]/g, '');
  for (const quote of ['USDT', 'USDC', 'USD', 'BUSD', 'FDUSD']) {
    if (compact.endsWith(quote) && compact.length > quote.length) {
      return compact.slice(0, compact.length - quote.length);
    }
  }
  return compact || 'BTC';
}

async function resolveHyperliquidAsset(
  rawSymbol?: string,
  pairLabel?: string
): Promise<{ meta: HyperliquidAssetMeta | null; baseCandidate: string; isKScaled: boolean }> {
  const baseCandidate = extractBaseCoinCandidate(rawSymbol, pairLabel);
  const { byName } = await getHyperliquidMeta();

  // Direct match (e.g. BTC, ETH, SOL, kPEPE)
  const direct = byName.get(baseCandidate);
  if (direct) {
    return { meta: direct, baseCandidate, isKScaled: direct.name.startsWith('k') };
  }

  // 1000PEPE -> kPEPE
  if (baseCandidate.startsWith('1000')) {
    const kName = `K${baseCandidate.slice(4)}`;
    const kMatch = byName.get(kName);
    if (kMatch) {
      return { meta: kMatch, baseCandidate, isKScaled: true };
    }
  }

  // PEPE -> kPEPE (when chart shows PEPE/USDT)
  const kDirect = byName.get(`K${baseCandidate}`);
  if (kDirect) {
    return { meta: kDirect, baseCandidate, isKScaled: true };
  }

  return { meta: null, baseCandidate, isKScaled: false };
}

function trimZeros(str: string): string {
  if (!str.includes('.')) return str;
  return str.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

/**
 * Formats a Hyperliquid perpetual order price:
 * - Max 5 significant figures (unless integer)
 * - Max (6 - szDecimals) decimal places
 * - No trailing zeros
 */
function formatHyperliquidPrice(price: number, szDecimals: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  const maxDecimals = Math.max(0, 6 - szDecimals);
  // Integers of any length are valid; otherwise round to max 5 significant figures
  if (price >= 100_000) {
    return String(Math.round(price));
  }
  const sigRounded = Number(price.toPrecision(5));
  return trimZeros(sigRounded.toFixed(maxDecimals));
}

function formatHyperliquidSize(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0';
  const step = Math.pow(10, -szDecimals);
  const floored = Math.floor(size / step + 1e-12) * step;
  return trimZeros(floored.toFixed(szDecimals));
}

async function fetchHyperliquidMidPrice(coinName: string): Promise<number> {
  const res = await callHyperliquidInfo<Record<string, string>>({ type: 'allMids' }, 6_000);
  if (res.ok && res.data && typeof res.data === 'object') {
    const raw = res.data[coinName];
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/* -------------------------------------------------------------------------- */
/*  Clearinghouse State & Open Orders Parsing                                 */
/* -------------------------------------------------------------------------- */

interface RawHlAssetPosition {
  type?: string;
  position?: {
    coin?: string;
    szi?: string;
    entryPx?: string;
    positionValue?: string;
    marginUsed?: string;
    liquidationPx?: string | null;
    leverage?: {
      type?: string;
      value?: number;
    };
  };
}

interface RawHlClearinghouseState {
  marginSummary?: {
    accountValue?: string;
    totalMarginUsed?: string;
    totalNtlPos?: string;
  };
  crossMarginSummary?: {
    accountValue?: string;
  };
  withdrawable?: string;
  assetPositions?: RawHlAssetPosition[];
}

interface RawHlSpotBalance {
  coin?: string;
  token?: number;
  total?: string;
  hold?: string;
}

interface RawHlSpotClearinghouseState {
  balances?: RawHlSpotBalance[];
  tokenToAvailableAfterMaintenance?: Array<[number, string]>;
}

interface RawHlUserRole {
  role?: string;
  data?: {
    user?: string;
  };
}

async function lookupHyperliquidUserRole(
  address: string
): Promise<{ role: string; masterUser: string | null }> {
  const normalized = normalizeEthAddress(address);
  if (!normalized) return { role: 'unknown', masterUser: null };
  const res = await callHyperliquidInfo<RawHlUserRole>(
    { type: 'userRole', user: normalized },
    8_000
  );
  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return { role: 'unknown', masterUser: null };
  }
  const role = typeof res.data.role === 'string' ? res.data.role.trim() : 'unknown';
  const masterUser =
    role === 'agent' && typeof res.data.data?.user === 'string'
      ? normalizeEthAddress(res.data.data.user)
      : null;
  return { role, masterUser };
}

async function ensureDecryptedCredentials(ownerHash: string): Promise<{
  accountAddress: string;
  apiPrivateKeyHex: string;
  apiWalletAddress: string;
  record: HyperliquidCredentialRecord;
} | null> {
  const creds = getDecryptedCredentials(ownerHash);
  if (!creds) return null;

  // Self-heal records where the user pasted the API Wallet (agent) address into Main Account Address
  if (creds.accountAddress.toLowerCase() === creds.apiWalletAddress.toLowerCase()) {
    const roleInfo = await lookupHyperliquidUserRole(creds.apiWalletAddress).catch(() => ({
      role: 'unknown',
      masterUser: null,
    }));
    if (roleInfo.masterUser && roleInfo.masterUser !== creds.accountAddress.toLowerCase()) {
      creds.record.accountAddress = roleInfo.masterUser;
      creds.record.accountAddressMasked = maskEthAddress(roleInfo.masterUser);
      creds.record.updatedAt = Date.now();
      persistStore();
      livePositionsCache.delete(ownerHash);
      return {
        ...creds,
        accountAddress: roleInfo.masterUser,
      };
    }
  }

  return creds;
}

interface ParsedHlPosition {
  coin: string;
  side: 'long' | 'short';
  absQty: number;
  entryPrice: number;
  leverage: number;
  marginMode: HyperliquidMarginMode;
  marginUsd: number;
  notionalUsd: number;
  liquidationPrice: number | null;
}

function parseHlPositions(state: RawHlClearinghouseState | null): ParsedHlPosition[] {
  if (!state || !Array.isArray(state.assetPositions)) return [];
  const out: ParsedHlPosition[] = [];
  for (const wrapper of state.assetPositions) {
    const p = wrapper?.position;
    if (!p || !p.coin) continue;
    const szi = parseFiniteNum(p.szi);
    const absQty = Math.abs(szi);
    if (absQty <= 0) continue;
    const side: 'long' | 'short' = szi >= 0 ? 'long' : 'short';
    const entryPrice = parseFiniteNum(p.entryPx);
    const leverage = clampLeverage(p.leverage?.value ?? 10);
    const marginMode: HyperliquidMarginMode =
      String(p.leverage?.type || '').toLowerCase() === 'cross' ? 'cross' : 'isolated';
    const notionalUsd = Math.abs(parseFiniteNum(p.positionValue)) || absQty * entryPrice;
    const marginUsd = parseFiniteNum(p.marginUsed) || (leverage > 0 ? notionalUsd / leverage : notionalUsd);
    const liqNum = parseFiniteNum(p.liquidationPx);
    out.push({
      coin: String(p.coin).trim(),
      side,
      absQty,
      entryPrice,
      leverage,
      marginMode,
      marginUsd,
      notionalUsd,
      liquidationPrice: liqNum > 0 ? liqNum : null,
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Public Operations: Test, Positions Monitor, Execute Order, Cancel Order   */
/* -------------------------------------------------------------------------- */

export async function testHyperliquidConnection(params: {
  accountAddress?: string;
  apiPrivateKeyHex: string;
}): Promise<HyperliquidTestResult> {
  const rawAccountInput = (params.accountAddress || '').trim();
  let normalizedInputAccount: string | null = null;
  if (rawAccountInput) {
    normalizedInputAccount = normalizeEthAddress(rawAccountInput);
    if (!normalizedInputAccount) {
      return {
        ok: false,
        marketMode: 'futures',
        statusCode: 400,
        summaryFa: '',
        error: 'آدرس کیف پول اصلی (Account Address) معتبر نیست (باید با 0x شروع شود و ۴۲ کاراکتر باشد).',
      };
    }
  }

  const privHex = normalizePrivateKeyHex(params.apiPrivateKeyHex);
  if (!privHex) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: 400,
      summaryFa: '',
      error: 'فرمت کلید خصوصی API Wallet معتبر نیست (باید ۶۴ کاراکتر هگز باشد).',
    };
  }

  let derivedAgentAddr: string;
  try {
    derivedAgentAddr = deriveAddressFromPrivateKey(privHex).toLowerCase();
  } catch {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: 400,
      summaryFa: '',
      error: 'کلید خصوصی API Wallet نامعتبر است.',
    };
  }

  let accountAddress = normalizedInputAccount || '';
  let autoResolvedMaster = false;

  // If accountAddress is omitted OR accidentally set to the API Wallet (agent) address,
  // automatically resolve the real master account from Hyperliquid userRole.
  if (!accountAddress || accountAddress === derivedAgentAddr) {
    const roleInfo = await lookupHyperliquidUserRole(derivedAgentAddr);
    if (roleInfo.masterUser) {
      accountAddress = roleInfo.masterUser;
      autoResolvedMaster = !normalizedInputAccount || normalizedInputAccount !== roleInfo.masterUser;
    } else if (!accountAddress) {
      if (roleInfo.role === 'user') {
        accountAddress = derivedAgentAddr;
      } else {
        return {
          ok: false,
          marketMode: 'futures',
          statusCode: 403,
          agentAuthorized: false,
          summaryFa: '',
          error: `کلید API Wallet (${maskEthAddress(derivedAgentAddr)}) هنوز به هیچ حسابی در Hyperliquid متصل (Authorize) نشده است. ابتدا در app.hyperliquid.xyz/API دکمه Authorize API Wallet را بزنید.`,
        };
      }
    }
  }

  const [stateRes, spotRes, abstractionRes, agentsRes] = await Promise.all([
    callHyperliquidInfo<RawHlClearinghouseState>({ type: 'clearinghouseState', user: accountAddress }),
    callHyperliquidInfo<RawHlSpotClearinghouseState>({ type: 'spotClearinghouseState', user: accountAddress }),
    callHyperliquidInfo<string>({ type: 'userAbstraction', user: accountAddress }),
    callHyperliquidInfo<Array<{ name?: string; address?: string; validUntil?: number }>>({
      type: 'extraAgents',
      user: accountAddress,
    }),
  ]);

  if (!stateRes.ok || !stateRes.data) {
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: stateRes.httpStatus,
      summaryFa: '',
      error: translateHyperliquidErrorFa(stateRes.error || 'خطا در ارتباط با Hyperliquid'),
    };
  }

  const isMainWalletKey = derivedAgentAddr === accountAddress;
  const agents = Array.isArray(agentsRes.data) ? agentsRes.data : [];
  const matchedAgent = agents.find(
    (a) => typeof a?.address === 'string' && a.address.toLowerCase() === derivedAgentAddr
  );
  const now = Date.now();
  const agentAuthorized =
    isMainWalletKey || Boolean(matchedAgent && (!matchedAgent.validUntil || matchedAgent.validUntil > now));

  if (!agentAuthorized) {
    const expiredNote =
      matchedAgent && matchedAgent.validUntil && matchedAgent.validUntil <= now
        ? 'منقضی شده است'
        : 'تایید (Authorize) نشده است';
    return {
      ok: false,
      marketMode: 'futures',
      statusCode: 403,
      agentAuthorized: false,
      summaryFa: '',
      error: `کلید API Wallet (${maskEthAddress(derivedAgentAddr)}) برای حساب ${maskEthAddress(accountAddress)} در Hyperliquid ${expiredNote}. مطمئن شوید کلید را در app.hyperliquid.xyz/API با دکمه Authorize ثبت کرده‌اید (کادر آدرس کیف پول اصلی را می‌توانید خالی بگذارید تا خودکار تشخیص داده شود).`,
    };
  }

  const perpTotal = parseFiniteNum(stateRes.data.marginSummary?.accountValue);
  const perpAvail = parseFiniteNum(stateRes.data.withdrawable);

  let spotUsdcTotal = 0;
  let spotUsdcHold = 0;
  let spotUsdcAvailMaint = 0;
  if (spotRes.ok && spotRes.data) {
    const balances = Array.isArray(spotRes.data.balances) ? spotRes.data.balances : [];
    const usdcRow = balances.find(
      (b) => String(b?.coin || '').toUpperCase() === 'USDC' || Number(b?.token) === 0
    );
    if (usdcRow) {
      spotUsdcTotal = parseFiniteNum(usdcRow.total);
      spotUsdcHold = parseFiniteNum(usdcRow.hold);
    }
    const maintList = Array.isArray(spotRes.data.tokenToAvailableAfterMaintenance)
      ? spotRes.data.tokenToAvailableAfterMaintenance
      : [];
    const usdcMaint = maintList.find((pair) => Array.isArray(pair) && Number(pair[0]) === 0);
    if (usdcMaint) {
      spotUsdcAvailMaint = parseFiniteNum(usdcMaint[1]);
    }
  }

  const accountMode =
    abstractionRes.ok && typeof abstractionRes.data === 'string'
      ? abstractionRes.data.trim()
      : 'standard';
  const isUnifiedAccount =
    accountMode === 'unifiedAccount' ||
    accountMode === 'portfolioMargin' ||
    (perpTotal <= 0 && spotUsdcTotal > 0 && spotUsdcAvailMaint > 0);

  const total = isUnifiedAccount ? perpTotal + spotUsdcTotal : perpTotal;
  const available = isUnifiedAccount
    ? spotUsdcAvailMaint > 0
      ? spotUsdcAvailMaint
      : Math.max(perpAvail, Math.max(0, spotUsdcTotal - spotUsdcHold))
    : perpAvail;

  const openPositions = parseHlPositions(stateRes.data);
  const agentLabel = isMainWalletKey
    ? 'کیف پول اصلی'
    : `API Wallet (${matchedAgent?.name || maskEthAddress(derivedAgentAddr)})`;

  const extraParts: string[] = [];
  if (isUnifiedAccount) {
    extraParts.push('حساب یکپارچه (Unified)');
  } else if (perpTotal <= 0 && spotUsdcTotal > 0) {
    extraParts.push(
      `موجودی Spot: ${spotUsdcTotal.toFixed(2)} USDC (برای ترید فیوچرز در Portfolio به Perps منتقل کنید)`
    );
  }
  if (autoResolvedMaster) {
    extraParts.push(`کیف پول اصلی شناسایی شد: ${maskEthAddress(accountAddress)}`);
  }

  const summaryFa = [
    'اتصال به فیوچرز Hyperliquid برقرار شد',
    `موجودی آزاد: ${available.toFixed(2)} USDC`,
    `کل موجودی: ${total.toFixed(2)} USDC`,
    `${openPositions.length} پوزیشن باز`,
    agentLabel,
    ...extraParts,
  ].join(' · ');

  return {
    ok: true,
    marketMode: 'futures',
    statusCode: 200,
    usdcAvailable: available.toFixed(2),
    usdcTotal: total.toFixed(2),
    openPositionsCount: openPositions.length,
    agentAuthorized: true,
    agentValidUntil: matchedAgent?.validUntil ?? null,
    resolvedAccountAddress: accountAddress,
    accountMode,
    summaryFa,
  };
}

export async function fetchHyperliquidLivePositionsForOwner(
  ownerHash: string,
  options?: { forceFresh?: boolean }
): Promise<HyperliquidLivePositionsResponse> {
  const creds = await ensureDecryptedCredentials(ownerHash);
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
  if (!options?.forceFresh && cached && now - cached.fetchedAt < 1_500) {
    return cached.payload;
  }

  const inflight = livePositionsInFlight.get(ownerHash);
  if (inflight && !options?.forceFresh) {
    return inflight;
  }

  const task = (async (): Promise<HyperliquidLivePositionsResponse> => {
    const [stateRes, ordersRes] = await Promise.all([
      callHyperliquidInfo<RawHlClearinghouseState>({
        type: 'clearinghouseState',
        user: creds.accountAddress,
      }),
      callHyperliquidInfo<
        Array<{
          coin?: string;
          side?: string;
          limitPx?: string;
          sz?: string;
          oid?: number | string;
          timestamp?: number;
        }>
      >({
        type: 'openOrders',
        user: creds.accountAddress,
      }),
    ]);

    if (!stateRes.ok || !stateRes.data) {
      return {
        ok: false,
        configured: true,
        positions: [],
        openOrders: [],
        ordersSynced: false,
        syncedAt: Date.now(),
        error: translateHyperliquidErrorFa(stateRes.error || ''),
      };
    }

    const parsedPositions = parseHlPositions(stateRes.data);
    const positions: HyperliquidLivePositionSnapshot[] = parsedPositions.map((p) => {
      const displayBase = p.coin.startsWith('k') ? `1000${p.coin.slice(1)}` : p.coin;
      const compact = `${displayBase}USDT`;
      return {
        id: `hl_live_${p.coin}_${p.side}`,
        pairId: compact,
        pairLabel: `${displayBase}/USDC`,
        symbol: compact,
        side: p.side,
        leverage: p.leverage,
        marginMode: p.marginMode,
        entryPrice: p.entryPrice,
        quantity: p.absQty,
        notionalUsd: p.notionalUsd,
        marginUsd: p.marginUsd,
        liquidationPrice: p.liquidationPrice,
        openedAt: Date.now(),
      };
    });

    const openOrders: HyperliquidLiveOpenOrderSnapshot[] = [];
    const ordersSynced = ordersRes.ok && Array.isArray(ordersRes.data);
    if (ordersSynced && Array.isArray(ordersRes.data)) {
      const defaultLev = clampLeverage(creds.record.leverage);
      const defaultMargin = normalizeMarginMode(creds.record.marginMode);
      for (const o of ordersRes.data) {
        const oid = String(o.oid ?? '').trim();
        const coin = String(o.coin || '').trim();
        if (!oid || !coin) continue;
        const displayBase = coin.startsWith('k') ? `1000${coin.slice(1)}` : coin;
        const compact = `${displayBase}USDT`;
        const limitPrice = parseFiniteNum(o.limitPx);
        const qty = parseFiniteNum(o.sz);
        const side: 'long' | 'short' = String(o.side || '').toUpperCase() === 'A' ? 'short' : 'long';
        const notionalUsd = limitPrice > 0 && qty > 0 ? limitPrice * qty : 0;
        const marginUsd = defaultLev > 0 ? notionalUsd / defaultLev : notionalUsd;
        openOrders.push({
          id: `hl_ord_${oid}`,
          pairId: compact,
          pairLabel: `${displayBase}/USDC`,
          symbol: compact,
          side,
          leverage: defaultLev,
          marginMode: defaultMargin,
          limitPrice,
          quantity: qty,
          notionalUsd,
          marginUsd,
          createdAt: parseFiniteNum(o.timestamp) || Date.now(),
          exchangeOrderId: oid,
        });
      }
    }

    const payload: HyperliquidLivePositionsResponse = {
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

function extractHlOrderResult(response: unknown): {
  ok: boolean;
  orderId?: string;
  avgPx?: number;
  totalSz?: number;
  error?: string;
} {
  if (!response || typeof response !== 'object') return { ok: true };
  const data = (response as { data?: { statuses?: Array<Record<string, unknown>> } }).data;
  const statuses = Array.isArray(data?.statuses) ? data.statuses : [];
  if (statuses.length === 0) return { ok: true };
  const first = statuses[0];
  if (typeof first.error === 'string' && first.error.trim()) {
    return { ok: false, error: first.error.trim() };
  }
  const resting = first.resting as { oid?: number | string } | undefined;
  const filled = first.filled as { oid?: number | string; avgPx?: string | number; totalSz?: string | number } | undefined;
  const oid = resting?.oid ?? filled?.oid;
  const avgPx = filled?.avgPx !== undefined ? parseFiniteNum(filled.avgPx) : 0;
  const totalSz = filled?.totalSz !== undefined ? parseFiniteNum(filled.totalSz) : 0;
  return {
    ok: true,
    orderId: oid !== undefined && oid !== null ? String(oid) : undefined,
    avgPx: avgPx > 0 ? avgPx : undefined,
    totalSz: totalSz > 0 ? totalSz : undefined,
  };
}

export async function executeHyperliquidOrder(
  input: HyperliquidOrderExecutionInput
): Promise<HyperliquidOrderExecutionResult> {
  if (!input.ownerHash) {
    return { ok: false, status: 400, error: 'شناسه کاربر برای ارسال سفارش به Hyperliquid مشخص نیست.' };
  }

  const creds = input.credentialOverride
    ? (() => {
        const privHex = normalizePrivateKeyHex(input.credentialOverride.apiPrivateKeyHex);
        if (!privHex) return null;
        const apiWalletAddress = deriveAddressFromPrivateKey(privHex);
        const accountAddress = normalizeEthAddress(input.credentialOverride.accountAddress) || apiWalletAddress;
        return {
          accountAddress,
          apiPrivateKeyHex: privHex,
          apiWalletAddress,
          record: {
            ownerHash: input.ownerHash!,
            accountAddress,
            apiPrivateKeyEnc: '',
            apiWalletAddress,
            accountAddressMasked: maskEthAddress(accountAddress),
            orderSizeUnit: input.credentialOverride.orderSizeUnit,
            leverage: input.credentialOverride.leverage,
            marginMode: input.credentialOverride.marginMode,
            updatedAt: Date.now(),
          },
        };
      })()
    : await ensureDecryptedCredentials(input.ownerHash);
  if (!creds) {
    return {
      ok: false,
      status: 400,
      error: 'کلید API Wallet صرافی Hyperliquid ثبت نشده است. ابتدا در تنظیمات Hyperliquid آن را ذخیره کنید.',
    };
  }

  const { accountAddress, apiPrivateKeyHex, record } = creds;
  const orderSizeUnit = normalizeSizeUnit(input.orderSizeUnitOverride ?? record.orderSizeUnit);
  const requestedLeverage = clampLeverage(input.leverageOverride ?? record.leverage);
  const marginMode = normalizeMarginMode(input.marginModeOverride ?? record.marginMode);
  const orderType = normalizeExchangeOrderType(input.orderType);

  const rawSymbol = (input.symbolOverride || input.symbol || '').trim();
  const { meta, baseCandidate, isKScaled } = await resolveHyperliquidAsset(rawSymbol, input.pairLabel);
  if (!meta) {
    return {
      ok: false,
      status: 400,
      error: `نماد ${baseCandidate} در لیست بازارهای فیوچرز Hyperliquid یافت نشد.`,
    };
  }

  const rawOrderSize = Number(input.orderSize ?? '10');
  if (!input.isExit && (!Number.isFinite(rawOrderSize) || rawOrderSize <= 0)) {
    return { ok: false, status: 400, error: 'مقدار حجم سفارش (Order Size) معتبر نیست.' };
  }

  const safeLeverage = Math.max(1, Math.min(requestedLeverage, meta.maxLeverage));
  const isCross = meta.onlyIsolated ? false : marginMode === 'cross';

  if (input.isTest) {
    const check = await testHyperliquidConnection({
      accountAddress,
      apiPrivateKeyHex,
    });
    if (!check.ok) {
      return { ok: false, status: check.statusCode, error: check.error };
    }
    const actionFa = input.action === 'buy' ? 'خرید (LONG)' : 'فروش (SHORT)';
    const unitFa = orderSizeUnit === 'usdt' ? 'USDC' : meta.name;
    return {
      ok: true,
      status: 200,
      summaryFa: `${check.summaryFa} · پیش‌نمایش تست Hyperliquid: ${actionFa} ${rawOrderSize} ${unitFa} (${safeLeverage}x) روی ${meta.name}-PERP`,
    };
  }

  // Fetch live mid price from Hyperliquid (mandatory for k-scaled assets and IOC market pricing)
  const hlMid = await fetchHyperliquidMidPrice(meta.name);
  const rawInputPrice = Number(input.price);
  let refPrice = rawInputPrice;
  if (isKScaled && hlMid > 0) {
    if (Number.isFinite(rawInputPrice) && rawInputPrice > 0) {
      if (Math.abs(rawInputPrice - hlMid) / hlMid <= 0.5) {
        refPrice = rawInputPrice;
      } else if (Math.abs(rawInputPrice * 1000 - hlMid) / hlMid <= 0.5) {
        refPrice = rawInputPrice * 1000;
      } else {
        refPrice = hlMid;
      }
    } else {
      refPrice = hlMid;
    }
  }
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    refPrice = hlMid;
  }
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    return {
      ok: false,
      status: 400,
      error: `قیمت لحظه‌ای ${meta.name} از Hyperliquid در دسترس نیست.`,
    };
  }

  let targetPrice = refPrice;
  if (orderType === 'limit') {
    if (
      typeof input.signedLimitOffset === 'number' &&
      Number.isFinite(input.signedLimitOffset) &&
      input.signedLimitOffset !== 0
    ) {
      targetPrice = computeSignedLimitOrderPrice(
        refPrice,
        'limit',
        input.signedLimitOffset,
        normalizeLimitOffsetMode(input.limitOffsetMode)
      );
    } else if (
      typeof input.limitOffsetPct === 'number' &&
      Number.isFinite(input.limitOffsetPct) &&
      input.limitOffsetPct > 0
    ) {
      targetPrice = computeExchangeOrderPrice(
        refPrice,
        input.action,
        'limit',
        clampLimitOffsetPct(input.limitOffsetPct)
      );
    }
  }

  const stateRes = await callHyperliquidInfo<RawHlClearinghouseState>({
    type: 'clearinghouseState',
    user: accountAddress,
  });
  const currentPositions = stateRes.ok ? parseHlPositions(stateRes.data) : [];
  const existingPos = currentPositions.find((p) => p.coin.toUpperCase() === meta.name.toUpperCase());

  if (input.isExit) {
    if (!existingPos || existingPos.absQty <= 0) {
      if (!stateRes.ok) {
        return {
          ok: false,
          status: stateRes.httpStatus,
          error: translateHyperliquidErrorFa(stateRes.error || ''),
        };
      }
      livePositionsCache.delete(input.ownerHash);
      return {
        ok: true,
        status: 200,
        alreadyClosed: true,
        summaryFa: `پوزیشن باز روی ${meta.name} در Hyperliquid یافت نشد (قبلاً بسته شده است).`,
      };
    }

    const isBuyToClose = existingPos.side === 'short';
    const execPrice =
      orderType === 'limit'
        ? targetPrice
        : (hlMid > 0 ? hlMid : refPrice) * (isBuyToClose ? 1.05 : 0.95);
    const formattedPrice = formatHyperliquidPrice(execPrice, meta.szDecimals);
    const formattedSize = formatHyperliquidSize(existingPos.absQty, meta.szDecimals);

    const closeAction = {
      type: 'order',
      orders: [
        {
          a: meta.index,
          b: isBuyToClose,
          p: formattedPrice,
          s: formattedSize,
          r: true,
          t: { limit: { tif: orderType === 'limit' ? 'Gtc' : 'Ioc' } },
        },
      ],
      grouping: 'na',
    };

    const closeRes = await callHyperliquidExchange(closeAction, apiPrivateKeyHex);
    if (!closeRes.ok) {
      return {
        ok: false,
        status: closeRes.httpStatus,
        error: translateHyperliquidErrorFa(closeRes.error || ''),
      };
    }
    const parsedClose = extractHlOrderResult(closeRes.response);
    if (!parsedClose.ok) {
      return {
        ok: false,
        status: 400,
        error: translateHyperliquidErrorFa(parsedClose.error || ''),
      };
    }

    livePositionsCache.delete(input.ownerHash);
    const executedPrice = parsedClose.avgPx ?? (orderType === 'limit' ? targetPrice : hlMid > 0 ? hlMid : refPrice);
    const filledQty = parsedClose.totalSz ?? existingPos.absQty;
    const effLev = existingPos.leverage || safeLeverage;
    const closeNotional = filledQty > 0 && executedPrice > 0 ? filledQty * executedPrice : undefined;
    const closeMargin = closeNotional && effLev > 0 ? closeNotional / effLev : existingPos.marginUsd || undefined;
    const realizedPnlUsd =
      existingPos.entryPrice > 0 && executedPrice > 0 && filledQty > 0
        ? (existingPos.side === 'long' ? executedPrice - existingPos.entryPrice : existingPos.entryPrice - executedPrice) *
          filledQty
        : undefined;
    return {
      ok: true,
      status: 200,
      orderId: parsedClose.orderId,
      executedPrice: executedPrice > 0 ? executedPrice : undefined,
      filledQty: filledQty > 0 ? filledQty : undefined,
      notionalUsd: closeNotional,
      marginUsd: closeMargin,
      leverage: effLev,
      realizedPnlUsd,
      priceSource: parsedClose.avgPx ? 'exchange_fill' : 'estimated',
      summaryFa: `پوزیشن ${existingPos.side === 'long' ? 'Long' : 'Short'} روی ${meta.name} در Hyperliquid بسته شد (${formattedSize} ${meta.name}${parsedClose.orderId ? ` · #${parsedClose.orderId}` : ''})`,
    };
  }

  // Opening a new position (Hyperliquid is One-Way per coin)
  const baseQty = orderSizeUnit === 'usdt' ? (rawOrderSize * safeLeverage) / targetPrice : rawOrderSize;
  const formattedQty = formatHyperliquidSize(baseQty, meta.szDecimals);
  const numericQty = Number(formattedQty);

  if (!Number.isFinite(numericQty) || numericQty <= 0) {
    return {
      ok: false,
      status: 400,
      error: `حجم محاسبه‌شده برای ${meta.name} کمتر از حداقل دقت مجاز Hyperliquid است.`,
    };
  }
  const notionalUsd = numericQty * targetPrice;
  if (notionalUsd < 10) {
    return {
      ok: false,
      status: 400,
      error: `ارزش سفارش (${notionalUsd.toFixed(2)} دلار با اهرم ${safeLeverage}x) کمتر از حداقل مجاز Hyperliquid (۱۰ دلار) است. مبلغ یا اهرم را افزایش دهید.`,
    };
  }

  const incomingDir: 'long' | 'short' = input.action === 'buy' ? 'long' : 'short';
  let reversedOppositeNote = '';
  let reversedClose: HyperliquidOrderExecutionResult['reversedClose'];

  // Close opposite open position first so strategy reversals flip cleanly
  if (existingPos && existingPos.side !== incomingDir && existingPos.absQty > 0) {
    const isBuyClose = existingPos.side === 'short';
    const closePrice = formatHyperliquidPrice(
      (hlMid > 0 ? hlMid : refPrice) * (isBuyClose ? 1.05 : 0.95),
      meta.szDecimals
    );
    const closeSize = formatHyperliquidSize(existingPos.absQty, meta.szDecimals);
    const closeOpposite = await callHyperliquidExchange(
      {
        type: 'order',
        orders: [
          {
            a: meta.index,
            b: isBuyClose,
            p: closePrice,
            s: closeSize,
            r: true,
            t: { limit: { tif: 'Ioc' } },
          },
        ],
        grouping: 'na',
      },
      apiPrivateKeyHex
    ).catch(() => null);
    const parsedOppClose = closeOpposite?.ok ? extractHlOrderResult(closeOpposite.response) : null;
    if (parsedOppClose?.ok) {
      reversedOppositeNote = ` (پوزیشن ${existingPos.side === 'long' ? 'Long' : 'Short'} قبلی بسته شد)`;
      const oppExitPx = parsedOppClose.avgPx ?? (hlMid > 0 ? hlMid : refPrice);
      const oppQty = parsedOppClose.totalSz ?? existingPos.absQty;
      reversedClose = {
        direction: existingPos.side,
        entryPrice: existingPos.entryPrice > 0 ? existingPos.entryPrice : undefined,
        exitPrice: oppExitPx > 0 ? oppExitPx : undefined,
        quantity: oppQty > 0 ? oppQty : undefined,
        leverage: existingPos.leverage || safeLeverage,
        realizedPnlUsd:
          existingPos.entryPrice > 0 && oppExitPx > 0 && oppQty > 0
            ? (existingPos.side === 'long' ? oppExitPx - existingPos.entryPrice : existingPos.entryPrice - oppExitPx) *
              oppQty
            : undefined,
        priceSource: parsedOppClose.avgPx ? 'exchange_fill' : 'estimated',
      };
    }
  }

  // Update leverage & margin mode (best-effort)
  await callHyperliquidExchange(
    {
      type: 'updateLeverage',
      asset: meta.index,
      isCross,
      leverage: safeLeverage,
    },
    apiPrivateKeyHex
  ).catch(() => null);

  const isBuy = incomingDir === 'long';
  const orderExecPrice =
    orderType === 'limit'
      ? targetPrice
      : (hlMid > 0 ? hlMid : refPrice) * (isBuy ? 1.05 : 0.95);
  const formattedOrderPrice = formatHyperliquidPrice(orderExecPrice, meta.szDecimals);

  const openRes = await callHyperliquidExchange(
    {
      type: 'order',
      orders: [
        {
          a: meta.index,
          b: isBuy,
          p: formattedOrderPrice,
          s: formattedQty,
          r: false,
          t: { limit: { tif: orderType === 'limit' ? 'Gtc' : 'Ioc' } },
        },
      ],
      grouping: 'na',
    },
    apiPrivateKeyHex
  );

  if (!openRes.ok) {
    return {
      ok: false,
      status: openRes.httpStatus,
      error: translateHyperliquidErrorFa(openRes.error || ''),
    };
  }
  const parsedOpen = extractHlOrderResult(openRes.response);
  if (!parsedOpen.ok) {
    return {
      ok: false,
      status: 400,
      error: translateHyperliquidErrorFa(parsedOpen.error || ''),
    };
  }

  livePositionsCache.delete(input.ownerHash);
  const openFillPx = parsedOpen.avgPx ?? (orderType === 'limit' ? targetPrice : hlMid > 0 ? hlMid : refPrice);
  const openFillQty = parsedOpen.totalSz ?? numericQty;
  const openNotional = openFillQty > 0 && openFillPx > 0 ? openFillQty * openFillPx : notionalUsd;
  const openMargin = openNotional && safeLeverage > 0 ? openNotional / safeLeverage : undefined;
  const dirLabel = isBuy ? 'Long (خرید)' : 'Short (فروش)';
  return {
    ok: true,
    status: 200,
    orderId: parsedOpen.orderId,
    executedPrice: openFillPx > 0 ? openFillPx : undefined,
    filledQty: openFillQty > 0 ? openFillQty : undefined,
    notionalUsd: openNotional,
    marginUsd: openMargin,
    leverage: safeLeverage,
    priceSource: parsedOpen.avgPx ? 'exchange_fill' : 'estimated',
    reversedClose,
    summaryFa: `سفارش ${dirLabel} ${orderType === 'limit' ? 'Limit' : 'Market'} روی ${meta.name} در Hyperliquid ثبت شد (${formattedQty} ${meta.name} · اهرم ${safeLeverage}x${parsedOpen.orderId ? ` · #${parsedOpen.orderId}` : ''})${reversedOppositeNote}`,
  };
}

export async function cancelHyperliquidOrder(params: {
  ownerHash: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<HyperliquidOrderExecutionResult> {
  const creds = getDecryptedCredentials(params.ownerHash);
  if (!creds) {
    return { ok: false, status: 400, error: 'کلید API صرافی Hyperliquid ثبت نشده است.' };
  }
  const cleanOrderId = String(params.orderId || '').trim();
  if (!cleanOrderId || !/^\d{1,18}$/.test(cleanOrderId)) {
    return { ok: false, status: 400, error: 'شناسه سفارش Hyperliquid معتبر نیست.' };
  }
  const oidNum = Number(cleanOrderId);
  if (!Number.isSafeInteger(oidNum) || oidNum <= 0) {
    return { ok: false, status: 400, error: 'شناسه سفارش Hyperliquid معتبر نیست.' };
  }

  const { meta, baseCandidate } = await resolveHyperliquidAsset(params.symbol, params.pairLabel);
  if (!meta) {
    return { ok: false, status: 400, error: `نماد ${baseCandidate} در Hyperliquid یافت نشد.` };
  }

  const res = await callHyperliquidExchange(
    {
      type: 'cancel',
      cancels: [
        {
          a: meta.index,
          o: oidNum,
        },
      ],
    },
    creds.apiPrivateKeyHex
  );

  if (!res.ok) {
    return {
      ok: false,
      status: res.httpStatus,
      error: translateHyperliquidErrorFa(res.error || ''),
    };
  }
  const parsed = extractHlOrderResult(res.response);
  if (!parsed.ok) {
    const errLower = (parsed.error || '').toLowerCase();
    if (errLower.includes('never placed') || errLower.includes('already canceled') || errLower.includes('filled')) {
      livePositionsCache.delete(params.ownerHash);
      return {
        ok: true,
        status: 200,
        alreadyClosed: true,
        orderId: cleanOrderId,
        summaryFa: `سفارش #${cleanOrderId} روی ${meta.name} قبلاً در Hyperliquid لغو یا اجرا شده است.`,
      };
    }
    return {
      ok: false,
      status: 400,
      error: translateHyperliquidErrorFa(parsed.error || ''),
    };
  }

  livePositionsCache.delete(params.ownerHash);
  return {
    ok: true,
    status: 200,
    orderId: cleanOrderId,
    summaryFa: `سفارش #${cleanOrderId} روی ${meta.name} در Hyperliquid لغو شد.`,
  };
}

/* -------------------------------------------------------------------------- */
/*  Express Routes Registration (/api/hyperliquid/*)                          */
/* -------------------------------------------------------------------------- */

export function registerHyperliquidRoutes(app: Express, cacheDir: string): void {
  loadStore(cacheDir);

  app.get('/api/hyperliquid/status', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkPollRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    await ensureDecryptedCredentials(ownerHash).catch(() => null);
    const serverIp = await getServerOutboundIp().catch(() => null);
    const rec = findRecord(ownerHash);
    return res.json({
      ok: true,
      status: toPublicStatus(rec, serverIp),
    });
  });

  app.post('/api/hyperliquid/credentials', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است؛ لطفاً چند ثانیه بعد تلاش کنید.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash || !activeEncKey) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAccount = typeof body.accountAddress === 'string' ? body.accountAddress.trim() : '';
    const rawPriv = typeof body.apiPrivateKey === 'string' ? body.apiPrivateKey.trim() : '';
    const orderSizeUnit = normalizeSizeUnit(body.orderSizeUnit);
    const leverage = clampLeverage(body.leverage);
    const marginMode = normalizeMarginMode(body.marginMode);

    const existing = findRecord(ownerHash);

    if (!existing && !rawPriv) {
      return res.status(400).json({
        ok: false,
        error: 'لطفاً Private Key کلید API Wallet را وارد کنید (آدرس کیف پول اصلی به‌صورت خودکار تشخیص داده می‌شود).',
      });
    }

    let nextAccountAddress = existing?.accountAddress || '';
    if (rawAccount) {
      const normalized = normalizeEthAddress(rawAccount);
      if (!normalized) {
        return res.status(400).json({
          ok: false,
          error: 'فرمت آدرس کیف پول اصلی معتبر نیست (باید با 0x شروع شود و ۴۲ کاراکتر هگز باشد).',
        });
      }
      nextAccountAddress = normalized;
    }

    let nextPrivEnc = existing?.apiPrivateKeyEnc || '';
    let nextApiWalletAddress = existing?.apiWalletAddress || '';
    if (rawPriv) {
      const normalizedPriv = normalizePrivateKeyHex(rawPriv);
      if (!normalizedPriv) {
        return res.status(400).json({
          ok: false,
          error: 'فرمت Private Key معتبر نیست (باید ۶۴ کاراکتر هگز با یا بدون 0x باشد).',
        });
      }
      try {
        nextApiWalletAddress = deriveAddressFromPrivateKey(normalizedPriv).toLowerCase();
      } catch {
        return res.status(400).json({ ok: false, error: 'کلید خصوصی واردشده نامعتبر است.' });
      }
      nextPrivEnc = encryptSecret(normalizedPriv, activeEncKey);
    }

    // Auto-resolve master account when omitted OR when user pasted API Wallet address into Account Address
    if (
      nextApiWalletAddress &&
      (!nextAccountAddress || nextAccountAddress.toLowerCase() === nextApiWalletAddress.toLowerCase())
    ) {
      const roleInfo = await lookupHyperliquidUserRole(nextApiWalletAddress);
      if (roleInfo.masterUser) {
        nextAccountAddress = roleInfo.masterUser;
      } else if (!nextAccountAddress) {
        if (roleInfo.role === 'user') {
          nextAccountAddress = nextApiWalletAddress;
        } else {
          return res.status(400).json({
            ok: false,
            error: `کلید API Wallet (${maskEthAddress(nextApiWalletAddress)}) هنوز در Hyperliquid تایید (Authorize) نشده است. ابتدا در app.hyperliquid.xyz/API آن را Authorize کنید یا آدرس کیف پول اصلی خود را وارد نمایید.`,
          });
        }
      }
    }

    const nextRecord: HyperliquidCredentialRecord = {
      ownerHash,
      accountAddress: nextAccountAddress,
      apiPrivateKeyEnc: nextPrivEnc,
      apiWalletAddress: nextApiWalletAddress,
      accountAddressMasked: maskEthAddress(nextAccountAddress),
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

    const serverIp = await getServerOutboundIp().catch(() => null);
    return res.json({
      ok: true,
      status: toPublicStatus(nextRecord, serverIp),
    });
  });

  app.delete('/api/hyperliquid/credentials', (req, res) => {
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
    return res.json({ ok: true });
  });

  app.post('/api/hyperliquid/test', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است؛ لطفاً چند ثانیه بعد تلاش کنید.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAccount = typeof body.accountAddress === 'string' ? body.accountAddress.trim() : '';
    const rawPriv = typeof body.apiPrivateKey === 'string' ? body.apiPrivateKey.trim() : '';

    const saved = await ensureDecryptedCredentials(ownerHash);
    const accountAddress = rawAccount || saved?.accountAddress || '';
    const apiPrivateKeyHex = rawPriv || saved?.apiPrivateKeyHex || '';

    if (!apiPrivateKeyHex) {
      return res.status(400).json({
        ok: false,
        error: 'ابتدا Private Key کلید API Wallet را وارد یا ذخیره کنید.',
      });
    }

    const result = await testHyperliquidConnection({
      accountAddress: accountAddress || undefined,
      apiPrivateKeyHex,
    });

    // If testing saved credentials and a different master account was resolved, persist the healed master address
    if (
      result.ok &&
      result.resolvedAccountAddress &&
      !rawAccount &&
      !rawPriv &&
      saved &&
      saved.record.accountAddress.toLowerCase() !== result.resolvedAccountAddress.toLowerCase()
    ) {
      saved.record.accountAddress = result.resolvedAccountAddress;
      saved.record.accountAddressMasked = maskEthAddress(result.resolvedAccountAddress);
      saved.record.updatedAt = Date.now();
      persistStore();
      livePositionsCache.delete(ownerHash);
    }

    return res.status(result.ok ? 200 : result.statusCode || 400).json(result);
  });

  app.get('/api/hyperliquid/positions', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkPollRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌های مانیتور زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const data = await fetchHyperliquidLivePositionsForOwner(ownerHash, { forceFresh });
    return res.status(data.ok ? 200 : 502).json(data);
  });

  app.post('/api/hyperliquid/trade/order', async (req, res) => {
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

    const result = await executeHyperliquidOrder({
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

  app.post('/api/hyperliquid/trade/cancel', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها زیاد است.' });
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      return res.status(400).json({ ok: false, error: 'شناسه کاربر ارسال نشده است.' });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await cancelHyperliquidOrder({
      ownerHash,
      pairLabel: typeof body.pairLabel === 'string' ? body.pairLabel.trim() : '',
      symbol: typeof body.symbol === 'string' ? body.symbol.trim() : undefined,
      orderId: typeof body.orderId === 'string' ? body.orderId.trim() : String(body.orderId ?? ''),
    });
    return res.status(result.ok ? 200 : result.status || 400).json(result);
  });
}
