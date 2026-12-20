import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  Save,
  Server,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import {
  apiAdminCancelSshDeploy,
  apiAdminDeleteSavedSshConfig,
  apiAdminGetSavedSshConfig,
  apiAdminGetSshDeployStatus,
  apiAdminListSshDeployJobs,
  apiAdminSaveSshConfig,
  apiAdminStartSshDeploy,
  apiAdminStartSshUpdate,
  apiAdminTestSshDeploy,
} from '../lib/accessApi';
import type { SavedSshConfigView, SshDeployJobStatus, SshTestResult } from '../types/access';
import { AdminSshTerminal } from './AdminSshTerminal';

interface AdminSshDeployTabProps {
  onError?: (msg: string | null) => void;
  onNotice?: (msg: string | null) => void;
}

export function AdminSshDeployTab({ onError, onNotice }: AdminSshDeployTabProps) {
  const [deployMode, setDeployMode] = useState<'update' | 'install'>('update');
  const [domain, setDomain] = useState('');
  const [includeWww, setIncludeWww] = useState(true);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Saved server profile & update options
  const [savedConfig, setSavedConfig] = useState<SavedSshConfigView | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [deletingSaved, setDeletingSaved] = useState(false);
  const [saveConfigOnRun, setSaveConfigOnRun] = useState(true);
  const [backupToRoot, setBackupToRoot] = useState(true);

  // Advanced options
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [appPort, setAppPort] = useState('3000');
  const [installDir, setInstallDir] = useState('');
  const [enableSsl, setEnableSsl] = useState(true);
  const [sslEmail, setSslEmail] = useState('');
  const [includeCurrentData, setIncludeCurrentData] = useState(true);

  // Test & Job states
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SshTestResult | null>(null);
  const [starting, setStarting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<SshDeployJobStatus | null>(null);
  const [recentJobs, setRecentJobs] = useState<SshDeployJobStatus[]>([]);
  const [terminalConnectTrigger, setTerminalConnectTrigger] = useState(0);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const terminalSectionRef = useRef<HTMLDivElement | null>(null);

  const hasSavedPassword = Boolean(savedConfig?.hasSavedPassword);

  const applySavedConfigToForm = useCallback((cfg: SavedSshConfigView) => {
    setSavedConfig(cfg);
    if (cfg.configured) {
      setDomain(cfg.domain || '');
      setIncludeWww(cfg.includeWww);
      setHost(cfg.host || '');
      setPort(String(cfg.port || 22));
      setUsername(cfg.username || 'root');
      setAppPort(String(cfg.appPort || 3000));
      setInstallDir(cfg.installDir || '');
      setEnableSsl(cfg.enableSsl);
      setSslEmail(cfg.sslEmail || '');
    }
  }, []);

  // Load saved SSH server credentials on mount (password stays encrypted on server)
  useEffect(() => {
    let mounted = true;
    const loadSaved = async () => {
      try {
        const cfg = await apiAdminGetSavedSshConfig();
        if (mounted) {
          applySavedConfigToForm(cfg);
        }
      } catch {
        // ignore if unavailable
      } finally {
        if (mounted) setLoadingSaved(false);
      }
    };
    void loadSaved();
    return () => {
      mounted = false;
    };
  }, [applySavedConfigToForm]);

  const loadJobs = useCallback(async () => {
    try {
      const list = await apiAdminListSshDeployJobs();
      setRecentJobs(list);
      if (!activeJob && list.length > 0 && list[0].status === 'running') {
        setActiveJob(list[0]);
      }
    } catch {
      // ignore initial load errors
    }
  }, [activeJob]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // Poll active running deployment/update job every 1.5s
  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const updated = await apiAdminGetSshDeployStatus(activeJob.jobId);
        if (!cancelled) {
          setActiveJob(updated);
          if (updated.status !== 'running') {
            void loadJobs();
            if (updated.status === 'completed') {
              if (updated.mode === 'update') {
                onNotice?.(
                  updated.backupPath
                    ? `آپدیت سایت اصلی با موفقیت انجام شد! فایل بکاپ در ${updated.backupPath} ذخیره شده است.`
                    : `آپدیت سایت اصلی روی ${updated.siteUrl || updated.domain} با موفقیت انجام شد!`
                );
              } else {
                onNotice?.(
                  `نصب روی سرور با موفقیت انجام شد! سایت روی ${updated.siteUrl || updated.domain} بالا آمد.`
                );
              }
            } else if (updated.status === 'failed' && updated.error) {
              onError?.(updated.error);
            }
          }
        }
      } catch {
        // retry on next tick
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob?.jobId, activeJob?.status, loadJobs, onError, onNotice]);

  // Auto-scroll live logs
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeJob?.logs.length]);

  const buildPayload = (overrides?: { mode?: 'install' | 'update'; saveConfig?: boolean }) => {
    const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const mode = overrides?.mode ?? deployMode;
    return {
      domain: cleanDomain,
      includeWww,
      host: host.trim(),
      port: Number(port) || 22,
      username: username.trim(),
      password: password || undefined,
      useSavedPassword: !password && hasSavedPassword,
      saveConfig: overrides?.saveConfig ?? saveConfigOnRun,
      mode,
      backupToRoot: mode === 'update' ? backupToRoot : false,
      appPort: Number(appPort) || 3000,
      installDir: installDir.trim() || undefined,
      enableSsl,
      sslEmail: sslEmail.trim() || undefined,
      includeCurrentData: mode === 'update' ? false : includeCurrentData,
    };
  };

  const handleSaveConfig = async () => {
    onError?.(null);
    onNotice?.(null);
    const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!cleanDomain) {
      onError?.('لطفاً نام دامنه سایت اصلی را وارد کنید.');
      return;
    }
    if (!host.trim() || !username.trim()) {
      onError?.('لطفاً آی‌پی سرور و نام کاربری SSH را وارد کنید.');
      return;
    }
    if (!password && !hasSavedPassword) {
      onError?.('برای ذخیره اولیه مشخصات سرور، لطفاً رمز عبور SSH را وارد کنید.');
      return;
    }
    setSavingConfig(true);
    try {
      const saved = await apiAdminSaveSshConfig(buildPayload({ saveConfig: true }));
      setSavedConfig(saved);
      setPassword('');
      onNotice?.('مشخصات سرور اصلی با رمزنگاری امن ذخیره شد؛ دفعه بعد نیازی به ورود مجدد نیست.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ذخیره مشخصات سرور SSH.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteSavedConfig = async () => {
    onError?.(null);
    onNotice?.(null);
    setDeletingSaved(true);
    try {
      const cleared = await apiAdminDeleteSavedSshConfig();
      setSavedConfig(cleared);
      setPassword('');
      onNotice?.('مشخصات ذخیره‌شده سرور اصلی پاک شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در حذف مشخصات ذخیره‌شده.');
    } finally {
      setDeletingSaved(false);
    }
  };

  const handleTestSsh = async () => {
    onError?.(null);
    onNotice?.(null);
    setTestResult(null);
    if (!host.trim() || !username.trim() || (!password && !hasSavedPassword)) {
      onError?.('لطفاً آی‌پی سرور، نام کاربری و رمز عبور SSH را وارد کنید.');
      return;
    }
    setTesting(true);
    try {
      const res = await apiAdminTestSshDeploy(buildPayload());
      setTestResult(res);
      if (res.savedConfig) {
        setSavedConfig(res.savedConfig);
        if (password) setPassword('');
      }
      onNotice?.(`اتصال SSH به ${res.host}:${res.port} با موفقیت برقرار شد (${res.osPrettyName}).`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'تست اتصال SSH ناموفق بود.');
    } finally {
      setTesting(false);
    }
  };

  const handleRequestStartDeploy = () => {
    onError?.(null);
    onNotice?.(null);
    const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!cleanDomain) {
      onError?.('لطفاً نام دامنه سایت (مثلاً chartpro.info) را وارد کنید.');
      return;
    }
    if (!host.trim() || !username.trim() || (!password && !hasSavedPassword)) {
      onError?.('لطفاً آی‌پی سرور، نام کاربری و رمز عبور SSH را کامل وارد کنید.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleStartConfirmed = async () => {
    setConfirmOpen(false);
    setStarting(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const payload = buildPayload();
      const result =
        deployMode === 'update'
          ? await apiAdminStartSshUpdate(payload)
          : await apiAdminStartSshDeploy(payload);
      setActiveJob(result.job);
      if (result.savedConfig) {
        setSavedConfig(result.savedConfig);
        if (saveConfigOnRun && password) {
          setPassword('');
        }
      }
      if (deployMode === 'update') {
        onNotice?.(
          backupToRoot
            ? 'فرآیند بکاپ‌گیری در پوشه /root و آپدیت سایت اصلی با SSH آغاز شد.'
            : 'فرآیند آپدیت سایت اصلی با SSH آغاز شد.'
        );
      } else {
        onNotice?.('فرآیند نصب خودکار روی سرور لینوکس آغاز شد. پیشرفت زنده را در زیر مشاهده کنید.');
      }
    } catch (err) {
      onError?.(
        err instanceof Error
          ? err.message
          : deployMode === 'update'
            ? 'خطا در شروع آپدیت سایت اصلی با SSH.'
            : 'خطا در شروع نصب خودکار روی سرور.'
      );
    } finally {
      setStarting(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob || activeJob.status !== 'running') return;
    try {
      const updated = await apiAdminCancelSshDeploy(activeJob.jobId);
      setActiveJob(updated);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در لغو عملیات.');
    }
  };

  const isRunning = activeJob?.status === 'running';
  const isUpdateMode = deployMode === 'update';
  const cleanDomainPreview = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'yourdomain.com';
  const effectiveInstallDir = installDir.trim() || `/var/www/${cleanDomainPreview}`;

  return (
    <div className="space-y-5">
      {/* Mode Switcher: Update Main Site vs Fresh Install */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={isRunning}
          onClick={() => setDeployMode('update')}
          className={`text-right p-4 rounded-xl border transition-all cursor-pointer disabled:opacity-60 ${
            isUpdateMode
              ? 'border-emerald-500/50 bg-emerald-500/10 shadow-sm'
              : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] hover:border-emerald-500/30'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isUpdateMode
                  ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-500 dark:text-emerald-300'
                  : 'bg-slate-200/70 dark:bg-[#172033] border-slate-300 dark:border-[#243047] text-slate-500'
              }`}
            >
              <RefreshCw className="w-4.5 h-4.5" />
            </span>
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  آپدیت سایت اصلی با SSH
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                  بکاپ خودکار در /root
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                قبل از آپدیت، یک بکاپ کامل محلی از سایت فعلی در پوشه <span dir="ltr" className="font-mono-num font-semibold">/root</span> می‌گیرد، سپس بدون دست زدن به اطلاعات کاربران، هشدارها و SSL، کد جدید را بیلد و اجرا می‌کند.
              </p>
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={isRunning}
          onClick={() => setDeployMode('install')}
          className={`text-right p-4 rounded-xl border transition-all cursor-pointer disabled:opacity-60 ${
            !isUpdateMode
              ? 'border-indigo-500/50 bg-indigo-500/10 shadow-sm'
              : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] hover:border-indigo-500/30'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                !isUpdateMode
                  ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-500 dark:text-indigo-300'
                  : 'bg-slate-200/70 dark:bg-[#172033] border-slate-300 dark:border-[#243047] text-slate-500'
              }`}
            >
              <Rocket className="w-4.5 h-4.5" />
            </span>
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  نصب اولیه روی سرور جدید
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                  Node + Nginx + SSL
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                نصب کامل پیش‌نیازها (Node.js 22، Nginx، PM2، Certbot SSL)، اتصال دامنه و راه‌اندازی سایت از صفر روی یک سرور لینوکس خام.
              </p>
            </div>
          </div>
        </button>
      </div>

      {/* Mode Context Guide Banner */}
      {isUpdateMode ? (
        <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/8 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>
              مسیر سایت روی سرور اصلی:{' '}
              <strong dir="ltr" className="font-mono-num">{effectiveInstallDir}</strong>
              {' '}· بکاپ قبل از آپدیت در{' '}
              <strong dir="ltr" className="font-mono-num">/root/backup-{cleanDomainPreview.replace(/[^a-z0-9.-]/g, '-')}-*.tar.gz</strong>
              {' '}ذخیره می‌شود.
            </span>
          </div>
        </div>
      ) : (
        <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/8 flex flex-wrap items-center gap-2 text-[11px] text-indigo-700 dark:text-indigo-300">
          <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/25 font-mono-num" dir="ltr">
            DNS A Record: {cleanDomainPreview} → {host.trim() || 'SERVER_IP'}
          </span>
          <span className="text-slate-600 dark:text-slate-400">
            (برای باز شدن سایت با دامنه و صدور SSL رایگان، رکورد A دامنه را به آی‌پی سرور متصل کنید)
          </span>
        </div>
      )}

      {/* SSH Credentials & Domain Form */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] space-y-4">
        {/* Saved Server Profile Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#1E2636]">
          <div className="flex items-center gap-2 flex-wrap">
            {loadingSaved ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                در حال بررسی مشخصات ذخیره‌شده سرور...
              </span>
            ) : savedConfig?.configured ? (
              <>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  مشخصات سرور اصلی ذخیره شده است
                </span>
                {savedConfig.updatedAtMs && (
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    آخرین ذخیره: {new Date(savedConfig.updatedAtMs).toLocaleString('fa-IR')}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                مشخصات سرور را یک‌بار وارد و ذخیره کنید تا در آپدیت‌های بعدی به‌صورت خودکار پر شوند.
              </span>
            )}
          </div>

          {savedConfig?.configured && (
            <button
              type="button"
              disabled={deletingSaved || isRunning}
              onClick={() => void handleDeleteSavedConfig()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-600 dark:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              {deletingSaved ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
              پاک کردن اطلاعات ذخیره‌شده
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Domain */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              نام دامنه سایت اصلی (Domain) *
            </label>
            <input
              type="text"
              dir="ltr"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              disabled={isRunning}
              placeholder="chartpro.info"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
            />
            {!isUpdateMode && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={includeWww}
                  onChange={(e) => setIncludeWww(e.target.checked)}
                  disabled={isRunning}
                  className="rounded border-slate-400 text-indigo-600"
                />
                <span>اتصال هم‌زمان www.{cleanDomainPreview} (برای دامنه‌های اصلی)</span>
              </label>
            )}
          </div>

          {/* Server IP & Port */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2 space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                آی‌پی یا آدرس سرور (IP / Host) *
              </label>
              <input
                type="text"
                dir="ltr"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                disabled={isRunning}
                placeholder="185.120.44.10"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                پورت SSH *
              </label>
              <input
                type="number"
                dir="ltr"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                disabled={isRunning}
                placeholder="22"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
              />
            </div>
          </div>

          {/* SSH Username */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              نام کاربری SSH (Username) *
            </label>
            <input
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={isRunning}
              placeholder="root"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
            />
          </div>

          {/* SSH Password */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                رمز عبور SSH (Password) {hasSavedPassword ? '' : '*'}
              </label>
              {hasSavedPassword && (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  ذخیره شده (رمزنگاری‌شده)
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isRunning}
                autoComplete="new-password"
                placeholder={
                  hasSavedPassword
                    ? '•••••••• (ذخیره شده — برای تغییر، رمز جدید وارد کنید)'
                    : '••••••••••••'
                }
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                title={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              رمز عبور به‌صورت رمزنگاری‌شده فقط روی سرور ذخیره می‌شود، به مرورگر برگردانده نمی‌شود و در لاگ‌ها ثبت نمی‌گردد.
            </p>
          </div>
        </div>

        {/* Save & Root Backup Options */}
        <div className="p-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#0B0F17] space-y-2.5">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={saveConfigOnRun}
              onChange={(e) => setSaveConfigOnRun(e.target.checked)}
              disabled={isRunning}
              className="rounded border-slate-400 text-indigo-600"
            />
            <span>ذخیره خودکار مشخصات این سرور (تا دفعه بعد نیازی به وارد کردن مجدد نباشد)</span>
          </label>

          {isUpdateMode && (
            <label className="flex items-start gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer pt-1 border-t border-slate-200/80 dark:border-[#1E2636]">
              <input
                type="checkbox"
                checked={backupToRoot}
                onChange={(e) => setBackupToRoot(e.target.checked)}
                disabled={isRunning}
                className="rounded border-emerald-500 text-emerald-600 mt-0.5"
              />
              <span>
                قبل از آپدیت، از سایت فعلی روی سرور اصلی بکاپ محلی گرفته شود و در پوشه{' '}
                <span dir="ltr" className="font-mono-num">/root</span> ذخیره گردد (پیشنهادی)
                <span className="block text-[10px] font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                  شامل کل کدهای فعلی، تنظیمات و فایل‌های کاربران در سرور اصلی؛ در صورت خطا در ساخت بکاپ، آپدیت متوقف می‌شود.
                </span>
              </span>
            </label>
          )}
        </div>

        {/* Advanced Options Accordion */}
        <div className="pt-2 border-t border-slate-200 dark:border-[#1E2636]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-500 transition-colors cursor-pointer"
          >
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {isUpdateMode
              ? 'تنظیمات پیشرفته (مسیر نصب سایت روی سرور، پورت داخلی Node.js)'
              : 'تنظیمات پیشرفته (SSL رایگان، پورت داخلی، مسیر نصب، انتقال دیتای فعلی)'}
          </button>

          {showAdvanced && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3 p-3.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17]">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  پورت داخلی Node.js
                </label>
                <input
                  type="number"
                  dir="ltr"
                  min={1024}
                  max={65535}
                  value={appPort}
                  onChange={(e) => setAppPort(e.target.value)}
                  disabled={isRunning}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#243047] bg-slate-50 dark:bg-[#101624] text-xs font-mono-num text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  مسیر پروژه روی سرور (اختیاری)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={installDir}
                  onChange={(e) => setInstallDir(e.target.value)}
                  disabled={isRunning}
                  placeholder={`/var/www/${cleanDomainPreview}`}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#243047] bg-slate-50 dark:bg-[#101624] text-xs font-mono-num text-slate-900 dark:text-white"
                />
              </div>

              {!isUpdateMode && (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      ایمیل گواهی SSL (اختیاری)
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      value={sslEmail}
                      onChange={(e) => setSslEmail(e.target.value)}
                      disabled={isRunning || !enableSsl}
                      placeholder="admin@yourdomain.com"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#243047] bg-slate-50 dark:bg-[#101624] text-xs font-mono-num text-slate-900 dark:text-white disabled:opacity-50"
                    />
                  </div>

                  <div className="md:col-span-3 flex flex-wrap items-center gap-5 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enableSsl}
                        onChange={(e) => setEnableSsl(e.target.checked)}
                        disabled={isRunning}
                        className="rounded border-slate-400 text-emerald-600"
                      />
                      <span>نصب خودکار گواهی SSL رایگان (HTTPS / Let&apos;s Encrypt)</span>
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCurrentData}
                        onChange={(e) => setIncludeCurrentData(e.target.checked)}
                        disabled={isRunning}
                        className="rounded border-slate-400 text-indigo-600"
                      />
                      <span>انتقال تنظیمات فعلی سایت، سئو و لیست کاربران به سرور جدید</span>
                    </label>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingConfig || isRunning || starting}
              onClick={() => void handleSaveConfig()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-bold text-emerald-700 dark:text-emerald-300 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {savingConfig ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              ذخیره مشخصات سرور
            </button>

            <button
              type="button"
              disabled={testing || isRunning || starting}
              onClick={() => void handleTestSsh()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-[#2A3752] bg-white dark:bg-[#0B0F17] text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#161F31] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {testing ? <Loader2 className="w-4 h-4 animate-spin text-indigo-500" /> : <Wifi className="w-4 h-4 text-indigo-500" />}
              تست اتصال SSH
            </button>

            <button
              type="button"
              onClick={() => {
                terminalSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                setTerminalConnectTrigger((n) => n + 1);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
            >
              <Terminal className="w-4 h-4" />
              ترمینال زنده SSH
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {isRunning && (
              <button
                type="button"
                onClick={() => void handleCancelJob()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                توقف عملیات
              </button>
            )}
            <button
              type="button"
              disabled={isRunning || starting}
              onClick={handleRequestStartDeploy}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer ${
                isUpdateMode
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-indigo-600 hover:bg-indigo-500'
              }`}
            >
              {starting || isRunning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isUpdateMode ? (
                <RefreshCw className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {isRunning
                ? activeJob?.mode === 'update'
                  ? 'در حال آپدیت سایت اصلی...'
                  : 'در حال نصب روی سرور...'
                : isUpdateMode
                  ? backupToRoot
                    ? 'بکاپ در /root و آپدیت سایت اصلی'
                    : 'آپدیت سایت اصلی با SSH'
                  : 'شروع نصب و راه‌اندازی خودکار'}
            </button>
          </div>
        </div>
      </div>

      {/* SSH Test Diagnostic Card */}
      {testResult && (
        <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              اتصال SSH برقرار است — مشخصات سرور مقصد
            </h4>
            <span dir="ltr" className="text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
              {testResult.username}@{testResult.host}:{testResult.port}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#0D1320] border border-slate-200/70 dark:border-[#1E2636]">
              <p className="text-[10px] text-slate-500">سیستم‌عامل</p>
              <p className="font-semibold text-slate-900 dark:text-white truncate mt-0.5" title={testResult.osPrettyName}>
                {testResult.osPrettyName}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#0D1320] border border-slate-200/70 dark:border-[#1E2636]">
              <p className="text-[10px] text-slate-500">رم / فضای خالی</p>
              <p dir="ltr" className="font-semibold font-mono-num text-slate-900 dark:text-white text-right mt-0.5">
                {testResult.ramMb ? `${testResult.ramMb} MB` : '—'} · {testResult.diskFree}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#0D1320] border border-slate-200/70 dark:border-[#1E2636]">
              <p className="text-[10px] text-slate-500">پیش‌نیازها</p>
              <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                Node: {testResult.nodeVersion || 'نصب می‌شود'} · Nginx: {testResult.nginxInstalled ? 'دارد' : 'نصب می‌شود'}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-[#0D1320] border border-slate-200/70 dark:border-[#1E2636]">
              <p className="text-[10px] text-slate-500">وضعیت DNS دامنه</p>
              {domain.trim() ? (
                <p
                  className={`font-semibold mt-0.5 ${
                    testResult.dnsMatchesHost
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {testResult.dnsMatchesHost
                    ? 'متصل به آی‌پی سرور'
                    : testResult.dnsResolvedIps.length > 0
                      ? `متصل به ${testResult.dnsResolvedIps[0]}`
                      : 'رکورد A هنوز ست نشده'}
                </p>
              ) : (
                <p className="text-slate-400 mt-0.5">دامنه وارد نشده</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live Deployment / Update Progress & Terminal */}
      {activeJob && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1320] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Server className={`w-4.5 h-4.5 ${activeJob.mode === 'update' ? 'text-emerald-500' : 'text-indigo-500'}`} />
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                  <span>{activeJob.mode === 'update' ? 'وضعیت آپدیت سایت اصلی' : 'وضعیت نصب روی سرور'}</span>
                  <span dir="ltr" className="font-mono-num text-indigo-600 dark:text-indigo-400">
                    {activeJob.domain} ({activeJob.host})
                  </span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  مسیر: <span dir="ltr" className="font-mono-num">{activeJob.installDir}</span> · پورت برنامه: {activeJob.appPort}
                </p>
              </div>
            </div>

            <div>
              {activeJob.status === 'running' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  در حال اجرا...
                </span>
              )}
              {activeJob.status === 'completed' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {activeJob.mode === 'update' ? 'آپدیت کامل شد' : 'نصب کامل شد'}
                </span>
              )}
              {activeJob.status === 'failed' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-300">
                  <XCircle className="w-3.5 h-3.5" />
                  ناموفق
                </span>
              )}
              {activeJob.status === 'cancelled' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs font-semibold text-amber-600 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  لغو شد
                </span>
              )}
            </div>
          </div>

          {/* Local /root Backup Confirmation Banner */}
          {activeJob.backupPath && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Archive className="w-4.5 h-4.5 text-amber-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                    فایل بکاپ محلی قبل از آپدیت روی سرور اصلی ذخیره شد
                  </p>
                  <p dir="ltr" className="text-[11px] font-mono-num text-amber-700 dark:text-amber-300 truncate">
                    {activeJob.backupPath}
                  </p>
                </div>
              </div>
              {activeJob.backupSizeText && (
                <span
                  dir="ltr"
                  className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold font-mono-num text-amber-800 dark:text-amber-200"
                >
                  حجم: {activeJob.backupSizeText}
                </span>
              )}
            </div>
          )}

          {/* Success Live URL Card */}
          {activeJob.status === 'completed' && activeJob.siteUrl && (
            <div className="p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-emerald-500 shrink-0" />
                <div>
                  <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
                    {activeJob.mode === 'update'
                      ? 'سایت اصلی با موفقیت آپدیت و مجدداً راه‌اندازی شد!'
                      : 'سایت با موفقیت روی سرور نصب و فعال شد!'}
                  </p>
                  <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    {activeJob.mode === 'update'
                      ? 'تمامی اطلاعات کاربران، تنظیمات و فایل‌های کش سایت حفظ شدند و نسخه جدید اکنون فعال است.'
                      : activeJob.sslActive
                        ? 'گواهی HTTPS/SSL فعال است و هر کاربری دامنه را در مرورگر وارد کند سایت باز می‌شود.'
                        : 'سایت روی HTTP بالا آمده است. پس از اتصال رکورد A دامنه به آی‌پی سرور، سایت در مرورگر باز می‌شود.'}
                  </p>
                </div>
              </div>
              <a
                href={activeJob.siteUrl}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold font-mono-num transition-colors"
              >
                {activeJob.siteUrl}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Steps Checklist */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {activeJob.steps.map((step, idx) => (
              <div
                key={step.id}
                className={`p-2.5 rounded-lg border text-xs transition-colors ${
                  step.status === 'done'
                    ? 'border-emerald-500/30 bg-emerald-500/8'
                    : step.status === 'running'
                      ? 'border-indigo-500/40 bg-indigo-500/10'
                      : step.status === 'warning'
                        ? 'border-amber-500/35 bg-amber-500/10'
                        : step.status === 'error'
                          ? 'border-rose-500/35 bg-rose-500/10'
                          : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624]'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  {step.status === 'done' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                  {step.status === 'running' && <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin shrink-0" />}
                  {step.status === 'warning' && <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                  {step.status === 'error' && <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />}
                  {(step.status === 'pending' || step.status === 'skipped') && (
                    <span className="w-3.5 h-3.5 rounded-full border border-slate-400/60 text-[9px] flex items-center justify-center text-slate-400 shrink-0">
                      {idx + 1}
                    </span>
                  )}
                  <span className="truncate">{step.label}</span>
                </div>
                {step.detail && (
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                    {step.detail}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Live Console Logs */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-indigo-500" />
                گزارش زنده ترمینال سرور (Live Output)
              </span>
              <span className="font-mono-num">{activeJob.logs.length} خط</span>
            </div>
            <div
              dir="ltr"
              className="h-56 overflow-y-auto rounded-xl bg-[#070B12] border border-[#1E2636] p-3 font-mono text-[11px] text-slate-300 space-y-1 text-left"
            >
              {activeJob.logs.length === 0 ? (
                <p className="text-slate-500">Waiting for SSH output...</p>
              ) : (
                activeJob.logs.map((line, i) => (
                  <div
                    key={i}
                    className={`whitespace-pre-wrap break-all ${
                      line.includes('خطا') || line.includes('ERROR')
                        ? 'text-rose-400'
                        : line.includes('موفق') || line.includes('فعال شد') || line.includes('بکاپ محلی')
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {line}
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      )}

      {/* Live Interactive SSH Web Terminal */}
      <div ref={terminalSectionRef}>
        <AdminSshTerminal
          host={host}
          port={port}
          username={username}
          password={password}
          hasSavedPassword={hasSavedPassword}
          installDir={installDir}
          domain={domain}
          autoConnectTrigger={terminalConnectTrigger}
          onError={onError}
        />
      </div>

      {/* Recent Deployments & Updates History */}
      {recentJobs.length > 0 && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#101624] space-y-2.5">
          <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-slate-500" />
            تاریخچه نصب و آپدیت‌های اخیر این نشست
          </h4>
          <div className="space-y-1.5">
            {recentJobs.map((j) => (
              <button
                key={j.jobId}
                type="button"
                onClick={() => setActiveJob(j)}
                className={`w-full text-right p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  activeJob?.jobId === j.jobId
                    ? 'border-indigo-500/40 bg-indigo-500/8'
                    : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1320] hover:border-indigo-500/30'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${j.mode === 'update' ? 'text-emerald-500' : 'text-indigo-500'}`} />
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      j.mode === 'update'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    {j.mode === 'update' ? 'آپدیت' : 'نصب'}
                  </span>
                  <span dir="ltr" className="text-xs font-semibold font-mono-num text-slate-900 dark:text-white truncate">
                    {j.domain}
                  </span>
                  <span dir="ltr" className="text-[11px] font-mono-num text-slate-500">
                    ({j.host}:{j.port})
                  </span>
                  {j.backupPath && (
                    <span dir="ltr" className="text-[10px] font-mono-num text-amber-600 dark:text-amber-300 truncate max-w-[220px]" title={j.backupPath}>
                      · {j.backupPath}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                    j.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : j.status === 'running'
                        ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                        : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {j.status === 'completed'
                    ? 'موفق'
                    : j.status === 'running'
                      ? 'در حال اجرا'
                      : j.status === 'cancelled'
                        ? 'لغو شده'
                        : 'خطا'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* In-App Confirmation Modal (no window.confirm) */}
      {confirmOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#121826] p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              {isUpdateMode ? (
                <RefreshCw className="w-4 h-4 text-emerald-500" />
              ) : (
                <Rocket className="w-4 h-4 text-indigo-500" />
              )}
              {isUpdateMode ? 'تایید بکاپ و آپدیت سایت اصلی با SSH' : 'تایید نصب خودکار روی سرور لینوکس'}
            </h3>
            {isUpdateMode ? (
              <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed space-y-2">
                <p>
                  سیستم به سرور اصلی{' '}
                  <span dir="ltr" className="font-mono-num font-bold text-slate-900 dark:text-white">
                    {host.trim()}:{port}
                  </span>{' '}
                  متصل می‌شود و این مراحل را انجام می‌دهد:
                </p>
                <ul className="list-disc pr-4 space-y-1 text-[11px]">
                  {backupToRoot && (
                    <li className="text-emerald-700 dark:text-emerald-300 font-semibold">
                      گرفتن بکاپ محلی از <span dir="ltr" className="font-mono-num">{effectiveInstallDir}</span> و ذخیره در پوشه{' '}
                      <span dir="ltr" className="font-mono-num">/root</span>
                    </li>
                  )}
                  <li>جایگزینی فایل‌های کد جدید (بدون تغییر در اطلاعات کاربران، هشدارها، پروفایل‌ها و SSL)</li>
                  <li>نصب پکیج‌ها، بیلد نسخه جدید و ریستارت PM2</li>
                </ul>
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                سیستم به سرور <span dir="ltr" className="font-mono-num font-bold">{host.trim()}:{port}</span> متصل می‌شود،
                پیش‌نیازها (Node.js 22، Nginx، PM2{enableSsl ? ' و Certbot SSL' : ''}) را نصب کرده و سایت را روی دامنه{' '}
                <span dir="ltr" className="font-mono-num font-bold text-indigo-500">{cleanDomainPreview}</span> راه‌اندازی می‌کند.
                آیا مایل به شروع نصب هستید؟
              </p>
            )}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void handleStartConfirmed()}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold transition-colors cursor-pointer ${
                  isUpdateMode
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
              >
                {isUpdateMode
                  ? backupToRoot
                    ? 'بله، بکاپ بگیر و آپدیت کن'
                    : 'بله، آپدیت را شروع کن'
                  : 'بله، نصب را شروع کن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
