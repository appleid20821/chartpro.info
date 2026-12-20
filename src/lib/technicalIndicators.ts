import type { Candle } from '../types/market.ts';
import { evaluatePineIndicatorScript } from './pineEngine.ts';

export type IndicatorCategory = 'ma' | 'trend' | 'oscillator' | 'volume';

export type IndicatorPlacement = 'overlay' | 'pane';

export interface IndicatorParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
}

export interface IndicatorDefinition {
  id: string;
  shortName: string;
  nameFa: string;
  descriptionFa: string;
  category: IndicatorCategory;
  placement: IndicatorPlacement;
  accentColor: string;
  params: IndicatorParamSpec[];
  referenceLines?: { value: number; color: string; label?: string }[];
  precision?: number;
}

export interface ActiveIndicatorConfig {
  id: string;
  visible: boolean;
  params: Record<string, number>;
  color?: string;
  lineWidth?: 1 | 2 | 3 | 4;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  customPineCode?: string;
}

export interface ComputedIndicatorSeries {
  key: string;
  label: string;
  color: string;
  seriesType: 'line' | 'histogram' | 'dots';
  lineWidth?: 1 | 2 | 3 | 4;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  values: Float64Array;
  /** Optional per-bar hex color (e.g. SuperTrend green/red or histogram up/down) */
  barColors?: (string | undefined)[];
  /** Optional bar index shift (e.g. Ichimoku Senkou Span +26 / Chikou -26) */
  offsetBars?: number;
}

export interface ComputedIndicatorResult {
  definition: IndicatorDefinition;
  config: ActiveIndicatorConfig;
  titleWithParams: string;
  series: ComputedIndicatorSeries[];
  placementOverride?: IndicatorPlacement;
  customReferenceLines?: { value: number; color: string; label?: string }[];
  pineError?: string;
}

export const INDICATOR_CATEGORIES: { id: 'all' | IndicatorCategory | 'active'; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'ma', label: 'میانگین متحرک' },
  { id: 'trend', label: 'روند و کانال' },
  { id: 'oscillator', label: 'اسیلاتورها' },
  { id: 'volume', label: 'حجم و جریان پول' },
  { id: 'active', label: 'فعال روی چارت' },
];

