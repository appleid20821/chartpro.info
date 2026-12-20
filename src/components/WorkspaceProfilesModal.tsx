import { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  Edit3,
  FolderPlus,
  Layers,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import type { WorkspaceProfile } from '../lib/workspaceProfiles';

export interface WorkspaceProfilesModalProps {
  open: boolean;
  isDark: boolean;
  accountLabel: string;
  profiles: WorkspaceProfile[];
  activeProfileId: string | null;
  currentSummary: {
    pairLabel: string;
    timeframe: Timeframe;
    strategyName: string;
    indicatorsCount: number;
    settings: BacktestSettings;
    activePair: MarketPair;
  };
  onClose: () => void;
  onCreateProfile: (name: string) => void;
  onLoadProfile: (profile: WorkspaceProfile) => void;
  onUpdateProfileFromCurrent: (profileId: string) => void;
  onRenameProfile: (profileId: string, newName: string) => void;
  onDeleteProfile: (profileId: string) => void;
  onExportSingleProfile: (profile: WorkspaceProfile) => void;
  onExportBackup: () => void;
  onImportBackupFile: (
    file: File
  ) => Promise<{ importedCount: number; mode: 'single' | 'all'; profileName?: string }>;
}

function formatDirectionLabel(settings: BacktestSettings): string {
  const dir = settings.tradeDirection ?? (settings.allowShort === false ? 'long_only' : 'both');
  if (dir === 'long_only') return 'فقط لانگ';
  if (dir === 'short_only') return 'فقط شورت';
  return 'لانگ و شورت';
}

function formatRiskSummary(settings: BacktestSettings): string {
  const parts: string[] = [];
  const slOn = settings.stopLossEnabled !== undefined ? settings.stopLossEnabled : settings.stopLossPct > 0;
  const tpOn = settings.takeProfitEnabled !== undefined ? settings.takeProfitEnabled : settings.takeProfitPct > 0;
  if (slOn && settings.stopLossPct > 0) parts.push(`SL ${settings.stopLossPct}%`);
  if (tpOn && settings.takeProfitPct > 0) parts.push(`TP ${settings.takeProfitPct}%`);
  if (settings.trailingStopEnabled) parts.push(`TSL ${settings.trailingStopPct ?? 2}%`);
  if (settings.reverseSignals) parts.push('معکوس');
  return parts.length > 0 ? parts.join(' · ') : 'بدون استاپ';
}

function formatShortDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function WorkspaceProfilesModal({
  open,
  isDark,
  accountLabel,
  profiles,
  activeProfileId,
  currentSummary,
  onClose,
  onCreateProfile,
  onLoadProfile,
  onUpdateProfileFromCurrent,
  onRenameProfile,
  onDeleteProfile,
  onExportSingleProfile,
  onExportBackup,
  onImportBackupFile,
}: WorkspaceProfilesModalProps) {
  const [newName, setNewName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) => {
      const hay = [
        p.name,
        p.strategy.strategyName,
        p.chart.activePair.displayPair,
        p.chart.timeframe,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [profiles, searchQuery]);

  if (!open) return null;

  const flashNotice = (msg: string) => {
    setErrorMsg(null);
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handleCreate = () => {
    const trimmed = newName.trim();
    const finalName =
      trimmed ||
      `${currentSummary.pairLabel} · ${currentSummary.timeframe} · ${currentSummary.strategyName.slice(0, 24)}`;
    onCreateProfile(finalName);
    setNewName('');
    flashNotice(`پروفایل «${finalName}» ذخیره شد.`);
  };

  const handleCommitRename = (profileId: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    onRenameProfile(profileId, trimmed);
    setEditingId(null);
    setEditingName('');
    flashNotice('نام پروفایل به‌روزرسانی شد.');
  };

  const handleImportChange = async (file: File | null) => {
    if (!file) return;
    setErrorMsg(null);
    try {
      const result = await onImportBackupFile(file);
      if (result.mode === 'single') {
        flashNotice(
          `پروفایل «${result.profileName || 'جدید'}» به‌صورت تکی به لیست پروفایل‌های شما اضافه شد.`
        );
      } else {
        flashNotice(`${result.importedCount} پروفایل با موفقیت از فایل بکاپ بازیابی و ادغام شد.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در خواندن فایل بکاپ پروفایل‌ها.');
    }
  };

  const surfaceClass = isDark
    ? 'bg-[#0F1522] border-slate-700/80 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const cardClass = isDark
    ? 'bg-slate-900/70 border-slate-800'
    : 'bg-slate-50/90 border-slate-200';
  const inputClass = isDark
    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-blue-500';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir="rtl"
        className={`w-full max-w-2xl max-h-[88vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${surfaceClass}`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 border-b ${
            isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-500 shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold truncate">پروفایل‌های استراتژی و چارت</h2>
                <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-300 text-[10px] font-bold">
                  {profiles.length} پروفایل · نامحدود
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ذخیره‌سازی لوکال مجزا برای حساب <strong className="font-mono-num">{accountLabel}</strong> + ثبت خودکار در بکاپ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 transition-colors cursor-pointer"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Save Current Snapshot as New Profile */}
          <div className={`rounded-xl border p-3 space-y-2.5 ${cardClass}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400">
                <FolderPlus className="w-3.5 h-3.5" />
                ذخیره تنظیمات فعلی چارت و استراتژی به عنوان پروفایل جدید
              </span>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                type="text"
                maxLength={80}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreate();
                  }
                }}
                placeholder="مثلاً: اسکالپ ۵ دقیقه اتریوم + استاپ تریل"
                className={`flex-1 min-w-[200px] px-3 py-2 rounded-lg border text-xs outline-none ${inputClass}`}
              />
              <button
                type="button"
                onClick={handleCreate}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Bookmark className="w-3.5 h-3.5" />
                <span>ذخیره پروفایل جدید</span>
              </button>
            </div>

            {/* Live snapshot preview */}
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-slate-400">
              <span className="px-2 py-0.5 rounded bg-slate-500/10 font-mono-num">
                {currentSummary.pairLabel} · {currentSummary.timeframe}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-500/10 truncate max-w-[200px]">
                استراتژی: {currentSummary.strategyName}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-500/10">
                {formatDirectionLabel(currentSummary.settings)}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-500/10 font-mono-num">
                {formatRiskSummary(currentSummary.settings)}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-500/10">
                {currentSummary.indicatorsCount} اندیکاتور چارت
              </span>
            </div>
          </div>

          {/* Feedback Notices */}
          {notice && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
          {errorMsg && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-medium">
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Search Profiles */}
          {profiles.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو بر اساس نام پروفایل، استراتژی، جفت‌ارز یا تایم‌فریم..."
                className={`w-full pr-8 pl-3 py-1.5 rounded-lg border text-xs outline-none ${inputClass}`}
              />
            </div>
          )}

          {/* Profiles List */}
          {profiles.length === 0 ? (
            <div className={`rounded-xl border border-dashed p-6 text-center space-y-1.5 ${cardClass}`}>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                هنوز پروفایلی برای این اکانت ذخیره نکرده‌اید.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                نام دلخواه را بالا بنویسید و روی «ذخیره پروفایل جدید» کلیک کنید تا کل تنظیمات استراتژی، استاپ‌ها، جفت‌ارز، تایم‌فریم و اندیکاتورهای چارت با یک کلیک قابل بازیابی باشند.
              </p>
            </div>
          ) : filteredProfiles.length === 0 ? (
            <div className={`rounded-xl border p-4 text-center text-xs text-slate-500 ${cardClass}`}>
              پروفایلی با عبارت «{searchQuery}» پیدا نشد.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredProfiles.map((profile) => {
                const isActive = profile.id === activeProfileId;
                const isEditing = editingId === profile.id;
                const isConfirmDelete = confirmDeleteId === profile.id;
                return (
                  <div
                    key={profile.id}
                    className={`rounded-xl border p-3 transition-colors space-y-2 ${
                      isActive
                        ? isDark
                          ? 'border-blue-500/60 bg-blue-500/10'
                          : 'border-blue-400 bg-blue-50/70'
                        : cardClass
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              maxLength={80}
                              autoFocus
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitRename(profile.id);
                                if (e.key === 'Escape') {
                                  setEditingId(null);
                                  setEditingName('');
                                }
                              }}
                              className={`flex-1 px-2 py-1 rounded border text-xs outline-none ${inputClass}`}
                            />
                            <button
                              type="button"
                              onClick={() => handleCommitRename(profile.id)}
                              className="px-2 py-1 rounded bg-emerald-600 text-white text-[10.5px] font-bold cursor-pointer"
                            >
                              ثبت
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditingName('');
                              }}
                              className="px-2 py-1 rounded bg-slate-500/20 text-xs cursor-pointer"
                            >
                              لغو
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold truncate">{profile.name}</span>
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9.5px] font-bold">
                                فعال
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">
                              {formatShortDate(profile.updatedAtMs)}
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12 font-mono-num font-semibold text-slate-700 dark:text-slate-200">
                            {profile.chart.activePair.displayPair} · {profile.chart.timeframe}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12 truncate max-w-[190px]">
                            {profile.strategy.strategyName}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12">
                            {formatDirectionLabel(profile.strategy.settings)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12 font-mono-num">
                            {formatRiskSummary(profile.strategy.settings)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-500/12">
                            {profile.chart.activeIndicators.length} اندیکاتور
                          </span>
                        </div>
                      </div>

                      {/* Profile Actions */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onLoadProfile(profile);
                            flashNotice(`پروفایل «${profile.name}» روی چارت و استراتژی اعمال شد.`);
                          }}
                          title="بارگذاری و اعمال کامل این پروفایل روی چارت و استراتژی"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>اعمال</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onUpdateProfileFromCurrent(profile.id);
                            flashNotice(`پروفایل «${profile.name}» با تنظیمات فعلی به‌روزرسانی شد.`);
                          }}
                          title="ذخیره تغییرات فعلی روی همین پروفایل"
                          className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                            isDark
                              ? 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-blue-500 hover:text-blue-400'
                              : 'border-slate-300 bg-white text-slate-600 hover:border-blue-500 hover:text-blue-600'
                          }`}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onExportSingleProfile(profile);
                            flashNotice(`بکاپ تکی پروفایل «${profile.name}» دانلود شد.`);
                          }}
                          title="دانلود بکاپ تکی این پروفایل (.json)"
                          className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                            isDark
                              ? 'border-slate-700 bg-slate-950/70 text-emerald-400 hover:border-emerald-500 hover:bg-emerald-500/10'
                              : 'border-slate-300 bg-white text-emerald-600 hover:border-emerald-500 hover:bg-emerald-50'
                          }`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(profile.id);
                            setEditingName(profile.name);
                          }}
                          title="تغییر نام پروفایل"
                          className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                            isDark
                              ? 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-amber-500 hover:text-amber-400'
                              : 'border-slate-300 bg-white text-slate-600 hover:border-amber-500 hover:text-amber-600'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        {isConfirmDelete ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProfile(profile.id);
                              setConfirmDeleteId(null);
                              flashNotice(`پروفایل «${profile.name}» حذف شد.`);
                            }}
                            className="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-bold cursor-pointer"
                          >
                            تایید حذف
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(profile.id)}
                            title="حذف پروفایل"
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              isDark
                                ? 'border-slate-700 bg-slate-950/70 text-slate-400 hover:border-rose-500 hover:text-rose-400'
                                : 'border-slate-300 bg-white text-slate-500 hover:border-rose-500 hover:text-rose-600'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer: Local Backup Export / Import */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t ${
            isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
            پروفایل‌های این اکانت علاوه بر ذخیره لوکال، به‌طور خودکار در بکاپ‌های سرور نیز ثبت می‌شوند.
          </span>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleImportChange(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="ایمپورت فایل بکاپ تکی (اضافه به لیست فعلی) یا بکاپ کل پروفایل‌ها"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                isDark
                  ? 'border-slate-700 bg-slate-950 text-slate-200 hover:border-blue-500'
                  : 'border-slate-300 bg-white text-slate-700 hover:border-blue-500'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>ایمپورت تکی / کلی (.json)</span>
            </button>
            <button
              type="button"
              disabled={profiles.length === 0}
              onClick={() => {
                onExportBackup();
                flashNotice('فایل بکاپ کل پروفایل‌ها دانلود شد.');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>بکاپ کل پروفایل‌ها</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
