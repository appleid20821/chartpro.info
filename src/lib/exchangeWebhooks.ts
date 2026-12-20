export type ExchangeWebhookPresetId =
  | 'lbank'
  | 'okx'
  | 'bybit'
  | 'bitget'
  | 'mexc'
  | 'tabdeal'
  | 'bingx'
  | 'hyperliquid'
  | 'pionex_bingx'
  | 'threecommas'
  | 'custom';

export type ExchangeOrderType = 'market' | 'limit';
export type LimitOffsetMode = 'pct' | 'price';

export interface ExchangeWebhookConfig {
  enabled: boolean;
  presetId: ExchangeWebhookPresetId;
  webhookUrl: string;
  signalToken: string;
  botId: string;
  symbolOverride: string;
  orderSize: string;
  buyOrderType: ExchangeOrderType;
  sellOrderType: ExchangeOrderType;
  tslBuyOrderType?: ExchangeOrderType;
  tslSellOrderType?: ExchangeOrderType;
  limitOffsetMode?: LimitOffsetMode;
  entryBuyLimitOffset?: number;
  entrySellLimitOffset?: number;
  tslBuyLimitOffset?: number;
  tslSellLimitOffset?: number;
  limitOffsetPct: number;
  customTemplate: string;
  compoundEnabled?: boolean;
  compoundReinvestPct?: number;
}

export interface ExchangeWebhookPreset {
  id: ExchangeWebhookPresetId;
  name: string;
  shortName: string;
  defaultUrl: string;
  urlPlaceholder: string;
  tokenLabel: string;
  tokenPlaceholder: string;
  guideFa: string;
  template: string;
  needsBotId?: boolean;
  isDirectApi?: boolean;
}

export const DEFAULT_EXCHANGE_WEBHOOK_CONFIG: ExchangeWebhookConfig = {
  enabled: false,
  presetId: 'okx',
  webhookUrl: '',
  signalToken: '',
  botId: '',
  symbolOverride: '',
  orderSize: '10',
  buyOrderType: 'market',
  sellOrderType: 'market',
  tslBuyOrderType: 'market',
  tslSellOrderType: 'market',
  limitOffsetMode: 'price',
  entryBuyLimitOffset: 0,
  entrySellLimitOffset: 0,
  tslBuyLimitOffset: 0,
  tslSellLimitOffset: 0,
  limitOffsetPct: 0,
  customTemplate: '',
  compoundEnabled: false,
  compoundReinvestPct: 100,
};

