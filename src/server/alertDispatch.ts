import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type { Express, Request } from 'express';
import {
  clampLimitOffsetPct,
  getExchangeWebhookPreset,
  inferTradeActionFromSignal,
  isDeprecatedExchangeDefaultUrl,
  isValidExchangePresetId,
  normalizeExchangeOrderType,
  renderExchangeWebhookPayload,
  resolveExchangeOrderExecution,
  type ExchangeOrderType,
  type ExchangeWebhookPresetId,
  type LimitOffsetMode,
} from '../lib/exchangeWebhooks.ts';
import { getApiBaseUrl, getApiSecret } from './apiRegistry.ts';
import { executeLBankOrder, readAlertOwnerHash } from './lbankApi.ts';
import { executeMexcOrder } from './mexcApi.ts';
import { executeTabdealOrder } from './tabdealApi.ts';
import { executeBingxOrder } from './bingxApi.ts';
import { executeHyperliquidOrder } from './hyperliquidApi.ts';
import {
  getDecryptedExchangeProfile,
  getDefaultExchangeProfileMeta,
  isValidDirectExchangeId,
  type DirectExchangeId,
} from './exchangeProfilesStore.ts';

export const TELEGRAM_TOKEN_REGEX = /^\d{6,15}:[A-Za-z0-9_-]{20,80}$/;
export const TELEGRAM_CHAT_ID_REGEX = /^-?\d{4,20}$|^@[a-zA-Z0-9_]{4,40}$/;

const DISPATCH_WINDOW_MS = 60_000;
const DISPATCH_MAX_PER_MIN = 25;
const dispatchRateBuckets = new Map<string, number[]>();

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = dispatchRateBuckets.get(ip) ?? [];
  const fresh = prev.filter((ts) => now - ts < DISPATCH_WINDOW_MS);
  if (fresh.length >= DISPATCH_MAX_PER_MIN) {
    dispatchRateBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  dispatchRateBuckets.set(ip, fresh);
  return true;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (net.isIPv4(ip)) {
    return isPrivateIpv4(ip);
  }
  if (net.isIPv6(ip)) {
    if (ip === '::1' || ip === '::') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // Link-local
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
    }
    return false;
  }
  return true;
}

export async function validatePublicWebhookUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'آدرس وبهوک معتبر نیست.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'آدرس وبهوک باید با https:// یا http:// شروع شود.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'استفاده از نام کاربری/رمز عبور داخل آدرس وبهوک مجاز نیست.' };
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
    return { ok: false, error: 'ارسال وبهوک به آدرس‌های داخلی یا لوکال مجاز نیست.' };
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, error: 'ارسال وبهوک به IP خصوصی یا داخلی مجاز نیست.' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      return { ok: false, error: 'دامنه وبهوک قابل شناسایی نیست.' };
    }
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        return { ok: false, error: 'دامنه وبهوک به آدرس شبکه داخلی اشاره دارد و مسدود شد.' };
      }
    }
  } catch {
    return { ok: false, error: 'خطا در بررسی DNS دامنه وبهوک.' };
  }

  return { ok: true, url: parsed };
}

function formatConditionFa(condition: string): string {
  if (condition === 'crossing_up') return 'عبور قیمت به بالا (▲)';
  if (condition === 'crossing_down') return 'عبور قیمت به پایین (▼)';
  return 'برخورد قیمت (◆)';
}

function formatKindHeaderFa(
  kind: 'price' | 'oscillator' | 'pine' | 'volume',
  isTest: boolean,
  fromServer: boolean
): string {
  const srvTag = fromServer ? ' [سرور ۲۴/۷]' : '';
  if (isTest) return `🔔 تست هشدار ETHLab${srvTag}`;
  if (kind === 'pine') return `⚡ سیگنال پاین‌اسکریپت ETHLab${srvTag}`;
  if (kind === 'oscillator') return `📊 هشدار اسیلاتور ETHLab${srvTag}`;
  if (kind === 'volume') return `📉 هشدار حجم معاملات ETHLab${srvTag}`;
  return `🚨 هشدار قیمت ETHLab${srvTag}`;
}

export function formatNumberClean(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (val >= 1000) return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (val >= 1) return val.toLocaleString('en-US', { maximumFractionDigits: 4 });
  if (val >= 0.001) return val.toFixed(6);
  return val.toFixed(10).replace(/0+$/, '');
}

