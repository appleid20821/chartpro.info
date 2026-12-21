import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request } from 'express';
import { getServerOutboundIp, readAlertOwnerHash, getDecryptedLBankLegacyRecord, setLBankActiveCredentialsFromProfile, testLBankConnection } from './lbankApi.ts';
import { getDecryptedMexcLegacyRecord, setMexcActiveCredentialsFromProfile, testMexcConnection } from './mexcApi.ts';
import { getDecryptedTabdealLegacyRecord, setTabdealActiveCredentialsFromProfile, testTabdealConnection } from './tabdealApi.ts';
import { getDecryptedBingxLegacyRecord, setBingxActiveCredentialsFromProfile, testBingxConnection } from './bingxApi.ts';
import { getDecryptedHyperliquidLegacyRecord, setHyperliquidActiveCredentialsFromProfile, testHyperliquidConnection } from './hyperliquidApi.ts';

export type DirectExchangeId = 'mexc' | 'tabdeal' | 'bingx' | 'hyperliquid' | 'lbank';
export type ProfileMarketMode = 'spot' | 'futures';
export type ProfileOrderSizeUnit = 'usdt' | 'base';
export type ProfileMarginMode = 'isolated' | 'cross';

export interface StoredExchangeProfile {
  id: string;
  ownerHash: string;
  exchange: DirectExchangeId;
  label: string;
  isDefault: boolean;
  apiKeyEnc?: string;
  apiSecretEnc?: string;
  apiKeyMasked: string;
  // Hyperliquid-specific fields
  accountAddress?: string;
  apiPrivateKeyEnc?: string;
  // Per-profile trading settings
  marketMode: ProfileMarketMode;
  orderSizeUnit: ProfileOrderSizeUnit;
  leverage: number;
  marginMode: ProfileMarginMode;
  createdAt: number;
  updatedAt: number;
}

export interface PublicExchangeProfile {
  id: string;
  exchange: DirectExchangeId;
  label: string;
  isDefault: boolean;
  apiKeyMasked: string;
  accountAddressMasked?: string;
  marketMode: ProfileMarketMode;
  orderSizeUnit: ProfileOrderSizeUnit;
  leverage: number;
  marginMode: ProfileMarginMode;
  createdAt: number;
  updatedAt: number;
}

export interface DecryptedExchangeProfile {
  id: string;
  ownerHash: string;
  exchange: DirectExchangeId;
  label: string;
  isDefault: boolean;
  apiKey: string;
  apiSecret: string;
  accountAddress: string;
  apiPrivateKeyHex: string;
  marketMode: ProfileMarketMode;
  orderSizeUnit: ProfileOrderSizeUnit;
  leverage: number;
  marginMode: ProfileMarginMode;
}

interface ProfilesStoreFile {
  version: 1;
  profiles: StoredExchangeProfile[];
}

const VALID_EXCHANGES = new Set<DirectExchangeId>(['mexc', 'tabdeal', 'bingx', 'hyperliquid', 'lbank']);
const SAFE_PROFILE_ID_RE = /^[a-zA-Z0-9_\-]{4,80}$/;
const MAX_PROFILES_PER_OWNER = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_MIN = 45;
const rateBuckets = new Map<string, number[]>();

let activeCacheDir = '';
let activeEncKey: Buffer | null = null;
let cachedProfiles: StoredExchangeProfile[] = [];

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
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(encoded: string | undefined, key: Buffer): string {
  if (!encoded) return '';
  const parts = encoded.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const data = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return `${trimmed.slice(0, 3)}••••`;
  return `${trimmed.slice(0, 5)}••••${trimmed.slice(-4)}`;
}

function getStorePath(): string {
  return path.join(activeCacheDir, 'exchange-profiles.json');
}

function persistStore(): void {
  if (!activeCacheDir) return;
  try {
    fs.mkdirSync(activeCacheDir, { recursive: true });
    const filePath = getStorePath();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    const payload: ProfilesStoreFile = { version: 1, profiles: cachedProfiles };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn('[ExchangeProfiles] Failed to persist store:', err instanceof Error ? err.message : String(err));
  }
}

