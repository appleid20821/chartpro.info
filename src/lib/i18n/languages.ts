export type LanguageCode = 'en' | 'fa' | 'ar' | 'tr' | 'ru' | 'zh';

export interface LanguageMeta {
  code: LanguageCode;
  shortLabel: string;
  nativeName: string;
  englishName: string;
  dir: 'ltr' | 'rtl';
  locale: string;
}

export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export const SUPPORTED_LANGUAGES: readonly LanguageMeta[] = [
  {
    code: 'en',
    shortLabel: 'EN',
    nativeName: 'English',
    englishName: 'English',
    dir: 'ltr',
    locale: 'en-US',
  },
  {
    code: 'fa',
    shortLabel: 'FA',
    nativeName: 'فارسی',
    englishName: 'Persian',
    dir: 'rtl',
    locale: 'fa-IR',
  },
  {
    code: 'ar',
    shortLabel: 'AR',
    nativeName: 'العربية',
    englishName: 'Arabic',
    dir: 'rtl',
    locale: 'ar-SA',
  },
  {
    code: 'tr',
    shortLabel: 'TR',
    nativeName: 'Türkçe',
    englishName: 'Turkish',
    dir: 'ltr',
    locale: 'tr-TR',
  },
  {
    code: 'ru',
    shortLabel: 'RU',
    nativeName: 'Русский',
    englishName: 'Russian',
    dir: 'ltr',
    locale: 'ru-RU',
  },
  {
    code: 'zh',
    shortLabel: 'ZH',
    nativeName: '中文',
    englishName: 'Chinese',
    dir: 'ltr',
    locale: 'zh-CN',
  },
] as const;

export const VALID_LANGUAGE_CODES: readonly LanguageCode[] = SUPPORTED_LANGUAGES.map((l) => l.code);

export function isValidLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && (VALID_LANGUAGE_CODES as readonly string[]).includes(value);
}

export function sanitizeLanguage(value: unknown): LanguageCode {
  return isValidLanguageCode(value) ? value : DEFAULT_LANGUAGE;
}

export function getLanguageMeta(code: LanguageCode): LanguageMeta {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}