export interface AlertDeliveryInput {
  ownerHash?: string;
  isTest?: boolean;
  fromServerWorker?: boolean;
  kind?: 'price' | 'oscillator' | 'pine' | 'volume';
  pairLabel: string;
  pairId: string;
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol?: string;
  chainId?: string;
  pairAddress?: string;
  timeframe?: string;
  condition?: 'crossing' | 'crossing_up' | 'crossing_down';
  targetPrice: number;
  triggeredPrice: number;
  signalAction?: 'buy' | 'sell';
  isExit?: boolean;
  exitReason?: string;
  closedDirection?: 'long' | 'short';
  isIntrabarExit?: boolean;
  strategyName?: string;
  signalSummary?: string;
  message?: string;
  telegram?: {
    enabled?: boolean;
    botToken?: string;
    chatId?: string;
  };
  webhook?: {
    enabled?: boolean;
    url?: string;
    secret?: string;
  };
  exchangeWebhook?: {
    enabled?: boolean;
    presetId?: ExchangeWebhookPresetId;
    url?: string;
    signalToken?: string;
    botId?: string;
    symbolOverride?: string;
    orderSize?: string;
    buyOrderType?: ExchangeOrderType;
    sellOrderType?: ExchangeOrderType;
    tslBuyOrderType?: ExchangeOrderType;
    tslSellOrderType?: ExchangeOrderType;
    limitOffsetMode?: LimitOffsetMode;
    entryBuyLimitOffset?: number;
    entrySellLimitOffset?: number;
    tslBuyLimitOffset?: number;
    tslSellLimitOffset?: number;
    limitOffsetPct?: number;
    customTemplate?: string;
  };
  exchangeTargets?: AlertExchangeTargetInput[];
}

export interface AlertExchangeTargetInput {
  profileId: string;
  exchange: DirectExchangeId;
  label: string;
  orderSize?: string;
  symbolOverride?: string;
}