export const EXCHANGE_WEBHOOK_PRESETS: ExchangeWebhookPreset[] = [
  {
    id: 'lbank',
    name: 'LBank Direct API (HmacSHA256)',
    shortName: 'LBank (مستقیم)',
    defaultUrl: '',
    urlPlaceholder: 'اتصال مستقیم از طریق API Key و Secret (بدون نیاز به 3Commas)',
    tokenLabel: 'API Key صرافی LBank',
    tokenPlaceholder: 'در پنل امن LBank پایین وارد و روی سرور ذخیره کنید',
    guideFa:
      'اتصال مستقیم و بدون واسطه به صرافی LBank با امضای رسمی HmacSHA256 (پشتیبانی از اسپات و فیوچرز SwapU). کلید Secret به‌صورت رمزنگاری‌شده فقط روی سرور نگهداری می‌شود.',
    isDirectApi: true,
    template: `{
  "exchange": "LBANK_DIRECT_HMAC",
  "symbol": "{{mexc_symbol}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "size": "{{order_size}}"
}`,
  },
  {
    id: 'okx',
    name: 'OKX Signal Bot',
    shortName: 'OKX',
    defaultUrl: 'https://www.okx.com/algo/signal/trigger',
    urlPlaceholder: 'https://www.okx.com/algo/signal/trigger',
    tokenLabel: 'Signal Token صرافی OKX',
    tokenPlaceholder: 'توکن اختصاصی Signal Bot از پنل OKX',
    guideFa: 'در OKX بخش Trading Bots > Signal Trading > Add Custom Signal آدرس و Signal Token را کپی کنید.',
    template: `{
  "id": "{{signal_token}}",
  "action": "{{okx_action}}",
  "instrument": "{{okx_instrument}}",
  "signalToken": "{{signal_token}}",
  "timestamp": "{{timenow}}",
  "maxLag": "60",
  "orderType": "{{order_type}}",
  "orderPriceOffset": "{{limit_offset_pct}}",
  "price": "{{order_price}}",
  "investmentType": "percentage_balance",
  "amount": "{{order_size}}"
}`,
  },
  {
    id: 'bybit',
    name: 'Bybit Webhook Signal',
    shortName: 'Bybit',
    defaultUrl: '',
    urlPlaceholder: 'لینک اختصاصی Webhook ساخته‌شده در Bybit (مثل https://api2.bybit.com/...)',
    tokenLabel: 'Signal Token / Passphrase (اختیاری)',
    tokenPlaceholder: 'توکن یا کلید تایید سیگنال Bybit',
    guideFa: 'بای‌بیت آدرس ثابت عمومی ندارد؛ در اکانت Bybit مسیر Derivatives > Tools > Webhook Signal Trading > Create Now را بزنید و لینک Webhook اختصاصی خودتان را کپی و در فیلد زیر وارد کنید.',
    template: `{
  "symbol": "{{ticker}}",
  "side": "{{side_capitalized}}",
  "order_type": "{{order_type_capitalized}}",
  "qty": "{{order_size}}",
  "price": "{{order_price}}",
  "trigger_time": "{{timenow}}",
  "market_position": "{{market_position}}",
  "strategy_name": "{{strategy_name}}",
  "signal_token": "{{signal_token}}"
}`,
  },
  {
    id: 'bitget',
    name: 'Bitget Signal Bot',
    shortName: 'Bitget',
    defaultUrl: '',
    urlPlaceholder: 'لینک اختصاصی Webhook ساخته‌شده در بخش Signal Bot بیت‌گت',
    tokenLabel: 'Signal Token صرافی Bitget',
    tokenPlaceholder: 'توکن Signal Bot از پنل Bitget',
    guideFa: 'بیت‌گت آدرس ثابت عمومی ندارد؛ در Bitget مسیر Trading Bots > Signal Bot > Create Signal را باز کنید و لینک Webhook اختصاصی و Signal Token خودتان را کپی کنید.',
    template: `{
  "id": "{{signal_token}}",
  "action": "{{action}}",
  "symbol": "{{ticker}}",
  "signalToken": "{{signal_token}}",
  "timestamp": "{{timenow}}",
  "maxLag": "60",
  "orderType": "{{order_type}}",
  "size": "{{order_size}}",
  "price": "{{order_price}}"
}`,
  },
  {
    id: 'mexc',
    name: 'MEXC Direct API (HMAC-SHA256)',
    shortName: 'MEXC (مستقیم)',
    defaultUrl: '',
    urlPlaceholder: 'اتصال مستقیم از طریق Access Key و Secret Key (امضای HMAC-SHA256)',
    tokenLabel: 'Access Key صرافی MEXC',
    tokenPlaceholder: 'در پنل امن MEXC پایین وارد و روی سرور ذخیره کنید',
    guideFa:
      'اتصال مستقیم و بدون واسطه به صرافی MEXC با امضای رسمی HMAC-SHA256 (پشتیبانی از اسپات V3 و فیوچرز Contract V1). کلید Secret به‌صورت رمزنگاری‌شده فقط روی سرور نگهداری می‌شود.',
    isDirectApi: true,
    template: `{
  "exchange": "MEXC_DIRECT_HMAC",
  "symbol": "{{mexc_symbol}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "size": "{{order_size}}"
}`,
  },
  {
    id: 'tabdeal',
    name: 'تبدیل Tabdeal Futures (FAPI)',
    shortName: 'تبدیل (مستقیم)',
    defaultUrl: '',
    urlPlaceholder: 'اتصال مستقیم فیوچرز صرافی تبدیل با API Key و Secret',
    tokenLabel: 'API Key صرافی تبدیل',
    tokenPlaceholder: 'در پنل امن صرافی تبدیل پایین وارد و روی سرور ذخیره کنید',
    guideFa:
      'اتصال مستقیم به معاملات اهرم پیشرفته (فیوچرز) صرافی تبدیل با امضای رسمی HMAC-SHA256 (FAPI v1). کلید Secret به‌صورت رمزنگاری‌شده فقط روی سرور نگهداری می‌شود.',
    isDirectApi: true,
    template: `{
  "exchange": "TABDEAL_FUTURES_HMAC",
  "symbol": "{{ticker}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "size": "{{order_size}}"
}`,
  },
  {
    id: 'bingx',
    name: 'BingX Perpetual Futures (Direct API)',
    shortName: 'BingX (مستقیم)',
    defaultUrl: '',
    urlPlaceholder: 'اتصال مستقیم فیوچرز USDⓈ-M صرافی BingX با API Key و Secret',
    tokenLabel: 'API Key صرافی BingX',
    tokenPlaceholder: 'در پنل امن BingX پایین وارد و روی سرور ذخیره کنید',
    guideFa:
      'اتصال مستقیم و بدون واسطه به معاملات فیوچرز USDⓈ-M Perp صرافی BingX با امضای رسمی HMAC-SHA256 (OpenAPI v2). کلید Secret به‌صورت رمزنگاری‌شده فقط روی سرور نگهداری می‌شود.',
    isDirectApi: true,
    template: `{
  "exchange": "BINGX_PERP_HMAC",
  "symbol": "{{ticker}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "size": "{{order_size}}"
}`,
  },
  {
    id: 'hyperliquid',
    name: 'Hyperliquid Perpetuals (Direct API)',
    shortName: 'Hyperliquid (مستقیم)',
    defaultUrl: '',
    urlPlaceholder: 'اتصال مستقیم فیوچرز غیرمتمرکز Hyperliquid با API Wallet (بدون دسترسی برداشت)',
    tokenLabel: 'آدرس کیف پول اصلی Hyperliquid',
    tokenPlaceholder: 'در پنل امن Hyperliquid پایین وارد و روی سرور ذخیره کنید',
    guideFa:
      'اتصال مستقیم به معاملات فیوچرز پرپچوال Hyperliquid با امضای رسمی EIP-712 و API Wallet (بدون نیاز به احراز هویت و بدون دسترسی برداشت). کلید خصوصی به‌صورت رمزنگاری‌شده فقط روی سرور نگهداری می‌شود.',
    isDirectApi: true,
    template: `{
  "exchange": "HYPERLIQUID_PERP_EIP712",
  "symbol": "{{base_asset}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "size": "{{order_size}}"
}`,
  },
  {
    id: 'pionex_bingx',
    name: 'BingX / Pionex Signal Bot',
    shortName: 'BingX / Pionex',
    defaultUrl: 'https://www.pionex.com/signal/api/v1/signal_listener/trading_view',
    urlPlaceholder: 'https://www.pionex.com/signal/api/v1/signal_listener/trading_view?key=...',
    tokenLabel: 'Signal Type / Key',
    tokenPlaceholder: 'شناسه signal_type یا کلید ربات BingX / Pionex',
    guideFa: 'در Pionex یا BingX بخش Signal Trading یک Webhook بسازید و URL کامل به همراه پارامتر key را وارد کنید.',
    template: `{
  "signal_type": "{{signal_token}}",
  "base": "{{base_asset}}",
  "quote": "{{quote_asset}}",
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "price": "{{order_price}}",
  "time": "{{timenow}}",
  "data": {
    "action": "{{action}}",
    "order_type": "{{order_type}}",
    "price": "{{order_price}}",
    "contracts": "{{order_size}}",
    "position_size": "{{position_size}}"
  }
}`,
  },
  {
    id: 'threecommas',
    name: '3Commas / Binance Bot',
    shortName: '3Commas',
    defaultUrl: 'https://app.3commas.io/trade_signal/trading_view',
    urlPlaceholder: 'https://app.3commas.io/trade_signal/trading_view',
    tokenLabel: 'Email Token / Secret Token',
    tokenPlaceholder: 'email_token اختصاصی از تنظیمات Bot در 3Commas',
    guideFa: 'مناسب اتصال به Binance، MEXC، KuCoin و سایر صرافی‌ها از طریق Webhook رسمی 3Commas یا WunderTrading.',
    needsBotId: true,
    template: `{
  "message_type": "bot",
  "bot_id": "{{bot_id}}",
  "email_token": "{{signal_token}}",
  "delay_seconds": 0,
  "action": "{{action}}",
  "order_type": "{{order_type}}",
  "pair": "{{quote_asset}}_{{base_asset}}",
  "price": "{{order_price}}",
  "amount": "{{order_size}}",
  "strategy": "{{strategy_name}}"
}`,
  },
  {
    id: 'custom',
    name: 'سفارشی (Custom JSON)',
    shortName: 'سفارشی',
    defaultUrl: '',
    urlPlaceholder: 'https://api.your-exchange-or-bot.com/webhook',
    tokenLabel: 'توکن / Passphrase (متغیر {{signal_token}})',
    tokenPlaceholder: 'اختیاری — داخل JSON با {{signal_token}} جایگزین می‌شود',
    guideFa: 'فرمت JSON دلخواه هر صرافی یا ربات ترید را با متغیرهای استراتژی ({{action}}، {{order_type}}، {{order_price}} و ...) تنظیم کنید.',
    template: `{
  "token": "{{signal_token}}",
  "action": "{{action}}",
  "side": "{{side}}",
  "order_type": "{{order_type}}",
  "symbol": "{{ticker}}",
  "price": "{{order_price}}",
  "amount": "{{order_size}}",
  "timeframe": "{{timeframe}}",
  "strategy": "{{strategy_name}}",
  "timestamp": "{{timenow}}"
}`,
  },
];