function loadStoreFromDisk(): void {
  if (!activeCacheDir) return;
  const filePath = getStorePath();
  try {
    if (!fs.existsSync(filePath)) {
      cachedProfiles = [];
      return;
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ProfilesStoreFile>;
    if (Array.isArray(raw.profiles)) {
      cachedProfiles = raw.profiles.filter(
        (p): p is StoredExchangeProfile =>
          Boolean(
            p &&
              typeof p.id === 'string' &&
              typeof p.ownerHash === 'string' &&
              typeof p.exchange === 'string' &&
              VALID_EXCHANGES.has(p.exchange as DirectExchangeId)
          )
      );
    }
  } catch {
    cachedProfiles = [];
  }
}

export function isValidDirectExchangeId(val: unknown): val is DirectExchangeId {
  return typeof val === 'string' && VALID_EXCHANGES.has(val as DirectExchangeId);
}

export function getDirectExchangeDefaultLabel(exchange: DirectExchangeId): string {
  if (exchange === 'mexc') return 'MEXC اصلی';
  if (exchange === 'tabdeal') return 'تبدیل اصلی';
  if (exchange === 'bingx') return 'BingX اصلی';
  if (exchange === 'hyperliquid') return 'Hyperliquid اصلی';
  return 'LBank اصلی';
}

function normalizeMarketModeForExchange(exchange: DirectExchangeId, mode: unknown): ProfileMarketMode {
  if (exchange === 'tabdeal' || exchange === 'bingx' || exchange === 'hyperliquid') {
    return 'futures';
  }
  return mode === 'futures' ? 'futures' : 'spot';
}

function clampLeverage(val: unknown): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.max(1, Math.min(125, n));
}

function sanitizeLabel(raw: unknown, exchange: DirectExchangeId): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 48);
  return cleaned || getDirectExchangeDefaultLabel(exchange);
}

