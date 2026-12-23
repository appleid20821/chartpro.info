import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request } from 'express';
import type { BacktestSettings, Candle, LockedRiskExit, Timeframe, TrailingStopType } from '../types/market.ts';
import {
  evaluateOscillatorAlert,
  evaluatePineAlert,
  evaluateVolumeAlert,
  isSupportedAlertOscillator,
  isValidVolumeAlertCondition,
  type OscillatorAlertCondition,
  type PineSignalFilter,
  type VolumeAlertCondition,
  type VolumeMaType,
} from '../lib/alertEvaluators.ts';
import {
  normalizeEntryCandleFilterLogic,
  sanitizeEntryCandleFilterRules,
} from '../lib/entryCandleFilter.ts';
import { normalizeEntryFilters } from '../lib/entryFilters.ts';
import {
  deliverAlertNotifications,
  getClientIp,
  TELEGRAM_CHAT_ID_REGEX,
  TELEGRAM_TOKEN_REGEX,
  validatePublicWebhookUrl,
  type AlertDeliveryResult,
  type AlertExchangeTargetInput,
} from './alertDispatch.ts';
import { getApiSecret } from './apiRegistry.ts';
import { getLBankAccountTradingConfig, hasLBankCredentials } from './lbankApi.ts';
import { getMexcAccountTradingConfig, hasMexcCredentials } from './mexcApi.ts';
import { getTabdealAccountTradingConfig, hasTabdealCredentials } from './tabdealApi.ts';
import { getBingxAccountTradingConfig, hasBingxCredentials } from './bingxApi.ts';
import { getHyperliquidAccountTradingConfig, hasHyperliquidCredentials } from './hyperliquidApi.ts';
import {
  getDecryptedExchangeProfile,
  isValidDirectExchangeId,
} from './exchangeProfilesStore.ts';
import {
  clampLimitOffsetPct,
  clampSignedLimitOffset,
  isValidExchangePresetId,
  normalizeExchangeOrderType,
  normalizeLimitOffsetMode,
  renderExchangeWebhookPayload,
  resolveExchangeOrderExecution,
  type ExchangeOrderType,
  type ExchangeWebhookPresetId,
  type LimitOffsetMode,
} from '../lib/exchangeWebhooks.ts';

const POLL_INTERVAL_MS = 2_500;
const MAX_ALERTS_PER_OWNER = 25;
const MAX_GLOBAL_ALERTS = 300;
const MAX_EVENTS_PER_OWNER = 250;
const MAX_TRADES_PER_OWNER = 150;
const MAX_GLOBAL_TRADES = 1500;
const MAX_CHART_SNAPSHOT_BYTES = 220_000;
const MUTATION_WINDOW_MS = 60_000;
const MUTATION_MAX_PER_MIN = 45;

const VALID_TIMEFRAMES = new Set<Timeframe>([
  '1s',
  '5s',
  '10s',
  '15s',
  '30s',
  '45s',
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1d',
  '1w',
]);
const SAFE_ID_RE = /^[a-zA-Z0-9_\-]{3,96}$/;
const SAFE_SYMBOL_RE = /^[A-Z0-9_]{2,28}$/;
const SAFE_CHAIN_RE = /^[a-z0-9-]{2,32}$/;
const SAFE_ADDR_RE = /^[a-zA-Z0-9_-]{10,128}$/;

export interface AlertMarketDescriptor {
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol: string;
  chainId?: string;
  pairAddress?: string;
}

export interface AlertEngineMarketBridge {
  fetchLivePrice: (market: AlertMarketDescriptor) => Promise<number | null>;
  fetchRecentCandles: (market: AlertMarketDescriptor, timeframe: Timeframe, limit: number) => Promise<Candle[]>;
  fetchLatestCandles?: (market: AlertMarketDescriptor, timeframe: Timeframe) => Promise<Candle[]>;
}

interface StoredServerAlert {
  id: string;
  ownerHash: string;
  kind: 'price' | 'oscillator' | 'pine' | 'volume';
  pairId: string;
  pairLabel: string;
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol: string;
  chainId?: string;
  pairAddress?: string;
  timeframe: Timeframe;
  // Price
  targetPrice: number;
  condition: 'crossing' | 'crossing_up' | 'crossing_down';
  lastObservedPrice?: number;
  // Oscillator
  oscillatorId?: string;
  oscillatorParams?: Record<string, number>;
  oscillatorCondition?: OscillatorAlertCondition;
  oscillatorThreshold?: number;
  // Pine Script
  pineSignal?: PineSignalFilter;
  pineScript?: string;
  pineName?: string;
  pineAllowShort?: boolean;
  pineBacktestSettings?: Partial<BacktestSettings>;
  lockedRiskExits?: LockedRiskExit[];
  // Volume / Volume MA
  volumeMaType?: VolumeMaType;
  volumeMaLength?: number;
  volumeCondition?: VolumeAlertCondition;
  volumeThreshold?: number;
  volumeMaMultiplier?: number;
  confirmOnClose: boolean;
  // Lifecycle & delivery
  frequency: 'once' | 'every_time';
  message: string;
  active: boolean;
  channels: {
    browser: boolean;
    sound: boolean;
    telegram: boolean;
    webhook: boolean;
    exchange?: boolean;
  };
  telegramBotTokenEnc?: string;
  telegramChatId?: string;
  webhookUrl?: string;
  webhookSecretEnc?: string;
  exchangePresetId?: ExchangeWebhookPresetId;
  exchangeWebhookUrl?: string;
  exchangeSignalTokenEnc?: string;
  exchangeBotId?: string;
  exchangeSymbolOverride?: string;
  exchangeOrderSize?: string;
  exchangeBuyOrderType?: ExchangeOrderType;
  exchangeSellOrderType?: ExchangeOrderType;
  exchangeTslBuyOrderType?: ExchangeOrderType;
  exchangeTslSellOrderType?: ExchangeOrderType;
  exchangeLimitOffsetMode?: LimitOffsetMode;
  exchangeEntryBuyLimitOffset?: number;
  exchangeEntrySellLimitOffset?: number;
  exchangeTslBuyLimitOffset?: number;
  exchangeTslSellLimitOffset?: number;
  exchangeLimitOffsetPct?: number;
  exchangeTemplate?: string;
  // Simultaneous multi-API exchange targets on a single alert
  exchangeTargets?: AlertExchangeTargetInput[];
  // Temporary chart + strategy snapshot saved alongside the alert (deleted with the alert)
  chartSnapshot?: Record<string, unknown>;
  // Compound profit tracking (starts from alert creation)
  compoundEnabled?: boolean;
  compoundInitialSize?: number;
  compoundCurrentSize?: number;
  compoundPeakSize?: number;
  compoundRealizedPnlUsd?: number;
  compoundTradesCount?: number;
  compoundWinsCount?: number;
  compoundReinvestPct?: number;
  compoundOpenPosition?: {
    direction: 'long' | 'short';
    entryPrice: number;
    marginUsd: number;
    leverage: number;
    openedAt: number;
  };
  // Site-vs-Exchange trade tracking for 24/7 trade history comparison (active for ALL alerts)
  openAlertTrade?: {
    direction: 'long' | 'short';
    openedAt: number;
    siteEntryPrice: number;
    exchangeEntryPrice?: number;
    priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
    quantity: number;
    marginUsd: number;
    leverage: number;
    exchange: string;
    executionMode: string;
    marketMode: 'spot' | 'futures';
    entryOrderId?: string;
    entryFeeUsd?: number;
    apiProfileId?: string;
    apiProfileName?: string;
  };
  // Per-API open trade states when alert fans out to multiple named APIs simultaneously
  openAlertTrades?: Record<
    string,
    {
      direction: 'long' | 'short';
      openedAt: number;
      siteEntryPrice: number;
      exchangeEntryPrice?: number;
      priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
      quantity: number;
      marginUsd: number;
      leverage: number;
      exchange: string;
      executionMode: string;
      marketMode: 'spot' | 'futures';
      entryOrderId?: string;
      entryFeeUsd?: number;
      apiProfileId?: string;
      apiProfileName?: string;
    }
  >;
  createdAt: number;
  lastTriggeredAt?: number;
  lastTriggeredBarTime?: number;
  triggeredEventKeys?: string[];
  lastSignalSummary?: string;
  lastDeliverySummary?: string;
  lastCheckedAt?: number;
  lastEvalError?: string;
  triggerCount: number;
}

interface StoredServerEvent {
  id: string;
  ownerHash: string;
  alertId: string;
  kind: 'price' | 'oscillator' | 'pine' | 'volume';
  pairLabel: string;
  timeframe?: Timeframe;
  targetPrice: number;
  triggeredPrice: number;
  signalSummary: string;
  message: string;
  triggeredAt: number;
  deliverySummary?: string;
  signalAction?: 'buy' | 'sell';
  isExit?: boolean;
  exitReason?: string;
  apiDeliveries?: Array<{
    profileId?: string;
    exchange: string;
    label: string;
    ok: boolean;
    executedPrice?: number;
    orderId?: string;
    summaryFa?: string;
    error?: string;
  }>;
}

export interface StoredServerTradeHistory {
  id: string;
  ownerHash: string;
  pairLabel: string;
  symbol: string;
  exchange: string;
  executionMode: string;
  marketMode: 'spot' | 'futures';
  side: 'long' | 'short';
  leverage: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  marginUsd?: number;
  realizedPnlUsd: number;
  realizedRoiPct: number;
  openedAt: number;
  closedAt: number;
  closeReason: 'manual' | 'liquidation' | 'reverse' | 'alert_exit' | 'exchange_sync';
  source: 'server_alert' | 'manual' | 'exchange_sync';
  alertId?: string;
  alertName?: string;
  apiProfileId?: string;
  apiProfileName?: string;
  exitReason?: string;
  orderId?: string;
  siteEntryPrice?: number;
  siteExitPrice?: number;
  sitePnlUsd?: number;
  siteRoiPct?: number;
  exchangeEntryPrice?: number;
  exchangeExitPrice?: number;
  exchangePnlUsd?: number;
  exchangeRoiPct?: number;
  entryDiffUsd?: number;
  entryDiffPct?: number;
  exitDiffUsd?: number;
  exitDiffPct?: number;
  pnlDiffUsd?: number;
  roiDiffPct?: number;
  feeUsd?: number;
  priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
}

interface AlertStoreFile {
  version: 1;
  alerts: StoredServerAlert[];
  events: StoredServerEvent[];
  tradeHistory?: StoredServerTradeHistory[];
}

const mutationRateBuckets = new Map<string, number[]>();

function checkMutationRate(ip: string): boolean {
  const now = Date.now();
  const prev = mutationRateBuckets.get(ip) ?? [];
  const fresh = prev.filter((t) => now - t < MUTATION_WINDOW_MS);
  if (fresh.length >= MUTATION_MAX_PER_MIN) {
    mutationRateBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  mutationRateBuckets.set(ip, fresh);
  return true;
}

function hashOwnerKey(rawKey: string): string {
  return crypto.createHash('sha256').update(`ethlab_alert_owner_v1:${rawKey}`).digest('hex');
}

function readOwnerHash(req: Request): string | null {
  const header = req.headers['x-alert-owner-key'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 128) return null;
  return hashOwnerKey(trimmed);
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

const VALID_TRAILING_TYPES = new Set<TrailingStopType>([
  'percent',
  'atr',
  'swing',
  'step',
  'parabolic',
]);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parsePositiveOrderSize(raw: unknown, fallback = 10): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(0.1, Math.min(1_000_000, Math.round(raw * 10000) / 10000));
  }
  const text = String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/,/g, '')
    .replace(/[^\d.]/g, '')
    .trim();
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(0.1, Math.min(1_000_000, Math.round(n * 10000) / 10000));
}

function formatCompoundSizeStr(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '1';
  const rounded = Math.round(val * 100) / 100;
  return rounded.toFixed(2).replace(/\.?0+$/, '') || '1';
}

function resolveEffectiveAlertLeverage(alert: StoredServerAlert): number {
  if (alert.channels.exchange && alert.exchangePresetId === 'mexc') {
    const cfg = getMexcAccountTradingConfig(alert.ownerHash);
    if (cfg && cfg.marketMode === 'futures') return cfg.leverage;
    return 1;
  }
  if (alert.channels.exchange && alert.exchangePresetId === 'lbank') {
    const cfg = getLBankAccountTradingConfig(alert.ownerHash);
    if (cfg && cfg.marketMode === 'futures') return cfg.leverage;
    return 1;
  }
  if (alert.channels.exchange && alert.exchangePresetId === 'tabdeal') {
    const cfg = getTabdealAccountTradingConfig(alert.ownerHash);
    if (cfg && cfg.marketMode === 'futures') return cfg.leverage;
    return 1;
  }
  if (alert.channels.exchange && alert.exchangePresetId === 'bingx') {
    const cfg = getBingxAccountTradingConfig(alert.ownerHash);
    if (cfg && cfg.marketMode === 'futures') return cfg.leverage;
    return 1;
  }
  if (alert.channels.exchange && alert.exchangePresetId === 'hyperliquid') {
    const cfg = getHyperliquidAccountTradingConfig(alert.ownerHash);
    if (cfg && cfg.marketMode === 'futures') return cfg.leverage;
    return 1;
  }
  return 1;
}

function computeCompoundSettlement(
  alert: StoredServerAlert,
  exitPrice: number
): { pnlUsd: number; prevCapital: number; nextCapital: number; roiPct: number } | null {
  const pos = alert.compoundOpenPosition;
  if (!pos || !Number.isFinite(pos.entryPrice) || pos.entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0) {
    return null;
  }
  const rawReturn =
    pos.direction === 'long'
      ? (exitPrice - pos.entryPrice) / pos.entryPrice
      : (pos.entryPrice - exitPrice) / pos.entryPrice;
  const commPct =
    typeof alert.pineBacktestSettings?.commissionPct === 'number' &&
    Number.isFinite(alert.pineBacktestSettings.commissionPct)
      ? Math.max(0, Math.min(2, alert.pineBacktestSettings.commissionPct))
      : 0.05;
  const leverage = Math.max(1, Math.min(125, pos.leverage || 1));
  const roundTripFeeOnMargin = ((commPct * 2) / 100) * leverage;
  const netReturnOnMargin = Math.max(-0.95, rawReturn * leverage - roundTripFeeOnMargin);
  const pnlUsd = Math.round(pos.marginUsd * netReturnOnMargin * 10000) / 10000;
  const reinvestRatio = Math.max(1, Math.min(100, Math.round(alert.compoundReinvestPct ?? 100))) / 100;
  const deltaToCapital = pnlUsd >= 0 ? pnlUsd * reinvestRatio : pnlUsd;
  const initial = alert.compoundInitialSize ?? pos.marginUsd;
  const minFloor = Math.max(0.25, Math.min(1, initial * 0.1));
  const nextCapital = Math.max(minFloor, Math.round((pos.marginUsd + deltaToCapital) * 10000) / 10000);
  return {
    pnlUsd,
    prevCapital: pos.marginUsd,
    nextCapital,
    roiPct: netReturnOnMargin * 100,
  };
}

function applyCompoundSettlement(
  alert: StoredServerAlert,
  exitPrice: number
): { pnlUsd: number; prevCapital: number; nextCapital: number; roiPct: number } | null {
  const settled = computeCompoundSettlement(alert, exitPrice);
  if (!settled) return null;
  const initial = alert.compoundInitialSize ?? settled.prevCapital;
  alert.compoundCurrentSize = settled.nextCapital;
  alert.compoundPeakSize = Math.max(alert.compoundPeakSize ?? initial, settled.nextCapital);
  alert.compoundRealizedPnlUsd = Math.round(((alert.compoundRealizedPnlUsd ?? 0) + settled.pnlUsd) * 10000) / 10000;
  alert.compoundTradesCount = (alert.compoundTradesCount ?? 0) + 1;
  alert.compoundWinsCount = (alert.compoundWinsCount ?? 0) + (settled.pnlUsd > 0 ? 1 : 0);
  alert.compoundOpenPosition = undefined;
  alert.exchangeOrderSize = formatCompoundSizeStr(settled.nextCapital);
  return settled;
}