export interface AlertExchangeDeliveryItem {
  profileId?: string;
  profileName?: string;
  exchange: string;
  ok: boolean;
  status?: number;
  error?: string;
  preset?: string;
  summaryFa?: string;
  orderId?: string;
  executedPrice?: number;
  filledQty?: number;
  notionalUsd?: number;
  marginUsd?: number;
  leverage?: number;
  realizedPnlUsd?: number;
  feeUsd?: number;
  priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
  marketMode?: 'spot' | 'futures';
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

export interface AlertDeliveryResult {
  telegram?: { ok: boolean; error?: string };
  webhook?: { ok: boolean; status?: number; error?: string };
  exchange?: {
    ok: boolean;
    status?: number;
    error?: string;
    preset?: string;
    summaryFa?: string;
    profileId?: string;
    profileName?: string;
    orderId?: string;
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
  };
  exchangeResults?: AlertExchangeDeliveryItem[];
}

/**
 * Shared hardened delivery engine used by both /api/alerts/dispatch and the 24/7 server background alert worker.
 */
export async function deliverAlertNotifications(input: AlertDeliveryInput): Promise<AlertDeliveryResult> {
  const isTest = Boolean(input.isTest);
  const fromServer = Boolean(input.fromServerWorker);
  const kind = input.kind === 'oscillator' || input.kind === 'pine' ? input.kind : 'price';
  const pairLabel = String(input.pairLabel || 'ETH/USDT').trim().slice(0, 64);
  const pairId = String(input.pairId || pairLabel).trim().slice(0, 140);
  const marketType =
    input.marketType === 'dex'
      ? 'dex'
      : input.marketType === 'forex'
        ? 'forex'
        : input.marketType === 'mexc_futures'
          ? 'mexc_futures'
          : input.marketType === 'tabdeal_futures'
            ? 'tabdeal_futures'
            : input.marketType === 'hyperliquid_futures'
              ? 'hyperliquid_futures'
              : 'cex';
  const chainId = typeof input.chainId === 'string' ? input.chainId.trim().slice(0, 32) : undefined;
  const pairAddress = typeof input.pairAddress === 'string' ? input.pairAddress.trim().slice(0, 128) : undefined;
  const timeframe = typeof input.timeframe === 'string' ? input.timeframe.trim().slice(0, 12) : undefined;
  const condition =
    input.condition === 'crossing_up' || input.condition === 'crossing_down' ? input.condition : 'crossing';
  const targetPrice = Number.isFinite(input.targetPrice) && input.targetPrice > 0 ? input.targetPrice : 0;
  const safeTriggeredPrice =
    Number.isFinite(input.triggeredPrice) && input.triggeredPrice > 0 ? input.triggeredPrice : targetPrice;
  const signalSummary = String(input.signalSummary || '').trim().slice(0, 260);
  const customMsg = String(input.message || '').trim().slice(0, 480);
  const triggeredAtIso = new Date().toISOString();

  const results: AlertDeliveryResult = {};
  const tasks: Promise<void>[] = [];

  // 1. Telegram Bot API delivery
  if (input.telegram?.enabled) {
    tasks.push(
      (async () => {
        const userToken = typeof input.telegram?.botToken === 'string' ? input.telegram.botToken.trim() : '';
        const envToken = getApiSecret('telegram');
        const token = userToken || envToken;
        const chatId = typeof input.telegram?.chatId === 'string' ? input.telegram.chatId.trim() : '';

        if (!token || !TELEGRAM_TOKEN_REGEX.test(token)) {
          results.telegram = { ok: false, error: 'فرمت توکن ربات تلگرام معتبر نیست.' };
          return;
        }
        if (!chatId || !TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
          results.telegram = { ok: false, error: 'شناسه چت (Chat ID) تلگرام معتبر نیست.' };
          return;
        }

        const lines = [
          formatKindHeaderFa(kind, isTest, fromServer),
          `جفت‌ارز: ${pairLabel}${timeframe ? ` (${timeframe})` : ''}`,
        ];
        if (kind === 'price') {
          lines.push(`شرط: ${formatConditionFa(condition)}`);
          lines.push(`قیمت هدف: $${formatNumberClean(targetPrice)}`);
          lines.push(`قیمت لحظه‌ای: $${formatNumberClean(safeTriggeredPrice)}`);
        } else {
          if (signalSummary) lines.push(`سیگنال: ${signalSummary}`);
          if (safeTriggeredPrice > 0) {
            if (kind === 'pine' && input.isExit) {
              const reasonLabel = input.exitReason ? ` (${input.exitReason})` : '';
              lines.push(`قیمت خروج${reasonLabel}: $${formatNumberClean(safeTriggeredPrice)}`);
            } else if (kind === 'pine') {
              lines.push(`قیمت ورود معامله: $${formatNumberClean(safeTriggeredPrice)}`);
            } else {
              lines.push(`قیمت کندل: $${formatNumberClean(safeTriggeredPrice)}`);
            }
          }
          if (kind === 'pine' && input.isIntrabarExit) {
            lines.push('اجرا: لحظه‌ای در حین کندل (Real-time)');
          }
        }
        if (customMsg) {
          lines.push(`پیام: ${customMsg}`);
        }
        if (marketType === 'dex' && chainId) {
          lines.push(`شبکه: ${chainId}`);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const tgBase = getApiBaseUrl('telegram');
          const tgRes = await fetch(`${tgBase}/bot${encodeURIComponent(token)}/sendMessage`, {
            method: 'POST',
            signal: controller.signal,
            redirect: 'manual',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: lines.join('\n'),
              disable_web_page_preview: true,
            }),
          });
          const tgJson = (await tgRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
          if (tgRes.ok && tgJson.ok) {
            results.telegram = { ok: true };
          } else {
            results.telegram = {
              ok: false,
              error: tgJson.description || `خطای تلگرام (HTTP ${tgRes.status})`,
            };
          }
        } catch {
          results.telegram = { ok: false, error: 'عدم دسترسی به سرور تلگرام (Timeout).' };
        } finally {
          clearTimeout(timer);
        }
      })()
    );
  }

