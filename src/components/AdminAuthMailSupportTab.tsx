import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  apiAdminGetAuthMailSettings,
  apiAdminTestSmtpEmail,
  apiAdminTestSupportBot,
  apiAdminUpdateAuthMailSettings,
} from '../lib/accessApi';
import type { AuthMailSupportSettingsView } from '../types/access';

interface AdminAuthMailSupportTabProps {
  defaultTestEmail: string;
  onRequire2faChanged?: (enabled: boolean) => void;
}

export const AdminAuthMailSupportTab: React.FC<AdminAuthMailSupportTabProps> = ({
  defaultTestEmail,
  onRequire2faChanged,
}) => {
  const [settings, setSettings] = useState<AuthMailSupportSettingsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling2fa, setToggling2fa] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testingBot, setTestingBot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Policy fields
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [registrationClosedMessage, setRegistrationClosedMessage] = useState('');
  const [requireEmailVerification, setRequireEmailVerification] = useState(false);
  const [gmailOnlyRegistration, setGmailOnlyRegistration] = useState(true);

  // SMTP fields
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [smtpFrom, setSmtpFrom] = useState('');
  const [testEmailTarget, setTestEmailTarget] = useState(defaultTestEmail || '');

  // Support Telegram Bot fields
  const [supportBotEnabled, setSupportBotEnabled] = useState(true);
  const [supportBotToken, setSupportBotToken] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [supportBotChatId, setSupportBotChatId] = useState('');

  const hydrateFromSettings = (s: AuthMailSupportSettingsView) => {
    setSettings(s);
    setRegistrationEnabled(s.registrationEnabled !== false);
    setRegistrationClosedMessage(s.registrationClosedMessage || '');
    setRequireEmailVerification(s.requireEmailVerification);
    setGmailOnlyRegistration(s.gmailOnlyRegistration);
    setSmtpHost(s.smtpHost || 'smtp.gmail.com');
    setSmtpPort(String(s.smtpPort || 465));
    setSmtpSecure(Boolean(s.smtpSecure));
    setSmtpUser(s.smtpUser || '');
    setSmtpFrom(s.smtpFrom || '');
    setSupportBotEnabled(Boolean(s.supportBotEnabled));
    setSupportBotChatId(s.supportBotChatId || '');
  };

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const s = await apiAdminGetAuthMailSettings();
      hydrateFromSettings(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بارگذاری تنظیمات.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveAll = async (extra?: { clearSmtpPassword?: boolean; clearSupportBotToken?: boolean }) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const portNum = Math.max(1, Math.min(65535, Math.round(Number(smtpPort) || 465)));
      const updated = await apiAdminUpdateAuthMailSettings({
        registrationEnabled,
        registrationClosedMessage: registrationClosedMessage.trim(),
        requireEmailVerification,
        gmailOnlyRegistration,
        smtpHost: smtpHost.trim(),
        smtpPort: portNum,
        smtpSecure,
        smtpUser: smtpUser.trim(),
        ...(smtpPassword.trim() ? { smtpPassword: smtpPassword.trim() } : {}),
        ...(extra?.clearSmtpPassword ? { clearSmtpPassword: true } : {}),
        smtpFrom: smtpFrom.trim(),
        supportBotEnabled,
        ...(supportBotToken.trim() ? { supportBotToken: supportBotToken.trim() } : {}),
        ...(extra?.clearSupportBotToken ? { clearSupportBotToken: true } : {}),
        supportBotChatId: supportBotChatId.trim(),
      });
      hydrateFromSettings(updated);
      onRequire2faChanged?.(updated.requireEmailVerification);
      setSmtpPassword('');
      setSupportBotToken('');
      setNotice('تنظیمات امنیت ثبت‌نام، ایمیل (SMTP) و ربات پشتیبانی با رمزنگاری امن ذخیره شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRequire2fa = async (next: boolean) => {
    const prev = requireEmailVerification;
    setRequireEmailVerification(next);
    setToggling2fa(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiAdminUpdateAuthMailSettings({
        requireEmailVerification: next,
      });
      hydrateFromSettings(updated);
      onRequire2faChanged?.(updated.requireEmailVerification);
      setNotice(
        updated.requireEmailVerification
          ? 'اجبار تایید ۲ مرحله‌ای گوگل (جیمیل) برای ثبت‌نام فعال شد.'
          : 'اجبار تایید ۲ مرحله‌ای غیرفعال شد — ثبت‌نام کاربران به‌صورت مستقیم و بدون تایید ۲ مرحله‌ای انجام می‌شود.'
      );
    } catch (err) {
      setRequireEmailVerification(prev);
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت تایید ۲ مرحله‌ای.');
    } finally {
      setToggling2fa(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    setError(null);
    setNotice(null);
    try {
      // Save unsaved SMTP fields first if user typed a new password/user
      if (smtpPassword.trim() || smtpUser.trim() !== (settings?.smtpUser || '')) {
        const portNum = Math.max(1, Math.min(65535, Math.round(Number(smtpPort) || 465)));
        const saved = await apiAdminUpdateAuthMailSettings({
          smtpHost: smtpHost.trim(),
          smtpPort: portNum,
          smtpSecure,
          smtpUser: smtpUser.trim(),
          ...(smtpPassword.trim() ? { smtpPassword: smtpPassword.trim() } : {}),
          smtpFrom: smtpFrom.trim(),
        });
        hydrateFromSettings(saved);
        setSmtpPassword('');
      }
      const msg = await apiAdminTestSmtpEmail(testEmailTarget.trim() || undefined);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ارسال ایمیل تست ناموفق بود.');
    } finally {
      setTestingEmail(false);
    }
  };

  const handleTestSupportBot = async () => {
    setTestingBot(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await apiAdminTestSupportBot({
        botToken: supportBotToken.trim() || undefined,
        chatId: supportBotChatId.trim() || undefined,
      });
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تست ربات پشتیبانی تلگرام ناموفق بود.');
    } finally {
      setTestingBot(false);
    }
  };

  if (loading && !settings) {
    return (
      <div className="h-52 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
        <span className="text-xs">در حال دریافت تنظیمات ایمیل و ربات پشتیبانی...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. Registration 2FA & Gmail-Only Policy */}
      <div className="p-4 rounded-xl border border-blue-500/25 bg-blue-500/5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-500" />
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              سیاست ثبت‌نام با جیمیل و تایید ۲ مرحله‌ای (OTP)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadSettings()}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#243047] text-slate-500 hover:text-slate-900 dark:hover:text-white"
            title="بارگذاری مجدد"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Registration Open/Closed Master Toggle + Custom Reason Message */}
        <div
          className={`p-3.5 rounded-xl border space-y-3 transition-colors ${
            registrationEnabled
              ? 'border-emerald-500/30 bg-white dark:bg-[#0C111C]'
              : 'border-rose-500/40 bg-rose-500/8 dark:bg-rose-950/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Lock
                  className={`w-4 h-4 ${
                    registrationEnabled ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                />
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  وضعیت منوی ثبت‌نام جدید (ساخت حساب کاربری)
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                    registrationEnabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                  }`}
                >
                  {registrationEnabled ? 'فعال (باز)' : 'غیرفعال (بسته)'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                با غیرفعال کردن این گزینه، امکان ثبت‌نام کاربر جدید در سایت و سرور بسته می‌شود و پیام دلخواه شما با علت و توضیحات در تب «ساخت حساب جدید» نمایش داده می‌شود. کاربران قبلی همچنان می‌توانند وارد شوند.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#121826] cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={registrationEnabled}
                onChange={(e) => setRegistrationEnabled(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {registrationEnabled ? 'ثبت‌نام فعال باشد' : 'ثبت‌نام غیرفعال است'}
              </span>
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                متن پیام و توضیح علت غیرفعال بودن ثبت‌نام (نمایش در منوی «ساخت حساب جدید»)
              </label>
              <span className="text-[10px] font-mono-num text-slate-400">
                {registrationClosedMessage.length} / 600
              </span>
            </div>
            <textarea
              rows={3}
              maxLength={600}
              value={registrationClosedMessage}
              onChange={(e) => setRegistrationClosedMessage(e.target.value)}
              placeholder="مثلاً: ظرفیت ثبت‌نام جدید موقتاً تکمیل شده است. برای دریافت دعوت‌نامه یا اطلاع از زمان بازگشایی، از دکمه پشتیبانی به مدیر پیام دهید."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-blue-500 resize-y"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            className={`p-3 rounded-xl border space-y-2 transition-colors ${
              requireEmailVerification
                ? 'border-blue-500/45 bg-blue-500/10 dark:bg-blue-950/25'
                : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C]'
            }`}
          >
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    اجبار تایید ۲ مرحله‌ای گوگل (جیمیل) برای ثبت‌نام
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                      requireEmailVerification
                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {requireEmailVerification ? 'اجباری (فعال)' : 'غیرفعال (پیش‌فرض آزاد)'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  در حالت پیش‌فرض (خاموش)، کاربران بدون تایید ۲ مرحله‌ای و به‌صورت مستقیم ثبت‌نام می‌کنند. با زدن این تیک، دریافت کد تایید ۶ رقمی روی جیمیل اجباری می‌شود (بلافاصله ذخیره می‌شود).
                </p>
              </div>
              <input
                type="checkbox"
                checked={requireEmailVerification}
                disabled={toggling2fa || saving}
                onChange={(e) => void handleToggleRequire2fa(e.target.checked)}
                className="mt-1 w-4 h-4 accent-blue-600 shrink-0 cursor-pointer"
              />
            </label>
            {requireEmailVerification && !settings?.smtpConfigured && (
              <p className="text-[10.5px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
                توجه: برای ارسال کد تایید به جیمیل کاربران، لطفاً تنظیمات ایمیل (SMTP) در کادر پایین را تکمیل و ذخیره کنید.
              </p>
            )}
          </div>

          <label className="flex items-start justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C] cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                ثبت‌نام فقط با آدرس جیمیل (@gmail.com)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ثبت‌نام با سایر دامنه‌ها (یاهو، ایمیل موقت و غیره) مسدود می‌شود.
              </p>
            </div>
            <input
              type="checkbox"
              checked={gmailOnlyRegistration}
              onChange={(e) => setGmailOnlyRegistration(e.target.checked)}
              className="mt-1 w-4 h-4 accent-blue-600 shrink-0 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* 2. SMTP Email Configuration */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#121826] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-emerald-500" />
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              تنظیمات سرویس ارسال ایمیل (SMTP — کد تایید و بازیابی رمز)
            </h3>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
              settings?.smtpConfigured
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
            }`}
          >
            {settings?.smtpConfigured ? 'SMTP متصل و آماده ارسال' : 'نیاز به تنظیم SMTP'}
          </span>
        </div>

        <div className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636] text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          راهنمای سریع Gmail: در حساب گوگل خود وارد <strong dir="ltr">Google Account → Security → App Passwords</strong> شوید، یک App Password ۱۶ رقمی بسازید و اینجا با هاست <code dir="ltr" className="text-blue-500">smtp.gmail.com</code> و پورت <code dir="ltr" className="text-blue-500">465</code> (SSL فعال) وارد کنید. رمز شما به صورت رمزنگاری‌شده روی سرور ذخیره می‌شود.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              سرور SMTP (Host)
            </label>
            <input
              type="text"
              dir="ltr"
              value={smtpHost}
              onChange={(e) => setSmtpHost(e.target.value)}
              placeholder="smtp.gmail.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              پورت (465 SSL یا 587 TLS)
            </label>
            <input
              type="number"
              dir="ltr"
              value={smtpPort}
              onChange={(e) => setSmtpPort(e.target.value)}
              placeholder="465"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              اتصال امن SSL مستقیم (مناسب پورت 465)
            </label>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              ایمیل فرستنده (SMTP User)
            </label>
            <input
              type="email"
              dir="ltr"
              value={smtpUser}
              onChange={(e) => setSmtpUser(e.target.value)}
              placeholder="yourmail@gmail.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                رمز App Password ایمیل
              </label>
              {settings?.hasSmtpPassword && (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  ذخیره‌شده (رمزنگاری‌شده)
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showSmtpPassword ? 'text' : 'password'}
                dir="ltr"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder={
                  settings?.hasSmtpPassword
                    ? 'برای تغییر رمز جدید وارد کنید...'
                    : 'xxxx xxxx xxxx xxxx'
                }
                className="w-full px-3 pe-8 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowSmtpPassword((v) => !v)}
                className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showSmtpPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              نام/آدرس نمایشی فرستنده (اختیاری)
            </label>
            <input
              type="text"
              dir="ltr"
              value={smtpFrom}
              onChange={(e) => setSmtpFrom(e.target.value)}
              placeholder="ChartPro <yourmail@gmail.com>"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Test SMTP Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-[#1E2636]">
          <input
            type="email"
            dir="ltr"
            value={testEmailTarget}
            onChange={(e) => setTestEmailTarget(e.target.value)}
            placeholder="ایمیل مقصد برای تست..."
            className="flex-1 min-w-[200px] max-w-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={testingEmail || saving}
            onClick={() => void handleTestEmail()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
          >
            {testingEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            ارسال ایمیل تست
          </button>
          {settings?.hasSmtpPassword && !settings.smtpFromEnv && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAll({ clearSmtpPassword: true })}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              پاک کردن رمز SMTP
            </button>
          )}
        </div>
      </div>

      {/* 3. Dedicated Guest Support Telegram Bot */}
      <div className="p-4 rounded-xl border border-indigo-500/25 bg-indigo-500/5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-indigo-500" />
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              ربات تلگرام اختصاصی پشتیبانی مهمان‌ها (جدا از ربات بکاپ و هشدارها)
            </h3>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
              settings?.supportBotConfigured && supportBotEnabled
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
            }`}
          >
            {settings?.supportBotConfigured && supportBotEnabled
              ? 'فعال و متصل'
              : 'تنظیم‌نشده یا خاموش'}
          </span>
        </div>

        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          هر زمان کاربری بدون ورود از پنجره ورود دکمه «پیام به مدیر» را بزند و پیامی ارسال کند، متن پیام و نام او فوراً به این ربات تلگرام ارسال می‌شود تا متوجه شوید و وارد «چت روم ← پشتیبانی مهمان‌ها» شده و مستقیم پاسخ دهید.
        </p>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={supportBotEnabled}
            onChange={(e) => setSupportBotEnabled(e.target.checked)}
            className="w-4 h-4 accent-indigo-600"
          />
          فعال‌سازی ارسال اعلان فوری پیام‌های مهمان‌ها به تلگرام مدیر
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                توکن ربات پشتیبانی (Bot Token)
              </label>
              {settings?.supportBotConfigured && (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  ذخیره‌شده (رمزنگاری‌شده)
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showBotToken ? 'text' : 'password'}
                dir="ltr"
                value={supportBotToken}
                onChange={(e) => setSupportBotToken(e.target.value)}
                placeholder={
                  settings?.supportBotConfigured
                    ? 'برای تغییر، توکن جدید ربات را وارد کنید...'
                    : '1234567890:AA...'
                }
                className="w-full px-3 pe-8 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowBotToken((v) => !v)}
                className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showBotToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              شناسه چت مدیر (Telegram Chat ID)
            </label>
            <input
              type="text"
              dir="ltr"
              value={supportBotChatId}
              onChange={(e) => setSupportBotChatId(e.target.value)}
              placeholder="مثلاً 123456789 یا -100..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {(settings?.lastSupportNotifyAtMs || settings?.lastSupportNotifyError) && (
          <div className="text-[11px] flex flex-wrap items-center gap-3 text-slate-500 dark:text-slate-400">
            {settings.lastSupportNotifyAtMs && (
              <span>
                آخرین اعلان موفق:{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  {new Date(settings.lastSupportNotifyAtMs).toLocaleString('fa-IR')}
                </strong>
              </span>
            )}
            {settings.lastSupportNotifyError && (
              <span className="text-rose-500">آخرین خطا: {settings.lastSupportNotifyError}</span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-indigo-500/20">
          <button
            type="button"
            disabled={testingBot || saving}
            onClick={() => void handleTestSupportBot()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
          >
            {testingBot ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            تست ربات پشتیبانی تلگرام
          </button>
          {settings?.supportBotConfigured && !settings.supportBotFromEnv && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAll({ clearSupportBotToken: true })}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              حذف توکن ربات
            </button>
          )}
        </div>
      </div>

      {/* Save All Footer */}
      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveAll()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          ذخیره تمام تنظیمات ایمیل، ۲ مرحله‌ای و ربات پشتیبانی
        </button>
      </div>
    </div>
  );
};