function toPublicProfile(p: StoredExchangeProfile): PublicExchangeProfile {
  return {
    id: p.id,
    exchange: p.exchange,
    label: p.label,
    isDefault: Boolean(p.isDefault),
    apiKeyMasked: p.apiKeyMasked,
    accountAddressMasked: p.accountAddress ? maskKey(p.accountAddress) : undefined,
    marketMode: normalizeMarketModeForExchange(p.exchange, p.marketMode),
    orderSizeUnit: p.orderSizeUnit === 'base' ? 'base' : 'usdt',
    leverage: clampLeverage(p.leverage),
    marginMode: p.marginMode === 'cross' ? 'cross' : 'isolated',
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/**
 * Lazily imports any existing single-API credentials from the 5 exchange stores
 * into the named multi-API store on first access so existing users lose nothing.
 */
export function ensureLegacyProfilesImported(ownerHash: string): void {
  if (!ownerHash || !activeEncKey) return;
  let dirty = false;
  const now = Date.now();

  const hasFor = (ex: DirectExchangeId) =>
    cachedProfiles.some((p) => p.ownerHash === ownerHash && p.exchange === ex);

  if (!hasFor('mexc')) {
    const leg = getDecryptedMexcLegacyRecord(ownerHash);
    if (leg) {
      cachedProfiles.push({
        id: `prof_mexc_${crypto.randomBytes(6).toString('hex')}`,
        ownerHash,
        exchange: 'mexc',
        label: getDirectExchangeDefaultLabel('mexc'),
        isDefault: true,
        apiKeyEnc: encryptSecret(leg.apiKey, activeEncKey),
        apiSecretEnc: encryptSecret(leg.apiSecret, activeEncKey),
        apiKeyMasked: maskKey(leg.apiKey),
        marketMode: leg.marketMode,
        orderSizeUnit: leg.orderSizeUnit,
        leverage: clampLeverage(leg.leverage),
        marginMode: leg.marginMode,
        createdAt: leg.updatedAt || now,
        updatedAt: leg.updatedAt || now,
      });
      dirty = true;
    }
  }

  if (!hasFor('tabdeal')) {
    const leg = getDecryptedTabdealLegacyRecord(ownerHash);
    if (leg) {
      cachedProfiles.push({
        id: `prof_tabdeal_${crypto.randomBytes(6).toString('hex')}`,
        ownerHash,
        exchange: 'tabdeal',
        label: getDirectExchangeDefaultLabel('tabdeal'),
        isDefault: true,
        apiKeyEnc: encryptSecret(leg.apiKey, activeEncKey),
        apiSecretEnc: encryptSecret(leg.apiSecret, activeEncKey),
        apiKeyMasked: maskKey(leg.apiKey),
        marketMode: 'futures',
        orderSizeUnit: leg.orderSizeUnit,
        leverage: clampLeverage(leg.leverage),
        marginMode: leg.marginMode,
        createdAt: leg.updatedAt || now,
        updatedAt: leg.updatedAt || now,
      });
      dirty = true;
    }
  }

  if (!hasFor('bingx')) {
    const leg = getDecryptedBingxLegacyRecord(ownerHash);
    if (leg) {
      cachedProfiles.push({
        id: `prof_bingx_${crypto.randomBytes(6).toString('hex')}`,
        ownerHash,
        exchange: 'bingx',
        label: getDirectExchangeDefaultLabel('bingx'),
        isDefault: true,
        apiKeyEnc: encryptSecret(leg.apiKey, activeEncKey),
        apiSecretEnc: encryptSecret(leg.apiSecret, activeEncKey),
        apiKeyMasked: maskKey(leg.apiKey),
        marketMode: 'futures',
        orderSizeUnit: leg.orderSizeUnit,
        leverage: clampLeverage(leg.leverage),
        marginMode: leg.marginMode,
        createdAt: leg.updatedAt || now,
        updatedAt: leg.updatedAt || now,
      });
      dirty = true;
    }
  }

  if (!hasFor('hyperliquid')) {
    const leg = getDecryptedHyperliquidLegacyRecord(ownerHash);
    if (leg) {
      cachedProfiles.push({
        id: `prof_hl_${crypto.randomBytes(6).toString('hex')}`,
        ownerHash,
        exchange: 'hyperliquid',
        label: getDirectExchangeDefaultLabel('hyperliquid'),
        isDefault: true,
        accountAddress: leg.accountAddress,
        apiPrivateKeyEnc: encryptSecret(leg.apiPrivateKeyHex, activeEncKey),
        apiKeyMasked: maskKey(leg.accountAddress),
        marketMode: 'futures',
        orderSizeUnit: leg.orderSizeUnit,
        leverage: clampLeverage(leg.leverage),
        marginMode: leg.marginMode,
        createdAt: leg.updatedAt || now,
        updatedAt: leg.updatedAt || now,
      });
      dirty = true;
    }
  }

  if (!hasFor('lbank')) {
    const leg = getDecryptedLBankLegacyRecord(ownerHash);
    if (leg) {
      cachedProfiles.push({
        id: `prof_lbank_${crypto.randomBytes(6).toString('hex')}`,
        ownerHash,
        exchange: 'lbank',
        label: getDirectExchangeDefaultLabel('lbank'),
        isDefault: true,
        apiKeyEnc: encryptSecret(leg.apiKey, activeEncKey),
        apiSecretEnc: encryptSecret(leg.apiSecret, activeEncKey),
        apiKeyMasked: maskKey(leg.apiKey),
        marketMode: leg.marketMode,
        orderSizeUnit: leg.orderSizeUnit,
        leverage: clampLeverage(leg.leverage),
        marginMode: leg.marginMode,
        createdAt: leg.updatedAt || now,
        updatedAt: leg.updatedAt || now,
      });
      dirty = true;
    }
  }

  if (dirty) {
    persistStore();
  }
}

function syncProfileToLegacyActiveStore(profile: StoredExchangeProfile): void {
  if (!activeEncKey) return;
  if (profile.exchange === 'hyperliquid') {
    const priv = decryptSecret(profile.apiPrivateKeyEnc, activeEncKey);
    if (!priv) return;
    setHyperliquidActiveCredentialsFromProfile(profile.ownerHash, {
      accountAddress: profile.accountAddress || '',
      apiPrivateKeyHex: priv,
      orderSizeUnit: profile.orderSizeUnit,
      leverage: profile.leverage,
      marginMode: profile.marginMode,
    });
    return;
  }

  const apiKey = decryptSecret(profile.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(profile.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return;

  if (profile.exchange === 'mexc') {
    setMexcActiveCredentialsFromProfile(profile.ownerHash, {
      apiKey,
      apiSecret,
      marketMode: profile.marketMode,
      orderSizeUnit: profile.orderSizeUnit,
      leverage: profile.leverage,
      marginMode: profile.marginMode,
    });
  } else if (profile.exchange === 'tabdeal') {
    setTabdealActiveCredentialsFromProfile(profile.ownerHash, {
      apiKey,
      apiSecret,
      orderSizeUnit: profile.orderSizeUnit,
      leverage: profile.leverage,
      marginMode: profile.marginMode,
    });
  } else if (profile.exchange === 'bingx') {
    setBingxActiveCredentialsFromProfile(profile.ownerHash, {
      apiKey,
      apiSecret,
      orderSizeUnit: profile.orderSizeUnit,
      leverage: profile.leverage,
      marginMode: profile.marginMode,
    });
  } else if (profile.exchange === 'lbank') {
    setLBankActiveCredentialsFromProfile(profile.ownerHash, {
      apiKey,
      apiSecret,
      marketMode: profile.marketMode,
      orderSizeUnit: profile.orderSizeUnit,
      leverage: profile.leverage,
      marginMode: profile.marginMode,
    });
  }
}

export function listPublicExchangeProfiles(ownerHash: string): PublicExchangeProfile[] {
  if (!ownerHash) return [];
  ensureLegacyProfilesImported(ownerHash);
  return cachedProfiles
    .filter((p) => p.ownerHash === ownerHash)
    .sort((a, b) => {
      if (a.exchange !== b.exchange) return a.exchange.localeCompare(b.exchange);
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.createdAt - b.createdAt;
    })
    .map(toPublicProfile);
}

export function getDecryptedExchangeProfile(
  ownerHash: string,
  profileId: string
): DecryptedExchangeProfile | null {
  if (!ownerHash || !profileId || !activeEncKey) return null;
  ensureLegacyProfilesImported(ownerHash);
  const rec = cachedProfiles.find((p) => p.id === profileId && p.ownerHash === ownerHash);
  if (!rec) return null;

  if (rec.exchange === 'hyperliquid') {
    const apiPrivateKeyHex = decryptSecret(rec.apiPrivateKeyEnc, activeEncKey);
    if (!apiPrivateKeyHex) return null;
    return {
      id: rec.id,
      ownerHash: rec.ownerHash,
      exchange: rec.exchange,
      label: rec.label,
      isDefault: rec.isDefault,
      apiKey: '',
      apiSecret: '',
      accountAddress: rec.accountAddress || '',
      apiPrivateKeyHex,
      marketMode: 'futures',
      orderSizeUnit: rec.orderSizeUnit,
      leverage: clampLeverage(rec.leverage),
      marginMode: rec.marginMode,
    };
  }

  const apiKey = decryptSecret(rec.apiKeyEnc, activeEncKey);
  const apiSecret = decryptSecret(rec.apiSecretEnc, activeEncKey);
  if (!apiKey || !apiSecret) return null;

  return {
    id: rec.id,
    ownerHash: rec.ownerHash,
    exchange: rec.exchange,
    label: rec.label,
    isDefault: rec.isDefault,
    apiKey,
    apiSecret,
    accountAddress: '',
    apiPrivateKeyHex: '',
    marketMode: normalizeMarketModeForExchange(rec.exchange, rec.marketMode),
    orderSizeUnit: rec.orderSizeUnit,
    leverage: clampLeverage(rec.leverage),
    marginMode: rec.marginMode,
  };
}

export function getDefaultExchangeProfileMeta(
  ownerHash: string,
  exchange: DirectExchangeId
): { id: string; label: string } | null {
  if (!ownerHash) return null;
  ensureLegacyProfilesImported(ownerHash);
  const list = cachedProfiles.filter((p) => p.ownerHash === ownerHash && p.exchange === exchange);
  const match = list.find((p) => p.isDefault) ?? list[0];
  if (!match) return null;
  return { id: match.id, label: match.label };
}

export function registerExchangeProfileRoutes(app: Express, cacheDir: string): void {
  activeCacheDir = cacheDir;
  activeEncKey = getOrCreateEncryptionKey(cacheDir);
  loadStoreFromDisk();

  // List all named API profiles for the authenticated owner
  app.get('/api/exchange-profiles', async (req, res) => {
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر (X-Alert-Owner-Key) نامعتبر است.' });
      return;
    }
    const profiles = listPublicExchangeProfiles(ownerHash);
    const serverIp = await getServerOutboundIp().catch(() => null);
    res.json({ ok: true, profiles, serverIp });
  });

  // Create a new named API profile (supports multiple named APIs per exchange)
  app.post('/api/exchange-profiles', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash || !activeEncKey) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر (X-Alert-Owner-Key) نامعتبر است.' });
      return;
    }

    ensureLegacyProfilesImported(ownerHash);
    const owned = cachedProfiles.filter((p) => p.ownerHash === ownerHash);
    if (owned.length >= MAX_PROFILES_PER_OWNER) {
      res.status(400).json({ ok: false, error: `حداکثر ${MAX_PROFILES_PER_OWNER} پروفایل API قابل ثبت است.` });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    if (!isValidDirectExchangeId(body.exchange)) {
      res.status(400).json({ ok: false, error: 'صرافی انتخاب‌شده معتبر نیست.' });
      return;
    }
    const exchange: DirectExchangeId = body.exchange;
    const label = sanitizeLabel(body.label, exchange);
    const marketMode = normalizeMarketModeForExchange(exchange, body.marketMode);
    const orderSizeUnit: ProfileOrderSizeUnit = body.orderSizeUnit === 'base' ? 'base' : 'usdt';
    const leverage = clampLeverage(body.leverage);
    const marginMode: ProfileMarginMode = body.marginMode === 'cross' ? 'cross' : 'isolated';

    const existingForExchange = owned.filter((p) => p.exchange === exchange);
    const isDefault = existingForExchange.length === 0 || body.isDefault === true;
    const now = Date.now();
    const id = `prof_${exchange}_${crypto.randomBytes(6).toString('hex')}`;

    let record: StoredExchangeProfile;
    if (exchange === 'hyperliquid') {
      const accountAddress = String(body.accountAddress || '').trim();
      const apiPrivateKeyHex = String(body.apiPrivateKey || body.apiPrivateKeyHex || '').trim();
      if (!apiPrivateKeyHex || apiPrivateKeyHex.length < 32 || apiPrivateKeyHex.length > 256) {
        res.status(400).json({ ok: false, error: 'کلید خصوصی API Wallet صرافی Hyperliquid معتبر نیست.' });
        return;
      }
      if (accountAddress && !/^0x[0-9a-fA-F]{40}$/.test(accountAddress)) {
        res.status(400).json({ ok: false, error: 'آدرس کیف پول اصلی (0x...) معتبر نیست.' });
        return;
      }
      record = {
        id,
        ownerHash,
        exchange,
        label,
        isDefault,
        accountAddress: accountAddress || undefined,
        apiPrivateKeyEnc: encryptSecret(apiPrivateKeyHex, activeEncKey),
        apiKeyMasked: maskKey(accountAddress || apiPrivateKeyHex),
        marketMode: 'futures',
        orderSizeUnit,
        leverage,
        marginMode,
        createdAt: now,
        updatedAt: now,
      };
    } else {
      const apiKey = String(body.apiKey || '').trim();
      const apiSecret = String(body.apiSecret || '').trim();
      if (!apiKey || !apiSecret || apiKey.length > 256 || apiSecret.length > 512) {
        res.status(400).json({ ok: false, error: 'لطفاً هر دو فیلد API Key و API Secret را به‌درستی وارد کنید.' });
        return;
      }
      record = {
        id,
        ownerHash,
        exchange,
        label,
        isDefault,
        apiKeyEnc: encryptSecret(apiKey, activeEncKey),
        apiSecretEnc: encryptSecret(apiSecret, activeEncKey),
        apiKeyMasked: maskKey(apiKey),
        marketMode,
        orderSizeUnit,
        leverage,
        marginMode,
        createdAt: now,
        updatedAt: now,
      };
    }

    if (isDefault) {
      for (const p of cachedProfiles) {
        if (p.ownerHash === ownerHash && p.exchange === exchange) {
          p.isDefault = false;
        }
      }
    }

    cachedProfiles.push(record);
    persistStore();
    if (isDefault) {
      syncProfileToLegacyActiveStore(record);
    }

    res.json({
      ok: true,
      profile: toPublicProfile(record),
      profiles: listPublicExchangeProfiles(ownerHash),
    });
  });

  // Update / rename / switch default / rotate keys for an existing named API profile
  app.patch('/api/exchange-profiles/:id', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash || !activeEncKey) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر (X-Alert-Owner-Key) نامعتبر است.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    if (!SAFE_PROFILE_ID_RE.test(id)) {
      res.status(400).json({ ok: false, error: 'شناسه پروفایل API نامعتبر است.' });
      return;
    }

    ensureLegacyProfilesImported(ownerHash);
    const target = cachedProfiles.find((p) => p.id === id && p.ownerHash === ownerHash);
    if (!target) {
      res.status(404).json({ ok: false, error: 'پروفایل API مورد نظر پیدا نشد.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.label === 'string' && body.label.trim()) {
      target.label = sanitizeLabel(body.label, target.exchange);
    }
    if (body.marketMode !== undefined) {
      target.marketMode = normalizeMarketModeForExchange(target.exchange, body.marketMode);
    }
    if (body.orderSizeUnit === 'base' || body.orderSizeUnit === 'usdt') {
      target.orderSizeUnit = body.orderSizeUnit;
    }
    if (body.leverage !== undefined) {
      target.leverage = clampLeverage(body.leverage);
    }
    if (body.marginMode === 'cross' || body.marginMode === 'isolated') {
      target.marginMode = body.marginMode;
    }

    if (target.exchange === 'hyperliquid') {
      if (typeof body.accountAddress === 'string') {
        const cleanAddr = body.accountAddress.trim();
        if (cleanAddr && !/^0x[0-9a-fA-F]{40}$/.test(cleanAddr)) {
          res.status(400).json({ ok: false, error: 'آدرس کیف پول اصلی (0x...) معتبر نیست.' });
          return;
        }
        target.accountAddress = cleanAddr || undefined;
        if (cleanAddr) target.apiKeyMasked = maskKey(cleanAddr);
      }
      const newPriv = String(body.apiPrivateKey || body.apiPrivateKeyHex || '').trim();
      if (newPriv) {
        if (newPriv.length < 32 || newPriv.length > 256) {
          res.status(400).json({ ok: false, error: 'کلید خصوصی API Wallet معتبر نیست.' });
          return;
        }
        target.apiPrivateKeyEnc = encryptSecret(newPriv, activeEncKey);
        if (!target.accountAddress) target.apiKeyMasked = maskKey(newPriv);
      }
    } else {
      const newKey = String(body.apiKey || '').trim();
      const newSecret = String(body.apiSecret || '').trim();
      if (newKey) {
        if (newKey.length > 256) {
          res.status(400).json({ ok: false, error: 'طول API Key نامعتبر است.' });
          return;
        }
        target.apiKeyEnc = encryptSecret(newKey, activeEncKey);
        target.apiKeyMasked = maskKey(newKey);
      }
      if (newSecret) {
        if (newSecret.length > 512) {
          res.status(400).json({ ok: false, error: 'طول API Secret نامعتبر است.' });
          return;
        }
        target.apiSecretEnc = encryptSecret(newSecret, activeEncKey);
      }
    }

    if (body.isDefault === true) {
      for (const p of cachedProfiles) {
        if (p.ownerHash === ownerHash && p.exchange === target.exchange) {
          p.isDefault = p.id === target.id;
        }
      }
    }

    target.updatedAt = Date.now();
    persistStore();
    if (target.isDefault) {
      syncProfileToLegacyActiveStore(target);
    }

    res.json({
      ok: true,
      profile: toPublicProfile(target),
      profiles: listPublicExchangeProfiles(ownerHash),
    });
  });

  // Delete a named API profile
  app.delete('/api/exchange-profiles/:id', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر (X-Alert-Owner-Key) نامعتبر است.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    if (!SAFE_PROFILE_ID_RE.test(id)) {
      res.status(400).json({ ok: false, error: 'شناسه پروفایل API نامعتبر است.' });
      return;
    }

    ensureLegacyProfilesImported(ownerHash);
    const idx = cachedProfiles.findIndex((p) => p.id === id && p.ownerHash === ownerHash);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'پروفایل API مورد نظر پیدا نشد.' });
      return;
    }
    const removed = cachedProfiles[idx];
    cachedProfiles.splice(idx, 1);

    if (removed.isDefault) {
      const replacement = cachedProfiles.find(
        (p) => p.ownerHash === ownerHash && p.exchange === removed.exchange
      );
      if (replacement) {
        replacement.isDefault = true;
        syncProfileToLegacyActiveStore(replacement);
      }
    }

    persistStore();
    res.json({ ok: true, profiles: listPublicExchangeProfiles(ownerHash) });
  });

  // Read-only connection test for a specific named API profile
  app.post('/api/exchange-profiles/:id/test', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readAlertOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه کاربر (X-Alert-Owner-Key) نامعتبر است.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    if (!SAFE_PROFILE_ID_RE.test(id)) {
      res.status(400).json({ ok: false, error: 'شناسه پروفایل API نامعتبر است.' });
      return;
    }

    const prof = getDecryptedExchangeProfile(ownerHash, id);
    if (!prof) {
      res.status(404).json({ ok: false, error: 'پروفایل API پیدا نشد یا کلید آن ناقص است.' });
      return;
    }

    try {
      if (prof.exchange === 'mexc') {
        const r = await testMexcConnection({
          apiKey: prof.apiKey,
          apiSecret: prof.apiSecret,
          marketMode: prof.marketMode,
        });
        res.json({ ok: r.ok, summaryFa: r.summaryFa, error: r.error });
        return;
      }
      if (prof.exchange === 'tabdeal') {
        const r = await testTabdealConnection({
          apiKey: prof.apiKey,
          apiSecret: prof.apiSecret,
        });
        res.json({ ok: r.ok, summaryFa: r.summaryFa, error: r.error });
        return;
      }
      if (prof.exchange === 'bingx') {
        const r = await testBingxConnection({
          apiKey: prof.apiKey,
          apiSecret: prof.apiSecret,
          ownerHash,
        });
        res.json({ ok: r.ok, summaryFa: r.summaryFa, error: r.error });
        return;
      }
      if (prof.exchange === 'hyperliquid') {
        const r = await testHyperliquidConnection({
          accountAddress: prof.accountAddress || undefined,
          apiPrivateKeyHex: prof.apiPrivateKeyHex,
        });
        res.json({ ok: r.ok, summaryFa: r.summaryFa, error: r.error });
        return;
      }
      const r = await testLBankConnection({
        apiKey: prof.apiKey,
        apiSecret: prof.apiSecret,
        marketMode: prof.marketMode,
      });
      res.json({ ok: r.ok, summaryFa: r.summaryFa, error: r.error });
    } catch {
      res.status(502).json({ ok: false, error: 'خطا در برقراری ارتباط با صرافی برای تست اتصال.' });
    }
  });
}