export const TEMPLATE_PLACEHOLDER_CHIPS = [
  '{{action}}',
  '{{side}}',
  '{{order_type}}',
  '{{order_type_upper}}',
  '{{order_price}}',
  '{{ticker}}',
  '{{mexc_symbol}}',
  '{{price}}',
  '{{order_size}}',
  '{{signal_token}}',
  '{{timeframe}}',
  '{{strategy_name}}',
  '{{okx_action}}',
  '{{okx_instrument}}',
  '{{timenow}}',
] as const;

const DEPRECATED_EXCHANGE_DEFAULT_URLS = new Set<string>([
  'https://api2.bybit.com/contract/v5/webhook/trigger',
  'https://api.bitget.com/api/v2/mix/signal/trigger',
  'https://contract.mexc.com/api/v1/private/signal/webhook',
]);

export function isDeprecatedExchangeDefaultUrl(url: string | undefined): boolean {
  if (!url) return false;
  return DEPRECATED_EXCHANGE_DEFAULT_URLS.has(url.trim().replace(/\/+$/, ''));
}

const PRESET_MAP = new Map<ExchangeWebhookPresetId, ExchangeWebhookPreset>(
  EXCHANGE_WEBHOOK_PRESETS.map((p) => [p.id, p])
);

export function getExchangeWebhookPreset(id: string | undefined): ExchangeWebhookPreset {
  if (id && PRESET_MAP.has(id as ExchangeWebhookPresetId)) {
    return PRESET_MAP.get(id as ExchangeWebhookPresetId)!;
  }
  return EXCHANGE_WEBHOOK_PRESETS[0];
}

