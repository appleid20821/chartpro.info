import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { apiAdminUpdateSiteSettings, apiGetSiteSettings } from '../lib/accessApi';
import type { SiteSeoSettings } from '../types/access';

interface AdminSiteSeoTabProps {
  onSettingsSaved?: (settings: SiteSeoSettings) => void;
  onError?: (msg: string | null) => void;
  onNotice?: (msg: string | null) => void;
}

const SUGGESTED_KEYWORDS = [
  'چارت زنده ارز دیجیتال',
  'بک‌تست پاین اسکریپت',
  'تریدینگ ویو رایگان',
  'تحلیل تکنیکال فارکس',
  'قیمت لحظه‌ای اتریوم',
  'استراتژی معاملاتی',
  'Crypto Live Chart',
  'Pine Script Backtester',
  'Forex Trading Chart',
  'DEX Screener',
];

export function AdminSiteSeoTab({
  onSettingsSaved,
  onError,
  onNotice,
}: AdminSiteSeoTabProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [siteName, setSiteName] = useState('ETHLab');
  const [siteTagline, setSiteTagline] = useState('');
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [metaKeywords, setMetaKeywords] = useState<string[]>([]);
  const [keywordInput, setKeywordInput] = useState('');
  const [canonicalUrl, setCanonicalUrl] = useState('');
  const [ogImageUrl, setOgImageUrl] = useState('');
  const [googleSiteVerification, setGoogleSiteVerification] = useState('');
  const [robotsIndex, setRobotsIndex] = useState(true);
  const [htmlLang, setHtmlLang] = useState<'fa' | 'en'>('fa');
  const [author, setAuthor] = useState('');
  const [updatedAtMs, setUpdatedAtMs] = useState<number | null>(null);

  const applyFormState = useCallback((s: SiteSeoSettings) => {
    setSiteName(s.siteName || 'ETHLab');
    setSiteTagline(s.siteTagline || '');
    setMetaTitle(s.metaTitle || '');
    setMetaDescription(s.metaDescription || '');
    setMetaKeywords(Array.isArray(s.metaKeywords) ? s.metaKeywords : []);
    setCanonicalUrl(s.canonicalUrl || '');
    setOgImageUrl(s.ogImageUrl || '');
    setGoogleSiteVerification(s.googleSiteVerification || '');
    setRobotsIndex(s.robotsIndex !== false);
    setHtmlLang(s.htmlLang === 'en' ? 'en' : 'fa');
    setAuthor(s.author || '');
    setUpdatedAtMs(s.updatedAtMs ?? null);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const s = await apiGetSiteSettings();
      applyFormState(s);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در دریافت تنظیمات سایت و سئو');
    } finally {
      setLoading(false);
    }
  }, [applyFormState, onError]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const addKeywordsFromInput = (raw: string) => {
    const pieces = raw
      .split(/[,،\n]/g)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!pieces.length) return;
    setMetaKeywords((prev) => {
      const next = [...prev];
      const existing = new Set(prev.map((k) => k.toLowerCase()));
      for (const p of pieces) {
        const clean = p.slice(0, 64);
        if (!existing.has(clean.toLowerCase()) && next.length < 50) {
          existing.add(clean.toLowerCase());
          next.push(clean);
        }
      }
      return next;
    });
    setKeywordInput('');
  };

  const removeKeyword = (kw: string) => {
    setMetaKeywords((prev) => prev.filter((k) => k !== kw));
  };

  const handleSave = async () => {
    const trimmedName = siteName.trim();
    if (!trimmedName) {
      onError?.('نام سایت نمی‌تواند خالی باشد.');
      return;
    }

    // Also include any unsaved text currently typed in keywordInput
    let finalKeywords = [...metaKeywords];
    if (keywordInput.trim()) {
      const extra = keywordInput
        .split(/[,،\n]/g)
        .map((p) => p.trim())
        .filter(Boolean);
      const seen = new Set(finalKeywords.map((k) => k.toLowerCase()));
      for (const item of extra) {
        if (!seen.has(item.toLowerCase()) && finalKeywords.length < 50) {
          seen.add(item.toLowerCase());
          finalKeywords.push(item.slice(0, 64));
        }
      }
      setKeywordInput('');
    }

    setSaving(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const saved = await apiAdminUpdateSiteSettings({
        siteName: trimmedName,
        siteTagline: siteTagline.trim(),
        metaTitle: metaTitle.trim() || trimmedName,
        metaDescription: metaDescription.trim(),
        metaKeywords: finalKeywords,
        canonicalUrl: canonicalUrl.trim(),
        ogImageUrl: ogImageUrl.trim(),
        googleSiteVerification: googleSiteVerification.trim(),
        robotsIndex,
        htmlLang,
        author: author.trim() || trimmedName,
      });
      applyFormState(saved);
      onSettingsSaved?.(saved);
      onNotice?.('نام سایت و تنظیمات سئو و متای گوگل با موفقیت ذخیره و اعمال شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات سایت.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        در حال بارگذاری تنظیمات سایت و سئو...
      </div>
    );
  }

  const previewUrl = canonicalUrl.trim() || (typeof window !== 'undefined' ? window.location.origin : 'https://example.com');
  const previewTitle = metaTitle.trim() || siteName.trim() || 'ETHLab';
  const previewDesc =
    metaDescription.trim() ||
    'توضیحات متای سایت برای نمایش در نتایج جستجوی گوگل در اینجا قرار می‌گیرد.';
  const titleLen = previewTitle.length;
  const descLen = metaDescription.trim().length;

  return (
    <div className="space-y-5">
      {/* Section 1: Site Identity / Brand Name */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-500" />
              نام و هویت سایت
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              با تغییر نام سایت، لوگو متنی بالای صفحه، عنوان تب مرورگر و متا تگ‌های OpenGraph / Schema.org به صورت آنی به‌روز می‌شوند.
            </p>
          </div>
          {updatedAtMs && (
            <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
              آخرین ذخیره: {new Date(updatedAtMs).toLocaleTimeString('fa-IR')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              نام سایت (Brand / Site Name) *
            </label>
            <input
              type="text"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              maxLength={60}
              placeholder="مثلاً: ETHLab یا تریدپرو"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              زیرعنوان / شعار سایت (Tagline)
            </label>
            <input
              type="text"
              value={siteTagline}
              onChange={(e) => setSiteTagline(e.target.value)}
              maxLength={140}
              placeholder="پلتفرم تحلیل چارت زنده کریپتو، فارکس و بک‌تست پاین اسکریپت"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>
      </div>

      {/* Section 2: Google Search Engine SEO Meta Settings */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Search className="w-4 h-4 text-emerald-500" />
              تنظیمات سئو و متا برای موتور جستجوی گوگل (Google SEO)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              این متا تگ‌ها مستقیماً در سورس HTML سمت سرور (برای ربات گوگل) و فایل‌های robots.txt و sitemap.xml تزریق می‌شوند.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <a
              href="/robots.txt"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors"
            >
              robots.txt
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="/sitemap.xml"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:text-sky-500 transition-colors"
            >
              sitemap.xml
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* Meta Title */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              عنوان صفحه در گوگل (Meta Title)
            </label>
            <span
              className={`text-[10px] font-mono-num ${
                titleLen >= 30 && titleLen <= 65
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {titleLen} / 60 کاراکتر (ایده‌آل: ۳۰ تا ۶۰)
            </span>
          </div>
          <input
            type="text"
            value={metaTitle}
            onChange={(e) => setMetaTitle(e.target.value)}
            maxLength={120}
            placeholder="مثلاً: نام سایت — چارت زنده ارز دیجیتال، فارکس و بک‌تست استراتژی"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* Meta Description */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              توضیحات متا برای گوگل (Meta Description)
            </label>
            <span
              className={`text-[10px] font-mono-num ${
                descLen >= 110 && descLen <= 165
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {descLen} / 160 کاراکتر (ایده‌آل: ۱۲۰ تا ۱۶۰)
            </span>
          </div>
          <textarea
            rows={3}
            value={metaDescription}
            onChange={(e) => setMetaDescription(e.target.value)}
            maxLength={320}
            placeholder="توضیح کوتاه و جذاب درباره امکانات سایت برای نمایش زیر لینک سایت در نتایج گوگل..."
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 resize-y"
          />
        </div>

        {/* Meta Keywords (Tag Chips) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-emerald-500" />
              کلمات کلیدی خاص برای جستجوگر گوگل (Meta Keywords)
            </label>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              {metaKeywords.length} / 50 کلمه کلیدی
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addKeywordsFromInput(keywordInput);
                }
              }}
              placeholder="کلمه کلیدی را بنویسید و Enter بزنید (یا با ویرگول جدا کنید)..."
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => addKeywordsFromInput(keywordInput)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              افزودن
            </button>
          </div>

          {/* Active Keyword Chips */}
          {metaKeywords.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 p-2.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white/70 dark:bg-[#0B0F17]">
              {metaKeywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    onClick={() => removeKeyword(kw)}
                    className="hover:text-rose-500 transition-colors"
                    title="حذف کلمه کلیدی"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">هنوز کلمه کلیدی ثبت نشده است.</p>
          )}

          {/* Quick Keyword Suggestions */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">پیشنهاد سریع:</span>
            {SUGGESTED_KEYWORDS.filter(
              (sk) => !metaKeywords.some((k) => k.toLowerCase() === sk.toLowerCase())
            )
              .slice(0, 6)
              .map((sk) => (
                <button
                  key={sk}
                  type="button"
                  onClick={() => addKeywordsFromInput(sk)}
                  className="px-2 py-0.5 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-400 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-300 transition-colors"
                >
                  + {sk}
                </button>
              ))}
          </div>
        </div>

        {/* Advanced Google & Social Meta Fields */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              آدرس دامنه اصلی (Canonical URL)
            </label>
            <input
              type="text"
              dir="ltr"
              value={canonicalUrl}
              onChange={(e) => setCanonicalUrl(e.target.value)}
              placeholder="https://yourdomain.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              کد تایید Google Search Console
            </label>
            <input
              type="text"
              dir="ltr"
              value={googleSiteVerification}
              onChange={(e) => setGoogleSiteVerification(e.target.value)}
              placeholder="مقدار content متای google-site-verification"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              آدرس تصویر اشتراک‌گذاری (OG / Twitter Image URL)
            </label>
            <input
              type="text"
              dir="ltr"
              value={ogImageUrl}
              onChange={(e) => setOgImageUrl(e.target.value)}
              placeholder="https://yourdomain.com/og-banner.png"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                نام نویسنده / برند (Author)
              </label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                maxLength={80}
                placeholder={siteName || 'ETHLab'}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                زبان متا (HTML Lang)
              </label>
              <select
                value={htmlLang}
                onChange={(e) => setHtmlLang(e.target.value === 'en' ? 'en' : 'fa')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="fa">فارسی (fa)</option>
                <option value="en">انگلیسی (en)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Robots Indexing Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17]">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              اجازه ایندکس در گوگل و موتورهای جستجو (Robots)
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {robotsIndex
                ? 'فعال (index, follow): گوگل و سایر موتورهای جستجو اجازه ثبت سایت را دارند.'
                : 'غیرفعال (noindex, nofollow): از موتورهای جستجو خواسته می‌شود سایت را ایندکس نکنند.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRobotsIndex((v) => !v)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              robotsIndex
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-rose-600 hover:bg-rose-500 text-white'
            }`}
          >
            {robotsIndex ? 'ایندکس گوگل: فعال' : 'ایندکس گوگل: غیرفعال'}
          </button>
        </div>
      </div>

      {/* Section 3: Live Google Search Result Snippet Preview */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1320] space-y-2.5">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <Globe className="w-3.5 h-3.5 text-blue-500" />
          پیش‌نمایش نحوه نمایش سایت در نتایج جستجوی گوگل
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#111827] border border-slate-200/80 dark:border-[#1F2937] space-y-1">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-blue-600/20 text-blue-500 flex items-center justify-center text-[10px] font-bold">
              {(siteName || 'E').slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                {siteName || 'ETHLab'}
              </p>
              <p dir="ltr" className="text-[10px] text-slate-500 dark:text-slate-400 truncate text-right font-mono-num">
                {previewUrl}
              </p>
            </div>
          </div>
          <p className="text-sm font-semibold text-blue-700 dark:text-blue-400 leading-snug pt-0.5">
            {previewTitle}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
            {previewDesc}
          </p>
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={() => void loadSettings()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] transition-colors disabled:opacity-60"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          بازخوانی
        </button>

        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          ذخیره نام سایت و تنظیمات سئو
        </button>
      </div>
    </div>
  );
}