export const FAMOUS_INDICATORS: IndicatorDefinition[] = [
  // ===================== MOVING AVERAGES (OVERLAY) =====================
  {
    id: 'ema9',
    shortName: 'EMA 9',
    nameFa: 'میانگین متحرک نمایی سریع',
    descriptionFa: 'واکنش سریع به تغییر قیمت برای اسکالپ و روندهای کوتاه‌مدت',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#38BDF8',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 9 }],
  },
  {
    id: 'ema20',
    shortName: 'EMA 20',
    nameFa: 'میانگین متحرک نمایی ۲۰',
    descriptionFa: 'حمایت و مقاومت داینامیک کوتاه‌مدت پرکاربرد در کریپتو',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#F59E0B',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 20 }],
  },
  {
    id: 'ema50',
    shortName: 'EMA 50',
    nameFa: 'میانگین متحرک نمایی ۵۰',
    descriptionFa: 'تشخیص روند میان‌مدت و نقاط پولبک کلیدی بازار',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#A855F7',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 50 }],
  },
  {
    id: 'ema200',
    shortName: 'EMA 200',
    nameFa: 'میانگین متحرک نمایی ۲۰۰',
    descriptionFa: 'خط روند کلان بازار؛ تفکیک بازار صعودی از نزولی',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#EF4444',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 1000, step: 1, defaultValue: 200 }],
  },
  {
    id: 'sma20',
    shortName: 'SMA 20',
    nameFa: 'میانگین متحرک ساده ۲۰',
    descriptionFa: 'میانگین حسابی قیمت بسته شدن ۲۰ کندل اخیر',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#22C55E',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 20 }],
  },
  {
    id: 'sma50',
    shortName: 'SMA 50',
    nameFa: 'میانگین متحرک ساده ۵۰',
    descriptionFa: 'میانگین ساده ۵۰ کندله؛ همراه با SMA 200 برای تقاطع طلایی/مرگ',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#EC4899',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 50 }],
  },
  {
    id: 'sma200',
    shortName: 'SMA 200',
    nameFa: 'میانگین متحرک ساده ۲۰۰',
    descriptionFa: 'معیار کلاسیک سرمایه‌گذاران بزرگ برای روند بلندمدت',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#F97316',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 1000, step: 1, defaultValue: 200 }],
  },
  {
    id: 'wma20',
    shortName: 'WMA',
    nameFa: 'میانگین متحرک وزنی',
    descriptionFa: 'وزن‌دهی خطی بیشتر به کندل‌های جدیدتر با تاخیر کمتر از SMA',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#14B8A6',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 500, step: 1, defaultValue: 20 }],
  },
  {
    id: 'hma20',
    shortName: 'HMA',
    nameFa: 'میانگین متحرک هال (Hull)',
    descriptionFa: 'بسیار روان و کم‌تاخیر برای تشخیص سریع تغییر جهت روند',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#06B6D4',
    params: [{ key: 'length', label: 'دوره', min: 4, max: 300, step: 1, defaultValue: 20 }],
  },
  {
    id: 'vwap',
    shortName: 'VWAP',
    nameFa: 'میانگین وزنی حجم (روزانه)',
    descriptionFa: 'قیمت تعادلی بر اساس حجم معاملات؛ مرجع اصلی نهنگ‌ها و تریدرهای روزانه',
    category: 'ma',
    placement: 'overlay',
    accentColor: '#EAB308',
    params: [],
  },

  // ===================== TREND & VOLATILITY CHANNELS (OVERLAY) =====================
  {
    id: 'bb',
    shortName: 'Bollinger Bands',
    nameFa: 'باندهای بولینگر',
    descriptionFa: 'کانال نوسان قیمت (باند بالا، میانی و پایین) بر پایه انحراف معیار',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#3B82F6',
    params: [
      { key: 'length', label: 'دوره', min: 5, max: 200, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'ضریب', min: 0.5, max: 5, step: 0.1, defaultValue: 2 },
    ],
  },
  {
    id: 'ichimoku',
    shortName: 'Ichimoku Cloud',
    nameFa: 'ابر ایچیموکو',
    descriptionFa: 'سیستم جامع روند، مومنتوم و حمایت/مقاومت (تنکان، کیجون، سنکو A/B، چیکو)',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#10B981',
    params: [
      { key: 'tenkan', label: 'تنکان', min: 2, max: 100, step: 1, defaultValue: 9 },
      { key: 'kijun', label: 'کیجون', min: 5, max: 200, step: 1, defaultValue: 26 },
      { key: 'senkouB', label: 'سنکو B', min: 10, max: 300, step: 1, defaultValue: 52 },
    ],
  },
  {
    id: 'supertrend',
    shortName: 'SuperTrend',
    nameFa: 'سوپرترند',
    descriptionFa: 'خط روند داینامیک سبز/قرمز بر اساس ATR برای تشخیص سریع جهت و حد ضرر',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#10B981',
    params: [
      { key: 'period', label: 'دوره ATR', min: 2, max: 100, step: 1, defaultValue: 10 },
      { key: 'mult', label: 'ضریب', min: 0.5, max: 10, step: 0.1, defaultValue: 3 },
    ],
  },
  {
    id: 'psar',
    shortName: 'Parabolic SAR',
    nameFa: 'پارابولیک سار',
    descriptionFa: 'نقاط تغییر روند و حد ضرر متحرک در بالا و پایین کندل‌ها',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#F472B6',
    params: [
      { key: 'step', label: 'گام', min: 0.005, max: 0.2, step: 0.005, defaultValue: 0.02 },
      { key: 'maxStep', label: 'حداکثر', min: 0.05, max: 0.5, step: 0.05, defaultValue: 0.2 },
    ],
  },
  {
    id: 'keltner',
    shortName: 'Keltner Channels',
    nameFa: 'کانال کلتنر',
    descriptionFa: 'کانال نوسانی بر پایه EMA و میانگین دامنه واقعی (ATR)',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#8B5CF6',
    params: [
      { key: 'length', label: 'دوره EMA', min: 5, max: 200, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'ضریب ATR', min: 0.5, max: 6, step: 0.1, defaultValue: 2 },
    ],
  },
  {
    id: 'donchian',
    shortName: 'Donchian Channels',
    nameFa: 'کانال دونچیان',
    descriptionFa: 'بالاترین سقف و پایین‌ترین کف دوره اخیر؛ عالی برای استراتژی شکست (Breakout)',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#0EA5E9',
    params: [{ key: 'length', label: 'دوره', min: 5, max: 200, step: 1, defaultValue: 20 }],
  },
  {
    id: 'pivots',
    shortName: 'Pivot Points',
    nameFa: 'پیوت پوینت کلاسیک',
    descriptionFa: 'سطوح کلیدی حمایت و مقاومت روزانه (Pivot, R1, S1)',
    category: 'trend',
    placement: 'overlay',
    accentColor: '#D97706',
    params: [],
  },

  // ===================== OSCILLATORS & MOMENTUM (SUB-PANE) =====================
  {
    id: 'rsi',
    shortName: 'RSI',
    nameFa: 'شاخص قدرت نسبی',
    descriptionFa: 'تشخیص نواحی اشباع خرید (۷۰) و اشباع فروش (۳۰) و واگرایی‌ها',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#A855F7',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 14 }],
    referenceLines: [
      { value: 70, color: 'rgba(244, 63, 94, 0.45)', label: '70' },
      { value: 50, color: 'rgba(148, 163, 184, 0.28)' },
      { value: 30, color: 'rgba(16, 185, 129, 0.45)', label: '30' },
    ],
    precision: 2,
  },
  {
    id: 'macd',
    shortName: 'MACD',
    nameFa: 'مکدی (همگرایی/واگرایی)',
    descriptionFa: 'خط MACD، خط سیگنال و هیستوگرام برای شتاب و تغییر روند',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#3B82F6',
    params: [
      { key: 'fast', label: 'سریع', min: 2, max: 100, step: 1, defaultValue: 12 },
      { key: 'slow', label: 'کند', min: 5, max: 200, step: 1, defaultValue: 26 },
      { key: 'signal', label: 'سیگنال', min: 2, max: 100, step: 1, defaultValue: 9 },
    ],
    referenceLines: [{ value: 0, color: 'rgba(148, 163, 184, 0.35)' }],
    precision: 4,
  },
  {
    id: 'stoch',
    shortName: 'Stochastic',
    nameFa: 'استوکاستیک',
    descriptionFa: 'اسیلاتور %K و %D برای تشخیص برگشت‌های سریع در نواحی ۸۰ و ۲۰',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#06B6D4',
    params: [
      { key: 'kLength', label: 'دوره K', min: 2, max: 100, step: 1, defaultValue: 14 },
      { key: 'kSmooth', label: 'هموار K', min: 1, max: 30, step: 1, defaultValue: 3 },
      { key: 'dSmooth', label: 'دوره D', min: 1, max: 30, step: 1, defaultValue: 3 },
    ],
    referenceLines: [
      { value: 80, color: 'rgba(244, 63, 94, 0.45)', label: '80' },
      { value: 20, color: 'rgba(16, 185, 129, 0.45)', label: '20' },
    ],
    precision: 2,
  },
  {
    id: 'stochRsi',
    shortName: 'Stoch RSI',
    nameFa: 'استوکاستیک آر‌اس‌آی',
    descriptionFa: 'نسخه حساس‌تر RSI برای سیگنال‌های سریع ورود و خروج',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#EC4899',
    params: [
      { key: 'rsiLen', label: 'RSI', min: 2, max: 100, step: 1, defaultValue: 14 },
      { key: 'stochLen', label: 'Stoch', min: 2, max: 100, step: 1, defaultValue: 14 },
      { key: 'kSmooth', label: 'K', min: 1, max: 20, step: 1, defaultValue: 3 },
      { key: 'dSmooth', label: 'D', min: 1, max: 20, step: 1, defaultValue: 3 },
    ],
    referenceLines: [
      { value: 80, color: 'rgba(244, 63, 94, 0.45)', label: '80' },
      { value: 20, color: 'rgba(16, 185, 129, 0.45)', label: '20' },
    ],
    precision: 2,
  },
  {
    id: 'cci',
    shortName: 'CCI',
    nameFa: 'شاخص کانال کالا',
    descriptionFa: 'سنجش فاصله قیمت از میانگین آماری در سطوح +۱۰۰ و -۱۰۰',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#F59E0B',
    params: [{ key: 'length', label: 'دوره', min: 5, max: 200, step: 1, defaultValue: 20 }],
    referenceLines: [
      { value: 100, color: 'rgba(244, 63, 94, 0.45)', label: '+100' },
      { value: 0, color: 'rgba(148, 163, 184, 0.28)' },
      { value: -100, color: 'rgba(16, 185, 129, 0.45)', label: '-100' },
    ],
    precision: 2,
  },
  {
    id: 'willr',
    shortName: 'Williams %R',
    nameFa: 'ویلیامز درصد آر',
    descriptionFa: 'اسیلاتور شتاب در بازه ۰ تا -۱۰۰ با سطوح کلیدی -۲۰ و -۸۰',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#14B8A6',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 14 }],
    referenceLines: [
      { value: -20, color: 'rgba(244, 63, 94, 0.45)', label: '-20' },
      { value: -80, color: 'rgba(16, 185, 129, 0.45)', label: '-80' },
    ],
    precision: 2,
  },
  {
    id: 'ao',
    shortName: 'Awesome Osc',
    nameFa: 'اسیلاتور شگفت‌انگیز (AO)',
    descriptionFa: 'هیستوگرام مومنتوم بیل ویلیامز از اختلاف SMA 5 و SMA 34 میانه کندل',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#22C55E',
    params: [
      { key: 'fast', label: 'سریع', min: 2, max: 50, step: 1, defaultValue: 5 },
      { key: 'slow', label: 'کند', min: 5, max: 100, step: 1, defaultValue: 34 },
    ],
    referenceLines: [{ value: 0, color: 'rgba(148, 163, 184, 0.35)' }],
    precision: 4,
  },
  {
    id: 'adx',
    shortName: 'ADX / DMI',
    nameFa: 'قدرت روند (ADX)',
    descriptionFa: 'اندازه‌گیری قدرت روند (بالای ۲۵ روند قوی) همراه با +DI و -DI',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#F43F5E',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 14 }],
    referenceLines: [{ value: 25, color: 'rgba(245, 158, 11, 0.45)', label: '25' }],
    precision: 2,
  },
  {
    id: 'atr',
    shortName: 'ATR',
    nameFa: 'میانگین دامنه واقعی نوسان',
    descriptionFa: 'اندازه‌گیری شدت نوسان بازار برای تعیین دقیق حد ضرر و حجم معامله',
    category: 'oscillator',
    placement: 'pane',
    accentColor: '#FB923C',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 14 }],
    precision: 4,
  },

  // ===================== VOLUME & MONEY FLOW (SUB-PANE) =====================
  {
    id: 'obv',
    shortName: 'OBV',
    nameFa: 'حجم تعادلی (OBV)',
    descriptionFa: 'تجمیع حجم کندل‌های صعودی و نزولی برای ردیابی ورود و خروج نقدینگی',
    category: 'volume',
    placement: 'pane',
    accentColor: '#38BDF8',
    params: [],
    precision: 0,
  },
  {
    id: 'mfi',
    shortName: 'MFI',
    nameFa: 'شاخص جریان پول',
    descriptionFa: 'RSI وزن‌دار شده با حجم برای شناسایی اشباع خرید (۸۰) و فروش (۲۰)',
    category: 'volume',
    placement: 'pane',
    accentColor: '#818CF8',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 14 }],
    referenceLines: [
      { value: 80, color: 'rgba(244, 63, 94, 0.45)', label: '80' },
      { value: 20, color: 'rgba(16, 185, 129, 0.45)', label: '20' },
    ],
    precision: 2,
  },
  {
    id: 'cmf',
    shortName: 'CMF',
    nameFa: 'جریان پول چایکین',
    descriptionFa: 'سنجش فشار خرید و فروش نهادی نسبت به خط صفر در بازه دوره',
    category: 'volume',
    placement: 'pane',
    accentColor: '#10B981',
    params: [{ key: 'length', label: 'دوره', min: 2, max: 100, step: 1, defaultValue: 20 }],
    referenceLines: [{ value: 0, color: 'rgba(148, 163, 184, 0.4)' }],
    precision: 3,
  },
];

