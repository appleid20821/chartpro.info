import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  adminResetServerUserPassword,
  adminSendUserPasswordResetCode,
  deleteRegisteredServerUserByEmail,
  deleteServerScriptByAdmin,
  listAllSavedServerScripts,
  listRegisteredServerUsers,
  resolveServerSessionUser,
  verifyMutationCsrf,
} from './accountStore.ts';
import {
  getAuthMailSupportSettingsView,
  sendSupportTelegramTest,
  sendTestSmtpEmail,
  updateAuthMailSupportSettings,
} from './mailAndSupportStore.ts';
import {
  initApiRegistry,
  isValidManagedApiId,
  listManagedApis,
  testAllManagedApis,
  testManagedApi,
  updateManagedApi,
} from './apiRegistry.ts';
import {
  getAdminIranProxyStatus,
  initIranProxyStore,
  testAdminIranProxy,
  updateAdminIranProxy,
} from './iranProxy.ts';
import {
  createFullSiteBackup,
  createServerBackup,
  listServerBackups,
  restoreFullSiteBackupById,
  restoreFullSiteBackupFromBuffer,
  restoreServerBackup,
  getBackupFileForDownload,
  getBackupPayloadById,
  deleteServerBackup,
  getPublicBackupSettings,
  loadBackupSettings,
  saveBackupSettings,
  updateTelegramBackupConfig,
  testTelegramBackupBot,
  sendBackupToTelegram,
  initScheduledBackups,
  type SiteBackupPayload,
} from './backupStore.ts';
import {
  getSiteSettings,
  initSiteSettingsStore,
  reloadSiteSettingsFromDisk,
  updateSiteSettings,
} from './siteSettingsStore.ts';
import {
  cancelDeployJob,
  clearSavedSshConfig,
  getDeployJobStatus,
  getSavedSshConfigView,
  listRecentDeployJobs,
  saveSshConfig,
  startSshDeployJob,
  startSshUpdateJob,
  testSshConnection,
} from './sshDeployer.ts';
import type {
  AccessGrantReason,
  AdminDashboardPayload,
  AdminEntryRecord,
  AdminUserRecord,
  AdminWalletRecord,
  EffectiveTier,
  PublicTokenGateInfo,
  SiteFeatureAccessMode,
  SiteFeatureCategory,
  SiteFeatureGateItem,
  SiteFeatureId,
  SiteSeoSettings,
  SshDeployConfigInput,
  SiteFeaturePolicyPayload,
  TokenGateChainOption,
  UserAccessStatus,
  UserFeatureOverrideInput,
  UserFeatureOverridesMap,
} from '../types/access.ts';
import type { ChatFeatureCatalogItem } from '../types/chat.ts';

const OWNER_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'appleid20821@gmail.com')
  .trim()
  .toLowerCase();
const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days free trial per Gmail
const HOURLY_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const WALLET_ADMIN_COOKIE_NAME = 'ethlab_wadmin_sid';
const WALLET_ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const WALLET_CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const HEX_SIG_RE = /^0x[a-fA-F0-9]{130}$/;

interface RpcChainConfig {
  id: string;
  label: string;
  rpcUrls: string[];
}

