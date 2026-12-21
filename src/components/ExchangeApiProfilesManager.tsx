import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  createExchangeProfile,
  deleteExchangeProfile,
  DIRECT_EXCHANGE_OPTIONS,
  getDirectExchangeMeta,
  testExchangeProfile,
  updateExchangeProfile,
  type DirectExchangeId,
  type ProfileMarginMode,
  type ProfileMarketMode,
  type ProfileOrderSizeUnit,
  type PublicExchangeProfile,
} from '../lib/exchangeProfilesClient';

interface ExchangeApiProfilesManagerProps {
  ownerKey: string;
  profiles: PublicExchangeProfile[];
  outboundIp?: string | null;
  loading?: boolean;
  onRefresh: () => void;
  onProfilesChanged: (next: PublicExchangeProfile[]) => void;
}

export const ExchangeApiProfilesManager: React.FC<ExchangeApiProfilesManagerProps> = ({
  ownerKey,
  profiles,
  outboundIp,
  loading = false,
  onRefresh,
  onProfilesChanged,
}) => {
  const [showAddForm, setShowAddForm] = useState(profiles.length === 0);
  const [exchange, setExchange] = useState<DirectExchangeId>('mexc');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [accountAddress, setAccountAddress] = useState('');
  const [apiPrivateKey, setApiPrivateKey] = useState('');
  const [marketMode, setMarketMode] = useState<ProfileMarketMode>('futures');
  const [orderSizeUnit, setOrderSizeUnit] = useState<ProfileOrderSizeUnit>('usdt');
  const [leverage, setLeverage] = useState<number>(10);
  const [marginMode, setMarginMode] = useState<ProfileMarginMode>('isolated');
  const [isDefault, setIsDefault] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editLeverage, setEditLeverage] = useState<number>(10);
  const [editMarginMode, setEditMarginMode] = useState<ProfileMarginMode>('isolated');
  const [editMarketMode, setEditMarketMode] = useState<ProfileMarketMode>('futures');
  const [editOrderSizeUnit, setEditOrderSizeUnit] = useState<ProfileOrderSizeUnit>('usdt');

  const [busyProfileId, setBusyProfileId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [copiedIp, setCopiedIp] = useState(false);

  const activeExchangeMeta = getDirectExchangeMeta(exchange);

  const handleExchangeSelect = (nextEx: DirectExchangeId) => {
    setExchange(nextEx);
    const meta = getDirectExchangeMeta(nextEx);
    if (!meta.supportsSpot) {
      setMarketMode('futures');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setStatusMsg({ ok: false, text: 'لطفاً یک نام دلخواه برای این API وارد کنید (مثلاً: مکسی اسکلپ ۱).' });
      return;
    }
    if (exchange === 'hyperliquid') {
      if (!apiPrivateKey.trim()) {
        setStatusMsg({ ok: false, text: 'لطفاً کلید خصوصی API Wallet هایپرلیکویید را وارد کنید.' });
        return;
      }
    } else if (!apiKey.trim() || !apiSecret.trim()) {
      setStatusMsg({ ok: false, text: 'لطفاً هر دو فیلد API Key و API Secret را وارد کنید.' });
      return;
    }

    setSaving(true);
    const res = await createExchangeProfile(ownerKey, {
      exchange,
      label: trimmedLabel,
      apiKey: exchange !== 'hyperliquid' ? apiKey.trim() : undefined,
      apiSecret: exchange !== 'hyperliquid' ? apiSecret.trim() : undefined,
      accountAddress: exchange === 'hyperliquid' ? accountAddress.trim() || undefined : undefined,
      apiPrivateKey: exchange === 'hyperliquid' ? apiPrivateKey.trim() : undefined,
      marketMode: activeExchangeMeta.supportsSpot ? marketMode : 'futures',
      orderSizeUnit,
      leverage: Math.max(1, Math.min(125, Math.round(leverage || 10))),
      marginMode,
      isDefault,
    });
    setSaving(false);

    if (!res.ok) {
      setStatusMsg({ ok: false, text: res.error || 'خطا در ثبت API جدید.' });
      return;
    }

    if (res.profiles) {
      onProfilesChanged(res.profiles);
    } else {
      onRefresh();
    }
    setLabel('');
    setApiKey('');
    setApiSecret('');
    setAccountAddress('');
    setApiPrivateKey('');
    setIsDefault(false);
    setShowAddForm(false);
    setStatusMsg({
      ok: true,
      text: `پروفایل «${trimmedLabel}» (${activeExchangeMeta.shortName}) با رمزنگاری امن روی سرور ثبت شد.`,
    });
  };

  const startEdit = (p: PublicExchangeProfile) => {
    setEditingId(p.id);
    setEditLabel(p.label);
    setEditLeverage(p.leverage || 10);
    setEditMarginMode(p.marginMode || 'isolated');
    setEditMarketMode(p.marketMode || 'futures');
    setEditOrderSizeUnit(p.orderSizeUnit || 'usdt');
  };

  const handleSaveEdit = async (p: PublicExchangeProfile) => {
    if (!editLabel.trim()) return;
    setBusyProfileId(p.id);
    const res = await updateExchangeProfile(ownerKey, p.id, {
      label: editLabel.trim(),
      leverage: Math.max(1, Math.min(125, Math.round(editLeverage || 10))),
      marginMode: editMarginMode,
      marketMode: getDirectExchangeMeta(p.exchange).supportsSpot ? editMarketMode : 'futures',
      orderSizeUnit: editOrderSizeUnit,
    });
    setBusyProfileId(null);
    if (!res.ok) {
      setStatusMsg({ ok: false, text: res.error || 'خطا در ویرایش API.' });
      return;
    }
    if (res.profiles) onProfilesChanged(res.profiles);
    setEditingId(null);
    setStatusMsg({ ok: true, text: `تنظیمات API «${editLabel.trim()}» بروزرسانی شد.` });
  };

  const handleSetDefault = async (p: PublicExchangeProfile) => {
    setBusyProfileId(p.id);
    const res = await updateExchangeProfile(ownerKey, p.id, { isDefault: true });
    setBusyProfileId(null);
    if (res.ok && res.profiles) {
      onProfilesChanged(res.profiles);
      setStatusMsg({ ok: true, text: `«${p.label}» به‌عنوان API پیش‌فرض صرافی ${getDirectExchangeMeta(p.exchange).shortName} انتخاب شد.` });
    } else if (!res.ok) {
      setStatusMsg({ ok: false, text: res.error || 'خطا در تغییر API پیش‌فرض.' });
    }
  };

  const handleDelete = async (p: PublicExchangeProfile) => {
    setBusyProfileId(p.id);
    const res = await deleteExchangeProfile(ownerKey, p.id);
    setBusyProfileId(null);
    if (res.ok && res.profiles) {
      onProfilesChanged(res.profiles);
      setStatusMsg({ ok: true, text: `API «${p.label}» حذف شد.` });
    } else if (!res.ok) {
      setStatusMsg({ ok: false, text: res.error || 'خطا در حذف API.' });
    }
  };

  const handleTest = async (p: PublicExchangeProfile) => {
    setBusyProfileId(p.id);
    const res = await testExchangeProfile(ownerKey, p.id);
    setBusyProfileId(null);
    setTestResults((prev) => ({
      ...prev,
      [p.id]: {
        ok: res.ok,
        text: res.ok ? res.summaryFa || 'اتصال موفق بود.' : res.error || 'اتصال ناموفق بود.',
      },
    }));
  };

  const handleCopyIp = async () => {
    if (!outboundIp) return;
    try {
      await navigator.clipboard.writeText(outboundIp);
      setCopiedIp(true);
      window.setTimeout(() => setCopiedIp(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.04] dark:bg-indigo-500/[0.06] p-3 space-y-2.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-500 dark:text-indigo-300 shrink-0">
            <KeyRound className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11.5px] font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
              <span>مدیریت چند API با نام دلخواه</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[9.5px] font-semibold">
                {profiles.length} ثبت‌شده
              </span>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              برای هر صرافی می‌توانید چندین API با نام جداگانه ثبت کنید و در یک چارت هم‌زمان به چند API آلارم بدهید.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="بروزرسانی لیست APIها"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:text-indigo-500 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10.5px] font-semibold transition-colors cursor-pointer"
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddForm ? 'بستن فرم' : 'افزودن API جدید'}</span>
          </button>
        </div>
      </div>

      {/* Outbound Server IP banner for IP whitelisting */}
      {outboundIp && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-[#0D1320] border border-slate-200/80 dark:border-[#1E2636] text-[10px]">
          <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>آی‌پی سرور برای Whitelist صرافی:</span>
            <code dir="ltr" className="font-mono font-bold text-slate-900 dark:text-white">
              {outboundIp}
            </code>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyIp()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#131926] border border-slate-200 dark:border-[#243047] text-[9.5px] font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-500 cursor-pointer"
          >
            {copiedIp ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copiedIp ? 'کپی شد' : 'کپی IP'}</span>
          </button>
        </div>
      )}

      {/* Status notice */}
      {statusMsg && (
        <div
          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[10.5px] border ${
            statusMsg.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {statusMsg.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
            {statusMsg.text}
          </span>
          <button type="button" onClick={() => setStatusMsg(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Add new named API form */}
      {showAddForm && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] p-2.5 space-y-2"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                صرافی
              </label>
              <select
                value={exchange}
                onChange={(e) => handleExchangeSelect(e.target.value as DirectExchangeId)}
                className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
              >
                {DIRECT_EXCHANGE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.nameFa}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                نام دلخواه این API (ضروری)
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={48}
                placeholder={`مثلاً: ${activeExchangeMeta.shortName} اسکلپ ۱`}
                className="w-full px-2.5 py-1.5 rounded-lg text-[11px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {exchange === 'hyperliquid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  آدرس کیف پول اصلی (0x... اختیاری برای Sub/Main)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={accountAddress}
                  onChange={(e) => setAccountAddress(e.target.value)}
                  placeholder="0x..."
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  کلید خصوصی API Wallet
                </label>
                <input
                  type="password"
                  dir="ltr"
                  value={apiPrivateKey}
                  onChange={(e) => setApiPrivateKey(e.target.value)}
                  placeholder="0x..."
                  autoComplete="new-password"
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  API Key
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="API Key..."
                  autoComplete="off"
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  API Secret
                </label>
                <input
                  type="password"
                  dir="ltr"
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder="API Secret..."
                  autoComplete="new-password"
                  className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-[9.5px] text-slate-500 dark:text-slate-400 mb-0.5">بازار</label>
              <select
                value={activeExchangeMeta.supportsSpot ? marketMode : 'futures'}
                disabled={!activeExchangeMeta.supportsSpot}
                onChange={(e) => setMarketMode(e.target.value as ProfileMarketMode)}
                className="w-full px-2 py-1 rounded text-[10.5px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white disabled:opacity-60"
              >
                <option value="futures">فیوچرز</option>
                {activeExchangeMeta.supportsSpot && <option value="spot">اسپات</option>}
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] text-slate-500 dark:text-slate-400 mb-0.5">اهرم (Leverage)</label>
              <input
                type="number"
                min={1}
                max={125}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value) || 1)}
                className="w-full px-2 py-1 rounded text-[10.5px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[9.5px] text-slate-500 dark:text-slate-400 mb-0.5">مارجین</label>
              <select
                value={marginMode}
                onChange={(e) => setMarginMode(e.target.value as ProfileMarginMode)}
                className="w-full px-2 py-1 rounded text-[10.5px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
              >
                <option value="isolated">Isolated</option>
                <option value="cross">Cross</option>
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] text-slate-500 dark:text-slate-400 mb-0.5">واحد حجم</label>
              <select
                value={orderSizeUnit}
                onChange={(e) => setOrderSizeUnit(e.target.value as ProfileOrderSizeUnit)}
                className="w-full px-2 py-1 rounded text-[10.5px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
              >
                <option value="usdt">USDT</option>
                <option value="base">ارز پایه</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>به‌عنوان API پیش‌فرض صرافی {activeExchangeMeta.shortName} تنظیم شود</span>
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[11px] font-semibold transition-colors cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>ذخیره امن API</span>
            </button>
          </div>
        </form>
      )}

      {/* Registered Named APIs List */}
      {profiles.length === 0 ? (
        <div className="text-center py-3 text-[11px] text-slate-500 dark:text-slate-400">
          هنوز هیچ API نام‌گذاری‌شده‌ای ثبت نشده است. با دکمه «افزودن API جدید» اولین API خود را اضافه کنید.
        </div>
      ) : (
        <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
          {profiles.map((p) => {
            const meta = getDirectExchangeMeta(p.exchange);
            const isEditing = editingId === p.id;
            const isBusy = busyProfileId === p.id;
            const testRes = testResults[p.id];
            return (
              <div
                key={p.id}
                className="rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] px-2.5 py-2 space-y-1.5"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        maxLength={48}
                        placeholder="نام API"
                        className="sm:col-span-2 px-2 py-1 rounded text-[11px] bg-slate-50 dark:bg-[#111827] border border-indigo-500/50 text-slate-900 dark:text-white outline-none"
                      />
                      <input
                        type="number"
                        min={1}
                        max={125}
                        value={editLeverage}
                        onChange={(e) => setEditLeverage(Number(e.target.value) || 1)}
                        className="px-2 py-1 rounded text-[11px] font-mono bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {meta.supportsSpot && (
                          <select
                            value={editMarketMode}
                            onChange={(e) => setEditMarketMode(e.target.value as ProfileMarketMode)}
                            className="px-2 py-1 rounded text-[10px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
                          >
                            <option value="futures">فیوچرز</option>
                            <option value="spot">اسپات</option>
                          </select>
                        )}
                        <select
                          value={editMarginMode}
                          onChange={(e) => setEditMarginMode(e.target.value as ProfileMarginMode)}
                          className="px-2 py-1 rounded text-[10px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
                        >
                          <option value="isolated">Isolated</option>
                          <option value="cross">Cross</option>
                        </select>
                        <select
                          value={editOrderSizeUnit}
                          onChange={(e) => setEditOrderSizeUnit(e.target.value as ProfileOrderSizeUnit)}
                          className="px-2 py-1 rounded text-[10px] bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-[#243047] text-slate-900 dark:text-white"
                        >
                          <option value="usdt">USDT</option>
                          <option value="base">Base</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2 py-1 rounded text-[10px] text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          انصراف
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveEdit(p)}
                          className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-semibold cursor-pointer"
                        >
                          ذخیره
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold shrink-0 ${meta.badgeClass}`}>
                        {meta.shortName}
                      </span>
                      <span className="text-[11.5px] font-bold text-slate-900 dark:text-white truncate">
                        {p.label}
                      </span>
                      {p.isDefault && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[9px] font-semibold shrink-0">
                          <Star className="w-2.5 h-2.5 fill-current" />
                          پیش‌فرض
                        </span>
                      )}
                      <span dir="ltr" className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                        {p.apiKeyMasked}
                      </span>
                      <span className="text-[9.5px] text-slate-500 dark:text-slate-400">
                        {p.marketMode === 'spot' ? 'اسپات' : `فیوچرز ${p.leverage}x · ${p.marginMode === 'cross' ? 'Cross' : 'Iso'}`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTest(p)}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#111827] hover:border-emerald-500/50 text-[10px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : 'تست'}
                      </button>
                      {!p.isDefault && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSetDefault(p)}
                          title="تنظیم به‌عنوان پیش‌فرض این صرافی"
                          className="p-1 rounded border border-slate-200 dark:border-[#243047] hover:border-amber-500/50 text-slate-500 hover:text-amber-500 cursor-pointer"
                        >
                          <Star className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEdit(p)}
                        title="تغییر نام و تنظیمات"
                        className="p-1 rounded border border-slate-200 dark:border-[#243047] hover:border-indigo-500/50 text-slate-500 hover:text-indigo-500 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(p)}
                        title="حذف این API"
                        className="p-1 rounded border border-slate-200 dark:border-[#243047] hover:border-rose-500/50 text-slate-500 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}

                {testRes && (
                  <div
                    className={`text-[10px] px-2 py-1 rounded ${
                      testRes.ok
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {testRes.text}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
