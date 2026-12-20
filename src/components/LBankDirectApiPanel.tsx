import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import {
  deleteLBankCredentials,
  fetchLBankStatus,
  saveLBankCredentials,
  testLBankConnectionClient,
  type LBankMarginMode,
  type LBankMarketMode,
  type LBankOrderSizeUnit,
  type LBankStatusResponse,
} from '../lib/lbankClient';

interface LBankDirectApiPanelProps {
  ownerKey: string;
  isDark: boolean;
  compact?: boolean;
  onConfiguredChange?: (configured: boolean) => void;
  onSavedCredentials?: () => void;
}

export const LBankDirectApiPanel: React.FC<LBankDirectApiPanelProps> = ({
  ownerKey,
  isDark,
  compact = false,
  onConfiguredChange,
  onSavedCredentials,
}) => {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<LBankStatusResponse | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);

  const [marketMode, setMarketMode] = useState<LBankMarketMode>('spot');
  const [orderSizeUnit, setOrderSizeUnit] = useState<LBankOrderSizeUnit>('usdt');
  const [leverage, setLeverage] = useState<number>(10);
  const [marginMode, setMarginMode] = useState<LBankMarginMode>('isolated');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchLBankStatus(ownerKey).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res) {
        setStatus(res);
        setMarketMode(res.marketMode);
        setOrderSizeUnit(res.orderSizeUnit);
        setLeverage(res.leverage || 10);
        setMarginMode(res.marginMode || 'isolated');
        onConfiguredChange?.(res.configured);
      } else {
        onConfiguredChange?.(false);
      }
    });
    return () => {
      active = false;
    };
  }, [ownerKey, onConfiguredChange]);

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
      setFeedback({ ok: false, text: 'لطفاً هر دو فیلد API Key و API Secret صرافی LBank را وارد کنید.' });
      return;
    }

    setSaving(true);
    const res = await saveLBankCredentials({
      ownerKey,
      apiKey: hasNewKeys ? apiKeyInput.trim() : undefined,
      apiSecret: hasNewKeys ? apiSecretInput.trim() : undefined,
      marketMode,
      orderSizeUnit,
      leverage,
      marginMode,
    });
    setSaving(false);

    if (!res.ok || !res.status) {
      setFeedback({ ok: false, text: res.error || 'خطا در ذخیره کلید LBank روی سرور.' });
      return;
    }

    setStatus(res.status);
    setApiKeyInput('');
    setApiSecretInput('');
    onConfiguredChange?.(res.status.configured);
    if (res.status.configured) {
      onSavedCredentials?.();
    }
    setFeedback({
      ok: true,
      text: hasNewKeys
        ? 'کلیدهای LBank به‌صورت رمزنگاری‌شده روی سرور ذخیره شدند.'
        : 'تنظیمات بازار و حجم LBank ذخیره شد.',
    });
  };

  const handleTest = async () => {
    setFeedback(null);
    setTesting(true);
    const res = await testLBankConnectionClient({
      ownerKey,
      apiKey: apiKeyInput.trim() || undefined,
      apiSecret: apiSecretInput.trim() || undefined,
      marketMode,
    });
    setTesting(false);
    if (res.ok) {
      setFeedback({ ok: true, text: res.summaryFa || 'اتصال به LBank با موفقیت برقرار شد.' });
    } else {
      setFeedback({ ok: false, text: res.error || 'تست اتصال به LBank ناموفق بود.' });
    }
  };

  const handleDelete = async () => {
    setFeedback(null);
    setDeleting(true);
    const ok = await deleteLBankCredentials(ownerKey);
    setDeleting(false);
    if (ok) {
      setStatus((prev) =>
        prev
          ? { ...prev, configured: false, apiKeyMasked: '', updatedAt: null }
          : null
      );
      setApiKeyInput('');
      setApiSecretInput('');
      onConfiguredChange?.(false);
      setFeedback({ ok: true, text: 'کلیدهای ذخیره‌شده LBank از سرور حذف شدند.' });
    } else {
      setFeedback({ ok: false, text: 'خطا در حذف کلیدهای LBank.' });
    }
  };

  return (
    <div className={`rounded-lg border p-2.5 space-y-2.5 ${subCardClass}`}>
      {/* Header + Connection Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <KeyRound className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span className="text-[11px] font-bold truncate">اتصال مستقیم LBank (HmacSHA256)</span>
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

      {/* Server Outbound IP Box (Required by LBank API creation form) */}
      <div
        className={`rounded-md border px-2 py-1.5 flex items-center justify-between gap-2 ${
          isDark ? 'border-sky-500/25 bg-sky-500/10' : 'border-sky-200 bg-sky-50/80'
        }`}
      >
        <div className="min-w-0">
          <div className={`text-[10px] font-bold ${isDark ? 'text-sky-300' : 'text-sky-800'}`}>
            آی‌پی سرور (برای کادر IP Address در سایت LBank):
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

      {/* Market Mode (Spot vs Futures) & Order Size Unit */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <span className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            نوع بازار LBank
          </span>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'spot', label: 'اسپات (Spot)' },
                { id: 'futures', label: 'فیوچرز' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMarketMode(opt.id)}
                className={`py-1 rounded border text-[10px] font-bold cursor-pointer transition-colors ${
                  marketMode === opt.id
                    ? isDark
                      ? 'border-emerald-400/80 bg-emerald-500/15 text-emerald-300'
                      : 'border-emerald-500 bg-emerald-50 text-emerald-800'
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
          <span className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            واحد حجم سفارش
          </span>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'usdt', label: 'دلار (USDT)' },
                { id: 'base', label: 'مقدار ارز' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOrderSizeUnit(opt.id)}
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
      </div>

      {/* Futures Leverage + Margin Mode */}
      {marketMode === 'futures' && (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
              اهرم فیوچرز (Leverage)
            </label>
            <input
              type="number"
              dir="ltr"
              min={1}
              max={125}
              value={leverage}
              onChange={(e) => setLeverage(Math.max(1, Math.min(125, Math.round(Number(e.target.value) || 1))))}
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
                  onClick={() => setMarginMode(m.id)}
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
      )}

      {/* API Key & API Secret Inputs (Sent ONLY to server, never stored in localStorage) */}
      <div className={compact ? 'grid grid-cols-2 gap-1.5' : 'space-y-1.5'}>
        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            API Key {status?.configured ? '(برای تغییر مجدد وارد کنید)' : ''}
          </label>
          <input
            type="text"
            dir="ltr"
            autoComplete="off"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={status?.configured ? status.apiKeyMasked : 'کلید API Key از پنل LBank'}
            className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
          />
        </div>

        <div className="space-y-1">
          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            API Secret (HmacSHA256)
          </label>
          <div className="relative">
            <input
              type={showSecret ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              value={apiSecretInput}
              onChange={(e) => setApiSecretInput(e.target.value)}
              placeholder={status?.configured ? '•••••••• (ذخیره‌شده روی سرور)' : 'کلید Secret از پنل LBank'}
              className={`w-full pl-7 pr-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputClass}`}
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              aria-label="نمایش یا مخفی کردن API Secret"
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
          {status?.configured ? 'بروزرسانی تنظیمات LBank' : 'ذخیره امن روی سرور'}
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
            title="حذف کلیدهای LBank از سرور"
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
          در صفحه Create New API صرافی LBank گزینه <strong>HmacSHA256</strong> را انتخاب کنید، IP بالا را وارد کنید و فقط تیک <strong>Spot / Query Spot Orders</strong> (یا <strong>Futures / Query Futures Orders</strong>) را بزنید. هرگز تیک Withdraw را فعال نکنید.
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