  // 2. Webhook delivery (with strict public-host DNS/IP SSRF protection)
  if (input.webhook?.enabled) {
    tasks.push(
      (async () => {
        const rawUrl = typeof input.webhook?.url === 'string' ? input.webhook.url.trim() : '';
        if (!rawUrl) {
          results.webhook = { ok: false, error: 'آدرس وبهوک وارد نشده است.' };
          return;
        }
        const validation = await validatePublicWebhookUrl(rawUrl);
        if (!validation.ok) {
          results.webhook = { ok: false, error: validation.error };
          return;
        }

        const summaryLine =
          kind === 'price'
            ? `${isTest ? '[تست] ' : ''}هشدار قیمت ${pairLabel} · هدف $${formatNumberClean(targetPrice)} · لحظه‌ای $${formatNumberClean(safeTriggeredPrice)}${customMsg ? ` — ${customMsg}` : ''}`
            : `${isTest ? '[تست] ' : ''}${kind === 'pine' ? 'سیگنال پاین' : 'هشدار اسیلاتور'} ${pairLabel}${timeframe ? ` (${timeframe})` : ''} · ${signalSummary || customMsg} · قیمت $${formatNumberClean(safeTriggeredPrice)}`;

        const payloadObj: Record<string, unknown> = {
          event: isTest ? 'alert_test' : kind === 'price' ? 'price_alert' : `${kind}_alert`,
          kind,
          fromServer,
          isTest,
          pair: pairLabel,
          pairId,
          marketType,
          timeframe: timeframe ?? null,
          chainId: chainId ?? null,
          pairAddress: pairAddress ?? null,
          condition,
          targetPrice: targetPrice || null,
          triggeredPrice: safeTriggeredPrice,
          signalAction: input.signalAction ?? null,
          isExit: Boolean(input.isExit),
          exitReason: input.exitReason ?? null,
          closedDirection: input.closedDirection ?? null,
          realtimeIntrabar: Boolean(input.isIntrabarExit),
          signalSummary: signalSummary || null,
          message: customMsg || summaryLine,
          triggeredAt: triggeredAtIso,
        };

        // Discord & Slack compatible content field
        const hostLower = validation.url.hostname.toLowerCase();
        if (hostLower.includes('discord.com') || hostLower.includes('discordapp.com')) {
          payloadObj.content = summaryLine;
        } else if (hostLower.includes('hooks.slack.com')) {
          payloadObj.text = summaryLine;
        }

        const payloadStr = JSON.stringify(payloadObj);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'ETHLab-AlertEngine/2.0',
        };

        const secret = typeof input.webhook?.secret === 'string' ? input.webhook.secret.trim().slice(0, 256) : '';
        if (secret) {
          const sig = crypto.createHmac('sha256', secret).update(payloadStr).digest('hex');
          headers['X-ETHLab-Signature'] = `sha256=${sig}`;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const whRes = await fetch(validation.url.toString(), {
            method: 'POST',
            signal: controller.signal,
            redirect: 'manual',
            headers,
            body: payloadStr,
          });
          if (whRes.status >= 200 && whRes.status < 300) {
            results.webhook = { ok: true, status: whRes.status };
          } else {
            results.webhook = {
              ok: false,
              status: whRes.status,
              error: `سرور وبهوک کد HTTP ${whRes.status} برگرداند.`,
            };
          }
        } catch {
          results.webhook = { ok: false, error: 'خطا در اتصال به آدرس وبهوک.' };
        } finally {
          clearTimeout(timer);
        }
      })()
    );
  }

  // 3. Exchange Signal Bot Webhook OR Simultaneous Multi-API Direct Dispatch
  const multiTargets = Array.isArray(input.exchangeTargets)
    ? input.exchangeTargets.filter((t) => t && typeof t.profileId === 'string' && isValidDirectExchangeId(t.exchange)).slice(0, 10)
    : [];

  if (input.exchangeWebhook?.enabled && multiTargets.length > 0) {
    tasks.push(
      (async () => {
        const ex = input.exchangeWebhook!;
        const resolvedAction =
          input.signalAction === 'buy' || input.signalAction === 'sell'
            ? input.signalAction
            : inferTradeActionFromSignal({
                kind,
                condition,
                signalSummary,
              });
        const resolvedExec = resolveExchangeOrderExecution(ex, resolvedAction, Boolean(input.isExit));

        const targetOutcomes = await Promise.all(
          multiTargets.map(async (target): Promise<AlertExchangeDeliveryItem> => {
            const preset = getExchangeWebhookPreset(target.exchange);
            const prof = input.ownerHash
              ? getDecryptedExchangeProfile(input.ownerHash, target.profileId)
              : null;
            if (!prof) {
              return {
                profileId: target.profileId,
                profileName: target.label || preset.shortName,
                exchange: target.exchange,
                preset: preset.shortName,
                ok: false,
                error: `پروفایل API «${target.label || target.profileId}» یافت نشد یا حذف شده است.`,
              };
            }

            const baseOrderInput = {
              ownerHash: input.ownerHash,
              isTest,
              pairLabel,
              symbol: input.symbol,
              symbolOverride: target.symbolOverride || ex.symbolOverride,
              action: resolvedAction,
              orderType: resolvedExec.orderType,
              price: safeTriggeredPrice,
              limitOffsetPct: clampLimitOffsetPct(ex.limitOffsetPct ?? 0),
              signedLimitOffset: resolvedExec.signedOffset,
              limitOffsetMode: resolvedExec.offsetMode,
              orderSize: target.orderSize || ex.orderSize,
              isExit: Boolean(input.isExit),
              closedDirection: input.closedDirection,
            };

            let execRes;
            if (prof.exchange === 'mexc') {
              execRes = await executeMexcOrder({
                ...baseOrderInput,
                credentialOverride: {
                  apiKey: prof.apiKey,
                  apiSecret: prof.apiSecret,
                  marketMode: prof.marketMode,
                  orderSizeUnit: prof.orderSizeUnit,
                  leverage: prof.leverage,
                  marginMode: prof.marginMode,
                },
              });
            } else if (prof.exchange === 'tabdeal') {
              execRes = await executeTabdealOrder({
                ...baseOrderInput,
                credentialOverride: {
                  apiKey: prof.apiKey,
                  apiSecret: prof.apiSecret,
                  orderSizeUnit: prof.orderSizeUnit,
                  leverage: prof.leverage,
                  marginMode: prof.marginMode,
                },
              });
            } else if (prof.exchange === 'bingx') {
              execRes = await executeBingxOrder({
                ...baseOrderInput,
                credentialOverride: {
                  apiKey: prof.apiKey,
                  apiSecret: prof.apiSecret,
                  orderSizeUnit: prof.orderSizeUnit,
                  leverage: prof.leverage,
                  marginMode: prof.marginMode,
                },
              });
            } else if (prof.exchange === 'hyperliquid') {
              execRes = await executeHyperliquidOrder({
                ...baseOrderInput,
                credentialOverride: {
                  accountAddress: prof.accountAddress,
                  apiPrivateKeyHex: prof.apiPrivateKeyHex,
                  orderSizeUnit: prof.orderSizeUnit,
                  leverage: prof.leverage,
                  marginMode: prof.marginMode,
                },
              });
            } else {
              execRes = await executeLBankOrder({
                ...baseOrderInput,
                credentialOverride: {
                  apiKey: prof.apiKey,
                  apiSecret: prof.apiSecret,
                  marketMode: prof.marketMode,
                  orderSizeUnit: prof.orderSizeUnit,
                  leverage: prof.leverage,
                  marginMode: prof.marginMode,
                },
              });
            }

            return {
              profileId: prof.id,
              profileName: prof.label,
              exchange: prof.exchange,
              preset: preset.shortName,
              marketMode: prof.marketMode,
              ok: execRes.ok,
              status: execRes.status,
              summaryFa: execRes.summaryFa,
              error: execRes.error,
              orderId: execRes.orderId,
              executedPrice: execRes.executedPrice,
              filledQty: execRes.filledQty,
              notionalUsd: execRes.notionalUsd,
              marginUsd: execRes.marginUsd,
              leverage: execRes.leverage ?? prof.leverage,
              realizedPnlUsd: execRes.realizedPnlUsd,
              feeUsd: execRes.feeUsd,
              priceSource: execRes.priceSource,
              reversedClose: execRes.reversedClose,
            };
          })
        );

        results.exchangeResults = targetOutcomes;
        const okCount = targetOutcomes.filter((r) => r.ok).length;
        const firstPrimary = targetOutcomes.find((r) => r.ok) ?? targetOutcomes[0];
        const summaryParts = targetOutcomes.map((r) =>
          r.ok
            ? `${r.profileName || r.preset} ✓`
            : `${r.profileName || r.preset} ✕${r.error ? ` (${r.error.slice(0, 60)})` : ''}`
        );
        results.exchange = {
          ok: okCount > 0,
          status: firstPrimary?.status,
          preset: `${okCount}/${targetOutcomes.length} API`,
          profileId: firstPrimary?.profileId,
          profileName: firstPrimary?.profileName,
          summaryFa: summaryParts.join(' · '),
          error: okCount === 0 ? summaryParts.join(' · ') : undefined,
          orderId: firstPrimary?.orderId,
          executedPrice: firstPrimary?.executedPrice,
          filledQty: firstPrimary?.filledQty,
          notionalUsd: firstPrimary?.notionalUsd,
          marginUsd: firstPrimary?.marginUsd,
          leverage: firstPrimary?.leverage,
          realizedPnlUsd: firstPrimary?.realizedPnlUsd,
          feeUsd: firstPrimary?.feeUsd,
          priceSource: firstPrimary?.priceSource,
          reversedClose: firstPrimary?.reversedClose,
        };
      })()
    );
  } else if (input.exchangeWebhook?.enabled) {
    tasks.push(
      (async () => {
        const ex = input.exchangeWebhook!;
        const presetId: ExchangeWebhookPresetId =
          typeof ex.presetId === 'string' && isValidExchangePresetId(ex.presetId) ? ex.presetId : 'okx';
        const preset = getExchangeWebhookPreset(presetId);

        const resolvedAction =
          input.signalAction === 'buy' || input.signalAction === 'sell'
            ? input.signalAction
            : inferTradeActionFromSignal({
                kind,
                condition,
                signalSummary,
              });

        // Direct Exchange API execution (LBank / MEXC / Tabdeal / BingX / Hyperliquid) — no Webhook URL or 3Commas needed
        if (
          presetId === 'lbank' ||
          presetId === 'mexc' ||
          presetId === 'tabdeal' ||
          presetId === 'bingx' ||
          presetId === 'hyperliquid'
        ) {
          const resolvedExec = resolveExchangeOrderExecution(ex, resolvedAction, Boolean(input.isExit));
          const execFn =
            presetId === 'mexc'
              ? executeMexcOrder
              : presetId === 'tabdeal'
                ? executeTabdealOrder
                : presetId === 'bingx'
                  ? executeBingxOrder
                  : presetId === 'hyperliquid'
                    ? executeHyperliquidOrder
                    : executeLBankOrder;
          const defaultMeta = input.ownerHash
            ? getDefaultExchangeProfileMeta(input.ownerHash, presetId)
            : null;
          const execRes = await execFn({
            ownerHash: input.ownerHash,
            isTest,
            pairLabel,
            symbol: input.symbol,
            symbolOverride: ex.symbolOverride,
            action: resolvedAction,
            orderType: resolvedExec.orderType,
            price: safeTriggeredPrice,
            limitOffsetPct: clampLimitOffsetPct(ex.limitOffsetPct ?? 0),
            signedLimitOffset: resolvedExec.signedOffset,
            limitOffsetMode: resolvedExec.offsetMode,
            orderSize: ex.orderSize,
            isExit: Boolean(input.isExit),
            closedDirection: input.closedDirection,
          });
          results.exchange = {
            ok: execRes.ok,
            status: execRes.status,
            preset: preset.shortName,
            profileId: defaultMeta?.id,
            profileName: defaultMeta?.label || preset.shortName,
            summaryFa: execRes.summaryFa,
            error: execRes.error,
            orderId: execRes.orderId,
            executedPrice: execRes.executedPrice,
            filledQty: execRes.filledQty,
            notionalUsd: execRes.notionalUsd,
            marginUsd: execRes.marginUsd,
            leverage: execRes.leverage,
            realizedPnlUsd: execRes.realizedPnlUsd,
            feeUsd: execRes.feeUsd,
            priceSource: execRes.priceSource,
            reversedClose: execRes.reversedClose,
          };
          return;
        }

        const rawUrl = typeof ex.url === 'string' ? ex.url.trim() : '';

        if (!rawUrl || isDeprecatedExchangeDefaultUrl(rawUrl)) {
          results.exchange = {
            ok: false,
            preset: preset.shortName,
            error:
              presetId === 'bybit'
                ? 'آدرس عمومی بای‌بیت معتبر نیست؛ لطفاً در Bybit از مسیر Derivatives > Tools > Webhook Signal Trading > Create Now لینک Webhook اختصاصی اکانت خودتان را کپی و اینجا وارد کنید.'
                : presetId === 'bitget'
                  ? 'آدرس عمومی بیت‌گت معتبر نیست؛ لطفاً لینک Webhook اختصاصی ساخته‌شده در بخش Signal Bot اکانت Bitget خود را وارد کنید.'
                  : `آدرس Webhook API صرافی ${preset.shortName} وارد نشده است.`,
          };
          return;
        }

        const validation = await validatePublicWebhookUrl(rawUrl);
        if (!validation.ok) {
          results.exchange = { ok: false, preset: preset.shortName, error: validation.error };
          return;
        }

        const rendered = renderExchangeWebhookPayload(presetId, ex.customTemplate, {
          action: resolvedAction,
          pairLabel,
          symbol: input.symbol,
          symbolOverride: ex.symbolOverride,
          price: safeTriggeredPrice,
          timeframe,
          strategyName: input.strategyName || (kind === 'pine' ? 'ETHLab Pine' : `ETHLab ${kind}`),
          signalToken: ex.signalToken,
          botId: ex.botId,
          orderSize: ex.orderSize,
          buyOrderType: normalizeExchangeOrderType(ex.buyOrderType),
          sellOrderType: normalizeExchangeOrderType(ex.sellOrderType),
          tslBuyOrderType: ex.tslBuyOrderType !== undefined ? normalizeExchangeOrderType(ex.tslBuyOrderType) : undefined,
          tslSellOrderType: ex.tslSellOrderType !== undefined ? normalizeExchangeOrderType(ex.tslSellOrderType) : undefined,
          limitOffsetMode: ex.limitOffsetMode,
          entryBuyLimitOffset: ex.entryBuyLimitOffset,
          entrySellLimitOffset: ex.entrySellLimitOffset,
          tslBuyLimitOffset: ex.tslBuyLimitOffset,
          tslSellLimitOffset: ex.tslSellLimitOffset,
          limitOffsetPct: clampLimitOffsetPct(ex.limitOffsetPct ?? 0),
          message: customMsg || signalSummary,
          timestampIso: triggeredAtIso,
          isExit: Boolean(input.isExit),
          closedDirection: input.closedDirection,
        });

        if (!rendered.ok) {
          results.exchange = { ok: false, preset: preset.shortName, error: rendered.error };
          return;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        try {
          const exRes = await fetch(validation.url.toString(), {
            method: 'POST',
            signal: controller.signal,
            redirect: 'manual',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'ETHLab-ExchangeSignal/2.0',
            },
            body: rendered.payloadStr,
          });
          const rawBody = (await exRes.text().catch(() => '')).trim();
          const contentType = (exRes.headers.get('content-type') || '').toLowerCase();

          if (exRes.status >= 200 && exRes.status < 300) {
            // Inspect HTTP 200 response body — many exchanges & signal bots return HTTP 200 with JSON error payloads or HTML pages
            const bodyLower = rawBody.toLowerCase();
            if (
              contentType.includes('text/html') ||
              bodyLower.startsWith('<!doctype') ||
              bodyLower.startsWith('<html')
            ) {
              results.exchange = {
                ok: false,
                status: exRes.status,
                preset: preset.shortName,
                error: `آدرس Webhook کد HTTP ${exRes.status} اما صفحه HTML برگرداند (نشانی Webhook اشتباه است و سفارشی ثبت نشد).`,
              };
              return;
            }

            if (rawBody.startsWith('{') || rawBody.startsWith('[')) {
              try {
                const parsed = JSON.parse(rawBody) as Record<string, unknown>;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  const rawCode = parsed.code ?? parsed.retCode ?? parsed.errCode ?? parsed.errorCode;
                  const codeStr = rawCode !== undefined && rawCode !== null ? String(rawCode).trim() : '';
                  const isErrorCode =
                    codeStr !== '' &&
                    codeStr !== '0' &&
                    codeStr !== '200' &&
                    codeStr !== '00000' &&
                    codeStr.toLowerCase() !== 'ok' &&
                    codeStr.toLowerCase() !== 'success';
                  const statusStr = typeof parsed.status === 'string' ? parsed.status.toLowerCase().trim() : '';
                  const isExplicitFailure =
                    parsed.success === false ||
                    parsed.ok === false ||
                    parsed.result === false ||
                    statusStr === 'error' ||
                    statusStr === 'failed' ||
                    statusStr === 'fail' ||
                    (typeof parsed.error === 'string' && parsed.error.trim().length > 0) ||
                    isErrorCode;

                  if (isExplicitFailure) {
                    const detail = String(
                      parsed.msg ||
                        parsed.message ||
                        parsed.retMsg ||
                        parsed.error ||
                        parsed.errMsg ||
                        rawBody.slice(0, 140)
                    ).trim();
                    results.exchange = {
                      ok: false,
                      status: exRes.status,
                      preset: preset.shortName,
                      error: `صرافی ${preset.shortName} با وجود کد HTTP ${exRes.status} سفارش را رد کرد${codeStr ? ` (کد ${codeStr})` : ''}: ${detail}`,
                    };
                    return;
                  }
                }
              } catch {
                // Non-JSON text body with 2xx status — allow and report snippet
              }
            }

            const snippet = rawBody ? ` — پاسخ: ${rawBody.slice(0, 120)}` : '';
            results.exchange = {
              ok: true,
              status: exRes.status,
              preset: preset.shortName,
              summaryFa: `سیگنال به ${preset.shortName} ارسال و پذیرفته شد (HTTP ${exRes.status})${snippet}`,
            };
          } else {
            const snippet = rawBody.slice(0, 140);
            const isPersonalUrlExchange = presetId === 'bybit' || presetId === 'bitget';
            const errorMsg =
              exRes.status === 404 && isPersonalUrlExchange
                ? `صرافی ${preset.shortName} کد HTTP 404 برگرداند — آدرس Webhook واردشده اشتباه، ناقص یا در پنل ${preset.shortName} حذف شده است. لینک کامل اختصاصی را دوباره از بخش Webhook Signal Trading کپی کنید.`
                : snippet
                  ? `صرافی ${preset.shortName} کد HTTP ${exRes.status} برگرداند: ${snippet}`
                  : `صرافی ${preset.shortName} کد HTTP ${exRes.status} برگرداند.`;
            results.exchange = {
              ok: false,
              status: exRes.status,
              preset: preset.shortName,
              error: errorMsg,
            };
          }
        } catch {
          results.exchange = {
            ok: false,
            preset: preset.shortName,
            error: `خطا در اتصال به آدرس وبهوک صرافی ${preset.shortName}.`,
          };
        } finally {
          clearTimeout(timer);
        }
      })()
    );
  }

  await Promise.all(tasks);
  return results;
}