function sanitizePineBacktestSettings(
  raw: unknown,
  fallbackAllowShort: boolean
): Partial<BacktestSettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const tradeDirection =
    src.tradeDirection === 'long_only' || src.tradeDirection === 'short_only' || src.tradeDirection === 'both'
      ? src.tradeDirection
      : fallbackAllowShort
        ? 'both'
        : 'long_only';
  const allowShort = tradeDirection !== 'long_only';
  const trailingStopType: TrailingStopType =
    typeof src.trailingStopType === 'string' && VALID_TRAILING_TYPES.has(src.trailingStopType as TrailingStopType)
      ? (src.trailingStopType as TrailingStopType)
      : 'percent';

  return {
    initialCapital: clampNum(src.initialCapital, 0.5, 100_000_000, 10_000),
    positionSizeMode: src.positionSizeMode === 'fixed_usd' ? 'fixed_usd' : 'percent',
    positionSizePct: clampNum(src.positionSizePct, 1, 100, 100),
    positionSizeUsd: clampNum(src.positionSizeUsd, 0.5, 100_000_000, 1000),
    compoundProfit: typeof src.compoundProfit === 'boolean' ? src.compoundProfit : true,
    compoundProfitPct: Math.round(clampNum(src.compoundProfitPct, 1, 100, 100)),
    liquidationEnabled: Boolean(src.liquidationEnabled),
    leverage: Math.round(clampNum(src.leverage, 1, 125, 10)),
    marginMode: src.marginMode === 'cross' ? 'cross' : 'isolated',
    commissionPct: clampNum(src.commissionPct, 0, 5, 0.05),
    stopLossPct: clampNum(src.stopLossPct, 0, 99, 0),
    takeProfitPct: clampNum(src.takeProfitPct, 0, 1000, 0),
    allowShort,
    tradeDirection,
    ignoreOppositeSignalExit: Boolean(src.ignoreOppositeSignalExit),
    reverseSignals: Boolean(src.reverseSignals),
    stopLossEnabled: typeof src.stopLossEnabled === 'boolean' ? src.stopLossEnabled : undefined,
    takeProfitEnabled: typeof src.takeProfitEnabled === 'boolean' ? src.takeProfitEnabled : undefined,
    trailingStopEnabled: Boolean(src.trailingStopEnabled),
    trailingStopType,
    trailingStopPct: clampNum(src.trailingStopPct, 0.01, 80, 2.0),
    trailingActivationPct: clampNum(src.trailingActivationPct, 0, 500, 0),
    trailingAtrPeriod: Math.round(clampNum(src.trailingAtrPeriod, 2, 200, 14)),
    trailingAtrMult: clampNum(src.trailingAtrMult, 0.2, 20, 2.5),
    trailingSwingLookback: Math.round(clampNum(src.trailingSwingLookback, 2, 200, 10)),
    trailingStepPct: clampNum(src.trailingStepPct, 0.01, 50, 1.0),
    trailingSarStep: clampNum(src.trailingSarStep, 0.002, 0.2, 0.02),
    trailingSarMax: clampNum(src.trailingSarMax, 0.01, 0.5, 0.2),
    entryPreCloseMs: Math.round(clampNum(src.entryPreCloseMs, 0, 15_000, 0)),
    maxEntryCandleSizeEnabled: Boolean(src.maxEntryCandleSizeEnabled),
    maxEntryCandleSizePct: clampNum(src.maxEntryCandleSizePct, 0.01, 100, 2.0),
    maxEntryCandleSizeMode:
      src.maxEntryCandleSizeMode === 'body' ||
      src.maxEntryCandleSizeMode === 'shadow' ||
      src.maxEntryCandleSizeMode === 'upper_shadow' ||
      src.maxEntryCandleSizeMode === 'lower_shadow'
        ? src.maxEntryCandleSizeMode
        : 'range',
    maxEntryCandleDirection:
      src.maxEntryCandleDirection === 'bullish' || src.maxEntryCandleDirection === 'bearish'
        ? src.maxEntryCandleDirection
        : 'any',
    entryCandleFilterRules: sanitizeEntryCandleFilterRules(src.entryCandleFilterRules, {
      maxEntryCandleSizePct: src.maxEntryCandleSizePct,
      maxEntryCandleSizeMode: src.maxEntryCandleSizeMode,
      maxEntryCandleDirection: src.maxEntryCandleDirection,
    }),
    entryCandleFilterLogic: normalizeEntryCandleFilterLogic(src.entryCandleFilterLogic),
    entryFilters: normalizeEntryFilters(src.entryFilters),
  };
}

function getTimeframeSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1s':
      return 1;
    case '5s':
      return 5;
    case '10s':
      return 10;
    case '15s':
      return 15;
    case '30s':
      return 30;
    case '45s':
      return 45;
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14_400;
    case '1d':
      return 86_400;
    case '1w':
      return 604_800;
    default:
      return 900;
  }
}

function getCandleCacheTtlMs(tf: Timeframe, hasPineAlerts: boolean): number {
  if (tf.endsWith('s')) return 2_500;
  if (hasPineAlerts) {
    return tf === '1m' ? 8_000 : 15_000;
  }
  if (tf === '1m') return 14_000;
  if (tf === '5m' || tf === '15m') return 24_000;
  return 45_000;
}

function buildMarketKey(m: AlertMarketDescriptor): string {
  if (m.marketType === 'dex') {
    return `dex:${(m.chainId || '').toLowerCase()}:${(m.pairAddress || '').toLowerCase()}`;
  }
  if (m.marketType === 'forex') {
    return `forex:${m.symbol.toUpperCase()}`;
  }
  if (m.marketType === 'mexc_futures') {
    return `mexc_futures:${m.symbol.toUpperCase()}`;
  }
  if (m.marketType === 'tabdeal_futures') {
    return `tabdeal_futures:${m.symbol.toUpperCase()}`;
  }
  if (m.marketType === 'hyperliquid_futures') {
    return `hyperliquid_futures:${m.symbol}`;
  }
  return `cex:${m.symbol.toUpperCase()}`;
}