export function isValidExchangePresetId(id: string): id is ExchangeWebhookPresetId {
  return PRESET_MAP.has(id as ExchangeWebhookPresetId);
}

export function isDirectApiPreset(id: string | undefined): boolean {
  if (!id) return false;
  return Boolean(PRESET_MAP.get(id as ExchangeWebhookPresetId)?.isDirectApi);
}

export function normalizeExchangeOrderType(raw: unknown): ExchangeOrderType {
  return raw === 'limit' ? 'limit' : 'market';
}

export function normalizeLimitOffsetMode(raw: unknown): LimitOffsetMode {
  return raw === 'price' ? 'price' : 'pct';
}

export function clampLimitOffsetPct(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-25, Math.min(25, Number(n.toFixed(4))));
}

export function clampSignedLimitOffset(raw: unknown, mode: LimitOffsetMode): number {
  const normalizedStr =
    typeof raw === 'string'
      ? raw
          .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
          .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
          .replace(/,/g, '')
          .trim()
      : raw;
  const n = typeof normalizedStr === 'number' ? normalizedStr : Number(normalizedStr);
  if (!Number.isFinite(n)) return 0;
  if (mode === 'price') {
    return Math.max(-1_000_000, Math.min(1_000_000, Number(n.toFixed(8))));
  }
  return Math.max(-25, Math.min(25, Number(n.toFixed(4))));
}

