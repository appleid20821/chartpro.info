import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FlaskConical,
  Github,
  Layers,
  Loader2,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  apiAdminBulkImportPineFiles,
  apiAdminCreatePineLibrary,
  apiAdminCreatePineScript,
  apiAdminDeletePineLibrary,
  apiAdminDeletePineScript,
  apiAdminGetPineCatalog,
  apiAdminImportPineFromGitHub,
  apiAdminRestorePineStarters,
  apiAdminTestAllPineScripts,
  apiAdminUpdatePineLibrary,
  apiAdminUpdatePineScript,
} from '../lib/accessApi';
import {
  detectPineKind,
  detectPineVersion,
  validatePineScript,
  type PineValidationReport,
} from '../lib/pineEngine';
import {
  listExportedFunctionNames,
  setRuntimePineLibraries,
} from '../lib/pineLibraryRegistry';
import type {
  PineAccessTier,
  PineCatalogScript,
  PineCatalogStatus,
  PineLibraryRecord,
  PineScriptKind,
  PineScriptVersion,
} from '../types/access';

interface AdminPineCatalogTabProps {
  onError?: (msg: string | null) => void;
  onNotice?: (msg: string | null) => void;
  onLoadScript?: (code: string, name: string) => void;
  onCatalogUpdated?: () => void;
}

const DEFAULT_NEW_SCRIPT_CODE = `//@version=5
strategy("Custom Strategy", overlay=true)

fastLen = input.int(12, title="Fast EMA")
slowLen = input.int(26, title="Slow EMA")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)

plot(fast, title="EMA Fast", color=color.aqua)
plot(slow, title="EMA Slow", color=color.orange)

if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)

if ta.crossunder(fast, slow)
    strategy.entry("Short", strategy.short)
`;

const DEFAULT_NEW_LIBRARY_CODE = `//@version=5
library("MyCustomLib", overlay=true)

export customEmaDiff(series float src, simple int fastLen, simple int slowLen) =>
    ta.ema(src, fastLen) - ta.ema(src, slowLen)
`;