const DEFINITION_MAP = new Map<string, IndicatorDefinition>(
  FAMOUS_INDICATORS.map((d) => [d.id, d])
);

export function getIndicatorDefinition(id: string): IndicatorDefinition | undefined {
  return DEFINITION_MAP.get(id);
}

export function createDefaultIndicatorConfig(id: string): ActiveIndicatorConfig | null {
  const def = DEFINITION_MAP.get(id);
  if (!def) return null;
  const params: Record<string, number> = {};
  for (const p of def.params) {
    params[p.key] = p.defaultValue;
  }
  return { id: def.id, visible: true, params };
}

// =========================================================================
// Fast O(N) Float64Array TA Math Primitives
// =========================================================================

function calcSmaArray(src: Float64Array, length: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(1, Math.round(length));
  let sum = 0;
  let validCount = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (Number.isFinite(v)) {
      sum += v;
      validCount++;
    }
    if (i >= len) {
      const old = src[i - len];
      if (Number.isFinite(old)) {
        sum -= old;
        validCount--;
      }
    }
    if (i >= len - 1 && validCount === len) {
      out[i] = sum / len;
    }
  }
  return out;
}

function calcEmaArray(src: Float64Array, length: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(1, Math.round(length));
  const k = 2 / (len + 1);
  let sum = 0;
  let count = 0;
  let prev = NaN;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (!Number.isFinite(prev)) {
      sum += v;
      count++;
      if (count === len) {
        prev = sum / len;
        out[i] = prev;
      }
    } else {
      prev = (v - prev) * k + prev;
      out[i] = prev;
    }
  }
  return out;
}

function calcWmaArray(src: Float64Array, length: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(1, Math.round(length));
  const denom = (len * (len + 1)) / 2;

  for (let i = len - 1; i < n; i++) {
    let weighted = 0;
    let ok = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - len + 1 + j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      weighted += v * (j + 1);
    }
    if (ok) out[i] = weighted / denom;
  }
  return out;
}

function calcRmaArray(src: Float64Array, length: number): Float64Array {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(1, Math.round(length));
  let sum = 0;
  let count = 0;
  let prev = NaN;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) continue;
    if (!Number.isFinite(prev)) {
      sum += v;
      count++;
      if (count === len) {
        prev = sum / len;
        out[i] = prev;
      }
    } else {
      prev = (prev * (len - 1) + v) / len;
      out[i] = prev;
    }
  }
  return out;
}

function calcTrueRange(candles: Candle[]): Float64Array {
  const n = candles.length;
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      tr[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }
  return tr;
}