/**
 * Computes the exact limit order price with direct signed offset:
 * - Positive offset (+): ABOVE trigger price (trigger + offset in 'price' mode, or trigger * (1 + offset/100) in 'pct' mode).
 * - Negative offset (-): BELOW trigger price (trigger - |offset| in 'price' mode, or trigger * (1 - |offset|/100) in 'pct' mode).
 * - Zero (0): exact trigger price.
 */
export function computeSignedLimitOrderPrice(
  signalPrice: number,
  orderType: ExchangeOrderType,
  signedOffset: number,
  mode: LimitOffsetMode = 'price'
): number {
  if (!Number.isFinite(signalPrice) || signalPrice <= 0) return 0;
  if (orderType !== 'limit') return signalPrice;
  const offset = clampSignedLimitOffset(signedOffset, mode);
  if (offset === 0) return signalPrice;
  if (mode === 'price') {
    return Math.max(0.00000001, signalPrice + offset);
  }
  return Math.max(0.00000001, signalPrice * (1 + offset / 100));
}

export interface ResolvedOrderExecution {
  orderType: ExchangeOrderType;
  signedOffset: number;
  offsetMode: LimitOffsetMode;
  useDirectSigned: boolean;
}

/**
 * Resolves the exact Order Type (Market/Limit) and Limit Price Offset for an Entry vs Trailing Stop/Exit order,
 * independently for Buy vs Sell.
 */
export function resolveExchangeOrderExecution(
  cfg: {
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
  },
  action: 'buy' | 'sell',
  isExit: boolean
): ResolvedOrderExecution {
  const mode = normalizeLimitOffsetMode(cfg.limitOffsetMode);
  const entryBuyType = normalizeExchangeOrderType(cfg.buyOrderType);
  const entrySellType = normalizeExchangeOrderType(cfg.sellOrderType);
  const tslBuyType =
    cfg.tslBuyOrderType !== undefined ? normalizeExchangeOrderType(cfg.tslBuyOrderType) : entryBuyType;
  const tslSellType =
    cfg.tslSellOrderType !== undefined ? normalizeExchangeOrderType(cfg.tslSellOrderType) : entrySellType;

  const orderType = isExit
    ? action === 'sell'
      ? tslSellType
      : tslBuyType
    : action === 'sell'
      ? entrySellType
      : entryBuyType;

  const explicitOffset = isExit
    ? action === 'sell'
      ? cfg.tslSellLimitOffset
      : cfg.tslBuyLimitOffset
    : action === 'sell'
      ? cfg.entrySellLimitOffset
      : cfg.entryBuyLimitOffset;

  if (explicitOffset !== undefined && Number.isFinite(Number(explicitOffset))) {
    return {
      orderType,
      signedOffset: clampSignedLimitOffset(explicitOffset, mode),
      offsetMode: mode,
      useDirectSigned: true,
    };
  }

  // Legacy fallback for older saved alerts that only stored a single limitOffsetPct
  const legacyPct = clampLimitOffsetPct(cfg.limitOffsetPct ?? 0);
  return {
    orderType,
    signedOffset: action === 'buy' ? -legacyPct : legacyPct,
    offsetMode: 'pct',
    useDirectSigned: false,
  };
}

/**
 * Computes the target order price for an exchange signal.
 * Supports both direct signed offsets (price '$' or pct '%', where '+' = above trigger and '-' = below trigger)
 * and legacy unsigned pct offset for backward compatibility.
 */
export function computeExchangeOrderPrice(
  signalPrice: number,
  action: 'buy' | 'sell',
  orderType: ExchangeOrderType,
  limitOffset: number,
  limitOffsetMode?: LimitOffsetMode,
  directSigned?: boolean
): number {
  if (!Number.isFinite(signalPrice) || signalPrice <= 0) return 0;
  if (orderType !== 'limit') return signalPrice;
  if (directSigned || limitOffsetMode === 'price') {
    return computeSignedLimitOrderPrice(signalPrice, orderType, limitOffset, limitOffsetMode ?? 'price');
  }
  const offset = clampLimitOffsetPct(limitOffset);
  if (offset === 0) return signalPrice;
  const factor = action === 'buy' ? 1 - offset / 100 : 1 + offset / 100;
  return Math.max(0.00000001, signalPrice * factor);
}

