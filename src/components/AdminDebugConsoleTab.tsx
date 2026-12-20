import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FlaskConical,
  Globe,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  Power,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  apiAdminClearDebugLogs,
  apiAdminGetDebugState,
  apiAdminSendDebugTest,
  apiAdminToggleDebugConsole,
} from '../lib/accessApi';
import {
  clearClientDebugEntries,
  getClientDebugEntries,
  setClientDebugCaptureEnabled,
  subscribeClientDebugEntries,
} from '../lib/clientDebugBus';
import { auth } from '../lib/firebase';
import type { DebugLogEntry, DebugLogLevel, DebugLogSource } from '../types/access';

interface AdminDebugConsoleTabProps {
  onError?: (msg: string | null) => void;
  onNotice?: (msg: string | null) => void;
  onStatusChange?: (info: { enabled: boolean; errorCount: number }) => void;
}

const MAX_RENDER_SERVER_ENTRIES = 600;

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function getStoredWalletAddress(): string | undefined {
  try {
    const raw = window.localStorage.getItem('ethlab_wallet_address');
    return raw && raw.startsWith('0x') ? raw : undefined;
  } catch {
    return undefined;
  }
}

function formatEntryAsText(entry: DebugLogEntry): string {
  const time = new Date(entry.ts).toISOString();
  const cat = entry.category ? `[${entry.category}] ` : '';
  const base = `[${time}] [${entry.source.toUpperCase()}] [${entry.level.toUpperCase()}] ${cat}${entry.message}`;
  return entry.detail ? `${base}\n${entry.detail}` : base;
}