const TOKEN_GATE_CHAINS: RpcChainConfig[] = [
  { id: 'ethereum', label: 'Ethereum', rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://cloudflare-eth.com'] },
  { id: 'base', label: 'Base', rpcUrls: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'] },
  { id: 'arbitrum', label: 'Arbitrum', rpcUrls: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'] },
  { id: 'optimism', label: 'Optimism', rpcUrls: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'] },
  { id: 'polygon', label: 'Polygon', rpcUrls: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon-rpc.com'] },
  { id: 'bsc', label: 'BNB Chain (BSC)', rpcUrls: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org'] },
  { id: 'avalanche', label: 'Avalanche', rpcUrls: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'] },
  { id: 'zksync', label: 'zkSync Era', rpcUrls: ['https://mainnet.era.zksync.io'] },
  { id: 'scroll', label: 'Scroll', rpcUrls: ['https://scroll-rpc.publicnode.com', 'https://rpc.scroll.io'] },
  { id: 'linea', label: 'Linea', rpcUrls: ['https://linea-rpc.publicnode.com', 'https://rpc.linea.build'] },
  { id: 'mantle', label: 'Mantle', rpcUrls: ['https://mantle-rpc.publicnode.com', 'https://rpc.mantle.xyz'] },
  { id: 'blast', label: 'Blast', rpcUrls: ['https://rpc.blast.io'] },
  { id: 'sonic', label: 'Sonic', rpcUrls: ['https://rpc.soniclabs.com'] },
  { id: 'celo', label: 'Celo', rpcUrls: ['https://forno.celo.org'] },
];

const CHAIN_BY_ID = new Map(TOKEN_GATE_CHAINS.map((c) => [c.id, c]));

interface StoredAccessUser {
  email: string;
  displayName: string;
  source: 'server' | 'firebase' | 'admin';
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  trialEndsAtMs: number;
  manualTier: 'auto' | 'free' | 'premium';
  manualPremiumEndsAtMs: number | null;
  note: string;
  featureOverrides?: UserFeatureOverridesMap;
}

interface StoredConnectedWallet {
  address: string;
  walletName: string;
  brand: string;
  linkedEmail: string | null;
  connectedAtMs: number;
  lastSeenAtMs: number;
  tokenBalance: number | null;
  tokenBalanceRaw: string | null;
  meetsTokenGate: boolean;
  lastCheckedAtMs: number | null;
  lastCheckError: string | null;
}

interface StoredTokenGateConfig {
  enabled: boolean;
  chainId: string;
  contractAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  minAmount: number;
  lastHourlyCheckAtMs: number | null;
}

interface StoredWalletAdminSession {
  tokenHash: string;
  walletAddress: string; // lowercase 0x...
  expiresAtMs: number;
}

interface StoredFeatureGate {
  manualAccess: SiteFeatureAccessMode;
  timedAccess: SiteFeatureAccessMode | null;
  timedEndsAtMs: number | null;
  updatedAtMs: number;
}

interface SiteFeatureDefinition {
  id: SiteFeatureId;
  label: string;
  description: string;
  category: SiteFeatureCategory;
  defaultAccess: SiteFeatureAccessMode;
}

const SITE_FEATURE_CATALOG: SiteFeatureDefinition[] = [
  {
    id: 'deep_history_3m',
    label: 'تاریخچه فوق‌عمیق ۳ میلیون کندل',
    description: 'مشاهده و بکتست کامل تا ۳,۰۰۰,۰۰۰ کندل روی چارت و موتور بکتست',
    category: 'backtest',
    defaultAccess: 'vip',
  },
  {
    id: 'range_backtest',
    label: 'بکتست بازه تاریخ دستی',
    description: 'اجرای بکتست سرور روی بازه تاریخ دلخواه از ۲۰۱۷ تا امروز',
    category: 'backtest',
    defaultAccess: 'vip',
  },
  {
    id: 'dex_trending',
    label: 'اسکرینر دکس ترند (DEX Trending)',
    description: 'مشاهده توکن‌های ترند و داغ صرافی‌های غیرمتمرکز',
    category: 'markets',
    defaultAccess: 'vip',
  },
  {
    id: 'unlimited_scripts',
    label: 'ذخیره نامحدود اسکریپت‌های Pine Script',
    description: 'ذخیره بیش از یک استراتژی شخصی در حساب کاربری',
    category: 'backtest',
    defaultAccess: 'vip',
  },
  {
    id: 'pine_editor',
    label: 'ویرایشگر شناور کد Pine Script',
    description: 'باز کردن ویرایشگر کد و ویرایش استراتژی‌ها و اندیکاتورها',
    category: 'chart',
    defaultAccess: 'free',
  },
  {
    id: 'indicators',
    label: 'اندیکاتورهای تکنیکال چارت',
    description: 'افزودن اندیکاتورهای تکنیکال آماده و سفارشی روی چارت',
    category: 'chart',
    defaultAccess: 'free',
  },
  {
    id: 'strategy_settings',
    label: 'تنظیمات استراتژی و استاپ تریل',
    description: 'پنجره تنظیمات سریع حد سود، حد ضرر و استاپ تریل روی چارت',
    category: 'chart',
    defaultAccess: 'free',
  },
  {
    id: 'strategy_optimizer',
    label: 'بهینه‌ساز خودکار پارامترهای استراتژی (سرور)',
    description: 'تست خودکار تصادفی بدون تکرار پارامترها روی سرور برای یافتن بهترین سود، وین‌ریت یا ضریب سود به‌همراه خروجی اکسل',
    category: 'backtest',
    defaultAccess: 'vip',
  },
  {
    id: 'bar_replay',
    label: 'بکتست کندل لایو (Bar Replay)',
    description: 'پخش کندل‌به‌کندل بازار و تست زنده استراتژی روی چارت',
    category: 'backtest',
    defaultAccess: 'free',
  },
  {
    id: 'price_alerts',
    label: 'هشدار قیمت (تلگرام، مرورگر و وبهوک)',
    description: 'ساخت هشدار قیمت ۲۴/۷ روی جفت‌ارزها و ارسال خودکار سیگنال',
    category: 'alerts',
    defaultAccess: 'free',
  },
  {
    id: 'volume_alerts',
    label: 'هشدار حجم و میانگین متحرک حجم',
    description: 'هشدار شکست یا کاهش حجم کندل نسبت به میانگین متحرک',
    category: 'alerts',
    defaultAccess: 'free',
  },
  {
    id: 'forex_markets',
    label: 'بازارهای فارکس، طلا و جفت‌ارزها',
    description: 'دسترسی به نمودار و بکتست طلا (XAUUSD)، یورو، پوند و جفت‌ارزهای فارکس',
    category: 'markets',
    defaultAccess: 'free',
  },
  {
    id: 'wallet_nft',
    label: 'اتصال ولت و نمایش NFTها',
    description: 'اتصال ولت وب۳ و مشاهده موجودی NFTهای کیف پول',
    category: 'markets',
    defaultAccess: 'free',
  },
  {
    id: 'chat_room',
    label: 'ورود به چت روم معامله‌گران',
    description: 'در صورت VIP شدن این گزینه، فقط کاربران VIP و مدیران می‌توانند وارد چت روم شوند',
    category: 'community',
    defaultAccess: 'free',
  },
  {
    id: 'multi_chart_pro',
    label: 'چیدمان چندچارته پیشرفته (۴، ۸ و ۱۶ چارت همزمان)',
    description: 'نمایش همزمان ۴، ۸ یا ۱۶ چارت مستقل در یک صفحه (چیدمان ۱ و ۲ چارته رایگان است)',
    category: 'chart',
    defaultAccess: 'vip',
  },
];

const SITE_FEATURE_BY_ID = new Map(SITE_FEATURE_CATALOG.map((f) => [f.id, f]));

interface AccessStoreState {
  users: Record<string, StoredAccessUser>;
  wallets: Record<string, StoredConnectedWallet>;
  tokenGate: StoredTokenGateConfig;
  adminEmails: AdminEntryRecord[];
  adminWallets: AdminEntryRecord[];
  walletAdminSessions: StoredWalletAdminSession[];
  chatMenuEnabled: boolean;
  tabLimits: {
    freeMaxTabs: number;
    vipMaxTabs: number;
  };
  featureGates: Partial<Record<SiteFeatureId, StoredFeatureGate>>;
}

export interface VerifiedIdentity {
  email: string;
  displayName: string;
  source: 'server' | 'firebase';
}

interface ResolvedAdminActor {
  isAdmin: boolean;
  isOwner: boolean;
  via: 'owner' | 'email' | 'wallet' | null;
  actorLabel: string;
  verifiedWalletAddress: string | null;
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isRequestHttps(req: Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || fwdProto === 'https';
}

function setWalletAdminCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(WALLET_ADMIN_SESSION_TTL_MS / 1000);
  const parts = [
    `${WALLET_ADMIN_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isRequestHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearWalletAdminCookie(req: Request, res: Response): void {
  const parts = [`${WALLET_ADMIN_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isRequestHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * Cryptographic EIP-191 personal_sign address recovery using @noble/curves & @noble/hashes.
 */
function recoverEip191Signer(message: string, signatureHex: string): string | null {
  if (!HEX_SIG_RE.test(signatureHex)) return null;
  try {
    const sigBytes = Buffer.from(signatureHex.slice(2), 'hex');
    if (sigBytes.length !== 65) return null;
    const vRaw = sigBytes[64];
    const recoveryBit = vRaw >= 27 ? vRaw - 27 : vRaw;
    if (recoveryBit !== 0 && recoveryBit !== 1) return null;

    const nobleSig = new Uint8Array(65);
    nobleSig[0] = recoveryBit;
    nobleSig.set(sigBytes.subarray(0, 64), 1);

    const prefix = `\x19Ethereum Signed Message:\n${Buffer.byteLength(message, 'utf8')}${message}`;
    const msgHash = keccak_256(Buffer.from(prefix, 'utf8'));
    const pubCompressed = secp256k1.recoverPublicKey(nobleSig, msgHash, { prehash: false });
    const pubUncompressed = secp256k1.Point.fromBytes(pubCompressed).toBytes(false);
    const addrBytes = keccak_256(pubUncompressed.slice(1)).slice(-20);
    return `0x${Buffer.from(addrBytes).toString('hex').toLowerCase()}`;
  } catch {
    return null;
  }
}

// --- Cryptographic Firebase ID Token verification (RS256 against official Google X.509 certs) ---
let cachedFirebaseProjectId: string | null = null;
function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId !== null) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) {
        cachedFirebaseProjectId = parsed.projectId;
        return cachedFirebaseProjectId;
      }
    }
  } catch {
    // ignore
  }
  cachedFirebaseProjectId = '';
  return cachedFirebaseProjectId;
}

let googleCertsCache: { certs: Record<string, string>; expiresAtMs: number } | null = null;
async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (googleCertsCache && googleCertsCache.expiresAtMs > now) {
    return googleCertsCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(6000) }
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch Google public certs (HTTP ${res.status})`);
  }
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 21600) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  googleCertsCache = { certs, expiresAtMs: now + ttlSec * 1000 };
  return certs;
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseBearerToken(token: string): Promise<VerifiedIdentity | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getGoogleSecureTokenCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = base64UrlDecode(parts[2]);
    const valid = crypto.verify('RSA-SHA256', signingInput, certPem, signature);
    if (!valid) return null;

    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat === 'number' && payload.iat > nowSec + 300) return null;
    if (!payload.email || payload.email_verified !== true) return null;

    const email = payload.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return null;

    return {
      email,
      displayName: (payload.name || email.split('@')[0] || 'کاربر گوگل').slice(0, 80),
      source: 'firebase',
    };
  } catch {
    return null;
  }
}

// --- On-chain ERC-20 / ERC-721 balanceOf + decimals + symbol JSON-RPC calls ---
function decodeAbiString(hex: string): string {
  if (!hex || hex === '0x' || hex.length < 66) return '';
  const clean = hex.slice(2);
  try {
    if (clean.length >= 128) {
      const len = Number(BigInt('0x' + clean.slice(64, 128)));
      if (len > 0 && len <= 64) {
        const strHex = clean.slice(128, 128 + len * 2);
        return Buffer.from(strHex, 'hex')
          .toString('utf8')
          .replace(/[\u0000-\u001F\u007F]/g, '')
          .trim();
      }
    }
    return Buffer.from(clean.slice(0, 64), 'hex')
      .toString('utf8')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim();
  } catch {
    return '';
  }
}

async function rpcEthCall(rpcUrl: string, to: string, data: string): Promise<string | null> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to, data }, 'latest'],
    }),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: unknown; error?: unknown };
  if (json.error || typeof json.result !== 'string' || !json.result.startsWith('0x')) {
    return null;
  }
  return json.result;
}

async function fetchContractMetadata(
  chainId: string,
  contractAddress: string
): Promise<{ symbol: string; decimals: number }> {
  const chain = CHAIN_BY_ID.get(chainId);
  if (!chain) return { symbol: 'TOKEN', decimals: 18 };

  for (const rpcUrl of chain.rpcUrls) {
    try {
      const [decHex, symHex] = await Promise.all([
        rpcEthCall(rpcUrl, contractAddress, '0x313ce567'),
        rpcEthCall(rpcUrl, contractAddress, '0x95d89b41'),
      ]);
      let decimals = 0;
      if (decHex && decHex !== '0x') {
        const parsed = Number(BigInt(decHex));
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 36) {
          decimals = parsed;
        }
      }
      const symbol = decodeAbiString(symHex || '') || 'TOKEN';
      return { symbol: symbol.slice(0, 24), decimals };
    } catch {
      // try next RPC
    }
  }
  return { symbol: 'TOKEN', decimals: 18 };
}

function formatBigIntBalance(raw: bigint, decimals: number): number {
  if (decimals <= 0) return Number(raw);
  const divisor = 10n ** BigInt(decimals);
  const whole = raw / divisor;
  const frac = raw % divisor;
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, 6);
  const num = Number(`${whole.toString()}.${fracStr}`);
  return Number.isFinite(num) ? num : Number(whole);
}

async function queryWalletTokenBalance(
  chainId: string,
  contractAddress: string,
  tokenDecimals: number,
  walletAddress: string
): Promise<{ balance: number; raw: string } | { error: string }> {
  const chain = CHAIN_BY_ID.get(chainId);
  if (!chain) return { error: 'شبکه نامعتبر است' };
  const paddedAddr = walletAddress.toLowerCase().slice(2).padStart(64, '0');
  const callData = `0x70a08231${paddedAddr}`;

  let lastErr = 'خطا در ارتباط با نود شبکه';
  for (const rpcUrl of chain.rpcUrls) {
    try {
      const resHex = await rpcEthCall(rpcUrl, contractAddress, callData);
      if (resHex === null) {
        lastErr = 'پاسخی از کانترکت دریافت نشد';
        continue;
      }
      const rawBig = resHex === '0x' ? 0n : BigInt(resHex);
      const balance = formatBigIntBalance(rawBig, tokenDecimals);
      return { balance, raw: rawBig.toString() };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'خطای شبکه RPC';
    }
  }
  return { error: lastErr };
}

function writeJsonAtomic(targetPath: string, data: unknown): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export interface AccessControlHandle {
  checkRequestHasPremium: (req: Request) => Promise<boolean>;
  checkRequestCanUseFeature: (req: Request, featureId: SiteFeatureId) => Promise<boolean>;
  isChatMenuEnabled: () => boolean;
  isFeatureVip: (featureId: SiteFeatureId) => boolean;
  canUserUseFeature: (
    email: string | null,
    hasPremium: boolean,
    isAdmin: boolean,
    featureId: SiteFeatureId
  ) => boolean;
  getChatFeatureCatalog: () => ChatFeatureCatalogItem[];
  onChatMenuEnabledChange: (listener: (enabled: boolean) => void) => () => void;
  resolveRequestChatAuth: (
    req: { headers: Record<string, string | string[] | undefined> },
    optionalBearerToken?: string,
    optionalWalletAddress?: string
  ) => Promise<{
    authenticated: boolean;
    email: string;
    displayName: string;
    isAdmin: boolean;
    isOwnerAdmin: boolean;
    hasPremium: boolean;
    role: 'admin' | 'vip' | 'member' | 'guest';
  }>;
  listUsersForChat: () => {
    email: string;
    displayName: string;
    role: 'admin' | 'vip' | 'member';
    effectiveTier: 'free' | 'trial' | 'premium';
    manualTier: 'auto' | 'free' | 'premium';
    isOwnerAdmin: boolean;
    featureOverrides: UserFeatureOverridesMap;
  }[];
  adminSetUserTierDirect: (
    email: string,
    tier: 'premium' | 'free' | 'auto',
    durationDays?: number,
    permanent?: boolean
  ) => { ok: true; newRole: 'admin' | 'vip' | 'member' } | { ok: false; error: string };
  adminSetUserFeatureOverridesDirect: (
    email: string,
    overrides: Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>,
    replaceAll?: boolean
  ) => { ok: true; featureOverrides: UserFeatureOverridesMap } | { ok: false; error: string };
  isEmailOrWalletAdmin: (identifier: string) => boolean;
}

export interface AccessControlOptions {
  onClearCaches?: () => { clearedMemoryEntries: number; clearedDiskFiles: number };
}

export function registerAccessControlRoutes(
  app: Express,
  cacheDir: string,
  options?: AccessControlOptions
): AccessControlHandle {
  initApiRegistry(cacheDir);
  initIranProxyStore(cacheDir);
  initScheduledBackups();
  initSiteSettingsStore(cacheDir);
  const accessDir = path.resolve(cacheDir, 'access');
  const stateFile = path.resolve(accessDir, 'state.json');
  fs.mkdirSync(accessDir, { recursive: true });

  const defaultState = (): AccessStoreState => ({
    users: {},
    wallets: {},
    tokenGate: {
      enabled: false,
      chainId: 'ethereum',
      contractAddress: '',
      tokenSymbol: 'TOKEN',
      tokenDecimals: 18,
      minAmount: 1,
      lastHourlyCheckAtMs: null,
    },
    adminEmails: [],
    adminWallets: [],
    walletAdminSessions: [],
    chatMenuEnabled: true,
    tabLimits: {
      freeMaxTabs: 2,
      vipMaxTabs: 5,
    },
    featureGates: {},
  });

  const normalizeTabLimits = (raw: unknown): { freeMaxTabs: number; vipMaxTabs: number } => {
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const rawFree = Number(obj.freeMaxTabs);
    const rawVip = Number(obj.vipMaxTabs);
    const freeMaxTabs = Number.isInteger(rawFree) && rawFree >= 1 && rawFree <= 20 ? rawFree : 2;
    const vipMaxTabs = Number.isInteger(rawVip) && rawVip >= 1 && rawVip <= 50 ? rawVip : 5;
    return { freeMaxTabs, vipMaxTabs };
  };

  const loadState = (): AccessStoreState => {
    try {
      if (!fs.existsSync(stateFile)) return defaultState();
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<AccessStoreState>;
      const now = Date.now();
      return {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        wallets: parsed.wallets && typeof parsed.wallets === 'object' ? parsed.wallets : {},
        tokenGate: {
          ...defaultState().tokenGate,
          ...(parsed.tokenGate && typeof parsed.tokenGate === 'object' ? parsed.tokenGate : {}),
        },
        adminEmails: Array.isArray(parsed.adminEmails) ? parsed.adminEmails : [],
        adminWallets: Array.isArray(parsed.adminWallets) ? parsed.adminWallets : [],
        walletAdminSessions: Array.isArray(parsed.walletAdminSessions)
          ? parsed.walletAdminSessions.filter((s) => s && s.expiresAtMs > now)
          : [],
        chatMenuEnabled: parsed.chatMenuEnabled !== false,
        tabLimits: normalizeTabLimits(parsed.tabLimits),
        featureGates:
          parsed.featureGates && typeof parsed.featureGates === 'object' ? parsed.featureGates : {},
      };
    } catch {
      return defaultState();
    }
  };

  let state: AccessStoreState = loadState();
  const chatEnabledListeners = new Set<(enabled: boolean) => void>();

  const persistState = (): void => {
    const now = Date.now();
    state.walletAdminSessions = state.walletAdminSessions
      .filter((s) => s.expiresAtMs > now)
      .slice(-200);
    writeJsonAtomic(stateFile, state);
  };

  const resolveFeatureItem = (def: SiteFeatureDefinition, now = Date.now()): SiteFeatureGateItem => {
    const stored = state.featureGates[def.id];
    const manualAccess: SiteFeatureAccessMode =
      stored?.manualAccess === 'vip' || stored?.manualAccess === 'free'
        ? stored.manualAccess
        : def.defaultAccess;
    const timedActive = Boolean(
      stored &&
        (stored.timedAccess === 'vip' || stored.timedAccess === 'free') &&
        stored.timedEndsAtMs &&
        stored.timedEndsAtMs > now
    );
    const timedAccess = timedActive ? stored!.timedAccess : null;
    const timedEndsAtMs = timedActive ? stored!.timedEndsAtMs : null;
    const effectiveAccess: SiteFeatureAccessMode = timedAccess ?? manualAccess;
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      category: def.category,
      defaultAccess: def.defaultAccess,
      manualAccess,
      timedAccess,
      timedEndsAtMs,
      effectiveAccess,
      updatedAtMs: stored?.updatedAtMs ?? null,
    };
  };

  const isFeatureVipNow = (featureId: SiteFeatureId): boolean => {
    const def = SITE_FEATURE_BY_ID.get(featureId);
    if (!def) return false;
    return resolveFeatureItem(def).effectiveAccess === 'vip';
  };

  const sanitizeFeatureOverrides = (raw: unknown): UserFeatureOverridesMap => {
    if (!raw || typeof raw !== 'object') return {};
    const out: UserFeatureOverridesMap = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!SITE_FEATURE_BY_ID.has(k as SiteFeatureId)) continue;
      if (v === 'allow' || v === 'deny') {
        out[k as SiteFeatureId] = v;
      }
    }
    return out;
  };

  const resolveUserFeatureAccess = (
    email: string | null,
    hasPremium: boolean,
    isAdminFlag: boolean,
    featureId: SiteFeatureId
  ): boolean => {
    if (isAdminFlag) return true;
    const normEmail = email ? email.trim().toLowerCase() : null;
    if (normEmail) {
      const ov = state.users[normEmail]?.featureOverrides?.[featureId];
      if (ov === 'allow') return true;
      if (ov === 'deny') return false;
    }
    if (!isFeatureVipNow(featureId)) return true;
    return hasPremium;
  };

  const buildEffectiveFeatureMap = (): Record<SiteFeatureId, SiteFeatureAccessMode> => {
    const now = Date.now();
    const out = {} as Record<SiteFeatureId, SiteFeatureAccessMode>;
    for (const def of SITE_FEATURE_CATALOG) {
      out[def.id] = resolveFeatureItem(def, now).effectiveAccess;
    }
    return out;
  };

  const buildSitePolicyPayload = (): SiteFeaturePolicyPayload => {
    const now = Date.now();
    return {
      chatMenuEnabled: state.chatMenuEnabled !== false,
      tabLimits: normalizeTabLimits(state.tabLimits),
      features: SITE_FEATURE_CATALOG.map((def) => resolveFeatureItem(def, now)),
    };
  };

  // In-memory single-use EIP-191 login challenges for wallet admins
  const pendingWalletChallenges = new Map<
    string,
    { nonce: string; message: string; expiresAtMs: number }
  >();

  let nextHourlyCheckAtMs = Date.now() + HOURLY_CHECK_INTERVAL_MS;
  let checkInFlight: Promise<void> | null = null;

  const isEmailAdmin = (email: string | null): boolean => {
    if (!email) return false;
    const norm = email.trim().toLowerCase();
    if (norm === OWNER_ADMIN_EMAIL) return true;
    return state.adminEmails.some((a) => a.value.toLowerCase() === norm);
  };

  const isWalletInAdminList = (address: string | null): boolean => {
    if (!address || !EVM_ADDRESS_RE.test(address)) return false;
    const norm = address.trim().toLowerCase();
    return state.adminWallets.some((a) => a.value.toLowerCase() === norm);
  };

  const resolveVerifiedAdminWalletSession = (req: Request): string | null => {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[WALLET_ADMIN_COOKIE_NAME];
    if (!rawToken || rawToken.length < 32) return null;
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const session = state.walletAdminSessions.find(
      (s) => s.tokenHash === tokenHash && s.expiresAtMs > now
    );
    if (!session) return null;
    // Immediately honor admin-wallet revocation
    if (!isWalletInAdminList(session.walletAddress)) return null;
    return session.walletAddress;
  };

  const syncServerAccountsIntoState = (): void => {
    const serverUsers = listRegisteredServerUsers(cacheDir);
    let dirty = false;
    for (const su of serverUsers) {
      const email = su.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) continue;
      if (!state.users[email]) {
        const firstSeen = su.createdAtMs || Date.now();
        state.users[email] = {
          email,
          displayName: su.displayName || email.split('@')[0] || 'کاربر',
          source: 'server',
          firstSeenAtMs: firstSeen,
          lastSeenAtMs: firstSeen,
          trialEndsAtMs: firstSeen + TRIAL_DURATION_MS,
          manualTier: 'auto',
          manualPremiumEndsAtMs: null,
          note: '',
        };
        dirty = true;
      }
    }
    if (dirty) persistState();
  };

  const ensureUserTracked = (identity: VerifiedIdentity): StoredAccessUser => {
    const now = Date.now();
    const email = identity.email.toLowerCase();
    const existing = state.users[email];
    if (existing) {
      let changed = false;
      if (now - existing.lastSeenAtMs > 60_000) {
        existing.lastSeenAtMs = now;
        changed = true;
      }
      if (identity.displayName && existing.displayName !== identity.displayName && existing.source === 'admin') {
        existing.displayName = identity.displayName;
        existing.source = identity.source;
        changed = true;
      }
      if (changed) persistState();
      return existing;
    }

    const created: StoredAccessUser = {
      email,
      displayName: identity.displayName || email.split('@')[0] || 'کاربر',
      source: identity.source,
      firstSeenAtMs: now,
      lastSeenAtMs: now,
      trialEndsAtMs: now + TRIAL_DURATION_MS,
      manualTier: 'auto',
      manualPremiumEndsAtMs: null,
      note: '',
    };
    state.users[email] = created;
    persistState();
    return created;
  };

  const resolveVerifiedIdentity = async (req: Request): Promise<VerifiedIdentity | null> => {
    const srvUser = resolveServerSessionUser(req, cacheDir);
    if (srvUser && EMAIL_RE.test(srvUser.email)) {
      return {
        email: srvUser.email.toLowerCase(),
        displayName: srvUser.displayName,
        source: 'server',
      };
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token.length > 50 && token.length < 8192) {
        return verifyFirebaseBearerToken(token);
      }
    }

    return null;
  };

  const resolveAdminActor = async (
    req: Request,
    preResolvedIdentity?: VerifiedIdentity | null
  ): Promise<ResolvedAdminActor> => {
    const identity =
      preResolvedIdentity !== undefined ? preResolvedIdentity : await resolveVerifiedIdentity(req);
    if (identity?.email) {
      const norm = identity.email.toLowerCase();
      if (norm === OWNER_ADMIN_EMAIL) {
        return {
          isAdmin: true,
          isOwner: true,
          via: 'owner',
          actorLabel: norm,
          verifiedWalletAddress: resolveVerifiedAdminWalletSession(req),
        };
      }
      if (isEmailAdmin(norm)) {
        return {
          isAdmin: true,
          isOwner: false,
          via: 'email',
          actorLabel: norm,
          verifiedWalletAddress: resolveVerifiedAdminWalletSession(req),
        };
      }
    }

    const verifiedAdminWallet = resolveVerifiedAdminWalletSession(req);
    if (verifiedAdminWallet) {
      return {
        isAdmin: true,
        isOwner: false,
        via: 'wallet',
        actorLabel: verifiedAdminWallet,
        verifiedWalletAddress: verifiedAdminWallet,
      };
    }

    return {
      isAdmin: false,
      isOwner: false,
      via: null,
      actorLabel: '',
      verifiedWalletAddress: null,
    };
  };

  const getPublicTokenGateInfo = (): PublicTokenGateInfo => {
    const cfg = state.tokenGate;
    const chain = CHAIN_BY_ID.get(cfg.chainId);
    return {
      enabled: Boolean(cfg.enabled && EVM_ADDRESS_RE.test(cfg.contractAddress)),
      chainId: cfg.chainId,
      chainLabel: chain?.label || cfg.chainId,
      contractAddress: cfg.contractAddress,
      tokenSymbol: cfg.tokenSymbol || 'TOKEN',
      tokenDecimals: cfg.tokenDecimals,
      minAmount: cfg.minAmount,
      checkIntervalMinutes: 60,
      lastHourlyCheckAtMs: cfg.lastHourlyCheckAtMs,
    };
  };

  const checkSingleWallet = async (wallet: StoredConnectedWallet): Promise<void> => {
    const cfg = state.tokenGate;
    const now = Date.now();
    if (!cfg.enabled || !EVM_ADDRESS_RE.test(cfg.contractAddress) || cfg.minAmount <= 0) {
      wallet.meetsTokenGate = false;
      wallet.lastCheckError = null;
      return;
    }

    const res = await queryWalletTokenBalance(
      cfg.chainId,
      cfg.contractAddress,
      cfg.tokenDecimals,
      wallet.address
    );
    if ('error' in res) {
      wallet.lastCheckError = res.error;
      if (!wallet.lastCheckedAtMs || now - wallet.lastCheckedAtMs > 2 * HOURLY_CHECK_INTERVAL_MS) {
        wallet.meetsTokenGate = false;
      }
    } else {
      wallet.lastCheckedAtMs = now;
      wallet.tokenBalance = res.balance;
      wallet.tokenBalanceRaw = res.raw;
      wallet.meetsTokenGate = res.balance >= cfg.minAmount;
      wallet.lastCheckError = null;
    }
  };

  const recheckAllConnectedWallets = async (): Promise<void> => {
    if (checkInFlight) return checkInFlight;
    checkInFlight = (async () => {
      const now = Date.now();
      const wallets = Object.values(state.wallets);
      const cfg = state.tokenGate;

      if (!cfg.enabled || !EVM_ADDRESS_RE.test(cfg.contractAddress)) {
        for (const w of wallets) {
          w.meetsTokenGate = false;
          w.lastCheckError = null;
        }
        cfg.lastHourlyCheckAtMs = now;
        persistState();
        return;
      }

      for (let i = 0; i < wallets.length; i += 5) {
        const batch = wallets.slice(i, i + 5);
        await Promise.all(batch.map((w) => checkSingleWallet(w)));
      }
      cfg.lastHourlyCheckAtMs = now;
      persistState();
    })().finally(() => {
      checkInFlight = null;
      nextHourlyCheckAtMs = Date.now() + HOURLY_CHECK_INTERVAL_MS;
    });
    return checkInFlight;
  };

  // Automatic 1-hour background scheduler checking all connected wallets on-chain
  setInterval(() => {
    void recheckAllConnectedWallets();
  }, HOURLY_CHECK_INTERVAL_MS);

  const computeEffectiveAccess = (
    email: string | null,
    walletAddress: string | null,
    adminActor?: ResolvedAdminActor
  ): UserAccessStatus => {
    const now = Date.now();
    const normEmail = email ? email.trim().toLowerCase() : null;
    const normWallet =
      walletAddress && EVM_ADDRESS_RE.test(walletAddress)
        ? walletAddress.trim().toLowerCase()
        : null;

    const isOwnerAdmin = adminActor
      ? adminActor.isOwner
      : Boolean(normEmail && normEmail === OWNER_ADMIN_EMAIL);
    const isAdmin = adminActor ? adminActor.isAdmin : isEmailAdmin(normEmail);
    const adminVia = adminActor
      ? adminActor.via
      : isOwnerAdmin
      ? 'owner'
      : isAdmin
      ? 'email'
      : null;

    const walletCanVerifyAdmin = Boolean(!isAdmin && normWallet && isWalletInAdminList(normWallet));
    const userRec = normEmail ? state.users[normEmail] ?? null : null;

    const matchedWallets: StoredConnectedWallet[] = [];
    if (normWallet && state.wallets[normWallet]) {
      matchedWallets.push(state.wallets[normWallet]);
    }
    if (normEmail) {
      for (const w of Object.values(state.wallets)) {
        if (w.linkedEmail === normEmail && w.address.toLowerCase() !== normWallet) {
          matchedWallets.push(w);
        }
      }
    }

    const tokenGateActive = Boolean(
      state.tokenGate.enabled && EVM_ADDRESS_RE.test(state.tokenGate.contractAddress)
    );
    const qualifiedWallet = tokenGateActive
      ? matchedWallets.find((w) => w.meetsTokenGate) ?? null
      : null;
    const primaryWallet = matchedWallets[0] ?? null;

    const trialEndsAtMs = userRec?.trialEndsAtMs ?? null;
    const trialActive = Boolean(trialEndsAtMs && trialEndsAtMs > now);
    const trialDaysRemaining =
      trialActive && trialEndsAtMs
        ? Math.max(1, Math.ceil((trialEndsAtMs - now) / (24 * 60 * 60 * 1000)))
        : 0;

    const manualTier = userRec?.manualTier ?? 'auto';
    const manualPremiumEndsAtMs = userRec?.manualPremiumEndsAtMs ?? null;
    const manualPremiumActive =
      manualTier === 'premium' &&
      (manualPremiumEndsAtMs === null || manualPremiumEndsAtMs > now);

    let effectiveTier: EffectiveTier = 'free';
    let reason: AccessGrantReason = 'free';

    if (isAdmin) {
      effectiveTier = 'premium';
      reason = 'admin';
    } else if (manualPremiumActive) {
      effectiveTier = 'premium';
      reason = 'manual_premium';
    } else if (qualifiedWallet) {
      effectiveTier = 'premium';
      reason = 'token_gate';
    } else if (manualTier === 'free') {
      effectiveTier = 'free';
      reason = 'free';
    } else if (trialActive) {
      effectiveTier = 'trial';
      reason = 'trial';
    }

    return {
      email: normEmail,
      walletAddress: primaryWallet?.address ?? (normWallet ? walletAddress : null),
      isAdmin,
      isOwnerAdmin,
      adminVia,
      walletCanVerifyAdmin,
      effectiveTier,
      hasPremium: effectiveTier === 'premium' || effectiveTier === 'trial',
      reason,
      trialStartedAtMs: userRec?.firstSeenAtMs ?? null,
      trialEndsAtMs,
      trialDaysRemaining,
      manualTier,
      manualPremiumEndsAtMs: manualPremiumActive ? manualPremiumEndsAtMs : null,
      walletTokenBalance: (qualifiedWallet ?? primaryWallet)?.tokenBalance ?? null,
      walletMeetsTokenGate: Boolean(qualifiedWallet),
      walletLastCheckedAtMs: (qualifiedWallet ?? primaryWallet)?.lastCheckedAtMs ?? null,
      tokenGate: getPublicTokenGateInfo(),
      chatMenuEnabled: state.chatMenuEnabled !== false,
      tabLimits: normalizeTabLimits(state.tabLimits),
      featureGates: buildEffectiveFeatureMap(),
      featureOverrides: isAdmin ? {} : sanitizeFeatureOverrides(userRec?.featureOverrides),
    };
  };

  // Middleware protecting all /api/admin/* endpoints strictly to verified Owner, Admin Gmail, or Verified Admin Wallet
  const requireAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (req.method !== 'GET' && !verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const identity = await resolveVerifiedIdentity(req);
    const actor = await resolveAdminActor(req, identity);
    if (!actor.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت به این بخش دسترسی دارند.' });
      return;
    }
    if (identity) ensureUserTracked(identity);
    (req as Request & { adminActor?: ResolvedAdminActor }).adminActor = actor;
    next();
  };

  // GET /api/access/status?wallet=0x...
  app.get('/api/access/status', async (req: Request, res: Response) => {
    syncServerAccountsIntoState();
    const identity = await resolveVerifiedIdentity(req);
    if (identity) ensureUserTracked(identity);
    const adminActor = await resolveAdminActor(req, identity);

    const rawWallet = typeof req.query.wallet === 'string' ? req.query.wallet.trim() : '';
    const validWallet = EVM_ADDRESS_RE.test(rawWallet) ? rawWallet : null;

    if (validWallet) {
      const key = validWallet.toLowerCase();
      const rec = state.wallets[key];
      if (
        rec &&
        state.tokenGate.enabled &&
        (!rec.lastCheckedAtMs || Date.now() - rec.lastCheckedAtMs >= HOURLY_CHECK_INTERVAL_MS)
      ) {
        await checkSingleWallet(rec);
        persistState();
      }
    }

    const status = computeEffectiveAccess(identity?.email ?? null, validWallet, adminActor);
    res.json(status);
  });

  // POST /api/access/wallet-connect (read-only wallet registration & immediate token-gate balance check)
  app.post('/api/access/wallet-connect', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const body = req.body as { address?: unknown; walletName?: unknown; brand?: unknown };
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!EVM_ADDRESS_RE.test(address)) {
      res.status(400).json({ error: 'آدرس ولت EVM نامعتبر است.' });
      return;
    }

    const identity = await resolveVerifiedIdentity(req);
    if (identity) ensureUserTracked(identity);
    const adminActor = await resolveAdminActor(req, identity);

    const walletName =
      typeof body.walletName === 'string' ? body.walletName.trim().slice(0, 60) : 'DEX Wallet';
    const brand = typeof body.brand === 'string' ? body.brand.trim().slice(0, 24) : 'other';
    const key = address.toLowerCase();
    const now = Date.now();

    const existing = state.wallets[key];
    const record: StoredConnectedWallet = existing
      ? {
          ...existing,
          address,
          walletName: walletName || existing.walletName,
          brand: brand || existing.brand,
          linkedEmail: identity?.email ?? existing.linkedEmail,
          lastSeenAtMs: now,
        }
      : {
          address,
          walletName,
          brand,
          linkedEmail: identity?.email ?? null,
          connectedAtMs: now,
          lastSeenAtMs: now,
          tokenBalance: null,
          tokenBalanceRaw: null,
          meetsTokenGate: false,
          lastCheckedAtMs: null,
          lastCheckError: null,
        };

    state.wallets[key] = record;
    await checkSingleWallet(record);
    persistState();

    const status = computeEffectiveAccess(identity?.email ?? null, address, adminActor);
    res.json(status);
  });

  // --- Cryptographic EIP-191 Challenge-Response strictly for Listed Admin Wallets ---

  // POST /api/access/wallet-admin/challenge
  app.post('/api/access/wallet-admin/challenge', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const body = req.body as { address?: unknown };
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!EVM_ADDRESS_RE.test(address) || !isWalletInAdminList(address)) {
      res.status(403).json({ error: 'این ولت در لیست مدیران سایت ثبت نشده است.' });
      return;
    }

    const norm = address.toLowerCase();
    const now = Date.now();
    // Prune expired challenges
    for (const [k, v] of pendingWalletChallenges.entries()) {
      if (v.expiresAtMs <= now) pendingWalletChallenges.delete(k);
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const message = [
      'ورود امن مدیر به پنل مدیریت ETHLab',
      `Wallet: ${address}`,
      `Nonce: ${nonce}`,
      `IssuedAt: ${new Date(now).toISOString()}`,
      'توجه: این امضا فقط برای تایید مالکیت ولت مدیر است و هیچ تراکنش یا هزینه‌ای ندارد.',
    ].join('\n');

    pendingWalletChallenges.set(norm, {
      nonce,
      message,
      expiresAtMs: now + WALLET_CHALLENGE_TTL_MS,
    });
    res.json({ message, nonce });
  });

  // POST /api/access/wallet-admin/verify
  app.post('/api/access/wallet-admin/verify', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const body = req.body as { address?: unknown; signature?: unknown };
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    const signature = typeof body.signature === 'string' ? body.signature.trim() : '';

    if (!EVM_ADDRESS_RE.test(address) || !HEX_SIG_RE.test(signature)) {
      res.status(400).json({ error: 'امضا یا آدرس ولت نامعتبر است.' });
      return;
    }

    const norm = address.toLowerCase();
    if (!isWalletInAdminList(norm)) {
      res.status(403).json({ error: 'این ولت در لیست مدیران سایت نیست.' });
      return;
    }

    const challenge = pendingWalletChallenges.get(norm);
    pendingWalletChallenges.delete(norm); // single-use
    if (!challenge || challenge.expiresAtMs <= Date.now()) {
      res.status(400).json({ error: 'کد تایید منقضی شده است. لطفاً دوباره تلاش کنید.' });
      return;
    }

    const recovered = recoverEip191Signer(challenge.message, signature);
    if (!recovered || recovered !== norm) {
      res.status(401).json({ error: 'امضای دیجیتال با آدرس ولت مدیر مطابقت ندارد.' });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    state.walletAdminSessions.push({
      tokenHash: hashToken(rawToken),
      walletAddress: norm,
      expiresAtMs: Date.now() + WALLET_ADMIN_SESSION_TTL_MS,
    });
    persistState();
    setWalletAdminCookie(req, res, rawToken);

    const identity = await resolveVerifiedIdentity(req);
    const adminActor: ResolvedAdminActor = {
      isAdmin: true,
      isOwner: identity?.email === OWNER_ADMIN_EMAIL,
      via: identity?.email === OWNER_ADMIN_EMAIL ? 'owner' : 'wallet',
      actorLabel: norm,
      verifiedWalletAddress: norm,
    };
    const status = computeEffectiveAccess(identity?.email ?? null, address, adminActor);
    res.json(status);
  });

  // POST /api/access/wallet-admin/logout
  app.post('/api/access/wallet-admin/logout', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[WALLET_ADMIN_COOKIE_NAME];
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      state.walletAdminSessions = state.walletAdminSessions.filter((s) => s.tokenHash !== tokenHash);
      persistState();
    }
    clearWalletAdminCookie(req, res);
    res.json({ ok: true });
  });

  // --- ADMIN ROUTES ---

  const buildAdminOverview = (actorLabel: string): AdminDashboardPayload => {
    syncServerAccountsIntoState();
    const now = Date.now();
    const walletsList = Object.values(state.wallets).sort(
      (a, b) => b.lastSeenAtMs - a.lastSeenAtMs
    );

    const serverUserByEmail = new Map(
      listRegisteredServerUsers(cacheDir).map((su) => [su.email.toLowerCase(), su])
    );

    const usersList: AdminUserRecord[] = Object.values(state.users)
      .map((u) => {
        const linkedWallets = walletsList
          .filter((w) => w.linkedEmail === u.email)
          .map((w) => w.address);
        const eff = computeEffectiveAccess(u.email, linkedWallets[0] ?? null);
        const trialDaysRemaining =
          u.trialEndsAtMs > now
            ? Math.max(1, Math.ceil((u.trialEndsAtMs - now) / (24 * 60 * 60 * 1000)))
            : 0;
        const srvInfo = serverUserByEmail.get(u.email.toLowerCase());
        return {
          email: u.email,
          displayName: u.displayName,
          source: u.source,
          firstSeenAtMs: u.firstSeenAtMs,
          lastSeenAtMs: u.lastSeenAtMs,
          trialEndsAtMs: u.trialEndsAtMs,
          trialDaysRemaining,
          manualTier: u.manualTier,
          manualPremiumEndsAtMs: u.manualPremiumEndsAtMs,
          effectiveTier: eff.effectiveTier,
          reason: eff.reason,
          linkedWallets,
          walletMeetsTokenGate: eff.walletMeetsTokenGate,
          note: u.note || '',
          hasServerPassword: Boolean(srvInfo),
          emailVerified: srvInfo ? srvInfo.emailVerified : u.source === 'firebase',
          passwordUpdatedAtMs: srvInfo ? srvInfo.passwordUpdatedAtMs : null,
          featureOverrides: sanitizeFeatureOverrides(u.featureOverrides),
        };
      })
      .sort((a, b) => {
        if (a.email === OWNER_ADMIN_EMAIL) return -1;
        if (b.email === OWNER_ADMIN_EMAIL) return 1;
        return b.lastSeenAtMs - a.lastSeenAtMs;
      });

    const walletsDto: AdminWalletRecord[] = walletsList.map((w) => ({
      address: w.address,
      walletName: w.walletName,
      brand: w.brand,
      linkedEmail: w.linkedEmail,
      connectedAtMs: w.connectedAtMs,
      lastSeenAtMs: w.lastSeenAtMs,
      tokenBalance: w.tokenBalance,
      tokenBalanceRaw: w.tokenBalanceRaw,
      meetsTokenGate: Boolean(state.tokenGate.enabled && w.meetsTokenGate),
      lastCheckedAtMs: w.lastCheckedAtMs,
      lastCheckError: w.lastCheckError,
    }));

    const supportedChains: TokenGateChainOption[] = TOKEN_GATE_CHAINS.map((c) => ({
      id: c.id,
      label: c.label,
    }));

    return {
      adminEmail: OWNER_ADMIN_EMAIL,
      currentAdminActor: actorLabel || OWNER_ADMIN_EMAIL,
      admins: {
        ownerEmail: OWNER_ADMIN_EMAIL,
        emails: [...state.adminEmails].sort((a, b) => b.addedAtMs - a.addedAtMs),
        wallets: [...state.adminWallets].sort((a, b) => b.addedAtMs - a.addedAtMs),
      },
      users: usersList,
      wallets: walletsDto,
      tokenGate: getPublicTokenGateInfo(),
      supportedChains,
      nextHourlyCheckAtMs,
      sitePolicy: buildSitePolicyPayload(),
      stats: {
        totalUsers: usersList.length,
        premiumUsers: usersList.filter((u) => u.effectiveTier === 'premium').length,
        trialUsers: usersList.filter((u) => u.effectiveTier === 'trial').length,
        freeUsers: usersList.filter((u) => u.effectiveTier === 'free').length,
        totalWallets: walletsDto.length,
        qualifiedWallets: walletsDto.filter((w) => w.meetsTokenGate).length,
        totalAdmins: 1 + state.adminEmails.length + state.adminWallets.length,
      },
    };
  };

  // GET /api/admin/overview
  app.get('/api/admin/overview', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor;
    res.json(buildAdminOverview(actor?.actorLabel || OWNER_ADMIN_EMAIL));
  });

  // POST /api/admin/admins (add a site admin by Gmail OR by EVM Wallet)
  app.post('/api/admin/admins', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    const body = req.body as { type?: unknown; value?: unknown; label?: unknown };
    const type = body.type === 'email' || body.type === 'wallet' ? body.type : null;
    const rawValue = typeof body.value === 'string' ? body.value.trim() : '';
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) : '';

    if (!type) {
      res.status(400).json({ error: 'نوع مدیر باید جیمیل (email) یا ولت (wallet) باشد.' });
      return;
    }

    const now = Date.now();
    if (type === 'email') {
      const email = rawValue.toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 254) {
        res.status(400).json({ error: 'لطفاً یک آدرس جیمیل معتبر وارد کنید.' });
        return;
      }
      if (email === OWNER_ADMIN_EMAIL) {
        res.status(409).json({ error: 'این جیمیل از قبل مدیر اصلی سایت است.' });
        return;
      }
      if (state.adminEmails.some((a) => a.value.toLowerCase() === email)) {
        res.status(409).json({ error: 'این جیمیل قبلاً در لیست مدیران ثبت شده است.' });
        return;
      }
      if (state.adminEmails.length >= 50) {
        res.status(400).json({ error: 'حداکثر ۵۰ مدیر جیمیلی قابل ثبت است.' });
        return;
      }
      state.adminEmails.push({
        type: 'email',
        value: email,
        label: label || email.split('@')[0] || 'مدیر',
        addedBy: actor.actorLabel,
        addedAtMs: now,
      });
    } else {
      if (!EVM_ADDRESS_RE.test(rawValue)) {
        res.status(400).json({ error: 'آدرس ولت EVM نامعتبر است (باید با 0x شروع شود و ۴۲ کاراکتر باشد).' });
        return;
      }
      const normWallet = rawValue.toLowerCase();
      if (state.adminWallets.some((a) => a.value.toLowerCase() === normWallet)) {
        res.status(409).json({ error: 'این آدرس ولت قبلاً در لیست مدیران ثبت شده است.' });
        return;
      }
      if (state.adminWallets.length >= 50) {
        res.status(400).json({ error: 'حداکثر ۵۰ مدیر ولتی قابل ثبت است.' });
        return;
      }
      state.adminWallets.push({
        type: 'wallet',
        value: rawValue,
        label: label || `ولت مدیر ${rawValue.slice(0, 6)}…${rawValue.slice(-4)}`,
        addedBy: actor.actorLabel,
        addedAtMs: now,
      });
    }

    persistState();
    res.status(201).json(buildAdminOverview(actor.actorLabel));
  });

  // DELETE /api/admin/admins/:type/:value
  app.delete('/api/admin/admins/:type/:value', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    const type = req.params.type === 'email' || req.params.type === 'wallet' ? req.params.type : null;
    const rawValue = String(req.params.value || '').trim();

    if (!type || !rawValue) {
      res.status(400).json({ error: 'پارامترهای حذف مدیر نامعتبر است.' });
      return;
    }

    const norm = rawValue.toLowerCase();
    if (type === 'email') {
      if (norm === OWNER_ADMIN_EMAIL) {
        res.status(400).json({ error: 'مدیر اصلی سایت قابل حذف نیست.' });
        return;
      }
      state.adminEmails = state.adminEmails.filter((a) => a.value.toLowerCase() !== norm);
    } else {
      state.adminWallets = state.adminWallets.filter((a) => a.value.toLowerCase() !== norm);
      // Immediately revoke any active sessions for the removed admin wallet
      state.walletAdminSessions = state.walletAdminSessions.filter(
        (s) => s.walletAddress.toLowerCase() !== norm
      );
      pendingWalletChallenges.delete(norm);
    }

    persistState();
    res.json(buildAdminOverview(actor.actorLabel));
  });

  // POST /api/admin/users/tier
  app.post('/api/admin/users/tier', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    const body = req.body as {
      email?: unknown;
      tier?: unknown;
      durationDays?: unknown;
      permanent?: unknown;
      note?: unknown;
    };

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ error: 'آدرس جیمیل / ایمیل معتبر وارد کنید.' });
      return;
    }

    const tier =
      body.tier === 'premium' || body.tier === 'free' || body.tier === 'auto' ? body.tier : null;
    if (!tier) {
      res.status(400).json({ error: 'سطح دسترسی انتخابی نامعتبر است.' });
      return;
    }

    const now = Date.now();
    let rec = state.users[email];
    if (!rec) {
      rec = {
        email,
        displayName: email.split('@')[0] || 'کاربر',
        source: 'admin',
        firstSeenAtMs: now,
        lastSeenAtMs: now,
        trialEndsAtMs: now + TRIAL_DURATION_MS,
        manualTier: 'auto',
        manualPremiumEndsAtMs: null,
        note: '',
      };
      state.users[email] = rec;
    }

    if (typeof body.note === 'string') {
      rec.note = body.note.trim().slice(0, 160);
    }

    if (tier === 'premium') {
      rec.manualTier = 'premium';
      if (body.permanent === true) {
        rec.manualPremiumEndsAtMs = null;
      } else {
        const days = Number(body.durationDays);
        if (!Number.isFinite(days) || days < 1 || days > 3650) {
          res.status(400).json({ error: 'مدت اشتراک باید بین ۱ تا ۳۶۵۰ روز باشد.' });
          return;
        }
        const baseMs =
          rec.manualPremiumEndsAtMs && rec.manualPremiumEndsAtMs > now
            ? rec.manualPremiumEndsAtMs
            : now;
        rec.manualPremiumEndsAtMs = baseMs + Math.round(days) * 24 * 60 * 60 * 1000;
      }
    } else if (tier === 'free') {
      rec.manualTier = 'free';
      rec.manualPremiumEndsAtMs = null;
    } else {
      rec.manualTier = 'auto';
      rec.manualPremiumEndsAtMs = null;
    }

    persistState();
    res.json(buildAdminOverview(actor.actorLabel));
  });

  // PUT /api/admin/token-gate
  app.put('/api/admin/token-gate', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    const body = req.body as {
      enabled?: unknown;
      chainId?: unknown;
      contractAddress?: unknown;
      minAmount?: unknown;
      tokenSymbol?: unknown;
    };

    const enabled = Boolean(body.enabled);
    const chainId =
      typeof body.chainId === 'string' ? body.chainId.trim().toLowerCase() : 'ethereum';
    const contractAddress =
      typeof body.contractAddress === 'string' ? body.contractAddress.trim() : '';
    const minAmount = Number(body.minAmount);
    const customSymbol =
      typeof body.tokenSymbol === 'string' ? body.tokenSymbol.trim().slice(0, 24) : '';

    if (!CHAIN_BY_ID.has(chainId)) {
      res.status(400).json({ error: 'شبکه بلاکچین انتخاب‌شده معتبر نیست.' });
      return;
    }

    if (enabled || contractAddress) {
      if (!EVM_ADDRESS_RE.test(contractAddress)) {
        res.status(400).json({
          error: 'آدرس اسمارت کانترکت نامعتبر است (باید با 0x شروع شود و ۴۲ کاراکتر باشد).',
        });
        return;
      }
      if (!Number.isFinite(minAmount) || minAmount <= 0 || minAmount > 1e15) {
        res.status(400).json({ error: 'حداقل مقدار کوین باید عددی بزرگتر از صفر باشد.' });
        return;
      }
    }

    let tokenSymbol = customSymbol || state.tokenGate.tokenSymbol || 'TOKEN';
    let tokenDecimals = state.tokenGate.tokenDecimals;

    if (EVM_ADDRESS_RE.test(contractAddress)) {
      const meta = await fetchContractMetadata(chainId, contractAddress);
      tokenDecimals = meta.decimals;
      tokenSymbol = customSymbol || meta.symbol || 'TOKEN';
    }

    state.tokenGate = {
      enabled,
      chainId,
      contractAddress,
      tokenSymbol,
      tokenDecimals,
      minAmount: Number.isFinite(minAmount) && minAmount > 0 ? minAmount : 1,
      lastHourlyCheckAtMs: state.tokenGate.lastHourlyCheckAtMs,
    };
    persistState();

    await recheckAllConnectedWallets();
    res.json(buildAdminOverview(actor.actorLabel));
  });

  // DELETE /api/admin/users/:email (completely remove a non-owner user from access store & server accounts)
  app.delete('/api/admin/users/:email', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    const rawEmail = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();

    if (!EMAIL_RE.test(rawEmail) || rawEmail.length > 254) {
      res.status(400).json({ error: 'آدرس جیمیل کاربر برای حذف نامعتبر است.' });
      return;
    }
    if (rawEmail === OWNER_ADMIN_EMAIL) {
      res.status(400).json({ error: 'مدیر اصلی سایت قابل حذف نیست.' });
      return;
    }
    if (actor.actorLabel.toLowerCase() === rawEmail) {
      res.status(400).json({ error: 'نمی‌توانید حساب کاربری فعلی خودتان را حذف کنید.' });
      return;
    }

    const existedInAccess = Boolean(state.users[rawEmail]);
    if (existedInAccess) {
      delete state.users[rawEmail];
    }

    // Remove from delegated email admins if present
    state.adminEmails = state.adminEmails.filter((a) => a.value.toLowerCase() !== rawEmail);

    // Unlink any wallets linked to this deleted user
    for (const wallet of Object.values(state.wallets)) {
      if (wallet.linkedEmail && wallet.linkedEmail.toLowerCase() === rawEmail) {
        wallet.linkedEmail = null;
      }
    }

    // Delete server email/password account, sessions, and stored data bundle so it never re-syncs
    const removedFromServer = deleteRegisteredServerUserByEmail(cacheDir, rawEmail);

    if (!existedInAccess && !removedFromServer) {
      res.status(404).json({ error: 'کاربر مورد نظر یافت نشد.' });
      return;
    }

    persistState();
    res.json(buildAdminOverview(actor.actorLabel));
  });

  // GET /api/admin/scripts (list all saved Pine Scripts across registered server accounts)
  app.get('/api/admin/scripts', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (_req: Request, res: Response) => {
    const scripts = listAllSavedServerScripts(cacheDir);
    res.json({ scripts });
  });

  // DELETE /api/admin/scripts/:ownerId/:scriptId (admin removes a server-stored Pine Script)
  app.delete('/api/admin/scripts/:ownerId/:scriptId', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const ownerId = String(req.params.ownerId || '').trim();
    const scriptId = String(req.params.scriptId || '').trim();
    const deleted = deleteServerScriptByAdmin(cacheDir, ownerId, scriptId);
    if (!deleted) {
      res.status(404).json({ error: 'اسکریپت مورد نظر یافت نشد.' });
      return;
    }
    const scripts = listAllSavedServerScripts(cacheDir);
    res.json({ ok: true, scripts });
  });

  // GET /api/admin/apis (list all connected external APIs, status, and runtime settings)
  app.get('/api/admin/apis', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (_req: Request, res: Response) => {
    res.json({ apis: listManagedApis(cacheDir) });
  });

  // PUT /api/admin/apis/:id (update enabled state, custom Base URL, encrypted API key, or operational settings)
  app.put('/api/admin/apis/:id', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const apiId = String(req.params.id || '').trim();
    if (!isValidManagedApiId(apiId)) {
      res.status(400).json({ error: 'شناسه API انتخاب‌شده معتبر نیست.' });
      return;
    }
    const body = (req.body || {}) as {
      enabled?: unknown;
      timeoutMs?: unknown;
      cacheTtlSec?: unknown;
      note?: unknown;
      customBaseUrl?: unknown;
      resetBaseUrl?: unknown;
      apiKey?: unknown;
      clearApiKey?: unknown;
      accountId?: unknown;
      envMode?: unknown;
      authHeaderName?: unknown;
    };
    try {
      const apis = await updateManagedApi(cacheDir, apiId, {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        cacheTtlSec: typeof body.cacheTtlSec === 'number' ? body.cacheTtlSec : undefined,
        note: typeof body.note === 'string' ? body.note : undefined,
        customBaseUrl: typeof body.customBaseUrl === 'string' ? body.customBaseUrl : undefined,
        resetBaseUrl: body.resetBaseUrl === true,
        apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
        clearApiKey: body.clearApiKey === true,
        accountId: typeof body.accountId === 'string' ? body.accountId : undefined,
        envMode: body.envMode === 'live' || body.envMode === 'practice' ? body.envMode : undefined,
        authHeaderName: typeof body.authHeaderName === 'string' ? body.authHeaderName : undefined,
      });
      res.json({ ok: true, apis });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات API.',
      });
    }
  });

  // POST /api/admin/apis/test-all (run real allowlisted health checks against all connected APIs)
  app.post('/api/admin/apis/test-all', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (_req: Request, res: Response) => {
    const apis = await testAllManagedApis(cacheDir);
    res.json({ ok: true, apis });
  });

  // POST /api/admin/apis/:id/test (run a live allowlisted health check on one API)
  app.post('/api/admin/apis/:id/test', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const apiId = String(req.params.id || '').trim();
    if (!isValidManagedApiId(apiId)) {
      res.status(400).json({ error: 'شناسه API انتخاب‌شده معتبر نیست.' });
      return;
    }
    const health = await testManagedApi(cacheDir, apiId);
    res.json({ ok: true, id: apiId, health, apis: listManagedApis(cacheDir) });
  });

  // POST /api/admin/apis/clear-cache (clear in-memory & cached kline buffers on server)
  app.post('/api/admin/apis/clear-cache', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (_req: Request, res: Response) => {
    const cleared = options?.onClearCaches?.() ?? { clearedMemoryEntries: 0, clearedDiskFiles: 0 };
    res.json({ ok: true, ...cleared });
  });

  // --- ADMIN-ONLY IRAN HTTP PROXY (for Tabdeal Futures API) ---

  // GET /api/admin/iran-proxy (Admin-only masked status; NEVER exposes plain credentials)
  app.get('/api/admin/iran-proxy', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (_req: Request, res: Response) => {
    res.json({ ok: true, proxy: getAdminIranProxyStatus() });
  });

  // PUT /api/admin/iran-proxy (Admin-only save/toggle/clear HTTP proxy)
  app.put('/api/admin/iran-proxy', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        enabled?: unknown;
        proxyUrl?: unknown;
        clearProxy?: unknown;
        note?: unknown;
      };
      const proxy = await updateAdminIranProxy({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        proxyUrl: typeof body.proxyUrl === 'string' ? body.proxyUrl : undefined,
        clearProxy: body.clearProxy === true,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      res.json({ ok: true, proxy });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تنظیمات پراکسی HTTP نامعتبر است.',
      });
    }
  });

  // POST /api/admin/iran-proxy/test (Admin-only test HTTP proxy connectivity against Tabdeal)
  app.post('/api/admin/iran-proxy/test', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        proxyUrl?: unknown;
      };
      const override = typeof body.proxyUrl === 'string' && body.proxyUrl.trim() ? body.proxyUrl : undefined;
      const result = await testAdminIranProxy(override);
      res.json({ ok: result.ok, result, proxy: getAdminIranProxyStatus() });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تست اتصال پراکسی HTTP ناموفق بود.',
        proxy: getAdminIranProxyStatus(),
      });
    }
  });

  // DELETE /api/admin/iran-proxy (Admin-only delete saved HTTP proxy)
  app.delete('/api/admin/iran-proxy', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (_req: Request, res: Response) => {
    const proxy = await updateAdminIranProxy({ clearProxy: true });
    res.json({ ok: true, proxy });
  });

  // PUT /api/admin/feature-gates/:featureId (Manual or Timed VIP/Free for any site component)
  app.put(
    '/api/admin/feature-gates/:featureId',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const featureId = String(req.params.featureId || '').trim() as SiteFeatureId;
      const def = SITE_FEATURE_BY_ID.get(featureId);
      if (!def) {
        res.status(404).json({ error: 'بخش مورد نظر در لیست اجزای سایت یافت نشد.' });
        return;
      }

      const body = req.body as {
        mode?: unknown;
        access?: unknown;
        durationMinutes?: unknown;
      };
      const mode =
        body.mode === 'manual' || body.mode === 'timed' || body.mode === 'clear_timed'
          ? body.mode
          : null;
      if (!mode) {
        res.status(400).json({ error: 'حالت تنظیم دسترسی نامعتبر است.' });
        return;
      }

      const now = Date.now();
      const prev = state.featureGates[featureId] ?? {
        manualAccess: def.defaultAccess,
        timedAccess: null,
        timedEndsAtMs: null,
        updatedAtMs: now,
      };

      if (mode === 'clear_timed') {
        prev.timedAccess = null;
        prev.timedEndsAtMs = null;
        prev.updatedAtMs = now;
      } else {
        const access = body.access === 'vip' || body.access === 'free' ? body.access : null;
        if (!access) {
          res.status(400).json({ error: 'سطح دسترسی باید vip یا free باشد.' });
          return;
        }
        if (mode === 'manual') {
          prev.manualAccess = access;
          prev.timedAccess = null;
          prev.timedEndsAtMs = null;
          prev.updatedAtMs = now;
        } else {
          const mins = Math.max(1, Math.min(525_600, Math.round(Number(body.durationMinutes) || 60)));
          prev.timedAccess = access;
          prev.timedEndsAtMs = now + mins * 60 * 1000;
          prev.updatedAtMs = now;
        }
      }

      state.featureGates[featureId] = prev;
      persistState();
      res.json({ ok: true, sitePolicy: buildSitePolicyPayload() });
    }
  );

  // POST /api/admin/feature-gates/bulk (Bulk set all features free/vip or reset defaults)
  app.post(
    '/api/admin/feature-gates/bulk',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = req.body as { action?: unknown; durationMinutes?: unknown };
      const action = typeof body.action === 'string' ? body.action : '';
      const now = Date.now();

      if (action === 'all_free' || action === 'all_vip') {
        const target: SiteFeatureAccessMode = action === 'all_vip' ? 'vip' : 'free';
        for (const def of SITE_FEATURE_CATALOG) {
          state.featureGates[def.id] = {
            manualAccess: target,
            timedAccess: null,
            timedEndsAtMs: null,
            updatedAtMs: now,
          };
        }
      } else if (action === 'timed_all_free' || action === 'timed_all_vip') {
        const target: SiteFeatureAccessMode = action === 'timed_all_vip' ? 'vip' : 'free';
        const mins = Math.max(1, Math.min(525_600, Math.round(Number(body.durationMinutes) || 1440)));
        for (const def of SITE_FEATURE_CATALOG) {
          const prev = state.featureGates[def.id];
          state.featureGates[def.id] = {
            manualAccess: prev?.manualAccess ?? def.defaultAccess,
            timedAccess: target,
            timedEndsAtMs: now + mins * 60 * 1000,
            updatedAtMs: now,
          };
        }
      } else if (action === 'reset_defaults') {
        state.featureGates = {};
      } else {
        res.status(400).json({ error: 'عملیات گروهی نامعتبر است.' });
        return;
      }

      persistState();
      res.json({ ok: true, sitePolicy: buildSitePolicyPayload() });
    }
  );

  // PUT /api/admin/site-settings/chat-menu (Turn entire Chat Room menu ON or OFF)
  app.put(
    '/api/admin/site-settings/chat-menu',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = req.body as { enabled?: unknown };
      if (typeof body.enabled !== 'boolean') {
        res.status(400).json({ error: 'مقدار enabled باید true یا false باشد.' });
        return;
      }
      state.chatMenuEnabled = body.enabled;
      persistState();
      for (const listener of chatEnabledListeners) {
        try {
          listener(state.chatMenuEnabled);
        } catch {
          // ignore listener errors
        }
      }
      res.json({ ok: true, sitePolicy: buildSitePolicyPayload() });
    }
  );

  // PUT /api/admin/site-settings/tab-limits (Admin-only update max workspace tabs for Free & VIP)
  app.put(
    '/api/admin/site-settings/tab-limits',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = req.body as { freeMaxTabs?: unknown; vipMaxTabs?: unknown };
      const freeMaxTabs = Number(body.freeMaxTabs);
      const vipMaxTabs = Number(body.vipMaxTabs);
      if (
        !Number.isInteger(freeMaxTabs) ||
        freeMaxTabs < 1 ||
        freeMaxTabs > 20 ||
        !Number.isInteger(vipMaxTabs) ||
        vipMaxTabs < 1 ||
        vipMaxTabs > 50
      ) {
        res.status(400).json({
          error: 'سقف تب رایگان باید عددی بین ۱ تا ۲۰ و سقف تب VIP باید عددی بین ۱ تا ۵۰ باشد.',
        });
        return;
      }
      state.tabLimits = { freeMaxTabs, vipMaxTabs };
      persistState();
      res.json({ ok: true, sitePolicy: buildSitePolicyPayload() });
    }
  );

  // GET /api/admin/backups
  app.get('/api/admin/backups', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    res.json({
      ok: true,
      settings: getPublicBackupSettings(),
      backups: listServerBackups(),
    });
  });

  // POST /api/admin/backups/create (Data-only JSON backup)
  app.post('/api/admin/backups/create', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const body = req.body as { label?: string };
    const created = createServerBackup(typeof body.label === 'string' ? body.label : undefined);
    res.json({
      ok: true,
      backup: created,
      settings: getPublicBackupSettings(),
      backups: listServerBackups(),
    });
  });

  // POST /api/admin/backups/create-full (Full site backup: ALL files + ALL server data in .tar.gz)
  app.post('/api/admin/backups/create-full', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = req.body as { label?: string };
      const created = await createFullSiteBackup(typeof body?.label === 'string' ? body.label : undefined);
      res.json({
        ok: true,
        backup: created,
        settings: getPublicBackupSettings(),
        backups: listServerBackups(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ایجاد بکاپ کامل کل سایت.',
      });
    }
  });

  // POST /api/admin/backups/restore (Restore JSON data backup from server ID or uploaded JSON payload)
  app.post('/api/admin/backups/restore', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const body = req.body as { backupId?: string; payload?: SiteBackupPayload };
    let payloadToRestore: SiteBackupPayload | null = null;
    if (typeof body.backupId === 'string' && body.backupId.trim()) {
      payloadToRestore = getBackupPayloadById(body.backupId.trim());
    } else if (body.payload && typeof body.payload === 'object') {
      payloadToRestore = body.payload as SiteBackupPayload;
    }

    if (!payloadToRestore) {
      res.status(400).json({ error: 'شناسه بکاپ یا دیتای پلی‌لود نامعتبر است.' });
      return;
    }

    const success = restoreServerBackup(payloadToRestore);
    if (!success) {
      res.status(500).json({ error: 'خطا در بازنشانی فایل بکاپ روی سرور.' });
      return;
    }

    state = loadState();
    reloadSiteSettingsFromDisk();
    res.json({ ok: true, message: 'بکاپ دیتا با موفقیت بازنشانی شد.' });
  });

  // POST /api/admin/backups/restore-full (Restore full-site .tar.gz backup by server backup ID)
  app.post('/api/admin/backups/restore-full', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = req.body as { backupId?: string };
      const backupId = typeof body?.backupId === 'string' ? body.backupId.trim() : '';
      if (!backupId) {
        res.status(400).json({ error: 'شناسه بکاپ کامل ارسال نشده است.' });
        return;
      }
      const { restoredFiles } = await restoreFullSiteBackupById(backupId);
      state = loadState();
      reloadSiteSettingsFromDisk();
      res.json({
        ok: true,
        restoredFiles,
        message: `بکاپ کامل سایت (${restoredFiles} فایل + کل دیتا) با موفقیت بازنشانی شد.`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'خطا در بازنشانی بکاپ کامل سایت.',
      });
    }
  });

  // POST /api/admin/backups/restore-full-upload (Restore uploaded .tar.gz full-site archive from browser or Drive)
  app.post(
    '/api/admin/backups/restore-full-upload',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    express.raw({
      type: ['application/gzip', 'application/x-gzip', 'application/octet-stream'],
      limit: '100mb',
    }),
    async (req: Request, res: Response) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'فایل بکاپ کامل (.tar.gz) دریافت نشد.' });
          return;
        }
        const { restoredFiles } = await restoreFullSiteBackupFromBuffer(req.body);
        state = loadState();
        reloadSiteSettingsFromDisk();
        res.json({
          ok: true,
          restoredFiles,
          message: `بکاپ کامل کل سایت (${restoredFiles} فایل + دیتا) با موفقیت بازنشانی شد.`,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'خطا در بازنشانی فایل بکاپ کامل.',
        });
      }
    }
  );

  // GET /api/admin/backups/:id/download (Supports BOTH .json data backups and .tar.gz full site backups)
  app.get('/api/admin/backups/:id/download', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const backupId = String(req.params.id || '');
    const fileInfo = getBackupFileForDownload(backupId);
    if (!fileInfo) {
      res.status(404).json({ error: 'فایل بکاپ پیدا نشد.' });
      return;
    }
    res.setHeader('Content-Type', fileInfo.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileInfo.filename}"`);
    res.sendFile(fileInfo.filePath);
  });

  // PUT /api/admin/backups/settings
  app.put('/api/admin/backups/settings', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    try {
      const body = req.body as {
        frequency?: unknown;
        autoDriveSync?: unknown;
        backupMode?: unknown;
        autoTelegramSync?: unknown;
        telegramChatId?: unknown;
        telegramBotToken?: unknown;
        clearTelegramBotToken?: unknown;
      };
      const current = loadBackupSettings();
      if (['disabled', '1h', '6h', '24h', '7d'].includes(body.frequency as string)) {
        current.frequency = body.frequency as any;
      }
      if (typeof body.autoDriveSync === 'boolean') {
        current.autoDriveSync = body.autoDriveSync;
      }
      if (body.backupMode === 'full' || body.backupMode === 'data') {
        current.backupMode = body.backupMode;
      }
      saveBackupSettings(current);

      const updatedPublic = updateTelegramBackupConfig({
        autoTelegramSync: typeof body.autoTelegramSync === 'boolean' ? body.autoTelegramSync : undefined,
        telegramChatId: typeof body.telegramChatId === 'string' ? body.telegramChatId : undefined,
        telegramBotToken: typeof body.telegramBotToken === 'string' ? body.telegramBotToken : undefined,
        clearTelegramBotToken: body.clearTelegramBotToken === true,
      });

      res.json({
        ok: true,
        settings: updatedPublic,
        backups: listServerBackups(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تنظیمات پشتیبان‌گیری نامعتبر است.',
      });
    }
  });

  // POST /api/admin/backups/telegram/test (Admin-only Telegram Backup Bot test message)
  app.post('/api/admin/backups/telegram/test', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { botToken?: unknown; chatId?: unknown };
    const result = await testTelegramBackupBot(
      typeof body.botToken === 'string' ? body.botToken : undefined,
      typeof body.chatId === 'string' ? body.chatId : undefined
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'تست اتصال ربات تلگرام ناموفق بود.' });
      return;
    }
    res.json({ ok: true, message: 'پیام تست با موفقیت به ربات بکاپ تلگرام ارسال شد.' });
  });

  // POST /api/admin/backups/telegram/send (Admin-only send existing or fresh backup file to Telegram Bot)
  app.post('/api/admin/backups/telegram/send', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { backupId?: unknown; mode?: unknown };
      let targetBackupId =
        typeof body.backupId === 'string' && body.backupId.trim() ? body.backupId.trim() : '';

      if (!targetBackupId) {
        if (body.mode === 'full') {
          const created = await createFullSiteBackup(
            `Telegram Full Backup - ${new Date().toLocaleString()}`
          );
          targetBackupId = created.id;
        } else {
          const created = createServerBackup(
            `Telegram Data Backup - ${new Date().toLocaleString()}`
          );
          targetBackupId = created.id;
        }
      }

      const sendRes = await sendBackupToTelegram(targetBackupId);
      if (!sendRes.ok) {
        res.status(400).json({
          error: sendRes.error || 'ارسال بکاپ به ربات تلگرام ناموفق بود.',
          settings: getPublicBackupSettings(),
          backups: listServerBackups(),
        });
        return;
      }

      res.json({
        ok: true,
        filename: sendRes.filename,
        sizeBytes: sendRes.sizeBytes,
        settings: getPublicBackupSettings(),
        backups: listServerBackups(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ایجاد یا ارسال بکاپ به تلگرام.',
        settings: getPublicBackupSettings(),
        backups: listServerBackups(),
      });
    }
  });

  // DELETE /api/admin/backups/:id
  app.delete('/api/admin/backups/:id', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (req: Request, res: Response) => {
    const backupId = String(req.params.id || '');
    const success = deleteServerBackup(backupId);
    if (!success) {
      res.status(404).json({ error: 'فایل بکاپ سرور پیدا نشد یا حذف ناموفق بود.' });
      return;
    }
    res.json({ ok: true, backups: listServerBackups() });
  });

  // GET /api/site-settings (Public Site Name & Google SEO Meta Settings)
  app.get('/api/site-settings', (_req: Request, res: Response) => {
    res.json({ ok: true, settings: getSiteSettings() });
  });

  // PUT /api/admin/site-settings/seo (Admin-only update Site Name & Google SEO Meta)
  app.put(
    '/api/admin/site-settings/seo',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = req.body as Partial<SiteSeoSettings>;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'داده‌های تنظیمات سایت نامعتبر است.' });
        return;
      }
      if (typeof body.siteName === 'string' && !body.siteName.trim()) {
        res.status(400).json({ error: 'نام سایت نمی‌تواند خالی باشد.' });
        return;
      }
      const updated = updateSiteSettings(body);
      res.json({ ok: true, settings: updated });
    }
  );

  // GET /api/admin/deploy/saved-config (Admin-only get saved SSH server profile; never exposes password)
  app.get(
    '/api/admin/deploy/saved-config',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (_req: Request, res: Response) => {
      res.json({ ok: true, config: getSavedSshConfigView() });
    }
  );

  // PUT /api/admin/deploy/saved-config (Admin-only save encrypted SSH server profile)
  app.put(
    '/api/admin/deploy/saved-config',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    async (req: Request, res: Response) => {
      try {
        const config = await saveSshConfig(req.body as SshDeployConfigInput);
        res.json({ ok: true, config });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'خطا در ذخیره مشخصات سرور SSH',
        });
      }
    }
  );

  // DELETE /api/admin/deploy/saved-config (Admin-only delete saved SSH server profile)
  app.delete(
    '/api/admin/deploy/saved-config',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (_req: Request, res: Response) => {
      res.json({ ok: true, config: clearSavedSshConfig() });
    }
  );

  // POST /api/admin/deploy/test-ssh (Admin-only test Linux SSH connectivity & DNS)
  app.post(
    '/api/admin/deploy/test-ssh',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    async (req: Request, res: Response) => {
      try {
        const body = req.body as SshDeployConfigInput;
        const result = await testSshConnection(body);
        let savedConfig = undefined;
        if (body?.saveConfig) {
          savedConfig = await saveSshConfig({ ...body, useSavedPassword: true }).catch(() => undefined);
        }
        res.json({ ...result, savedConfig });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'خطا در تست اتصال SSH',
        });
      }
    }
  );

  // POST /api/admin/deploy/start (Admin-only start automated Linux SSH deployment)
  app.post(
    '/api/admin/deploy/start',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    async (req: Request, res: Response) => {
      try {
        const job = await startSshDeployJob(req.body as SshDeployConfigInput);
        res.json({ ok: true, job, savedConfig: getSavedSshConfigView() });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'خطا در شروع نصب خودکار روی سرور',
        });
      }
    }
  );

  // POST /api/admin/deploy/update (Admin-only update main site via SSH with local /root backup)
  app.post(
    '/api/admin/deploy/update',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    async (req: Request, res: Response) => {
      try {
        const job = await startSshUpdateJob(req.body as SshDeployConfigInput);
        res.json({ ok: true, job, savedConfig: getSavedSshConfigView() });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'خطا در شروع آپدیت سایت اصلی با SSH',
        });
      }
    }
  );

  // GET /api/admin/deploy/jobs (Admin-only list recent deployment jobs)
  app.get(
    '/api/admin/deploy/jobs',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (_req: Request, res: Response) => {
      res.json({ ok: true, jobs: listRecentDeployJobs() });
    }
  );

  // GET /api/admin/deploy/status/:jobId (Admin-only get live deployment job status & logs)
  app.get(
    '/api/admin/deploy/status/:jobId',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const jobId = String(req.params.jobId || '').trim();
      const job = getDeployJobStatus(jobId);
      if (!job) {
        res.status(404).json({ error: 'شناسه عملیات نصب یافت نشد.' });
        return;
      }
      res.json({ ok: true, job });
    }
  );

  // POST /api/admin/deploy/cancel/:jobId (Admin-only cancel running deployment job)
  app.post(
    '/api/admin/deploy/cancel/:jobId',
    (req, res, next) => {
      void requireAdmin(req, res, next);
    },
    (req: Request, res: Response) => {
      const jobId = String(req.params.jobId || '').trim();
      const job = cancelDeployJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'شناسه عملیات نصب یافت نشد.' });
        return;
      }
      res.json({ ok: true, job });
    }
  );

  // POST /api/admin/wallets/recheck
  app.post('/api/admin/wallets/recheck', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor!;
    await recheckAllConnectedWallets();
    res.json(buildAdminOverview(actor.actorLabel));
  });

  // --- AUTH 2FA, SMTP EMAIL & SUPPORT TELEGRAM BOT ADMIN ROUTES ---

  // GET /api/admin/auth-mail-settings
  app.get('/api/admin/auth-mail-settings', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, (_req: Request, res: Response) => {
    res.json({ ok: true, settings: getAuthMailSupportSettingsView(cacheDir) });
  });

  // PUT /api/admin/auth-mail-settings
  app.put('/api/admin/auth-mail-settings', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const settings = await updateAuthMailSupportSettings(cacheDir, {
        registrationEnabled:
          typeof body.registrationEnabled === 'boolean' ? body.registrationEnabled : undefined,
        registrationClosedMessage:
          typeof body.registrationClosedMessage === 'string' ? body.registrationClosedMessage : undefined,
        requireEmailVerification:
          typeof body.requireEmailVerification === 'boolean' ? body.requireEmailVerification : undefined,
        gmailOnlyRegistration:
          typeof body.gmailOnlyRegistration === 'boolean' ? body.gmailOnlyRegistration : undefined,
        smtpHost: typeof body.smtpHost === 'string' ? body.smtpHost : undefined,
        smtpPort: typeof body.smtpPort === 'number' ? body.smtpPort : undefined,
        smtpSecure: typeof body.smtpSecure === 'boolean' ? body.smtpSecure : undefined,
        smtpUser: typeof body.smtpUser === 'string' ? body.smtpUser : undefined,
        smtpPassword: typeof body.smtpPassword === 'string' ? body.smtpPassword : undefined,
        clearSmtpPassword: body.clearSmtpPassword === true,
        smtpFrom: typeof body.smtpFrom === 'string' ? body.smtpFrom : undefined,
        supportBotEnabled: typeof body.supportBotEnabled === 'boolean' ? body.supportBotEnabled : undefined,
        supportBotToken: typeof body.supportBotToken === 'string' ? body.supportBotToken : undefined,
        clearSupportBotToken: body.clearSupportBotToken === true,
        supportBotChatId: typeof body.supportBotChatId === 'string' ? body.supportBotChatId : undefined,
      });
      res.json({ ok: true, settings });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات ایمیل و ربات پشتیبانی.',
      });
    }
  });

  // POST /api/admin/auth-mail-settings/test-email
  app.post('/api/admin/auth-mail-settings/test-email', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const actor = (req as Request & { adminActor?: ResolvedAdminActor }).adminActor;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { toEmail?: unknown };
    const requested = typeof body.toEmail === 'string' ? body.toEmail.trim().toLowerCase() : '';
    const fallback = actor?.actorLabel && EMAIL_RE.test(actor.actorLabel) ? actor.actorLabel : OWNER_ADMIN_EMAIL;
    const toEmail = requested || fallback;
    if (!EMAIL_RE.test(toEmail)) {
      res.status(400).json({ error: 'لطفاً یک آدرس ایمیل معتبر برای تست وارد کنید.' });
      return;
    }
    try {
      await sendTestSmtpEmail(cacheDir, toEmail);
      res.json({ ok: true, message: `ایمیل تست با موفقیت به ${toEmail} ارسال شد.` });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'ارسال ایمیل تست ناموفق بود.',
      });
    }
  });

  // POST /api/admin/support-bot/test
  app.post('/api/admin/support-bot/test', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      botToken?: unknown;
      chatId?: unknown;
    };
    try {
      await sendSupportTelegramTest(cacheDir, {
        botToken: typeof body.botToken === 'string' ? body.botToken : undefined,
        chatId: typeof body.chatId === 'string' ? body.chatId : undefined,
      });
      res.json({ ok: true, message: 'پیام تست با موفقیت به ربات پشتیبانی تلگرام ارسال شد.' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'ارسال پیام تست به ربات پشتیبانی ناموفق بود.',
      });
    }
  });

  // POST /api/admin/users/reset-password (Generates/sets new hashed temp password, revokes sessions, emails user)
  app.post('/api/admin/users/reset-password', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
      customPassword?: unknown;
      sendEmail?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'آدرس ایمیل کاربر نامعتبر است.' });
      return;
    }
    try {
      const result = await adminResetServerUserPassword(
        cacheDir,
        email,
        typeof body.customPassword === 'string' ? body.customPassword : undefined,
        body.sendEmail !== false
      );
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'بازنشانی رمز عبور ناموفق بود.',
      });
    }
  });

  // POST /api/admin/users/send-reset-code (Emails a 6-digit password recovery code directly to the user)
  app.post('/api/admin/users/send-reset-code', (req, res, next) => {
    void requireAdmin(req, res, next);
  }, async (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { email?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'آدرس ایمیل کاربر نامعتبر است.' });
      return;
    }
    try {
      const result = await adminSendUserPasswordResetCode(cacheDir, email);
      res.json({
        ok: true,
        ...result,
        message: `کد بازیابی رمز عبور با موفقیت به ${result.email} ارسال شد.`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'ارسال کد بازیابی به ایمیل کاربر ناموفق بود.',
      });
    }
  });

  const checkRequestHasPremium = async (req: Request): Promise<boolean> => {
    syncServerAccountsIntoState();
    const identity = await resolveVerifiedIdentity(req);
    if (identity) ensureUserTracked(identity);
    const adminActor = await resolveAdminActor(req, identity);
    const headerWallet =
      typeof req.headers['x-wallet-address'] === 'string'
        ? req.headers['x-wallet-address'].trim()
        : '';
    const validWallet = EVM_ADDRESS_RE.test(headerWallet) ? headerWallet : null;
    const status = computeEffectiveAccess(identity?.email ?? null, validWallet, adminActor);
    return status.hasPremium;
  };

  return {
    checkRequestHasPremium,
    checkRequestCanUseFeature: async (req: Request, featureId: SiteFeatureId): Promise<boolean> => {
      syncServerAccountsIntoState();
      const identity = await resolveVerifiedIdentity(req);
      const adminActor = await resolveAdminActor(req, identity);
      const headerWallet =
        typeof req.headers['x-wallet-address'] === 'string'
          ? req.headers['x-wallet-address'].trim()
          : '';
      const validWallet = EVM_ADDRESS_RE.test(headerWallet) ? headerWallet : null;
      const status = computeEffectiveAccess(identity?.email ?? null, validWallet, adminActor);
      return resolveUserFeatureAccess(status.email, status.hasPremium, status.isAdmin, featureId);
    },
    isChatMenuEnabled: () => state.chatMenuEnabled !== false,
    isFeatureVip: (featureId: SiteFeatureId) => isFeatureVipNow(featureId),
    canUserUseFeature: (
      email: string | null,
      hasPremium: boolean,
      isAdminFlag: boolean,
      featureId: SiteFeatureId
    ): boolean => resolveUserFeatureAccess(email, hasPremium, isAdminFlag, featureId),
    getChatFeatureCatalog: (): ChatFeatureCatalogItem[] => {
      const now = Date.now();
      return SITE_FEATURE_CATALOG.map((def) => ({
        id: def.id,
        label: def.label,
        description: def.description,
        category: def.category,
        globalAccess: resolveFeatureItem(def, now).effectiveAccess,
      }));
    },
    onChatMenuEnabledChange: (listener: (enabled: boolean) => void) => {
      chatEnabledListeners.add(listener);
      return () => {
        chatEnabledListeners.delete(listener);
      };
    },
    resolveRequestChatAuth: async (
      req: { headers: Record<string, string | string[] | undefined> },
      optionalBearerToken?: string,
      optionalWalletAddress?: string
    ): Promise<{
      authenticated: boolean;
      email: string;
      displayName: string;
      isAdmin: boolean;
      isOwnerAdmin: boolean;
      hasPremium: boolean;
      role: 'admin' | 'vip' | 'member' | 'guest';
    }> => {
      syncServerAccountsIntoState();
      const reqLike = req as unknown as Request;
      let identity = await resolveVerifiedIdentity(reqLike);
      if (!identity && optionalBearerToken && optionalBearerToken.length > 50 && optionalBearerToken.length < 8192) {
        identity = await verifyFirebaseBearerToken(optionalBearerToken);
      }
      if (identity) ensureUserTracked(identity);
      const adminActor = await resolveAdminActor(reqLike, identity);

      const headerWalletRaw =
        optionalWalletAddress ||
        (typeof req.headers['x-wallet-address'] === 'string' ? req.headers['x-wallet-address'] : '');
      const validWallet = EVM_ADDRESS_RE.test(headerWalletRaw.trim()) ? headerWalletRaw.trim() : null;
      const status = computeEffectiveAccess(identity?.email ?? null, validWallet, adminActor);

      if (adminActor.isAdmin) {
        const email = (identity?.email || adminActor.actorLabel || OWNER_ADMIN_EMAIL).toLowerCase();
        const displayName =
          identity?.displayName ||
          (email === OWNER_ADMIN_EMAIL ? 'مدیر کل سایت' : `مدیر (${email.slice(0, 12)})`);
        return {
          authenticated: true,
          email,
          displayName,
          isAdmin: true,
          isOwnerAdmin: adminActor.isOwner,
          hasPremium: true,
          role: 'admin',
        };
      }

      if (identity?.email) {
        return {
          authenticated: true,
          email: identity.email.toLowerCase(),
          displayName: identity.displayName || identity.email.split('@')[0] || 'کاربر',
          isAdmin: false,
          isOwnerAdmin: false,
          hasPremium: status.hasPremium,
          role: status.hasPremium ? 'vip' : 'member',
        };
      }

      return {
        authenticated: false,
        email: '',
        displayName: 'مهمان',
        isAdmin: false,
        isOwnerAdmin: false,
        hasPremium: false,
        role: 'guest',
      };
    },
    listUsersForChat: (): {
      email: string;
      displayName: string;
      role: 'admin' | 'vip' | 'member';
      effectiveTier: 'free' | 'trial' | 'premium';
      manualTier: 'auto' | 'free' | 'premium';
      isOwnerAdmin: boolean;
      featureOverrides: UserFeatureOverridesMap;
    }[] => {
      syncServerAccountsIntoState();
      const byEmail = new Map<
        string,
        {
          email: string;
          displayName: string;
          role: 'admin' | 'vip' | 'member';
          effectiveTier: 'free' | 'trial' | 'premium';
          manualTier: 'auto' | 'free' | 'premium';
          isOwnerAdmin: boolean;
          featureOverrides: UserFeatureOverridesMap;
        }
      >();

      // Always include owner admin and delegated email admins
      const ownerRec = state.users[OWNER_ADMIN_EMAIL];
      byEmail.set(OWNER_ADMIN_EMAIL, {
        email: OWNER_ADMIN_EMAIL,
        displayName: ownerRec?.displayName || 'مدیر کل سایت',
        role: 'admin',
        effectiveTier: 'premium',
        manualTier: 'auto',
        isOwnerAdmin: true,
        featureOverrides: {},
      });

      for (const a of state.adminEmails) {
        const em = a.value.toLowerCase();
        byEmail.set(em, {
          email: em,
          displayName: state.users[em]?.displayName || a.label || em.split('@')[0] || 'مدیر',
          role: 'admin',
          effectiveTier: 'premium',
          manualTier: 'auto',
          isOwnerAdmin: false,
          featureOverrides: {},
        });
      }

      const walletsList = Object.values(state.wallets);
      for (const u of Object.values(state.users)) {
        const em = u.email.toLowerCase();
        if (byEmail.has(em)) continue;
        const linkedWallet = walletsList.find((w) => w.linkedEmail === em)?.address ?? null;
        const eff = computeEffectiveAccess(em, linkedWallet);
        byEmail.set(em, {
          email: em,
          displayName: u.displayName || em.split('@')[0] || 'کاربر',
          role: eff.isAdmin ? 'admin' : eff.hasPremium ? 'vip' : 'member',
          effectiveTier: eff.effectiveTier,
          manualTier: u.manualTier,
          isOwnerAdmin: em === OWNER_ADMIN_EMAIL,
          featureOverrides: sanitizeFeatureOverrides(u.featureOverrides),
        });
      }

      return Array.from(byEmail.values()).sort((a, b) => {
        const rank = (r: 'admin' | 'vip' | 'member') => (r === 'admin' ? 0 : r === 'vip' ? 1 : 2);
        const diff = rank(a.role) - rank(b.role);
        return diff !== 0 ? diff : a.email.localeCompare(b.email);
      });
    },
    adminSetUserTierDirect: (
      emailRaw: string,
      tier: 'premium' | 'free' | 'auto',
      durationDays = 30,
      permanent = false
    ): { ok: true; newRole: 'admin' | 'vip' | 'member' } | { ok: false; error: string } => {
      const email = emailRaw.trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 254) {
        return { ok: false, error: 'آدرس ایمیل کاربر معتبر نیست.' };
      }
      if (email === OWNER_ADMIN_EMAIL || isEmailAdmin(email)) {
        return { ok: false, error: 'سطح دسترسی مدیران را از تب مدیران سایت تغییر دهید.' };
      }
      const now = Date.now();
      let rec = state.users[email];
      if (!rec) {
        rec = {
          email,
          displayName: email.split('@')[0] || 'کاربر',
          source: 'admin',
          firstSeenAtMs: now,
          lastSeenAtMs: now,
          trialEndsAtMs: now + TRIAL_DURATION_MS,
          manualTier: 'auto',
          manualPremiumEndsAtMs: null,
          note: '',
        };
        state.users[email] = rec;
      }

      if (tier === 'premium') {
        rec.manualTier = 'premium';
        if (permanent) {
          rec.manualPremiumEndsAtMs = null;
        } else {
          const days = Math.max(1, Math.min(3650, Math.round(Number(durationDays) || 30)));
          const baseMs =
            rec.manualPremiumEndsAtMs && rec.manualPremiumEndsAtMs > now
              ? rec.manualPremiumEndsAtMs
              : now;
          rec.manualPremiumEndsAtMs = baseMs + days * 24 * 60 * 60 * 1000;
        }
      } else if (tier === 'free') {
        rec.manualTier = 'free';
        rec.manualPremiumEndsAtMs = null;
      } else {
        rec.manualTier = 'auto';
        rec.manualPremiumEndsAtMs = null;
      }

      persistState();
      const eff = computeEffectiveAccess(email, null);
      return { ok: true, newRole: eff.isAdmin ? 'admin' : eff.hasPremium ? 'vip' : 'member' };
    },
    adminSetUserFeatureOverridesDirect: (
      emailRaw: string,
      overrides: Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>,
      replaceAll = false
    ): { ok: true; featureOverrides: UserFeatureOverridesMap } | { ok: false; error: string } => {
      const email = emailRaw.trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 254) {
        return { ok: false, error: 'آدرس ایمیل کاربر معتبر نیست.' };
      }
      if (email === OWNER_ADMIN_EMAIL || isEmailAdmin(email)) {
        return { ok: false, error: 'امکانات مدیران سایت همیشه به صورت کامل باز است.' };
      }
      const now = Date.now();
      let rec = state.users[email];
      if (!rec) {
        rec = {
          email,
          displayName: email.split('@')[0] || 'کاربر',
          source: 'admin',
          firstSeenAtMs: now,
          lastSeenAtMs: now,
          trialEndsAtMs: now + TRIAL_DURATION_MS,
          manualTier: 'auto',
          manualPremiumEndsAtMs: null,
          note: '',
        };
        state.users[email] = rec;
      }

      const next: UserFeatureOverridesMap = replaceAll
        ? {}
        : sanitizeFeatureOverrides(rec.featureOverrides);

      if (overrides && typeof overrides === 'object') {
        for (const [k, v] of Object.entries(overrides)) {
          if (!SITE_FEATURE_BY_ID.has(k as SiteFeatureId)) continue;
          const fid = k as SiteFeatureId;
          if (v === 'allow' || v === 'deny') {
            next[fid] = v;
          } else if (v === 'inherit') {
            delete next[fid];
          }
        }
      }

      rec.featureOverrides = next;
      persistState();
      return { ok: true, featureOverrides: { ...next } };
    },
    isEmailOrWalletAdmin: (identifier: string): boolean => {
      const norm = identifier.trim().toLowerCase();
      if (!norm) return false;
      return norm === OWNER_ADMIN_EMAIL || isEmailAdmin(norm) || isWalletInAdminList(norm);
    },
  };
}