export interface ExchangeTemplateContext {
  action: 'buy' | 'sell';
  pairLabel: string;
  symbol?: string;
  symbolOverride?: string;
  price: number;
  timeframe?: string;
  strategyName?: string;
  signalToken?: string;
  botId?: string;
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
  message?: string;
  timestampIso?: string;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}

function stripWebhookPerpSuffix(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\.PS$/i, '')
    .replace(/\.P$/i, '')
    .replace(/[\s_-]*(PERPETUAL|PERP|FUTURES|SWAP)$/i, '')
    .trim();
}

function splitBaseQuote(pairLabel: string, rawSymbol?: string): { base: string; quote: string; ticker: string } {
  const slashParts = stripWebhookPerpSuffix(pairLabel || '')
    .split('/')
    .map((p) => stripWebhookPerpSuffix(p).replace(/[^A-Za-z0-9]/g, '').toUpperCase())
    .filter(Boolean);
  if (slashParts.length >= 2) {
    return {
      base: slashParts[0],
      quote: slashParts[1],
      ticker: `${slashParts[0]}${slashParts[1]}`,
    };
  }
  const cleanSym = stripWebhookPerpSuffix(rawSymbol || pairLabel).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const knownQuotes = ['USDT', 'USDC', 'FDUSD', 'USD', 'BUSD', 'BTC', 'ETH', 'BNB', 'EUR'];
  for (const q of knownQuotes) {
    if (cleanSym.endsWith(q) && cleanSym.length > q.length) {
      return {
        base: cleanSym.slice(0, cleanSym.length - q.length),
        quote: q,
        ticker: cleanSym,
      };
    }
  }
  return {
    base: cleanSym || 'ETH',
    quote: 'USDT',
    ticker: cleanSym || 'ETHUSDT',
  };
}

function escapeJsonStringValue(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export function inferTradeActionFromSignal(params: {
  kind: 'price' | 'oscillator' | 'pine';
  condition?: string;
  signalSummary?: string;
  signalType?: 'buy' | 'sell' | null;
}): 'buy' | 'sell' {
  if (params.signalType === 'buy' || params.signalType === 'sell') {
    return params.signalType;
  }
  const summary = (params.signalSummary || '').toLowerCase();
  if (summary.includes('sell') || summary.includes('short') || summary.includes('فروش') || summary.includes('نزولی')) {
    return 'sell';
  }
  if (summary.includes('buy') || summary.includes('long') || summary.includes('خرید') || summary.includes('صعودی')) {
    return 'buy';
  }
  if (params.condition === 'crossing_down' || params.condition === 'signal_cross_down') {
    return 'sell';
  }
  return 'buy';
}

function formatCleanPrice(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1000) return String(Number(val.toFixed(2)));
  if (val >= 1) return String(Number(val.toFixed(4)));
  return String(Number(val.toFixed(8)));
}

/**
 * Safely renders an exchange webhook JSON template using TradingView-compatible placeholders.
 * Never uses eval or Function; validates resulting JSON with JSON.parse.
 */
