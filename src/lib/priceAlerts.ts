import type { BacktestSettings, Timeframe } from '../types/market';
import type { ClosedTradeRecord } from './realtimeTrading';
import type {
  OscillatorAlertCondition,
  PineSignalFilter,
  VolumeAlertCondition,
  VolumeMaType,
} from './alertEvaluators';
import {
  clampLimitOffsetPct,
  clampSignedLimitOffset,
  DEFAULT_EXCHANGE_WEBHOOK_CONFIG,
  isDeprecatedExchangeDefaultUrl,
  isValidExchangePresetId,
  normalizeExchangeOrderType,
  normalizeLimitOffsetMode,
  type ExchangeWebhookConfig,
  type LimitOffsetMode,
} from './exchangeWebhooks';
import { formatAssetPrice } from './format';
import type { TabFullLiveSnapshot } from './masterWorkspaceBackup';
import type { AlertApiDeliveryItem, AlertExchangeTarget } from './exchangeProfilesClient';

export type AlertKind = 'price' | 'oscillator' | 'pine' | 'volume';
export type AlertCondition = 'crossing' | 'crossing_up' | 'crossing_down';
export type AlertFrequency = 'once' | 'every_time';

export interface AlertChannelsConfig {
  browserEnabled: boolean;
  soundEnabled: boolean;
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecret: string;
  exchangeWebhook: ExchangeWebhookConfig;
}

export interface PriceAlert {
  id: string;
  kind: AlertKind;
  pairId: string;
  pairLabel: string;
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol?: string;
  chainId?: string;
  pairAddress?: string;
  timeframe?: Timeframe;
  // Price alert fields
  targetPrice: number;
  condition: AlertCondition;
  // Oscillator alert fields
  oscillatorId?: string;
  oscillatorParams?: Record<string, number>;
  oscillatorCondition?: OscillatorAlertCondition;
  oscillatorThreshold?: number;
  // Pine Script / Buy-Sell alert fields
  pineSignal?: PineSignalFilter;
  pineScript?: string;
  pineName?: string;
  pineAllowShort?: boolean;
  pineBacktestSettings?: Partial<BacktestSettings>;
  // Volume / Volume MA alert fields
  volumeMaType?: VolumeMaType;
  volumeMaLength?: number;
  volumeCondition?: VolumeAlertCondition;
  volumeThreshold?: number;
  volumeMaMultiplier?: number;
  confirmOnClose?: boolean;
  // Shared delivery & lifecycle
  frequency: AlertFrequency;
  message: string;
  active: boolean;
  serverEnabled?: boolean;
  serverSynced?: boolean;
  channels: {
    browser: boolean;
    sound: boolean;
    telegram: boolean;
    webhook: boolean;
    exchange?: boolean;
  };
  createdAt: number;
  lastTriggeredAt?: number;
  lastTriggeredBarTime?: number;
  lastSignalSummary?: string;
  lastDeliverySummary?: string;
  lastCheckedAt?: number;
  lastEvalError?: string;
  exchangePresetId?: string;
  exchangeTargets?: AlertExchangeTarget[];
  chartSnapshot?: TabFullLiveSnapshot;
  hasChartSnapshot?: boolean;
  exchangeOrderSize?: string;
  exchangeBuyOrderType?: string;
  exchangeSellOrderType?: string;
  exchangeTslBuyOrderType?: string;
  exchangeTslSellOrderType?: string;
  exchangeLimitOffsetMode?: LimitOffsetMode;
  exchangeEntryBuyLimitOffset?: number;
  exchangeEntrySellLimitOffset?: number;
  exchangeTslBuyLimitOffset?: number;
  exchangeTslSellLimitOffset?: number;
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
  triggerCount: number;
}

export interface ServerAlertEvent {
  id: string;
  alertId: string;
  kind: AlertKind;
  pairLabel: string;
  timeframe?: Timeframe;
  targetPrice: number;
  triggeredPrice: number;
  signalSummary: string;
  signalAction?: 'buy' | 'sell';
  isExit?: boolean;
  exitReason?: string;
  message: string;
  triggeredAt: number;
  deliverySummary?: string;
  apiDeliveries?: AlertApiDeliveryItem[];
}

