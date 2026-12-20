import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import {
  deleteTabdealCredentials,
  fetchTabdealStatus,
  saveTabdealCredentials,
  testTabdealConnectionClient,
  type TabdealMarginMode,
  type TabdealOrderSizeUnit,
  type TabdealStatusResponse,
} from '../lib/tabdealClient';

interface TabdealDirectApiPanelProps {
  ownerKey: string;
  isDark: boolean;
  compact?: boolean;
  onConfiguredChange?: (configured: boolean) => void;
  onStatusChange?: (status: TabdealStatusResponse | null) => void;
  onSavedCredentials?: () => void;
}

export const TabdealDirectApiPanel: React.FC<TabdealDirectApiPanelProps> = ({
  ownerKey,
  isDark,
  compact = false,
  onConfiguredChange,
  onStatusChange,
  onSavedCredentials,
}) => {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<TabdealStatusResponse | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);

  const [orderSizeUnit, setOrderSizeUnit] = useState<TabdealOrderSizeUnit>('usdt');
  const [leverage, setLeverage] = useState<number>(10);
  const [marginMode, setMarginMode] = useState<TabdealMarginMode>('isolated');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const leverageTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchTabdealStatus(ownerKey).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res) {
        setStatus(res);
        setOrderSizeUnit(res.orderSizeUnit);
        setLeverage(res.leverage || 10);
        setMarginMode(res.marginMode || 'isolated');
        onConfiguredChange?.(res.configured);
        onStatusChange?.(res);
      } else {
        onConfiguredChange?.(false);
        onStatusChange?.(null);
      }
    });
    return () => {
      active = false;
      if (leverageTimerRef.current) {
        window.clearTimeout(leverageTimerRef.current);
      }
    };
  }, [ownerKey, onConfiguredChange]); // eslint-disable-line react-hooks/exhaustive-deps

  const autoPersistSettings = async (next: {
    orderSizeUnit: TabdealOrderSizeUnit;
    leverage: number;
    marginMode: TabdealMarginMode;
  }) => {
    if (!status?.configured) return;
    setSaving(true);
    const res = await saveTabdealCredentials({
      ownerKey,
      orderSizeUnit: next.orderSizeUnit,
      leverage: next.leverage,
      marginMode: next.marginMode,
    });
    setSaving(false);
    if (res.ok && res.status) {
      setStatus(res.status);
      onStatusChange?.(res.status);
      setFeedback({
        ok: true,
        text: `ذخیره خودکار انجام شد: فیوچرز تبدیل ${res.status.leverage}x (${res.status.marginMode === 'cross' ? 'کراس' : 'ایزوله'}) · واحد ${res.status.orderSizeUnit === 'usdt' ? 'USDT' : 'ارز'}`,
      });
    } else if (res.error) {
      setFeedback({ ok: false, text: res.error });
    }
  };

  const inputClass = isDark
    ? 'bg-slate-950/90 border-slate-700/80 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500/70'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-emerald-600';

  const subCardClass = isDark
    ? 'bg-slate-950/70 border-slate-800/90'
    : 'bg-slate-50 border-slate-200';

  const handleCopyIp = () => {
    if (!status?.serverIp) return;
    void navigator.clipboard?.writeText(status.serverIp).then(() => {
      setCopiedIp(true);
      setTimeout(() => setCopiedIp(false), 1800);
    });
  };

  const handleSave = async () => {
    setFeedback(null);
    const hasNewKeys = Boolean(apiKeyInput.trim() || apiSecretInput.trim());
    if (!status?.configured && (!apiKeyInput.trim() || !apiSecretInput.trim())) {
      setFeedback({ ok: false, text: 'لطفاً هر دو فیلد API Key و Secret Key صرافی تبدیل را وارد کنید.' });
      return;
    }

    setSaving(true);
    const res = await saveTabdealCredentials({
      ownerKey,
      apiKey: hasNewKeys ? apiKeyInput.trim() : undefined,
      apiSecret: hasNewKeys ? apiSecretInput.trim() : undefined,
      orderSizeUnit,
      leverage,
      marginMode,
    });
    setSaving(false);

    if (!res.ok || !res.status) {
      setFeedback({ ok: false, text: res.error || 'خطا در ذخیره کلید تبدیل روی سرور.' });
      return;
    }

    setStatus(res.status);
    setApiKeyInput('');
    setApiSecretInput('');
    onConfiguredChange?.(res.status.configured);
    onStatusChange?.(res.status);
    if (res.status.configured) {
      onSavedCredentials?.();
    }
    setFeedback({
      ok: true,
      text: hasNewKeys
        ? 'کلیدهای فیوچرز تبدیل به‌صورت رمزنگاری‌شده روی سرور ذخیره شدند.'
        : 'تنظیمات اهرم و حجم صرافی تبدیل ذخیره شد.',
    });
  };

  const handleTest = async () => {
    setFeedback(null);
    setTesting(true);
    const res = await testTabdealConnectionClient({
      ownerKey,
      apiKey: apiKeyInput.trim() || undefined,
      apiSecret: apiSecretInput.trim() || undefined,
    });
    setTesting(false);
    if (res.ok) {
      setFeedback({ ok: true, text: res.summaryFa || 'اتصال به فیوچرز تبدیل با موفقیت برقرار شد.' });
    } else {
      setFeedback({ ok: false, text: res.error || 'تست اتصال به صرافی تبدیل ناموفق بود.' });
    }
  };

  const handleDelete = async () => {
    setFeedback(null);
    setDeleting(true);
    const ok = await deleteTabdealCredentials(ownerKey);
    setDeleting(false);
    if (ok) {
      setStatus((prev) =>
        prev ? { ...prev, configured: false, apiKeyMasked: '', updatedAt: null } : null
      );
      setApiKeyInput('');
      setApiSecretInput('');
      onConfiguredChange?.(false);
      onStatusChange?.(null);
      setFeedback({ ok: true, text: 'کلیدهای ذخیره‌شده صرافی تبدیل از سرور حذف شدند.' });
    } else {
      setFeedback({ ok: false, text: 'خطا در حذف کلیدهای صرافی تبدیل.' });
    }
  };

  return (
    <div className={`rounded-lg border p-2.5 space-y-2.5 ${subCardClass}`}>
      {/* Header + Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <KeyRound className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span className="text-[11px] font-bold truncate">اتصال مستقیم فیوچرز صرافی تبدیل (FAPI)</span>
        </div>
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 shrink-0" />
        ) : status?.configured ? (
          <span
            dir="ltr"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-mono-num font-bold ${
              isDark
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            {status.apiKeyMasked}
          </span>
        ) : (
          <span className={`text-[10px] font-semibold ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
            کلید ثبت نشده
          </span>
        )}
      </div>

      {/* Server Outbound IP Box */}
      <div
        className={`rounded-md border px-2 py-1.5 flex items-center justify-between gap-2 ${
          isDark ? 'border-sky-500/25 bg-sky-500/10' : 'border-sky-200 bg-sky-50/80'
        }`}
      >
        <div className="min-w-0">
          <div className={`text-[10px] font-bold ${isDark ? 'text-sky-300' : 'text-sky-800'}`}>
            آی‌پی سرور (در صورت محدودیت IP در تنظیمات API تبدیل):
          </div>
          <div
            dir="ltr"
            className={`text-[11px] font-mono-num font-bold select-all ${isDark ? 'text-slate-100' : 'text-slate-900'}`}
          >
            {status?.serverIp || (loading ? 'در حال دریافت...' : 'نامشخص')}
          </div>
        </div>
        <button
          type="button"
          onClick={handleCopyIp}
          disabled={!status?.serverIp}
          className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-bold cursor-pointer transition-colors disabled:opacity-50 ${
            isDark
              ? 'border-sky-500/40 bg-slate-900 text-sky-300 hover:bg-sky-500/20'
              : 'border-sky-300 bg-white text-sky-700 hover:bg-sky-100'
          }`}
        >
          {copiedIp ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copiedIp ? 'کپی شد' : 'کپی IP'}
        </button>
      </div>

      {/* Futures Leverage + Margin Mode + Unit */}
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1">
          <span className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            واحد حجم
          </span>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'usdt', label: 'USDT' },
                { id: 'base', label: 'ارز' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setOrderSizeUnit(opt.id);
                  void autoPersistSettings({ orderSizeUnit: opt.id, leverage, marginMode });
                }}
                className={`py-1 rounded border text-[10px] font-bold cursor-pointer transition-colors ${
                  orderSizeUnit === opt.id
                    ? isDark
                      ? 'border-amber-400/80 bg-amber-500/15 text-amber-300'
                      : 'border-amber-500 bg-amber-50 text-amber-800'
                    : isDark
                      ? 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            اهرم فیوچرز
          </label>
          <input
            type="number"
            dir="ltr"
            min={1}
            max={125}
            value={leverage}
            onChange={(e) => {
              const nextLev = Math.max(1, Math.min(125, Math.round(Number(e.target.value) || 1)));
              setLeverage(nextLev);
              if (status?.configured) {
                if (leverageTimerRef.current) window.clearTimeout(leverageTimerRef.current);
                leverageTimerRef.current = window.setTimeout(() => {
                  void autoPersistSettings({ orderSizeUnit, leverage: nextLev, marginMode });
                }, 450);
              }
            }}
            className={`w-full px-2 py-1 rounded-md border text-[11px] font-mono-num tabular-nums outline-none ${inputClass}`}
          />
        </div>

        <div className="space-y-1">
          <span className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            حالت مارجین
          </span>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'isolated', label: 'ایزوله' },
                { id: 'cross', label: 'کراس' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMarginMode(m.id);
                  void autoPersistSettings({ orderSizeUnit, leverage, marginMode: m.id });
                }}
                className={`py-1 rounded border text-[10px] font-bold cursor-pointer transition-colors ${
                  marginMode === m.id
                    ? isDark
                      ? 'border-sky-400/80 bg-sky-500/15 text-sky-300'
                      : 'border-sky-500 bg-sky-50 text-sky-800'
                    : isDark
                      ? 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* API Key & API Secret Inputs */}
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            API Key تبدیل {status?.configured ? '(برای تغییر مجدد وارد کنید)' : ''}
          </label>
          <input
            type="text"
            dir="ltr"
            autoComplete="off"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={status?.configured ? status.apiKeyMasked : 'API Key از پنل تبدیل'}
            className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
          />
        </div>

        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            Secret Key (HMAC-SHA256)
          </label>
          <div className="relative">
            <input
              type={showSecret ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              value={apiSecretInput}
              onChange={(e) => setApiSecretInput(e.target.value)}
              placeholder={status?.configured ? '•••••••• (ذخیره‌شده روی سرور)' : 'Secret Key از پنل تبدیل'}
              className={`w-full pl-7 pr-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              aria-label="نمایش یا مخفی کردن Secret Key"
              className={`absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {showSecret ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className={`flex-1 min-w-[110px] py-1.5 px-2.5 rounded-md border text-[10.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
            isDark
              ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
              : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
          }`}
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
          {status?.configured ? 'بروزرسانی تنظیمات تبدیل' : 'ذخیره امن روی سرور'}
        </button>

        <button
          type="button"
          disabled={testing || (!status?.configured && (!apiKeyInput.trim() || !apiSecretInput.trim()))}
          onClick={() => void handleTest()}
          className={`flex-1 min-w-[110px] py-1.5 px-2.5 rounded-md border text-[10.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
            isDark
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
              : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
          }`}
        >
          {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
          تست اتصال (بدون معامله)
        </button>

        {status?.configured && (
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDelete()}
            title="حذف کلیدهای تبدیل از سرور"
            className={`py-1.5 px-2 rounded-md border text-[10.5px] font-bold flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50 ${
              isDark
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
            }`}
          >
            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {!compact && (
        <p className={`text-[9.5px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          در پنل صرافی تبدیل بخش <strong>مدیریت API</strong>، یک کلید با دسترسی معامله <strong>اهرم حرفه‌ای (فیوچرز)</strong> بسازید (بدون دسترسی برداشت) و مطمئن شوید دارایی USDT در کیف پول <strong>اهرم حرفه‌ای</strong> باشد (نه اهرم آسان یا اسپات).
        </p>
      )}

      {feedback && (
        <div
          className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-relaxed ${
            feedback.ok
              ? isDark
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : isDark
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
};
