import React, { useEffect, useState } from 'react';
import {
  BellRing,
  BookmarkPlus,
  Check,
  Download,
  LayoutTemplate,
  Moon,
  Palette,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SITE_APPEARANCE,
  getSiteThemeById,
  SIGNAL_BORDER_COLOR_PRESETS,
  SITE_LAYOUTS,
  SITE_THEMES,
  type SignalBorderSpeed,
  type SiteAppearanceConfig,
  type SiteLayoutId,
  type SiteThemeId,
} from '../lib/siteTheme';
import type { PageLayoutProfile } from '../lib/pageLayoutProfiles';

interface SiteThemeModalProps {
  isOpen: boolean;
  config: SiteAppearanceConfig;
  onChange: (next: SiteAppearanceConfig) => void;
  onClose: () => void;
  activeTabLabel: string;
  activeProfileId: string | null;
  profiles: PageLayoutProfile[];
  onSaveNewProfile: (name: string) => void;
  onOverwriteProfile: (profileId: string) => void;
  onLoadProfileInActiveTab: (profileId: string) => void;
  onRenameProfile: (profileId: string, nextName: string) => void;
  onDeleteProfile: (profileId: string) => void;
}

function LayoutDiagram({ layoutId, active }: { layoutId: SiteLayoutId; active: boolean }) {
  const chartBox = active
    ? 'bg-blue-500/25 border-blue-500/60'
    : 'bg-slate-200/80 dark:bg-slate-700/60 border-slate-300 dark:border-slate-600';
  const panelBox = active
    ? 'bg-blue-500/12 border-blue-500/35'
    : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700';

  if (layoutId === 'classic') {
    return (
      <div className="w-full h-14 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#070A10] p-1.5 flex flex-col gap-1">
        <div className={`h-2 w-full rounded-[2px] ${panelBox} border`} />
        <div className={`flex-1 w-full rounded-[3px] ${chartBox} border`} />
        <div className={`h-3.5 w-full rounded-[3px] ${panelBox} border`} />
      </div>
    );
  }

  if (layoutId === 'split_right') {
    return (
      <div className="w-full h-14 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#070A10] p-1.5 flex flex-col gap-1">
        <div className={`h-2 w-full rounded-[2px] ${panelBox} border`} />
        <div className="flex-1 flex gap-1">
          <div className={`w-3/5 h-full rounded-[3px] ${chartBox} border`} />
          <div className={`w-2/5 h-full rounded-[3px] ${panelBox} border`} />
        </div>
      </div>
    );
  }

  if (layoutId === 'split_left') {
    return (
      <div className="w-full h-14 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#070A10] p-1.5 flex flex-col gap-1">
        <div className={`h-2 w-full rounded-[2px] ${panelBox} border`} />
        <div className="flex-1 flex gap-1">
          <div className={`w-2/5 h-full rounded-[3px] ${panelBox} border`} />
          <div className={`w-3/5 h-full rounded-[3px] ${chartBox} border`} />
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-14 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#070A10] p-1 flex flex-col gap-0.5">
      <div className={`h-1.5 w-full rounded-[2px] ${panelBox} border`} />
      <div className={`flex-1 w-full rounded-[3px] ${chartBox} border`} />
      <div className={`h-2 w-full rounded-[2px] ${panelBox} border`} />
    </div>
  );
}

function summarizeProfile(profile: PageLayoutProfile): string {
  const theme = getSiteThemeById(profile.snapshot.appearance.themeId);
  const layout = SITE_LAYOUTS.find((l) => l.id === profile.snapshot.appearance.layoutId);
  const mods = Object.values(profile.snapshot.dockState?.modules ?? {});
  const floatingCount = mods.filter((m) => m.zone === 'floating').length;
  const collapsedCount = mods.filter((m) => m.collapsed).length;
  const parts: string[] = [theme.name, layout?.name.replace(' (پیش‌فرض)', '') || 'چیدمان سفارشی'];
  if (floatingCount > 0) parts.push(`${floatingCount} ماژول شناور`);
  if (collapsedCount > 0) parts.push(`${collapsedCount} جمع‌شده`);
  if (profile.snapshot.multiChartLayout > 1) {
    parts.push(`${profile.snapshot.multiChartLayout} چارت`);
  }
  return parts.join(' · ');
}

export const SiteThemeModal: React.FC<SiteThemeModalProps> = ({
  isOpen,
  config,
  onChange,
  onClose,
  activeTabLabel,
  activeProfileId,
  profiles,
  onSaveNewProfile,
  onOverwriteProfile,
  onLoadProfileInActiveTab,
  onRenameProfile,
  onDeleteProfile,
}) => {
  const [newProfileName, setNewProfileName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !renamingId) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose, renamingId]);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(t);
  }, [feedback]);

  if (!isOpen) return null;

  const handleSelectTheme = (themeId: SiteThemeId) => {
    onChange({ ...config, themeId });
  };

  const handleSelectLayout = (layoutId: SiteLayoutId) => {
    onChange({ ...config, layoutId });
  };

  const handleCreateProfile = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = newProfileName.trim() || `چیدمان ${profiles.length + 1}`;
    onSaveNewProfile(cleaned);
    setNewProfileName('');
    setFeedback(`پروفایل «${cleaned}» با تمام تنظیمات صفحه ذخیره شد.`);
  };

  const handleCommitRename = (profileId: string) => {
    const cleaned = renameDraft.trim();
    if (cleaned) {
      onRenameProfile(profileId, cleaned);
      setFeedback(`نام پروفایل به «${cleaned}» تغییر یافت.`);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const signalBorderEnabled = config.multiChartSignalBorderAlert ?? true;
  const signalBorderColor = config.multiChartSignalBorderColor ?? '#FDE68A';
  const signalBorderSpeed: SignalBorderSpeed = config.multiChartSignalBorderSpeed ?? 'normal';
  const signalBorderDuration =
    signalBorderSpeed === 'slow' ? '2.2s' : signalBorderSpeed === 'fast' ? '0.7s' : '1.25s';

  const isDefault =
    config.themeId === DEFAULT_SITE_APPEARANCE.themeId &&
    config.layoutId === DEFAULT_SITE_APPEARANCE.layoutId &&
    signalBorderEnabled === (DEFAULT_SITE_APPEARANCE.multiChartSignalBorderAlert ?? true) &&
    signalBorderColor.toUpperCase() ===
      (DEFAULT_SITE_APPEARANCE.multiChartSignalBorderColor ?? '#FDE68A').toUpperCase() &&
    signalBorderSpeed === (DEFAULT_SITE_APPEARANCE.multiChartSignalBorderSpeed ?? 'normal');

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="تنظیم تم رنگی، چیدمان و پروفایل‌های کلی صفحه"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#1E2636]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Palette className="w-4 h-4 text-blue-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                تم رنگی، چیدمان و پروفایل‌های کلی صفحه
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                تب فعال:{' '}
                <span dir="ltr" className="font-semibold text-slate-700 dark:text-slate-200">
                  {activeTabLabel}
                </span>{' '}
                · هر تب می‌تواند پروفایل چیدمان مستقل خود را بارگذاری کند.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isDefault && (
              <button
                type="button"
                onClick={() => onChange({ ...DEFAULT_SITE_APPEARANCE })}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#131926] transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                پیش‌فرض
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#131926] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-6">
          {/* Section 1: Full Page & Modular Layout Profiles (Save Multiple + Load Per Tab) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <BookmarkPlus className="w-3.5 h-3.5 text-blue-500" />
                پروفایل‌های کلی صفحه و چیدمان ({profiles.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ذخیره تم، جایگاه و ابعاد ماژول‌ها، پنجره‌های شناور، ظاهر چارت و تب فعال
              </span>
            </div>

            {/* Save Current Tab Page Settings Form */}
            <form
              onSubmit={handleCreateProfile}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0F1420]"
            >
              <input
                type="text"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                maxLength={50}
                placeholder="نام پروفایل جدید (مثلاً: چیدمان اسکلپ چپ‌چین، بکتست شناور...)"
                className="flex-1 min-w-0 h-8.5 px-3 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                className="h-8.5 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                ذخیره تنظیمات فعلی صفحه
              </button>
            </form>

            {feedback && (
              <div className="px-3 py-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{feedback}</span>
              </div>
            )}

            {/* Saved Profiles List */}
            {profiles.length === 0 ? (
              <div className="px-4 py-4 rounded-xl border border-dashed border-slate-200 dark:border-[#1E2636] text-center text-[11.5px] text-slate-500 dark:text-slate-400">
                هنوز پروفایل چیدمانی ذخیره نشده است. پس از جابه‌جایی، شناور یا جمع کردن ماژول‌ها و انتخاب تم، نامی وارد کرده و روی «ذخیره تنظیمات فعلی صفحه» بزنید تا بتوانید آن را در هر تب به‌صورت جداگانه بارگذاری کنید.
              </div>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pl-0.5">
                {profiles.map((profile) => {
                  const isActiveOnTab = activeProfileId === profile.id;
                  const isRenaming = renamingId === profile.id;
                  const themeDef = getSiteThemeById(profile.snapshot.appearance.themeId);

                  return (
                    <div
                      key={profile.id}
                      className={`p-2.5 rounded-xl border flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 transition-colors ${
                        isActiveOnTab
                          ? 'border-blue-500/70 bg-blue-500/5'
                          : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/50 dark:bg-[#0F1420] hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {/* Theme Color Indicator */}
                        <span
                          className="w-6 h-6 rounded-lg border shrink-0 flex items-center justify-center"
                          style={{
                            backgroundColor: themeDef.swatches.canvas,
                            borderColor: themeDef.swatches.border,
                          }}
                          title={themeDef.name}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: themeDef.swatches.accent }}
                          />
                        </span>

                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameDraft}
                                autoFocus
                                maxLength={50}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleCommitRename(profile.id);
                                  if (e.key === 'Escape') {
                                    setRenamingId(null);
                                    setRenameDraft('');
                                  }
                                }}
                                className="flex-1 min-w-0 h-7 px-2 rounded-md border border-blue-500 bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleCommitRename(profile.id)}
                                className="p-1 rounded bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
                                title="ثبت نام"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {profile.name}
                                </span>
                                {isActiveOnTab && (
                                  <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                                    · فعال در این تب
                                  </span>
                                )}
                              </div>
                              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {summarizeProfile(profile)}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {!isRenaming && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onLoadProfileInActiveTab(profile.id);
                              setFeedback(`پروفایل «${profile.name}» فقط روی تب فعلی بارگذاری شد.`);
                            }}
                            className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
                              isActiveOnTab
                                ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300 hover:bg-blue-600/25'
                                : 'bg-blue-600 hover:bg-blue-500 text-white'
                            }`}
                            title="بارگذاری این چیدمان فقط در تب فعلی (بدون تغییر تب‌های دیگر)"
                          >
                            <Download className="w-3 h-3" />
                            <span>بارگذاری در این تب</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onOverwriteProfile(profile.id);
                              setFeedback(`پروفایل «${profile.name}» با تغییرات جدید این تب بروزرسانی شد.`);
                            }}
                            title="بروزرسانی این پروفایل با چیدمان فعلی صفحه"
                            aria-label="بروزرسانی پروفایل"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(profile.id);
                              setRenameDraft(profile.name);
                            }}
                            title="تغییر نام پروفایل"
                            aria-label="تغییر نام پروفایل"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProfile(profile.id);
                              setFeedback(`پروفایل «${profile.name}» حذف شد.`);
                            }}
                            title="حذف پروفایل"
                            aria-label="حذف پروفایل"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="border-t border-slate-200 dark:border-[#1E2636]" />

          {/* Section 2: Color Themes */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-slate-400" />
                انتخاب تم رنگی
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ۴ تم تاریک · ۲ تم روشن
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {SITE_THEMES.map((theme) => {
                const active = config.themeId === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => handleSelectTheme(theme.id)}
                    className={`text-right p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-2.5 ${
                      active
                        ? 'border-blue-500 bg-blue-500/5 ring-1 ring-blue-500/40'
                        : 'border-slate-200 dark:border-[#1E2636] hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/60 dark:bg-[#0F1420]'
                    }`}
                  >
                    {/* Mini Theme Swatch Preview */}
                    <div
                      className="w-full h-11 rounded-lg border overflow-hidden flex flex-col justify-between p-1.5"
                      style={{
                        backgroundColor: theme.swatches.canvas,
                        borderColor: theme.swatches.border,
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <span
                            className="w-5 h-1.5 rounded-xs"
                            style={{ backgroundColor: theme.swatches.accent }}
                          />
                          <span
                            className="w-7 h-1.5 rounded-xs opacity-40"
                            style={{ backgroundColor: theme.swatches.text }}
                          />
                        </div>
                        {theme.mode === 'dark' ? (
                          <Moon className="w-3 h-3 opacity-60" style={{ color: theme.swatches.text }} />
                        ) : (
                          <Sun className="w-3 h-3 opacity-70" style={{ color: theme.swatches.text }} />
                        )}
                      </div>
                      <div
                        className="w-full h-5 rounded-sm border flex items-center justify-between px-1.5"
                        style={{
                          backgroundColor: theme.swatches.surface,
                          borderColor: theme.swatches.border,
                        }}
                      >
                        <span
                          className="w-8 h-1 rounded-xs opacity-65"
                          style={{ backgroundColor: theme.swatches.text }}
                        />
                        <span
                          className="w-3.5 h-2 rounded-xs"
                          style={{ backgroundColor: theme.swatches.accent }}
                        />
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {theme.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                          {theme.subtitle}
                        </div>
                      </div>
                      {active && (
                        <span className="w-4 h-4 rounded-full bg-blue-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-slate-200 dark:border-[#1E2636]" />

          {/* Section 3: Base Workspace Layouts */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <LayoutTemplate className="w-3.5 h-3.5 text-slate-400" />
                چیدمان‌های آماده صفحه کاری
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                چیدمان دوستونه در نمایشگرهای عریض فعال می‌شود
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SITE_LAYOUTS.map((layout) => {
                const active = config.layoutId === layout.id;
                return (
                  <button
                    key={layout.id}
                    type="button"
                    onClick={() => handleSelectLayout(layout.id)}
                    className={`text-right p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-2.5 ${
                      active
                        ? 'border-blue-500 bg-blue-500/5 ring-1 ring-blue-500/40'
                        : 'border-slate-200 dark:border-[#1E2636] hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/60 dark:bg-[#0F1420]'
                    }`}
                  >
                    <LayoutDiagram layoutId={layout.id} active={active} />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {layout.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                          {layout.subtitle}
                        </div>
                      </div>
                      {active && (
                        <span className="w-4 h-4 rounded-full bg-blue-500 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-slate-200 dark:border-[#1E2636]" />

          {/* Section 4: Multi-Chart Flashing Signal Border Alert */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <BellRing className="w-3.5 h-3.5 text-amber-400" />
                هشدار نوار دور چارت در حالت چندچارته
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                بدون نیاز به تنظیم آلارم · با کلیک روی چارت قطع می‌شود
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0F1420] space-y-3.5">
              {/* Toggle Row */}
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    چشمک‌زدن نوار نازک دور چارت هنگام صدور سیگنال ورود یا خروج
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                    هر زمان در هرکدام از چارت‌های چندگانه سیگنال ورود یا خروج جدید صادر شود، کادر نازک دور همان چارت خاموش و روشن می‌شود تا زمانی که روی آن کلیک کنید.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={signalBorderEnabled}
                  onClick={() =>
                    onChange({
                      ...config,
                      multiChartSignalBorderAlert: !signalBorderEnabled,
                    })
                  }
                  className="shrink-0 cursor-pointer"
                  aria-label="فعال‌سازی هشدار نوار دور چارت"
                >
                  <span
                    dir="ltr"
                    className={`inline-flex h-5.5 w-10 items-center rounded-full p-0.5 transition-colors ${
                      signalBorderEnabled
                        ? 'bg-emerald-500 justify-end'
                        : 'bg-slate-300 dark:bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="inline-block h-4.5 w-4.5 rounded-full bg-white shadow" />
                  </span>
                </button>
              </div>

              {/* Color, Speed & Live Preview */}
              <div
                className={`grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2.5 border-t border-slate-200/80 dark:border-[#1E2636] transition-opacity ${
                  signalBorderEnabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
                }`}
              >
                <div className="sm:col-span-7 space-y-2.5">
                  <div>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      رنگ نوار هشدار
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SIGNAL_BORDER_COLOR_PRESETS.map((preset) => {
                        const selected =
                          signalBorderColor.toUpperCase() === preset.value.toUpperCase();
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            title={preset.label}
                            onClick={() =>
                              onChange({
                                ...config,
                                multiChartSignalBorderColor: preset.value,
                              })
                            }
                            className={`w-6 h-6 rounded-md border transition-transform cursor-pointer flex items-center justify-center ${
                              selected
                                ? 'scale-110 ring-2 ring-blue-500 border-white dark:border-slate-900'
                                : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                            }`}
                            style={{ backgroundColor: preset.value }}
                          >
                            {selected && <Check className="w-3 h-3 text-slate-900" />}
                          </button>
                        );
                      })}
                      <label
                        title="انتخاب رنگ دلخواه"
                        className="inline-flex items-center gap-1 px-2 h-6 rounded-md border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer hover:border-blue-500/60"
                      >
                        <input
                          type="color"
                          value={signalBorderColor}
                          onChange={(e) =>
                            onChange({
                              ...config,
                              multiChartSignalBorderColor: e.target.value.toUpperCase(),
                            })
                          }
                          className="w-3.5 h-3.5 rounded border-0 bg-transparent p-0 cursor-pointer"
                        />
                        <span dir="ltr" className="font-mono-num">
                          {signalBorderColor}
                        </span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      سرعت خاموش و روشن شدن
                    </div>
                    <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17]">
                      {(
                        [
                          { id: 'slow', label: 'آرام' },
                          { id: 'normal', label: 'متعادل' },
                          { id: 'fast', label: 'سریع' },
                        ] as const
                      ).map((opt) => {
                        const active = signalBorderSpeed === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              onChange({
                                ...config,
                                multiChartSignalBorderSpeed: opt.id,
                              })
                            }
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161E2E]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Live Mini Preview */}
                <div className="sm:col-span-5 flex flex-col justify-center">
                  <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    پیش‌نمایش زنده
                  </div>
                  <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] h-20 flex flex-col">
                    <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200/80 dark:border-[#1E2636] bg-slate-50/90 dark:bg-[#101624] text-[9.5px]">
                      <span dir="ltr" className="font-mono-num font-bold text-slate-800 dark:text-slate-100">
                        #3 BTC / USDT
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        سیگنال جدید
                      </span>
                    </div>
                    <div className="flex-1 flex items-end justify-around px-3 py-2 gap-1 opacity-75">
                      <span className="w-1.5 h-4 bg-rose-500/80 rounded-[1px]" />
                      <span className="w-1.5 h-6 bg-emerald-500/80 rounded-[1px]" />
                      <span className="w-1.5 h-5 bg-rose-500/80 rounded-[1px]" />
                      <span className="w-1.5 h-8 bg-emerald-500/85 rounded-[1px]" />
                      <span className="w-1.5 h-10 bg-emerald-500 rounded-[1px]" />
                    </div>
                    {signalBorderEnabled && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-lg multi-chart-signal-flash-border"
                        style={
                          {
                            border: `2px solid ${signalBorderColor}`,
                            boxShadow: `inset 0 0 8px ${signalBorderColor}55`,
                            '--signal-flash-duration': signalBorderDuration,
                          } as React.CSSProperties
                        }
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
