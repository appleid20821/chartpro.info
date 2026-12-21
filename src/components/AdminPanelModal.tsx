import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Code2,
  Coins,
  Copy,
  Crown,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Settings2,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  apiAdminAddAdmin,
  apiAdminBulkFeatureGates,
  apiAdminClearApiCache,
  apiAdminDeleteScript,
  apiAdminDeleteUser,
  apiAdminGetApis,
  apiAdminGetScripts,
  apiAdminRecheckWallets,
  apiAdminRemoveAdmin,
  apiAdminSaveTokenGate,
  apiAdminSetChatMenuEnabled,
  apiAdminUpdateTabLimits,
  apiAdminSetUserTier,
  apiAdminTestAllApis,
  apiAdminTestApi,
  apiAdminUpdateApi,
  apiAdminUpdateFeatureGate,
  apiGetAdminOverview,
  apiAdminGetBackups,
  apiAdminCreateBackup,
  apiAdminCreateFullBackup,
  apiAdminRestoreBackup,
  apiAdminRestoreFullBackupById,
  apiAdminRestoreFullBackupUpload,
  apiAdminDownloadBackupBlob,
  apiAdminUpdateBackupSettings,
  apiAdminTestTelegramBackup,
  apiAdminSendBackupToTelegram,
  apiAdminDeleteServerBackup,
  apiAdminResetUserPassword,
  apiAdminSendUserResetCode,
  apiAdminGetAuthMailSettings,
  apiAdminUpdateAuthMailSettings,
  apiAdminGetIranProxy,
  apiAdminUpdateIranProxy,
  apiAdminTestIranProxy,
  apiAdminDeleteIranProxy,
} from '../lib/accessApi';
import {
  listDriveBackups,
  uploadBackupToDrive,
  uploadFullArchiveToDrive,
  downloadBackupFromDrive,
  downloadDriveBackupBlob,
  deleteDriveBackup,
  type DriveFileItem,
} from '../lib/driveBackup';
import { signInWithPopup, GoogleAuthProvider } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  deleteCloudScriptAsAdmin,
  deleteCloudUserByEmailAsAdmin,
  loadAllCloudScriptsForAdmin,
} from '../lib/userStorage';
import type {
  AdminApiCategory,
  AdminApiItem,
  AdminDashboardPayload,
  AdminSavedScriptRecord,
  AdminUserRecord,
  SiteFeatureAccessMode,
  SiteFeatureCategory,
  SiteFeatureId,
  BackupArchiveMeta,
  BackupScheduleConfig,
  SiteSeoSettings,
  AdminPasswordResetResult,
  AdminIranProxyStatus,
  AdminIranProxyTestResult,
} from '../types/access';
import { Archive, Bug, Download, Upload, HardDrive, Calendar, Globe, Layers, Rocket, Tv } from 'lucide-react';
import { AdminSiteSeoTab } from './AdminSiteSeoTab';
import { AdminSshDeployTab } from './AdminSshDeployTab';
import { AdminDebugConsoleTab } from './AdminDebugConsoleTab';
import { AdminPineCatalogTab } from './AdminPineCatalogTab';
import { AdminAuthMailSupportTab } from './AdminAuthMailSupportTab';
import { AdminIptvRecordingsTab } from './AdminIptvRecordingsTab';

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAccessUpdated: () => void;
  onSiteSettingsUpdated?: (settings: SiteSeoSettings) => void;
  onCatalogUpdated?: () => void;
  onLoadScript?: (code: string, name: string) => void;
}

type AdminTab = 'users' | 'authmail' | 'features' | 'catalog' | 'seo' | 'ssh' | 'debug' | 'scripts' | 'apis' | 'wallets' | 'tokengate' | 'admins' | 'backup' | 'iptv';

const FEATURE_TIMED_PRESETS: { id: string; label: string; minutes: number }[] = [
  { id: '60', label: '۱ ساعت', minutes: 60 },
  { id: '360', label: '۶ ساعت', minutes: 360 },
  { id: '1440', label: '۲۴ ساعت (۱ روز)', minutes: 1440 },
  { id: '4320', label: '۳ روز', minutes: 4320 },
  { id: '10080', label: '۷ روز', minutes: 10080 },
  { id: '43200', label: '۳۰ روز', minutes: 43200 },
  { id: 'custom', label: 'ساعت دلخواه', minutes: 120 },
];

const DURATION_PRESETS: { id: string; label: string; days?: number; permanent?: boolean }[] = [
  { id: '30', label: '۱ ماه (۳۰ روز)', days: 30 },
  { id: '90', label: '۳ ماه (۹۰ روز)', days: 90 },
  { id: '180', label: '۶ ماه (۱۸۰ روز)', days: 180 },
  { id: '365', label: '۱ سال (۳۶۵ روز)', days: 365 },
  { id: 'permanent', label: 'دائمی (نامحدود)', permanent: true },
  { id: 'custom', label: 'تعداد روز دلخواه' },
];

function formatDateTime(ms: number | null): string {
  if (!ms) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function shortAddr(addr: string): string {
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function renderTierBadge(u: AdminUserRecord) {
  if (u.reason === 'admin') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/15 border border-purple-500/30 text-[10px] font-semibold text-purple-600 dark:text-purple-300">
        <Shield className="w-3 h-3" />
        ادمین کل
      </span>
    );
  }
  if (u.reason === 'manual_premium') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
        <Crown className="w-3 h-3" />
        پرمیوم (دستی)
      </span>
    );
  }
  if (u.reason === 'token_gate') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
        <Coins className="w-3 h-3" />
        پرمیوم (کوین ولت)
      </span>
    );
  }
  if (u.reason === 'trial') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
        <Clock className="w-3 h-3" />
        ترایال ({u.trialDaysRemaining} روز مانده)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
      رایگان (Free)
    </span>
  );
}