export function AdminPineCatalogTab({
  onError,
  onNotice,
  onLoadScript,
  onCatalogUpdated,
}: AdminPineCatalogTabProps) {
  const [subTab, setSubTab] = useState<'scripts' | 'libraries'>('scripts');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [scripts, setScripts] = useState<PineCatalogScript[]>([]);
  const [libraries, setLibraries] = useState<PineLibraryRecord[]>([]);

  // Script filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PineCatalogStatus>('all');
  const [tierFilter, setTierFilter] = useState<'all' | PineAccessTier>('all');
  const [kindFilter, setKindFilter] = useState<'all' | PineScriptKind>('all');
  const [versionFilter, setVersionFilter] = useState<'all' | PineScriptVersion>('all');
  const [onlyErrors, setOnlyErrors] = useState(false);

  // Selected script editor state
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftCategory, setDraftCategory] = useState('');
  const [draftAuthor, setDraftAuthor] = useState('');
  const [draftKind, setDraftKind] = useState<PineScriptKind>('strategy');
  const [draftVersion, setDraftVersion] = useState<PineScriptVersion>(5);
  const [draftAccessTier, setDraftAccessTier] = useState<PineAccessTier>('free');
  const [draftStatus, setDraftStatus] = useState<PineCatalogStatus>('draft');
  const [draftTimeframe, setDraftTimeframe] = useState('15m');
  const [draftCode, setDraftCode] = useState('');
  const [liveTestReport, setLiveTestReport] = useState<PineValidationReport | null>(null);
  const [confirmDeleteScriptId, setConfirmDeleteScriptId] = useState<string | null>(null);

  // GitHub import box
  const [showGithubBox, setShowGithubBox] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [githubTarget, setGithubTarget] = useState<'auto' | 'script' | 'library'>('auto');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Libraries editor state
  const [selectedLibId, setSelectedLibId] = useState<string | null>(null);
  const [isCreatingLib, setIsCreatingLib] = useState(false);
  const [libImportPath, setLibImportPath] = useState('');
  const [libName, setLibName] = useState('');
  const [libDesc, setLibDesc] = useState('');
  const [libAuthor, setLibAuthor] = useState('');
  const [libVersion, setLibVersion] = useState<PineScriptVersion>(5);
  const [libEnabled, setLibEnabled] = useState(true);
  const [libCode, setLibCode] = useState('');
  const [copiedImportId, setCopiedImportId] = useState<string | null>(null);
  const [confirmDeleteLibId, setConfirmDeleteLibId] = useState<string | null>(null);

  const loadScriptIntoEditor = useCallback((sc: PineCatalogScript | null) => {
    if (!sc) {
      setSelectedScriptId(null);
      setLiveTestReport(null);
      return;
    }
    setSelectedScriptId(sc.id);
    setDraftName(sc.name);
    setDraftDescription(sc.description || '');
    setDraftCategory(sc.category || 'عمومی');
    setDraftAuthor(sc.author || 'Open-Source');
    setDraftKind(sc.kind);
    setDraftVersion(sc.pineVersion);
    setDraftAccessTier(sc.accessTier);
    setDraftStatus(sc.status);
    setDraftTimeframe(sc.recommendedTimeframe || '15m');
    setDraftCode(sc.code);
    setLiveTestReport(null);
    setConfirmDeleteScriptId(null);
  }, []);

  const loadLibIntoEditor = useCallback((lib: PineLibraryRecord | null) => {
    setIsCreatingLib(false);
    setConfirmDeleteLibId(null);
    if (!lib) {
      setSelectedLibId(null);
      return;
    }
    setSelectedLibId(lib.id);
    setLibImportPath(lib.importPath);
    setLibName(lib.name);
    setLibDesc(lib.description || '');
    setLibAuthor(lib.author || '');
    setLibVersion(lib.pineVersion);
    setLibEnabled(lib.enabled);
    setLibCode(lib.code);
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await apiAdminGetPineCatalog();
      setScripts(payload.scripts);
      setLibraries(payload.libraries);
      setRuntimePineLibraries(payload.libraries);
      if (payload.scripts.length > 0) {
        setSelectedScriptId((curr) => {
          const exists = curr && payload.scripts.some((s) => s.id === curr);
          if (exists) return curr;
          const first = payload.scripts[0];
          loadScriptIntoEditor(first);
          return first.id;
        });
      }
      if (payload.libraries.length > 0) {
        setSelectedLibId((curr) => {
          const exists = curr && payload.libraries.some((l) => l.id === curr);
          if (exists) return curr;
          const first = payload.libraries[0];
          loadLibIntoEditor(first);
          return first.id;
        });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در بارگذاری کاتالوگ اسکریپت‌ها.');
    } finally {
      setLoading(false);
    }
  }, [loadLibIntoEditor, loadScriptIntoEditor, onError]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  const stats = useMemo(() => {
    let draft = 0;
    let pubFree = 0;
    let pubVip = 0;
    let failed = 0;
    for (const s of scripts) {
      if (s.status === 'draft') draft++;
      else if (s.accessTier === 'vip') pubVip++;
      else pubFree++;
      if (s.lastTestOk === false) failed++;
    }
    return {
      total: scripts.length,
      draft,
      pubFree,
      pubVip,
      failed,
      libsEnabled: libraries.filter((l) => l.enabled).length,
      libsTotal: libraries.length,
    };
  }, [scripts, libraries]);

  const filteredScripts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scripts.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (tierFilter !== 'all' && s.accessTier !== tierFilter) return false;
      if (kindFilter !== 'all' && s.kind !== kindFilter) return false;
      if (versionFilter !== 'all' && s.pineVersion !== versionFilter) return false;
      if (onlyErrors && s.lastTestOk !== false) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.description} ${s.category} ${s.author} v${s.pineVersion}`.toLowerCase();
      return hay.includes(q);
    });
  }, [scripts, search, statusFilter, tierFilter, kindFilter, versionFilter, onlyErrors]);

  const selectedScript = useMemo(
    () => scripts.find((s) => s.id === selectedScriptId) ?? null,
    [scripts, selectedScriptId]
  );

  // Live syntax & execution test on currently edited script
  const handleRunLiveTest = async (saveToServer = true) => {
    setRuntimePineLibraries(libraries);
    const report = validatePineScript(draftCode);
    setLiveTestReport(report);
    setDraftVersion(report.version);
    setDraftKind(report.kind);

    if (saveToServer && selectedScriptId) {
      try {
        const res = await apiAdminUpdatePineScript(selectedScriptId, {
          name: draftName,
          description: draftDescription,
          category: draftCategory,
          author: draftAuthor,
          kind: report.kind,
          pineVersion: report.version,
          accessTier: draftAccessTier,
          status: draftStatus,
          recommendedTimeframe: draftTimeframe,
          code: draftCode,
          lastTestOk: report.ok,
          lastTestError: report.error,
          lastTestSummary: report.summary,
          lastTestedAtMs: Date.now(),
        });
        setScripts(res.scripts);
        onCatalogUpdated?.();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'خطا در ثبت نتیجه تست.');
      }
    }
  };

  const handleSaveScript = async (overrides?: {
    status?: PineCatalogStatus;
    accessTier?: PineAccessTier;
  }) => {
    if (!selectedScriptId) return;
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    const nextStatus = overrides?.status ?? draftStatus;
    const nextTier = overrides?.accessTier ?? draftAccessTier;

    // Validate right before saving so status stays accurate
    setRuntimePineLibraries(libraries);
    const report = validatePineScript(draftCode);
    setLiveTestReport(report);

    try {
      const res = await apiAdminUpdatePineScript(selectedScriptId, {
        name: draftName.trim() || 'اسکریپت بدون نام',
        description: draftDescription.trim(),
        category: draftCategory.trim() || 'عمومی',
        author: draftAuthor.trim() || 'Admin',
        kind: draftKind,
        pineVersion: detectPineVersion(draftCode),
        status: nextStatus,
        accessTier: nextTier,
        recommendedTimeframe: draftTimeframe,
        code: draftCode,
        lastTestOk: report.ok,
        lastTestError: report.error,
        lastTestSummary: report.summary,
        lastTestedAtMs: Date.now(),
      });
      setScripts(res.scripts);
      setDraftStatus(nextStatus);
      setDraftAccessTier(nextTier);
      setDraftVersion(res.script.pineVersion);
      onCatalogUpdated?.();
      onNotice?.(
        nextStatus === 'published'
          ? `اسکریپت «${res.script.name}» با سطح ${nextTier === 'vip' ? 'VIP' : 'رایگان'} منتشر شد.`
          : `تغییرات «${res.script.name}» در حالت پیش‌نویس ذخیره شد.`
      );
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ذخیره اسکریپت.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNewScript = async () => {
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const res = await apiAdminCreatePineScript({
        name: 'استراتژی جدید (پیش‌نویس)',
        description: 'اسکریپت جدید ایجادشده در استودیو ادمین',
        category: 'سفارشی (Custom)',
        kind: 'strategy',
        pineVersion: 5,
        status: 'draft',
        accessTier: 'free',
        author: 'Admin',
        code: DEFAULT_NEW_SCRIPT_CODE,
      });
      setScripts(res.scripts);
      loadScriptIntoEditor(res.script);
      onNotice?.('اسکریپت جدید در حالت پیش‌نویس ساخته شد. کد آن را ویرایش و تست کنید.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ایجاد اسکریپت جدید.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteScript = async (id: string) => {
    setBusy(true);
    onError?.(null);
    try {
      const updatedList = await apiAdminDeletePineScript(id);
      setScripts(updatedList);
      setConfirmDeleteScriptId(null);
      if (selectedScriptId === id) {
        loadScriptIntoEditor(updatedList[0] ?? null);
      }
      onCatalogUpdated?.();
      onNotice?.('اسکریپت حذف شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در حذف اسکریپت.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestAllScripts = async () => {
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const res = await apiAdminTestAllPineScripts();
      setScripts(res.scripts);
      onNotice?.(`تست خودکار تمام اسکریپت‌ها انجام شد: ${res.passed} موفق • ${res.failed} نیازمند اصلاح.`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در تست دسته‌ای اسکریپت‌ها.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreStarters = async () => {
    setBusy(true);
    onError?.(null);
    try {
      const res = await apiAdminRestorePineStarters();
      setScripts(res.scripts);
      setLibraries(res.libraries);
      setRuntimePineLibraries(res.libraries);
      onCatalogUpdated?.();
      onNotice?.(`بازیابی بسته پایه انجام شد (${res.addedScripts} اسکریپت و ${res.addedLibraries} کتابخانه اضافه شد).`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در بازیابی بسته پایه.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const items: { name: string; code: string }[] = [];
      for (const file of Array.from(fileList).slice(0, 60)) {
        const text = await file.text();
        if (text.trim()) {
          items.push({ name: file.name, code: text });
        }
      }
      if (items.length === 0) {
        onError?.('هیچ فایل متنی معتبری برای ایمپورت انتخاب نشده است.');
        return;
      }
      const res = await apiAdminBulkImportPineFiles(items);
      setScripts(res.scripts);
      setLibraries(res.libraries);
      setRuntimePineLibraries(res.libraries);
      if (res.scripts.length > 0) loadScriptIntoEditor(res.scripts[0]);
      onCatalogUpdated?.();
      onNotice?.(
        `وارد کردن دسته‌ای انجام شد: ${res.importedScripts} اسکریپت در صف پیش‌نویس و ${res.importedLibraries} کتابخانه اضافه شد.`
      );
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در آپلود فایل‌های پاین‌اسکریپت.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImportGitHub = async () => {
    if (!githubUrl.trim()) {
      onError?.('لطفاً لینک فایل یا پوشه گیت‌هاب را وارد کنید.');
      return;
    }
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    try {
      const res = await apiAdminImportPineFromGitHub(githubUrl.trim(), githubTarget);
      setScripts(res.scripts);
      setLibraries(res.libraries);
      setRuntimePineLibraries(res.libraries);
      if (res.importedScriptsCount > 0 && res.scripts.length > 0) {
        loadScriptIntoEditor(res.scripts[0]);
      }
      if (res.importedLibrariesCount > 0 && res.libraries.length > 0 && subTab === 'libraries') {
        loadLibIntoEditor(res.libraries[0]);
      }
      setGithubUrl('');
      setShowGithubBox(false);
      onCatalogUpdated?.();
      onNotice?.(
        `ایمپورت گیت‌هاب موفق بود: ${res.importedScriptsCount} اسکریپت (در صف پیش‌نویس) و ${res.importedLibrariesCount} کتابخانه اضافه شد.${
          res.skipped > 0 ? ` (${res.skipped} فایل رد شد)` : ''
        }`
      );
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ایمپورت از گیت‌هاب.');
    } finally {
      setBusy(false);
    }
  };

  // Library CRUD handlers
  const handleStartNewLibrary = () => {
    setIsCreatingLib(true);
    setSelectedLibId(null);
    setLibImportPath('CustomUser/MyCustomLib/1');
    setLibName('کتابخانه سفارشی جدید');
    setLibDesc('توابع آماده قابل استفاده با دستور import');
    setLibAuthor('Admin');
    setLibVersion(5);
    setLibEnabled(true);
    setLibCode(DEFAULT_NEW_LIBRARY_CODE);
  };

  const handleSaveLibrary = async () => {
    setBusy(true);
    onError?.(null);
    onNotice?.(null);
    try {
      if (isCreatingLib) {
        const res = await apiAdminCreatePineLibrary({
          importPath: libImportPath.trim(),
          name: libName.trim(),
          description: libDesc.trim(),
          author: libAuthor.trim(),
          pineVersion: detectPineVersion(libCode),
          enabled: libEnabled,
          code: libCode,
        });
        setLibraries(res.libraries);
        setRuntimePineLibraries(res.libraries);
        loadLibIntoEditor(res.library);
        onCatalogUpdated?.();
        onNotice?.(`کتابخانه «${res.library.importPath}» با موفقیت اضافه و فعال شد.`);
      } else if (selectedLibId) {
        const res = await apiAdminUpdatePineLibrary(selectedLibId, {
          importPath: libImportPath.trim(),
          name: libName.trim(),
          description: libDesc.trim(),
          author: libAuthor.trim(),
          pineVersion: detectPineVersion(libCode),
          enabled: libEnabled,
          code: libCode,
        });
        setLibraries(res.libraries);
        setRuntimePineLibraries(res.libraries);
        loadLibIntoEditor(res.library);
        onCatalogUpdated?.();
        onNotice?.(`تغییرات کتابخانه «${res.library.importPath}» ذخیره شد.`);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در ذخیره کتابخانه.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLibraryEnabled = async (lib: PineLibraryRecord) => {
    setBusy(true);
    onError?.(null);
    try {
      const res = await apiAdminUpdatePineLibrary(lib.id, { enabled: !lib.enabled });
      setLibraries(res.libraries);
      setRuntimePineLibraries(res.libraries);
      if (selectedLibId === lib.id) setLibEnabled(res.library.enabled);
      onCatalogUpdated?.();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در تغییر وضعیت کتابخانه.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLibrary = async (id: string) => {
    setBusy(true);
    onError?.(null);
    try {
      const nextLibs = await apiAdminDeletePineLibrary(id);
      setLibraries(nextLibs);
      setRuntimePineLibraries(nextLibs);
      setConfirmDeleteLibId(null);
      if (selectedLibId === id) {
        loadLibIntoEditor(nextLibs[0] ?? null);
      }
      onCatalogUpdated?.();
      onNotice?.('کتابخانه حذف شد.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در حذف کتابخانه.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyImportSnippet = async (lib: PineLibraryRecord) => {
    const parts = lib.importPath.split('/');
    const alias = (parts[1] || 'lib').toLowerCase().replace(/[^a-z0-9_]/g, '') || 'lib';
    const snippet = `import ${lib.importPath} as ${alias}`;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedImportId(lib.id);
      window.setTimeout(() => setCopiedImportId((c) => (c === lib.id ? null : c)), 1800);
    } catch {
      onError?.('امکان کپی در کلیپ‌بورد وجود نداشت.');
    }
  };

  const detectedLibFunctions = useMemo(() => listExportedFunctionNames(libCode), [libCode]);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#0D1322] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/35 text-cyan-500 flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" />
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                استودیو اسکریپت‌ها و کتابخانه‌های پاین‌اسکریپت (Pine v2 تا v6)
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-cyan-500/15 border border-cyan-500/30 text-cyan-600 dark:text-cyan-300">
                Pine v2 / v3 / v4 / v5 / v6
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              همه اسکریپت‌های واردشده ابتدا در صف <strong>پیش‌نویس</strong> قرار می‌گیرند تا خودتان تست، ویرایش و رفع خطا کنید و سپس به‌صورت <strong>رایگان</strong> یا <strong>VIP</strong> برای کاربران منتشر نمایید.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#090E1A] p-1 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('scripts')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                subTab === 'scripts'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>اسکریپت‌ها ({stats.total})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('libraries')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                subTab === 'libraries'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>کتابخانه‌ها ({stats.libsEnabled}/{stats.libsTotal})</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => setShowGithubBox((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-[#1B253A] text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Github className="w-3.5 h-3.5" />
            <span>ایمپورت از گیت‌هاب</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-500/35 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>آپلود دسته‌ای (.pine)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pine,.pinescript,.ps,.txt"
            className="hidden"
            onChange={(e) => void handleBulkUploadFiles(e.target.files)}
          />
        </div>
      </div>

      {/* GitHub Importer Drawer */}
      {showGithubBox && (
        <div className="p-4 rounded-xl border border-violet-500/35 bg-violet-500/5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <Github className="w-4 h-4 text-violet-500" />
              <span>وارد کردن مستقیم اسکریپت‌ها و کتابخانه‌های اوپن‌سورس از GitHub</span>
            </div>
            <button
              type="button"
              onClick={() => setShowGithubBox(false)}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              بستن
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            لینک یک فایل <span className="font-mono">.pine</span>، یک لینک <span className="font-mono">raw.githubusercontent.com</span> یا یک پوشه/مخزن عمومی در <span className="font-mono">github.com</span> را وارد کنید (حداکثر ۲۵ فایل در هر بار). فایل‌های واردشده در صف <strong>پیش‌نویس</strong> قرار می‌گیرند.
          </p>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="url"
              dir="ltr"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              placeholder="https://github.com/owner/repo/tree/main/strategies  یا  https://raw.githubusercontent.com/.../script.pine"
              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090E1A] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-violet-500"
            />
            <select
              value={githubTarget}
              onChange={(e) => setGithubTarget(e.target.value as 'auto' | 'script' | 'library')}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090E1A] text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="auto">تشخیص خودکار (اسکریپت/کتابخانه)</option>
              <option value="script">فقط اسکریپت (پیش‌نویس)</option>
              <option value="library">فقط کتابخانه (Library)</option>
            </select>
            <button
              type="button"
              disabled={busy || !githubUrl.trim()}
              onClick={() => void handleImportGitHub()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>دریافت و ایمپورت</span>
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>در حال بارگذاری استودیو اسکریپت‌ها و کتابخانه‌ها...</span>
        </div>
      ) : subTab === 'scripts' ? (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setTierFilter('all');
                setOnlyErrors(false);
              }}
              className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                statusFilter === 'all' && tierFilter === 'all' && !onlyErrors
                  ? 'border-cyan-500/60 bg-cyan-500/10'
                  : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1322]'
              }`}
            >
              <p className="text-[10px] text-slate-500">کل اسکریپت‌ها</p>
              <p className="text-base font-bold font-mono-num text-slate-900 dark:text-white">{stats.total}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setStatusFilter('draft');
                setTierFilter('all');
                setOnlyErrors(false);
              }}
              className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                statusFilter === 'draft'
                  ? 'border-amber-500 bg-amber-500/15'
                  : 'border-amber-500/25 bg-amber-500/5'
              }`}
            >
              <p className="text-[10px] text-amber-600 dark:text-amber-400">پیش‌نویس (منتظر تست)</p>
              <p className="text-base font-bold font-mono-num text-amber-600 dark:text-amber-300">{stats.draft}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setStatusFilter('published');
                setTierFilter('free');
                setOnlyErrors(false);
              }}
              className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                statusFilter === 'published' && tierFilter === 'free'
                  ? 'border-emerald-500 bg-emerald-500/15'
                  : 'border-emerald-500/25 bg-emerald-500/5'
              }`}
            >
              <p className="text-[10px] text-emerald-600 dark:text-emerald-400">منتشرشده رایگان</p>
              <p className="text-base font-bold font-mono-num text-emerald-600 dark:text-emerald-300">{stats.pubFree}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setStatusFilter('published');
                setTierFilter('vip');
                setOnlyErrors(false);
              }}
              className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                statusFilter === 'published' && tierFilter === 'vip'
                  ? 'border-yellow-500 bg-yellow-500/15'
                  : 'border-yellow-500/25 bg-yellow-500/5'
              }`}
            >
              <p className="text-[10px] text-yellow-600 dark:text-yellow-400">منتشرشده VIP</p>
              <p className="text-base font-bold font-mono-num text-yellow-600 dark:text-yellow-300">{stats.pubVip}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setTierFilter('all');
                setOnlyErrors((v) => !v);
              }}
              className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer col-span-2 sm:col-span-1 ${
                onlyErrors
                  ? 'border-rose-500 bg-rose-500/15'
                  : 'border-rose-500/25 bg-rose-500/5'
              }`}
            >
              <p className="text-[10px] text-rose-600 dark:text-rose-400">دارای خطا</p>
              <p className="text-base font-bold font-mono-num text-rose-600 dark:text-rose-300">{stats.failed}</p>
            </button>
          </div>

          {/* Filter & Bulk Actions Bar */}
          <div className="p-2.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1322] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجوی نام، دسته یا نویسنده..."
                  className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as 'all' | PineScriptKind)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه انواع</option>
                <option value="strategy">استراتژی</option>
                <option value="indicator">اندیکاتور</option>
              </select>

              <select
                value={versionFilter}
                onChange={(e) =>
                  setVersionFilter(
                    e.target.value === 'all' ? 'all' : (Number(e.target.value) as PineScriptVersion)
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="all">همه نسخه‌ها (v2–v6)</option>
                <option value="6">Pine v6</option>
                <option value="5">Pine v5</option>
                <option value="4">Pine v4</option>
                <option value="3">Pine v3</option>
                <option value="2">Pine v2</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestAllScripts()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/15 border border-emerald-500/35 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
                <span>تست خودکار همه</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreateNewScript()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>اسکریپت جدید</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestoreStarters()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                title="بازیابی اسکریپت‌ها و کتابخانه‌های بسته پایه در صورت حذف"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>بسته پایه</span>
              </button>
            </div>
          </div>

          {/* 2-Column Studio: Script List + Editor/Tester */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Script Queue List */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B101D] overflow-hidden flex flex-col max-h-[620px]">
              <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0F1627] flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  لیست اسکریپت‌ها ({filteredScripts.length})
                </span>
                <span className="text-[10px] text-slate-500">برای تست و ویرایش کلیک کنید</span>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#182135]">
                {filteredScripts.length === 0 ? (
                  <div className="py-12 px-4 text-center text-xs text-slate-500">
                    اسکریپتی مطابق فیلتر انتخابی پیدا نشد.
                  </div>
                ) : (
                  filteredScripts.map((sc) => {
                    const isSelected = sc.id === selectedScriptId;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => loadScriptIntoEditor(sc)}
                        className={`w-full text-right px-3.5 py-2.5 transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                          isSelected
                            ? 'bg-cyan-500/12 dark:bg-cyan-500/15 border-r-2 border-cyan-500'
                            : 'hover:bg-slate-50 dark:hover:bg-[#11192B]'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5">
                            {sc.lastTestOk === true ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : sc.lastTestOk === false ? (
                              <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            ) : (
                              <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {sc.name}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1 text-[10px]">
                            <span className="px-1.5 py-0.2 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono font-bold">
                              v{sc.pineVersion}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded font-semibold ${
                                sc.kind === 'strategy'
                                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-300'
                                  : 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                              }`}
                            >
                              {sc.kind === 'strategy' ? 'استراتژی' : 'اندیکاتور'}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded font-bold ${
                                sc.status === 'published'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              }`}
                            >
                              {sc.status === 'published' ? 'منتشرشده' : 'پیش‌نویس'}
                            </span>
                            {sc.status === 'published' && (
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded font-bold ${
                                  sc.accessTier === 'vip'
                                    ? 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300'
                                    : 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                                }`}
                              >
                                {sc.accessTier === 'vip' && <Crown className="w-2.5 h-2.5" />}
                                {sc.accessTier === 'vip' ? 'VIP' : 'رایگان'}
                              </span>
                            )}
                            <span className="text-slate-400 truncate max-w-[120px]">{sc.category}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Studio Editor & Live Tester */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B101D] p-4 space-y-3 flex flex-col">
              {!selectedScript ? (
                <div className="py-20 text-center text-xs text-slate-500">
                  یک اسکریپت از لیست انتخاب کنید یا دکمه «اسکریپت جدید» را بزنید.
                </div>
              ) : (
                <>
                  {/* Metadata Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        نام اسکریپت
                      </span>
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        دسته‌بندی
                      </span>
                      <input
                        type="text"
                        value={draftCategory}
                        onChange={(e) => setDraftCategory(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        توضیحات برای کاربران
                      </span>
                      <input
                        type="text"
                        value={draftDescription}
                        onChange={(e) => setDraftDescription(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500"
                      />
                    </label>
                  </div>

                  {/* Quick selectors: Kind, Pine Version, Access Tier, Status, Timeframe */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-500">نوع</span>
                      <select
                        value={draftKind}
                        onChange={(e) => setDraftKind(e.target.value as PineScriptKind)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-800 dark:text-slate-100"
                      >
                        <option value="strategy">استراتژی</option>
                        <option value="indicator">اندیکاتور</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-500">نسخه Pine</span>
                      <select
                        value={draftVersion}
                        onChange={(e) => setDraftVersion(Number(e.target.value) as PineScriptVersion)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-mono text-slate-800 dark:text-slate-100"
                      >
                        <option value={2}>v2</option>
                        <option value={3}>v3</option>
                        <option value={4}>v4</option>
                        <option value={5}>v5</option>
                        <option value={6}>v6</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-500">سطح دسترسی</span>
                      <select
                        value={draftAccessTier}
                        onChange={(e) => setDraftAccessTier(e.target.value as PineAccessTier)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-bold text-slate-800 dark:text-slate-100"
                      >
                        <option value="free">رایگان (Free)</option>
                        <option value="vip">ویژه (VIP)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-500">وضعیت انتشار</span>
                      <select
                        value={draftStatus}
                        onChange={(e) => setDraftStatus(e.target.value as PineCatalogStatus)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-bold text-slate-800 dark:text-slate-100"
                      >
                        <option value="draft">پیش‌نویس (مخفی)</option>
                        <option value="published">منتشرشده (عمومی)</option>
                      </select>
                    </label>

                    <label className="space-y-1 col-span-2 sm:col-span-1">
                      <span className="text-[10px] text-slate-500">تایم‌فریم پیشنهادی</span>
                      <input
                        type="text"
                        dir="ltr"
                        value={draftTimeframe}
                        onChange={(e) => setDraftTimeframe(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-mono text-slate-800 dark:text-slate-100"
                      />
                    </label>
                  </div>

                  {/* Pine Code Editor */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <Code2 className="w-3.5 h-3.5 text-cyan-500" />
                        کد Pine Script (پشتیبانی از v2 تا v6 و دستور import)
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {draftCode.split('\n').length} lines • detected v{detectPineVersion(draftCode)} ({detectPineKind(draftCode)})
                      </span>
                    </div>
                    <textarea
                      dir="ltr"
                      spellCheck={false}
                      value={draftCode}
                      onChange={(e) => setDraftCode(e.target.value)}
                      rows={13}
                      className="w-full p-3 rounded-xl border border-slate-700 bg-[#060913] text-slate-100 font-mono text-[11.5px] leading-relaxed focus:outline-none focus:border-cyan-500 resize-y"
                    />
                  </div>

                  {/* Live Test Result Box */}
                  {(liveTestReport || selectedScript.lastTestOk !== null) && (
                    <div
                      className={`p-3 rounded-xl border text-xs space-y-1 ${
                        (liveTestReport ? liveTestReport.ok : selectedScript.lastTestOk)
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold">
                        {(liveTestReport ? liveTestReport.ok : selectedScript.lastTestOk) ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                        )}
                        <span>
                          {liveTestReport
                            ? liveTestReport.ok
                              ? liveTestReport.summary
                              : 'خطا در اجرای کد پاین‌اسکریپت'
                            : selectedScript.lastTestSummary || 'نتیجه آخرین تست'}
                        </span>
                      </div>
                      {(liveTestReport?.error || (!liveTestReport && selectedScript.lastTestError)) && (
                        <p className="font-mono text-[11px] bg-black/20 p-2 rounded-lg break-words" dir="ltr">
                          {liveTestReport?.error || selectedScript.lastTestError}
                        </p>
                      )}
                      {liveTestReport?.ok && liveTestReport.imports.length > 0 && (
                        <p className="text-[11px] opacity-90">
                          کتابخانه‌های متصل‌شده:{' '}
                          <span className="font-mono">
                            {liveTestReport.imports.map((im) => `${im.path} (${im.alias})`).join(' , ')}
                          </span>
                        </p>
                      )}
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRunLiveTest(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <FlaskConical className="w-3.5 h-3.5" />
                        <span>تست و خطایابی فوری</span>
                      </button>

                      {onLoadScript && (
                        <button
                          type="button"
                          onClick={() => onLoadScript(draftCode, draftName)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/35 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>اجرا روی چارت زنده</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveScript()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-[#1A2438] text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>ذخیره</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveScript({ status: 'published', accessTier: 'free' })}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>انتشار رایگان</span>
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveScript({ status: 'published', accessTier: 'vip' })}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Crown className="w-3.5 h-3.5" />
                        <span>انتشار VIP</span>
                      </button>

                      {draftStatus === 'published' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSaveScript({ status: 'draft' })}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          title="برگشت به پیش‌نویس (عدم نمایش به کاربران)"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>پیش‌نویس</span>
                        </button>
                      )}

                      {confirmDeleteScriptId === selectedScript.id ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteScript(selectedScript.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>تأیید حذف</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteScriptId(selectedScript.id)}
                          className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          title="حذف اسکریپت"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        /* SUB-TAB: PINE SCRIPT LIBRARIES */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Library List */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B101D] overflow-hidden flex flex-col max-h-[600px]">
            <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0F1627] flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                کتابخانه‌های پاین‌اسکریپت ({libraries.length})
              </span>
              <button
                type="button"
                onClick={handleStartNewLibrary}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>کتابخانه جدید</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#182135]">
              {libraries.map((lib) => {
                const isSelected = !isCreatingLib && lib.id === selectedLibId;
                return (
                  <div
                    key={lib.id}
                    onClick={() => loadLibIntoEditor(lib)}
                    className={`px-3.5 py-3 transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-violet-500/12 border-r-2 border-violet-500'
                        : 'hover:bg-slate-50 dark:hover:bg-[#11192B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {lib.name}
                        </p>
                        <p className="text-[11px] font-mono text-violet-600 dark:text-violet-300 truncate" dir="ltr">
                          import {lib.importPath}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCopyImportSnippet(lib);
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-200 hover:bg-slate-800/50 transition-colors cursor-pointer"
                          title="کپی دستور import"
                        >
                          {copiedImportId === lib.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleLibraryEnabled(lib);
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                            lib.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-300'
                              : 'bg-slate-500/10 border-slate-500/30 text-slate-500'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          <span>{lib.enabled ? 'فعال' : 'خاموش'}</span>
                        </button>
                      </div>
                    </div>

                    {lib.exportedFunctions && lib.exportedFunctions.length > 0 && (
                      <div className="flex flex-wrap gap-1" dir="ltr">
                        {lib.exportedFunctions.slice(0, 8).map((fn) => (
                          <span
                            key={fn}
                            className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-[#131C30] border border-slate-200 dark:border-slate-700/80 text-[10px] font-mono text-cyan-700 dark:text-cyan-300"
                          >
                            {fn}()
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Library Editor */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B101D] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-violet-500" />
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  {isCreatingLib ? 'افزودن کتابخانه اوپن‌سورس جدید' : 'ویرایش کتابخانه پاین‌اسکریپت'}
                </h4>
              </div>
              <span className="text-[11px] text-emerald-600 dark:text-emerald-300 font-semibold">
                {detectedLibFunctions.length} تابع آماده (`export`) شناسایی شد
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  مسیر Import (شبیه تریدینگ‌ویو)
                </span>
                <input
                  type="text"
                  dir="ltr"
                  value={libImportPath}
                  onChange={(e) => setLibImportPath(e.target.value)}
                  placeholder="TradingView/ta/8 یا User/MyLib/1"
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  نام نمایشی کتابخانه
                </span>
                <input
                  type="text"
                  value={libName}
                  onChange={(e) => setLibName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </label>

              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  توضیحات کتابخانه
                </span>
                <input
                  type="text"
                  value={libDesc}
                  onChange={(e) => setLibDesc(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  کد کتابخانه (توابع `export fn(...) =&gt; ...`)
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  Pine v{libVersion}
                </span>
              </div>
              <textarea
                dir="ltr"
                spellCheck={false}
                value={libCode}
                onChange={(e) => setLibCode(e.target.value)}
                rows={13}
                className="w-full p-3 rounded-xl border border-slate-700 bg-[#060913] text-slate-100 font-mono text-[11.5px] leading-relaxed focus:outline-none focus:border-violet-500 resize-y"
              />
            </div>

            {detectedLibFunctions.length > 0 && (
              <div className="p-2.5 rounded-xl border border-violet-500/25 bg-violet-500/5 space-y-1">
                <p className="text-[10px] font-bold text-violet-600 dark:text-violet-300">
                  توابع قابل فراخوانی با دستور import از این کتابخانه:
                </p>
                <div className="flex flex-wrap gap-1.5" dir="ltr">
                  {detectedLibFunctions.map((fn) => (
                    <span
                      key={fn}
                      className="px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-[11px]"
                    >
                      {fn}()
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
              <button
                type="button"
                disabled={busy || !libImportPath.trim() || !libCode.trim()}
                onClick={() => void handleSaveLibrary()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{isCreatingLib ? 'ذخیره و فعال‌سازی کتابخانه' : 'ذخیره تغییرات کتابخانه'}</span>
              </button>

              {!isCreatingLib && selectedLibId && (
                confirmDeleteLibId === selectedLibId ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteLibrary(selectedLibId)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>تأیید حذف کتابخانه</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteLibId(selectedLibId)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-rose-500 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف کتابخانه</span>
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
