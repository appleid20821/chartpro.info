import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  Shield,
  Square,
  Trash2,
  Tv,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  apiAdminDeleteIptvRecording,
  apiAdminDeleteUserIptvRecordings,
  apiAdminGetIptvRecordings,
  apiAdminSetIptvUserOverride,
  apiAdminStopIptvRecording,
  apiAdminUpdateIptvSettings,
  formatBytesShort,
  formatDurationClock,
  type AdminIptvRecordingsSnapshot,
  type IptvRecordingAccessMode,
} from '../lib/iptvRecordingsApi';

interface AdminIptvRecordingsTabProps {
  knownUserEmails?: string[];
  onError?: (msg: string | null) => void;
  onNotice?: (msg: string | null) => void;
}

function formatDateTimeFa(ms: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(5, 16).replace('T', ' ');
  }
}

export function AdminIptvRecordingsTab({
  knownUserEmails = [],
  onError,
  onNotice,
}: AdminIptvRecordingsTabProps) {
  const [snapshot, setSnapshot] = useState<AdminIptvRecordingsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Settings form state
  const [accessMode, setAccessMode] = useState<IptvRecordingAccessMode>('all_users');
  const [maxTotalServerMb, setMaxTotalServerMb] = useState<number>(2048);
  const [maxPerUserMb, setMaxPerUserMb] = useState<number>(250);
  const [maxPerFileMb, setMaxPerFileMb] = useState<number>(120);
  const [maxDurationMinutes, setMaxDurationMinutes] = useState<number>(60);
  const [maxAllowedUsers, setMaxAllowedUsers] = useState<number>(0);
  const [maxConcurrentTotal, setMaxConcurrentTotal] = useState<number>(6);
  const [maxConcurrentPerUser, setMaxConcurrentPerUser] = useState<number>(1);

  // Per-user override form
  const [overrideEmail, setOverrideEmail] = useState('');
  const [overrideAccess, setOverrideAccess] = useState<'inherit' | 'allow' | 'deny'>('allow');
  const [overrideQuotaMb, setOverrideQuotaMb] = useState('');

  const hydrateFromSnapshot = useCallback((snap: AdminIptvRecordingsSnapshot) => {
    setSnapshot(snap);
    setAccessMode(snap.settings.accessMode);
    setMaxTotalServerMb(snap.settings.maxTotalServerMb);
    setMaxPerUserMb(snap.settings.maxPerUserMb);
    setMaxPerFileMb(snap.settings.maxPerFileMb);
    setMaxDurationMinutes(snap.settings.maxDurationMinutes);
    setMaxAllowedUsers(snap.settings.maxAllowedUsers);
    setMaxConcurrentTotal(snap.settings.maxConcurrentTotal);
    setMaxConcurrentPerUser(snap.settings.maxConcurrentPerUser);
  }, []);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await apiAdminGetIptvRecordings();
      hydrateFromSnapshot(snap);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در دریافت تنظیمات ضبط IPTV.');
    } finally {
      setLoading(false);
    }
  }, [hydrateFromSnapshot, onError]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  // Auto-refresh while active recordings are running
  useEffect(() => {
    if (!snapshot || snapshot.stats.activeRecordings <= 0) return;
    const t = window.setInterval(() => {
      void apiAdminGetIptvRecordings()
        .then(setSnapshot)
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(t);
  }, [snapshot?.stats.activeRecordings]);

  const handleSaveSettings = async () => {
    setBusyKey('save-settings');
    onError?.(null);
    try {
      const updated = await apiAdminUpdateIptvSettings({
        accessMode,
        maxTotalServerMb: Math.max(50, Math.round(Number(maxTotalServerMb) || 2048)),
        maxPerUserMb: Math.max(10, Math.round(Number(maxPerUserMb) || 250)),
        maxPerFileMb: Math.max(5, Math.round(Number(maxPerFileMb) || 120)),
        maxDurationMinutes: Math.max(1, Math.round(Number(maxDurationMinutes) || 60)),
        maxAllowedUsers: Math.max(0, Math.round(Number(maxAllowedUsers) || 0)),
        maxConcurrentTotal: Math.max(1, Math.round(Number(maxConcurrentTotal) || 6)),
        maxConcurrentPerUser: Math.max(1, Math.round(Number(maxConcurrentPerUser) || 1)),
      });
      hydrateFromSnapshot(updated);
      onNotice?.('تنظیمات محدودیت حجم و کاربران ضبط IPTV روی سرور ذخیره شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveUserOverride = async (
    emailInput: string,
    access: 'inherit' | 'allow' | 'deny',
    quotaRaw: string | number | null
  ) => {
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail) {
      onError?.('لطفاً ایمیل کاربر را وارد کنید.');
      return;
    }
    const parsedQuota =
      quotaRaw === null || quotaRaw === ''
        ? null
        : Math.max(10, Math.round(Number(quotaRaw) || 0));

    setBusyKey(`override:${cleanEmail}`);
    onError?.(null);
    try {
      const updated = await apiAdminSetIptvUserOverride({
        email: cleanEmail,
        access,
        customQuotaMb: parsedQuota && parsedQuota >= 10 ? parsedQuota : null,
      });
      hydrateFromSnapshot(updated);
      onNotice?.(`تنظیمات اختصاصی ضبط برای ${cleanEmail} ذخیره شد.`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'ذخیره محدودیت اختصاصی کاربر ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleForceStop = async (id: string) => {
    setBusyKey(`stop:${id}`);
    onError?.(null);
    try {
      const updated = await apiAdminStopIptvRecording(id);
      hydrateFromSnapshot(updated);
      onNotice?.('ضبط فعال متوقف شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'توقف ضبط ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteRec = async (id: string) => {
    setBusyKey(`del:${id}`);
    onError?.(null);
    try {
      const updated = await apiAdminDeleteIptvRecording(id);
      hydrateFromSnapshot(updated);
      onNotice?.('فایل ضبط از سرور حذف شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'حذف فایل ضبط ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePurgeUser = async (email: string) => {
    setBusyKey(`purge:${email}`);
    onError?.(null);
    try {
      const updated = await apiAdminDeleteUserIptvRecordings(email);
      hydrateFromSnapshot(updated);
      onNotice?.(`همه فایل‌های ضبط کاربر ${email} از سرور پاک شدند.`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'پاک‌سازی فایل‌های کاربر ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="h-44 flex flex-col items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
        <span className="text-xs">در حال بارگذاری تنظیمات ضبط IPTV...</span>
      </div>
    );
  }

  const serverUsedPct =
    snapshot && snapshot.stats.maxTotalServerBytes > 0
      ? Math.min(100, Math.round((snapshot.stats.totalUsedBytes / snapshot.stats.maxTotalServerBytes) * 100))
      : 0;

  return (
    <div className="space-y-5">
      {/* Header + Stats */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-500">
            <Tv className="w-4 h-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              مدیریت ضبط IPTV روی سرور (تفکیک‌شده برای هر کلاینت)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              کنترل سقف حجم سرور، سهمیه هر کاربر، سقف تعداد کاربران و مدیریت فایل‌های ضبط‌شده
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadSnapshot()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500/50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          بروزرسانی
        </button>
      </div>

      {snapshot && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
              <span>فضای کل مصرف‌شده</span>
              <HardDrive className="w-3.5 h-3.5 text-sky-400" />
            </div>
            <p dir="ltr" className="text-sm font-bold font-mono-num text-slate-900 dark:text-white">
              {formatBytesShort(snapshot.stats.totalUsedBytes)} / {snapshot.settings.maxTotalServerMb} MB
            </p>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full ${
                  serverUsedPct >= 90 ? 'bg-rose-500' : serverUsedPct >= 70 ? 'bg-amber-500' : 'bg-sky-500'
                }`}
                style={{ width: `${serverUsedPct}%` }}
              />
            </div>
          </div>

          <div className="p-3 rounded-xl border border-rose-500/25 bg-rose-500/5 space-y-1">
            <p className="text-[10.5px] text-rose-600 dark:text-rose-400">ضبط‌های زنده فعال</p>
            <p dir="ltr" className="text-lg font-bold font-mono-num text-rose-600 dark:text-rose-300">
              {snapshot.stats.activeRecordings} / {snapshot.settings.maxConcurrentTotal}
            </p>
          </div>

          <div className="p-3 rounded-xl border border-indigo-500/25 bg-indigo-500/5 space-y-1">
            <p className="text-[10.5px] text-indigo-600 dark:text-indigo-400">کاربران دارای ضبط</p>
            <p dir="ltr" className="text-lg font-bold font-mono-num text-indigo-700 dark:text-indigo-300">
              {snapshot.stats.usersWithRecordings}
              {snapshot.settings.maxAllowedUsers > 0 ? ` / ${snapshot.settings.maxAllowedUsers}` : ' (∞)'}
            </p>
          </div>

          <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-1">
            <p className="text-[10.5px] text-emerald-600 dark:text-emerald-400">کل فایل‌های ذخیره‌شده</p>
            <p dir="ltr" className="text-lg font-bold font-mono-num text-emerald-700 dark:text-emerald-300">
              {snapshot.stats.totalRecordings}
            </p>
          </div>
        </div>
      )}

      {/* Global Storage & User Limit Settings */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#101624] space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-sky-500" />
            سیاست دسترسی، محدودیت حجم و تعداد کاربران
          </h4>
          <button
            type="button"
            disabled={busyKey === 'save-settings'}
            onClick={() => void handleSaveSettings()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
          >
            {busyKey === 'save-settings' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            ذخیره تنظیمات
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              دسترسی عمومی به ضبط
            </span>
            <select
              value={accessMode}
              onChange={(e) => setAccessMode(e.target.value as IptvRecordingAccessMode)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 text-xs"
            >
              <option value="all_users">همه کاربران واردشده</option>
              <option value="vip">فقط VIP / پرمیوم و مدیران</option>
              <option value="admin_only">فقط مدیران سایت</option>
              <option value="disabled">غیرفعال برای همه</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف کل فضای سرور (MB)
            </span>
            <input
              type="number"
              min={50}
              max={200000}
              dir="ltr"
              value={maxTotalServerMb}
              onChange={(e) => setMaxTotalServerMb(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف فضای هر کاربر (MB)
            </span>
            <input
              type="number"
              min={10}
              max={50000}
              dir="ltr"
              value={maxPerUserMb}
              onChange={(e) => setMaxPerUserMb(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف حجم هر فایل (MB)
            </span>
            <input
              type="number"
              min={5}
              max={10000}
              dir="ltr"
              value={maxPerFileMb}
              onChange={(e) => setMaxPerFileMb(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              حداکثر مدت هر ضبط (دقیقه)
            </span>
            <input
              type="number"
              min={1}
              max={720}
              dir="ltr"
              value={maxDurationMinutes}
              onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف کل کاربران مجاز (۰ = نامحدود)
            </span>
            <input
              type="number"
              min={0}
              max={10000}
              dir="ltr"
              value={maxAllowedUsers}
              onChange={(e) => setMaxAllowedUsers(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف ضبط همزمان کل سرور
            </span>
            <input
              type="number"
              min={1}
              max={50}
              dir="ltr"
              value={maxConcurrentTotal}
              onChange={(e) => setMaxConcurrentTotal(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-medium text-slate-600 dark:text-slate-300">
              سقف ضبط همزمان هر کاربر
            </span>
            <input
              type="number"
              min={1}
              max={10}
              dir="ltr"
              value={maxConcurrentPerUser}
              onChange={(e) => setMaxConcurrentPerUser(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>
        </div>
      </div>

      {/* Per-User Custom Access & Storage Override */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#101624] space-y-3">
        <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
          <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
          محدودیت و سهمیه حجم اختصاصی برای هر کاربر
        </h4>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
          <label className="space-y-1 text-xs">
            <span className="block text-slate-600 dark:text-slate-300">ایمیل کاربر</span>
            <input
              type="email"
              dir="ltr"
              list="iptv-admin-known-users"
              value={overrideEmail}
              onChange={(e) => setOverrideEmail(e.target.value)}
              placeholder="user@gmail.com"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 text-xs"
            />
            <datalist id="iptv-admin-known-users">
              {knownUserEmails.map((em) => (
                <option key={em} value={em} />
              ))}
            </datalist>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-slate-600 dark:text-slate-300">وضعیت دسترسی کاربر</span>
            <select
              value={overrideAccess}
              onChange={(e) => setOverrideAccess(e.target.value as 'inherit' | 'allow' | 'deny')}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 text-xs"
            >
              <option value="allow">مجاز اختصاصی (باز)</option>
              <option value="deny">مسدود اختصاصی (بسته)</option>
              <option value="inherit">پیش‌فرض سایت</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-slate-600 dark:text-slate-300">سهمیه حجم اختصاصی (MB)</span>
            <input
              type="number"
              min={10}
              max={50000}
              dir="ltr"
              value={overrideQuotaMb}
              onChange={(e) => setOverrideQuotaMb(e.target.value)}
              placeholder={`پیش‌فرض (${maxPerUserMb})`}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs"
            />
          </label>

          <button
            type="button"
            disabled={Boolean(busyKey)}
            onClick={() => void handleSaveUserOverride(overrideEmail, overrideAccess, overrideQuotaMb)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer h-[34px]"
          >
            ثبت برای کاربر
          </button>
        </div>

        {/* Per-Client Usage & Override Table */}
        {snapshot && snapshot.users.length > 0 && (
          <div className="overflow-x-auto pt-2">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E2636] text-[11px] text-slate-500">
                  <th className="py-2 px-2">کاربر</th>
                  <th className="py-2 px-2">دسترسی</th>
                  <th className="py-2 px-2">حجم مصرفی / سهمیه</th>
                  <th className="py-2 px-2">تعداد فایل</th>
                  <th className="py-2 px-2 text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                {snapshot.users.map((u) => (
                  <tr key={u.email} className="hover:bg-slate-50 dark:hover:bg-[#131A29]">
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{u.displayName}</div>
                      <div dir="ltr" className="text-[10.5px] font-mono-num text-slate-500">
                        {u.email}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                          u.accessOverride === 'allow'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : u.accessOverride === 'deny'
                              ? 'bg-rose-500/15 text-rose-500'
                              : 'bg-slate-500/15 text-slate-400'
                        }`}
                      >
                        {u.accessOverride === 'allow'
                          ? 'باز اختصاصی'
                          : u.accessOverride === 'deny'
                            ? 'مسدود'
                            : 'پیش‌فرض'}
                      </span>
                    </td>
                    <td dir="ltr" className="py-2 px-2 font-mono-num text-[11px]">
                      {formatBytesShort(u.usedBytes)} / {u.quotaMb} MB
                    </td>
                    <td className="py-2 px-2 font-mono-num">
                      {u.recordingsCount}
                      {u.activeCount > 0 && (
                        <span className="mr-1.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 text-[9.5px] font-bold">
                          {u.activeCount} زنده
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-left">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideEmail(u.email);
                            setOverrideAccess(u.accessOverride);
                            setOverrideQuotaMb(u.customQuotaMb ? String(u.customQuotaMb) : '');
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-[#243047] text-[10.5px] hover:border-sky-500 cursor-pointer"
                        >
                          ویرایش
                        </button>
                        {u.recordingsCount > 0 && (
                          <button
                            type="button"
                            disabled={busyKey === `purge:${u.email}`}
                            onClick={() => void handlePurgeUser(u.email)}
                            className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 text-[10.5px] font-semibold cursor-pointer"
                          >
                            پاک‌سازی فایل‌ها
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* All Saved & Active Recordings Table */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#101624] space-y-3">
        <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-indigo-500" />
          آرشیو کل ضبط‌های کلاینت‌ها روی سرور ({snapshot?.recordings.length ?? 0})
        </h4>

        {!snapshot || snapshot.recordings.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6">
            هنوز هیچ فایل ضبطی روی سرور ذخیره نشده است.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E2636] text-[11px] text-slate-500">
                  <th className="py-2 px-2">شبکه</th>
                  <th className="py-2 px-2">کاربر</th>
                  <th className="py-2 px-2">وضعیت</th>
                  <th className="py-2 px-2">مدت / حجم</th>
                  <th className="py-2 px-2">زمان شروع</th>
                  <th className="py-2 px-2 text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                {snapshot.recordings.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-[#131A29]">
                    <td className="py-2 px-2 font-semibold text-slate-800 dark:text-slate-100 max-w-[160px] truncate">
                      {rec.channelName}
                    </td>
                    <td dir="ltr" className="py-2 px-2 font-mono-num text-[10.5px] text-slate-500">
                      {rec.ownerEmail}
                    </td>
                    <td className="py-2 px-2">
                      {rec.status === 'recording' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 text-rose-400 text-[10px] font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                          در حال ضبط
                        </span>
                      ) : rec.status === 'quota_stopped' ? (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 text-[10px] font-bold">
                          توقف با سقف حجم
                        </span>
                      ) : rec.status === 'error' ? (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-500 text-[10px] font-bold">
                          خطا
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-bold">
                          ذخیره‌شده
                        </span>
                      )}
                    </td>
                    <td dir="ltr" className="py-2 px-2 font-mono-num text-[11px]">
                      {formatDurationClock(rec.durationSec)} · {formatBytesShort(rec.sizeBytes)}
                    </td>
                    <td className="py-2 px-2 text-[10.5px] text-slate-500">
                      {formatDateTimeFa(rec.startedAtMs)}
                    </td>
                    <td className="py-2 px-2 text-left">
                      <div className="inline-flex items-center gap-1">
                        {rec.status === 'recording' ? (
                          <button
                            type="button"
                            disabled={busyKey === `stop:${rec.id}`}
                            onClick={() => void handleForceStop(rec.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-bold cursor-pointer"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            توقف
                          </button>
                        ) : (
                          rec.sizeBytes > 0 && (
                            <a
                              href={rec.downloadUrl}
                              download
                              title="دانلود فایل"
                              className="p-1.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                          )
                        )}
                        <button
                          type="button"
                          disabled={busyKey === `del:${rec.id}`}
                          onClick={() => void handleDeleteRec(rec.id)}
                          title="حذف فایل از سرور"
                          className="p-1.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