export function renderExchangeWebhookPayload(
  presetId: ExchangeWebhookPresetId,
  customTemplate: string | undefined,
  ctx: ExchangeTemplateContext
): { ok: true; payloadObj: Record<string, unknown>; payloadStr: string } | { ok: false; error: string } {
  const preset = getExchangeWebhookPreset(presetId);
  const rawTemplate = (customTemplate || '').trim() || preset.template;
  if (rawTemplate.length > 8192) {
    return { ok: false, error: 'قالب پیام وبهوک صرافی بیش از حد طولانی است (حداکثر ۸ کیلوبایت).' };
  }

  const { base, quote, ticker: autoTicker } = splitBaseQuote(ctx.pairLabel, ctx.symbol);
  const override = (ctx.symbolOverride || '').trim();
  const ticker = override || autoTicker;
  const okxInstrument = override || `${base}-${quote}-SWAP`;
  const mexcSymbol = override || `${base}_${quote}`;

  const action = ctx.action === 'sell' ? 'sell' : 'buy';
  const buyOrderType = normalizeExchangeOrderType(ctx.buyOrderType);
  const sellOrderType = normalizeExchangeOrderType(ctx.sellOrderType);
  const resolvedExec = resolveExchangeOrderExecution(ctx, action, Boolean(ctx.isExit));
  const activeOrderType: ExchangeOrderType = resolvedExec.orderType;
  const orderTypeUpper = activeOrderType.toUpperCase();
  const orderTypeCap = activeOrderType === 'limit' ? 'Limit' : 'Market';
  const effectiveOffsetPct =
    activeOrderType === 'limit'
      ? resolvedExec.offsetMode === 'pct'
        ? resolvedExec.signedOffset
        : ctx.price > 0
          ? Number(((resolvedExec.signedOffset / ctx.price) * 100).toFixed(4))
          : 0
      : 0;

  const sideUpper = action.toUpperCase();
  const sideCap = action === 'buy' ? 'Buy' : 'Sell';
  const okxAction = ctx.isExit
    ? ctx.closedDirection === 'short' || action === 'buy'
      ? 'EXIT_SHORT'
      : 'EXIT_LONG'
    : action === 'buy'
      ? 'ENTER_LONG'
      : 'ENTER_SHORT';
  const marketPos = ctx.isExit ? 'flat' : action === 'buy' ? 'long' : 'short';
  const posSize = ctx.isExit ? '0' : action === 'buy' ? (ctx.orderSize || '1') : `-${ctx.orderSize || '1'}`;

  const priceStr = formatCleanPrice(ctx.price);
  const computedOrderPrice = computeSignedLimitOrderPrice(
    ctx.price,
    activeOrderType,
    resolvedExec.signedOffset,
    resolvedExec.offsetMode
  );
  const orderPriceStr = formatCleanPrice(computedOrderPrice);
  const timestamp = ctx.timestampIso || new Date().toISOString();

  const vars: Record<string, string> = {
    action,
    'strategy.order.action': action,
    side: sideUpper,
    side_lower: action,
    side_capitalized: sideCap,
    order_type: activeOrderType,
    order_type_upper: orderTypeUpper,
    order_type_capitalized: orderTypeCap,
    buy_order_type: buyOrderType,
    sell_order_type: sellOrderType,
    limit_offset_pct: String(effectiveOffsetPct),
    okx_action: okxAction,
    market_position: marketPos,
    'strategy.market_position': marketPos,
    position_size: posSize,
    ticker,
    symbol: ticker,
    okx_instrument: okxInstrument,
    mexc_symbol: mexcSymbol,
    base_asset: base,
    quote_asset: quote,
    price: priceStr,
    close: priceStr,
    order_price: orderPriceStr,
    limit_price: orderPriceStr,
    order_size: (ctx.orderSize || '10').trim() || '10',
    amount: (ctx.orderSize || '10').trim() || '10',
    timeframe: (ctx.timeframe || '15m').trim(),
    interval: (ctx.timeframe || '15m').trim(),
    timenow: timestamp,
    timestamp,
    strategy_name: (ctx.strategyName || 'ETHLab Strategy').trim().slice(0, 80),
    signal_token: (ctx.signalToken || '').trim().slice(0, 256),
    bot_id: (ctx.botId || '').trim().slice(0, 64),
    message: (ctx.message || '').trim().slice(0, 240),
  };

  const rendered = rawTemplate.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.toLowerCase();
    const val = vars[key];
    return val !== undefined ? escapeJsonStringValue(val) : '';
  });

  try {
    const parsed = JSON.parse(rendered) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'فرمت پیام صرافی باید یک آبجکت JSON معتبر (شروع با { و پایان با }) باشد.' };
    }
    return {
      ok: true,
      payloadObj: parsed as Record<string, unknown>,
      payloadStr: JSON.stringify(parsed),
    };
  } catch {
    return { ok: false, error: 'فرمت JSON قالب پیام صرافی دارای خطای نحوی است. لطفاً گیومه‌ها و کاماها را بررسی کنید.' };
  }
}
