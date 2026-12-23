export type SiteThemeId =
  | 'midnight'
  | 'obsidian'
  | 'emerald_desk'
  | 'amber_terminal'
  | 'nordic_light'
  | 'ivory_desk';

export type SiteLayoutId = 'classic' | 'split_right' | 'split_left' | 'compact_focus';

export interface SiteThemeDefinition {
  id: SiteThemeId;
  name: string;
  subtitle: string;
  mode: 'dark' | 'light';
  swatches: {
    canvas: string;
    surface: string;
    border: string;
    accent: string;
    text: string;
  };
}

export interface SiteLayoutDefinition {
  id: SiteLayoutId;
  name: string;
  subtitle: string;
}

export type SignalBorderSpeed = 'slow' | 'normal' | 'fast';

export interface SiteAppearanceConfig {
  themeId: SiteThemeId;
  layoutId: SiteLayoutId;
  multiChartSignalBorderAlert?: boolean;
  multiChartSignalBorderColor?: string;
  multiChartSignalBorderSpeed?: SignalBorderSpeed;
}

export const SIGNAL_BORDER_COLOR_PRESETS: Array<{ label: string; value: string }> = [
  { label: 'زرد کمرنگ (پیش‌فرض)', value: '#FDE68A' },
  { label: 'طلایی ملایم', value: '#FBBF24' },
  { label: 'سبز نعنایی', value: '#6EE7B7' },
  { label: 'آبی یخی', value: '#7DD3FC' },
  { label: 'نارنجی روشن', value: '#FDBA74' },
  { label: 'صورتی مرجانی', value: '#FDA4AF' },
];

export const SITE_THEMES: SiteThemeDefinition[] = [
  {
    id: 'midnight',
    name: 'آبی شبانه (کلاسیک)',
    subtitle: 'سرمه‌ای عمیق با رنگ تاکیدی آبی روشن',
    mode: 'dark',
    swatches: {
      canvas: '#070A10',
      surface: '#0B0F17',
      border: '#1E2636',
      accent: '#3B82F6',
      text: '#F1F5F9',
    },
  },
  {
    id: 'obsidian',
    name: 'کربن خالص (OLED)',
    subtitle: 'مشکی بسیار تیره و کنتراست بالا با آبی یخی',
    mode: 'dark',
    swatches: {
      canvas: '#030406',
      surface: '#090B10',
      border: '#1C2230',
      accent: '#0EA5E9',
      text: '#F8FAFC',
    },
  },
  {
    id: 'emerald_desk',
    name: 'میز ترید زمردی',
    subtitle: 'سبز-ذغالی آرامش‌بخش مناسب رصد طولانی‌مدت',
    mode: 'dark',
    swatches: {
      canvas: '#050C0A',
      surface: '#091512',
      border: '#183029',
      accent: '#10B981',
      text: '#ECFDF5',
    },
  },
  {
    id: 'amber_terminal',
    name: 'ترمینال طلایی',
    subtitle: 'زغالی گرم با رنگ تاکیدی کهربایی-طلایی',
    mode: 'dark',
    swatches: {
      canvas: '#0A0807',
      surface: '#13100E',
      border: '#2B241E',
      accent: '#F59E0B',
      text: '#FEF3C7',
    },
  },
  {
    id: 'nordic_light',
    name: 'سفید اسکاندیناوی',
    subtitle: 'تم روشن خنک و شفاف برای کار در نور روز',
    mode: 'light',
    swatches: {
      canvas: '#F1F5F9',
      surface: '#FFFFFF',
      border: '#E2E8F0',
      accent: '#2563EB',
      text: '#0F172A',
    },
  },
  {
    id: 'ivory_desk',
    name: 'کاغذی گرم (ضدخستگی)',
    subtitle: 'پس‌زمینه کرم-عاجی ملایم بدون زنندگی نور سفید',
    mode: 'light',
    swatches: {
      canvas: '#EFECE5',
      surface: '#FAF8F3',
      border: '#DDD6C7',
      accent: '#0F766E',
      text: '#1C1917',
    },
  },
];