function calcRsiArray(closes: Float64Array, length: number): Float64Array {
  const n = closes.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(2, Math.round(length));
  if (n <= len) return out;

  const gains = new Float64Array(n);
  const losses = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains[i] = diff;
    else if (diff < 0) losses[i] = -diff;
  }

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= len; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= len;
  avgLoss /= len;

  out[len] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = len + 1; i < n; i++) {
    avgGain = (avgGain * (len - 1) + gains[i]) / len;
    avgLoss = (avgLoss * (len - 1) + losses[i]) / len;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function getParam(cfg: ActiveIndicatorConfig, def: IndicatorDefinition, key: string): number {
  const spec = def.params.find((p) => p.key === key);
  const raw = cfg.params[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (spec) return Math.min(spec.max, Math.max(spec.min, raw));
    return raw;
  }
  return spec?.defaultValue ?? 14;
}

function formatParamsSuffix(cfg: ActiveIndicatorConfig, def: IndicatorDefinition): string {
  if (def.params.length === 0) return def.shortName;
  const vals = def.params.map((p) => {
    const v = getParam(cfg, def, p.key);
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
  });
  // For EMA 9 / EMA 20 / SMA 50 where shortName already embeds default number, display cleanly
  if (def.params.length === 1 && /^(EMA|SMA)\s+\d+$/.test(def.shortName)) {
    const base = def.shortName.split(' ')[0];
    return `${base} (${vals[0]})`;
  }
  return `${def.shortName} (${vals.join(', ')})`;
}

// =========================================================================
// Main Indicator Computation Engine
// =========================================================================

export function computeTechnicalIndicators(
  candles: Candle[],
  activeConfigs: ActiveIndicatorConfig[]
): ComputedIndicatorResult[] {
  const n = candles.length;
  if (n === 0 || activeConfigs.length === 0) return [];

  const closes = new Float64Array(n);
  const highs = new Float64Array(n);
  const lows = new Float64Array(n);
  const volumes = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    closes[i] = c.close;
    highs[i] = c.high;
    lows[i] = c.low;
    volumes[i] = Number.isFinite(c.volume) ? c.volume : 0;
  }

  let cachedTr: Float64Array | null = null;
  const getTr = () => {
    if (!cachedTr) cachedTr = calcTrueRange(candles);
    return cachedTr;
  };

  const results: ComputedIndicatorResult[] = [];

  for (const cfg of activeConfigs) {
    const def = DEFINITION_MAP.get(cfg.id);
    if (!def) continue;

    // If user customized this built-in indicator in Pine Script, evaluate live first
    let pineError: string | undefined;
    if (cfg.customPineCode && cfg.customPineCode.trim().length > 0) {
      const evalRes = evaluatePineIndicatorScript(cfg.customPineCode, candles);
      if (!evalRes.error && evalRes.series.length > 0) {
        const pinePlacement: IndicatorPlacement =
          evalRes.isOverlay === null
            ? def.placement
            : evalRes.isOverlay
            ? 'overlay'
            : 'pane';
        results.push({
          definition: def,
          config: cfg,
          titleWithParams: evalRes.title || `${def.shortName} (Pine)`,
          series: evalRes.series,
          placementOverride: pinePlacement,
          customReferenceLines:
            evalRes.referenceLines.length > 0 ? evalRes.referenceLines : undefined,
        });
        continue;
      }
      pineError = evalRes.error || 'حداقل یک دستور plot(...) برای نمایش روی چارت لازم است.';
    }

    const titleWithParams = formatParamsSuffix(cfg, def);
    let series: ComputedIndicatorSeries[] = [];

    switch (def.id) {
      case 'ema9':
      case 'ema20':
      case 'ema50':
      case 'ema200': {
        const len = getParam(cfg, def, 'length');
        series = [
          {
            key: `${def.id}_line`,
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcEmaArray(closes, len),
          },
        ];
        break;
      }

      case 'sma20':
      case 'sma50':
      case 'sma200': {
        const len = getParam(cfg, def, 'length');
        series = [
          {
            key: `${def.id}_line`,
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcSmaArray(closes, len),
          },
        ];
        break;
      }

      case 'wma20': {
        const len = getParam(cfg, def, 'length');
        series = [
          {
            key: 'wma_line',
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcWmaArray(closes, len),
          },
        ];
        break;
      }

      case 'hma20': {
        const len = Math.max(4, Math.round(getParam(cfg, def, 'length')));
        const halfLen = Math.max(2, Math.floor(len / 2));
        const sqrtLen = Math.max(2, Math.round(Math.sqrt(len)));
        const wmaHalf = calcWmaArray(closes, halfLen);
        const wmaFull = calcWmaArray(closes, len);
        const diff = new Float64Array(n).fill(NaN);
        for (let i = 0; i < n; i++) {
          if (Number.isFinite(wmaHalf[i]) && Number.isFinite(wmaFull[i])) {
            diff[i] = 2 * wmaHalf[i] - wmaFull[i];
          }
        }
        series = [
          {
            key: 'hma_line',
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcWmaArray(diff, sqrtLen),
          },
        ];
        break;
      }

      case 'vwap': {
        const out = new Float64Array(n).fill(NaN);
        let curDay = -1;
        let cumPV = 0;
        let cumV = 0;
        for (let i = 0; i < n; i++) {
          const day = Math.floor(candles[i].time / 86400);
          if (day !== curDay) {
            curDay = day;
            cumPV = 0;
            cumV = 0;
          }
          const tp = (highs[i] + lows[i] + closes[i]) / 3;
          const v = volumes[i];
          cumPV += tp * v;
          cumV += v;
          out[i] = cumV > 0 ? cumPV / cumV : tp;
        }
        series = [
          {
            key: 'vwap_line',
            label: 'VWAP',
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: out,
          },
        ];
        break;
      }

      case 'bb': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const mult = getParam(cfg, def, 'mult');
        const basis = calcSmaArray(closes, len);
        const upper = new Float64Array(n).fill(NaN);
        const lower = new Float64Array(n).fill(NaN);

        for (let i = len - 1; i < n; i++) {
          const mean = basis[i];
          if (!Number.isFinite(mean)) continue;
          let sqSum = 0;
          for (let j = i - len + 1; j <= i; j++) {
            const d = closes[j] - mean;
            sqSum += d * d;
          }
          const std = Math.sqrt(sqSum / len);
          upper[i] = mean + mult * std;
          lower[i] = mean - mult * std;
        }

        series = [
          {
            key: 'bb_upper',
            label: 'BB بالا',
            color: '#3B82F6',
            seriesType: 'line',
            lineWidth: 1,
            values: upper,
          },
          {
            key: 'bb_basis',
            label: 'BB میانی',
            color: '#F59E0B',
            seriesType: 'line',
            lineWidth: 1,
            lineStyle: 'dashed',
            values: basis,
          },
          {
            key: 'bb_lower',
            label: 'BB پایین',
            color: '#3B82F6',
            seriesType: 'line',
            lineWidth: 1,
            values: lower,
          },
        ];
        break;
      }

      case 'ichimoku': {
        const tenkanLen = Math.max(2, Math.round(getParam(cfg, def, 'tenkan')));
        const kijunLen = Math.max(3, Math.round(getParam(cfg, def, 'kijun')));
        const senkouBLen = Math.max(5, Math.round(getParam(cfg, def, 'senkouB')));

        const midHL = (len: number) => {
          const out = new Float64Array(n).fill(NaN);
          for (let i = len - 1; i < n; i++) {
            let hi = -Infinity;
            let lo = Infinity;
            for (let j = i - len + 1; j <= i; j++) {
              if (highs[j] > hi) hi = highs[j];
              if (lows[j] < lo) lo = lows[j];
            }
            out[i] = (hi + lo) / 2;
          }
          return out;
        };

        const tenkan = midHL(tenkanLen);
        const kijun = midHL(kijunLen);
        const spanA = new Float64Array(n).fill(NaN);
        const spanBRaw = midHL(senkouBLen);
        const spanB = new Float64Array(n).fill(NaN);
        const chikou = new Float64Array(n).fill(NaN);

        // Displace Span A & B forward by kijunLen bars within available range, Chikou backward by kijunLen
        for (let i = 0; i < n; i++) {
          if (i >= kijunLen) {
            const srcIdx = i - kijunLen;
            if (Number.isFinite(tenkan[srcIdx]) && Number.isFinite(kijun[srcIdx])) {
              spanA[i] = (tenkan[srcIdx] + kijun[srcIdx]) / 2;
            }
            if (Number.isFinite(spanBRaw[srcIdx])) {
              spanB[i] = spanBRaw[srcIdx];
            }
          }
          if (i + kijunLen < n) {
            chikou[i] = closes[i + kijunLen];
          }
        }

        series = [
          { key: 'ichi_tenkan', label: 'Tenkan', color: '#38BDF8', seriesType: 'line', lineWidth: 1, values: tenkan },
          { key: 'ichi_kijun', label: 'Kijun', color: '#F43F5E', seriesType: 'line', lineWidth: 1, values: kijun },
          { key: 'ichi_spanA', label: 'Span A', color: '#10B981', seriesType: 'line', lineWidth: 1, lineStyle: 'dashed', values: spanA },
          { key: 'ichi_spanB', label: 'Span B', color: '#EF4444', seriesType: 'line', lineWidth: 1, lineStyle: 'dashed', values: spanB },
          { key: 'ichi_chikou', label: 'Chikou', color: '#A3E635', seriesType: 'line', lineWidth: 1, lineStyle: 'dotted', values: chikou },
        ];
        break;
      }

      case 'supertrend': {
        const period = Math.max(2, Math.round(getParam(cfg, def, 'period')));
        const mult = getParam(cfg, def, 'mult');
        const atr = calcRmaArray(getTr(), period);
        const finalUpper = new Float64Array(n).fill(NaN);
        const finalLower = new Float64Array(n).fill(NaN);
        const st = new Float64Array(n).fill(NaN);
        const barColors: (string | undefined)[] = new Array(n);

        let dir = 1; // 1 = uptrend, -1 = downtrend
        for (let i = 0; i < n; i++) {
          if (!Number.isFinite(atr[i])) continue;
          const hl2 = (highs[i] + lows[i]) / 2;
          const basicUpper = hl2 + mult * atr[i];
          const basicLower = hl2 - mult * atr[i];

          if (i === 0 || !Number.isFinite(finalUpper[i - 1])) {
            finalUpper[i] = basicUpper;
            finalLower[i] = basicLower;
            dir = closes[i] >= hl2 ? 1 : -1;
          } else {
            finalUpper[i] =
              basicUpper < finalUpper[i - 1] || closes[i - 1] > finalUpper[i - 1]
                ? basicUpper
                : finalUpper[i - 1];
            finalLower[i] =
              basicLower > finalLower[i - 1] || closes[i - 1] < finalLower[i - 1]
                ? basicLower
                : finalLower[i - 1];

            if (dir === 1 && closes[i] < finalLower[i]) {
              dir = -1;
            } else if (dir === -1 && closes[i] > finalUpper[i]) {
              dir = 1;
            }
          }

          st[i] = dir === 1 ? finalLower[i] : finalUpper[i];
          barColors[i] = dir === 1 ? '#10B981' : '#F43F5E';
        }

        series = [
          {
            key: 'supertrend_line',
            label: titleWithParams,
            color: '#10B981',
            seriesType: 'line',
            lineWidth: 2,
            values: st,
            barColors,
          },
        ];
        break;
      }

      case 'psar': {
        const step = getParam(cfg, def, 'step');
        const maxStep = getParam(cfg, def, 'maxStep');
        const sar = new Float64Array(n).fill(NaN);
        const barColors: (string | undefined)[] = new Array(n);

        if (n >= 2) {
          let isUp = closes[1] >= closes[0];
          let af = step;
          let ep = isUp ? highs[0] : lows[0];
          let currSar = isUp ? lows[0] : highs[0];

          for (let i = 1; i < n; i++) {
            currSar = currSar + af * (ep - currSar);
            if (isUp) {
              if (i >= 2) currSar = Math.min(currSar, lows[i - 1], lows[i - 2]);
              else currSar = Math.min(currSar, lows[i - 1]);

              if (lows[i] < currSar) {
                isUp = false;
                currSar = ep;
                ep = lows[i];
                af = step;
              } else {
                if (highs[i] > ep) {
                  ep = highs[i];
                  af = Math.min(maxStep, af + step);
                }
              }
            } else {
              if (i >= 2) currSar = Math.max(currSar, highs[i - 1], highs[i - 2]);
              else currSar = Math.max(currSar, highs[i - 1]);

              if (highs[i] > currSar) {
                isUp = true;
                currSar = ep;
                ep = highs[i];
                af = step;
              } else {
                if (lows[i] < ep) {
                  ep = lows[i];
                  af = Math.min(maxStep, af + step);
                }
              }
            }
            sar[i] = currSar;
            barColors[i] = isUp ? '#10B981' : '#F43F5E';
          }
        }

        series = [
          {
            key: 'psar_dots',
            label: titleWithParams,
            color: '#F472B6',
            seriesType: 'dots',
            values: sar,
            barColors,
          },
        ];
        break;
      }

      case 'keltner': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const mult = getParam(cfg, def, 'mult');
        const mid = calcEmaArray(closes, len);
        const atr = calcRmaArray(getTr(), len);
        const upper = new Float64Array(n).fill(NaN);
        const lower = new Float64Array(n).fill(NaN);
        for (let i = 0; i < n; i++) {
          if (Number.isFinite(mid[i]) && Number.isFinite(atr[i])) {
            upper[i] = mid[i] + mult * atr[i];
            lower[i] = mid[i] - mult * atr[i];
          }
        }
        series = [
          { key: 'kc_upper', label: 'KC بالا', color: '#8B5CF6', seriesType: 'line', lineWidth: 1, values: upper },
          { key: 'kc_mid', label: 'KC میانی', color: '#A78BFA', seriesType: 'line', lineWidth: 1, lineStyle: 'dashed', values: mid },
          { key: 'kc_lower', label: 'KC پایین', color: '#8B5CF6', seriesType: 'line', lineWidth: 1, values: lower },
        ];
        break;
      }

      case 'donchian': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const upper = new Float64Array(n).fill(NaN);
        const lower = new Float64Array(n).fill(NaN);
        const mid = new Float64Array(n).fill(NaN);
        for (let i = len - 1; i < n; i++) {
          let hi = -Infinity;
          let lo = Infinity;
          for (let j = i - len + 1; j <= i; j++) {
            if (highs[j] > hi) hi = highs[j];
            if (lows[j] < lo) lo = lows[j];
          }
          upper[i] = hi;
          lower[i] = lo;
          mid[i] = (hi + lo) / 2;
        }
        series = [
          { key: 'dc_upper', label: 'DC سقف', color: '#0EA5E9', seriesType: 'line', lineWidth: 1, values: upper },
          { key: 'dc_mid', label: 'DC میانی', color: '#38BDF8', seriesType: 'line', lineWidth: 1, lineStyle: 'dashed', values: mid },
          { key: 'dc_lower', label: 'DC کف', color: '#0EA5E9', seriesType: 'line', lineWidth: 1, values: lower },
        ];
        break;
      }

      case 'pivots': {
        const pArr = new Float64Array(n).fill(NaN);
        const r1Arr = new Float64Array(n).fill(NaN);
        const s1Arr = new Float64Array(n).fill(NaN);
        let curDay = -1;
        let dayH = -Infinity;
        let dayL = Infinity;
        let dayC = NaN;
        let prevP = NaN;
        let prevR1 = NaN;
        let prevS1 = NaN;

        for (let i = 0; i < n; i++) {
          const day = Math.floor(candles[i].time / 86400);
          if (day !== curDay) {
            if (curDay !== -1 && Number.isFinite(dayH) && Number.isFinite(dayL) && Number.isFinite(dayC)) {
              prevP = (dayH + dayL + dayC) / 3;
              prevR1 = 2 * prevP - dayL;
              prevS1 = 2 * prevP - dayH;
            }
            curDay = day;
            dayH = highs[i];
            dayL = lows[i];
            dayC = closes[i];
          } else {
            if (highs[i] > dayH) dayH = highs[i];
            if (lows[i] < dayL) dayL = lows[i];
            dayC = closes[i];
          }
          if (Number.isFinite(prevP)) {
            pArr[i] = prevP;
            r1Arr[i] = prevR1;
            s1Arr[i] = prevS1;
          }
        }
        series = [
          { key: 'piv_r1', label: 'R1', color: '#F43F5E', seriesType: 'line', lineWidth: 1, lineStyle: 'dotted', values: r1Arr },
          { key: 'piv_p', label: 'Pivot', color: '#D97706', seriesType: 'line', lineWidth: 1, lineStyle: 'dashed', values: pArr },
          { key: 'piv_s1', label: 'S1', color: '#10B981', seriesType: 'line', lineWidth: 1, lineStyle: 'dotted', values: s1Arr },
        ];
        break;
      }

      case 'rsi': {
        const len = getParam(cfg, def, 'length');
        series = [
          {
            key: 'rsi_line',
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcRsiArray(closes, len),
          },
        ];
        break;
      }

      case 'macd': {
        const fast = getParam(cfg, def, 'fast');
        const slow = getParam(cfg, def, 'slow');
        const signalLen = getParam(cfg, def, 'signal');
        const emaFast = calcEmaArray(closes, fast);
        const emaSlow = calcEmaArray(closes, slow);
        const macdLine = new Float64Array(n).fill(NaN);
        for (let i = 0; i < n; i++) {
          if (Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) {
            macdLine[i] = emaFast[i] - emaSlow[i];
          }
        }
        const signalLine = calcEmaArray(macdLine, signalLen);
        const hist = new Float64Array(n).fill(NaN);
        const barColors: (string | undefined)[] = new Array(n);
        for (let i = 0; i < n; i++) {
          if (Number.isFinite(macdLine[i]) && Number.isFinite(signalLine[i])) {
            hist[i] = macdLine[i] - signalLine[i];
            const prev = i > 0 ? hist[i - 1] : 0;
            if (hist[i] >= 0) {
              barColors[i] = hist[i] >= prev ? 'rgba(16, 185, 129, 0.85)' : 'rgba(16, 185, 129, 0.42)';
            } else {
              barColors[i] = hist[i] <= prev ? 'rgba(244, 63, 94, 0.85)' : 'rgba(244, 63, 94, 0.42)';
            }
          }
        }
        series = [
          { key: 'macd_hist', label: 'Hist', color: '#10B981', seriesType: 'histogram', values: hist, barColors },
          { key: 'macd_line', label: 'MACD', color: '#3B82F6', seriesType: 'line', lineWidth: 2, values: macdLine },
          { key: 'macd_sig', label: 'Signal', color: '#F59E0B', seriesType: 'line', lineWidth: 1, values: signalLine },
        ];
        break;
      }

      case 'stoch': {
        const kLen = Math.max(2, Math.round(getParam(cfg, def, 'kLength')));
        const kSmooth = Math.max(1, Math.round(getParam(cfg, def, 'kSmooth')));
        const dSmooth = Math.max(1, Math.round(getParam(cfg, def, 'dSmooth')));
        const rawK = new Float64Array(n).fill(NaN);
        for (let i = kLen - 1; i < n; i++) {
          let hi = -Infinity;
          let lo = Infinity;
          for (let j = i - kLen + 1; j <= i; j++) {
            if (highs[j] > hi) hi = highs[j];
            if (lows[j] < lo) lo = lows[j];
          }
          const span = hi - lo;
          rawK[i] = span > 0 ? ((closes[i] - lo) / span) * 100 : 50;
        }
        const kLine = kSmooth > 1 ? calcSmaArray(rawK, kSmooth) : rawK;
        const dLine = dSmooth > 1 ? calcSmaArray(kLine, dSmooth) : kLine;
        series = [
          { key: 'stoch_k', label: '%K', color: '#06B6D4', seriesType: 'line', lineWidth: 2, values: kLine },
          { key: 'stoch_d', label: '%D', color: '#F97316', seriesType: 'line', lineWidth: 1, values: dLine },
        ];
        break;
      }

      case 'stochRsi': {
        const rsiLen = Math.max(2, Math.round(getParam(cfg, def, 'rsiLen')));
        const stochLen = Math.max(2, Math.round(getParam(cfg, def, 'stochLen')));
        const kSmooth = Math.max(1, Math.round(getParam(cfg, def, 'kSmooth')));
        const dSmooth = Math.max(1, Math.round(getParam(cfg, def, 'dSmooth')));
        const rsi = calcRsiArray(closes, rsiLen);
        const raw = new Float64Array(n).fill(NaN);
        for (let i = stochLen - 1; i < n; i++) {
          let hi = -Infinity;
          let lo = Infinity;
          let ok = true;
          for (let j = i - stochLen + 1; j <= i; j++) {
            const v = rsi[j];
            if (!Number.isFinite(v)) {
              ok = false;
              break;
            }
            if (v > hi) hi = v;
            if (v < lo) lo = v;
          }
          if (ok) {
            const span = hi - lo;
            raw[i] = span > 0 ? ((rsi[i] - lo) / span) * 100 : 50;
          }
        }
        const kLine = calcSmaArray(raw, kSmooth);
        const dLine = calcSmaArray(kLine, dSmooth);
        series = [
          { key: 'srsi_k', label: '%K', color: '#EC4899', seriesType: 'line', lineWidth: 2, values: kLine },
          { key: 'srsi_d', label: '%D', color: '#F59E0B', seriesType: 'line', lineWidth: 1, values: dLine },
        ];
        break;
      }

      case 'cci': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const tp = new Float64Array(n);
        for (let i = 0; i < n; i++) tp[i] = (highs[i] + lows[i] + closes[i]) / 3;
        const smaTp = calcSmaArray(tp, len);
        const out = new Float64Array(n).fill(NaN);
        for (let i = len - 1; i < n; i++) {
          const mean = smaTp[i];
          if (!Number.isFinite(mean)) continue;
          let mad = 0;
          for (let j = i - len + 1; j <= i; j++) mad += Math.abs(tp[j] - mean);
          mad /= len;
          out[i] = mad > 0 ? (tp[i] - mean) / (0.015 * mad) : 0;
        }
        series = [
          { key: 'cci_line', label: titleWithParams, color: def.accentColor, seriesType: 'line', lineWidth: 2, values: out },
        ];
        break;
      }

      case 'willr': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const out = new Float64Array(n).fill(NaN);
        for (let i = len - 1; i < n; i++) {
          let hi = -Infinity;
          let lo = Infinity;
          for (let j = i - len + 1; j <= i; j++) {
            if (highs[j] > hi) hi = highs[j];
            if (lows[j] < lo) lo = lows[j];
          }
          const span = hi - lo;
          out[i] = span > 0 ? ((hi - closes[i]) / span) * -100 : -50;
        }
        series = [
          { key: 'willr_line', label: titleWithParams, color: def.accentColor, seriesType: 'line', lineWidth: 2, values: out },
        ];
        break;
      }

      case 'ao': {
        const fast = Math.max(2, Math.round(getParam(cfg, def, 'fast')));
        const slow = Math.max(fast + 1, Math.round(getParam(cfg, def, 'slow')));
        const hl2 = new Float64Array(n);
        for (let i = 0; i < n; i++) hl2[i] = (highs[i] + lows[i]) / 2;
        const smaFast = calcSmaArray(hl2, fast);
        const smaSlow = calcSmaArray(hl2, slow);
        const out = new Float64Array(n).fill(NaN);
        const barColors: (string | undefined)[] = new Array(n);
        for (let i = 0; i < n; i++) {
          if (Number.isFinite(smaFast[i]) && Number.isFinite(smaSlow[i])) {
            out[i] = smaFast[i] - smaSlow[i];
            const prev = i > 0 ? out[i - 1] : 0;
            barColors[i] = out[i] >= prev ? 'rgba(16, 185, 129, 0.85)' : 'rgba(244, 63, 94, 0.85)';
          }
        }
        series = [
          { key: 'ao_hist', label: 'AO', color: '#22C55E', seriesType: 'histogram', values: out, barColors },
        ];
        break;
      }

      case 'adx': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const tr = getTr();
        const plusDm = new Float64Array(n);
        const minusDm = new Float64Array(n);
        for (let i = 1; i < n; i++) {
          const up = highs[i] - highs[i - 1];
          const down = lows[i - 1] - lows[i];
          plusDm[i] = up > down && up > 0 ? up : 0;
          minusDm[i] = down > up && down > 0 ? down : 0;
        }
        const atr = calcRmaArray(tr, len);
        const smPlus = calcRmaArray(plusDm, len);
        const smMinus = calcRmaArray(minusDm, len);
        const plusDi = new Float64Array(n).fill(NaN);
        const minusDi = new Float64Array(n).fill(NaN);
        const dx = new Float64Array(n).fill(NaN);

        for (let i = 0; i < n; i++) {
          if (Number.isFinite(atr[i]) && atr[i] > 0 && Number.isFinite(smPlus[i]) && Number.isFinite(smMinus[i])) {
            plusDi[i] = (100 * smPlus[i]) / atr[i];
            minusDi[i] = (100 * smMinus[i]) / atr[i];
            const denom = plusDi[i] + minusDi[i];
            dx[i] = denom > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / denom : 0;
          }
        }
        const adxLine = calcRmaArray(dx, len);
        series = [
          { key: 'adx_main', label: 'ADX', color: '#F43F5E', seriesType: 'line', lineWidth: 2, values: adxLine },
          { key: 'adx_pdi', label: '+DI', color: '#10B981', seriesType: 'line', lineWidth: 1, values: plusDi },
          { key: 'adx_mdi', label: '-DI', color: '#F59E0B', seriesType: 'line', lineWidth: 1, values: minusDi },
        ];
        break;
      }

      case 'atr': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        series = [
          {
            key: 'atr_line',
            label: titleWithParams,
            color: def.accentColor,
            seriesType: 'line',
            lineWidth: 2,
            values: calcRmaArray(getTr(), len),
          },
        ];
        break;
      }

      case 'obv': {
        const out = new Float64Array(n);
        out[0] = volumes[0];
        for (let i = 1; i < n; i++) {
          if (closes[i] > closes[i - 1]) out[i] = out[i - 1] + volumes[i];
          else if (closes[i] < closes[i - 1]) out[i] = out[i - 1] - volumes[i];
          else out[i] = out[i - 1];
        }
        series = [
          { key: 'obv_line', label: 'OBV', color: def.accentColor, seriesType: 'line', lineWidth: 2, values: out },
        ];
        break;
      }

      case 'mfi': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const tp = new Float64Array(n);
        const pos = new Float64Array(n);
        const neg = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          tp[i] = (highs[i] + lows[i] + closes[i]) / 3;
          if (i > 0) {
            const mf = tp[i] * volumes[i];
            if (tp[i] > tp[i - 1]) pos[i] = mf;
            else if (tp[i] < tp[i - 1]) neg[i] = mf;
          }
        }
        const out = new Float64Array(n).fill(NaN);
        let sumPos = 0;
        let sumNeg = 0;
        for (let i = 1; i < n; i++) {
          sumPos += pos[i];
          sumNeg += neg[i];
          if (i > len) {
            sumPos -= pos[i - len];
            sumNeg -= neg[i - len];
          }
          if (i >= len) {
            out[i] = sumNeg === 0 ? 100 : 100 - 100 / (1 + sumPos / sumNeg);
          }
        }
        series = [
          { key: 'mfi_line', label: titleWithParams, color: def.accentColor, seriesType: 'line', lineWidth: 2, values: out },
        ];
        break;
      }

      case 'cmf': {
        const len = Math.max(2, Math.round(getParam(cfg, def, 'length')));
        const mfv = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          const span = highs[i] - lows[i];
          const mult = span > 0 ? (closes[i] - lows[i] - (highs[i] - closes[i])) / span : 0;
          mfv[i] = mult * volumes[i];
        }
        const out = new Float64Array(n).fill(NaN);
        let sumMfv = 0;
        let sumVol = 0;
        for (let i = 0; i < n; i++) {
          sumMfv += mfv[i];
          sumVol += volumes[i];
          if (i >= len) {
            sumMfv -= mfv[i - len];
            sumVol -= volumes[i - len];
          }
          if (i >= len - 1) {
            out[i] = sumVol > 0 ? sumMfv / sumVol : 0;
          }
        }
        series = [
          { key: 'cmf_line', label: titleWithParams, color: def.accentColor, seriesType: 'line', lineWidth: 2, values: out },
        ];
        break;
      }
    }

    // Apply optional real-time user style overrides (color, lineWidth, lineStyle)
    if (cfg.color || cfg.lineWidth || cfg.lineStyle) {
      let primaryColored = false;
      series = series.map((s) => {
        if (s.seriesType === 'histogram') return s;
        const next: ComputedIndicatorSeries = { ...s };
        if (cfg.color && !primaryColored) {
          next.color = cfg.color;
          // If user picked a custom color on a single-series indicator that uses barColors (e.g. PSAR/SuperTrend),
          // keep SuperTrend dual-trend coloring intact unless it's not supertrend
          if (def.id !== 'supertrend' && def.id !== 'psar') {
            next.barColors = undefined;
          }
          primaryColored = true;
        }
        if (cfg.lineWidth && s.seriesType === 'line') {
          next.lineWidth = cfg.lineWidth;
        }
        if (cfg.lineStyle && s.seriesType === 'line') {
          next.lineStyle = cfg.lineStyle;
        }
        return next;
      });
    }

    results.push({
      definition: def,
      config: cfg,
      titleWithParams,
      series,
      ...(pineError ? { pineError } : {}),
    });
  }

  return results;
}