function parseSymbolFromPairId(
  pairId: string,
  fallbackSymbol?: string,
  marketType?: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex'
): string {
  if (marketType === 'hyperliquid_futures' || /^hyperliquid_futures:/i.test(pairId)) {
    const rawCandidate = (fallbackSymbol || pairId.replace(/^hyperliquid_futures:/i, '')).trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (rawCandidate && /^[A-Za-z0-9_-]{1,24}$/.test(rawCandidate)) {
      return rawCandidate;
    }
    return 'BTC';
  }
  if (fallbackSymbol && SAFE_SYMBOL_RE.test(fallbackSymbol.toUpperCase())) {
    return fallbackSymbol.toUpperCase();
  }
  if (marketType === 'mexc_futures' || /^mexc_futures:/i.test(pairId)) {
    const stripped = pairId.replace(/^mexc_futures:/i, '').replace(/[^A-Z0-9_]/gi, '').toUpperCase();
    return SAFE_SYMBOL_RE.test(stripped) ? stripped : 'ETH_USDT';
  }
  if (marketType === 'tabdeal_futures' || /^tabdeal_futures:/i.test(pairId)) {
    const stripped = pairId.replace(/^tabdeal_futures:/i, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    return SAFE_SYMBOL_RE.test(stripped) ? stripped : 'ETHUSDT';
  }
  const stripped = pairId.replace(/^(cex|forex):/i, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return SAFE_SYMBOL_RE.test(stripped) ? stripped : 'ETHUSDT';
}

export function registerAlertEngine(
  app: Express,
  cacheDir: string,
  marketBridge: AlertEngineMarketBridge
): { stop: () => void } {
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  const storePath = path.join(cacheDir, 'server-alerts.json');
  const encKey = getOrCreateEncryptionKey(cacheDir);

  let alerts: StoredServerAlert[] = [];
  let events: StoredServerEvent[] = [];
  let tradeHistory: StoredServerTradeHistory[] = [];

  // Load persisted server alerts & trade history on startup (survives restarts!)
  try {
    if (fs.existsSync(storePath)) {
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<AlertStoreFile>;
      if (Array.isArray(raw.alerts)) alerts = raw.alerts.slice(0, MAX_GLOBAL_ALERTS);
      if (Array.isArray(raw.events)) events = raw.events.slice(0, 600);
      if (Array.isArray(raw.tradeHistory)) tradeHistory = raw.tradeHistory.slice(0, MAX_GLOBAL_TRADES);
    }
  } catch {
    alerts = [];
    events = [];
    tradeHistory = [];
  }

  const persistStore = () => {
    try {
      const payload: AlertStoreFile = {
        version: 1,
        alerts: alerts.slice(0, MAX_GLOBAL_ALERTS),
        events: events.slice(0, 600),
        tradeHistory: tradeHistory.slice(0, MAX_GLOBAL_TRADES),
      };
      writeJsonAtomic(storePath, payload);
    } catch {
      // ignore disk errors
    }
  };

  const appendTradeHistoryRecord = (rec: StoredServerTradeHistory) => {
    const existingIdx = tradeHistory.findIndex((t) => t.id === rec.id && t.ownerHash === rec.ownerHash);
    if (existingIdx >= 0) {
      tradeHistory[existingIdx] = rec;
    } else {
      tradeHistory.unshift(rec);
    }
    const perOwner = new Map<string, number>();
    tradeHistory = tradeHistory
      .filter((t) => {
        const c = (perOwner.get(t.ownerHash) ?? 0) + 1;
        perOwner.set(t.ownerHash, c);
        return c <= MAX_TRADES_PER_OWNER;
      })
      .slice(0, MAX_GLOBAL_TRADES);
  };

  const resolveAlertExchangeInfo = (
    alert: StoredServerAlert
  ): { exchange: string; executionMode: string; marketMode: 'spot' | 'futures' } => {
    if (!alert.channels.exchange) {
      return { exchange: 'paper', executionMode: 'paper', marketMode: 'futures' };
    }
    const preset = alert.exchangePresetId || 'okx';
    if (preset === 'mexc') {
      const cfg = getMexcAccountTradingConfig(alert.ownerHash);
      return { exchange: 'mexc', executionMode: 'mexc_live', marketMode: cfg?.marketMode ?? 'futures' };
    }
    if (preset === 'lbank') {
      const cfg = getLBankAccountTradingConfig(alert.ownerHash);
      return { exchange: 'lbank', executionMode: 'lbank_live', marketMode: cfg?.marketMode ?? 'futures' };
    }
    if (preset === 'tabdeal') {
      return { exchange: 'tabdeal', executionMode: 'tabdeal_live', marketMode: 'futures' };
    }
    if (preset === 'bingx') {
      return { exchange: 'bingx', executionMode: 'bingx_live', marketMode: 'futures' };
    }
    if (preset === 'hyperliquid') {
      return { exchange: 'hyperliquid', executionMode: 'hyperliquid_live', marketMode: 'futures' };
    }
    return { exchange: preset, executionMode: 'webhook_live', marketMode: 'futures' };
  };

  // Candle cache to avoid hammering exchanges on multi-alert ticks
  const candleCache = new Map<string, { fetchedAt: number; candles: Candle[] }>();

  let isTickRunning = false;

  const fireServerAlert = async (
    alert: StoredServerAlert,
    triggeredPrice: number,
    signalSummary: string,
    barTime?: number,
    signalAction?: 'buy' | 'sell',
    meta?: {
      isExit?: boolean;
      exitReason?: string;
      closedDirection?: 'long' | 'short';
      isIntrabarExit?: boolean;
      entryTime?: number;
      eventKey?: string;
      updateClosedBarTime?: boolean;
    }
  ) => {
    const now = Date.now();
    alert.lastTriggeredAt = now;
    if (barTime && meta?.updateClosedBarTime !== false) {
      alert.lastTriggeredBarTime = Math.max(alert.lastTriggeredBarTime ?? 0, barTime);
    }
    if (meta?.eventKey) {
      const keys = Array.isArray(alert.triggeredEventKeys) ? [...alert.triggeredEventKeys] : [];
      if (!keys.includes(meta.eventKey)) {
        keys.push(meta.eventKey);
        alert.triggeredEventKeys = keys.slice(-30);
      }
    }
    // Permanently lock live intrabar risk exits (TSL/SL/TP/LIQ) so if the candle later bounces green,
    // the server backtest never resurrects a ghost position and stays ready for the next entry.
    if (
      meta?.isExit &&
      meta?.isIntrabarExit &&
      typeof meta.entryTime === 'number' &&
      Number.isFinite(meta.entryTime) &&
      meta.closedDirection &&
      barTime &&
      Number.isFinite(triggeredPrice) &&
      triggeredPrice > 0 &&
      (meta.exitReason === 'استاپ تریل' ||
        meta.exitReason === 'حد ضرر' ||
        meta.exitReason === 'حد سود' ||
        meta.exitReason === 'لیکویید')
    ) {
      const existing = Array.isArray(alert.lockedRiskExits) ? [...alert.lockedRiskExits] : [];
      const alreadyLocked = existing.some(
        (lx) => lx.entryTime === meta.entryTime && lx.direction === meta.closedDirection
      );
      if (!alreadyLocked) {
        existing.push({
          entryTime: meta.entryTime,
          direction: meta.closedDirection,
          exitTime: barTime,
          exitPrice: triggeredPrice,
          exitReason: meta.exitReason,
        });
        alert.lockedRiskExits = existing.slice(-20);
      }
    }
    alert.lastSignalSummary = signalSummary;
    alert.triggerCount += 1;
    if (alert.frequency === 'once') {
      alert.active = false;
    }

    const botToken = decryptSecret(alert.telegramBotTokenEnc, encKey);
    const webhookSecret = decryptSecret(alert.webhookSecretEnc, encKey);
    const exchangeSignalToken = decryptSecret(alert.exchangeSignalTokenEnc, encKey);

    // Compound profit dynamic capital calculation (for Pine strategy alerts with compoundEnabled)
    const isCompoundActive =
      alert.kind === 'pine' &&
      Boolean(alert.compoundEnabled) &&
      typeof alert.compoundInitialSize === 'number' &&
      alert.compoundInitialSize > 0;

    let effectiveOrderSize = alert.exchangeOrderSize;
    let compoundSignalNote = '';
    if (isCompoundActive) {
      const currentCap =
        typeof alert.compoundCurrentSize === 'number' && alert.compoundCurrentSize > 0
          ? alert.compoundCurrentSize
          : alert.compoundInitialSize!;
      alert.compoundCurrentSize = currentCap;

      if (meta?.isExit) {
        effectiveOrderSize = formatCompoundSizeStr(alert.compoundOpenPosition?.marginUsd ?? currentCap);
        const preview = computeCompoundSettlement(alert, triggeredPrice);
        if (preview) {
          const sign = preview.pnlUsd >= 0 ? '+' : '-';
          compoundSignalNote = ` | سود مرکب: ${sign}$${Math.abs(preview.pnlUsd).toFixed(2)} (${preview.roiPct >= 0 ? '+' : ''}${preview.roiPct.toFixed(1)}%) → سرمایه جدید: $${formatCompoundSizeStr(preview.nextCapital)}`;
        }
      } else if (signalAction === 'buy' || signalAction === 'sell') {
        const nextDir: 'long' | 'short' = signalAction === 'sell' ? 'short' : 'long';
        if (alert.compoundOpenPosition && alert.compoundOpenPosition.direction !== nextDir) {
          // Strategy reversal: close previous tracked trade & immediately compound capital for the new entry
          const preview = computeCompoundSettlement(alert, triggeredPrice);
          const nextEntryCap = preview ? preview.nextCapital : currentCap;
          effectiveOrderSize = formatCompoundSizeStr(nextEntryCap);
          if (preview) {
            const sign = preview.pnlUsd >= 0 ? '+' : '-';
            compoundSignalNote = ` | سود مرکب: ${sign}$${Math.abs(preview.pnlUsd).toFixed(2)} → ورود جدید با $${formatCompoundSizeStr(nextEntryCap)}`;
          }
        } else {
          effectiveOrderSize = formatCompoundSizeStr(currentCap);
          compoundSignalNote = ` | ورود سود مرکب: $${formatCompoundSizeStr(currentCap)}`;
        }
      }
    }

    const enrichedSignalSummary = compoundSignalNote ? `${signalSummary}${compoundSignalNote}` : signalSummary;
    alert.lastSignalSummary = enrichedSignalSummary;

    let deliverySummary = 'ثبت در سرور ۲۴/۷';
    let exchangeDeliveredOk = !alert.channels.exchange;
    let lastDelivery: AlertDeliveryResult | null = null;
    if (alert.channels.telegram || alert.channels.webhook || alert.channels.exchange) {
      const delivery = await deliverAlertNotifications({
        ownerHash: alert.ownerHash,
        fromServerWorker: true,
        kind: alert.kind,
        pairLabel: alert.pairLabel,
        pairId: alert.pairId,
        marketType: alert.marketType,
        symbol: alert.symbol,
        chainId: alert.chainId,
        pairAddress: alert.pairAddress,
        timeframe: alert.kind === 'price' ? undefined : alert.timeframe,
        condition: alert.condition,
        targetPrice: alert.targetPrice,
        triggeredPrice,
        signalAction,
        isExit: meta?.isExit,
        exitReason: meta?.exitReason,
        closedDirection: meta?.closedDirection,
        isIntrabarExit: meta?.isIntrabarExit,
        strategyName: alert.pineName || (alert.oscillatorId ? alert.oscillatorId.toUpperCase() : 'ETHLab Alert'),
        signalSummary: enrichedSignalSummary,
        message: alert.message,
        telegram: alert.channels.telegram
          ? {
              enabled: true,
              botToken: botToken || undefined,
              chatId: alert.telegramChatId,
            }
          : { enabled: false },
        webhook: alert.channels.webhook
          ? {
              enabled: true,
              url: alert.webhookUrl,
              secret: webhookSecret || undefined,
            }
          : { enabled: false },
        exchangeWebhook: alert.channels.exchange
          ? {
              enabled: true,
              presetId: alert.exchangePresetId ?? 'okx',
              url: alert.exchangeWebhookUrl,
              signalToken: exchangeSignalToken || undefined,
              botId: alert.exchangeBotId,
              symbolOverride: alert.exchangeSymbolOverride,
              orderSize: effectiveOrderSize,
              buyOrderType: alert.exchangeBuyOrderType ?? 'market',
              sellOrderType: alert.exchangeSellOrderType ?? 'market',
              tslBuyOrderType: alert.exchangeTslBuyOrderType,
              tslSellOrderType: alert.exchangeTslSellOrderType,
              limitOffsetMode: alert.exchangeLimitOffsetMode,
              entryBuyLimitOffset: alert.exchangeEntryBuyLimitOffset,
              entrySellLimitOffset: alert.exchangeEntrySellLimitOffset,
              tslBuyLimitOffset: alert.exchangeTslBuyLimitOffset,
              tslSellLimitOffset: alert.exchangeTslSellLimitOffset,
              limitOffsetPct: alert.exchangeLimitOffsetPct ?? 0,
              customTemplate: alert.exchangeTemplate,
            }
          : { enabled: false },
        exchangeTargets:
          alert.channels.exchange && Array.isArray(alert.exchangeTargets) && alert.exchangeTargets.length > 0
            ? alert.exchangeTargets
            : undefined,
      });
      lastDelivery = delivery;

      const parts: string[] = ['سرور ۲۴/۷'];
      if (alert.channels.telegram) {
        parts.push(delivery.telegram?.ok ? 'تلگرام ✓' : `تلگرام ✕${delivery.telegram?.error ? ` (${delivery.telegram.error.slice(0, 70)})` : ''}`);
      }
      if (alert.channels.webhook) {
        parts.push(delivery.webhook?.ok ? 'وبهوک ✓' : `وبهوک ✕${delivery.webhook?.error ? ` (${delivery.webhook.error.slice(0, 70)})` : ''}`);
      }
      if (alert.channels.exchange) {
        exchangeDeliveredOk = Boolean(delivery.exchange?.ok);
        const label = delivery.exchange?.preset || alert.exchangePresetId?.toUpperCase() || 'صرافی';
        if (delivery.exchange?.ok) {
          const detail = delivery.exchange.summaryFa ? ` (${delivery.exchange.summaryFa.slice(0, 120)})` : '';
          parts.push(`${label} ✓${detail}`);
        } else {
          const errDetail = delivery.exchange?.error ? `: ${delivery.exchange.error.slice(0, 140)}` : '';
          parts.push(`${label} ✕${errDetail}`);
        }
        console.log(
          `[AlertEngine] Fired ${alert.kind} alert=${alert.id} pair=${alert.pairLabel} tf=${alert.timeframe} action=${signalAction || 'auto'} exit=${Boolean(meta?.isExit)} size=${effectiveOrderSize || '-'} exchange=${label} ok=${Boolean(delivery.exchange?.ok)}${delivery.exchange?.error ? ` err="${delivery.exchange.error}"` : ''}`
        );
      }
      deliverySummary = parts.join(' · ');
    }

    // Record 24/7 Alert vs Exchange executed trade history (works for ALL alerts, with or without compound)
    const alertDisplayName =
      alert.pineName ||
      (alert.oscillatorId ? `اسیلاتور ${alert.oscillatorId.toUpperCase()}` : alert.kind === 'volume' ? 'هشدار حجم' : 'هشدار قیمت');
    const exInfo = resolveAlertExchangeInfo(alert);
    const hasExchangeExec = alert.channels.exchange && Boolean(lastDelivery?.exchange?.ok);

    const recordClosedOpenAlertTrade = (
      openTrade: NonNullable<StoredServerAlert['openAlertTrade']>,
      opts: {
        siteExitPrice: number;
        closeReason: 'alert_exit' | 'reverse';
        exitReason?: string;
        exEntryOverride?: number;
        exExitPrice?: number;
        exQty?: number;
        exPnlUsd?: number;
        exFeeUsd?: number;
        exPriceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
        orderId?: string;
        hasExchangeClose: boolean;
      }
    ) => {
      const dir = openTrade.direction;
      const siteEntry = openTrade.siteEntryPrice;
      const siteExit = opts.siteExitPrice;
      if (!Number.isFinite(siteEntry) || siteEntry <= 0 || !Number.isFinite(siteExit) || siteExit <= 0) return;
      const lev = Math.max(1, openTrade.leverage || 1);
      const marginUsd = openTrade.marginUsd > 0 ? openTrade.marginUsd : 10;
      const siteQty = openTrade.quantity > 0 ? openTrade.quantity : (marginUsd * lev) / siteEntry;
      const sitePnlUsd = (dir === 'long' ? siteExit - siteEntry : siteEntry - siteExit) * siteQty;
      const siteRoiPct = marginUsd > 0 ? (sitePnlUsd / marginUsd) * 100 : 0;

      const isRealExchange = openTrade.executionMode !== 'paper' && opts.hasExchangeClose;
      const exEntry = isRealExchange
        ? (opts.exEntryOverride && opts.exEntryOverride > 0
            ? opts.exEntryOverride
            : openTrade.exchangeEntryPrice && openTrade.exchangeEntryPrice > 0
              ? openTrade.exchangeEntryPrice
              : siteEntry)
        : undefined;
      const exExit = isRealExchange
        ? (opts.exExitPrice && opts.exExitPrice > 0 ? opts.exExitPrice : siteExit)
        : undefined;
      const exQty = isRealExchange ? (opts.exQty && opts.exQty > 0 ? opts.exQty : siteQty) : siteQty;
      const totalFee =
        ((openTrade.entryFeeUsd ?? 0) + (opts.exFeeUsd ?? 0)) > 0
          ? (openTrade.entryFeeUsd ?? 0) + (opts.exFeeUsd ?? 0)
          : undefined;
      const exPnlUsd = isRealExchange
        ? (opts.exPnlUsd !== undefined && Number.isFinite(opts.exPnlUsd)
            ? opts.exPnlUsd
            : exEntry && exExit
              ? (dir === 'long' ? exExit - exEntry : exEntry - exExit) * exQty - (totalFee ?? 0)
              : sitePnlUsd)
        : undefined;
      const exMargin =
        isRealExchange && exEntry && exQty > 0 ? (exQty * exEntry) / lev : marginUsd;
      const exRoiPct = isRealExchange && exPnlUsd !== undefined && exMargin > 0 ? (exPnlUsd / exMargin) * 100 : undefined;

      const entryDiffUsd = isRealExchange && exEntry !== undefined ? exEntry - siteEntry : undefined;
      const entryDiffPct = isRealExchange && entryDiffUsd !== undefined && siteEntry > 0 ? (entryDiffUsd / siteEntry) * 100 : undefined;
      const exitDiffUsd = isRealExchange && exExit !== undefined ? exExit - siteExit : undefined;
      const exitDiffPct = isRealExchange && exitDiffUsd !== undefined && siteExit > 0 ? (exitDiffUsd / siteExit) * 100 : undefined;
      const pnlDiffUsd = isRealExchange && exPnlUsd !== undefined ? exPnlUsd - sitePnlUsd : undefined;
      const roiDiffPct = isRealExchange && exRoiPct !== undefined ? exRoiPct - siteRoiPct : undefined;

      appendTradeHistoryRecord({
        id: `sth_${now}_${Math.random().toString(36).slice(2, 7)}`,
        ownerHash: alert.ownerHash,
        pairLabel: alert.pairLabel,
        symbol: alert.symbol,
        exchange: openTrade.exchange,
        executionMode: openTrade.executionMode,
        marketMode: openTrade.marketMode,
        side: dir,
        leverage: lev,
        entryPrice: exEntry ?? siteEntry,
        exitPrice: exExit ?? siteExit,
        quantity: exQty,
        marginUsd: exMargin,
        realizedPnlUsd: exPnlUsd ?? sitePnlUsd,
        realizedRoiPct: exRoiPct ?? siteRoiPct,
        openedAt: openTrade.openedAt,
        closedAt: now,
        closeReason: opts.closeReason,
        source: 'server_alert',
        alertId: alert.id,
        alertName: alertDisplayName,
        apiProfileId: openTrade.apiProfileId,
        apiProfileName: openTrade.apiProfileName,
        exitReason: opts.exitReason,
        orderId: opts.orderId ?? openTrade.entryOrderId,
        siteEntryPrice: siteEntry,
        siteExitPrice: siteExit,
        sitePnlUsd,
        siteRoiPct,
        exchangeEntryPrice: exEntry,
        exchangeExitPrice: exExit,
        exchangePnlUsd: exPnlUsd,
        exchangeRoiPct: exRoiPct,
        entryDiffUsd,
        entryDiffPct,
        exitDiffUsd,
        exitDiffPct,
        pnlDiffUsd,
        roiDiffPct,
        feeUsd: totalFee,
        priceSource: opts.exPriceSource ?? openTrade.priceSource,
      });
    };

    const multiExecResults =
      alert.channels.exchange && Array.isArray(lastDelivery?.exchangeResults) && lastDelivery!.exchangeResults!.length > 0
        ? lastDelivery!.exchangeResults!
        : null;

    if (multiExecResults) {
      if (!alert.openAlertTrades) alert.openAlertTrades = {};
      for (const item of multiExecResults) {
        const key = item.profileId || item.exchange;
        const execMode =
          item.exchange === 'mexc' ||
          item.exchange === 'tabdeal' ||
          item.exchange === 'bingx' ||
          item.exchange === 'hyperliquid' ||
          item.exchange === 'lbank'
            ? `${item.exchange}_live`
            : 'webhook_live';
        const mktMode: 'spot' | 'futures' = item.marketMode === 'spot' ? 'spot' : 'futures';
        const openForKey = alert.openAlertTrades[key];

        if (meta?.isExit) {
          if (openForKey) {
            recordClosedOpenAlertTrade(openForKey, {
              siteExitPrice: triggeredPrice,
              closeReason: 'alert_exit',
              exitReason: meta.exitReason,
              exExitPrice: item.executedPrice,
              exQty: item.filledQty,
              exPnlUsd: item.realizedPnlUsd,
              exFeeUsd: item.feeUsd,
              exPriceSource: item.priceSource,
              orderId: item.orderId,
              hasExchangeClose: Boolean(item.ok),
            });
            delete alert.openAlertTrades[key];
          } else if (item.ok) {
            const dir: 'long' | 'short' =
              meta.closedDirection ?? (signalAction === 'buy' ? 'short' : 'long');
            const exitPx = item.executedPrice ?? triggeredPrice;
            const qty = item.filledQty ?? 0;
            const lev = item.leverage ?? resolveEffectiveAlertLeverage(alert);
            const marginUsd =
              item.marginUsd ??
              (qty > 0 && exitPx > 0 ? (qty * exitPx) / Math.max(1, lev) : parsePositiveOrderSize(effectiveOrderSize, 10));
            const pnl = item.realizedPnlUsd ?? 0;
            const roi = marginUsd > 0 ? (pnl / marginUsd) * 100 : 0;
            appendTradeHistoryRecord({
              id: `sth_${now}_${Math.random().toString(36).slice(2, 7)}`,
              ownerHash: alert.ownerHash,
              pairLabel: alert.pairLabel,
              symbol: alert.symbol,
              exchange: item.exchange,
              executionMode: execMode,
              marketMode: mktMode,
              side: dir,
              leverage: lev,
              entryPrice: exitPx,
              exitPrice: exitPx,
              quantity: qty,
              marginUsd,
              realizedPnlUsd: pnl,
              realizedRoiPct: roi,
              openedAt: now,
              closedAt: now,
              closeReason: 'alert_exit',
              source: 'server_alert',
              alertId: alert.id,
              alertName: alertDisplayName,
              apiProfileId: item.profileId,
              apiProfileName: item.profileName || item.preset,
              exitReason: meta.exitReason,
              orderId: item.orderId,
              siteExitPrice: triggeredPrice,
              exchangeExitPrice: exitPx,
              exchangePnlUsd: item.realizedPnlUsd,
              exchangeRoiPct: item.realizedPnlUsd !== undefined ? roi : undefined,
              exitDiffUsd: exitPx - triggeredPrice,
              exitDiffPct: triggeredPrice > 0 ? ((exitPx - triggeredPrice) / triggeredPrice) * 100 : 0,
              feeUsd: item.feeUsd,
              priceSource: item.priceSource,
            });
          }
        } else if (signalAction === 'buy' || signalAction === 'sell') {
          const nextDir: 'long' | 'short' = signalAction === 'sell' ? 'short' : 'long';
          const rev = item.reversedClose;
          if (openForKey && openForKey.direction !== nextDir) {
            recordClosedOpenAlertTrade(openForKey, {
              siteExitPrice: triggeredPrice,
              closeReason: 'reverse',
              exitReason: 'معکوس سیگنال',
              exEntryOverride: rev?.entryPrice,
              exExitPrice: rev?.exitPrice ?? item.executedPrice,
              exQty: rev?.quantity,
              exPnlUsd: rev?.realizedPnlUsd,
              exFeeUsd: rev?.feeUsd,
              exPriceSource: rev?.priceSource ?? item.priceSource,
              orderId: item.orderId,
              hasExchangeClose: Boolean(item.ok),
            });
            delete alert.openAlertTrades[key];
          }
          if (!alert.openAlertTrades[key] && item.ok) {
            const effLev = item.leverage ?? resolveEffectiveAlertLeverage(alert);
            const plannedMargin = parsePositiveOrderSize(effectiveOrderSize, 10);
            const openMargin = item.marginUsd ?? plannedMargin;
            const openExPx = item.executedPrice;
            const openQty =
              item.filledQty ??
              (triggeredPrice > 0 ? (openMargin * Math.max(1, effLev)) / (openExPx ?? triggeredPrice) : 0);
            alert.openAlertTrades[key] = {
              direction: nextDir,
              openedAt: now,
              siteEntryPrice: triggeredPrice,
              exchangeEntryPrice: openExPx,
              priceSource: item.priceSource,
              quantity: openQty,
              marginUsd: openMargin,
              leverage: effLev,
              exchange: item.exchange,
              executionMode: execMode,
              marketMode: mktMode,
              entryOrderId: item.orderId,
              entryFeeUsd: item.feeUsd,
              apiProfileId: item.profileId,
              apiProfileName: item.profileName || item.preset,
            };
          }
        }
      }
    } else if (meta?.isExit) {
      if (alert.openAlertTrade) {
        recordClosedOpenAlertTrade(alert.openAlertTrade, {
          siteExitPrice: triggeredPrice,
          closeReason: 'alert_exit',
          exitReason: meta.exitReason,
          exExitPrice: lastDelivery?.exchange?.executedPrice,
          exQty: lastDelivery?.exchange?.filledQty,
          exPnlUsd: lastDelivery?.exchange?.realizedPnlUsd,
          exFeeUsd: lastDelivery?.exchange?.feeUsd,
          exPriceSource: lastDelivery?.exchange?.priceSource,
          orderId: lastDelivery?.exchange?.orderId,
          hasExchangeClose: Boolean(hasExchangeExec),
        });
        alert.openAlertTrade = undefined;
      } else if (hasExchangeExec && lastDelivery?.exchange) {
        // Exit fired for a position opened before tracking began — still log exchange execution!
        const dir: 'long' | 'short' =
          meta.closedDirection ?? (signalAction === 'buy' ? 'short' : 'long');
        const ex = lastDelivery.exchange;
        const exitPx = ex.executedPrice ?? triggeredPrice;
        const qty = ex.filledQty ?? 0;
        const lev = ex.leverage ?? resolveEffectiveAlertLeverage(alert);
        const marginUsd = ex.marginUsd ?? (qty > 0 && exitPx > 0 ? (qty * exitPx) / Math.max(1, lev) : parsePositiveOrderSize(effectiveOrderSize, 10));
        const pnl = ex.realizedPnlUsd ?? 0;
        const roi = marginUsd > 0 ? (pnl / marginUsd) * 100 : 0;
        appendTradeHistoryRecord({
          id: `sth_${now}_${Math.random().toString(36).slice(2, 7)}`,
          ownerHash: alert.ownerHash,
          pairLabel: alert.pairLabel,
          symbol: alert.symbol,
          exchange: exInfo.exchange,
          executionMode: exInfo.executionMode,
          marketMode: exInfo.marketMode,
          side: dir,
          leverage: lev,
          entryPrice: exitPx,
          exitPrice: exitPx,
          quantity: qty,
          marginUsd,
          realizedPnlUsd: pnl,
          realizedRoiPct: roi,
          openedAt: now,
          closedAt: now,
          closeReason: 'alert_exit',
          source: 'server_alert',
          alertId: alert.id,
          alertName: alertDisplayName,
          apiProfileId: ex.profileId,
          apiProfileName: ex.profileName || ex.preset,
          exitReason: meta.exitReason,
          orderId: ex.orderId,
          siteExitPrice: triggeredPrice,
          exchangeExitPrice: exitPx,
          exchangePnlUsd: ex.realizedPnlUsd,
          exchangeRoiPct: ex.realizedPnlUsd !== undefined ? roi : undefined,
          exitDiffUsd: exitPx - triggeredPrice,
          exitDiffPct: triggeredPrice > 0 ? ((exitPx - triggeredPrice) / triggeredPrice) * 100 : 0,
          feeUsd: ex.feeUsd,
          priceSource: ex.priceSource,
        });
      }
    } else if (signalAction === 'buy' || signalAction === 'sell') {
      const nextDir: 'long' | 'short' = signalAction === 'sell' ? 'short' : 'long';
      const rev = lastDelivery?.exchange?.reversedClose;
      if (alert.openAlertTrade && alert.openAlertTrade.direction !== nextDir) {
        recordClosedOpenAlertTrade(alert.openAlertTrade, {
          siteExitPrice: triggeredPrice,
          closeReason: 'reverse',
          exitReason: 'معکوس سیگنال',
          exEntryOverride: rev?.entryPrice,
          exExitPrice: rev?.exitPrice ?? lastDelivery?.exchange?.executedPrice,
          exQty: rev?.quantity,
          exPnlUsd: rev?.realizedPnlUsd,
          exFeeUsd: rev?.feeUsd,
          exPriceSource: rev?.priceSource ?? lastDelivery?.exchange?.priceSource,
          orderId: lastDelivery?.exchange?.orderId,
          hasExchangeClose: Boolean(hasExchangeExec),
        });
        alert.openAlertTrade = undefined;
      } else if (!alert.openAlertTrade && rev && hasExchangeExec && rev.entryPrice && rev.exitPrice) {
        // Opposite position on exchange was closed by reversal even without prior openAlertTrade
        const revLev = rev.leverage ?? resolveEffectiveAlertLeverage(alert);
        const revQty = rev.quantity ?? 0;
        const revMargin = revQty > 0 && rev.entryPrice > 0 ? (revQty * rev.entryPrice) / Math.max(1, revLev) : 10;
        const revPnl =
          rev.realizedPnlUsd !== undefined
            ? rev.realizedPnlUsd
            : (rev.direction === 'long' ? rev.exitPrice - rev.entryPrice : rev.entryPrice - rev.exitPrice) * revQty;
        const revRoi = revMargin > 0 ? (revPnl / revMargin) * 100 : 0;
        appendTradeHistoryRecord({
          id: `sth_${now}_${Math.random().toString(36).slice(2, 7)}`,
          ownerHash: alert.ownerHash,
          pairLabel: alert.pairLabel,
          symbol: alert.symbol,
          exchange: exInfo.exchange,
          executionMode: exInfo.executionMode,
          marketMode: exInfo.marketMode,
          side: rev.direction,
          leverage: revLev,
          entryPrice: rev.entryPrice,
          exitPrice: rev.exitPrice,
          quantity: revQty,
          marginUsd: revMargin,
          realizedPnlUsd: revPnl,
          realizedRoiPct: revRoi,
          openedAt: now,
          closedAt: now,
          closeReason: 'reverse',
          source: 'server_alert',
          alertId: alert.id,
          alertName: alertDisplayName,
          apiProfileId: lastDelivery?.exchange?.profileId,
          apiProfileName: lastDelivery?.exchange?.profileName || lastDelivery?.exchange?.preset,
          exitReason: 'معکوس سیگنال',
          siteExitPrice: triggeredPrice,
          exchangeEntryPrice: rev.entryPrice,
          exchangeExitPrice: rev.exitPrice,
          exchangePnlUsd: revPnl,
          exchangeRoiPct: revRoi,
          exitDiffUsd: rev.exitPrice - triggeredPrice,
          exitDiffPct: triggeredPrice > 0 ? ((rev.exitPrice - triggeredPrice) / triggeredPrice) * 100 : 0,
          feeUsd: rev.feeUsd,
          priceSource: rev.priceSource,
        });
      }

      if (!alert.openAlertTrade && (exchangeDeliveredOk || !alert.channels.exchange)) {
        const effLev = lastDelivery?.exchange?.leverage ?? resolveEffectiveAlertLeverage(alert);
        const plannedMargin = parsePositiveOrderSize(effectiveOrderSize, 10);
        const openMargin = lastDelivery?.exchange?.marginUsd ?? plannedMargin;
        const openExPx = hasExchangeExec ? lastDelivery?.exchange?.executedPrice : undefined;
        const openQty =
          lastDelivery?.exchange?.filledQty ??
          (triggeredPrice > 0 ? (openMargin * Math.max(1, effLev)) / (openExPx ?? triggeredPrice) : 0);
        alert.openAlertTrade = {
          direction: nextDir,
          openedAt: now,
          siteEntryPrice: triggeredPrice,
          exchangeEntryPrice: openExPx,
          priceSource: hasExchangeExec ? lastDelivery?.exchange?.priceSource : undefined,
          quantity: openQty,
          marginUsd: openMargin,
          leverage: effLev,
          exchange: exInfo.exchange,
          executionMode: exInfo.executionMode,
          marketMode: exInfo.marketMode,
          entryOrderId: lastDelivery?.exchange?.orderId,
          entryFeeUsd: lastDelivery?.exchange?.feeUsd,
          apiProfileId: lastDelivery?.exchange?.profileId,
          apiProfileName: lastDelivery?.exchange?.profileName || lastDelivery?.exchange?.preset,
        };
      }
    }

    // Commit compound state transition after successful execution (or immediately when tracking without exchange)
    if (isCompoundActive && exchangeDeliveredOk) {
      if (meta?.isExit) {
        const settled = applyCompoundSettlement(alert, triggeredPrice);
        if (settled) {
          const sign = settled.pnlUsd >= 0 ? '+' : '-';
          deliverySummary = `${deliverySummary} · مرکب: ${sign}$${Math.abs(settled.pnlUsd).toFixed(2)} → $${formatCompoundSizeStr(settled.nextCapital)}`;
        }
      } else if (signalAction === 'buy' || signalAction === 'sell') {
        const nextDir: 'long' | 'short' = signalAction === 'sell' ? 'short' : 'long';
        if (alert.compoundOpenPosition && alert.compoundOpenPosition.direction !== nextDir) {
          const settled = applyCompoundSettlement(alert, triggeredPrice);
          if (settled) {
            const sign = settled.pnlUsd >= 0 ? '+' : '-';
            deliverySummary = `${deliverySummary} · مرکب: ${sign}$${Math.abs(settled.pnlUsd).toFixed(2)} → $${formatCompoundSizeStr(settled.nextCapital)}`;
          }
        }
        const entryMargin = alert.compoundCurrentSize ?? alert.compoundInitialSize!;
        if (!alert.compoundOpenPosition || alert.compoundOpenPosition.direction !== nextDir) {
          alert.compoundOpenPosition = {
            direction: nextDir,
            entryPrice: triggeredPrice,
            marginUsd: entryMargin,
            leverage: resolveEffectiveAlertLeverage(alert),
            openedAt: now,
          };
          alert.exchangeOrderSize = formatCompoundSizeStr(entryMargin);
        }
      }
    }

    alert.lastDeliverySummary = deliverySummary;

    const apiDeliveries =
      Array.isArray(lastDelivery?.exchangeResults) && lastDelivery!.exchangeResults!.length > 0
        ? lastDelivery!.exchangeResults!.map((r) => ({
            profileId: r.profileId,
            exchange: r.exchange,
            label: r.profileName || r.preset || r.exchange.toUpperCase(),
            ok: r.ok,
            executedPrice: r.executedPrice,
            orderId: r.orderId,
            summaryFa: r.summaryFa?.slice(0, 140),
            error: r.error?.slice(0, 160),
          }))
        : alert.channels.exchange && lastDelivery?.exchange
          ? [
              {
                profileId: lastDelivery.exchange.profileId,
                exchange: alert.exchangePresetId || 'exchange',
                label: lastDelivery.exchange.profileName || lastDelivery.exchange.preset || alert.exchangePresetId?.toUpperCase() || 'صرافی',
                ok: lastDelivery.exchange.ok,
                executedPrice: lastDelivery.exchange.executedPrice,
                orderId: lastDelivery.exchange.orderId,
                summaryFa: lastDelivery.exchange.summaryFa?.slice(0, 140),
                error: lastDelivery.exchange.error?.slice(0, 160),
              },
            ]
          : undefined;

    const evt: StoredServerEvent = {
      id: `sevt_${now}_${Math.random().toString(36).slice(2, 7)}`,
      ownerHash: alert.ownerHash,
      alertId: alert.id,
      kind: alert.kind,
      pairLabel: alert.pairLabel,
      timeframe: alert.kind === 'price' ? undefined : alert.timeframe,
      targetPrice: alert.targetPrice,
      triggeredPrice,
      signalSummary: enrichedSignalSummary,
      message: alert.message,
      triggeredAt: now,
      deliverySummary,
      signalAction,
      isExit: meta?.isExit,
      exitReason: meta?.exitReason,
      apiDeliveries,
    };

    events.unshift(evt);
    // Keep per-owner event history bounded
    const perOwnerCount = new Map<string, number>();
    events = events.filter((e) => {
      const c = (perOwnerCount.get(e.ownerHash) ?? 0) + 1;
      perOwnerCount.set(e.ownerHash, c);
      return c <= MAX_EVENTS_PER_OWNER;
    });

    persistStore();
  };

  // Precision one-shot timers for sub-second pre-close ENTRY alerts (exits & TSL stay on the regular loop)
  const preCloseTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const evaluateSinglePineAlert = async (
    alert: StoredServerAlert,
    effectiveCandles: Candle[],
    currentLivePrice: number | null,
    tfSec: number,
    evalNowMs: number,
    onlyPreCloseEntries = false
  ): Promise<boolean> => {
    if (!alert.active || alert.kind !== 'pine' || !alert.pineScript || !alert.pineSignal) {
      return false;
    }
    let localMutated = false;
    alert.lastCheckedAt = evalNowMs;
    const ev = evaluatePineAlert({
      candles: effectiveCandles,
      pineScript: alert.pineScript,
      signalFilter: alert.pineSignal,
      allowShort: alert.pineAllowShort ?? true,
      confirmOnClose: alert.confirmOnClose,
      backtestSettings: alert.pineBacktestSettings,
      livePrice: currentLivePrice,
      minBarTime: alert.lastTriggeredBarTime,
      timeframeSec: tfSec,
      nowMs: evalNowMs,
      lockedRiskExits: alert.lockedRiskExits,
    });
    if (!ev) return false;
    if (ev.error) {
      if (alert.lastEvalError !== ev.error) {
        alert.lastEvalError = ev.error;
        localMutated = true;
      }
      return localMutated;
    }
    if (alert.lastEvalError) {
      alert.lastEvalError = undefined;
      localMutated = true;
    }

    const closedBarIdx = alert.confirmOnClose
      ? effectiveCandles.length - 2
      : effectiveCandles.length - 1;
    const baselineClosedBarTime = effectiveCandles[closedBarIdx]?.time ?? ev.barTime;

    // Seed baseline on first run so historical/already-triggered signals never false-fire
    if (!alert.lastTriggeredBarTime) {
      if (onlyPreCloseEntries) return localMutated;
      alert.lastTriggeredBarTime = baselineClosedBarTime;
      if (ev.events.length > 0) {
        const seededKeys = new Set(alert.triggeredEventKeys ?? []);
        for (const sig of ev.events) {
          seededKeys.add(sig.eventKey);
        }
        alert.triggeredEventKeys = Array.from(seededKeys).slice(-30);
      }
      return true;
    }

    for (const sig of ev.events) {
      if (!alert.active) break;
      if (onlyPreCloseEntries && !sig.isPreCloseEntry) continue;
      const alreadyFired = alert.triggeredEventKeys?.includes(sig.eventKey) ?? false;
      if (alreadyFired) continue;

      // When confirmOnClose=false (live forming bar) or on intrabar exits, allow same-bar signals
      // because triggeredEventKeys already seeds pre-existing signals and deduplicates every fired event.
      const isEligible =
        sig.isIntrabarExit || !alert.confirmOnClose
          ? sig.barTime >= alert.lastTriggeredBarTime
          : sig.barTime > alert.lastTriggeredBarTime;
      if (!isEligible) continue;

      // Resolve effective order type taking exit/TSL overrides (exchangeTslBuyOrderType / exchangeTslSellOrderType) into account
      const resolvedExec = resolveExchangeOrderExecution(
        {
          buyOrderType: alert.exchangeBuyOrderType,
          sellOrderType: alert.exchangeSellOrderType,
          tslBuyOrderType: alert.exchangeTslBuyOrderType,
          tslSellOrderType: alert.exchangeTslSellOrderType,
        },
        sig.signalType,
        Boolean(sig.isExit)
      );
      // Fixed Stop Loss, Trailing Stop, and Take Profit exits MUST ALWAYS use the exact stop/TP line price (sig.triggerPrice),
      // never the volatile live market price at poll time (critical for accurate Limit exit pricing & locked risk exits).
      const isRiskLevelExit =
        Boolean(sig.isExit) &&
        (sig.exitReason === 'استاپ تریل' ||
          sig.exitReason === 'حد ضرر' ||
          sig.exitReason === 'حد سود' ||
          sig.exitReason === 'لیکویید');
      const execPrice =
        isRiskLevelExit || resolvedExec.orderType === 'limit'
          ? sig.triggerPrice
          : alert.channels.exchange &&
              resolvedExec.orderType === 'market' &&
              currentLivePrice !== null &&
              currentLivePrice > 0
            ? currentLivePrice
            : sig.triggerPrice;

      await fireServerAlert(
        alert,
        execPrice,
        sig.signalSummary,
        sig.barTime,
        sig.signalType,
        {
          isExit: sig.isExit,
          exitReason: sig.exitReason,
          closedDirection: sig.closedDirection,
          isIntrabarExit: sig.isIntrabarExit,
          entryTime: sig.entryTime,
          eventKey: sig.eventKey,
          updateClosedBarTime: !sig.isIntrabarExit && alert.confirmOnClose,
        }
      );
    }

    return localMutated;
  };

  const schedulePreCloseChecks = (
    cacheKey: string,
    market: AlertMarketDescriptor,
    tfSec: number,
    effectiveCandles: Candle[],
    list: StoredServerAlert[],
    nowMs: number
  ) => {
    if (effectiveCandles.length < 40 || tfSec <= 0) return;
    const lastBar = effectiveCandles[effectiveCandles.length - 1];
    const currentBucketSec = Math.floor(nowMs / 1000 / tfSec) * tfSec;
    if (lastBar.time < currentBucketSec) return;

    const barCloseMs = (lastBar.time + tfSec) * 1000;
    const preMsTargets = new Map<number, string[]>();
    for (const a of list) {
      if (!a.active || a.kind !== 'pine' || !a.confirmOnClose || !a.lastTriggeredBarTime) continue;
      const rawPre = a.pineBacktestSettings?.entryPreCloseMs ?? 0;
      if (!Number.isFinite(rawPre) || rawPre <= 0) continue;
      const effPre = Math.min(Math.round(rawPre), Math.max(50, Math.floor(tfSec * 1000) - 100));
      const ids = preMsTargets.get(effPre);
      if (ids) ids.push(a.id);
      else preMsTargets.set(effPre, [a.id]);
    }
    if (preMsTargets.size === 0) return;

    for (const [effPreMs, alertIds] of preMsTargets.entries()) {
      const targetFireMs = barCloseMs - effPreMs;
      const msUntilTarget = targetFireMs - Date.now();
      // Schedule precision wake-up if target falls between now and the next polling window
      if (msUntilTarget <= 0 || msUntilTarget > POLL_INTERVAL_MS + 1_500) continue;

      const timerKey = `${cacheKey}:${barCloseMs}:${effPreMs}`;
      if (preCloseTimers.has(timerKey)) continue;

      // Wake up ~60ms early so the live price fetch completes right on target
      const scheduleDelayMs = Math.max(0, msUntilTarget - 60);
      const t = setTimeout(() => {
        preCloseTimers.delete(timerKey);
        void (async () => {
          try {
            const idSet = new Set(alertIds);
            const dueAlerts = alerts.filter(
              (a) =>
                a.active &&
                idSet.has(a.id) &&
                a.kind === 'pine' &&
                a.confirmOnClose &&
                (a.pineBacktestSettings?.entryPreCloseMs ?? 0) > 0
            );
            if (dueAlerts.length === 0) return;

            const latestCandles = candleCache.get(cacheKey)?.candles ?? effectiveCandles;
            if (!latestCandles || latestCandles.length < 40) return;

            const freshPriceRaw = await marketBridge.fetchLivePrice(market).catch(() => null);
            const freshPrice =
              freshPriceRaw !== null && Number.isFinite(freshPriceRaw) && freshPriceRaw > 0
                ? freshPriceRaw
                : null;

            // If network returned slightly earlier than targetFireMs, wait the remaining few ms
            const waitLeft = targetFireMs - Date.now();
            if (waitLeft > 0 && waitLeft <= 200) {
              await new Promise((resolve) => setTimeout(resolve, waitLeft));
            }

            const evalAtMs = Date.now();
            const patched = [...latestCandles];
            const lastIdx = patched.length - 1;
            const formingBar = patched[lastIdx];
            if (freshPrice !== null && formingBar && formingBar.time >= currentBucketSec) {
              patched[lastIdx] = {
                ...formingBar,
                close: freshPrice,
                high: Math.max(formingBar.high, freshPrice),
                low: Math.min(formingBar.low, freshPrice),
              };
            }

            let preMutated = false;
            for (const a of dueAlerts) {
              const changed = await evaluateSinglePineAlert(
                a,
                patched,
                freshPrice,
                tfSec,
                evalAtMs,
                true
              );
              if (changed) preMutated = true;
            }
            if (preMutated) {
              persistStore();
            }
          } catch {
            // Non-fatal: regular polling loop remains active as safety net
          }
        })();
      }, scheduleDelayMs);
      t.unref?.();
      preCloseTimers.set(timerKey, t);
    }
  };

  const runBackgroundTick = async () => {
    if (isTickRunning) return;
    const activeAlerts = alerts.filter((a) => a.active);
    if (activeAlerts.length === 0) return;

    isTickRunning = true;
    let mutated = false;

    try {
      // 1. Evaluate active PRICE alerts grouped by unique market pair
      const priceGroups = new Map<string, { market: AlertMarketDescriptor; list: StoredServerAlert[] }>();
      for (const a of activeAlerts) {
        if (a.kind !== 'price') continue;
        const market: AlertMarketDescriptor = {
          marketType: a.marketType,
          symbol: a.symbol,
          chainId: a.chainId,
          pairAddress: a.pairAddress,
        };
        const key = buildMarketKey(market);
        const grp = priceGroups.get(key);
        if (grp) grp.list.push(a);
        else priceGroups.set(key, { market, list: [a] });
      }

      for (const { market, list } of priceGroups.values()) {
        const livePrice = await marketBridge.fetchLivePrice(market).catch(() => null);
        if (livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0) continue;

        for (const alert of list) {
          if (!alert.active) continue;
          const prev = alert.lastObservedPrice;
          alert.lastObservedPrice = livePrice;
          mutated = true;

          if (!prev || !Number.isFinite(prev) || prev <= 0 || prev === livePrice) continue;
          if (alert.frequency === 'every_time' && alert.lastTriggeredAt && Date.now() - alert.lastTriggeredAt < 60_000) {
            continue;
          }

          const crossedUp = prev < alert.targetPrice && livePrice >= alert.targetPrice;
          const crossedDown = prev > alert.targetPrice && livePrice <= alert.targetPrice;
          const hit =
            alert.condition === 'crossing_up'
              ? crossedUp
              : alert.condition === 'crossing_down'
                ? crossedDown
                : crossedUp || crossedDown;

          if (hit) {
            const dirSummary = crossedUp ? 'عبور قیمت به بالا' : 'عبور قیمت به پایین';
            await fireServerAlert(alert, livePrice, dirSummary, undefined, crossedUp ? 'buy' : 'sell');
          }
        }
      }

      // 2. Evaluate active OSCILLATOR, PINE SCRIPT, and VOLUME alerts grouped by (market, timeframe)
      const candleGroups = new Map<
        string,
        { market: AlertMarketDescriptor; timeframe: Timeframe; list: StoredServerAlert[] }
      >();
      for (const a of activeAlerts) {
        if (a.kind !== 'oscillator' && a.kind !== 'pine' && a.kind !== 'volume') continue;
        const market: AlertMarketDescriptor = {
          marketType: a.marketType,
          symbol: a.symbol,
          chainId: a.chainId,
          pairAddress: a.pairAddress,
        };
        const key = `${buildMarketKey(market)}@${a.timeframe}`;
        const grp = candleGroups.get(key);
        if (grp) grp.list.push(a);
        else candleGroups.set(key, { market, timeframe: a.timeframe, list: [a] });
      }

      const now = Date.now();
      for (const [cacheKey, { market, timeframe, list }] of candleGroups.entries()) {
        const hasPineAlerts = list.some((a) => a.kind === 'pine');
        let candles: Candle[] | null = null;
        const cached = candleCache.get(cacheKey);
        const ttl = getCandleCacheTtlMs(timeframe, hasPineAlerts);
        const tfSec = getTimeframeSeconds(timeframe);
        const cachedLastBar = cached?.candles?.[cached.candles.length - 1];
        const barBoundaryCrossed =
          cachedLastBar !== undefined && now >= (cachedLastBar.time + tfSec) * 1000 + 1_500;

        const targetCandleCount = hasPineAlerts ? 1500 : 300;
        if (cached && cached.candles.length >= Math.min(250, targetCandleCount) && now - cached.fetchedAt < ttl && !barBoundaryCrossed) {
          candles = cached.candles;
        } else {
          try {
            const fetched = await marketBridge.fetchRecentCandles(market, timeframe, targetCandleCount);
            if (fetched.length >= 40) {
              candles = fetched;
              candleCache.set(cacheKey, { fetchedAt: now, candles: fetched });
            }
          } catch {
            candles = cached?.candles ?? null;
          }
        }

        if (!candles || candles.length < 40) continue;

        // Merge fresh live exchange klines + real-time ticker price on EVERY 2.5s tick for Pine alerts
        // so both newly-closed candles AND real-time intrabar TSL/SL/TP touches match the chart instantly!
        let effectiveCandles = candles;
        let currentLivePrice: number | null = null;
        if (hasPineAlerts) {
          const [livePrice, freshBars] = await Promise.all([
            marketBridge.fetchLivePrice(market).catch(() => null),
            marketBridge.fetchLatestCandles
              ? marketBridge.fetchLatestCandles(market, timeframe).catch(() => [] as Candle[])
              : Promise.resolve([] as Candle[]),
          ]);
          currentLivePrice =
            livePrice !== null && Number.isFinite(livePrice) && livePrice > 0 ? livePrice : null;

          if (freshBars.length > 0 || currentLivePrice !== null) {
            const merged = [...candles];
            const currentBucketSec = Math.floor(now / 1000 / tfSec) * tfSec;
            for (const fb of freshBars) {
              if (!Number.isFinite(fb.time) || fb.time <= 0) continue;
              const last = merged[merged.length - 1];
              if (!last || fb.time > last.time) {
                merged.push(fb);
              } else {
                const idx = merged.findIndex((c) => c.time === fb.time);
                if (idx >= 0) {
                  // Trust authoritative finalized OHLCV for closed bars; only preserve live wick extremes on the forming bar
                  merged[idx] =
                    fb.time < currentBucketSec
                      ? fb
                      : {
                          ...fb,
                          high: Math.max(merged[idx].high, fb.high),
                          low: Math.min(merged[idx].low, fb.low),
                        };
                }
              }
            }
            // Only patch currentLivePrice onto the actively forming bar — NEVER overwrite an already-closed bar during kline rollover lag
            if (currentLivePrice !== null && merged.length > 0) {
              const lastIdx = merged.length - 1;
              const lastBar = merged[lastIdx];
              if (lastBar.time >= currentBucketSec) {
                merged[lastIdx] = {
                  ...lastBar,
                  close: currentLivePrice,
                  high: Math.max(lastBar.high, currentLivePrice),
                  low: Math.min(lastBar.low, currentLivePrice),
                };
              }
            }
            effectiveCandles = merged.length > targetCandleCount ? merged.slice(-targetCandleCount) : merged;
            candleCache.set(cacheKey, {
              fetchedAt: cached?.fetchedAt ?? now,
              candles: effectiveCandles,
            });
          }
        }

        for (const alert of list) {
          if (!alert.active) continue;

          if (alert.kind === 'oscillator' && alert.oscillatorId && alert.oscillatorCondition) {
            const ev = evaluateOscillatorAlert({
              candles: effectiveCandles,
              oscillatorId: alert.oscillatorId,
              oscillatorParams: alert.oscillatorParams,
              condition: alert.oscillatorCondition,
              threshold: alert.oscillatorThreshold,
              confirmOnClose: alert.confirmOnClose,
            });
            if (!ev) continue;

            // Seed baseline barTime on first run so historical bar never false-triggers immediately
            if (!alert.lastTriggeredBarTime) {
              alert.lastTriggeredBarTime = ev.barTime;
              mutated = true;
              continue;
            }

            if (ev.triggered && ev.barTime > alert.lastTriggeredBarTime) {
              const oscAction: 'buy' | 'sell' =
                alert.oscillatorCondition === 'crossing_down' || alert.oscillatorCondition === 'signal_cross_down'
                  ? 'sell'
                  : 'buy';
              await fireServerAlert(alert, ev.barClose, ev.signalSummary, ev.barTime, oscAction);
            }
          } else if (alert.kind === 'pine' && alert.pineScript && alert.pineSignal) {
            const changed = await evaluateSinglePineAlert(
              alert,
              effectiveCandles,
              currentLivePrice,
              tfSec,
              Date.now(),
              false
            );
            if (changed) mutated = true;
          } else if (alert.kind === 'volume' && alert.volumeCondition) {
            const ev = evaluateVolumeAlert({
              candles,
              maType: alert.volumeMaType ?? 'sma',
              maLength: alert.volumeMaLength ?? 20,
              condition: alert.volumeCondition,
              threshold: alert.volumeThreshold ?? 0,
              maMultiplier: alert.volumeMaMultiplier ?? 1,
              confirmOnClose: alert.confirmOnClose,
            });
            if (!ev) continue;

            if (!alert.lastTriggeredBarTime) {
              alert.lastTriggeredBarTime = ev.barTime;
              mutated = true;
              continue;
            }

            if (ev.triggered && ev.barTime > alert.lastTriggeredBarTime) {
              const isDrop =
                alert.volumeCondition === 'vol_ma_below_value' ||
                alert.volumeCondition === 'vol_below_ma' ||
                alert.volumeCondition === 'vol_below_value';
              await fireServerAlert(
                alert,
                ev.barClose,
                ev.signalSummary,
                ev.barTime,
                isDrop ? 'sell' : 'buy'
              );
            }
          }
        }

        // Schedule precision sub-second pre-close entry checks for any Pine alerts configured with entryPreCloseMs > 0
        if (hasPineAlerts) {
          schedulePreCloseChecks(cacheKey, market, tfSec, effectiveCandles, list, Date.now());
        }
      }

      if (mutated) {
        persistStore();
      }
    } finally {
      isTickRunning = false;
    }
  };

  const timer = setInterval(() => {
    void runBackgroundTick();
  }, POLL_INTERVAL_MS);
  timer.unref?.();

  // ---------------- REST Endpoints ----------------

  app.get('/api/alerts/server', (req, res) => {
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }

    const since = Number(req.query.since || 0);
    const ownerAlerts = alerts
      .filter((a) => a.ownerHash === ownerHash)
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        pairId: a.pairId,
        pairLabel: a.pairLabel,
        timeframe: a.timeframe,
        active: a.active,
        triggerCount: a.triggerCount,
        lastTriggeredAt: a.lastTriggeredAt,
        lastTriggeredBarTime: a.lastTriggeredBarTime,
        lastSignalSummary: a.lastSignalSummary,
        lastDeliverySummary: a.lastDeliverySummary,
        lastCheckedAt: a.lastCheckedAt,
        lastEvalError: a.lastEvalError,
        hasTelegram: Boolean(a.channels.telegram && a.telegramChatId),
        hasWebhook: Boolean(a.channels.webhook && a.webhookUrl),
        hasExchange: Boolean(
          a.channels.exchange &&
            ((Array.isArray(a.exchangeTargets) && a.exchangeTargets.length > 0) ||
              a.exchangeWebhookUrl ||
              a.exchangePresetId === 'lbank' ||
              a.exchangePresetId === 'mexc' ||
              a.exchangePresetId === 'tabdeal' ||
              a.exchangePresetId === 'bingx' ||
              a.exchangePresetId === 'hyperliquid')
        ),
        exchangePresetId: a.exchangePresetId,
        exchangeTargets: a.exchangeTargets,
        hasChartSnapshot: Boolean(a.chartSnapshot),
        exchangeOrderSize: a.exchangeOrderSize,
        exchangeBuyOrderType: a.exchangeBuyOrderType,
        exchangeSellOrderType: a.exchangeSellOrderType,
        exchangeTslBuyOrderType: a.exchangeTslBuyOrderType,
        exchangeTslSellOrderType: a.exchangeTslSellOrderType,
        exchangeLimitOffsetMode: a.exchangeLimitOffsetMode,
        exchangeEntryBuyLimitOffset: a.exchangeEntryBuyLimitOffset,
        exchangeEntrySellLimitOffset: a.exchangeEntrySellLimitOffset,
        exchangeTslBuyLimitOffset: a.exchangeTslBuyLimitOffset,
        exchangeTslSellLimitOffset: a.exchangeTslSellLimitOffset,
        compoundEnabled: Boolean(a.compoundEnabled),
        compoundInitialSize: a.compoundInitialSize,
        compoundCurrentSize: a.compoundCurrentSize,
        compoundPeakSize: a.compoundPeakSize,
        compoundRealizedPnlUsd: a.compoundRealizedPnlUsd,
        compoundTradesCount: a.compoundTradesCount,
        compoundWinsCount: a.compoundWinsCount,
        compoundReinvestPct: a.compoundReinvestPct,
        compoundOpenPosition: a.compoundOpenPosition,
        pineBacktestSettings: a.pineBacktestSettings,
      }));

    const ownerEvents = events
      .filter((e) => e.ownerHash === ownerHash && (!Number.isFinite(since) || since <= 0 || e.triggeredAt > since))
      .map(({ ownerHash: _hidden, ...pub }) => pub);

    const ownerTrades = tradeHistory
      .filter((t) => t.ownerHash === ownerHash)
      .slice(0, MAX_TRADES_PER_OWNER)
      .map(({ ownerHash: _hidden, ...pub }) => pub);

    res.json({
      ok: true,
      workerRunning: true,
      pollIntervalSec: Math.round(POLL_INTERVAL_MS / 1000),
      alerts: ownerAlerts,
      events: ownerEvents,
      tradeHistory: ownerTrades,
    });
  });

  app.post('/api/alerts/server/trade-history', (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const raw = (req.body as { trade?: Record<string, unknown> } | undefined)?.trade;
    if (!raw || typeof raw !== 'object') {
      res.status(400).json({ ok: false, error: 'اطلاعات معامله معتبر نیست.' });
      return;
    }
    const id = String(raw.id || '').trim();
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ ok: false, error: 'شناسه معامله معتبر نیست.' });
      return;
    }
    const entryPrice = Number(raw.entryPrice);
    const exitPrice = Number(raw.exitPrice);
    const quantity = Number(raw.quantity);
    const realizedPnlUsd = Number(raw.realizedPnlUsd);
    const realizedRoiPct = Number(raw.realizedRoiPct);
    const leverage = Math.max(1, Math.min(200, Number(raw.leverage) || 1));
    if (
      !Number.isFinite(entryPrice) ||
      entryPrice <= 0 ||
      !Number.isFinite(exitPrice) ||
      exitPrice <= 0 ||
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      !Number.isFinite(realizedPnlUsd) ||
      !Number.isFinite(realizedRoiPct)
    ) {
      res.status(400).json({ ok: false, error: 'مقادیر عددی معامله معتبر نیست.' });
      return;
    }
    const optNum = (v: unknown): number | undefined => {
      const n = Number(v);
      return v !== undefined && v !== null && Number.isFinite(n) ? n : undefined;
    };
    const rawReason = String(raw.closeReason || 'manual');
    const closeReason: StoredServerTradeHistory['closeReason'] =
      rawReason === 'liquidation' || rawReason === 'reverse' || rawReason === 'alert_exit' || rawReason === 'exchange_sync'
        ? rawReason
        : 'manual';
    const rawSource = String(raw.source || 'manual');
    const source: StoredServerTradeHistory['source'] =
      rawSource === 'server_alert' || rawSource === 'exchange_sync' ? rawSource : 'manual';
    const rawPriceSource = String(raw.priceSource || '');
    const priceSource: StoredServerTradeHistory['priceSource'] =
      rawPriceSource === 'exchange_fill' || rawPriceSource === 'exchange_position' || rawPriceSource === 'estimated'
        ? rawPriceSource
        : undefined;

    appendTradeHistoryRecord({
      id,
      ownerHash,
      pairLabel: String(raw.pairLabel || 'ETH / USDT').trim().slice(0, 64),
      symbol: String(raw.symbol || 'ETHUSDT').trim().toUpperCase().slice(0, 32),
      exchange: String(raw.exchange || 'paper').trim().toLowerCase().slice(0, 32),
      executionMode: String(raw.executionMode || 'paper').trim().toLowerCase().slice(0, 32),
      marketMode: raw.marketMode === 'spot' ? 'spot' : 'futures',
      side: raw.side === 'short' ? 'short' : 'long',
      leverage,
      entryPrice,
      exitPrice,
      quantity,
      marginUsd: optNum(raw.marginUsd),
      realizedPnlUsd,
      realizedRoiPct,
      openedAt: Number.isFinite(Number(raw.openedAt)) ? Number(raw.openedAt) : Date.now(),
      closedAt: Number.isFinite(Number(raw.closedAt)) ? Number(raw.closedAt) : Date.now(),
      closeReason,
      source,
      alertId: typeof raw.alertId === 'string' ? raw.alertId.trim().slice(0, 96) : undefined,
      alertName: typeof raw.alertName === 'string' ? raw.alertName.trim().slice(0, 96) : undefined,
      apiProfileId: typeof raw.apiProfileId === 'string' ? raw.apiProfileId.trim().slice(0, 80) : undefined,
      apiProfileName: typeof raw.apiProfileName === 'string' ? raw.apiProfileName.trim().slice(0, 64) : undefined,
      exitReason: typeof raw.exitReason === 'string' ? raw.exitReason.trim().slice(0, 64) : undefined,
      orderId: typeof raw.orderId === 'string' ? raw.orderId.trim().slice(0, 80) : undefined,
      siteEntryPrice: optNum(raw.siteEntryPrice),
      siteExitPrice: optNum(raw.siteExitPrice),
      sitePnlUsd: optNum(raw.sitePnlUsd),
      siteRoiPct: optNum(raw.siteRoiPct),
      exchangeEntryPrice: optNum(raw.exchangeEntryPrice),
      exchangeExitPrice: optNum(raw.exchangeExitPrice),
      exchangePnlUsd: optNum(raw.exchangePnlUsd),
      exchangeRoiPct: optNum(raw.exchangeRoiPct),
      entryDiffUsd: optNum(raw.entryDiffUsd),
      entryDiffPct: optNum(raw.entryDiffPct),
      exitDiffUsd: optNum(raw.exitDiffUsd),
      exitDiffPct: optNum(raw.exitDiffPct),
      pnlDiffUsd: optNum(raw.pnlDiffUsd),
      roiDiffPct: optNum(raw.roiDiffPct),
      feeUsd: optNum(raw.feeUsd),
      priceSource,
    });
    persistStore();
    res.json({ ok: true });
  });

  app.delete('/api/alerts/server/trade-history', (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const before = tradeHistory.length;
    tradeHistory = tradeHistory.filter((t) => t.ownerHash !== ownerHash);
    if (tradeHistory.length !== before) {
      persistStore();
    }
    res.json({ ok: true, deletedCount: before - tradeHistory.length });
  });

  // Per-alert isolated trigger & trade history (strictly separate from under-chart global exchange history)
  app.get('/api/alerts/server/:id/history', (req, res) => {
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const alertId = String(req.params.id || '').trim();
    if (!SAFE_ID_RE.test(alertId)) {
      res.status(400).json({ ok: false, error: 'شناسه هشدار معتبر نیست.' });
      return;
    }
    const alertEvents = events
      .filter((e) => e.ownerHash === ownerHash && e.alertId === alertId)
      .slice(0, 100)
      .map(({ ownerHash: _hidden, ...pub }) => pub);
    const alertTrades = tradeHistory
      .filter((t) => t.ownerHash === ownerHash && t.alertId === alertId)
      .slice(0, 100)
      .map(({ ownerHash: _hidden, ...pub }) => pub);

    let sitePnlSum = 0;
    let siteCount = 0;
    let exchangePnlSum = 0;
    let pnlDiffSum = 0;
    let diffCount = 0;
    let wins = 0;
    for (const t of alertTrades) {
      const exPnl = typeof t.exchangePnlUsd === 'number' ? t.exchangePnlUsd : t.realizedPnlUsd;
      exchangePnlSum += exPnl;
      if (exPnl > 0) wins += 1;
      if (typeof t.sitePnlUsd === 'number') {
        sitePnlSum += t.sitePnlUsd;
        siteCount += 1;
        pnlDiffSum += typeof t.pnlDiffUsd === 'number' ? t.pnlDiffUsd : exPnl - t.sitePnlUsd;
        diffCount += 1;
      }
    }

    res.json({
      ok: true,
      alertId,
      events: alertEvents,
      trades: alertTrades,
      summary: {
        eventsCount: alertEvents.length,
        tradesCount: alertTrades.length,
        winsCount: wins,
        sitePnlSum: siteCount > 0 ? sitePnlSum : null,
        exchangePnlSum,
        pnlDiffSum: diffCount > 0 ? pnlDiffSum : null,
      },
    });
  });

  app.delete('/api/alerts/server/:id/history', (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const alertId = String(req.params.id || '').trim();
    if (!SAFE_ID_RE.test(alertId)) {
      res.status(400).json({ ok: false, error: 'شناسه هشدار معتبر نیست.' });
      return;
    }
    const beforeEv = events.length;
    const beforeTr = tradeHistory.length;
    events = events.filter((e) => !(e.ownerHash === ownerHash && e.alertId === alertId));
    tradeHistory = tradeHistory.filter((t) => !(t.ownerHash === ownerHash && t.alertId === alertId));
    if (events.length !== beforeEv || tradeHistory.length !== beforeTr) {
      persistStore();
    }
    res.json({
      ok: true,
      deletedEvents: beforeEv - events.length,
      deletedTrades: beforeTr - tradeHistory.length,
    });
  });

  // Retrieve the temporary chart + strategy snapshot saved alongside an alert
  app.get('/api/alerts/server/:id/snapshot', (req, res) => {
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const alertId = String(req.params.id || '').trim();
    if (!SAFE_ID_RE.test(alertId)) {
      res.status(400).json({ ok: false, error: 'شناسه هشدار معتبر نیست.' });
      return;
    }
    const found = alerts.find((a) => a.ownerHash === ownerHash && a.id === alertId);
    if (!found) {
      res.status(404).json({ ok: false, error: 'هشدار مورد نظر یافت نشد.' });
      return;
    }
    res.json({ ok: true, chartSnapshot: found.chartSnapshot ?? null });
  });

  app.post('/api/alerts/server', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }

    const body = (req.body || {}) as {
      alert?: Record<string, unknown>;
      currentPrice?: number;
      telegram?: { enabled?: boolean; botToken?: string; chatId?: string };
      webhook?: { enabled?: boolean; url?: string; secret?: string };
      exchangeWebhook?: {
        enabled?: boolean;
        presetId?: string;
        url?: string;
        signalToken?: string;
        botId?: string;
        symbolOverride?: string;
        orderSize?: string;
        buyOrderType?: string;
        sellOrderType?: string;
        tslBuyOrderType?: string;
        tslSellOrderType?: string;
        limitOffsetMode?: string;
        entryBuyLimitOffset?: number;
        entrySellLimitOffset?: number;
        tslBuyLimitOffset?: number;
        tslSellLimitOffset?: number;
        limitOffsetPct?: number;
        customTemplate?: string;
        compoundEnabled?: boolean;
        compoundReinvestPct?: number;
      };
    };

    const rawAlert = body.alert;
    if (!rawAlert || typeof rawAlert !== 'object') {
      res.status(400).json({ ok: false, error: 'ساختار هشدار معتبر نیست.' });
      return;
    }

    const id = String(rawAlert.id || '').trim();
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ ok: false, error: 'شناسه هشدار معتبر نیست.' });
      return;
    }

    const existingOwnerCount = alerts.filter((a) => a.ownerHash === ownerHash && a.id !== id).length;
    if (existingOwnerCount >= MAX_ALERTS_PER_OWNER) {
      res.status(400).json({ ok: false, error: `حداکثر ${MAX_ALERTS_PER_OWNER} هشدار سرور برای هر کاربر مجاز است.` });
      return;
    }
    if (alerts.length >= MAX_GLOBAL_ALERTS) {
      res.status(503).json({ ok: false, error: 'ظرفیت هشدارهای فعال سرور تکمیل شده است.' });
      return;
    }

    const kind =
      rawAlert.kind === 'oscillator' || rawAlert.kind === 'pine' || rawAlert.kind === 'volume'
        ? rawAlert.kind
        : 'price';
    const marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex' =
      rawAlert.marketType === 'dex'
        ? 'dex'
        : rawAlert.marketType === 'forex'
          ? 'forex'
          : rawAlert.marketType === 'mexc_futures'
            ? 'mexc_futures'
            : rawAlert.marketType === 'tabdeal_futures'
              ? 'tabdeal_futures'
              : rawAlert.marketType === 'hyperliquid_futures'
                ? 'hyperliquid_futures'
                : 'cex';
    const pairId = String(rawAlert.pairId || '').trim().slice(0, 140);
    const pairLabel = String(rawAlert.pairLabel || 'ETH / USDT').trim().slice(0, 64);
    const timeframe = (VALID_TIMEFRAMES.has(rawAlert.timeframe as Timeframe)
      ? rawAlert.timeframe
      : '15m') as Timeframe;

    let symbol = marketType === 'mexc_futures' ? 'ETH_USDT' : marketType === 'hyperliquid_futures' ? 'BTC' : 'ETHUSDT';
    let chainId: string | undefined;
    let pairAddress: string | undefined;

    if (marketType === 'dex') {
      chainId = String(rawAlert.chainId || '').trim().toLowerCase();
      pairAddress = String(rawAlert.pairAddress || '').trim();
      if (!SAFE_CHAIN_RE.test(chainId) || !SAFE_ADDR_RE.test(pairAddress)) {
        res.status(400).json({ ok: false, error: 'مشخصات جفت‌ارز DEX برای پایش سرور معتبر نیست.' });
        return;
      }
      symbol = pairLabel.slice(0, 24);
    } else {
      symbol = parseSymbolFromPairId(
        pairId,
        typeof rawAlert.symbol === 'string' ? rawAlert.symbol : undefined,
        marketType
      );
    }

    // Validate kind-specific parameters
    const targetPrice = Number(rawAlert.targetPrice ?? 0);
    const condition =
      rawAlert.condition === 'crossing_up' || rawAlert.condition === 'crossing_down'
        ? rawAlert.condition
        : 'crossing';

    let oscillatorId: string | undefined;
    let oscillatorParams: Record<string, number> | undefined;
    let oscillatorCondition: OscillatorAlertCondition | undefined;
    let oscillatorThreshold: number | undefined;

    let pineSignal: PineSignalFilter | undefined;
    let pineScript: string | undefined;
    let pineName: string | undefined;
    let pineAllowShort = true;
    let pineBacktestSettings: Partial<BacktestSettings> | undefined;

    let volumeMaType: VolumeMaType | undefined;
    let volumeMaLength: number | undefined;
    let volumeCondition: VolumeAlertCondition | undefined;
    let volumeThreshold: number | undefined;
    let volumeMaMultiplier: number | undefined;

    if (kind === 'price') {
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
        res.status(400).json({ ok: false, error: 'قیمت هدف هشدار معتبر نیست.' });
        return;
      }
    } else if (kind === 'oscillator') {
      oscillatorId = String(rawAlert.oscillatorId || '').trim();
      if (!isSupportedAlertOscillator(oscillatorId)) {
        res.status(400).json({ ok: false, error: 'اسیلاتور انتخاب‌شده پشتیبانی نمی‌شود.' });
        return;
      }
      const rawCond = String(rawAlert.oscillatorCondition || '');
      if (
        rawCond !== 'crossing_up' &&
        rawCond !== 'crossing_down' &&
        rawCond !== 'crossing' &&
        rawCond !== 'signal_cross_up' &&
        rawCond !== 'signal_cross_down'
      ) {
        res.status(400).json({ ok: false, error: 'شرط اسیلاتور معتبر نیست.' });
        return;
      }
      oscillatorCondition = rawCond;
      const thr = Number(rawAlert.oscillatorThreshold ?? 0);
      oscillatorThreshold = Number.isFinite(thr) ? thr : 0;
      if (rawAlert.oscillatorParams && typeof rawAlert.oscillatorParams === 'object') {
        oscillatorParams = {};
        for (const [k, v] of Object.entries(rawAlert.oscillatorParams as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v)) {
            oscillatorParams[k.slice(0, 24)] = v;
          }
        }
      }
    } else if (kind === 'pine') {
      const sig = String(rawAlert.pineSignal || 'buy_or_sell');
      pineSignal = sig === 'buy' || sig === 'sell' ? sig : 'buy_or_sell';
      pineScript = String(rawAlert.pineScript || '').trim();
      if (!pineScript || pineScript.length > 131_072) {
        res.status(400).json({ ok: false, error: 'کد پاین اسکریپت خالی یا بزرگ‌تر از ۱۲۸ کیلوبایت است.' });
        return;
      }
      pineName = String(rawAlert.pineName || 'استراتژی پاین').trim().slice(0, 80);
      pineAllowShort = rawAlert.pineAllowShort !== false;
      pineBacktestSettings = sanitizePineBacktestSettings(rawAlert.pineBacktestSettings, pineAllowShort);
    } else if (kind === 'volume') {
      const rawVolCond = rawAlert.volumeCondition;
      if (!isValidVolumeAlertCondition(rawVolCond)) {
        res.status(400).json({ ok: false, error: 'شرط هشدار حجم معتبر نیست.' });
        return;
      }
      volumeCondition = rawVolCond;
      volumeMaType = rawAlert.volumeMaType === 'ema' ? 'ema' : 'sma';
      const rawLen = Number(rawAlert.volumeMaLength ?? 20);
      volumeMaLength = Number.isFinite(rawLen) ? Math.max(1, Math.min(500, Math.round(rawLen))) : 20;
      const rawThr = Number(rawAlert.volumeThreshold ?? 0);
      volumeThreshold = Number.isFinite(rawThr) && rawThr >= 0 ? rawThr : 0;
      const rawMult = Number(rawAlert.volumeMaMultiplier ?? 1);
      volumeMaMultiplier = Number.isFinite(rawMult) && rawMult > 0 && rawMult <= 100 ? rawMult : 1;
    }

    // Validate Telegram, General Webhook & Exchange Signal Bot channels strictly
    const rawChannels = (rawAlert.channels || {}) as Record<string, unknown>;
    const tgEnabled = Boolean(rawChannels.telegram && body.telegram?.enabled);
    const whEnabled = Boolean(rawChannels.webhook && body.webhook?.enabled);
    const exEnabled = Boolean(rawChannels.exchange && body.exchangeWebhook?.enabled);

    let telegramBotTokenEnc: string | undefined;
    let telegramChatId: string | undefined;
    if (tgEnabled) {
      const userToken = typeof body.telegram?.botToken === 'string' ? body.telegram.botToken.trim() : '';
      const envToken = getApiSecret('telegram');
      const chatId = typeof body.telegram?.chatId === 'string' ? body.telegram.chatId.trim() : '';

      if (userToken && !TELEGRAM_TOKEN_REGEX.test(userToken)) {
        res.status(400).json({ ok: false, error: 'فرمت توکن ربات تلگرام معتبر نیست.' });
        return;
      }
      if (!userToken && !TELEGRAM_TOKEN_REGEX.test(envToken)) {
        res.status(400).json({ ok: false, error: 'توکن ربات تلگرام وارد نشده است.' });
        return;
      }
      if (!chatId || !TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
        res.status(400).json({ ok: false, error: 'شناسه چت تلگرام (Chat ID) معتبر نیست.' });
        return;
      }
      telegramBotTokenEnc = userToken ? encryptSecret(userToken, encKey) : undefined;
      telegramChatId = chatId;
    }

    let webhookUrl: string | undefined;
    let webhookSecretEnc: string | undefined;
    if (whEnabled) {
      const rawUrl = typeof body.webhook?.url === 'string' ? body.webhook.url.trim() : '';
      const check = await validatePublicWebhookUrl(rawUrl);
      if (!check.ok) {
        res.status(400).json({ ok: false, error: check.error });
        return;
      }
      webhookUrl = check.url.toString();
      const sec = typeof body.webhook?.secret === 'string' ? body.webhook.secret.trim().slice(0, 256) : '';
      webhookSecretEnc = sec ? encryptSecret(sec, encKey) : undefined;
    }

    let exchangePresetId: ExchangeWebhookPresetId | undefined;
    let exchangeWebhookUrl: string | undefined;
    let exchangeSignalTokenEnc: string | undefined;
    let exchangeBotId: string | undefined;
    let exchangeSymbolOverride: string | undefined;
    let exchangeOrderSize: string | undefined;
    let exchangeBuyOrderType: ExchangeOrderType | undefined;
    let exchangeSellOrderType: ExchangeOrderType | undefined;
    let exchangeTslBuyOrderType: ExchangeOrderType | undefined;
    let exchangeTslSellOrderType: ExchangeOrderType | undefined;
    let exchangeLimitOffsetMode: LimitOffsetMode | undefined;
    let exchangeEntryBuyLimitOffset: number | undefined;
    let exchangeEntrySellLimitOffset: number | undefined;
    let exchangeTslBuyLimitOffset: number | undefined;
    let exchangeTslSellLimitOffset: number | undefined;
    let exchangeLimitOffsetPct: number | undefined;
    let exchangeTemplate: string | undefined;
    let exchangeTargets: AlertExchangeTargetInput[] | undefined;
    if (exEnabled) {
      const ex = body.exchangeWebhook!;
      const presetId: ExchangeWebhookPresetId =
        typeof ex.presetId === 'string' && isValidExchangePresetId(ex.presetId) ? ex.presetId : 'okx';
      const buyType = normalizeExchangeOrderType(ex.buyOrderType);
      const sellType = normalizeExchangeOrderType(ex.sellOrderType);
      const tslBuyType =
        ex.tslBuyOrderType !== undefined ? normalizeExchangeOrderType(ex.tslBuyOrderType) : buyType;
      const tslSellType =
        ex.tslSellOrderType !== undefined ? normalizeExchangeOrderType(ex.tslSellOrderType) : sellType;
      const offsetMode = normalizeLimitOffsetMode(ex.limitOffsetMode);
      const entryBuyOff =
        ex.entryBuyLimitOffset !== undefined ? clampSignedLimitOffset(ex.entryBuyLimitOffset, offsetMode) : undefined;
      const entrySellOff =
        ex.entrySellLimitOffset !== undefined ? clampSignedLimitOffset(ex.entrySellLimitOffset, offsetMode) : undefined;
      const tslBuyOff =
        ex.tslBuyLimitOffset !== undefined ? clampSignedLimitOffset(ex.tslBuyLimitOffset, offsetMode) : undefined;
      const tslSellOff =
        ex.tslSellLimitOffset !== undefined ? clampSignedLimitOffset(ex.tslSellLimitOffset, offsetMode) : undefined;
      const offsetPct = clampLimitOffsetPct(ex.limitOffsetPct ?? 0);
      const tpl = typeof ex.customTemplate === 'string' ? ex.customTemplate.trim() : '';

      // Sanitize & strictly verify ownership of simultaneous multi-API targets (if provided)
      const rawTargets = Array.isArray(rawAlert.exchangeTargets) ? rawAlert.exchangeTargets : [];
      const validatedTargets: AlertExchangeTargetInput[] = [];
      for (const item of rawTargets.slice(0, 10)) {
        if (!item || typeof item !== 'object') continue;
        const recObj = item as Record<string, unknown>;
        const profileId = String(recObj.profileId || '').trim();
        if (!profileId || !isValidDirectExchangeId(recObj.exchange)) continue;
        const ownedProf = getDecryptedExchangeProfile(ownerHash, profileId);
        if (!ownedProf || ownedProf.exchange !== recObj.exchange) continue;
        if (validatedTargets.some((t) => t.profileId === ownedProf.id)) continue;
        validatedTargets.push({
          profileId: ownedProf.id,
          exchange: ownedProf.exchange,
          label: ownedProf.label,
          orderSize: typeof recObj.orderSize === 'string' && recObj.orderSize.trim() ? recObj.orderSize.trim().slice(0, 32) : undefined,
          symbolOverride: typeof recObj.symbolOverride === 'string' && recObj.symbolOverride.trim() ? recObj.symbolOverride.trim().slice(0, 48) : undefined,
        });
      }
      if (validatedTargets.length > 0) {
        exchangeTargets = validatedTargets;
        exchangePresetId = validatedTargets[0].exchange;
        exchangeWebhookUrl = '';
      } else if (
        presetId === 'lbank' ||
        presetId === 'mexc' ||
        presetId === 'tabdeal' ||
        presetId === 'bingx' ||
        presetId === 'hyperliquid'
      ) {
        const hasCreds =
          presetId === 'mexc'
            ? hasMexcCredentials(ownerHash)
            : presetId === 'tabdeal'
              ? hasTabdealCredentials(ownerHash)
              : presetId === 'bingx'
                ? hasBingxCredentials(ownerHash)
                : presetId === 'hyperliquid'
                  ? hasHyperliquidCredentials(ownerHash)
                  : hasLBankCredentials(ownerHash);
        if (!hasCreds) {
          const exLabel =
            presetId === 'mexc'
              ? 'MEXC'
              : presetId === 'tabdeal'
                ? 'تبدیل'
                : presetId === 'bingx'
                  ? 'BingX'
                  : presetId === 'hyperliquid'
                    ? 'Hyperliquid'
                    : 'LBank';
          res.status(400).json({
            ok: false,
            error:
              presetId === 'hyperliquid'
                ? 'ابتدا آدرس کیف پول اصلی و Private Key کلید API Wallet صرافی Hyperliquid را در بخش اتصال مستقیم روی سرور ذخیره کنید.'
                : `ابتدا API Key و API Secret صرافی ${exLabel} را در بخش اتصال مستقیم ${exLabel} روی سرور ذخیره کنید.`,
          });
          return;
        }
        exchangePresetId = presetId;
        exchangeWebhookUrl = '';
      } else {
        const rawExUrl = typeof ex.url === 'string' ? ex.url.trim() : '';
        const urlCheck = await validatePublicWebhookUrl(rawExUrl);
        if (!urlCheck.ok) {
          res.status(400).json({ ok: false, error: urlCheck.error });
          return;
        }
        const dryRun = renderExchangeWebhookPayload(presetId, tpl, {
          action: 'buy',
          pairLabel,
          symbol,
          symbolOverride: typeof ex.symbolOverride === 'string' ? ex.symbolOverride.trim().slice(0, 48) : '',
          price: 100,
          timeframe,
          strategyName: pineName || 'ETHLab',
          signalToken: 'test_token',
          botId: typeof ex.botId === 'string' ? ex.botId.trim().slice(0, 64) : '',
          orderSize: typeof ex.orderSize === 'string' ? ex.orderSize.trim().slice(0, 32) : '10',
          buyOrderType: buyType,
          sellOrderType: sellType,
          tslBuyOrderType: tslBuyType,
          tslSellOrderType: tslSellType,
          limitOffsetMode: offsetMode,
          entryBuyLimitOffset: entryBuyOff,
          entrySellLimitOffset: entrySellOff,
          tslBuyLimitOffset: tslBuyOff,
          tslSellLimitOffset: tslSellOff,
          limitOffsetPct: offsetPct,
        });
        if (!dryRun.ok) {
          res.status(400).json({ ok: false, error: dryRun.error });
          return;
        }
        exchangePresetId = presetId;
        exchangeWebhookUrl = urlCheck.url.toString();
      }
      const rawSigToken = typeof ex.signalToken === 'string' ? ex.signalToken.trim().slice(0, 256) : '';
      exchangeSignalTokenEnc = rawSigToken ? encryptSecret(rawSigToken, encKey) : undefined;
      exchangeBotId = typeof ex.botId === 'string' ? ex.botId.trim().slice(0, 64) : '';
      exchangeSymbolOverride = typeof ex.symbolOverride === 'string' ? ex.symbolOverride.trim().slice(0, 48) : '';
      exchangeOrderSize = typeof ex.orderSize === 'string' ? ex.orderSize.trim().slice(0, 32) : '10';
      exchangeBuyOrderType = buyType;
      exchangeSellOrderType = sellType;
      exchangeTslBuyOrderType = tslBuyType;
      exchangeTslSellOrderType = tslSellType;
      exchangeLimitOffsetMode = offsetMode;
      exchangeEntryBuyLimitOffset = entryBuyOff;
      exchangeEntrySellLimitOffset = entrySellOff;
      exchangeTslBuyLimitOffset = tslBuyOff;
      exchangeTslSellLimitOffset = tslSellOff;
      exchangeLimitOffsetPct = offsetPct;
      exchangeTemplate = tpl.slice(0, 8192);
    }

    const seedPrice =
      typeof body.currentPrice === 'number' && Number.isFinite(body.currentPrice) && body.currentPrice > 0
        ? body.currentPrice
        : undefined;

    // Compound profit setup for Pine strategy alerts (starts from initial size right at registration)
    const rawCompoundEnabled =
      kind === 'pine' &&
      Boolean(
        typeof rawAlert.compoundEnabled === 'boolean'
          ? rawAlert.compoundEnabled
          : body.exchangeWebhook?.compoundEnabled
      );
    const compoundReinvestPct = rawCompoundEnabled
      ? Math.max(
          1,
          Math.min(
            100,
            Math.round(
              Number(rawAlert.compoundReinvestPct ?? body.exchangeWebhook?.compoundReinvestPct ?? 100) || 100
            )
          )
        )
      : undefined;
    const compoundInitialSize = rawCompoundEnabled
      ? parsePositiveOrderSize(
          rawAlert.compoundInitialSize ?? exchangeOrderSize ?? body.exchangeWebhook?.orderSize,
          10
        )
      : undefined;
    if (rawCompoundEnabled && compoundInitialSize && exEnabled) {
      exchangeOrderSize = formatCompoundSizeStr(compoundInitialSize);
    }

    const record: StoredServerAlert = {
      id,
      ownerHash,
      kind,
      pairId,
      pairLabel,
      marketType,
      symbol,
      chainId,
      pairAddress,
      timeframe,
      targetPrice: Number.isFinite(targetPrice) && targetPrice > 0 ? targetPrice : 0,
      condition,
      lastObservedPrice: seedPrice,
      oscillatorId,
      oscillatorParams,
      oscillatorCondition,
      oscillatorThreshold,
      pineSignal,
      pineScript,
      pineName,
      pineAllowShort,
      pineBacktestSettings,
      volumeMaType,
      volumeMaLength,
      volumeCondition,
      volumeThreshold,
      volumeMaMultiplier,
      confirmOnClose: rawAlert.confirmOnClose !== false,
      frequency: rawAlert.frequency === 'every_time' ? 'every_time' : 'once',
      message: String(rawAlert.message || '').trim().slice(0, 300),
      active: rawAlert.active !== false,
      channels: {
        browser: Boolean(rawChannels.browser),
        sound: Boolean(rawChannels.sound),
        telegram: tgEnabled,
        webhook: whEnabled,
        exchange: exEnabled,
      },
      telegramBotTokenEnc,
      telegramChatId,
      webhookUrl,
      webhookSecretEnc,
      exchangePresetId,
      exchangeWebhookUrl,
      exchangeSignalTokenEnc,
      exchangeBotId,
      exchangeSymbolOverride,
      exchangeOrderSize,
      exchangeBuyOrderType,
      exchangeSellOrderType,
      exchangeTslBuyOrderType,
      exchangeTslSellOrderType,
      exchangeLimitOffsetMode,
      exchangeEntryBuyLimitOffset,
      exchangeEntrySellLimitOffset,
      exchangeTslBuyLimitOffset,
      exchangeTslSellLimitOffset,
      exchangeLimitOffsetPct,
      exchangeTemplate,
      exchangeTargets,
      chartSnapshot: (() => {
        const snap = rawAlert.chartSnapshot;
        if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return undefined;
        try {
          const serialized = JSON.stringify(snap);
          if (serialized.length > MAX_CHART_SNAPSHOT_BYTES) return undefined;
          return JSON.parse(serialized) as Record<string, unknown>;
        } catch {
          return undefined;
        }
      })(),
      compoundEnabled: rawCompoundEnabled || undefined,
      compoundInitialSize,
      compoundCurrentSize: compoundInitialSize,
      compoundPeakSize: compoundInitialSize,
      compoundRealizedPnlUsd: rawCompoundEnabled ? 0 : undefined,
      compoundTradesCount: rawCompoundEnabled ? 0 : undefined,
      compoundWinsCount: rawCompoundEnabled ? 0 : undefined,
      compoundReinvestPct,
      compoundOpenPosition: undefined,
      createdAt: Date.now(),
      triggerCount: 0,
    };

    // Replace if same owner+id exists, otherwise prepend
    const idx = alerts.findIndex((a) => a.ownerHash === ownerHash && a.id === id);
    if (idx >= 0) {
      alerts[idx] = record;
    } else {
      alerts.unshift(record);
    }
    persistStore();

    res.json({ ok: true, id: record.id });
  });

  app.patch('/api/alerts/server/:id', async (req, res) => {
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    const found = alerts.find((a) => a.ownerHash === ownerHash && a.id === id);
    if (!found) {
      res.status(404).json({ ok: false, error: 'هشدار مورد نظر روی سرور یافت نشد.' });
      return;
    }

    const body = (req.body || {}) as {
      active?: boolean;
      rearm?: boolean;
      resetCompound?: boolean;
      pineBacktestSettings?: Partial<BacktestSettings>;
      exchangeEnabled?: boolean;
      exchangeWebhook?: {
        presetId?: string;
        url?: string;
        signalToken?: string;
        botId?: string;
        symbolOverride?: string;
        orderSize?: string;
        buyOrderType?: string;
        sellOrderType?: string;
        tslBuyOrderType?: string;
        tslSellOrderType?: string;
        limitOffsetMode?: string;
        entryBuyLimitOffset?: number;
        entrySellLimitOffset?: number;
        tslBuyLimitOffset?: number;
        tslSellLimitOffset?: number;
        limitOffsetPct?: number;
        customTemplate?: string;
        compoundEnabled?: boolean;
        compoundReinvestPct?: number;
      };
    };
    if (typeof body.active === 'boolean') {
      found.active = body.active;
    }
    if (body.rearm) {
      found.active = true;
      found.lastTriggeredAt = undefined;
    }
    if (found.kind === 'pine' && body.pineBacktestSettings && typeof body.pineBacktestSettings === 'object') {
      found.pineBacktestSettings = sanitizePineBacktestSettings(
        body.pineBacktestSettings,
        found.pineAllowShort ?? true
      );
      if (found.pineBacktestSettings?.allowShort !== undefined) {
        found.pineAllowShort = found.pineBacktestSettings.allowShort;
      }
      found.lockedRiskExits = undefined;
    }
    if (body.resetCompound && found.compoundEnabled) {
      const baseCap = found.compoundInitialSize ?? parsePositiveOrderSize(found.exchangeOrderSize, 10);
      found.compoundInitialSize = baseCap;
      found.compoundCurrentSize = baseCap;
      found.compoundPeakSize = baseCap;
      found.compoundRealizedPnlUsd = 0;
      found.compoundTradesCount = 0;
      found.compoundWinsCount = 0;
      found.compoundOpenPosition = undefined;
      found.exchangeOrderSize = formatCompoundSizeStr(baseCap);
    }
    if (typeof body.exchangeEnabled === 'boolean') {
      if (!body.exchangeEnabled) {
        found.channels.exchange = false;
      } else {
        const ex = body.exchangeWebhook || {};
        const presetId: ExchangeWebhookPresetId =
          typeof ex.presetId === 'string' && isValidExchangePresetId(ex.presetId)
            ? ex.presetId
            : found.exchangePresetId ?? 'mexc';
        if (
          presetId === 'mexc' ||
          presetId === 'lbank' ||
          presetId === 'tabdeal' ||
          presetId === 'bingx' ||
          presetId === 'hyperliquid'
        ) {
          const hasCreds =
            presetId === 'mexc'
              ? hasMexcCredentials(ownerHash)
              : presetId === 'tabdeal'
                ? hasTabdealCredentials(ownerHash)
                : presetId === 'bingx'
                  ? hasBingxCredentials(ownerHash)
                  : presetId === 'hyperliquid'
                    ? hasHyperliquidCredentials(ownerHash)
                    : hasLBankCredentials(ownerHash);
          if (!hasCreds) {
            const exLabel =
              presetId === 'mexc'
                ? 'MEXC'
                : presetId === 'tabdeal'
                  ? 'تبدیل'
                  : presetId === 'bingx'
                    ? 'BingX'
                    : presetId === 'hyperliquid'
                      ? 'Hyperliquid'
                      : 'LBank';
            res.status(400).json({
              ok: false,
              error: `ابتدا کلیدهای API صرافی ${exLabel} را روی سرور ذخیره کنید.`,
            });
            return;
          }
          found.exchangePresetId = presetId;
          found.exchangeWebhookUrl = '';
        } else {
          const rawExUrl = typeof ex.url === 'string' ? ex.url.trim() : found.exchangeWebhookUrl || '';
          const check = await validatePublicWebhookUrl(rawExUrl);
          if (!check.ok) {
            res.status(400).json({ ok: false, error: check.error });
            return;
          }
          found.exchangePresetId = presetId;
          found.exchangeWebhookUrl = check.url.toString();
        }
        const rawSig = typeof ex.signalToken === 'string' ? ex.signalToken.trim().slice(0, 256) : '';
        if (rawSig) found.exchangeSignalTokenEnc = encryptSecret(rawSig, encKey);
        if (typeof ex.botId === 'string') found.exchangeBotId = ex.botId.trim().slice(0, 64);
        if (typeof ex.symbolOverride === 'string') found.exchangeSymbolOverride = ex.symbolOverride.trim().slice(0, 48);
        if (typeof ex.orderSize === 'string' && !(found.compoundEnabled && (found.compoundTradesCount ?? 0) > 0)) {
          found.exchangeOrderSize = ex.orderSize.trim().slice(0, 32);
        }
        if (found.kind === 'pine' && typeof ex.compoundEnabled === 'boolean') {
          found.compoundEnabled = ex.compoundEnabled || undefined;
          if (ex.compoundEnabled && !found.compoundInitialSize) {
            const startCap = parsePositiveOrderSize(ex.orderSize ?? found.exchangeOrderSize, 10);
            found.compoundInitialSize = startCap;
            found.compoundCurrentSize = startCap;
            found.compoundPeakSize = startCap;
            found.compoundRealizedPnlUsd = 0;
            found.compoundTradesCount = 0;
            found.compoundWinsCount = 0;
            found.exchangeOrderSize = formatCompoundSizeStr(startCap);
          }
        }
        if (found.kind === 'pine' && typeof ex.compoundReinvestPct === 'number' && Number.isFinite(ex.compoundReinvestPct)) {
          found.compoundReinvestPct = Math.max(1, Math.min(100, Math.round(ex.compoundReinvestPct)));
        }
        found.exchangeBuyOrderType = normalizeExchangeOrderType(ex.buyOrderType ?? found.exchangeBuyOrderType);
        found.exchangeSellOrderType = normalizeExchangeOrderType(ex.sellOrderType ?? found.exchangeSellOrderType);
        if (ex.tslBuyOrderType !== undefined) found.exchangeTslBuyOrderType = normalizeExchangeOrderType(ex.tslBuyOrderType);
        if (ex.tslSellOrderType !== undefined) found.exchangeTslSellOrderType = normalizeExchangeOrderType(ex.tslSellOrderType);
        const patchOffsetMode =
          ex.limitOffsetMode !== undefined
            ? normalizeLimitOffsetMode(ex.limitOffsetMode)
            : normalizeLimitOffsetMode(found.exchangeLimitOffsetMode);
        if (ex.limitOffsetMode !== undefined) found.exchangeLimitOffsetMode = patchOffsetMode;
        if (ex.entryBuyLimitOffset !== undefined) found.exchangeEntryBuyLimitOffset = clampSignedLimitOffset(ex.entryBuyLimitOffset, patchOffsetMode);
        if (ex.entrySellLimitOffset !== undefined) found.exchangeEntrySellLimitOffset = clampSignedLimitOffset(ex.entrySellLimitOffset, patchOffsetMode);
        if (ex.tslBuyLimitOffset !== undefined) found.exchangeTslBuyLimitOffset = clampSignedLimitOffset(ex.tslBuyLimitOffset, patchOffsetMode);
        if (ex.tslSellLimitOffset !== undefined) found.exchangeTslSellLimitOffset = clampSignedLimitOffset(ex.tslSellLimitOffset, patchOffsetMode);
        if (ex.limitOffsetPct !== undefined) found.exchangeLimitOffsetPct = clampLimitOffsetPct(ex.limitOffsetPct);
        if (typeof ex.customTemplate === 'string') found.exchangeTemplate = ex.customTemplate.trim().slice(0, 8192);
        found.channels.exchange = true;
      }
    }
    persistStore();
    res.json({
      ok: true,
      active: found.active,
      hasExchange: Boolean(
        found.channels.exchange &&
          (found.exchangeWebhookUrl ||
            found.exchangePresetId === 'lbank' ||
            found.exchangePresetId === 'mexc' ||
            found.exchangePresetId === 'tabdeal' ||
            found.exchangePresetId === 'bingx' ||
            found.exchangePresetId === 'hyperliquid')
      ),
      exchangePresetId: found.exchangePresetId,
      compoundCurrentSize: found.compoundCurrentSize,
      pineBacktestSettings: found.pineBacktestSettings,
    });
  });

  // Trigger a single controlled test execution of an existing stored server alert through the exact same pipeline
  app.post('/api/alerts/server/:id/test-fire', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const found = alerts.find((a) => a.ownerHash === ownerHash && a.id === id);
    if (!found) {
      res.status(404).json({ ok: false, error: 'هشدار مورد نظر روی سرور یافت نشد.' });
      return;
    }

    const body = (req.body || {}) as { action?: string; executeLive?: boolean };
    const action: 'buy' | 'sell' = body.action === 'sell' ? 'sell' : 'buy';
    const executeLive = Boolean(body.executeLive);

    if (!found.channels.exchange) {
      res.status(400).json({
        ok: false,
        error: 'ارسال خودکار به صرافی برای این آلارم خاموش است. ابتدا دکمه «صرافی خاموش» را روشن کنید.',
      });
      return;
    }

    const market: AlertMarketDescriptor = {
      marketType: found.marketType,
      symbol: found.symbol,
      chainId: found.chainId,
      pairAddress: found.pairAddress,
    };
    const livePrice =
      (await marketBridge.fetchLivePrice(market).catch(() => null)) ??
      (found.lastObservedPrice && found.lastObservedPrice > 0 ? found.lastObservedPrice : found.targetPrice || 100);

    const exchangeSignalToken = decryptSecret(found.exchangeSignalTokenEnc, encKey);
    const delivery = await deliverAlertNotifications({
      ownerHash: found.ownerHash,
      fromServerWorker: true,
      isTest: !executeLive,
      kind: found.kind,
      pairLabel: found.pairLabel,
      pairId: found.pairId,
      marketType: found.marketType,
      symbol: found.symbol,
      chainId: found.chainId,
      pairAddress: found.pairAddress,
      timeframe: found.kind === 'price' ? undefined : found.timeframe,
      condition: action === 'buy' ? 'crossing_up' : 'crossing_down',
      targetPrice: found.targetPrice || livePrice,
      triggeredPrice: livePrice,
      signalAction: action,
      isExit: false,
      strategyName: found.pineName || 'ETHLab Strategy',
      signalSummary: `${executeLive ? 'تست واقعی' : 'تست آزمایشی'} سیگنال ${action.toUpperCase()} — ${found.pineName || found.pairLabel}`,
      message: found.message,
      telegram: { enabled: false },
      webhook: { enabled: false },
      exchangeWebhook: {
        enabled: true,
        presetId: found.exchangePresetId ?? 'mexc',
        url: found.exchangeWebhookUrl,
        signalToken: exchangeSignalToken || undefined,
        botId: found.exchangeBotId,
        symbolOverride: found.exchangeSymbolOverride,
        orderSize: found.exchangeOrderSize,
        buyOrderType: found.exchangeBuyOrderType ?? 'market',
        sellOrderType: found.exchangeSellOrderType ?? 'market',
        tslBuyOrderType: found.exchangeTslBuyOrderType,
        tslSellOrderType: found.exchangeTslSellOrderType,
        limitOffsetMode: found.exchangeLimitOffsetMode,
        entryBuyLimitOffset: found.exchangeEntryBuyLimitOffset,
        entrySellLimitOffset: found.exchangeEntrySellLimitOffset,
        tslBuyLimitOffset: found.exchangeTslBuyLimitOffset,
        tslSellLimitOffset: found.exchangeTslSellLimitOffset,
        limitOffsetPct: found.exchangeLimitOffsetPct ?? 0,
        customTemplate: found.exchangeTemplate,
      },
      exchangeTargets:
        Array.isArray(found.exchangeTargets) && found.exchangeTargets.length > 0
          ? found.exchangeTargets
          : undefined,
    });

    const exRes = delivery.exchange;
    const label = exRes?.preset || found.exchangePresetId?.toUpperCase() || 'صرافی';
    const summaryText = exRes?.ok
      ? `${label} ✓${exRes.summaryFa ? ` (${exRes.summaryFa.slice(0, 140)})` : ''}`
      : `${label} ✕${exRes?.error ? `: ${exRes.error.slice(0, 160)}` : ''}`;

    found.lastDeliverySummary = `${executeLive ? 'تست واقعی' : 'تست'} · ${summaryText}`;
    persistStore();

    res.status(exRes?.ok ? 200 : 400).json({
      ok: Boolean(exRes?.ok),
      summaryFa: exRes?.summaryFa,
      error: exRes?.error,
      deliverySummary: found.lastDeliverySummary,
    });
  });

  app.delete('/api/alerts/server/:id', (req, res) => {
    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }

    const id = String(req.params.id || '').trim();
    const before = alerts.length;
    alerts = alerts.filter((a) => !(a.ownerHash === ownerHash && a.id === id));
    if (alerts.length !== before) {
      persistStore();
    }
    res.json({ ok: true });
  });

  app.put('/api/alerts/server/channels', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkMutationRate(ip)) {
      res.status(429).json({ ok: false, error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      return;
    }

    const ownerHash = readOwnerHash(req);
    if (!ownerHash) {
      res.status(401).json({ ok: false, error: 'شناسه مالک هشدار نامعتبر است.' });
      return;
    }

    const body = (req.body || {}) as {
      telegramBotToken?: string;
      telegramChatId?: string;
      webhookUrl?: string;
      webhookSecret?: string;
      exchangeWebhook?: {
        presetId?: string;
        url?: string;
        signalToken?: string;
        botId?: string;
        symbolOverride?: string;
        orderSize?: string;
        buyOrderType?: string;
        sellOrderType?: string;
        tslBuyOrderType?: string;
        tslSellOrderType?: string;
        limitOffsetMode?: string;
        entryBuyLimitOffset?: number;
        entrySellLimitOffset?: number;
        tslBuyLimitOffset?: number;
        tslSellLimitOffset?: number;
        limitOffsetPct?: number;
        customTemplate?: string;
      };
    };

    const userToken = typeof body.telegramBotToken === 'string' ? body.telegramBotToken.trim() : '';
    const chatId = typeof body.telegramChatId === 'string' ? body.telegramChatId.trim() : '';
    const rawWebhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    const webhookSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret.trim().slice(0, 256) : '';

    if (userToken && !TELEGRAM_TOKEN_REGEX.test(userToken)) {
      res.status(400).json({ ok: false, error: 'فرمت توکن ربات تلگرام معتبر نیست.' });
      return;
    }
    if (chatId && !TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
      res.status(400).json({ ok: false, error: 'فرمت Chat ID تلگرام معتبر نیست.' });
      return;
    }

    let validatedUrl: string | undefined;
    if (rawWebhookUrl) {
      const check = await validatePublicWebhookUrl(rawWebhookUrl);
      if (!check.ok) {
        res.status(400).json({ ok: false, error: check.error });
        return;
      }
      validatedUrl = check.url.toString();
    }

    let validatedExUrl: string | undefined;
    let exPreset: ExchangeWebhookPresetId | undefined;
    let exSigTokenEnc: string | undefined;
    let exBotId: string | undefined;
    let exSymOverride: string | undefined;
    let exOrderSize: string | undefined;
    let exBuyOrderType: ExchangeOrderType | undefined;
    let exSellOrderType: ExchangeOrderType | undefined;
    let exTslBuyOrderType: ExchangeOrderType | undefined;
    let exTslSellOrderType: ExchangeOrderType | undefined;
    let exLimitOffsetMode: LimitOffsetMode | undefined;
    let exEntryBuyLimitOffset: number | undefined;
    let exEntrySellLimitOffset: number | undefined;
    let exTslBuyLimitOffset: number | undefined;
    let exTslSellLimitOffset: number | undefined;
    let exLimitOffsetPct: number | undefined;
    let exTemplate: string | undefined;

    if (body.exchangeWebhook && typeof body.exchangeWebhook === 'object') {
      const ex = body.exchangeWebhook;
      if (typeof ex.presetId === 'string' && isValidExchangePresetId(ex.presetId)) {
        exPreset = ex.presetId;
      }
      const rawExUrl = typeof ex.url === 'string' ? ex.url.trim() : '';
      if (
        rawExUrl &&
        exPreset !== 'lbank' &&
        exPreset !== 'mexc' &&
        exPreset !== 'tabdeal' &&
        exPreset !== 'bingx' &&
        exPreset !== 'hyperliquid'
      ) {
        const check = await validatePublicWebhookUrl(rawExUrl);
        if (!check.ok) {
          res.status(400).json({ ok: false, error: check.error });
          return;
        }
        validatedExUrl = check.url.toString();
      }
      const rawSig = typeof ex.signalToken === 'string' ? ex.signalToken.trim().slice(0, 256) : '';
      if (rawSig) exSigTokenEnc = encryptSecret(rawSig, encKey);
      if (typeof ex.botId === 'string') exBotId = ex.botId.trim().slice(0, 64);
      if (typeof ex.symbolOverride === 'string') exSymOverride = ex.symbolOverride.trim().slice(0, 48);
      if (typeof ex.orderSize === 'string') exOrderSize = ex.orderSize.trim().slice(0, 32);
      if (ex.buyOrderType === 'market' || ex.buyOrderType === 'limit') exBuyOrderType = ex.buyOrderType;
      if (ex.sellOrderType === 'market' || ex.sellOrderType === 'limit') exSellOrderType = ex.sellOrderType;
      if (ex.tslBuyOrderType === 'market' || ex.tslBuyOrderType === 'limit') exTslBuyOrderType = ex.tslBuyOrderType;
      if (ex.tslSellOrderType === 'market' || ex.tslSellOrderType === 'limit') exTslSellOrderType = ex.tslSellOrderType;
      if (ex.limitOffsetMode === 'price' || ex.limitOffsetMode === 'pct') exLimitOffsetMode = ex.limitOffsetMode;
      const effectiveMode = exLimitOffsetMode ?? 'price';
      if (ex.entryBuyLimitOffset !== undefined) exEntryBuyLimitOffset = clampSignedLimitOffset(ex.entryBuyLimitOffset, effectiveMode);
      if (ex.entrySellLimitOffset !== undefined) exEntrySellLimitOffset = clampSignedLimitOffset(ex.entrySellLimitOffset, effectiveMode);
      if (ex.tslBuyLimitOffset !== undefined) exTslBuyLimitOffset = clampSignedLimitOffset(ex.tslBuyLimitOffset, effectiveMode);
      if (ex.tslSellLimitOffset !== undefined) exTslSellLimitOffset = clampSignedLimitOffset(ex.tslSellLimitOffset, effectiveMode);
      if (ex.limitOffsetPct !== undefined) exLimitOffsetPct = clampLimitOffsetPct(ex.limitOffsetPct);
      if (typeof ex.customTemplate === 'string') {
        const trimmedTpl = ex.customTemplate.trim().slice(0, 8192);
        if (trimmedTpl) {
          const dry = renderExchangeWebhookPayload(exPreset ?? 'okx', trimmedTpl, {
            action: 'buy',
            pairLabel: 'ETH / USDT',
            price: 2500,
            buyOrderType: exBuyOrderType ?? 'market',
            sellOrderType: exSellOrderType ?? 'market',
            tslBuyOrderType: exTslBuyOrderType,
            tslSellOrderType: exTslSellOrderType,
            limitOffsetMode: exLimitOffsetMode,
            entryBuyLimitOffset: exEntryBuyLimitOffset,
            entrySellLimitOffset: exEntrySellLimitOffset,
            tslBuyLimitOffset: exTslBuyLimitOffset,
            tslSellLimitOffset: exTslSellLimitOffset,
            limitOffsetPct: exLimitOffsetPct ?? 0,
          });
          if (!dry.ok) {
            res.status(400).json({ ok: false, error: dry.error });
            return;
          }
        }
        exTemplate = trimmedTpl;
      }
    }

    let updatedCount = 0;
    for (const a of alerts) {
      if (a.ownerHash !== ownerHash) continue;
      if (a.channels.telegram) {
        if (userToken) a.telegramBotTokenEnc = encryptSecret(userToken, encKey);
        if (chatId) a.telegramChatId = chatId;
      }
      if (a.channels.webhook) {
        if (validatedUrl) a.webhookUrl = validatedUrl;
        if (webhookSecret) a.webhookSecretEnc = encryptSecret(webhookSecret, encKey);
      }
      if (a.channels.exchange) {
        if (exPreset) a.exchangePresetId = exPreset;
        if (validatedExUrl) a.exchangeWebhookUrl = validatedExUrl;
        if (exSigTokenEnc) a.exchangeSignalTokenEnc = exSigTokenEnc;
        if (exBotId !== undefined) a.exchangeBotId = exBotId;
        if (exSymOverride !== undefined) a.exchangeSymbolOverride = exSymOverride;
        // Preserve actively compounded capital on strategy alerts when user edits global channels
        if (exOrderSize !== undefined && !(a.compoundEnabled && (a.compoundTradesCount ?? 0) > 0)) {
          a.exchangeOrderSize = exOrderSize;
          if (a.compoundEnabled && (a.compoundTradesCount ?? 0) === 0 && !a.compoundOpenPosition) {
            const parsedStart = parsePositiveOrderSize(exOrderSize, a.compoundInitialSize ?? 10);
            a.compoundInitialSize = parsedStart;
            a.compoundCurrentSize = parsedStart;
            a.compoundPeakSize = parsedStart;
          }
        }
        if (exBuyOrderType !== undefined) a.exchangeBuyOrderType = exBuyOrderType;
        if (exSellOrderType !== undefined) a.exchangeSellOrderType = exSellOrderType;
        if (exTslBuyOrderType !== undefined) a.exchangeTslBuyOrderType = exTslBuyOrderType;
        if (exTslSellOrderType !== undefined) a.exchangeTslSellOrderType = exTslSellOrderType;
        if (exLimitOffsetMode !== undefined) a.exchangeLimitOffsetMode = exLimitOffsetMode;
        if (exEntryBuyLimitOffset !== undefined) a.exchangeEntryBuyLimitOffset = exEntryBuyLimitOffset;
        if (exEntrySellLimitOffset !== undefined) a.exchangeEntrySellLimitOffset = exEntrySellLimitOffset;
        if (exTslBuyLimitOffset !== undefined) a.exchangeTslBuyLimitOffset = exTslBuyLimitOffset;
        if (exTslSellLimitOffset !== undefined) a.exchangeTslSellLimitOffset = exTslSellLimitOffset;
        if (exLimitOffsetPct !== undefined) a.exchangeLimitOffsetPct = exLimitOffsetPct;
        if (exTemplate !== undefined) a.exchangeTemplate = exTemplate;
      }
      updatedCount++;
    }

    if (updatedCount > 0) {
      persistStore();
    }
    res.json({ ok: true, updatedCount });
  });

  return {
    stop: () => {
      clearInterval(timer);
      for (const t of preCloseTimers.values()) clearTimeout(t);
      preCloseTimers.clear();
    },
  };
}
