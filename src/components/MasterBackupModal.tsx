import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Cloud,
  CloudOff,
  Download,
  FileUp,
  HardDriveDownload,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { MasterWorkspaceBackup } from '../lib/masterWorkspaceBackup';

interface MasterBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  backups: MasterWorkspaceBackup[];
  activeTabsCount: number;
  cloudAuthenticated: boolean;
  cloudEmail: string | null;
  isSyncingCloud: boolean;
  onRefreshCloud: () => void;
  onSaveNewBackup: (
    name: string
  ) => Promise<{ ok: boolean; name: string; savedToServer?: boolean; error?: string }>;
  onOverwriteBackup: (
    backupId: string
  ) => Promise<{ ok: boolean; savedToServer?: boolean; error?: string }>;
  onRestoreBackup: (backupId: string) => boolean;
  onRenameBackup: (backupId: string, nextName: string) => void | Promise<void>;
  onDeleteBackup: (backupId: string) => void | Promise<void>;
  onImportBackupFile: (jsonText: string) => Promise<{ ok: boolean; message: string }>;
}

function formatBackupDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function downloadBackupAsJson(backup: MasterWorkspaceBackup): void {
  try {
    const safeName =
      backup.name.replace(/[^\u0600-\u06FFa-zA-Z0-9_\-\s]/g, '').trim().slice(0, 36) ||
      'workspace-backup';
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ethlab-full-backup-${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch {
    // ignore download errors
  }
}

export const MasterBackupModal: React.FC<MasterBackupModalProps> = ({
  isOpen,
  onClose,
  backups,
  activeTabsCount,
  cloudAuthenticated,
  cloudEmail,
  isSyncingCloud,
  onRefreshCloud,
  onSaveNewBackup,
  onOverwriteBackup,
  onRestoreBackup,
  onRenameBackup,
  onDeleteBackup,
  onImportBackupFile,
}) => {
  const [nameDraft, setNameDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [busyBackupId, setBusyBackupId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !renamingId) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, renamingId]);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 4000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  if (!isOpen) return null;

  const handleSaveSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const res = await onSaveNewBackup(nameDraft);
      if (res.ok) {
        setNameDraft('');
        setFeedback({
          type: 'ok',
          text: res.savedToServer
            ? `بکاپ کامل «${res.name}» با موفقیت روی سرور ذخیره شد و در همه دستگاه‌ها قابل بازیابی است.`
            : `بکاپ کامل «${res.name}» با تمام تب‌ها، چیدمان‌ها، استراتژی‌ها، خطوط، آلارم‌ها و پنجره‌های باز ذخیره شد.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text:
            res.error ||
            'ذخیره بکاپ ناموفق بود؛ یک بکاپ قدیمی را حذف کنید یا خروجی فایل JSON بگیرید.',
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsSaving(true);
    try {
      const text = await file.text();
      const res = await onImportBackupFile(text);
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch {
      setFeedback({ type: 'err', text: 'خواندن فایل بکاپ ناموفق بود.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCommitRename = (backupId: string) => {
    const cleaned = renameDraft.trim();
    if (cleaned) {
      void onRenameBackup(backupId, cleaned);
      setFeedback({ type: 'ok', text: `نام بکاپ به «${cleaned}» تغییر یافت.` });
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ذخیره و بازیابی کلی فضای کاری"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#1E2636]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Archive className="w-4 h-4 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                ذخیره و بازیابی کلی کل فضای کاری
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                شامل همه {activeTabsCount} تب باز، چیدمان‌ها، استراتژی‌ها، تنظیمات چارت، خطوط رسم‌شده، آلارم‌ها و پنجره‌های باز
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="وارد کردن فایل پشتیبان JSON از سیستم"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-[#1E2636] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#131926] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5 text-blue-500" />
              ورود از فایل
            </button>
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

        <div className="p-5 space-y-5">
          {/* Cloud Server Sync Strip */}
          <div
            className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-[11.5px] ${
              cloudAuthenticated
                ? 'border-sky-500/30 bg-sky-500/8 text-sky-800 dark:text-sky-200'
                : 'border-amber-500/30 bg-amber-500/8 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {cloudAuthenticated ? (
                <Cloud className="w-4 h-4 text-sky-500 shrink-0" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className="leading-snug truncate">
                {cloudAuthenticated
                  ? `ذخیره‌سازی روی سرور فعال است${cloudEmail ? ` (${cloudEmail})` : ''} — بکاپ‌ها در همه دستگاه‌ها همگام می‌شوند.`
                  : 'در حالت مهمان، ذخیره کلی فقط در همین مرورگر می‌ماند. برای دسترسی در دستگاه‌های دیگر وارد حساب کاربری شوید.'}
              </span>
            </div>
            {cloudAuthenticated && (
              <button
                type="button"
                disabled={isSyncingCloud}
                onClick={onRefreshCloud}
                title="بروزرسانی لیست از سرور"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-sky-500/35 hover:bg-sky-500/15 text-[10.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingCloud ? 'animate-spin' : ''}`} />
                <span>همگام‌سازی</span>
              </button>
            )}
          </div>

          {/* Save Everything Now Card */}
          <form
            onSubmit={(e) => void handleSaveSubmit(e)}
            className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2.5"
          >
            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <HardDriveDownload className="w-3.5 h-3.5 text-emerald-500" />
              ذخیره یکجا از وضعیت فعلی کل سایت
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={60}
                placeholder="نام دلخواه بکاپ (اختیاری — مثلاً: میز ترید کامل امروز، بکاپ قبل تغییر استراتژی...)"
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={isSaving}
                className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                {isSaving ? 'در حال ذخیره...' : 'ذخیره کلی همه چیز'}
              </button>
            </div>
          </form>

          {feedback && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Saved Full Backups List */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                بکاپ‌های کامل ذخیره‌شده ({backups.length})
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                بازیابی، کل تب‌ها، خطوط، آلارم‌ها و پنجره‌ها را دقیقاً به لحظه ذخیره برمی‌گرداند
              </span>
            </div>

            {isSyncingCloud && backups.length === 0 ? (
              <div className="px-4 py-6 rounded-xl border border-dashed border-slate-200 dark:border-[#1E2636] text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                <span>در حال دریافت بکاپ‌های ذخیره‌شده از سرور...</span>
              </div>
            ) : backups.length === 0 ? (
              <div className="px-4 py-6 rounded-xl border border-dashed border-slate-200 dark:border-[#1E2636] text-center text-xs text-slate-500 dark:text-slate-400">
                هنوز بکاپ کاملی ذخیره نشده است. روی «ذخیره کلی همه چیز» بزنید تا یک نسخه کامل از تمام تب‌ها، چیدمان‌ها، استراتژی‌ها، خطوط چارت، آلارم‌ها و پنجره‌های باز ثبت شود.
              </div>
            ) : (
              <div className="space-y-2.5">
                {backups.map((bk) => {
                  const isRenaming = renamingId === bk.id;
                  const s = bk.summary;
                  const summaryParts = [
                    `${s.tabsCount} تب`,
                    `${s.scriptsCount} استراتژی`,
                    `${s.drawingsCount} خط چارت`,
                    `${s.alertsCount} آلارم`,
                    ...(s.openWindowsCount > 0 ? [`${s.openWindowsCount} پنجره باز`] : []),
                  ];

                  return (
                    <div
                      key={bk.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/60 dark:bg-[#0F1420] hover:border-slate-300 dark:hover:border-slate-600 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        {isRenaming ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={renameDraft}
                              autoFocus
                              maxLength={60}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitRename(bk.id);
                                if (e.key === 'Escape') {
                                  setRenamingId(null);
                                  setRenameDraft('');
                                }
                              }}
                              className="flex-1 min-w-0 h-7.5 px-2.5 rounded-md border border-blue-500 bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleCommitRename(bk.id)}
                              className="p-1.5 rounded bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {bk.name}
                              </span>
                              <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
                                {formatBackupDate(bk.updatedAt)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                              {summaryParts.join(' · ')}
                            </div>
                          </>
                        )}
                      </div>

                      {!isRenaming && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const ok = onRestoreBackup(bk.id);
                              if (ok) {
                                setFeedback({
                                  type: 'ok',
                                  text: `کل فضای کاری از بکاپ «${bk.name}» با موفقیت بازیابی شد.`,
                                });
                              }
                            }}
                            className="h-7.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                            title="بازیابی کامل تمام تب‌ها، چیدمان‌ها، استراتژی‌ها، خطوط، آلارم‌ها و پنجره‌های باز"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>بازیابی کامل</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyBackupId === bk.id}
                            onClick={async () => {
                              setBusyBackupId(bk.id);
                              try {
                                const res = await onOverwriteBackup(bk.id);
                                setFeedback(
                                  res.ok
                                    ? {
                                        type: 'ok',
                                        text: res.savedToServer
                                          ? `بکاپ «${bk.name}» با وضعیت جدید روی سرور بروزرسانی شد.`
                                          : `بکاپ «${bk.name}» با وضعیت جدید کل سایت بروزرسانی شد.`,
                                      }
                                    : {
                                        type: 'err',
                                        text: res.error || 'بروزرسانی بکاپ ناموفق بود.',
                                      }
                                );
                              } finally {
                                setBusyBackupId(null);
                              }
                            }}
                            title="بروزرسانی این بکاپ با وضعیت فعلی کل سایت"
                            aria-label="بروزرسانی بکاپ"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${busyBackupId === bk.id ? 'animate-spin' : ''}`}
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => downloadBackupAsJson(bk)}
                            title="دانلود فایل پشتیبان (JSON) روی سیستم"
                            aria-label="دانلود فایل بکاپ"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(bk.id);
                              setRenameDraft(bk.name);
                            }}
                            title="تغییر نام بکاپ"
                            aria-label="تغییر نام بکاپ"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onDeleteBackup(bk.id);
                              setFeedback({ type: 'ok', text: `بکاپ «${bk.name}» حذف شد.` });
                            }}
                            title="حذف بکاپ"
                            aria-label="حذف بکاپ"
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
        </div>
      </div>
    </div>
  );
};