export interface TriggeredAlertToast {
  id: string;
  alertId: string;
  kind?: AlertKind;
  pairLabel: string;
  targetPrice: number;
  triggeredPrice: number;
  condition: AlertCondition;
  signalSummary?: string;
  message: string;
  triggeredAt: number;
  deliverySummary?: string;
}

export const DEFAULT_ALERT_CHANNELS: AlertChannelsConfig = {
  browserEnabled: true,
  soundEnabled: true,
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  webhookEnabled: false,
  webhookUrl: '',
  webhookSecret: '',
  exchangeWebhook: { ...DEFAULT_EXCHANGE_WEBHOOK_CONFIG },
};

function sanitizeScope(scope: string): string {
  return scope.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160) || 'guest';
}

export function getOrCreateAlertOwnerKey(scopeKey: string): string {
  const storageKey = `ethlab_alert_owner_key_v1_${sanitizeScope(scopeKey)}`;
  try {
    const existing = localStorage.getItem(storageKey);
    if (existing && /^[a-f0-9]{48,96}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(32);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(storageKey, hex);
    return hex;
  } catch {
    return `fallback_${sanitizeScope(scopeKey)}_${Date.now()}`;
  }
}

export function loadPriceAlerts(scopeKey: string): PriceAlert[] {
  try {
    const raw = localStorage.getItem(`ethlab_price_alerts_v1_${sanitizeScope(scopeKey)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Partial<PriceAlert> & { id: string; pairId: string } => {
        if (!item || typeof item.id !== 'string' || typeof item.pairId !== 'string') return false;
        const k: AlertKind =
          item.kind === 'oscillator' || item.kind === 'pine' || item.kind === 'volume' ? item.kind : 'price';
        if (k === 'price') {
          return typeof item.targetPrice === 'number' && Number.isFinite(item.targetPrice) && item.targetPrice > 0;
        }
        return true;
      })
      .map((item) => ({
        ...item,
        kind:
          item.kind === 'oscillator' || item.kind === 'pine' || item.kind === 'volume' ? item.kind : 'price',
        targetPrice: typeof item.targetPrice === 'number' && Number.isFinite(item.targetPrice) ? item.targetPrice : 0,
        condition:
          item.condition === 'crossing_up' || item.condition === 'crossing_down' ? item.condition : 'crossing',
        frequency: item.frequency === 'every_time' ? 'every_time' : 'once',
        message: typeof item.message === 'string' ? item.message : '',
        active: Boolean(item.active),
        serverEnabled: item.serverEnabled ?? true,
        channels: {
          browser: Boolean(item.channels?.browser),
          sound: Boolean(item.channels?.sound),
          telegram: Boolean(item.channels?.telegram),
          webhook: Boolean(item.channels?.webhook),
          exchange: Boolean(item.channels?.exchange),
        },
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        triggerCount: typeof item.triggerCount === 'number' ? item.triggerCount : 0,
      })) as PriceAlert[];
  } catch {
    return [];
  }
}

export function savePriceAlerts(scopeKey: string, alerts: PriceAlert[]): void {
  const storageKey = `ethlab_price_alerts_v1_${sanitizeScope(scopeKey)}`;
  const sliced = alerts.slice(0, 120);
  try {
    localStorage.setItem(storageKey, JSON.stringify(sliced));
  } catch {
    // If inline chart snapshots exceed browser localStorage quota, strip them locally
    // (server still retains chartSnapshot and serves it via /api/alerts/server/:id/snapshot).
    try {
      const compact = sliced.map((a) => {
        if (!a.chartSnapshot) return a;
        const { chartSnapshot: _drop, ...rest } = a;
        return { ...rest, hasChartSnapshot: true };
      });
      localStorage.setItem(storageKey, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }
}

export function loadAlertChannels(scopeKey: string): AlertChannelsConfig {
  try {
    const raw = localStorage.getItem(`ethlab_alert_channels_v1_${sanitizeScope(scopeKey)}`);
    if (!raw) {
      return {
        ...DEFAULT_ALERT_CHANNELS,
        exchangeWebhook: { ...DEFAULT_EXCHANGE_WEBHOOK_CONFIG },
      };
    }
    const parsed = JSON.parse(raw) as Partial<AlertChannelsConfig>;
    const rawEx = (parsed.exchangeWebhook || {}) as Partial<ExchangeWebhookConfig>;
    return {
      browserEnabled: parsed.browserEnabled ?? DEFAULT_ALERT_CHANNELS.browserEnabled,
      soundEnabled: parsed.soundEnabled ?? DEFAULT_ALERT_CHANNELS.soundEnabled,
      telegramEnabled: Boolean(parsed.telegramEnabled),
      telegramBotToken: typeof parsed.telegramBotToken === 'string' ? parsed.telegramBotToken : '',
      telegramChatId: typeof parsed.telegramChatId === 'string' ? parsed.telegramChatId : '',
      webhookEnabled: Boolean(parsed.webhookEnabled),
      webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : '',
      webhookSecret: typeof parsed.webhookSecret === 'string' ? parsed.webhookSecret : '',
      exchangeWebhook: {
        enabled: Boolean(rawEx.enabled),
        presetId:
          typeof rawEx.presetId === 'string' && isValidExchangePresetId(rawEx.presetId)
            ? rawEx.presetId
            : DEFAULT_EXCHANGE_WEBHOOK_CONFIG.presetId,
        webhookUrl:
          typeof rawEx.webhookUrl === 'string' && !isDeprecatedExchangeDefaultUrl(rawEx.webhookUrl)
            ? rawEx.webhookUrl
            : '',
        signalToken: typeof rawEx.signalToken === 'string' ? rawEx.signalToken : '',
        botId: typeof rawEx.botId === 'string' ? rawEx.botId : '',
        symbolOverride: typeof rawEx.symbolOverride === 'string' ? rawEx.symbolOverride : '',
        orderSize: typeof rawEx.orderSize === 'string' ? rawEx.orderSize : '10',
        buyOrderType: normalizeExchangeOrderType(rawEx.buyOrderType),
        sellOrderType: normalizeExchangeOrderType(rawEx.sellOrderType),
        tslBuyOrderType:
          rawEx.tslBuyOrderType !== undefined
            ? normalizeExchangeOrderType(rawEx.tslBuyOrderType)
            : normalizeExchangeOrderType(rawEx.buyOrderType),
        tslSellOrderType:
          rawEx.tslSellOrderType !== undefined
            ? normalizeExchangeOrderType(rawEx.tslSellOrderType)
            : normalizeExchangeOrderType(rawEx.sellOrderType),
        limitOffsetMode:
          rawEx.limitOffsetMode !== undefined
            ? normalizeLimitOffsetMode(rawEx.limitOffsetMode)
            : 'price',
        entryBuyLimitOffset: clampSignedLimitOffset(
          rawEx.entryBuyLimitOffset ?? 0,
          rawEx.limitOffsetMode !== undefined ? normalizeLimitOffsetMode(rawEx.limitOffsetMode) : 'price'
        ),
        entrySellLimitOffset: clampSignedLimitOffset(
          rawEx.entrySellLimitOffset ?? 0,
          rawEx.limitOffsetMode !== undefined ? normalizeLimitOffsetMode(rawEx.limitOffsetMode) : 'price'
        ),
        tslBuyLimitOffset: clampSignedLimitOffset(
          rawEx.tslBuyLimitOffset ?? 0,
          rawEx.limitOffsetMode !== undefined ? normalizeLimitOffsetMode(rawEx.limitOffsetMode) : 'price'
        ),
        tslSellLimitOffset: clampSignedLimitOffset(
          rawEx.tslSellLimitOffset ?? 0,
          rawEx.limitOffsetMode !== undefined ? normalizeLimitOffsetMode(rawEx.limitOffsetMode) : 'price'
        ),
        limitOffsetPct: clampLimitOffsetPct(rawEx.limitOffsetPct ?? 0),
        customTemplate: typeof rawEx.customTemplate === 'string' ? rawEx.customTemplate : '',
        compoundEnabled: Boolean(rawEx.compoundEnabled),
        compoundReinvestPct:
          typeof rawEx.compoundReinvestPct === 'number' && Number.isFinite(rawEx.compoundReinvestPct)
            ? Math.max(1, Math.min(100, Math.round(rawEx.compoundReinvestPct)))
            : 100,
      },
    };
  } catch {
    return {
      ...DEFAULT_ALERT_CHANNELS,
      exchangeWebhook: { ...DEFAULT_EXCHANGE_WEBHOOK_CONFIG },
    };
  }
}

export function saveAlertChannels(scopeKey: string, config: AlertChannelsConfig): void {
  try {
    localStorage.setItem(`ethlab_alert_channels_v1_${sanitizeScope(scopeKey)}`, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function getConditionLabelFa(condition: AlertCondition): string {
  if (condition === 'crossing_up') return 'عبور به بالا';
  if (condition === 'crossing_down') return 'عبور به پایین';
  return 'برخورد قیمت (هر دو جهت)';
}

export function checkAlertCrossed(
  alert: PriceAlert,
  prevPrice: number,
  currentPrice: number,
  barHigh?: number,
  barLow?: number
): boolean {
  if (alert.kind !== 'price') return false;
  if (!alert.active || !Number.isFinite(prevPrice) || !Number.isFinite(currentPrice) || prevPrice <= 0 || currentPrice <= 0) {
    return false;
  }

  // Cooldown for repeating alerts (60s)
  if (alert.frequency === 'every_time' && alert.lastTriggeredAt && Date.now() - alert.lastTriggeredAt < 60_000) {
    return false;
  }

  const target = alert.targetPrice;
  const hi = Number.isFinite(barHigh) ? Math.max(currentPrice, barHigh as number) : currentPrice;
  const lo = Number.isFinite(barLow) ? Math.min(currentPrice, barLow as number) : currentPrice;

  const crossedUp = prevPrice < target && (currentPrice >= target || hi >= target);
  const crossedDown = prevPrice > target && (currentPrice <= target || lo <= target);

  if (alert.condition === 'crossing_up') return crossedUp;
  if (alert.condition === 'crossing_down') return crossedDown;
  return crossedUp || crossedDown;
}

/**
 * Plays a crisp, unmistakable 3-note trading alert chime using Web Audio API (zero external audio files).
 */
export function playAlertChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66, 1567.98]; // A5 -> D6 -> G6

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.32);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.34);
    });

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function triggerBrowserNotification(title: string, body: string): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'granted') return false;
  try {
    new Notification(title, {
      body,
      tag: `ethlab-alert-${Date.now()}`,
      silent: false,
    });
    return true;
  } catch {
    return false;
  }
}

export async function dispatchRemoteAlertChannels(params: {
  ownerKey?: string;
  isTest?: boolean;
  kind?: AlertKind;
  pairLabel: string;
  pairId: string;
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol?: string;
  chainId?: string;
  pairAddress?: string;
  timeframe?: Timeframe;
  condition: AlertCondition;
  targetPrice: number;
  triggeredPrice: number;
  signalAction?: 'buy' | 'sell';
  strategyName?: string;
  signalSummary?: string;
  message: string;
  channels: AlertChannelsConfig;
  sendTelegram: boolean;
  sendWebhook: boolean;
  sendExchange?: boolean;
  exchangeTargets?: AlertExchangeTarget[];
}): Promise<{
  telegram?: { ok: boolean; error?: string };
  webhook?: { ok: boolean; status?: number; error?: string };
  exchange?: { ok: boolean; status?: number; error?: string; preset?: string; summaryFa?: string };
  error?: string;
}> {
  if (!params.sendTelegram && !params.sendWebhook && !params.sendExchange) return {};

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.ownerKey) {
      headers['X-Alert-Owner-Key'] = params.ownerKey;
    }
    const res = await fetch('/api/alerts/dispatch', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        isTest: Boolean(params.isTest),
        kind: params.kind ?? 'price',
        pairLabel: params.pairLabel,
        pairId: params.pairId,
        marketType: params.marketType,
        symbol: params.symbol,
        chainId: params.chainId,
        pairAddress: params.pairAddress,
        timeframe: params.timeframe,
        condition: params.condition,
        targetPrice: params.targetPrice,
        triggeredPrice: params.triggeredPrice,
        signalAction: params.signalAction,
        strategyName: params.strategyName,
        signalSummary: params.signalSummary,
        message: params.message,
        telegram: params.sendTelegram
          ? {
              enabled: true,
              botToken: params.channels.telegramBotToken,
              chatId: params.channels.telegramChatId,
            }
          : { enabled: false },
        webhook: params.sendWebhook
          ? {
              enabled: true,
              url: params.channels.webhookUrl,
              secret: params.channels.webhookSecret,
            }
          : { enabled: false },
        exchangeWebhook: params.sendExchange
          ? {
              enabled: true,
              presetId: params.channels.exchangeWebhook.presetId,
              url: params.channels.exchangeWebhook.webhookUrl,
              signalToken: params.channels.exchangeWebhook.signalToken,
              botId: params.channels.exchangeWebhook.botId,
              symbolOverride: params.channels.exchangeWebhook.symbolOverride,
              orderSize: params.channels.exchangeWebhook.orderSize,
              buyOrderType: params.channels.exchangeWebhook.buyOrderType,
              sellOrderType: params.channels.exchangeWebhook.sellOrderType,
              tslBuyOrderType: params.channels.exchangeWebhook.tslBuyOrderType ?? params.channels.exchangeWebhook.buyOrderType,
              tslSellOrderType: params.channels.exchangeWebhook.tslSellOrderType ?? params.channels.exchangeWebhook.sellOrderType,
              limitOffsetMode: params.channels.exchangeWebhook.limitOffsetMode ?? 'price',
              entryBuyLimitOffset: params.channels.exchangeWebhook.entryBuyLimitOffset ?? 0,
              entrySellLimitOffset: params.channels.exchangeWebhook.entrySellLimitOffset ?? 0,
              tslBuyLimitOffset: params.channels.exchangeWebhook.tslBuyLimitOffset ?? 0,
              tslSellLimitOffset: params.channels.exchangeWebhook.tslSellLimitOffset ?? 0,
              limitOffsetPct: params.channels.exchangeWebhook.limitOffsetPct,
              customTemplate: params.channels.exchangeWebhook.customTemplate,
            }
          : { enabled: false },
        exchangeTargets:
          params.sendExchange && Array.isArray(params.exchangeTargets) && params.exchangeTargets.length > 0
            ? params.exchangeTargets
            : undefined,
      }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      results?: {
        telegram?: { ok: boolean; error?: string };
        webhook?: { ok: boolean; status?: number; error?: string };
        exchange?: { ok: boolean; status?: number; error?: string; preset?: string };
      };
    };

    if (!res.ok) {
      return { error: json.error || `HTTP ${res.status}` };
    }
    return json.results ?? {};
  } catch {
    return { error: 'خطا در برقراری ارتباط با سرور ارسال هشدار.' };
  }
}

export function buildDefaultAlertMessage(pairLabel: string, price: number, condition: AlertCondition): string {
  const formatted = formatAssetPrice(price);
  if (condition === 'crossing_up') return `عبور ${pairLabel} به بالای $${formatted}`;
  if (condition === 'crossing_down') return `عبور ${pairLabel} به پایین $${formatted}`;
  return `برخورد قیمت ${pairLabel} به $${formatted}`;
}

// =========================================================================
// 24/7 Server-Side Background Alert Engine Sync API
// =========================================================================

export interface ServerAlertSyncResponse {
  ok: boolean;
  workerRunning?: boolean;
  pollIntervalSec?: number;
  alerts?: Array<{
    id: string;
    active: boolean;
    triggerCount: number;
    lastTriggeredAt?: number;
    lastTriggeredBarTime?: number;
    lastSignalSummary?: string;
    lastDeliverySummary?: string;
    lastCheckedAt?: number;
    lastEvalError?: string;
    hasExchange?: boolean;
    exchangePresetId?: string;
    exchangeTargets?: AlertExchangeTarget[];
    hasChartSnapshot?: boolean;
    exchangeOrderSize?: string;
    exchangeBuyOrderType?: string;
    exchangeSellOrderType?: string;
    exchangeTslBuyOrderType?: string;
    exchangeTslSellOrderType?: string;
    exchangeLimitOffsetMode?: LimitOffsetMode;
    exchangeEntryBuyLimitOffset?: number;
    exchangeEntrySellLimitOffset?: number;
    exchangeTslBuyLimitOffset?: number;
    exchangeTslSellLimitOffset?: number;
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
    pineBacktestSettings?: Partial<BacktestSettings>;
  }>;
  events?: ServerAlertEvent[];
  tradeHistory?: ClosedTradeRecord[];
  error?: string;
}

export async function syncCreateServerAlert(params: {
  ownerKey: string;
  alert: PriceAlert;
  channels: AlertChannelsConfig;
  currentPrice?: number | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/alerts/server', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        alert: params.alert,
        currentPrice: params.currentPrice ?? undefined,
        telegram: params.alert.channels.telegram
          ? {
              enabled: true,
              botToken: params.channels.telegramBotToken,
              chatId: params.channels.telegramChatId,
            }
          : { enabled: false },
        webhook: params.alert.channels.webhook
          ? {
              enabled: true,
              url: params.channels.webhookUrl,
              secret: params.channels.webhookSecret,
            }
          : { enabled: false },
        exchangeWebhook: params.alert.channels.exchange
          ? {
              enabled: true,
              presetId: params.channels.exchangeWebhook.presetId,
              url: params.channels.exchangeWebhook.webhookUrl,
              signalToken: params.channels.exchangeWebhook.signalToken,
              botId: params.channels.exchangeWebhook.botId,
              symbolOverride: params.channels.exchangeWebhook.symbolOverride,
              orderSize: params.channels.exchangeWebhook.orderSize,
              buyOrderType: params.channels.exchangeWebhook.buyOrderType,
              sellOrderType: params.channels.exchangeWebhook.sellOrderType,
              tslBuyOrderType: params.channels.exchangeWebhook.tslBuyOrderType ?? params.channels.exchangeWebhook.buyOrderType,
              tslSellOrderType: params.channels.exchangeWebhook.tslSellOrderType ?? params.channels.exchangeWebhook.sellOrderType,
              limitOffsetMode: params.channels.exchangeWebhook.limitOffsetMode ?? 'price',
              entryBuyLimitOffset: params.channels.exchangeWebhook.entryBuyLimitOffset ?? 0,
              entrySellLimitOffset: params.channels.exchangeWebhook.entrySellLimitOffset ?? 0,
              tslBuyLimitOffset: params.channels.exchangeWebhook.tslBuyLimitOffset ?? 0,
              tslSellLimitOffset: params.channels.exchangeWebhook.tslSellLimitOffset ?? 0,
              limitOffsetPct: params.channels.exchangeWebhook.limitOffsetPct,
              customTemplate: params.channels.exchangeWebhook.customTemplate,
              compoundEnabled: Boolean(params.alert.compoundEnabled ?? params.channels.exchangeWebhook.compoundEnabled),
              compoundReinvestPct: params.alert.compoundReinvestPct ?? params.channels.exchangeWebhook.compoundReinvestPct ?? 100,
            }
          : { enabled: false },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'عدم دسترسی به موتور سرور ۲۴/۷.' };
  }
}

export async function syncUpdateServerAlert(params: {
  ownerKey: string;
  alertId: string;
  active?: boolean;
  rearm?: boolean;
  resetCompound?: boolean;
  pineBacktestSettings?: Partial<BacktestSettings>;
  exchangeEnabled?: boolean;
  channels?: AlertChannelsConfig;
}): Promise<{ ok: boolean; hasExchange?: boolean; exchangePresetId?: string; error?: string }> {
  try {
    const payload: Record<string, unknown> = {};
    if (typeof params.active === 'boolean') payload.active = params.active;
    if (params.rearm) payload.rearm = true;
    if (params.resetCompound) payload.resetCompound = true;
    if (params.pineBacktestSettings) payload.pineBacktestSettings = params.pineBacktestSettings;
    if (typeof params.exchangeEnabled === 'boolean') {
      payload.exchangeEnabled = params.exchangeEnabled;
      if (params.exchangeEnabled && params.channels) {
        payload.exchangeWebhook = {
          presetId: params.channels.exchangeWebhook.presetId,
          url: params.channels.exchangeWebhook.webhookUrl,
          signalToken: params.channels.exchangeWebhook.signalToken,
          botId: params.channels.exchangeWebhook.botId,
          symbolOverride: params.channels.exchangeWebhook.symbolOverride,
          orderSize: params.channels.exchangeWebhook.orderSize,
          buyOrderType: params.channels.exchangeWebhook.buyOrderType,
          sellOrderType: params.channels.exchangeWebhook.sellOrderType,
          tslBuyOrderType: params.channels.exchangeWebhook.tslBuyOrderType ?? params.channels.exchangeWebhook.buyOrderType,
          tslSellOrderType: params.channels.exchangeWebhook.tslSellOrderType ?? params.channels.exchangeWebhook.sellOrderType,
          limitOffsetMode: params.channels.exchangeWebhook.limitOffsetMode ?? 'price',
          entryBuyLimitOffset: params.channels.exchangeWebhook.entryBuyLimitOffset ?? 0,
          entrySellLimitOffset: params.channels.exchangeWebhook.entrySellLimitOffset ?? 0,
          tslBuyLimitOffset: params.channels.exchangeWebhook.tslBuyLimitOffset ?? 0,
          tslSellLimitOffset: params.channels.exchangeWebhook.tslSellLimitOffset ?? 0,
          limitOffsetPct: params.channels.exchangeWebhook.limitOffsetPct,
          customTemplate: params.channels.exchangeWebhook.customTemplate,
          compoundEnabled: Boolean(params.channels.exchangeWebhook.compoundEnabled),
          compoundReinvestPct: params.channels.exchangeWebhook.compoundReinvestPct ?? 100,
        };
      }
    }
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      hasExchange?: boolean;
      exchangePresetId?: string;
      error?: string;
    };
    return {
      ok: res.ok && Boolean(json.ok),
      hasExchange: json.hasExchange,
      exchangePresetId: json.exchangePresetId,
      error: json.error,
    };
  } catch {
    return { ok: false };
  }
}

export async function syncDeleteServerAlert(params: {
  ownerKey: string;
  alertId: string;
}): Promise<{ ok: boolean }> {
  try {
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}`, {
      method: 'DELETE',
      headers: {
        'X-Alert-Owner-Key': params.ownerKey,
      },
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

export async function syncUpdateServerChannels(params: {
  ownerKey: string;
  channels: AlertChannelsConfig;
}): Promise<{ ok: boolean; updatedCount?: number; error?: string }> {
  try {
    const res = await fetch('/api/alerts/server/channels', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        telegramBotToken: params.channels.telegramBotToken,
        telegramChatId: params.channels.telegramChatId,
        webhookUrl: params.channels.webhookUrl,
        webhookSecret: params.channels.webhookSecret,
        exchangeWebhook: {
          presetId: params.channels.exchangeWebhook.presetId,
          url: params.channels.exchangeWebhook.webhookUrl,
          signalToken: params.channels.exchangeWebhook.signalToken,
          botId: params.channels.exchangeWebhook.botId,
          symbolOverride: params.channels.exchangeWebhook.symbolOverride,
          orderSize: params.channels.exchangeWebhook.orderSize,
          buyOrderType: params.channels.exchangeWebhook.buyOrderType,
          sellOrderType: params.channels.exchangeWebhook.sellOrderType,
          tslBuyOrderType: params.channels.exchangeWebhook.tslBuyOrderType ?? params.channels.exchangeWebhook.buyOrderType,
          tslSellOrderType: params.channels.exchangeWebhook.tslSellOrderType ?? params.channels.exchangeWebhook.sellOrderType,
          limitOffsetMode: params.channels.exchangeWebhook.limitOffsetMode ?? 'price',
          entryBuyLimitOffset: params.channels.exchangeWebhook.entryBuyLimitOffset ?? 0,
          entrySellLimitOffset: params.channels.exchangeWebhook.entrySellLimitOffset ?? 0,
          tslBuyLimitOffset: params.channels.exchangeWebhook.tslBuyLimitOffset ?? 0,
          tslSellLimitOffset: params.channels.exchangeWebhook.tslSellLimitOffset ?? 0,
          limitOffsetPct: params.channels.exchangeWebhook.limitOffsetPct,
          customTemplate: params.channels.exchangeWebhook.customTemplate,
          compoundEnabled: Boolean(params.channels.exchangeWebhook.compoundEnabled),
          compoundReinvestPct: params.channels.exchangeWebhook.compoundReinvestPct ?? 100,
        },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; updatedCount?: number; error?: string };
    return { ok: res.ok && Boolean(json.ok), updatedCount: json.updatedCount, error: json.error };
  } catch {
    return { ok: false };
  }
}

export async function syncFetchServerAlerts(params: {
  ownerKey: string;
  since?: number;
}): Promise<ServerAlertSyncResponse | null> {
  try {
    const qs = params.since ? `?since=${encodeURIComponent(String(params.since))}` : '';
    const res = await fetch(`/api/alerts/server${qs}`, {
      headers: {
        'X-Alert-Owner-Key': params.ownerKey,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerAlertSyncResponse;
  } catch {
    return null;
  }
}

export async function syncTestFireServerAlert(params: {
  ownerKey: string;
  alertId: string;
  action?: 'buy' | 'sell';
  executeLive?: boolean;
}): Promise<{ ok: boolean; summaryFa?: string; deliverySummary?: string; error?: string }> {
  try {
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}/test-fire`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        action: params.action ?? 'buy',
        executeLive: Boolean(params.executeLive),
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      summaryFa?: string;
      deliverySummary?: string;
      error?: string;
    };
    return {
      ok: res.ok && Boolean(json.ok),
      summaryFa: json.summaryFa,
      deliverySummary: json.deliverySummary,
      error: json.error || (!res.ok ? `HTTP ${res.status}` : undefined),
    };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای تست اجرای آلارم برقرار نشد.' };
  }
}

export async function syncRecordTradeHistory(params: {
  ownerKey: string;
  trade: ClosedTradeRecord;
}): Promise<{ ok: boolean }> {
  if (!params.ownerKey) return { ok: false };
  try {
    const res = await fetch('/api/alerts/server/trade-history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({ trade: params.trade }),
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

export async function syncClearTradeHistory(params: { ownerKey: string }): Promise<{ ok: boolean }> {
  if (!params.ownerKey) return { ok: false };
  try {
    const res = await fetch('/api/alerts/server/trade-history', {
      method: 'DELETE',
      headers: {
        'X-Alert-Owner-Key': params.ownerKey,
      },
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

export interface IsolatedAlertHistoryResponse {
  ok: boolean;
  alertId?: string;
  events: ServerAlertEvent[];
  trades: ClosedTradeRecord[];
  summary?: {
    eventsCount: number;
    tradesCount: number;
    totalSitePnlUsd: number;
    totalExchangePnlUsd: number;
    totalPnlDiffUsd: number;
  };
  error?: string;
}

export async function syncFetchAlertHistory(params: {
  ownerKey: string;
  alertId: string;
}): Promise<IsolatedAlertHistoryResponse> {
  if (!params.ownerKey || !params.alertId) {
    return { ok: false, events: [], trades: [], error: 'شناسه آلارم نامعتبر است.' };
  }
  try {
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}/history`, {
      headers: { 'X-Alert-Owner-Key': params.ownerKey },
    });
    const json = (await res.json().catch(() => ({}))) as Partial<IsolatedAlertHistoryResponse>;
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        events: [],
        trades: [],
        error: json.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      alertId: json.alertId,
      events: Array.isArray(json.events) ? json.events : [],
      trades: Array.isArray(json.trades) ? json.trades : [],
      summary: json.summary,
    };
  } catch {
    return { ok: false, events: [], trades: [], error: 'خطا در دریافت تاریخچه این آلارم.' };
  }
}

export async function syncClearAlertHistory(params: {
  ownerKey: string;
  alertId: string;
}): Promise<{ ok: boolean }> {
  if (!params.ownerKey || !params.alertId) return { ok: false };
  try {
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}/history`, {
      method: 'DELETE',
      headers: { 'X-Alert-Owner-Key': params.ownerKey },
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

export async function syncFetchAlertSnapshot(params: {
  ownerKey: string;
  alertId: string;
}): Promise<{ ok: boolean; chartSnapshot: TabFullLiveSnapshot | null; error?: string }> {
  if (!params.ownerKey || !params.alertId) {
    return { ok: false, chartSnapshot: null, error: 'شناسه آلارم نامعتبر است.' };
  }
  try {
    const res = await fetch(`/api/alerts/server/${encodeURIComponent(params.alertId)}/snapshot`, {
      headers: { 'X-Alert-Owner-Key': params.ownerKey },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      chartSnapshot?: TabFullLiveSnapshot | null;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, chartSnapshot: null, error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      chartSnapshot: json.chartSnapshot ?? null,
    };
  } catch {
    return { ok: false, chartSnapshot: null, error: 'خطا در بازیابی تنظیمات چارت آلارم.' };
  }
}