// =========================================================================
// Pine Script v5 Source Generator for All 29 Built-in Indicators
// =========================================================================

export function generateIndicatorPineScript(config: ActiveIndicatorConfig): string {
  const def = DEFINITION_MAP.get(config.id);
  if (!def) return '';

  const p = (key: string): number => getParam(config, def, key);
  const col = `"${config.color ?? def.accentColor}"`;
  const lw = config.lineWidth ?? 2;

  switch (def.id) {
    case 'ema9':
    case 'ema20':
    case 'ema50':
    case 'ema200': {
      const len = p('length');
      return `//@version=5
indicator("EMA (${len})", overlay=true)
len = input.int(${len}, "دوره EMA")
src = input.source(close, "منبع")
out = ta.ema(src, len)
plot(out, title="EMA", color=${col}, linewidth=${lw})`;
    }

    case 'sma20':
    case 'sma50':
    case 'sma200': {
      const len = p('length');
      return `//@version=5
indicator("SMA (${len})", overlay=true)
len = input.int(${len}, "دوره SMA")
src = input.source(close, "منبع")
out = ta.sma(src, len)
plot(out, title="SMA", color=${col}, linewidth=${lw})`;
    }

    case 'wma20': {
      const len = p('length');
      return `//@version=5
indicator("WMA (${len})", overlay=true)
len = input.int(${len}, "دوره WMA")
out = ta.wma(close, len)
plot(out, title="WMA", color=${col}, linewidth=${lw})`;
    }

    case 'hma20': {
      const len = p('length');
      return `//@version=5
indicator("HMA (${len})", overlay=true)
len = input.int(${len}, "دوره Hull MA")
out = ta.hma(close, len)
plot(out, title="HMA", color=${col}, linewidth=${lw})`;
    }

    case 'vwap':
      return `//@version=5
indicator("VWAP", overlay=true)
v = ta.vwap(hlc3)
plot(v, title="VWAP", color=${col}, linewidth=${lw})`;

    case 'bb': {
      const len = p('length');
      const mult = p('mult');
      return `//@version=5
indicator("Bollinger Bands (${len}, ${mult})", overlay=true)
len = input.int(${len}, "دوره")
mult = input.float(${mult}, "ضریب انحراف")
[basis, upper, lower] = ta.bb(close, len, mult)
plot(upper, title="BB بالا", color=${col}, linewidth=1)
plot(basis, title="BB میانی", color="#F59E0B", linewidth=1, style=plot.style_dashed)
plot(lower, title="BB پایین", color=${col}, linewidth=1)`;
    }

    case 'ichimoku': {
      const tLen = p('tenkan');
      const kLen = p('kijun');
      const bLen = p('senkouB');
      return `//@version=5
indicator("Ichimoku (${tLen}, ${kLen}, ${bLen})", overlay=true)
tenkanLen = input.int(${tLen}, "تنکان")
kijunLen = input.int(${kLen}, "کیجون")
senkouBLen = input.int(${bLen}, "سنکو B")
tenkan = (ta.highest(high, tenkanLen) + ta.lowest(low, tenkanLen)) / 2
kijun = (ta.highest(high, kijunLen) + ta.lowest(low, kijunLen)) / 2
spanA = (tenkan + kijun) / 2
spanB = (ta.highest(high, senkouBLen) + ta.lowest(low, senkouBLen)) / 2
plot(tenkan, title="Tenkan", color="#38BDF8", linewidth=1)
plot(kijun, title="Kijun", color="#F43F5E", linewidth=1)
plot(spanA, title="Span A", color="#10B981", linewidth=1, style=plot.style_dashed)
plot(spanB, title="Span B", color="#EF4444", linewidth=1, style=plot.style_dashed)`;
    }

    case 'supertrend': {
      const period = p('period');
      const mult = p('mult');
      return `//@version=5
indicator("SuperTrend (${period}, ${mult})", overlay=true)
atrLen = input.int(${period}, "دوره ATR")
factor = input.float(${mult}, "ضریب")
[st, dir] = ta.supertrend(factor, atrLen)
plot(st, title="SuperTrend", color=dir > 0 ? "#10B981" : "#F43F5E", linewidth=${lw})`;
    }

    case 'psar': {
      const step = p('step');
      const maxStep = p('maxStep');
      return `//@version=5
indicator("Parabolic SAR (${step}, ${maxStep})", overlay=true)
start = input.float(${step}, "شروع / گام")
maxVal = input.float(${maxStep}, "حداکثر")
sarVal = ta.sar(start, start, maxVal)
plot(sarVal, title="PSAR", color=close >= sarVal ? "#10B981" : "#F43F5E", style=plot.style_circles)`;
    }

    case 'keltner': {
      const len = p('length');
      const mult = p('mult');
      return `//@version=5
indicator("Keltner Channels (${len}, ${mult})", overlay=true)
len = input.int(${len}, "دوره")
mult = input.float(${mult}, "ضریب ATR")
[mid, upper, lower] = ta.kc(close, len, mult)
plot(upper, title="KC بالا", color=${col}, linewidth=1)
plot(mid, title="KC میانی", color="#A78BFA", linewidth=1, style=plot.style_dashed)
plot(lower, title="KC پایین", color=${col}, linewidth=1)`;
    }

    case 'donchian': {
      const len = p('length');
      return `//@version=5
indicator("Donchian Channels (${len})", overlay=true)
len = input.int(${len}, "دوره")
upper = ta.highest(high, len)
lower = ta.lowest(low, len)
mid = (upper + lower) / 2
plot(upper, title="DC سقف", color=${col}, linewidth=1)
plot(mid, title="DC میانی", color="#38BDF8", linewidth=1, style=plot.style_dashed)
plot(lower, title="DC کف", color=${col}, linewidth=1)`;
    }

    case 'pivots':
      return `//@version=5
indicator("Pivot Points", overlay=true)
[piv, r1, s1] = ta.pivots()
plot(r1, title="R1", color="#F43F5E", linewidth=1, style=plot.style_dotted)
plot(piv, title="Pivot", color=${col}, linewidth=1, style=plot.style_dashed)
plot(s1, title="S1", color="#10B981", linewidth=1, style=plot.style_dotted)`;

    case 'rsi': {
      const len = p('length');
      return `//@version=5
indicator("RSI (${len})", overlay=false)
len = input.int(${len}, "دوره RSI")
rsiVal = ta.rsi(close, len)
plot(rsiVal, title="RSI", color=${col}, linewidth=${lw})
hline(70, title="70", color="#F43F5E")
hline(50, title="50", color="#94A3B8")
hline(30, title="30", color="#10B981")`;
    }

    case 'macd': {
      const fast = p('fast');
      const slow = p('slow');
      const signal = p('signal');
      return `//@version=5
indicator("MACD (${fast}, ${slow}, ${signal})", overlay=false)
fastLen = input.int(${fast}, "سریع")
slowLen = input.int(${slow}, "کند")
sigLen = input.int(${signal}, "سیگنال")
[macdLine, signalLine, hist] = ta.macd(close, fastLen, slowLen, sigLen)
plot(hist, title="Hist", color=hist >= 0 ? "#10B981" : "#F43F5E", style=plot.style_histogram)
plot(macdLine, title="MACD", color=${col}, linewidth=${lw})
plot(signalLine, title="Signal", color="#F59E0B", linewidth=1)
hline(0, title="0", color="#94A3B8")`;
    }

    case 'stoch': {
      const kLen = p('kLength');
      const kSm = p('kSmooth');
      const dSm = p('dSmooth');
      return `//@version=5
indicator("Stochastic (${kLen}, ${kSm}, ${dSm})", overlay=false)
kLen = input.int(${kLen}, "دوره K")
kSmooth = input.int(${kSm}, "هموار K")
dSmooth = input.int(${dSm}, "دوره D")
k = ta.sma(ta.stoch(close, high, low, kLen), kSmooth)
d = ta.sma(k, dSmooth)
plot(k, title="%K", color=${col}, linewidth=${lw})
plot(d, title="%D", color="#F97316", linewidth=1)
hline(80, title="80", color="#F43F5E")
hline(20, title="20", color="#10B981")`;
    }

    case 'stochRsi': {
      const rLen = p('rsiLen');
      const sLen = p('stochLen');
      const kSm = p('kSmooth');
      const dSm = p('dSmooth');
      return `//@version=5
indicator("Stoch RSI (${rLen}, ${sLen}, ${kSm}, ${dSm})", overlay=false)
rsiLen = input.int(${rLen}, "دوره RSI")
stochLen = input.int(${sLen}, "دوره Stoch")
kSmooth = input.int(${kSm}, "K")
dSmooth = input.int(${dSm}, "D")
r = ta.rsi(close, rsiLen)
k = ta.sma(ta.stoch(r, r, r, stochLen), kSmooth)
d = ta.sma(k, dSmooth)
plot(k, title="%K", color=${col}, linewidth=${lw})
plot(d, title="%D", color="#F59E0B", linewidth=1)
hline(80, title="80", color="#F43F5E")
hline(20, title="20", color="#10B981")`;
    }

    case 'cci': {
      const len = p('length');
      return `//@version=5
indicator("CCI (${len})", overlay=false)
len = input.int(${len}, "دوره CCI")
out = ta.cci(hlc3, len)
plot(out, title="CCI", color=${col}, linewidth=${lw})
hline(100, title="+100", color="#F43F5E")
hline(0, title="0", color="#94A3B8")
hline(-100, title="-100", color="#10B981")`;
    }

    case 'willr': {
      const len = p('length');
      return `//@version=5
indicator("Williams %R (${len})", overlay=false)
len = input.int(${len}, "دوره")
out = ta.wpr(len)
plot(out, title="%R", color=${col}, linewidth=${lw})
hline(-20, title="-20", color="#F43F5E")
hline(-80, title="-80", color="#10B981")`;
    }

    case 'ao': {
      const fast = p('fast');
      const slow = p('slow');
      return `//@version=5
indicator("Awesome Oscillator (${fast}, ${slow})", overlay=false)
fast = input.int(${fast}, "سریع")
slow = input.int(${slow}, "کند")
ao = ta.sma(hl2, fast) - ta.sma(hl2, slow)
plot(ao, title="AO", color=ao >= ao[1] ? "#10B981" : "#F43F5E", style=plot.style_histogram)
hline(0, title="0", color="#94A3B8")`;
    }

    case 'adx': {
      const len = p('length');
      return `//@version=5
indicator("ADX / DMI (${len})", overlay=false)
len = input.int(${len}, "دوره")
[plusDI, minusDI, adxVal] = ta.dmi(len, len)
plot(adxVal, title="ADX", color=${col}, linewidth=${lw})
plot(plusDI, title="+DI", color="#10B981", linewidth=1)
plot(minusDI, title="-DI", color="#F59E0B", linewidth=1)
hline(25, title="25", color="#F59E0B")`;
    }

    case 'atr': {
      const len = p('length');
      return `//@version=5
indicator("ATR (${len})", overlay=false)
len = input.int(${len}, "دوره ATR")
out = ta.atr(len)
plot(out, title="ATR", color=${col}, linewidth=${lw})`;
    }

    case 'obv':
      return `//@version=5
indicator("OBV", overlay=false)
plot(ta.obv, title="OBV", color=${col}, linewidth=${lw})`;

    case 'mfi': {
      const len = p('length');
      return `//@version=5
indicator("MFI (${len})", overlay=false)
len = input.int(${len}, "دوره MFI")
out = ta.mfi(hlc3, len)
plot(out, title="MFI", color=${col}, linewidth=${lw})
hline(80, title="80", color="#F43F5E")
hline(20, title="20", color="#10B981")`;
    }

    case 'cmf': {
      const len = p('length');
      return `//@version=5
indicator("CMF (${len})", overlay=false)
len = input.int(${len}, "دوره CMF")
out = ta.cmf(len)
plot(out, title="CMF", color=${col}, linewidth=${lw})
hline(0, title="0", color="#94A3B8")`;
    }

    default:
      return `//@version=5
indicator("${def.shortName}", overlay=${def.placement === 'overlay'})
plot(close, title="${def.shortName}", color=${col}, linewidth=${lw})`;
  }
}