export function AdminDebugConsoleTab({
  onError,
  onNotice,
  onStatusChange,
}: AdminDebugConsoleTabProps) {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [wsState, setWsState] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');

  const [serverEntries, setServerEntries] = useState<DebugLogEntry[]>([]);
  const [clientEntries, setClientEntries] = useState<DebugLogEntry[]>(() => getClientDebugEntries());

  const [sourceFilter, setSourceFilter] = useState<'all' | DebugLogSource>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | DebugLogLevel>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [paused, setPaused] = useState(false);
  const [pausedSnapshot, setPausedSnapshot] = useState<DebugLogEntry[] | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const syncEnabled = useCallback((nextEnabled: boolean) => {
    setEnabled(nextEnabled);
    setClientDebugCaptureEnabled(nextEnabled);
  }, []);

  // Load initial state via REST as immediate bootstrap / fallback
  const refreshStateViaRest = useCallback(async () => {
    try {
      const state = await apiAdminGetDebugState();
      if (!mountedRef.current) return;
      syncEnabled(state.enabled);
      setServerEntries(state.entries);
    } catch (err) {
      if (!mountedRef.current) return;
      onError?.(err instanceof Error ? err.message : 'خطا در دریافت وضعیت کنسول دیباگ.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [onError, syncEnabled]);

  // Subscribe to browser-side captured logs
  useEffect(() => {
    setClientEntries(getClientDebugEntries());
    const unsub = subscribeClientDebugEntries(() => {
      setClientEntries(getClientDebugEntries());
    });
    return unsub;
  }, []);

  // Connect live WebSocket stream to /ws/admin-debug
  const connectWebSocket = useCallback(async () => {
    if (!mountedRef.current) return;

    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close error
      }
      wsRef.current = null;
    }

    setWsState('connecting');

    let idToken: string | undefined;
    try {
      if (auth.currentUser) {
        idToken = await auth.currentUser.getIdToken();
      }
    } catch {
      idToken = undefined;
    }
    const walletAddress = getStoredWalletAddress();

    if (!mountedRef.current) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/admin-debug`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      ws.send(
        JSON.stringify({
          type: 'auth',
          token: idToken,
          walletAddress,
        })
      );
    };

    ws.onmessage = (event) => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      let payload: {
        type?: string;
        enabled?: boolean;
        entries?: DebugLogEntry[];
        entry?: DebugLogEntry;
      };
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (payload.type === 'init') {
        setWsState('connected');
        setLoading(false);
        syncEnabled(Boolean(payload.enabled));
        if (Array.isArray(payload.entries)) {
          setServerEntries(payload.entries);
        }
      } else if (payload.type === 'status') {
        syncEnabled(Boolean(payload.enabled));
      } else if (payload.type === 'cleared') {
        setServerEntries([]);
      } else if (payload.type === 'entry' && payload.entry) {
        const incoming = payload.entry;
        setServerEntries((prev) => {
          if (prev.length > 0 && prev[prev.length - 1].id === incoming.id) return prev;
          const next = [...prev, incoming];
          return next.length > MAX_RENDER_SERVER_ENTRIES
            ? next.slice(next.length - MAX_RENDER_SERVER_ENTRIES)
            : next;
        });
      }
    };

    ws.onerror = () => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      setWsState('disconnected');
    };

    ws.onclose = (ev) => {
      if (!mountedRef.current || wsRef.current !== ws) return;
      setWsState('disconnected');
      // Do not spam reconnect if explicitly rejected for auth
      if (ev.code === 4003) {
        onError?.('دسترسی ادمین برای اتصال زنده کنسول دیباگ تأیید نشد.');
        return;
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          void connectWebSocket();
        }
      }, 3000);
    };
  }, [onError, syncEnabled]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStateViaRest();
    void connectWebSocket();
    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [connectWebSocket, refreshStateViaRest]);

  // Merge server + HTTP + browser client logs chronologically
  const liveMergedEntries = useMemo(() => {
    const merged = [...serverEntries, ...clientEntries];
    merged.sort((a, b) => a.ts - b.ts);
    return merged;
  }, [serverEntries, clientEntries]);

  const activeEntries = paused && pausedSnapshot ? pausedSnapshot : liveMergedEntries;

  const stats = useMemo(() => {
    let errors = 0;
    let warns = 0;
    let serverHttp = 0;
    let client = 0;
    for (const item of liveMergedEntries) {
      if (item.level === 'error') errors += 1;
      else if (item.level === 'warn') warns += 1;
      if (item.source === 'client') client += 1;
      else serverHttp += 1;
    }
    return {
      total: liveMergedEntries.length,
      errors,
      warns,
      serverHttp,
      client,
    };
  }, [liveMergedEntries]);

  useEffect(() => {
    onStatusChange?.({ enabled, errorCount: stats.errors });
  }, [enabled, stats.errors, onStatusChange]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeEntries.filter((entry) => {
      if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
      if (!q) return true;
      const hay = `${entry.message} ${entry.detail || ''} ${entry.category || ''} ${entry.source} ${entry.level}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeEntries, sourceFilter, levelFilter, searchQuery]);

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (!autoScroll || paused) return;
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filteredEntries.length, autoScroll, paused]);

  const handleToggleEnabled = async () => {
    setToggling(true);
    onError?.(null);
    onNotice?.(null);
    const targetState = !enabled;
    try {
      const next = await apiAdminToggleDebugConsole(targetState);
      syncEnabled(next.enabled);
      setServerEntries(next.entries);
      onNotice?.(
        next.enabled
          ? 'کنسول دیباگ زنده فعال شد. از این لحظه لاگ‌ها و ارورهای سرور، API و مرورگر ثبت می‌شوند.'
          : 'کنسول دیباگ غیرفعال شد و ثبت لاگ‌های جدید متوقف گردید.'
      );
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در تغییر وضعیت کنسول دیباگ.');
    } finally {
      setToggling(false);
    }
  };

  const handleClearAll = async () => {
    setClearing(true);
    onError?.(null);
    try {
      await apiAdminClearDebugLogs();
      clearClientDebugEntries();
      setServerEntries([]);
      setPausedSnapshot(null);
      setExpandedIds({});
      onNotice?.('تمام لاگ‌های سرور و مرورگر پاکسازی شدند.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در پاکسازی لاگ‌ها.');
    } finally {
      setClearing(false);
    }
  };

  const handleRunTest = async () => {
    if (!enabled) {
      onError?.('ابتدا کنسول دیباگ را فعال کنید تا لاگ تستی ثبت شود.');
      return;
    }
    setTesting(true);
    onError?.(null);
    try {
      await apiAdminSendDebugTest();
      console.warn('[Client Debug Test] نمونه هشدار مرورگر (Client Warning)');
      console.error(new Error('نمونه خطای مرورگر (Client Error) برای تست کنسول دیباگ'));
      onNotice?.('لاگ‌ها و ارورهای تستی سرور و مرورگر با موفقیت ارسال شدند.');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'خطا در اجرای تست لاگ.');
    } finally {
      setTesting(false);
    }
  };

  const handleTogglePause = () => {
    if (!paused) {
      setPausedSnapshot(liveMergedEntries);
      setPaused(true);
    } else {
      setPaused(false);
      setPausedSnapshot(null);
    }
  };

  const handleCopyAll = async () => {
    const text = filteredEntries.map(formatEntryAsText).join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      onError?.('امکان کپی در کلیپ‌بورد مرورگر وجود نداشت.');
    }
  };

  const handleCopyEntry = async (entry: DebugLogEntry) => {
    try {
      await navigator.clipboard.writeText(formatEntryAsText(entry));
      setCopiedId(entry.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === entry.id ? null : curr)), 1500);
    } catch {
      onError?.('خطا در کپی کردن خط لاگ.');
    }
  };

  const handleDownloadLogs = () => {
    const text = filteredEntries.map(formatEntryAsText).join('\n');
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `debug-console-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const wrapperClass = isFullscreen
    ? 'fixed inset-3 z-[70] flex flex-col gap-3 p-4 rounded-2xl border border-slate-700 bg-[#0B101C] text-slate-100 shadow-2xl overflow-hidden'
    : 'space-y-3';

  return (
    <div className={wrapperClass}>
      {/* Top Control Header */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0D1322] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              enabled
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-500'
                : 'bg-slate-500/10 border-slate-400/25 text-slate-400'
            }`}
          >
            <Bug className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                کنسول دیباگ و مانیتورینگ زنده (Live Debug Console)
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                  enabled
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-300'
                    : 'bg-slate-500/10 border-slate-500/25 text-slate-500 dark:text-slate-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    enabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                {enabled ? 'فعال (در حال ضبط زنده)' : 'غیرفعال'}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  wsState === 'connected'
                    ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-300'
                    : wsState === 'connecting'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                }`}
              >
                {wsState === 'connected' ? (
                  <Wifi className="w-3 h-3" />
                ) : (
                  <WifiOff className="w-3 h-3" />
                )}
                {wsState === 'connected'
                  ? 'جریان زنده متصل'
                  : wsState === 'connecting'
                    ? 'در حال اتصال زنده...'
                    : 'قطع ارتباط زنده'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              مشاهده زنده خطاها، هشدارها و لاگ‌های سرور (Node.js)، درخواست‌های API و ارورهای مرورگر با قابلیت فعال/غیرفعال‌سازی فوری و سانسور خودکار اطلاعات محرمانه.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={toggling || loading}
            onClick={() => void handleToggleEnabled()}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
              enabled
                ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
            }`}
          >
            {toggling ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Power className="w-4 h-4" />
            )}
            <span>{enabled ? 'غیرفعال کردن دیباگ' : 'فعال کردن دیباگ زنده'}</span>
          </button>

          <button
            type="button"
            disabled={!enabled || testing}
            onClick={() => void handleRunTest()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45"
            title="ارسال نمونه لاگ و خطا برای تست عملکرد زنده"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
            <span>تست لاگ و ارور</span>
          </button>

          {wsState === 'disconnected' && (
            <button
              type="button"
              onClick={() => void connectWebSocket()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>اتصال مجدد</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-[#1A2438] text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            title={isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Disabled Notice Banner */}
      {!loading && !enabled && (
        <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-700 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
            <span>
              کنسول دیباگ در حال حاضر <strong>غیرفعال</strong> است. برای جلوگیری از مصرف منابع، تا زمانی که آن را روشن نکنید لاگ جدیدی ضبط نمی‌شود.
            </span>
          </div>
          <button
            type="button"
            disabled={toggling}
            onClick={() => void handleToggleEnabled()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Power className="w-3.5 h-3.5" />
            <span>روشن کردن کنسول دیباگ</span>
          </button>
        </div>
      )}

      {/* Quick Stats Cards (Clickable filters) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <button
          type="button"
          onClick={() => {
            setSourceFilter('all');
            setLevelFilter('all');
          }}
          className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
            sourceFilter === 'all' && levelFilter === 'all'
              ? 'border-blue-500/50 bg-blue-500/10'
              : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1322] hover:border-slate-400/40'
          }`}
        >
          <p className="text-[10px] text-slate-500 dark:text-slate-400">کل لاگ‌ها</p>
          <p className="text-base font-bold font-mono-num text-slate-900 dark:text-white">{stats.total}</p>
        </button>

        <button
          type="button"
          onClick={() => setLevelFilter((prev) => (prev === 'error' ? 'all' : 'error'))}
          className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
            levelFilter === 'error'
              ? 'border-rose-500 bg-rose-500/15'
              : 'border-rose-500/25 bg-rose-500/5 hover:border-rose-500/50'
          }`}
        >
          <p className="text-[10px] text-rose-600 dark:text-rose-400">ارورها (Error)</p>
          <p className="text-base font-bold font-mono-num text-rose-600 dark:text-rose-300">{stats.errors}</p>
        </button>

        <button
          type="button"
          onClick={() => setLevelFilter((prev) => (prev === 'warn' ? 'all' : 'warn'))}
          className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
            levelFilter === 'warn'
              ? 'border-amber-500 bg-amber-500/15'
              : 'border-amber-500/25 bg-amber-500/5 hover:border-amber-500/50'
          }`}
        >
          <p className="text-[10px] text-amber-600 dark:text-amber-400">هشدارها (Warn)</p>
          <p className="text-base font-bold font-mono-num text-amber-600 dark:text-amber-300">{stats.warns}</p>
        </button>

        <button
          type="button"
          onClick={() => setSourceFilter((prev) => (prev === 'server' ? 'all' : 'server'))}
          className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
            sourceFilter === 'server' || sourceFilter === 'http'
              ? 'border-cyan-500 bg-cyan-500/15'
              : 'border-cyan-500/25 bg-cyan-500/5 hover:border-cyan-500/50'
          }`}
        >
          <p className="text-[10px] text-cyan-600 dark:text-cyan-400">سرور و API</p>
          <p className="text-base font-bold font-mono-num text-cyan-700 dark:text-cyan-300">{stats.serverHttp}</p>
        </button>

        <button
          type="button"
          onClick={() => setSourceFilter((prev) => (prev === 'client' ? 'all' : 'client'))}
          className={`text-right px-3 py-2 rounded-xl border transition-colors cursor-pointer col-span-2 sm:col-span-1 ${
            sourceFilter === 'client'
              ? 'border-violet-500 bg-violet-500/15'
              : 'border-violet-500/25 bg-violet-500/5 hover:border-violet-500/50'
          }`}
        >
          <p className="text-[10px] text-violet-600 dark:text-violet-400">مرورگر (Client)</p>
          <p className="text-base font-bold font-mono-num text-violet-700 dark:text-violet-300">{stats.client}</p>
        </button>
      </div>

      {/* Filter & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D1322]">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          {/* Source Selector */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-100/80 dark:bg-[#090E1A] p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: 'همه منابع' },
                { id: 'server', label: 'سرور' },
                { id: 'http', label: 'API' },
                { id: 'client', label: 'مرورگر' },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSourceFilter(src.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  sourceFilter === src.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          {/* Level Selector */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-100/80 dark:bg-[#090E1A] p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: 'همه سطوح' },
                { id: 'error', label: 'ارور' },
                { id: 'warn', label: 'هشدار' },
                { id: 'info', label: 'لاگ عادی' },
              ] as const
            ).map((lvl) => (
              <button
                key={lvl.id}
                type="button"
                onClick={() => setLevelFilter(lvl.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  levelFilter === lvl.id
                    ? lvl.id === 'error'
                      ? 'bg-rose-600 text-white'
                      : lvl.id === 'warn'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-700 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lvl.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در پیام یا خطا..."
              className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#090E1A] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePause}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
              paused
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
            title={paused ? 'ادامه نمایش زنده' : 'توقف موقت نمایش (پوز)'}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{paused ? 'ادامه زنده' : 'توقف نمایش'}</span>
          </button>

          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
              autoScroll
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#172033]'
            }`}
          >
            <span>اسکرول خودکار: {autoScroll ? 'روشن' : 'خاموش'}</span>
          </button>

          <button
            type="button"
            disabled={filteredEntries.length === 0}
            onClick={() => void handleCopyAll()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] transition-colors cursor-pointer disabled:opacity-45"
          >
            {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedAll ? 'کپی شد' : 'کپی'}</span>
          </button>

          <button
            type="button"
            disabled={filteredEntries.length === 0}
            onClick={handleDownloadLogs}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#172033] transition-colors cursor-pointer disabled:opacity-45"
          >
            <Download className="w-3.5 h-3.5" />
            <span>دانلود</span>
          </button>

          <button
            type="button"
            disabled={clearing || liveMergedEntries.length === 0}
            onClick={() => void handleClearAll()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-45"
          >
            {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>پاک کردن</span>
          </button>
        </div>
      </div>

      {/* Live Terminal Output Stream */}
      <div
        className={`rounded-xl border border-slate-800 bg-[#060913] text-slate-200 overflow-hidden flex flex-col ${
          isFullscreen ? 'flex-1 min-h-0' : 'h-[430px]'
        }`}
      >
        <div className="px-3.5 py-2 border-b border-slate-800/90 bg-[#0B1120] flex items-center justify-between text-[11px] text-slate-400 shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-slate-300 font-semibold">LIVE OUTPUT</span>
            <span>•</span>
            <span>
              نمایش {filteredEntries.length} از {activeEntries.length} رکورد
            </span>
            {paused && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold text-[10px]">
                نمایش متوقف شده (Paused)
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-500">
            برای مشاهده جزئیات خطا (Stack Trace) روی ردیف کلیک کنید
          </span>
        </div>

        <div
          ref={logContainerRef}
          dir="ltr"
          className="flex-1 overflow-y-auto p-2 space-y-1 font-mono text-[11.5px] leading-relaxed"
        >
          {loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-slate-400 text-xs" dir="rtl">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>در حال بارگذاری کنسول دیباگ...</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500 text-xs p-6 text-center" dir="rtl">
              <Bug className="w-7 h-7 opacity-40" />
              <p>
                {enabled
                  ? 'هنوز لاگ یا خطایی مطابق فیلتر انتخابی ثبت نشده است. با دکمه «تست لاگ و ارور» می‌توانید عملکرد زنده را بررسی کنید.'
                  : 'کنسول دیباگ خاموش است و لاگی برای نمایش وجود ندارد. برای شروع ضبط زنده، دکمه فعال‌سازی را بزنید.'}
              </p>
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const hasDetail = Boolean(entry.detail);
              const isExpanded = Boolean(expandedIds[entry.id]);

              const rowBorder =
                entry.level === 'error'
                  ? 'border-rose-500/35 bg-rose-950/25 hover:bg-rose-950/35'
                  : entry.level === 'warn'
                    ? 'border-amber-500/30 bg-amber-950/20 hover:bg-amber-950/30'
                    : 'border-slate-800/80 bg-[#0A101F]/70 hover:bg-[#10182B]';

              const levelBadge =
                entry.level === 'error'
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : entry.level === 'warn'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-sky-500/15 text-sky-300 border-sky-500/30';

              const sourceBadge =
                entry.source === 'server'
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  : entry.source === 'http'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-violet-500/15 text-violet-300 border-violet-500/30';

              return (
                <div
                  key={entry.id}
                  className={`rounded-lg border transition-colors ${rowBorder}`}
                >
                  <div
                    onClick={() => {
                      if (hasDetail) toggleExpand(entry.id);
                    }}
                    className={`px-2.5 py-1.5 flex items-start gap-2 ${
                      hasDetail ? 'cursor-pointer' : ''
                    }`}
                  >
                    <span className="mt-0.5 text-slate-500 shrink-0 w-3.5 flex items-center justify-center">
                      {hasDetail ? (
                        isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-300" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )
                      ) : entry.level === 'error' ? (
                        <AlertCircle className="w-3 h-3 text-rose-400" />
                      ) : entry.level === 'warn' ? (
                        <AlertTriangle className="w-3 h-3 text-amber-400" />
                      ) : (
                        <Info className="w-3 h-3 text-sky-400/70" />
                      )}
                    </span>

                    <span className="text-slate-500 shrink-0 select-none">
                      {formatLogTime(entry.ts)}
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[9.5px] font-bold uppercase shrink-0 ${sourceBadge}`}
                    >
                      {entry.source === 'server' ? (
                        <Server className="w-2.5 h-2.5" />
                      ) : entry.source === 'http' ? (
                        <Globe className="w-2.5 h-2.5" />
                      ) : (
                        <Monitor className="w-2.5 h-2.5" />
                      )}
                      {entry.source}
                    </span>

                    <span
                      className={`px-1.5 py-0.2 rounded border text-[9.5px] font-bold uppercase shrink-0 ${levelBadge}`}
                    >
                      {entry.level}
                    </span>

                    {entry.category && (
                      <span className="px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-400 text-[9.5px] shrink-0">
                        {entry.category}
                      </span>
                    )}

                    <span
                      className={`flex-1 break-words whitespace-pre-wrap ${
                        entry.level === 'error'
                          ? 'text-rose-200'
                          : entry.level === 'warn'
                            ? 'text-amber-200'
                            : 'text-slate-200'
                      }`}
                    >
                      {entry.message}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyEntry(entry);
                      }}
                      className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
                      title="Copy log entry"
                    >
                      {copiedId === entry.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>

                  {hasDetail && isExpanded && (
                    <pre className="mx-3 mb-2 p-2.5 rounded-lg bg-[#04060D] border border-slate-800/90 text-[10.5px] text-rose-200/90 overflow-x-auto whitespace-pre-wrap break-words">
                      {entry.detail}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