export function registerAlertRoutes(app: Express): void {
  app.get('/api/alerts/config', (_req, res) => {
    const serverToken = getApiSecret('telegram');
    res.json({
      serverTelegramConfigured: TELEGRAM_TOKEN_REGEX.test(serverToken),
      backgroundWorkerEnabled: true,
      pollIntervalSec: 3,
    });
  });

  app.post('/api/alerts/dispatch', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'تعداد درخواست‌های ارسال هشدار بیش از حد مجاز است. لطفاً کمی صبر کنید.' });
      return;
    }

    const body = (req.body || {}) as Partial<AlertDeliveryInput>;
    const kind =
      body.kind === 'oscillator' || body.kind === 'pine' || body.kind === 'volume'
        ? body.kind
        : 'price';
    const targetPrice = Number(body.targetPrice ?? 0);

    if (kind === 'price' && (!Number.isFinite(targetPrice) || targetPrice <= 0)) {
      res.status(400).json({ error: 'قیمت هدف هشدار معتبر نیست.' });
      return;
    }

    const ownerHash = readAlertOwnerHash(req) || undefined;
    const results = await deliverAlertNotifications({
      ownerHash,
      isTest: Boolean(body.isTest),
      kind,
      pairLabel: String(body.pairLabel || 'ETH/USDT'),
      pairId: String(body.pairId || body.pairLabel || 'cex:ETHUSDT'),
      marketType:
        body.marketType === 'dex'
          ? 'dex'
          : body.marketType === 'forex'
            ? 'forex'
            : body.marketType === 'mexc_futures'
              ? 'mexc_futures'
              : body.marketType === 'tabdeal_futures'
                ? 'tabdeal_futures'
                : body.marketType === 'hyperliquid_futures'
                  ? 'hyperliquid_futures'
                  : 'cex',
      symbol: body.symbol,
      chainId: body.chainId,
      pairAddress: body.pairAddress,
      timeframe: body.timeframe,
      condition: body.condition,
      targetPrice,
      triggeredPrice: Number(body.triggeredPrice ?? targetPrice),
      signalAction: body.signalAction,
      isExit: Boolean(body.isExit),
      exitReason: typeof body.exitReason === 'string' ? body.exitReason.slice(0, 64) : undefined,
      closedDirection:
        body.closedDirection === 'long' || body.closedDirection === 'short' ? body.closedDirection : undefined,
      isIntrabarExit: Boolean(body.isIntrabarExit),
      strategyName: body.strategyName,
      signalSummary: body.signalSummary,
      message: body.message,
      telegram: body.telegram,
      webhook: body.webhook,
      exchangeWebhook: body.exchangeWebhook,
      exchangeTargets: Array.isArray(body.exchangeTargets) ? body.exchangeTargets : undefined,
    });

    res.json({ ok: true, results });
  });
}