export const SITE_LAYOUTS: SiteLayoutDefinition[] = [
  {
    id: 'split_left',
    name: 'دوستونه چپ‌چین (پیش‌فرض)',
    subtitle: 'چارت در سمت چپ و ماژول‌های مدیریت سرمایه، استراتژی‌ها و ادیتور در سمت راست',
  },
  {
    id: 'split_right',
    name: 'دوستونه راست‌چین',
    subtitle: 'چارت در سمت راست و ماژول‌های استراتژی و بک‌تست در سمت چپ',
  },
  {
    id: 'classic',
    name: 'استاندارد (عمودی)',
    subtitle: 'چارت تمام‌عرض در بالا و ماژول‌های استراتژی و بک‌تست در پایین',
  },
  {
    id: 'compact_focus',
    name: 'فشرده و متمرکز روی چارت',
    subtitle: 'نوارهای بالایی جمع‌وجورتر برای حداکثر فضای عمودی چارت',
  },
];

export const DEFAULT_SITE_APPEARANCE: SiteAppearanceConfig = {
  themeId: 'midnight',
  layoutId: 'split_left',
  multiChartSignalBorderAlert: true,
  multiChartSignalBorderColor: '#FDE68A',
  multiChartSignalBorderSpeed: 'normal',
};

const STORAGE_KEY = 'ethlab_site_appearance_v3';
const LEGACY_KEYS = ['ethlab_site_appearance_v2', 'ethlab_site_appearance_v1'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeSignalBorderFields(
  parsed: Partial<SiteAppearanceConfig>
): Pick<
  SiteAppearanceConfig,
  'multiChartSignalBorderAlert' | 'multiChartSignalBorderColor' | 'multiChartSignalBorderSpeed'
> {
  const multiChartSignalBorderAlert =
    typeof parsed.multiChartSignalBorderAlert === 'boolean'
      ? parsed.multiChartSignalBorderAlert
      : true;
  const multiChartSignalBorderColor =
    typeof parsed.multiChartSignalBorderColor === 'string' &&
    HEX_COLOR_RE.test(parsed.multiChartSignalBorderColor.trim())
      ? parsed.multiChartSignalBorderColor.trim().toUpperCase()
      : '#FDE68A';
  const multiChartSignalBorderSpeed: SignalBorderSpeed =
    parsed.multiChartSignalBorderSpeed === 'slow' ||
    parsed.multiChartSignalBorderSpeed === 'normal' ||
    parsed.multiChartSignalBorderSpeed === 'fast'
      ? parsed.multiChartSignalBorderSpeed
      : 'normal';
  return {
    multiChartSignalBorderAlert,
    multiChartSignalBorderColor,
    multiChartSignalBorderSpeed,
  };
}

export function getSiteThemeById(themeId: SiteThemeId): SiteThemeDefinition {
  return SITE_THEMES.find((t) => t.id === themeId) ?? SITE_THEMES[0];
}

export function loadSiteAppearance(): SiteAppearanceConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SiteAppearanceConfig>;
      const validTheme = SITE_THEMES.some((t) => t.id === parsed.themeId)
        ? (parsed.themeId as SiteThemeId)
        : DEFAULT_SITE_APPEARANCE.themeId;
      const validLayout = SITE_LAYOUTS.some((l) => l.id === parsed.layoutId)
        ? (parsed.layoutId as SiteLayoutId)
        : DEFAULT_SITE_APPEARANCE.layoutId;
      return {
        themeId: validTheme,
        layoutId: validLayout,
        ...sanitizeSignalBorderFields(parsed),
      };
    }
    for (const legacyKey of LEGACY_KEYS) {
      const legacyRaw = window.localStorage.getItem(legacyKey);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as Partial<SiteAppearanceConfig>;
        const validTheme = SITE_THEMES.some((t) => t.id === legacyParsed.themeId)
          ? (legacyParsed.themeId as SiteThemeId)
          : DEFAULT_SITE_APPEARANCE.themeId;
        return {
          ...DEFAULT_SITE_APPEARANCE,
          themeId: validTheme,
          layoutId: DEFAULT_SITE_APPEARANCE.layoutId,
        };
      }
    }
    return DEFAULT_SITE_APPEARANCE;
  } catch {
    return DEFAULT_SITE_APPEARANCE;
  }
}

export function saveSiteAppearance(config: SiteAppearanceConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export function applySiteAppearanceToDocument(config: SiteAppearanceConfig): boolean {
  const theme = getSiteThemeById(config.themeId);
  const isDark = theme.mode === 'dark';
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.siteTheme = config.themeId;
    root.dataset.siteLayout = config.layoutId;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }
  return isDark;
}
