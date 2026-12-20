import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import {
  deleteHyperliquidCredentials,
  fetchHyperliquidStatus,
  saveHyperliquidCredentials,
  testHyperliquidConnectionClient,
  type HyperliquidMarginMode,
  type HyperliquidOrderSizeUnit,
  type HyperliquidStatusResponse,
} from '../lib/hyperliquidClient';

interface HyperliquidDirectApiPanelProps {
  ownerKey: string;
  isDark: boolean;
  compact?: boolean;
  onConfiguredChange?: (configured: boolean) => void;
  onStatusChange?: (status: HyperliquidStatusResponse | null) => void;
  onSavedCredentials?: () => void;
}

export const HyperliquidDirectApiPanel: React.FC<HyperliquidDirectApiPanelProps> = ({
  ownerKey,
  isDark,
  compact = false,
  onConfiguredChange,
  onStatusChange,
  onSavedCredentials,
}) => {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<HyperliquidStatusResponse | null>(null);
  const [accountAddressInput, setAccountAddressInput] = useState('');
  const [apiPrivateKeyInput, setApiPrivateKeyInput] = useState('');
  const [showPrivateKey, setShowPrivateKey] = useState(false);

  const [orderSizeUnit, setOrderSizeUnit] = useState<HyperliquidOrderSizeUnit>('usdt');
  const [leverage, setLeverage] = useState<number>(10);
  const [marginMode, setMarginMode] = useState<HyperliquidMarginMode>('isolated');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const leverageTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchHyperliquidStatus(ownerKey).then((res) => {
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
    orderSizeUnit: HyperliquidOrderSizeUnit;
    leverage: number;
    marginMode: HyperliquidMarginMode;
  }) => {
    if (!status?.configured) return;
    setSaving(true);
    const res = await saveHyperliquidCredentials({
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
        text: `ذخیره خودکار انجام شد: فیوچرز Hyperliquid ${res.status.leverage}x (${res.status.marginMode === 'cross' ? 'کراس' : 'ایزوله'}) · واحد ${res.status.orderSizeUnit === 'usdt' ? 'USDC' : 'ارز'}`,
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

  const handleSave = async () => {
    setFeedback(null);
    const hasNewKeys = Boolean(accountAddressInput.trim() || apiPrivateKeyInput.trim());
    if (!status?.configured && !apiPrivateKeyInput.trim()) {
      setFeedback({
        ok: false,
        text: 'لطفاً Private Key کلید API Wallet را وارد کنید (آدرس کیف پول اصلی به‌صورت خودکار تشخیص داده می‌شود).',
      });
      return;
    }

    setSaving(true);
    const res = await saveHyperliquidCredentials({
      ownerKey,
      accountAddress: accountAddressInput.trim() || undefined,
      apiPrivateKey: apiPrivateKeyInput.trim() || undefined,
      orderSizeUnit,
      leverage,
      marginMode,
    });
    setSaving(false);

    if (!res.ok || !res.status) {
      setFeedback({ ok: false, text: res.error || 'خطا در ذخیره کلید Hyperliquid روی سرور.' });
      return;
    }

    setStatus(res.status);
    setAccountAddressInput('');
    setApiPrivateKeyInput('');
    onConfiguredChange?.(res.status.configured);
    onStatusChange?.(res.status);
    if (res.status.configured) {
      onSavedCredentials?.();
    }
    setFeedback({
      ok: true,
      text: hasNewKeys
        ? `کلید API Wallet هایپرلیکویید به‌صورت رمزنگاری‌شده روی سرور ذخیره شد (حساب اصلی: ${res.status.accountAddressMasked}).`
        : 'تنظیمات اهرم و حجم Hyperliquid ذخیره شد.',
    });
  };

  const handleTest = async () => {
    setFeedback(null);
    setTesting(true);
    const res = await testHyperliquidConnectionClient({
      ownerKey,
      accountAddress: accountAddressInput.trim() || undefined,
      apiPrivateKey: apiPrivateKeyInput.trim() || undefined,
    });
    setTesting(false);
    if (res.ok) {
      setFeedback({ ok: true, text: res.summaryFa || 'اتصال به فیوچرز Hyperliquid با موفقیت برقرار شد.' });
      if (status?.configured) {
        const refreshed = await fetchHyperliquidStatus(ownerKey);
        if (refreshed) {
          setStatus(refreshed);
          onStatusChange?.(refreshed);
        }
      }
    } else {
      setFeedback({ ok: false, text: res.error || 'تست اتصال به Hyperliquid ناموفق بود.' });
    }
  };

  const handleDelete = async () => {
    setFeedback(null);
    setDeleting(true);
    const ok = await deleteHyperliquidCredentials(ownerKey);
    setDeleting(false);
    if (ok) {
      setStatus((prev) =>
        prev
          ? { ...prev, configured: false, accountAddressMasked: '', apiWalletAddressMasked: '', updatedAt: null }
          : null
      );
      setAccountAddressInput('');
      setApiPrivateKeyInput('');
      onConfiguredChange?.(false);
      onStatusChange?.(null);
      setFeedback({ ok: true, text: 'کلیدهای ذخیره‌شده Hyperliquid از سرور حذف شدند.' });
    } else {
      setFeedback({ ok: false, text: 'خطا در حذف کلیدهای Hyperliquid.' });
    }
  };

  return (
    <div className={`rounded-lg border p-2.5 space-y-2.5 ${subCardClass}`}>
      {/* Header + Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <KeyRound className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span className="text-[11px] font-bold truncate">اتصال مستقیم فیوچرز Hyperliquid (Perp DEX)</span>
        </div>
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 shrink-0" />
        ) : status?.configured ? (
          <span
            dir="ltr"
            title={status.apiWalletAddressMasked ? `API Wallet: ${status.apiWalletAddressMasked}` : undefined}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-mono-num font-bold ${
              isDark
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            {status.accountAddressMasked}
          </span>
        ) : (
          <span className={`text-[10px] font-semibold ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
            کلید ثبت نشده
          </span>
        )}
      </div>

      {/* Info Banner: No IP Whitelist & No Withdrawal Permission */}
      <div
        className={`rounded-md border px-2 py-1.5 text-[10px] leading-relaxed ${
          isDark
            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
            : 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
        }`}
      >
        نیاز به IP Whitelist یا احراز هویت نیست. از <strong>API Wallet</strong> در{' '}
        <span dir="ltr" className="font-mono-num font-bold">
          app.hyperliquid.xyz/API
        </span>{' '}
        استفاده کنید (بدون دسترسی برداشت وجه).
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
                { id: 'usdt', label: 'USDC' },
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
            max={50}
            value={leverage}
            onChange={(e) => {
              const nextLev = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1)));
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

      {/* Main Account Address & API Wallet Private Key Inputs */}
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            آدرس کیف پول اصلی (اختیاری — تشخیص خودکار)
          </label>
          <input
            type="text"
            dir="ltr"
            autoComplete="off"
            value={accountAddressInput}
            onChange={(e) => setAccountAddressInput(e.target.value)}
            placeholder={
              status?.configured
                ? status.accountAddressMasked
                : 'خالی بگذارید (تشخیص خودکار از کلید API Wallet)'
            }
            className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
          />
        </div>

        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            کلید خصوصی API Wallet (Private Key)
          </label>
          <div className="relative">
            <input
              type={showPrivateKey ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              value={apiPrivateKeyInput}
              onChange={(e) => setApiPrivateKeyInput(e.target.value)}
              placeholder={
                status?.configured
                  ? `•••••••• (${status.apiWalletAddressMasked || 'ذخیره‌شده روی سرور'})`
                  : '0x... (کلید خصوصی تولیدشده در پنجره Authorize)'
              }
              className={`w-full pl-7 pr-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
            />
            <button
              type="button"
              onClick={() => setShowPrivateKey((v) => !v)}
              aria-label="نمایش یا مخفی کردن Private Key"
              className={`absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {showPrivateKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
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
          {status?.configured ? 'بروزرسانی تنظیمات Hyperliquid' : 'ذخیره امن روی سرور'}
        </button>

        <button
          type="button"
          disabled={testing || (!status?.configured && !apiPrivateKeyInput.trim())}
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
            title="حذف کلیدهای Hyperliquid از سرور"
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
          در صفحه <strong>API</strong> سایت Hyperliquid گزینه <strong>Generate</strong> و سپس{' '}
          <strong>Authorize API Wallet</strong> را بزنید و فقط <strong>Private Key</strong> نمایش‌داده‌شده را وارد کنید (آدرس کیف پول اصلی و موجودی حساب یکپارچه Unified به‌صورت خودکار تشخیص داده می‌شوند). حداقل ارزش هر سفارش ۱۰ دلار (با احتساب اهرم) و مارجین به <strong>USDC</strong> است.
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