export function AdminPanelModal({
  isOpen,
  onClose,
  onAccessUpdated,
  onSiteSettingsUpdated,
  onCatalogUpdated,
  onLoadScript,
}: AdminPanelModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [data, setData] = useState<AdminDashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [freeTabLimitDraft, setFreeTabLimitDraft] = useState<number>(2);
  const [vipTabLimitDraft, setVipTabLimitDraft] = useState<number>(5);

  useEffect(() => {
    if (data?.sitePolicy?.tabLimits) {
      setFreeTabLimitDraft(data.sitePolicy.tabLimits.freeMaxTabs);
      setVipTabLimitDraft(data.sitePolicy.tabLimits.vipMaxTabs);
    }
  }, [data?.sitePolicy?.tabLimits]);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // User tab controls
  const [userSearch, setUserSearch] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDurationPreset, setNewDurationPreset] = useState<string>('30');
  const [newCustomDays, setNewCustomDays] = useState<string>('30');
  const [rowDurationByEmail, setRowDurationByEmail] = useState<Record<string, string>>({});
  const [rowCustomDaysByEmail, setRowCustomDaysByEmail] = useState<Record<string, string>>({});
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState<string | null>(null);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<AdminUserRecord | null>(null);
  const [resetCustomPassword, setResetCustomPassword] = useState('');
  const [resetSendEmail, setResetSendEmail] = useState(true);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetResult, setResetResult] = useState<AdminPasswordResetResult | null>(null);
  const [require2faSignup, setRequire2faSignup] = useState<boolean>(false);
  const [smtpReadyFor2fa, setSmtpReadyFor2fa] = useState<boolean>(false);
  const [toggling2faQuick, setToggling2faQuick] = useState<boolean>(false);

  // Saved scripts viewer state
  const [scriptsList, setScriptsList] = useState<AdminSavedScriptRecord[]>([]);
  const [scriptsLoading, setScriptsLoading] = useState(false);
  const [scriptSearch, setScriptSearch] = useState('');
  const [scriptSourceFilter, setScriptSourceFilter] = useState<'all' | 'server' | 'cloud'>('all');
  const [expandedScriptKey, setExpandedScriptKey] = useState<string | null>(null);
  const [confirmDeleteScriptKey, setConfirmDeleteScriptKey] = useState<string | null>(null);

  // Connected APIs manager state
  const [apisList, setApisList] = useState<AdminApiItem[]>([]);
  const [apisLoading, setApisLoading] = useState(false);
  const [apiCategoryFilter, setApiCategoryFilter] = useState<'all' | AdminApiCategory | 'infra'>('all');

  // Admin-only Iran HTTP Proxy (for Tabdeal Futures API)
  const [iranProxy, setIranProxy] = useState<AdminIranProxyStatus | null>(null);
  const [iranProxyUrlInput, setIranProxyUrlInput] = useState('');
  const [iranProxyNoteInput, setIranProxyNoteInput] = useState('');
  const [iranProxyEnabledDraft, setIranProxyEnabledDraft] = useState(false);
  const [showIranProxyUrl, setShowIranProxyUrl] = useState(false);
  const [iranProxyTestFeedback, setIranProxyTestFeedback] = useState<AdminIranProxyTestResult | null>(null);

  // Backup & Cloud Update state
  const [serverBackups, setServerBackups] = useState<BackupArchiveMeta[]>([]);
  const [backupSettings, setBackupSettings] = useState<BackupScheduleConfig>({ frequency: 'disabled', lastBackupAtMs: null, autoDriveSync: false });
  const [backupBusy, setBackupBusy] = useState(false);
  const [tgBackupBotToken, setTgBackupBotToken] = useState('');
  const [tgBackupChatId, setTgBackupChatId] = useState('');
  const [tgAutoSync, setTgAutoSync] = useState(false);
  const [tgBackupBusy, setTgBackupBusy] = useState(false);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveBackups, setDriveBackups] = useState<DriveFileItem[]>([]);
  const [isDriveLoading, setIsDriveLoading] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmText: string;
    isDanger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const loadBackupsData = useCallback(async () => {
    try {
      const res = await apiAdminGetBackups();
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      setTgBackupChatId(res.settings?.telegramChatId || '');
      setTgAutoSync(Boolean(res.settings?.autoTelegramSync));
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در بارگذاری اطلاعات پشتیبان');
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'backup') {
      void loadBackupsData();
    }
  }, [activeTab, loadBackupsData]);

  const formatByteSize = (bytes: number | string | undefined): string => {
    const n = typeof bytes === 'string' ? Number(bytes) : bytes;
    if (!n || !Number.isFinite(n)) return '—';
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / 1024).toFixed(1)} KB`;
  };

  const handleUpdateBackupSettings = async (freq: string, mode?: 'data' | 'full') => {
    setBackupBusy(true);
    setError(null);
    try {
      const res = await apiAdminUpdateBackupSettings(freq, backupSettings.autoDriveSync, mode ?? backupSettings.backupMode ?? 'data');
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      setNotice('تنظیمات پشتیبان‌گیری خودکار با موفقیت به‌روز شد.');
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در تنظیم زمان‌بندی بکاپ');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSaveTelegramBackupSettings = async (clearToken = false) => {
    setTgBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiAdminUpdateBackupSettings(
        backupSettings.frequency,
        backupSettings.autoDriveSync,
        backupSettings.backupMode ?? 'data',
        {
          autoTelegramSync: tgAutoSync,
          telegramChatId: tgBackupChatId.trim(),
          ...(clearToken
            ? { clearTelegramBotToken: true }
            : tgBackupBotToken.trim()
              ? { telegramBotToken: tgBackupBotToken.trim() }
              : {}),
        }
      );
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      setTgBackupChatId(res.settings?.telegramChatId || '');
      setTgAutoSync(Boolean(res.settings?.autoTelegramSync));
      setTgBackupBotToken('');
      setNotice(
        clearToken
          ? 'توکن ربات بکاپ تلگرام با موفقیت حذف شد.'
          : 'تنظیمات ربات بکاپ تلگرام با موفقیت روی سرور ذخیره شد.'
      );
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات ربات بکاپ تلگرام');
    } finally {
      setTgBackupBusy(false);
    }
  };

  const handleTestTelegramBackup = async () => {
    setTgBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiAdminTestTelegramBackup({
        botToken: tgBackupBotToken.trim() || undefined,
        chatId: tgBackupChatId.trim() || undefined,
      });
      setNotice(res.message);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'تست اتصال ربات بکاپ تلگرام ناموفق بود.');
    } finally {
      setTgBackupBusy(false);
    }
  };

  const handleSendBackupToTelegram = async (payload: { backupId?: string; mode?: 'data' | 'full' }) => {
    setTgBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiAdminSendBackupToTelegram(payload);
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      const sizeStr = res.sizeBytes ? ` (${formatByteSize(res.sizeBytes)})` : '';
      setNotice(
        `فایل بکاپ «${res.filename || ''}»${sizeStr} با موفقیت به ربات تلگرام ارسال شد.`
      );
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ارسال فایل بکاپ به ربات تلگرام.');
      void loadBackupsData();
    } finally {
      setTgBackupBusy(false);
    }
  };

  const handleTriggerBackupNow = async () => {
    setBackupBusy(true);
    setError(null);
    try {
      const res = await apiAdminCreateBackup();
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      setNotice('بکاپ جدید دیتای سرور (JSON) با موفقیت ایجاد شد.');
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد بکاپ سرور');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleTriggerFullSiteBackupNow = async () => {
    setBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiAdminCreateFullBackup();
      setServerBackups(res.backups);
      setBackupSettings(res.settings);
      const countText = res.backup?.fileCount ? ` (${res.backup.fileCount} فایل)` : '';
      setNotice(`بکاپ کامل کل سایت شامل تمام فایل‌ها و دیتای سرور${countText} با موفقیت ایجاد شد.`);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد بکاپ کامل کل سایت');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadServerBackup = async (b: BackupArchiveMeta) => {
    setBackupBusy(true);
    setError(null);
    try {
      const { blob, filename } = await apiAdminDownloadBackupBlob(b.id, b.filename);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setNotice(`دانلود فایل «${filename}» آغاز شد.`);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در دانلود فایل بکاپ از سرور');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreServerBackupId = (b: BackupArchiveMeta) => {
    const isFull = b.type === 'full';
    setConfirmModal({
      title: isFull ? 'بازنشانی بکاپ کامل کل سایت (فایل‌ها + دیتا)' : 'بازنشانی نسخه پشتیبان دیتای سرور',
      message: isFull
        ? `آیا از بازنشانی بکاپ کامل «${b.label}» اطمینان دارید؟ تمام فایل‌های سایت و دیتای سرور با این نسخه جایگزین خواهند شد.`
        : `آیا از بازنشانی نسخه «${b.label}» روی سایت اطمینان دارید؟ اطلاعات فعلی جایگزین خواهد شد.`,
      confirmText: isFull ? 'بازنشانی کامل کل سایت' : 'بازنشانی سایت',
      onConfirm: async () => {
        setConfirmModal(null);
        setBackupBusy(true);
        setError(null);
        try {
          if (isFull) {
            const res = await apiAdminRestoreFullBackupById(b.id);
            setNotice(res.message);
          } else {
            await apiAdminRestoreBackup(b.id);
            setNotice('سایت با موفقیت از روی نسخه پشتیبان بازنشانی شد.');
          }
          onAccessUpdated();
          setTimeout(() => window.location.reload(), 1300);
        } catch (err: any) {
          setError(err instanceof Error ? err.message : 'خطا در بازنشانی بکاپ');
        } finally {
          setBackupBusy(false);
        }
      },
    });
  };

  const handleDeleteServerBackup = (backupId: string, label: string) => {
    setConfirmModal({
      title: 'حذف فایل بکاپ سرور',
      message: `آیا از حذف فایل بکاپ سرور «${label}» اطمینان دارید؟`,
      confirmText: 'حذف فایل',
      isDanger: true,
      onConfirm: async () => {
        setConfirmModal(null);
        setBackupBusy(true);
        setError(null);
        try {
          const nextList = await apiAdminDeleteServerBackup(backupId);
          setServerBackups(nextList);
          setNotice('فایل بکاپ سرور با موفقیت حذف شد.');
        } catch (err: any) {
          setError(err instanceof Error ? err.message : 'خطا در حذف فایل بکاپ سرور');
        } finally {
          setBackupBusy(false);
        }
      },
    });
  };

  const handleUploadAndRestoreFile = async (file: File) => {
    const lowerName = file.name.toLowerCase();
    const isFullArchive = lowerName.endsWith('.tar.gz') || lowerName.endsWith('.tgz') || lowerName.endsWith('.gz');
    setConfirmModal({
      title: isFullArchive ? 'بازنشانی فایل بکاپ کامل (.tar.gz)' : 'بازنشانی فایل بکاپ دیتا (.json)',
      message: isFullArchive
        ? `آیا از بارگذاری و بازنشانی فایل بکاپ کامل «${file.name}» اطمینان دارید؟ فایل‌ها و دیتای فعلی سایت جایگزین می‌شوند.`
        : `آیا از بارگذاری و بازنشانی فایل بکاپ دیتای «${file.name}» روی سایت اطمینان دارید؟`,
      confirmText: 'بارگذاری و بازنشانی',
      onConfirm: async () => {
        setConfirmModal(null);
        setBackupBusy(true);
        setError(null);
        try {
          if (isFullArchive) {
            const res = await apiAdminRestoreFullBackupUpload(file);
            setNotice(res.message);
          } else {
            const text = await file.text();
            const json = JSON.parse(text);
            await apiAdminRestoreBackup(undefined, json);
            setNotice('بکاپ فایل انتخابی با موفقیت روی سایت بارگذاری و بازنشانی شد.');
          }
          onAccessUpdated();
          setTimeout(() => window.location.reload(), 1300);
        } catch (err: any) {
          setError(err instanceof Error ? err.message : 'فرمت فایل بکاپ نامعتبر است یا خطا رخ داد.');
        } finally {
          setBackupBusy(false);
        }
      },
    });
  };

  const handleConnectDrive = async () => {
    setIsDriveLoading(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/drive.file');
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken;
      if (!token) {
        throw new Error('توکن دسترسی گوگل درایو دریافت نشد.');
      }
      setDriveAccessToken(token);
      setNotice('اتصال به گوگل درایو با موفقیت برقرار شد.');
      const files = await listDriveBackups(token);
      setDriveBackups(files);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در اتصال به گوگل درایو');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleRefreshDriveFiles = async () => {
    if (!driveAccessToken) return;
    setIsDriveLoading(true);
    setError(null);
    try {
      const files = await listDriveBackups(driveAccessToken);
      setDriveBackups(files);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست گوگل درایو');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleUploadCurrentToDrive = async () => {
    if (!driveAccessToken) return;
    setIsDriveLoading(true);
    setError(null);
    try {
      const created = await apiAdminCreateBackup('Cloud Drive Data Snapshot');
      setServerBackups(created.backups);
      setBackupSettings(created.settings);
      const payload = created.backup.payload;
      const label = created.backup.label || payload?.label || 'Cloud Drive Data Snapshot';
      await uploadBackupToDrive(driveAccessToken, payload, label);
      setNotice('نسخه پشتیبان دیتای فعلی سایت (JSON) با موفقیت به گوگل درایو ارسال شد.');
      await handleRefreshDriveFiles();
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ارسال بکاپ به گوگل درایو');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleUploadFullSiteToDrive = async () => {
    if (!driveAccessToken) return;
    setIsDriveLoading(true);
    setError(null);
    try {
      const created = await apiAdminCreateFullBackup('Cloud Drive Full Site Snapshot');
      setServerBackups(created.backups);
      setBackupSettings(created.settings);
      const { blob } = await apiAdminDownloadBackupBlob(created.backup.id, created.backup.filename);
      await uploadFullArchiveToDrive(driveAccessToken, blob, created.backup.label);
      setNotice('بکاپ کامل کل سایت (فایل‌ها + کل دیتا .tar.gz) با موفقیت به گوگل درایو ارسال شد.');
      await handleRefreshDriveFiles();
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'خطا در ارسال بکاپ کامل کل سایت به گوگل درایو');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleRestoreFromDriveFile = (df: DriveFileItem) => {
    if (!driveAccessToken) return;
    const isFull = Boolean(df.isFullSite);
    setConfirmModal({
      title: isFull ? 'بازنشانی بکاپ کامل کل سایت از گوگل درایو' : 'بازنشانی دیتای سایت از گوگل درایو',
      message: isFull
        ? `آیا از دانلود و بازنشانی کامل کل سایت (فایل‌ها + کل دیتا) با فایل «${df.name}» از گوگل درایو اطمینان دارید؟`
        : `آیا از به‌روزرسانی و بازنشانی دیتای سایت با فایل ابری «${df.name}» از گوگل درایو اطمینان دارید؟`,
      confirmText: isFull ? 'آپدیت و بازنشانی کامل' : 'آپدیت و بازنشانی',
      onConfirm: async () => {
        setConfirmModal(null);
        setIsDriveLoading(true);
        setError(null);
        try {
          if (isFull) {
            const blob = await downloadDriveBackupBlob(driveAccessToken, df.id);
            const res = await apiAdminRestoreFullBackupUpload(blob);
            setNotice(res.message);
          } else {
            const payload = await downloadBackupFromDrive(driveAccessToken, df.id);
            await apiAdminRestoreBackup(undefined, payload);
            setNotice('سایت با موفقیت از روی نسخه گوگل درایو به‌روزرسانی و بازنشانی شد.');
          }
          onAccessUpdated();
          setTimeout(() => window.location.reload(), 1300);
        } catch (err: any) {
          setError(err instanceof Error ? err.message : 'خطا در دانلود یا بازنشانی از گوگل درایو');
        } finally {
          setIsDriveLoading(false);
        }
      },
    });
  };

  const handleDeleteDriveFile = (fileId: string) => {
    if (!driveAccessToken) return;
    setConfirmModal({
      title: 'حذف فایل از گوگل درایو',
      message: 'آیا از حذف این فایل از گوگل درایو اطمینان دارید؟',
      confirmText: 'حذف از درایو',
      isDanger: true,
      onConfirm: async () => {
        setConfirmModal(null);
        setIsDriveLoading(true);
        setError(null);
        try {
          await deleteDriveBackup(driveAccessToken, fileId);
          setNotice('فایل بکاپ از گوگل درایو حذف شد.');
          await handleRefreshDriveFiles();
        } catch (err: any) {
          setError(err instanceof Error ? err.message : 'خطا در حذف فایل از گوگل درایو');
        } finally {
          setIsDriveLoading(false);
        }
      },
    });
  };
  const [expandedApiId, setExpandedApiId] = useState<string | null>(null);
  const [showApiSecretById, setShowApiSecretById] = useState<Record<string, boolean>>({});
  const [apiDraftById, setApiDraftById] = useState<
    Record<
      string,
      {
        customBaseUrl: string;
        apiKey: string;
        accountId: string;
        envMode: 'practice' | 'live';
        authHeaderName: string;
        timeoutMs: string;
        cacheTtlSec: string;
        note: string;
      }
    >
  >({});

  // Token-gate form state
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgChainId, setTgChainId] = useState('ethereum');
  const [tgContract, setTgContract] = useState('');
  const [tgMinAmount, setTgMinAmount] = useState('100');
  const [tgSymbol, setTgSymbol] = useState('');

  // Multi-admin management state (Gmail & Wallet)
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminEmailLabel, setAdminEmailLabel] = useState('');
  const [adminWalletInput, setAdminWalletInput] = useState('');
  const [adminWalletLabel, setAdminWalletLabel] = useState('');

  // Site feature gates & Chat Room ON/OFF controls
  const [featureCategoryFilter, setFeatureCategoryFilter] = useState<'all' | SiteFeatureCategory>('all');
  const [featureSearch, setFeatureSearch] = useState('');
  const [featureDurationById, setFeatureDurationById] = useState<Record<string, string>>({});
  const [featureCustomHoursById, setFeatureCustomHoursById] = useState<Record<string, string>>({});
  const [bulkTimedMinutes, setBulkTimedMinutes] = useState<number>(1440);

  const hydrateTokenGateForm = useCallback((payload: AdminDashboardPayload) => {
    setTgEnabled(payload.tokenGate.enabled);
    setTgChainId(payload.tokenGate.chainId || 'ethereum');
    setTgContract(payload.tokenGate.contractAddress || '');
    setTgMinAmount(String(payload.tokenGate.minAmount || 1));
    setTgSymbol(payload.tokenGate.tokenSymbol || '');
  }, []);

  const syncApiDrafts = useCallback((items: AdminApiItem[]) => {
    setApiDraftById((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (!next[item.id]) {
          next[item.id] = {
            customBaseUrl: item.customBaseUrl || item.baseUrl || item.defaultBaseUrl || '',
            apiKey: '',
            accountId: item.accountId || '',
            envMode: item.envMode === 'live' ? 'live' : 'practice',
            authHeaderName: item.authHeaderName || '',
            timeoutMs: String(item.timeoutMs),
            cacheTtlSec: String(item.cacheTtlSec),
            note: item.note || '',
          };
        }
      }
      return next;
    });
  }, []);

  const loadAllScripts = useCallback(async () => {
    setScriptsLoading(true);
    try {
      const [serverScripts, cloudScripts] = await Promise.all([
        apiAdminGetScripts().catch(() => [] as AdminSavedScriptRecord[]),
        loadAllCloudScriptsForAdmin().catch(() => [] as AdminSavedScriptRecord[]),
      ]);
      const merged = [...serverScripts, ...cloudScripts];
      const seen = new Set<string>();
      const unique: AdminSavedScriptRecord[] = [];
      for (const s of merged) {
        const key = `${s.source}:${s.ownerId}:${s.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(s);
      }
      unique.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      setScriptsList(unique);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت اسکریپت‌های ذخیره‌شده.');
    } finally {
      setScriptsLoading(false);
    }
  }, []);

  const loadManagedApis = useCallback(async () => {
    setApisLoading(true);
    try {
      const [items, proxySt] = await Promise.all([
        apiAdminGetApis(),
        apiAdminGetIranProxy().catch(() => null),
      ]);
      setApisList(items);
      syncApiDrafts(items);
      if (proxySt) {
        setIranProxy(proxySt);
        setIranProxyEnabledDraft(proxySt.enabled);
        setIranProxyNoteInput(proxySt.note || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست APIها.');
    } finally {
      setApisLoading(false);
    }
  }, [syncApiDrafts]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [payload, authMail] = await Promise.all([
        apiGetAdminOverview(),
        apiAdminGetAuthMailSettings().catch(() => null),
      ]);
      setData(payload);
      hydrateTokenGateForm(payload);
      if (authMail) {
        setRequire2faSignup(Boolean(authMail.requireEmailVerification));
        setSmtpReadyFor2fa(Boolean(authMail.smtpConfigured));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات پنل مدیریت.');
    } finally {
      setLoading(false);
    }
  }, [hydrateTokenGateForm]);

  const handleQuickToggleRequire2fa = async (next: boolean) => {
    const prev = require2faSignup;
    setRequire2faSignup(next);
    setToggling2faQuick(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiAdminUpdateAuthMailSettings({
        requireEmailVerification: next,
      });
      setRequire2faSignup(Boolean(updated.requireEmailVerification));
      setSmtpReadyFor2fa(Boolean(updated.smtpConfigured));
      setNotice(
        updated.requireEmailVerification
          ? 'اجبار تایید ۲ مرحله‌ای گوگل (جیمیل) برای ثبت‌نام فعال شد.'
          : 'اجبار تایید ۲ مرحله‌ای غیرفعال شد — ثبت‌نام کاربران بدون تایید ۲ مرحله‌ای انجام می‌شود.'
      );
    } catch (err) {
      setRequire2faSignup(prev);
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت تایید ۲ مرحله‌ای ثبت‌نام.');
    } finally {
      setToggling2faQuick(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setConfirmDeleteEmail(null);
    setConfirmDeleteScriptKey(null);
    void loadOverview();
    void loadAllScripts();
    void loadManagedApis();
  }, [isOpen, loadOverview, loadAllScripts, loadManagedApis]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3500);
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      window.setTimeout(() => setCopiedText((cur) => (cur === text ? null : cur)), 1500);
    } catch {
      // ignore
    }
  };

  const applyTierUpdate = async (
    email: string,
    tier: 'premium' | 'free' | 'auto',
    presetId: string,
    customDaysStr: string
  ) => {
    setBusyKey(`tier:${email}`);
    setError(null);
    try {
      const preset = DURATION_PRESETS.find((p) => p.id === presetId);
      const permanent = tier === 'premium' && preset?.permanent === true;
      const durationDays =
        tier === 'premium' && !permanent
          ? presetId === 'custom'
            ? Number(customDaysStr)
            : preset?.days ?? 30
          : undefined;

      const updated = await apiAdminSetUserTier({
        email,
        tier,
        durationDays,
        permanent,
      });
      setData(updated);
      onAccessUpdated();
      showTempNotice(
        tier === 'premium'
          ? `اشتراک پرمیوم برای ${email} با موفقیت فعال شد.`
          : tier === 'free'
          ? `سطح دسترسی ${email} به رایگان تغییر یافت.`
          : `سطح دسترسی ${email} به حالت خودکار (ترایال/ولت) بازگشت.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر سطح دسترسی.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddGmailPremium = async () => {
    const clean = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      setError('لطفاً یک آدرس جیمیل معتبر وارد کنید.');
      return;
    }
    await applyTierUpdate(clean, 'premium', newDurationPreset, newCustomDays);
    setNewEmail('');
  };

  const handleSaveTokenGate = async () => {
    setBusyKey('tokengate');
    setError(null);
    try {
      const updated = await apiAdminSaveTokenGate({
        enabled: tgEnabled,
        chainId: tgChainId,
        contractAddress: tgContract.trim(),
        minAmount: Number(tgMinAmount),
        tokenSymbol: tgSymbol.trim() || undefined,
      });
      setData(updated);
      hydrateTokenGateForm(updated);
      onAccessUpdated();
      showTempNotice(
        'تنظیمات اسمارت کانترکت ذخیره شد و موجودی تمام ولت‌های متصل همین الان بررسی گردید.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات توکن‌گیت.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRecheckWallets = async () => {
    setBusyKey('recheck');
    setError(null);
    try {
      const updated = await apiAdminRecheckWallets();
      setData(updated);
      onAccessUpdated();
      showTempNotice('موجودی تمام ولت‌های متصل به صورت آنلاین روی بلاکچین بررسی شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بررسی مجدد ولت‌ها.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddAdmin = async (type: 'email' | 'wallet') => {
    const value = (type === 'email' ? adminEmailInput : adminWalletInput).trim();
    const label = (type === 'email' ? adminEmailLabel : adminWalletLabel).trim();
    if (!value) {
      setError(
        type === 'email'
          ? 'لطفاً آدرس جیمیل مدیر جدید را وارد کنید.'
          : 'لطفاً آدرس ولت (0x...) مدیر جدید را وارد کنید.'
      );
      return;
    }
    setBusyKey(`add-admin:${type}`);
    setError(null);
    try {
      const updated = await apiAdminAddAdmin({ type, value, label: label || undefined });
      setData(updated);
      onAccessUpdated();
      if (type === 'email') {
        setAdminEmailInput('');
        setAdminEmailLabel('');
        showTempNotice(`مدیر جدید با جیمیل ${value.toLowerCase()} به سایت اضافه شد.`);
      } else {
        setAdminWalletInput('');
        setAdminWalletLabel('');
        showTempNotice(`مدیر جدید با ولت ${shortAddr(value)} به سایت اضافه شد.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در افزودن مدیر جدید.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveAdmin = async (type: 'email' | 'wallet', value: string) => {
    setBusyKey(`del-admin:${type}:${value}`);
    setError(null);
    try {
      const updated = await apiAdminRemoveAdmin(type, value);
      setData(updated);
      onAccessUpdated();
      showTempNotice(
        type === 'email'
          ? `دسترسی مدیریت جیمیل ${value} حذف شد.`
          : `دسترسی مدیریت ولت ${shortAddr(value)} حذف و نشست آن باطل شد.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف مدیر.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteUser = async (email: string) => {
    setBusyKey(`del-user:${email}`);
    setError(null);
    try {
      const updated = await apiAdminDeleteUser(email);
      await deleteCloudUserByEmailAsAdmin(email);
      setData(updated);
      setConfirmDeleteEmail(null);
      onAccessUpdated();
      void loadAllScripts();
      showTempNotice(`کاربر ${email} با موفقیت حذف شد.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف کاربر.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteScript = async (script: AdminSavedScriptRecord) => {
    const key = `${script.source}:${script.ownerId}:${script.id}`;
    setBusyKey(`del-script:${key}`);
    setError(null);
    try {
      if (script.source === 'server') {
        await apiAdminDeleteScript(script.ownerId, script.id);
      } else {
        await deleteCloudScriptAsAdmin(script.ownerId, script.id);
      }
      setScriptsList((prev) =>
        prev.filter((item) => !(item.source === script.source && item.ownerId === script.ownerId && item.id === script.id))
      );
      setConfirmDeleteScriptKey(null);
      showTempNotice(`اسکریپت «${script.name}» با موفقیت حذف شد.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف اسکریپت.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleApi = async (api: AdminApiItem) => {
    setBusyKey(`api-toggle:${api.id}`);
    setError(null);
    try {
      const updated = await apiAdminUpdateApi(api.id, { enabled: !api.enabled });
      setApisList(updated);
      showTempNotice(
        !api.enabled
          ? `API «${api.name}» فعال شد.`
          : `API «${api.name}» غیرفعال شد.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت API.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveApiSettings = async (
    api: AdminApiItem,
    extraPatch?: { resetBaseUrl?: boolean; clearApiKey?: boolean }
  ) => {
    const draft = apiDraftById[api.id] ?? {
      customBaseUrl: api.customBaseUrl || api.baseUrl || api.defaultBaseUrl || '',
      apiKey: '',
      accountId: api.accountId || '',
      envMode: api.envMode === 'live' ? 'live' : 'practice',
      authHeaderName: api.authHeaderName || '',
      timeoutMs: String(api.timeoutMs),
      cacheTtlSec: String(api.cacheTtlSec),
      note: api.note || '',
    };
    setBusyKey(`api-save:${api.id}`);
    setError(null);
    try {
      const trimmedUrl = draft.customBaseUrl.trim();
      const updated = await apiAdminUpdateApi(api.id, {
        timeoutMs: Number(draft.timeoutMs),
        cacheTtlSec: Number(draft.cacheTtlSec),
        note: draft.note,
        ...(extraPatch?.resetBaseUrl
          ? { resetBaseUrl: true }
          : { customBaseUrl: trimmedUrl }),
        ...(extraPatch?.clearApiKey
          ? { clearApiKey: true }
          : draft.apiKey.trim()
            ? { apiKey: draft.apiKey.trim() }
            : {}),
        ...(api.id === 'oanda'
          ? { accountId: draft.accountId.trim(), envMode: draft.envMode }
          : {}),
        ...(api.id !== 'oanda' &&
        api.id !== 'twelvedata' &&
        api.id !== 'telegram' &&
        api.id !== 'thegraph' &&
        api.id !== 'firebase'
          ? { authHeaderName: draft.authHeaderName.trim() }
          : {}),
      });
      setApisList(updated);
      const refreshed = updated.find((a) => a.id === api.id);
      if (refreshed) {
        setApiDraftById((prev) => ({
          ...prev,
          [api.id]: {
            customBaseUrl: refreshed.customBaseUrl || refreshed.baseUrl || refreshed.defaultBaseUrl || '',
            apiKey: '',
            accountId: refreshed.accountId || '',
            envMode: refreshed.envMode === 'live' ? 'live' : 'practice',
            authHeaderName: refreshed.authHeaderName || '',
            timeoutMs: String(refreshed.timeoutMs),
            cacheTtlSec: String(refreshed.cacheTtlSec),
            note: refreshed.note || '',
          },
        }));
      }
      showTempNotice(
        extraPatch?.clearApiKey
          ? `کلید ذخیره‌شده API «${api.name}» حذف شد.`
          : extraPatch?.resetBaseUrl
            ? `آدرس API «${api.name}» به مقدار پیش‌فرض بازگردانی شد.`
            : `تنظیمات و آدرس/کلید API «${api.name}» ذخیره شد.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات API.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestSingleApi = async (api: AdminApiItem) => {
    setBusyKey(`api-test:${api.id}`);
    setError(null);
    try {
      const res = await apiAdminTestApi(api.id);
      setApisList(res.apis);
      showTempNotice(
        `نتیجه تست ${api.name}: ${res.health.message}${res.health.latencyMs !== null ? ` (${res.health.latencyMs}ms)` : ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تست اتصال API.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestAllApis = async () => {
    setBusyKey('api-test-all');
    setError(null);
    try {
      const updated = await apiAdminTestAllApis();
      setApisList(updated);
      const onlineCount = updated.filter((a) => a.health?.status === 'online').length;
      showTempNotice(`تست همه APIها انجام شد: ${onlineCount} از ${updated.length} سرویس آنلاین هستند.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تست همه APIها.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearApiCache = async () => {
    setBusyKey('api-clear-cache');
    setError(null);
    try {
      const res = await apiAdminClearApiCache();
      showTempNotice(
        `کش سرور پاکسازی شد (${res.clearedMemoryEntries} رکورد حافظه و ${res.clearedDiskFiles} فایل کش کندل).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در پاکسازی کش سرور.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveIranProxy = async () => {
    setBusyKey('iran-proxy-save');
    setError(null);
    setIranProxyTestFeedback(null);
    try {
      const trimmedUrl = iranProxyUrlInput.trim();
      const updated = await apiAdminUpdateIranProxy({
        enabled: iranProxyEnabledDraft,
        ...(trimmedUrl ? { proxyUrl: trimmedUrl } : {}),
        note: iranProxyNoteInput.trim(),
      });
      setIranProxy(updated);
      setIranProxyEnabledDraft(updated.enabled);
      setIranProxyNoteInput(updated.note || '');
      setIranProxyUrlInput('');
      showTempNotice(
        updated.enabled && updated.configured
          ? 'پراکسی HTTP ایران ذخیره و برای صرافی تبدیل فعال شد.'
          : 'تنظیمات پراکسی HTTP ایران ذخیره شد.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره پراکسی HTTP ایران.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleIranProxy = async (nextEnabled: boolean) => {
    setBusyKey('iran-proxy-toggle');
    setError(null);
    try {
      const updated = await apiAdminUpdateIranProxy({ enabled: nextEnabled });
      setIranProxy(updated);
      setIranProxyEnabledDraft(updated.enabled);
      showTempNotice(
        updated.enabled
          ? 'پراکسی HTTP ایران برای درخواست‌های تبدیل فعال شد.'
          : 'پراکسی HTTP ایران غیرفعال شد (اتصال مستقیم به تبدیل).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت پراکسی HTTP ایران.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestIranProxy = async () => {
    setBusyKey('iran-proxy-test');
    setError(null);
    setIranProxyTestFeedback(null);
    try {
      const override = iranProxyUrlInput.trim() || undefined;
      const { result, proxy } = await apiAdminTestIranProxy(override);
      setIranProxy(proxy);
      setIranProxyTestFeedback(result);
      if (result.ok) {
        showTempNotice(result.message);
      } else {
        setError(result.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تست اتصال به صرافی تبدیل با پراکسی ناموفق بود.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteIranProxy = async () => {
    setBusyKey('iran-proxy-delete');
    setError(null);
    setIranProxyTestFeedback(null);
    try {
      const updated = await apiAdminDeleteIranProxy();
      setIranProxy(updated);
      setIranProxyUrlInput('');
      setIranProxyNoteInput('');
      setIranProxyEnabledDraft(false);
      showTempNotice('تنظیمات پراکسی HTTP ایران به‌طور کامل حذف شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف پراکسی HTTP ایران.');
    } finally {
      setBusyKey(null);
    }
  };

  const resolveFeatureTimedMinutes = (featureId: string): number => {
    const presetId = featureDurationById[featureId] || '1440';
    if (presetId === 'custom') {
      const hrs = Math.max(1, Math.min(8760, Math.round(Number(featureCustomHoursById[featureId]) || 24)));
      return hrs * 60;
    }
    return FEATURE_TIMED_PRESETS.find((p) => p.id === presetId)?.minutes ?? 1440;
  };

  const handleToggleChatMenu = async (nextEnabled: boolean) => {
    setBusyKey('toggle-chat-menu');
    setError(null);
    try {
      const nextPolicy = await apiAdminSetChatMenuEnabled(nextEnabled);
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      showTempNotice(
        nextEnabled
          ? 'منوی چت روم در کل سایت روشن شد.'
          : 'منوی چت روم در کل سایت خاموش و غیرفعال شد.'
      );
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت منوی چت روم.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveTabLimits = async () => {
    const cleanFree = Math.max(1, Math.min(20, Math.round(Number(freeTabLimitDraft) || 2)));
    const cleanVip = Math.max(1, Math.min(50, Math.round(Number(vipTabLimitDraft) || 5)));
    setBusyKey('save-tab-limits');
    setError(null);
    try {
      const nextPolicy = await apiAdminUpdateTabLimits(cleanFree, cleanVip);
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      setFreeTabLimitDraft(nextPolicy.tabLimits.freeMaxTabs);
      setVipTabLimitDraft(nextPolicy.tabLimits.vipMaxTabs);
      showTempNotice(
        `سقف تب‌ها ذخیره شد (رایگان: ${nextPolicy.tabLimits.freeMaxTabs} تب · VIP: ${nextPolicy.tabLimits.vipMaxTabs} تب · مدیران: نامحدود).`
      );
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره سقف تب‌های سایت.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleFeatureManualChange = async (
    featureId: SiteFeatureId,
    access: SiteFeatureAccessMode
  ) => {
    setBusyKey(`feat:${featureId}`);
    setError(null);
    try {
      const nextPolicy = await apiAdminUpdateFeatureGate(featureId, { mode: 'manual', access });
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      showTempNotice(
        `وضعیت بخش با موفقیت به «${access === 'vip' ? 'VIP (دستی)' : 'رایگان (دستی)'}» تغییر یافت.`
      );
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت بخش.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleFeatureTimedChange = async (
    featureId: SiteFeatureId,
    access: SiteFeatureAccessMode
  ) => {
    const durationMinutes = resolveFeatureTimedMinutes(featureId);
    setBusyKey(`feat-timed:${featureId}`);
    setError(null);
    try {
      const nextPolicy = await apiAdminUpdateFeatureGate(featureId, {
        mode: 'timed',
        access,
        durationMinutes,
      });
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      const hoursLabel =
        durationMinutes >= 1440 && durationMinutes % 1440 === 0
          ? `${durationMinutes / 1440} روز`
          : `${Math.round(durationMinutes / 60)} ساعت`;
      showTempNotice(
        `بخش به مدت ${hoursLabel} به صورت زمان‌دار «${access === 'vip' ? 'VIP' : 'رایگان'}» شد.`
      );
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ثبت دسترسی زمان‌دار.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearFeatureTimed = async (featureId: SiteFeatureId) => {
    setBusyKey(`feat-clear:${featureId}`);
    setError(null);
    try {
      const nextPolicy = await apiAdminUpdateFeatureGate(featureId, { mode: 'clear_timed' });
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      showTempNotice('حالت زمان‌دار لغو و به تنظیم پایه بازگشت.');
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در لغو حالت زمان‌دار.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkFeatureAction = async (
    action: 'all_free' | 'all_vip' | 'timed_all_free' | 'timed_all_vip' | 'reset_defaults'
  ) => {
    setBusyKey(`feat-bulk:${action}`);
    setError(null);
    try {
      const nextPolicy = await apiAdminBulkFeatureGates({
        action,
        durationMinutes: bulkTimedMinutes,
      });
      setData((prev) => (prev ? { ...prev, sitePolicy: nextPolicy } : prev));
      showTempNotice('تغییرات گروهی روی همه اجزای سایت اعمال شد.');
      onAccessUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در اعمال تغییرات گروهی.');
    } finally {
      setBusyKey(null);
    }
  };

  const filteredFeatures = useMemo(() => {
    const items = data?.sitePolicy?.features ?? [];
    const q = featureSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (featureCategoryFilter !== 'all' && item.category !== featureCategoryFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [data?.sitePolicy?.features, featureCategoryFilter, featureSearch]);

  const filteredUsers = useMemo(() => {
    const list = data?.users ?? [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.linkedWallets.some((w) => w.toLowerCase().includes(q))
    );
  }, [data?.users, userSearch]);

  const filteredScripts = useMemo(() => {
    const q = scriptSearch.trim().toLowerCase();
    return scriptsList.filter((s) => {
      if (scriptSourceFilter !== 'all' && s.source !== scriptSourceFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ownerEmail.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q)
      );
    });
  }, [scriptsList, scriptSearch, scriptSourceFilter]);

  const filteredApis = useMemo(() => {
    if (apiCategoryFilter === 'all') return apisList;
    if (apiCategoryFilter === 'infra') {
      return apisList.filter((a) => a.category === 'alerts' || a.category === 'auth');
    }
    return apisList.filter((a) => a.category === apiCategoryFilter);
  }, [apisList, apiCategoryFilter]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-panel-title"
        className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] shadow-2xl overflow-hidden"
      >
        {/* Top Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 dark:border-[#1E2636] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-purple-600/15 border border-purple-500/35 flex items-center justify-center text-purple-600 dark:text-purple-400 shrink-0">
              <Shield className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="admin-panel-title"
                  className="text-sm font-bold text-slate-900 dark:text-white"
                >
                  پنل مدیریت سایت ETHLab
                </h2>
                <span
                  dir="ltr"
                  className="px-2 py-0.5 rounded-md bg-purple-500/12 border border-purple-500/25 text-[10px] font-mono-num text-purple-600 dark:text-purple-300"
                >
                  {data?.adminEmail || 'appleid20821@gmail.com'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                مدیریت کاربران، اسکریپت‌های ذخیره‌شده، APIهای متصل به سایت، ولت‌ها و مدیران
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void loadOverview();
                void loadAllScripts();
                void loadManagedApis();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29] text-xs text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              بروزرسانی
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن پنل مدیریت"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#192234]"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        {/* KPI Bar */}
        {data && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 px-5 py-3 bg-slate-50/80 dark:bg-[#101624] border-b border-slate-200 dark:border-[#1E2636] shrink-0">
            <div className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C]">
              <p className="text-[10px] text-slate-500">کل جیمیل‌ها</p>
              <p className="text-base font-bold font-mono-num text-slate-900 dark:text-white">
                {data.stats.totalUsers}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl border border-amber-500/25 bg-amber-500/5">
              <p className="text-[10px] text-amber-600 dark:text-amber-400">پرمیوم فعال</p>
              <p className="text-base font-bold font-mono-num text-amber-700 dark:text-amber-300">
                {data.stats.premiumUsers}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl border border-blue-500/25 bg-blue-500/5">
              <p className="text-[10px] text-blue-600 dark:text-blue-400">ترایال ۷ روزه</p>
              <p className="text-base font-bold font-mono-num text-blue-700 dark:text-blue-300">
                {data.stats.trialUsers}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C]">
              <p className="text-[10px] text-slate-500">کاربران رایگان</p>
              <p className="text-base font-bold font-mono-num text-slate-700 dark:text-slate-300">
                {data.stats.freeUsers}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl border border-indigo-500/25 bg-indigo-500/5">
              <p className="text-[10px] text-indigo-600 dark:text-indigo-400">ولت‌های متصل</p>
              <p className="text-base font-bold font-mono-num text-indigo-700 dark:text-indigo-300">
                {data.stats.totalWallets}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5">
              <p className="text-[10px] text-emerald-600 dark:text-emerald-400">ولت دارای کوین</p>
              <p className="text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-300">
                {data.stats.qualifiedWallets}
              </p>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 px-5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'users'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            جیمیل‌ها و سطح دسترسی ({data?.stats.totalUsers ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('authmail')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'authmail'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            ایمیل، ۲ مرحله‌ای و ربات پشتیبانی
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('features')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'features'
                ? 'bg-amber-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            اجزای سایت و چت روم ({data?.sitePolicy?.features.filter((f) => f.effectiveAccess === 'vip').length ?? 0} VIP)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'catalog'
                ? 'bg-cyan-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            اسکریپت‌ها و کتابخانه‌ها (v2–v6)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('scripts')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'scripts'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            اسکریپت‌های کاربران ({scriptsList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('apis')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'apis'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Plug className="w-3.5 h-3.5" />
            مدیریت APIها ({apisList.filter((a) => a.enabled).length}/{apisList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('wallets')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'wallets'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            ولت‌های متصل ({data?.stats.totalWallets ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tokengate')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'tokengate'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            کوین پرمیوم خودکار (اسمارت کانترکت)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('admins')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'admins'
                ? 'bg-purple-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            مدیران سایت ({data?.stats.totalAdmins ?? 1})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('seo')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'seo'
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            نام سایت و سئو گوگل
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ssh')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'ssh'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            نصب و آپدیت سرور (SSH)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backup')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'backup'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            پشتیبان‌گیری ابری و آپدیت ({serverBackups.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('iptv')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'iptv'
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            ضبط IPTV و سهمیه
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('debug')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'debug'
                ? 'bg-rose-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <Bug className="w-3.5 h-3.5" />
            کنسول دیباگ زنده
          </button>
        </div>

        {/* Alerts */}
        {(error || notice) && (
          <div className="px-5 pt-3 shrink-0 space-y-2">
            {error && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-200">
                {error}
              </div>
            )}
            {notice && (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-200">
                {notice}
              </div>
            )}
          </div>
        )}

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading && !data ? (
            <div className="h-52 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
              <span className="text-xs">در حال بارگذاری اطلاعات مدیریت...</span>
            </div>
          ) : !data ? null : activeTab === 'users' ? (
            <div className="space-y-4">
              {/* Quick Mandatory 2FA Toggle for Registration */}
              <div
                className={`p-3.5 rounded-xl border transition-colors ${
                  require2faSignup
                    ? 'border-blue-500/40 bg-blue-500/8 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#101624]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ShieldCheck
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        require2faSignup ? 'text-blue-500' : 'text-slate-400'
                      }`}
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          اجبار تایید ۲ مرحله‌ای گوگل (جیمیل) هنگام ثبت‌نام
                        </span>
                        <span
                          className={`text-[10.5px] font-semibold ${
                            require2faSignup
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {require2faSignup ? 'فعال (اجباری)' : 'غیرفعال (پیش‌فرض بدون تایید ۲ مرحله‌ای)'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {require2faSignup
                          ? 'کاربران جدید برای تکمیل ثبت‌نام باید کد تایید ۶ رقمی ارسال‌شده به جیمیل را وارد کنند.'
                          : 'کاربران جدید بدون نیاز به تایید ۲ مرحله‌ای گوگل به‌صورت مستقیم ثبت‌نام می‌کنند.'}
                      </p>
                      {require2faSignup && !smtpReadyFor2fa && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('authmail')}
                          className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          تنظیمات ایمیل (SMTP) هنوز تکمیل نشده — کلیک برای تنظیم در تب «ایمیل و ۲ مرحله‌ای»
                        </button>
                      )}
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={require2faSignup}
                      disabled={toggling2faQuick}
                      onChange={(e) => void handleQuickToggleRequire2fa(e.target.checked)}
                      className="w-4 h-4 accent-blue-600 cursor-pointer"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                      {toggling2faQuick
                        ? 'در حال ذخیره...'
                        : require2faSignup
                          ? 'اجبار فعال است'
                          : 'اجبار تایید ۲ مرحله‌ای'}
                    </span>
                  </label>
                </div>
              </div>

              {/* Quick Add / Grant Premium to any Gmail */}
              <div className="p-4 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-amber-500" />
                  افزودن یا فعال‌سازی سریع اشتراک پرمیوم برای یک جیمیل
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="email"
                    dir="ltr"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="user@gmail.com"
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <select
                    value={newDurationPreset}
                    onChange={(e) => setNewDurationPreset(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
                  >
                    {DURATION_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  {newDurationPreset === 'custom' && (
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={newCustomDays}
                      onChange={(e) => setNewCustomDays(e.target.value)}
                      placeholder="تعداد روز"
                      className="w-24 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                    />
                  )}
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleAddGmailPremium()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    فعال‌سازی پرمیوم
                  </button>
                </div>
              </div>

              {/* Search bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="جستجو بر اساس جیمیل، نام یا آدرس ولت..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* Users List */}
              <div className="space-y-2.5">
                {filteredUsers.length === 0 ? (
                  <p className="text-center py-8 text-xs text-slate-500">کاربری یافت نشد.</p>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelfAdmin = u.email === data.adminEmail;
                    const presetVal = rowDurationByEmail[u.email] || '30';
                    const customDaysVal = rowCustomDaysByEmail[u.email] || '30';
                    const rowBusy = busyKey === `tier:${u.email}`;

                    return (
                      <div
                        key={u.email}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#121826] flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              dir="ltr"
                              className="text-xs font-bold font-mono-num text-slate-900 dark:text-white"
                            >
                              {u.email}
                            </span>
                            {renderTierBadge(u)}
                            {u.emailVerified && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                <Check className="w-2.5 h-2.5" />
                                ایمیل تاییدشده
                              </span>
                            )}
                            <span
                              title="رمزهای کاربران به صورت یک‌طرفه (scrypt) رمزنگاری می‌شوند و جهت امنیت قابل مشاهده نیستند. از دکمه ریست رمز استفاده کنید."
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300"
                            >
                              <Lock className="w-2.5 h-2.5" />
                              {u.hasServerPassword ? 'رمز رمزنگاری‌شده (scrypt)' : 'بدون رمز سرور'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>نام: {u.displayName}</span>
                            <span>
                              پایان ترایال ۷ روزه: {formatDateTime(u.trialEndsAtMs)}
                            </span>
                            {u.passwordUpdatedAtMs && (
                              <span>آخرین تغییر رمز: {formatDateTime(u.passwordUpdatedAtMs)}</span>
                            )}
                            {u.manualTier === 'premium' && (
                              <span className="text-amber-600 dark:text-amber-400 font-medium">
                                انقضای پرمیوم دستی:{' '}
                                {u.manualPremiumEndsAtMs
                                  ? formatDateTime(u.manualPremiumEndsAtMs)
                                  : 'دائمی (نامحدود)'}
                              </span>
                            )}
                          </div>
                          {u.linkedWallets.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <span className="text-[10px] text-slate-400">ولت متصل:</span>
                              {u.linkedWallets.map((w) => (
                                <button
                                  key={w}
                                  type="button"
                                  dir="ltr"
                                  onClick={() => void handleCopy(w)}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] font-mono-num text-indigo-600 dark:text-indigo-300"
                                >
                                  {shortAddr(w)}
                                  {copiedText === w ? (
                                    <Check className="w-2.5 h-2.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5" />
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={rowBusy || busyKey !== null}
                            onClick={() => {
                              setResetPasswordTarget(u);
                              setResetCustomPassword('');
                              setResetSendEmail(true);
                              setResetResult(null);
                              setError(null);
                              setNotice(null);
                            }}
                            title="ساخت رمز جدید و ارسال به ایمیل کاربر"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium transition-colors disabled:opacity-60"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            ریست رمز + ایمیل
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy || busyKey !== null}
                            onClick={async () => {
                              setBusyKey(`reset-code:${u.email}`);
                              setError(null);
                              setNotice(null);
                              try {
                                const msg = await apiAdminSendUserResetCode(u.email);
                                setNotice(msg);
                              } catch (err) {
                                setError(
                                  err instanceof Error ? err.message : 'ارسال کد بازیابی ناموفق بود.'
                                );
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            title="ارسال کد ۶ رقمی بازیابی رمز به ایمیل کاربر"
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-medium transition-colors disabled:opacity-60"
                          >
                            {busyKey === `reset-code:${u.email}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Mail className="w-3 h-3" />
                            )}
                            کد بازیابی
                          </button>

                          {!isSelfAdmin && (
                            <>
                              <select
                                value={presetVal}
                                onChange={(e) =>
                                  setRowDurationByEmail((prev) => ({
                                    ...prev,
                                    [u.email]: e.target.value,
                                  }))
                                }
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[11px] text-slate-900 dark:text-slate-100"
                              >
                                {DURATION_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.label}
                                  </option>
                                ))}
                              </select>
                              {presetVal === 'custom' && (
                                <input
                                  type="number"
                                  min={1}
                                  max={3650}
                                  value={customDaysVal}
                                  onChange={(e) =>
                                    setRowCustomDaysByEmail((prev) => ({
                                      ...prev,
                                      [u.email]: e.target.value,
                                    }))
                                  }
                                  className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num"
                                  placeholder="روز"
                                />
                              )}
                              <button
                                type="button"
                                disabled={rowBusy || busyKey === `del-user:${u.email}`}
                                onClick={() =>
                                  void applyTierUpdate(u.email, 'premium', presetVal, customDaysVal)
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium transition-colors disabled:opacity-60"
                              >
                                پرمیوم
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy || busyKey === `del-user:${u.email}`}
                                onClick={() =>
                                  void applyTierUpdate(u.email, 'free', presetVal, customDaysVal)
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[11px] font-medium transition-colors disabled:opacity-60"
                              >
                                رایگان
                              </button>
                              {u.manualTier !== 'auto' && (
                                <button
                                  type="button"
                                  disabled={rowBusy || busyKey === `del-user:${u.email}`}
                                  onClick={() =>
                                    void applyTierUpdate(u.email, 'auto', presetVal, customDaysVal)
                                  }
                                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2438]"
                                  title="بازگشت به محاسبه خودکار ترایال و ولت"
                                >
                                  خودکار
                                </button>
                              )}
                              {u.email.toLowerCase() !== data.currentAdminActor.toLowerCase() && (
                                confirmDeleteEmail === u.email ? (
                                  <div className="inline-flex items-center gap-1 mr-1">
                                    <button
                                      type="button"
                                      disabled={busyKey === `del-user:${u.email}`}
                                      onClick={() => void handleDeleteUser(u.email)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold transition-colors disabled:opacity-60"
                                    >
                                      {busyKey === `del-user:${u.email}` ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Trash2 className="w-3 h-3" />
                                      )}
                                      تایید حذف
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyKey === `del-user:${u.email}`}
                                      onClick={() => setConfirmDeleteEmail(null)}
                                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2438]"
                                    >
                                      لغو
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => setConfirmDeleteEmail(u.email)}
                                    title="حذف کامل کاربر"
                                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 text-[11px] font-medium transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    حذف
                                  </button>
                                )
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : activeTab === 'scripts' ? (
            <div className="space-y-4">
              {/* Scripts Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-cyan-500/25 bg-cyan-500/5">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <FileCode2 className="w-4 h-4 text-cyan-500" />
                    همه اسکریپت‌های Pine Script ذخیره‌شده کاربران
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    کل اسکریپت‌ها: <strong className="font-mono-num">{scriptsList.length}</strong> · حساب سرور:{' '}
                    <strong className="font-mono-num">
                      {scriptsList.filter((s) => s.source === 'server').length}
                    </strong>{' '}
                    · ابری Firebase:{' '}
                    <strong className="font-mono-num">
                      {scriptsList.filter((s) => s.source === 'cloud').length}
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'همه' },
                      { id: 'server', label: 'حساب سرور' },
                      { id: 'cloud', label: 'ابری Firebase' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setScriptSourceFilter(f.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                        scriptSourceFilter === f.id
                          ? 'bg-cyan-600 text-white'
                          : 'border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-cyan-500/50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadAllScripts()}
                    disabled={scriptsLoading}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[11px] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scriptsLoading ? 'animate-spin' : ''}`} />
                    بروزرسانی
                  </button>
                </div>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={scriptSearch}
                  onChange={(e) => setScriptSearch(e.target.value)}
                  placeholder="جستجو در نام اسکریپت، ایمیل کاربر، توضیحات یا متن کد Pine Script..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              {/* Scripts List */}
              {scriptsLoading && scriptsList.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-cyan-500" />
                  <span className="text-xs">در حال دریافت اسکریپت‌های ذخیره‌شده...</span>
                </div>
              ) : filteredScripts.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  هیچ اسکریپت ذخیره‌شده‌ای مطابق فیلتر فعلی یافت نشد.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredScripts.map((s) => {
                    const key = `${s.source}:${s.ownerId}:${s.id}`;
                    const isExpanded = expandedScriptKey === key;
                    const lineCount = s.code.split('\n').length;
                    const isDeleting = busyKey === `del-script:${key}`;

                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#121826] overflow-hidden"
                      >
                        <div className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {s.name}
                              </span>
                              {s.source === 'cloud' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-[10px] font-semibold text-blue-600 dark:text-blue-300">
                                  <Cloud className="w-3 h-3" />
                                  ابری Firebase
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                                  <Server className="w-3 h-3" />
                                  حساب سرور
                                </span>
                              )}
                              <span className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                                {lineCount} خط کد
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                              <span>
                                کاربر:{' '}
                                <strong dir="ltr" className="font-mono-num text-slate-700 dark:text-slate-200">
                                  {s.ownerEmail}
                                </strong>{' '}
                                ({s.ownerName})
                              </span>
                              <span>آخرین ویرایش: {formatDateTime(s.updatedAtMs)}</span>
                            </div>
                            {s.description && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {s.description}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setExpandedScriptKey(isExpanded ? null : key)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50"
                            >
                              <Code2 className="w-3.5 h-3.5 text-cyan-500" />
                              {isExpanded ? 'بستن کد' : 'مشاهده کد'}
                              {isExpanded ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(s.code)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50"
                            >
                              {copiedText === s.code ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              کپی کد
                            </button>
                            {onLoadScript && (
                              <button
                                type="button"
                                onClick={() => onLoadScript(s.code, s.name)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium transition-colors"
                              >
                                <Play className="w-3 h-3" />
                                اجرا روی چارت
                              </button>
                            )}
                            {confirmDeleteScriptKey === key ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteScript(s)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold disabled:opacity-60"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                  تایید حذف
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteScriptKey(null)}
                                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] text-[11px] text-slate-600 dark:text-slate-300"
                                >
                                  لغو
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteScriptKey(key)}
                                title="حذف اسکریپت"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 text-[11px] font-medium"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                حذف
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-slate-200 dark:border-[#1E2636] bg-slate-950 p-3.5">
                            <pre
                              dir="ltr"
                              className="text-[11px] leading-relaxed font-mono text-slate-200 overflow-x-auto max-h-80 whitespace-pre"
                            >
                              {s.code}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'apis' ? (
            <div className="space-y-4">
              {/* APIs Top Control Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-emerald-500/25 bg-emerald-500/5">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Plug className="w-4 h-4 text-emerald-500" />
                    مرکز مدیریت و پایش همه APIهای متصل به سایت
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    فعال:{' '}
                    <strong className="font-mono-num text-emerald-600 dark:text-emerald-400">
                      {apisList.filter((a) => a.enabled).length}
                    </strong>{' '}
                    از <strong className="font-mono-num">{apisList.length}</strong> سرویس · می‌توانید آدرس (Base URL) و کلید API هر سایت را مستقیماً ویرایش کنید (کلیدها با رمزنگاری امن روی سرور ذخیره می‌شوند).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyKey === 'api-test-all'}
                    onClick={() => void handleTestAllApis()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {busyKey === 'api-test-all' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    تست اتصال همه APIها
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === 'api-clear-cache'}
                    onClick={() => void handleClearApiCache()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {busyKey === 'api-clear-cache' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Database className="w-3.5 h-3.5" />
                    )}
                    پاکسازی کش سرور
                  </button>
                </div>
              </div>

              {/* Admin-Only Iran HTTP Proxy Section (for Tabdeal Futures API) */}
              <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Server className="w-4 h-4 text-indigo-500 shrink-0" />
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                        پراکسی HTTP ایران (فقط مدیران — مخصوص صرافی تبدیل)
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                          iranProxy?.configured && iranProxy.enabled
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                            : iranProxy?.configured
                              ? 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
                              : 'bg-slate-200/80 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {iranProxy?.configured && iranProxy.enabled
                          ? 'فعال و متصل'
                          : iranProxy?.configured
                            ? 'ثبت‌شده (غیرفعال)'
                            : 'تنظیم‌نشده (اتصال مستقیم)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      در صورت محدودیت IP سرور خارج برای اتصال به صرافی تبدیل، یک پراکسی HTTP ایران تنظیم کنید. این بخش فقط در پنل مدیریت نمایش داده می‌شود و کاربران عادی به آن دسترسی ندارند.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyKey === 'iran-proxy-toggle' || !iranProxy?.configured}
                    onClick={() => void handleToggleIranProxy(!iranProxy?.enabled)}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                      iranProxy?.enabled
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-slate-700 hover:bg-slate-600 text-white'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {iranProxy?.enabled ? 'روشن (تبدیل با پراکسی)' : 'خاموش'}
                  </button>
                </div>

                {iranProxy?.configured && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] px-3 py-2 rounded-lg border border-slate-200/80 dark:border-[#243047] bg-white/80 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 dark:text-slate-400">پراکسی فعلی:</span>
                    <code dir="ltr" className="font-mono-num font-semibold text-indigo-600 dark:text-indigo-300">
                      {iranProxy.proxyMasked}
                    </code>
                    {iranProxy.hasAuth && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-[10px] font-medium">
                        دارای نام کاربری/رمز (رمزنگاری‌شده)
                      </span>
                    )}
                    {iranProxy.lastTest && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium ${
                          iranProxy.lastTest.ok
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <Activity className="w-3 h-3" />
                        {iranProxy.lastTest.message}
                        {iranProxy.lastTest.latencyMs !== null && (
                          <span dir="ltr" className="font-mono-num">
                            ({iranProxy.lastTest.latencyMs}ms)
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400">
                      آدرس پراکسی HTTP ایران (http://ip:port یا http://user:pass@ip:port)
                    </label>
                    <div className="relative">
                      <input
                        type={showIranProxyUrl ? 'text' : 'password'}
                        dir="ltr"
                        value={iranProxyUrlInput}
                        onChange={(e) => setIranProxyUrlInput(e.target.value)}
                        placeholder={
                          iranProxy?.configured
                            ? `ذخیره شده: ${iranProxy.proxyMasked} (برای تغییر مقدار جدید بنویسید)`
                            : 'http://user:pass@185.x.x.x:3128'
                        }
                        className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowIranProxyUrl((v) => !v)}
                        aria-label="نمایش یا مخفی کردن آدرس پراکسی"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {showIranProxyUrl ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400">
                      توضیح کوتاه (اختیاری)
                    </label>
                    <input
                      type="text"
                      value={iranProxyNoteInput}
                      onChange={(e) => setIranProxyNoteInput(e.target.value)}
                      placeholder="مثلاً سرور تهران - پورت ۳۱۲۸"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={iranProxyEnabledDraft}
                      onChange={(e) => setIranProxyEnabledDraft(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    <span>فعال‌سازی پراکسی HTTP هنگام ذخیره</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === 'iran-proxy-save'}
                      onClick={() => void handleSaveIranProxy()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      {busyKey === 'iran-proxy-save' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      ذخیره پراکسی
                    </button>

                    <button
                      type="button"
                      disabled={busyKey === 'iran-proxy-test' || (!iranProxyUrlInput.trim() && !iranProxy?.configured)}
                      onClick={() => void handleTestIranProxy()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {busyKey === 'iran-proxy-test' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Activity className="w-3.5 h-3.5" />
                      )}
                      تست اتصال به تبدیل
                    </button>

                    {iranProxy?.configured && (
                      <button
                        type="button"
                        disabled={busyKey === 'iran-proxy-delete'}
                        onClick={() => void handleDeleteIranProxy()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        حذف پراکسی
                      </button>
                    )}
                  </div>
                </div>

                {iranProxyTestFeedback && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs ${
                      iranProxyTestFeedback.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {iranProxyTestFeedback.message}
                    {iranProxyTestFeedback.latencyMs !== null && (
                      <span dir="ltr" className="font-mono-num mx-1.5">
                        ({iranProxyTestFeedback.latencyMs}ms · HTTP {iranProxyTestFeedback.statusCode ?? '—'})
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Category Filter */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'همه سرویس‌ها' },
                    { id: 'forex', label: 'فارکس و طلا' },
                    { id: 'cex', label: 'صرافی CEX' },
                    { id: 'dex', label: 'دکس DEX' },
                    { id: 'infra', label: 'هشدار و احراز هویت' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setApiCategoryFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                      apiCategoryFilter === cat.id
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-emerald-500/50'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* APIs List */}
              {apisLoading && apisList.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-500" />
                  <span className="text-xs">در حال بارگذاری وضعیت APIها...</span>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {filteredApis.map((api) => {
                    const isSettingsOpen = expandedApiId === api.id;
                    const draft = apiDraftById[api.id] ?? {
                      customBaseUrl: api.customBaseUrl || api.baseUrl || api.defaultBaseUrl || '',
                      apiKey: '',
                      accountId: api.accountId || '',
                      envMode: api.envMode === 'live' ? 'live' : 'practice',
                      authHeaderName: api.authHeaderName || '',
                      timeoutMs: String(api.timeoutMs),
                      cacheTtlSec: String(api.cacheTtlSec),
                      note: api.note || '',
                    };
                    const testing = busyKey === `api-test:${api.id}` || busyKey === 'api-test-all';
                    const toggling = busyKey === `api-toggle:${api.id}`;
                    const saving = busyKey === `api-save:${api.id}`;
                    const isSecretVisible = Boolean(showApiSecretById[api.id]);
                    const supportsCustomHeader =
                      api.id !== 'oanda' &&
                      api.id !== 'twelvedata' &&
                      api.id !== 'telegram' &&
                      api.id !== 'thegraph' &&
                      api.id !== 'firebase';

                    const categoryLabel =
                      api.category === 'forex'
                        ? 'فارکس و طلا'
                        : api.category === 'cex'
                        ? 'صرافی CEX'
                        : api.category === 'dex'
                        ? 'دکس DEX'
                        : api.category === 'alerts'
                        ? 'هشدارها'
                        : 'احراز هویت و دیتابیس';

                    return (
                      <div
                        key={api.id}
                        className={`rounded-xl border transition-colors ${
                          api.enabled
                            ? 'border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#121826]'
                            : 'border-rose-500/25 bg-rose-500/5 opacity-85'
                        }`}
                      >
                        <div className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  {api.name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                                  {categoryLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p
                                  dir="ltr"
                                  className="text-[11px] font-mono-num text-blue-600 dark:text-blue-400 truncate text-right"
                                >
                                  {api.baseUrl || api.endpointHost}
                                </p>
                                {api.customBaseUrl && (
                                  <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-300 text-[9px] font-semibold">
                                    سفارشی
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Enable/Disable Toggle */}
                            <button
                              type="button"
                              disabled={toggling}
                              onClick={() => void handleToggleApi(api)}
                              className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                                api.enabled
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-rose-600 hover:bg-rose-500 text-white'
                              }`}
                            >
                              {toggling ? '...' : api.enabled ? 'فعال' : 'غیرفعال'}
                            </button>
                          </div>

                          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                            {api.description}
                          </p>

                          {/* Auth / Secret ENV status & Live Health */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${
                                api.secretConfigured
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              <Lock className="w-2.5 h-2.5" />
                              {api.secretStatusText}
                            </span>

                            {api.health ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${
                                  api.health.status === 'online'
                                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                    : api.health.status === 'unconfigured'
                                    ? 'bg-slate-200/80 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                    : 'bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                <Activity className="w-2.5 h-2.5" />
                                {api.health.message}
                                {api.health.latencyMs !== null && (
                                  <span dir="ltr" className="font-mono-num">
                                    ({api.health.latencyMs}ms)
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                تست نشده
                              </span>
                            )}
                          </div>

                          {api.envVars.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                              <span>متغیر سرور:</span>
                              {api.envVars.map((v) => (
                                <code
                                  key={v}
                                  dir="ltr"
                                  className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#0B0F17] font-mono text-[10px] text-slate-700 dark:text-slate-300"
                                >
                                  {v}
                                </code>
                              ))}
                            </div>
                          )}

                          {/* Action Row */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono-num">
                              تایم‌اوت: {(api.timeoutMs / 1000).toFixed(1)}s · کش: {api.cacheTtlSec}s
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={testing}
                                onClick={() => void handleTestSingleApi(api)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium disabled:opacity-60"
                              >
                                {testing ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Activity className="w-3 h-3" />
                                )}
                                تست اتصال
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedApiId(isSettingsOpen ? null : api.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  isSettingsOpen
                                    ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                                    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-200 hover:border-blue-500/50'
                                }`}
                              >
                                <Settings2 className="w-3 h-3" />
                                ویرایش API
                              </button>
                            </div>
                          </div>
                        </div>

                        {isSettingsOpen && (
                          <div className="p-3.5 border-t border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#0D121D] space-y-3">
                            {/* Editable Base URL */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                  <Globe className="w-3 h-3 text-blue-500" />
                                  آدرس پایه API سایت (Base URL - HTTPS)
                                </label>
                                {api.customBaseUrl && (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleSaveApiSettings(api, { resetBaseUrl: true })}
                                    className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 hover:underline disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                    بازگردانی پیش‌فرض
                                  </button>
                                )}
                              </div>
                              <input
                                type="url"
                                dir="ltr"
                                value={draft.customBaseUrl}
                                onChange={(e) =>
                                  setApiDraftById((prev) => ({
                                    ...prev,
                                    [api.id]: { ...draft, customBaseUrl: e.target.value },
                                  }))
                                }
                                placeholder={api.defaultBaseUrl}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                پیش‌فرض:{' '}
                                <span dir="ltr" className="font-mono text-slate-600 dark:text-slate-300">
                                  {api.defaultBaseUrl}
                                </span>
                              </p>
                            </div>

                            {/* Editable API Key / Token */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                  <KeyRound className="w-3 h-3 text-emerald-500" />
                                  کلید API / توکن (API Key / Token)
                                </label>
                                {api.hasStoredSecret && (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleSaveApiSettings(api, { clearApiKey: true })}
                                    className="inline-flex items-center gap-1 text-[10px] text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                                  >
                                    <Trash2 className="w-2.5 h-2.5" />
                                    حذف کلید ذخیره‌شده
                                  </button>
                                )}
                              </div>
                              <div className="relative">
                                <input
                                  type={isSecretVisible ? 'text' : 'password'}
                                  dir="ltr"
                                  autoComplete="new-password"
                                  value={draft.apiKey}
                                  onChange={(e) =>
                                    setApiDraftById((prev) => ({
                                      ...prev,
                                      [api.id]: { ...draft, apiKey: e.target.value },
                                    }))
                                  }
                                  placeholder={
                                    api.secretMasked
                                      ? `ذخیره‌شده (${api.secretMasked}) — برای تغییر، کلید جدید وارد کنید`
                                      : 'کلید API یا توکن جدید را وارد کنید...'
                                  }
                                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowApiSecretById((prev) => ({
                                      ...prev,
                                      [api.id]: !prev[api.id],
                                    }))
                                  }
                                  className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                  title={isSecretVisible ? 'مخفی کردن' : 'نمایش کلید'}
                                >
                                  {isSecretVisible ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {/* OANDA specific fields */}
                            {api.id === 'oanda' && (
                              <div className="grid grid-cols-2 gap-2.5">
                                <div className="space-y-1">
                                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                    شناسه اکانت (OANDA Account ID)
                                  </label>
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={draft.accountId}
                                    onChange={(e) =>
                                      setApiDraftById((prev) => ({
                                        ...prev,
                                        [api.id]: { ...draft, accountId: e.target.value },
                                      }))
                                    }
                                    placeholder="101-001-12345678-001"
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                    نوع حساب (Demo / Live)
                                  </label>
                                  <select
                                    value={draft.envMode}
                                    onChange={(e) =>
                                      setApiDraftById((prev) => ({
                                        ...prev,
                                        [api.id]: {
                                          ...draft,
                                          envMode: e.target.value === 'live' ? 'live' : 'practice',
                                        },
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="practice">Demo (fxpractice)</option>
                                    <option value="live">Live (fxtrade)</option>
                                  </select>
                                </div>
                              </div>
                            )}

                            {/* Optional Auth Header Name for generic REST APIs */}
                            {supportsCustomHeader && (
                              <div className="space-y-1">
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  نام هدر ارسال کلید (اختیاری — پیش‌فرض: x-api-key)
                                </label>
                                <input
                                  type="text"
                                  dir="ltr"
                                  maxLength={64}
                                  value={draft.authHeaderName}
                                  onChange={(e) =>
                                    setApiDraftById((prev) => ({
                                      ...prev,
                                      [api.id]: { ...draft, authHeaderName: e.target.value },
                                    }))
                                  }
                                  placeholder="x-api-key یا Authorization"
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  تایم‌اوت درخواست (ms)
                                </label>
                                <input
                                  type="number"
                                  min={1500}
                                  max={60000}
                                  step={500}
                                  dir="ltr"
                                  value={draft.timeoutMs}
                                  onChange={(e) =>
                                    setApiDraftById((prev) => ({
                                      ...prev,
                                      [api.id]: { ...draft, timeoutMs: e.target.value },
                                    }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  مدت کش (ثانیه)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={86400}
                                  step={10}
                                  dir="ltr"
                                  value={draft.cacheTtlSec}
                                  onChange={(e) =>
                                    setApiDraftById((prev) => ({
                                      ...prev,
                                      [api.id]: { ...draft, cacheTtlSec: e.target.value },
                                    }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                یادداشت مدیر (اختیاری)
                              </label>
                              <input
                                type="text"
                                maxLength={200}
                                value={draft.note}
                                onChange={(e) =>
                                  setApiDraftById((prev) => ({
                                    ...prev,
                                    [api.id]: { ...draft, note: e.target.value },
                                  }))
                                }
                                placeholder="مثلاً محدودیت پلن یا یادداشت عملیاتی..."
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleSaveApiSettings(api)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold disabled:opacity-60"
                              >
                                {saving ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                                ذخیره تغییرات API
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'wallets' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#121826]">
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    بررسی خودکار موجودی ولت‌ها هر ۱ ساعت فعال است
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    آخرین بررسی ساعتی: {formatDateTime(data.tokenGate.lastHourlyCheckAtMs)} · بررسی بعدی:{' '}
                    {formatDateTime(data.nextHourlyCheckAtMs)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'recheck'}
                  onClick={() => void handleRecheckWallets()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyKey === 'recheck' ? 'animate-spin' : ''}`} />
                  چک فوری موجودی همه ولت‌ها
                </button>
              </div>

              {data.wallets.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  هنوز هیچ ولت دکسی به سایت متصل نشده است.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#1E2636]">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-100 dark:bg-[#121826] text-[11px] text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-3.5 py-2.5 font-medium">آدرس ولت</th>
                        <th className="px-3.5 py-2.5 font-medium">نوع ولت</th>
                        <th className="px-3.5 py-2.5 font-medium">جیمیل متصل</th>
                        <th className="px-3.5 py-2.5 font-medium">
                          موجودی ({data.tokenGate.tokenSymbol || 'کوین'})
                        </th>
                        <th className="px-3.5 py-2.5 font-medium">وضعیت پرمیوم خودکار</th>
                        <th className="px-3.5 py-2.5 font-medium">آخرین بررسی</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1E2636]">
                      {data.wallets.map((w) => (
                        <tr
                          key={w.address}
                          className="bg-white dark:bg-[#0E1420] hover:bg-slate-50 dark:hover:bg-[#131B2C]"
                        >
                          <td className="px-3.5 py-2.5">
                            <button
                              type="button"
                              dir="ltr"
                              onClick={() => void handleCopy(w.address)}
                              className="inline-flex items-center gap-1.5 font-mono-num text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {shortAddr(w.address)}
                              {copiedText === w.address ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-200">
                            {w.walletName}
                          </td>
                          <td className="px-3.5 py-2.5">
                            {w.linkedEmail ? (
                              <span dir="ltr" className="font-mono-num text-[11px]">
                                {w.linkedEmail}
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[11px]">مهمان (بدون جیمیل)</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono-num" dir="ltr">
                            {w.tokenBalance !== null
                              ? `${w.tokenBalance.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${data.tokenGate.tokenSymbol}`
                              : w.lastCheckError
                              ? `خطا: ${w.lastCheckError}`
                              : '—'}
                          </td>
                          <td className="px-3.5 py-2.5">
                            {!data.tokenGate.enabled ? (
                              <span className="text-[11px] text-slate-400">توکن‌گیت غیرفعال</span>
                            ) : w.meetsTokenGate ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                                <Crown className="w-3 h-3" />
                                پرمیوم خودکار فعال
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-400">
                                کمتر از حد نصاب ({data.tokenGate.minAmount})
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(w.lastCheckedAtMs)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : activeTab === 'tokengate' ? (
            <div className="max-w-2xl space-y-5">
              <div className="p-4 rounded-xl border border-emerald-500/25 bg-emerald-500/8 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed space-y-1">
                <p className="font-bold">فعال‌سازی خودکار پرمیوم با نگهداری کوین یا NFT در ولت</p>
                <p className="text-[11px]">
                  اسمارت کانترکت کوین (ERC-20) یا کالکشن NFT (ERC-721) و حداقل تعداد مورد نیاز را اینجا تنظیم کنید. هر کاربری که ولت خود را متصل کند و حداقل این مقدار را داشته باشد به صورت خودکار پرمیوم می‌شود و سرور <strong>هر ۱ ساعت</strong> موجودی ولت‌های متصل را دوباره بررسی می‌کند.
                </p>
              </div>

              <div className="p-5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#121826] space-y-4">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      فعال‌سازی بررسی خودکار کوین ولت (Token-Gate)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      با فعال بودن این گزینه، ولت‌های دارای حد نصاب به صورت خودکار پرمیوم می‌گیرند
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={tgEnabled}
                    onChange={(e) => setTgEnabled(e.target.checked)}
                    className="w-5 h-5 accent-blue-600 rounded cursor-pointer"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      شبکه بلاکچین کوین
                    </label>
                    <select
                      value={tgChainId}
                      onChange={(e) => setTgChainId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100"
                    >
                      {data.supportedChains.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      حداقل تعداد کوین مورد نیاز
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.000001"
                      dir="ltr"
                      value={tgMinAmount}
                      onChange={(e) => setTgMinAmount(e.target.value)}
                      placeholder="100"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    آدرس اسمارت کانترکت (Smart Contract Address)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={tgContract}
                    onChange={(e) => setTgContract(e.target.value)}
                    placeholder="0x..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    نماد کوین (اختیاری — به صورت خودکار از روی کانترکت خوانده می‌شود)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={tgSymbol}
                    onChange={(e) => setTgSymbol(e.target.value)}
                    placeholder="مثلاً USDC یا ETHL"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    بازه بررسی خودکار: <strong>هر ۶۰ دقیقه (۱ ساعت)</strong> · اعشار شناسایی‌شده:{' '}
                    <span dir="ltr" className="font-mono-num">
                      {data.tokenGate.tokenDecimals}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === 'tokengate'}
                    onClick={() => void handleSaveTokenGate()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {busyKey === 'tokengate' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    ذخیره و بررسی فوری ولت‌ها
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'admins' ? (
            <div className="space-y-5">
              {/* Immutable Owner Admin Card */}
              <div className="p-4 rounded-xl border border-purple-500/30 bg-purple-500/8 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-purple-600/20 border border-purple-500/35 flex items-center justify-center text-purple-600 dark:text-purple-300 shrink-0">
                    <Shield className="w-4.5 h-4.5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span dir="ltr" className="text-xs font-bold font-mono-num text-slate-900 dark:text-white">
                        {data.admins.ownerEmail}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-purple-600 text-white text-[10px] font-semibold">
                        مدیر اصلی (Owner)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                      مالک اصلی سایت — دسترسی دائمی و غیرقابل حذف
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-purple-700 dark:text-purple-300">
                  <Lock className="w-3.5 h-3.5" />
                  محافظت‌شده
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Section 1: Add & Manage Gmail Admins */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#121826] space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Mail className="w-4 h-4 text-blue-500" />
                      مدیران سایت با جیمیل
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      هر کاربری که با این جیمیل‌ها وارد سایت شود، دکمه «پنل مدیریت» را می‌بیند و دسترسی کامل مدیریت دارد.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <input
                      type="email"
                      dir="ltr"
                      value={adminEmailInput}
                      onChange={(e) => setAdminEmailInput(e.target.value)}
                      placeholder="admin2@gmail.com"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={adminEmailLabel}
                        onChange={(e) => setAdminEmailLabel(e.target.value)}
                        placeholder="نام یا برچسب مدیر (اختیاری)"
                        maxLength={80}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        disabled={busyKey === 'add-admin:email'}
                        onClick={() => void handleAddAdmin('email')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-60"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        افزودن مدیر
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                    {data.admins.emails.length === 0 ? (
                      <p className="text-[11px] text-slate-400 text-center py-4">
                        هنوز مدیر جیمیلی اضافه‌ای ثبت نشده است.
                      </p>
                    ) : (
                      data.admins.emails.map((item) => (
                        <div
                          key={item.value}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p dir="ltr" className="text-xs font-semibold font-mono-num text-slate-900 dark:text-white truncate text-right">
                              {item.value}
                            </p>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {item.label} · افزوده شده در {formatDateTime(item.addedAtMs)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busyKey === `del-admin:email:${item.value}`}
                            onClick={() => void handleRemoveAdmin('email', item.value)}
                            title="حذف دسترسی مدیر"
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Section 2: Add & Manage Wallet Admins */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#121826] space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Wallet className="w-4 h-4 text-indigo-500" />
                      مدیران سایت با ولت (Rabby / MetaMask)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      پس از افزودن آدرس ولت مدیر، با اتصال آن ولت دکمه «تایید ورود مدیر با ولت» ظاهر می‌شود و با یک امضای امن بدون کارمزد پنل مدیریت باز می‌شود (کاربران عادی هرگز پیام امضا نمی‌بینند).
                    </p>
                  </div>

                  <div className="space-y-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={adminWalletInput}
                      onChange={(e) => setAdminWalletInput(e.target.value)}
                      placeholder="0x..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={adminWalletLabel}
                        onChange={(e) => setAdminWalletLabel(e.target.value)}
                        placeholder="نام یا برچسب ولت مدیر (اختیاری)"
                        maxLength={80}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        disabled={busyKey === 'add-admin:wallet'}
                        onClick={() => void handleAddAdmin('wallet')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-60"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        افزودن ولت مدیر
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                    {data.admins.wallets.length === 0 ? (
                      <p className="text-[11px] text-slate-400 text-center py-4">
                        هنوز مدیر ولتی ثبت نشده است.
                      </p>
                    ) : (
                      data.admins.wallets.map((item) => (
                        <div
                          key={item.value}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <button
                              type="button"
                              dir="ltr"
                              onClick={() => void handleCopy(item.value)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold font-mono-num text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              {shortAddr(item.value)}
                              {copiedText === item.value ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {item.label} · افزوده شده در {formatDateTime(item.addedAtMs)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busyKey === `del-admin:wallet:${item.value}`}
                            onClick={() => void handleRemoveAdmin('wallet', item.value)}
                            title="حذف ولت از لیست مدیران"
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0 disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB: SITE FEATURES VIP/FREE + CHAT MENU TOGGLE */}
          {activeTab === 'features' && data?.sitePolicy && (
            <div className="space-y-4">
              {/* Global Chat Room Menu ON/OFF Control */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      data.sitePolicy.chatMenuEnabled
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        کلید روشن / خاموش منوی چت روم سایت
                      </h3>
                      <span
                        className={`text-[11px] font-bold ${
                          data.sitePolicy.chatMenuEnabled
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {data.sitePolicy.chatMenuEnabled ? '· روشن و فعال' : '· خاموش (مخفی در کل سایت)'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      با خاموش کردن این گزینه، دکمه و منوی «چت روم» از نوار بالای سایت حذف و اتصال کاربران عادی به چت روم فوراً متوقف می‌شود.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busyKey === 'toggle-chat-menu'}
                  onClick={() => void handleToggleChatMenu(!data.sitePolicy.chatMenuEnabled)}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                    data.sitePolicy.chatMenuEnabled
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {busyKey === 'toggle-chat-menu' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Power className="w-4 h-4" />
                  )}
                  {data.sitePolicy.chatMenuEnabled ? 'خاموش کردن منوی چت روم' : 'روشن کردن منوی چت روم'}
                </button>
              </div>

              {/* Global Workspace Multi-Tab Limits Control (Admin Unlimited, Configurable Free & VIP) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border bg-blue-500/15 border-blue-500/30 text-blue-600 dark:text-blue-400">
                    <Sliders className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        سقف تب‌های هم‌زمان نوار بالای سایت
                      </h3>
                      <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        · مدیران: نامحدود
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      تعداد مجاز تب‌های هم‌زمان برای کاربران رایگان و VIP را مشخص کنید. تغییر بلافاصله برای همه کاربران اعمال می‌شود.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2.5 shrink-0">
                  <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>حداکثر تب رایگان (۱ تا ۲۰)</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={freeTabLimitDraft}
                      onChange={(e) => setFreeTabLimitDraft(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                      className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>حداکثر تب VIP (۱ تا ۵۰)</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={vipTabLimitDraft}
                      onChange={(e) => setVipTabLimitDraft(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                      className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white outline-none focus:border-blue-500"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busyKey === 'save-tab-limits'}
                    onClick={() => void handleSaveTabLimits()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {busyKey === 'save-tab-limits' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    ذخیره سقف تب‌ها
                  </button>
                </div>
              </div>

              {/* Bulk Controls + Filters */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      کنترل گروهی همه اجزای سایت (دستی یا زمان‌دار)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      می‌توانید یکجا همه اجزا را VIP یا رایگان کنید (مثلاً کمپین ۲۴ ساعته رایگان) یا هر بخش را جداگانه تنظیم نمایید.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleBulkFeatureAction('all_free')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600/12 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      همه رایگان (دستی)
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleBulkFeatureAction('all_vip')}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      همه VIP (دستی)
                    </button>
                    <select
                      value={bulkTimedMinutes}
                      onChange={(e) => setBulkTimedMinutes(Number(e.target.value) || 1440)}
                      className="px-2 py-1.5 rounded-lg text-[11px] border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29]"
                    >
                      <option value={60}>۱ ساعت</option>
                      <option value={360}>۶ ساعت</option>
                      <option value={1440}>۲۴ ساعت</option>
                      <option value={4320}>۳ روز</option>
                      <option value={10080}>۷ روز</option>
                      <option value={43200}>۳۰ روز</option>
                    </select>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleBulkFeatureAction('timed_all_free')}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      همه رایگان زمان‌دار
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleBulkFeatureAction('timed_all_vip')}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      همه VIP زمان‌دار
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleBulkFeatureAction('reset_defaults')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      پیش‌فرض سایت
                    </button>
                  </div>
                </div>

                {/* Category Filter & Search */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                  <div className="flex items-center gap-1 flex-wrap">
                    {(
                      [
                        { id: 'all', label: 'همه اجزا' },
                        { id: 'backtest', label: 'بکتست و تاریخچه' },
                        { id: 'chart', label: 'چارت و ابزارها' },
                        { id: 'markets', label: 'بازارها و ولت' },
                        { id: 'alerts', label: 'هشدارها' },
                        { id: 'community', label: 'چت روم' },
                      ] as const
                    ).map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setFeatureCategoryFilter(cat.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                          featureCategoryFilter === cat.id
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={featureSearch}
                      onChange={(e) => setFeatureSearch(e.target.value)}
                      placeholder="جستجوی بخش یا ابزار..."
                      className="w-full pr-8 pl-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              </div>

              {/* Per-Feature Rows */}
              <div className="space-y-2">
                {filteredFeatures.map((feat) => {
                  const isVip = feat.effectiveAccess === 'vip';
                  const hasTimed = Boolean(feat.timedAccess && feat.timedEndsAtMs);
                  const presetVal = featureDurationById[feat.id] || '1440';
                  const rowBusy =
                    busyKey === `feat:${feat.id}` ||
                    busyKey === `feat-timed:${feat.id}` ||
                    busyKey === `feat-clear:${feat.id}`;

                  return (
                    <div
                      key={feat.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0C111C] flex flex-col xl:flex-row xl:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {feat.label}
                          </span>
                          <span
                            className={`text-[11px] font-bold ${
                              isVip
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            · {isVip ? 'در حال حاضر VIP' : 'در حال حاضر رایگان'}
                          </span>
                          {hasTimed && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 font-mono-num">
                              <Clock className="w-3 h-3" />
                              زمان‌دار تا {formatDateTime(feat.timedEndsAtMs)} (سپس{' '}
                              {feat.manualAccess === 'vip' ? 'VIP' : 'رایگان'})
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {feat.description}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {/* Manual Segmented Free / VIP */}
                        <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-100 dark:bg-[#131A29]">
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleFeatureManualChange(feat.id, 'free')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              !hasTimed && feat.manualAccess === 'free'
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-emerald-600'
                            }`}
                          >
                            رایگان
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleFeatureManualChange(feat.id, 'vip')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              !hasTimed && feat.manualAccess === 'vip'
                                ? 'bg-amber-600 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-amber-600'
                            }`}
                          >
                            VIP
                          </button>
                        </div>

                        {/* Timed Controls */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <select
                            value={presetVal}
                            onChange={(e) =>
                              setFeatureDurationById((prev) => ({
                                ...prev,
                                [feat.id]: e.target.value,
                              }))
                            }
                            className="px-2 py-1.5 rounded-lg text-[11px] border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29]"
                          >
                            {FEATURE_TIMED_PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                          </select>

                          {presetVal === 'custom' && (
                            <input
                              type="number"
                              min={1}
                              max={8760}
                              value={featureCustomHoursById[feat.id] ?? '24'}
                              onChange={(e) =>
                                setFeatureCustomHoursById((prev) => ({
                                  ...prev,
                                  [feat.id]: e.target.value,
                                }))
                              }
                              placeholder="ساعت"
                              className="w-16 px-2 py-1.5 rounded-lg text-[11px] font-mono-num border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D]"
                            />
                          )}

                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleFeatureTimedChange(feat.id, 'vip')}
                            className="px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            VIP زمان‌دار
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleFeatureTimedChange(feat.id, 'free')}
                            className="px-2.5 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            رایگان زمان‌دار
                          </button>

                          {hasTimed && (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleClearFeatureTimed(feat.id)}
                              className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              لغو زمان‌دار
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {activeTab === 'backup' && (
            <div className="space-y-6">
              {/* Full Site Backup Banner + Scheduled Backups */}
              <div className="p-4 rounded-xl border border-indigo-500/35 bg-indigo-500/6 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Archive className="w-4 h-4 text-indigo-500" />
                      پشتیبان‌گیری کامل کل سایت (فایل‌ها + دیتا) و بکاپ خودکار
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      می‌توانید از <strong>کل سایت شامل تمام فایل‌های سورس‌کد، تنظیمات، سئو، کاربران، اسکریپت‌ها، پروفایل‌های استراتژی و چارت، چت‌روم و هشدارها (.tar.gz)</strong> یا فقط از <strong>دیتابیس، پروفایل‌ها و تنظیمات (.json)</strong> نسخه پشتیبان بگیرید.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTriggerFullSiteBackupNow()}
                      disabled={backupBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {backupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                      <span>بکاپ کامل کل سایت (فایل‌ها + دیتا)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTriggerBackupNow()}
                      disabled={backupBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {backupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                      <span>بکاپ فوری دیتا (JSON)</span>
                    </button>
                  </div>
                </div>

                {/* Scheduled Backup Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-indigo-500/20">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                      زمان‌بندی خودکار:
                    </span>
                    <select
                      value={backupSettings.frequency}
                      onChange={(e) => void handleUpdateBackupSettings(e.target.value)}
                      disabled={backupBusy}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D]"
                    >
                      <option value="disabled">غیرفعال (دستی)</option>
                      <option value="1h">هر ۱ ساعت</option>
                      <option value="6h">هر ۶ ساعت</option>
                      <option value="24h">هر ۲۴ ساعت (روزانه)</option>
                      <option value="7d">هر ۷ روز (هفتگی)</option>
                    </select>
                    <select
                      value={backupSettings.backupMode || 'data'}
                      onChange={(e) =>
                        void handleUpdateBackupSettings(
                          backupSettings.frequency,
                          e.target.value === 'full' ? 'full' : 'data'
                        )
                      }
                      disabled={backupBusy}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D]"
                    >
                      <option value="data">نوع بکاپ خودکار: فقط دیتا (JSON)</option>
                      <option value="full">نوع بکاپ خودکار: کل سایت (فایل + دیتا .tar.gz)</option>
                    </select>
                  </div>
                  {backupSettings.lastBackupAtMs && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      آخرین بکاپ: <strong className="font-mono-num text-slate-700 dark:text-slate-200">{formatDateTime(backupSettings.lastBackupAtMs)}</strong>
                    </p>
                  )}
                </div>
              </div>

              {/* Telegram Backup Bot Section */}
              <div className="p-4 rounded-xl border border-sky-500/35 bg-sky-500/5 space-y-3.5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                  <div className="space-y-0.5">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Send className="w-4 h-4 text-sky-500" />
                      ارسال بکاپ به ربات تلگرام (Telegram Backup Bot)
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                          backupSettings.telegramBotTokenConfigured && backupSettings.telegramChatId
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-500/10 border-slate-400/30 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {backupSettings.telegramBotTokenConfigured && backupSettings.telegramChatId
                          ? 'آماده ارسال'
                          : 'تنظیم نشده'}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      مستقیماً از سمت سرور (بدون نیاز به گوگل درایو یا احراز هویت دامنه) فایل‌های بکاپ دیتا (JSON) یا کل سایت (.tar.gz تا سقف ۵۰ مگابایت) را به‌صورت دستی یا خودکار به ربات/کانال تلگرام ارسال می‌کند.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        توکن ربات تلگرام (Bot Token از @BotFather)
                      </label>
                      {backupSettings.telegramBotTokenConfigured && (
                        <button
                          type="button"
                          disabled={tgBackupBusy}
                          onClick={() => void handleSaveTelegramBackupSettings(true)}
                          className="text-[10px] font-semibold text-rose-500 hover:text-rose-400 cursor-pointer disabled:opacity-50"
                        >
                          حذف توکن ذخیره‌شده
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={tgBackupBotToken}
                      onChange={(e) => setTgBackupBotToken(e.target.value)}
                      placeholder={
                        backupSettings.telegramBotTokenConfigured
                          ? `ذخیره شده: ${backupSettings.telegramBotTokenMasked || '••••••••'} (برای تغییر وارد کنید)`
                          : '123456789:AAEhBOweik6ad6Ps...'
                      }
                      className="w-full px-3 py-2 rounded-lg text-xs font-mono-num border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                      شناسه چت / گروه / کانال مقصد (Chat ID)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={tgBackupChatId}
                      onChange={(e) => setTgBackupChatId(e.target.value)}
                      placeholder="مثلاً 123456789 یا -1001234567890 یا @my_backup_channel"
                      className="w-full px-3 py-2 rounded-lg text-xs font-mono-num border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={tgAutoSync}
                      onChange={(e) => setTgAutoSync(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span>ارسال خودکار بکاپ‌های زمان‌بندی‌شده به ربات تلگرام</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={tgBackupBusy || backupBusy}
                      onClick={() => void handleSaveTelegramBackupSettings(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {tgBackupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>ذخیره تنظیمات تلگرام</span>
                    </button>
                    <button
                      type="button"
                      disabled={tgBackupBusy || backupBusy}
                      onClick={() => void handleTestTelegramBackup()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-white dark:bg-[#0D121D] hover:bg-sky-500/10 text-sky-700 dark:text-sky-300 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>تست اتصال ربات</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-sky-500/20">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        tgBackupBusy ||
                        backupBusy ||
                        !backupSettings.telegramBotTokenConfigured ||
                        !backupSettings.telegramChatId
                      }
                      onClick={() => void handleSendBackupToTelegram({ mode: 'data' })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {tgBackupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>ایجاد و ارسال بکاپ دیتا (JSON) به تلگرام</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        tgBackupBusy ||
                        backupBusy ||
                        !backupSettings.telegramBotTokenConfigured ||
                        !backupSettings.telegramChatId
                      }
                      onClick={() => void handleSendBackupToTelegram({ mode: 'full' })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {tgBackupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                      <span>ایجاد و ارسال بکاپ کامل (.tar.gz) به تلگرام</span>
                    </button>
                  </div>
                  <div className="text-[11px] space-y-0.5">
                    {backupSettings.telegramLastSentAtMs && (
                      <p className="text-emerald-600 dark:text-emerald-400">
                        آخرین ارسال موفق: <strong className="font-mono-num">{formatDateTime(backupSettings.telegramLastSentAtMs)}</strong>
                      </p>
                    )}
                    {backupSettings.telegramLastError && (
                      <p className="text-rose-600 dark:text-rose-400">
                        آخرین خطا: {backupSettings.telegramLastError}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Server Backup Files List & Restore / Download */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-blue-500" />
                    فایل‌های پشتیبان ذخیره‌شده روی سرور ({serverBackups.length})
                  </h4>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D] hover:bg-slate-50 dark:hover:bg-[#131A29] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors">
                    <Upload className="w-3.5 h-3.5 text-blue-500" />
                    <span>آپلود و بازنشانی فایل بکاپ (.tar.gz یا .json)</span>
                    <input
                      type="file"
                      accept=".json,.gz,.tgz,application/gzip,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadAndRestoreFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {serverBackups.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-[#1E2636] rounded-xl">
                    هنوز هیچ فایل بکاپی روی سرور ایجاد نشده است. روی دکمه «بکاپ کامل کل سایت (فایل‌ها + دیتا)» یا «بکاپ فوری دیتا» کلیک کنید.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {serverBackups.map((b) => {
                      const isFull = b.type === 'full';
                      return (
                        <div
                          key={b.id}
                          className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#121826] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  isFull
                                    ? 'bg-violet-500/15 border-violet-500/35 text-violet-700 dark:text-violet-300'
                                    : 'bg-blue-500/12 border-blue-500/30 text-blue-700 dark:text-blue-300'
                                }`}
                              >
                                {isFull ? <Archive className="w-3 h-3" /> : <Database className="w-3 h-3" />}
                                {isFull ? 'کل سایت (فایل‌ها + دیتا)' : 'دیتا (JSON)'}
                              </span>
                              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{b.label}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500">
                              <span className="font-mono-num">{formatDateTime(b.timestamp)}</span>
                              <span>•</span>
                              <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                                {formatByteSize(b.sizeBytes)}
                              </span>
                              {typeof b.fileCount === 'number' && b.fileCount > 0 && (
                                <>
                                  <span>•</span>
                                  <span>{b.fileCount} فایل</span>
                                </>
                              )}
                              <span className="font-mono-num text-slate-400 truncate max-w-[260px]" dir="ltr">
                                {b.filename}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={
                                backupBusy ||
                                tgBackupBusy ||
                                !backupSettings.telegramBotTokenConfigured ||
                                !backupSettings.telegramChatId
                              }
                              onClick={() => void handleSendBackupToTelegram({ backupId: b.id })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-xs font-medium transition-colors disabled:opacity-45 cursor-pointer"
                              title={
                                backupSettings.telegramBotTokenConfigured && backupSettings.telegramChatId
                                  ? 'ارسال این فایل بکاپ به ربات تلگرام'
                                  : 'ابتدا توکن و Chat ID ربات تلگرام را ذخیره کنید'
                              }
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>تلگرام</span>
                            </button>
                            <button
                              type="button"
                              disabled={backupBusy}
                              onClick={() => void handleDownloadServerBackup(b)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D121D] hover:bg-slate-100 dark:hover:bg-[#172033] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer"
                              title="دانلود فایل بکاپ"
                            >
                              <Download className="w-3.5 h-3.5 text-blue-500" />
                              <span>دانلود</span>
                            </button>
                            <button
                              type="button"
                              disabled={backupBusy}
                              onClick={() => void handleRestoreServerBackupId(b)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>بازنشانی</span>
                            </button>
                            <button
                              type="button"
                              disabled={backupBusy}
                              onClick={() => void handleDeleteServerBackup(b.id, b.label)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-60"
                              title="حذف فایل بکاپ سرور"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Google Drive & Cloud Updates */}
              <div className="p-4 rounded-xl border border-blue-500/35 bg-blue-500/5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Cloud className="w-4 h-4 text-blue-500" />
                      همگام‌سازی و آپدیت ابری با گوگل درایو (Google Drive)
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      ارسال بکاپ کامل کل سایت (فایل‌ها + دیتا) یا بکاپ دیتا به گوگل درایو و بازنشانی مستقیم سایت از روی فایل‌های ابری
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!driveAccessToken ? (
                      <button
                        type="button"
                        onClick={() => void handleConnectDrive()}
                        disabled={isDriveLoading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        {isDriveLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
                        <span>اتصال به گوگل درایو</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleUploadFullSiteToDrive()}
                          disabled={isDriveLoading || backupBusy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {isDriveLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                          <span>ارسال بکاپ کامل کل سایت به درایو</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUploadCurrentToDrive()}
                          disabled={isDriveLoading || backupBusy}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {isDriveLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                          <span>ارسال بکاپ دیتا (JSON) به درایو</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {driveAccessToken && (
                  <div className="space-y-3 pt-2 border-t border-blue-500/20">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        لیست نسخه‌های موجود در گوگل درایو ({driveBackups.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRefreshDriveFiles()}
                        disabled={isDriveLoading}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/20 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isDriveLoading ? 'animate-spin' : ''}`} />
                        <span>بروزرسانی لیست</span>
                      </button>
                    </div>

                    {driveBackups.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3 text-center">
                        هیچ فایل بکاپ ابری (با پیشوند ETHLab_Backup یا ETHLab_FullBackup) در گوگل درایو یافت نشد.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {driveBackups.map((df) => (
                          <div key={df.id} className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#131A29] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                    df.isFullSite
                                      ? 'bg-violet-500/15 border-violet-500/35 text-violet-700 dark:text-violet-300'
                                      : 'bg-blue-500/12 border-blue-500/30 text-blue-700 dark:text-blue-300'
                                  }`}
                                >
                                  {df.isFullSite ? <Archive className="w-3 h-3" /> : <Database className="w-3 h-3" />}
                                  {df.isFullSite ? 'کل سایت (فایل‌ها + دیتا)' : 'دیتا (JSON)'}
                                </span>
                                <p dir="ltr" className="text-xs font-bold text-slate-900 dark:text-white truncate">{df.name}</p>
                              </div>
                              <div className="flex items-center gap-2.5 text-[11px] text-slate-500 font-mono-num">
                                <span>تاریخ: {formatDateTime(new Date(df.createdTime).getTime())}</span>
                                {df.size && (
                                  <>
                                    <span>•</span>
                                    <span>{formatByteSize(df.size)}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={backupBusy || isDriveLoading}
                                onClick={() => void handleRestoreFromDriveFile(df)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                                title="دانلود و آپدیت سایت از این نسخه درایو"
                              >
                                <Cloud className="w-3.5 h-3.5" />
                                <span>{df.isFullSite ? 'آپدیت کامل کل سایت' : 'آپدیت و بازنشانی سایت'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isDriveLoading}
                                onClick={() => void handleDeleteDriveFile(df.id)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-60"
                                title="حذف از گوگل درایو"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: SITE NAME & GOOGLE SEO META */}
          {activeTab === 'seo' && (
            <AdminSiteSeoTab
              onSettingsSaved={(saved) => {
                onSiteSettingsUpdated?.(saved);
              }}
              onError={setError}
              onNotice={setNotice}
            />
          )}

          {/* TAB: LINUX SSH AUTO-DEPLOY */}
          {activeTab === 'ssh' && (
            <AdminSshDeployTab onError={setError} onNotice={setNotice} />
          )}

          {/* TAB: IPTV RECORDING QUOTAS & ARCHIVE */}
          {activeTab === 'iptv' && (
            <AdminIptvRecordingsTab
              knownUserEmails={(data?.users ?? []).map((u) => u.email)}
              onError={setError}
              onNotice={setNotice}
            />
          )}

          {/* TAB: LIVE DEBUG CONSOLE */}
          {activeTab === 'debug' && (
            <AdminDebugConsoleTab onError={setError} onNotice={setNotice} />
          )}

          {/* TAB: EMAIL SMTP, 2FA POLICY & SUPPORT TELEGRAM BOT */}
          {activeTab === 'authmail' && data && (
            <AdminAuthMailSupportTab
              defaultTestEmail={data.adminEmail}
              onRequire2faChanged={(enabled) => setRequire2faSignup(enabled)}
            />
          )}

          {/* TAB: PINE SCRIPT CATALOG & LIBRARIES STUDIO */}
          {activeTab === 'catalog' && (
            <AdminPineCatalogTab
              onError={setError}
              onNotice={setNotice}
              onLoadScript={onLoadScript}
              onCatalogUpdated={onCatalogUpdated}
            />
          )}
        </div>

        {/* Admin Password Reset + Email Modal */}
        {resetPasswordTarget && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#121826] p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-indigo-500" />
                    ریست رمز عبور و ارسال ایمیل
                  </h3>
                  <p dir="ltr" className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
                    {resetPasswordTarget.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResetPasswordTarget(null);
                    setResetResult(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                به دلیل حفظ امنیت کاربران، رمزهای فعلی به صورت یک‌طرفه رمزنگاری (scrypt) شده‌اند و
                قابل مشاهده نیستند. با تایید این فرم، یک رمز جدید جایگزین می‌شود، نشست‌های قبلی کاربر
                باطل می‌گردد و رمز جدید در صورت فعال بودن گزینه ایمیل برای کاربر ارسال خواهد شد.
              </div>

              {resetResult ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                    <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      رمز عبور جدید تنظیم شد (فقط همین یک بار نمایش داده می‌شود):
                    </p>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-[#0B0F17] border border-emerald-500/30">
                      <code dir="ltr" className="text-sm font-mono-num font-bold text-slate-900 dark:text-white select-all">
                        {resetResult.tempPassword}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopy(resetResult.tempPassword)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold"
                      >
                        {copiedText === resetResult.tempPassword ? (
                          <>
                            <Check className="w-3 h-3" />
                            کپی شد
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            کپی رمز
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      {resetResult.emailed
                        ? 'ایمیل حاوی رمز جدید با موفقیت برای کاربر ارسال شد.'
                        : resetResult.emailError
                        ? `رمز روی سرور تغییر کرد اما ارسال ایمیل انجام نشد: ${resetResult.emailError}`
                        : 'رمز روی سرور تغییر کرد (ارسال ایمیل انتخاب نشده بود).'}
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setResetPasswordTarget(null);
                        setResetResult(null);
                      }}
                      className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold"
                    >
                      بستن
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                      رمز عبور جدید (اختیاری — در صورت خالی بودن، رمز قوی خودکار ساخته می‌شود)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={resetCustomPassword}
                      onChange={(e) => setResetCustomPassword(e.target.value)}
                      placeholder="خالی بگذارید برای تولید خودکار رمز ۱۲ کاراکتری"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetSendEmail}
                      onChange={(e) => setResetSendEmail(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    ارسال خودکار رمز جدید به ایمیل کاربر
                  </label>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                    <button
                      type="button"
                      disabled={resettingPassword}
                      onClick={() => setResetPasswordTarget(null)}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      انصراف
                    </button>
                    <button
                      type="button"
                      disabled={resettingPassword}
                      onClick={async () => {
                        setResettingPassword(true);
                        setError(null);
                        try {
                          const res = await apiAdminResetUserPassword({
                            email: resetPasswordTarget.email,
                            customPassword: resetCustomPassword.trim() || undefined,
                            sendEmail: resetSendEmail,
                          });
                          setResetResult(res);
                          void loadOverview();
                        } catch (err) {
                          setError(
                            err instanceof Error ? err.message : 'تغییر رمز عبور کاربر ناموفق بود.'
                          );
                        } finally {
                          setResettingPassword(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-60"
                    >
                      {resettingPassword ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      تنظیم رمز جدید
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Confirm Modal Dialog */}
        {confirmModal && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#121826] p-5 shadow-2xl space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {confirmModal.title}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {confirmModal.message}
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => void confirmModal.onConfirm()}
                  className={`px-4 py-2 rounded-lg text-xs font-bold text-white transition-colors ${
                    confirmModal.isDanger
                      ? 'bg-rose-600 hover:bg-rose-500'
                      : 'bg-indigo-600 hover:bg-indigo-500'
                  }`}
                >
                  {confirmModal.confirmText}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
