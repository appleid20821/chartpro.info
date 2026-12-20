import type { DebugLogEntry, DebugLogLevel } from '../types/access';

const MAX_CLIENT_ENTRIES = 400;
const clientEntries: DebugLogEntry[] = [];
const listeners = new Set<() => void>();
let clientCaptureEnabled = false;
let hooksInstalled = false;
let clientSeq = 0;

function redactClientText(text: string): string {
  if (!text) return '';
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(password|token|secret|api[_-]?key|authorization)\s*([:=]\s*["']?)([^"'\s,;}\]]+)/gi, '$1$2[REDACTED]');
}

function notifyListeners(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

function stringifyArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.message || String(arg);
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function pushClientEntry(level: DebugLogLevel, message: string, detail?: string, category?: string): void {
  if (!clientCaptureEnabled) return;
  const cleanMsg = redactClientText(message).slice(0, 1800);
  if (!cleanMsg.trim()) return;
  const cleanDetail = detail ? redactClientText(detail).slice(0, 5000) : undefined;
  clientEntries.push({
    id: `cli_${Date.now().toString(36)}_${++clientSeq}`,
    ts: Date.now(),
    source: 'client',
    level,
    category,
    message: cleanMsg,
    detail: cleanDetail,
  });
  if (clientEntries.length > MAX_CLIENT_ENTRIES) {
    clientEntries.splice(0, clientEntries.length - MAX_CLIENT_ENTRIES);
  }
  notifyListeners();
}

function ensureClientHooksInstalled(): void {
  if (hooksInstalled || typeof window === 'undefined') return;
  hooksInstalled = true;

  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  const origLog = console.log.bind(console);

  console.error = (...args: unknown[]) => {
    origError(...args);
    if (!clientCaptureEnabled) return;
    const errObj = args.find((a): a is Error => a instanceof Error);
    const msg = args.map(stringifyArg).join(' ');
    pushClientEntry('error', msg, errObj?.stack, 'console.error');
  };

  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    if (!clientCaptureEnabled) return;
    const msg = args.map(stringifyArg).join(' ');
    pushClientEntry('warn', msg, undefined, 'console.warn');
  };

  console.log = (...args: unknown[]) => {
    origLog(...args);
    if (!clientCaptureEnabled) return;
    const msg = args.map(stringifyArg).join(' ');
    pushClientEntry('info', msg, undefined, 'console.log');
  };

  window.addEventListener('error', (event) => {
    if (!clientCaptureEnabled) return;
    const msg = event.message || (event.error instanceof Error ? event.error.message : 'Uncaught Window Error');
    const detail =
      event.error instanceof Error && event.error.stack
        ? event.error.stack
        : event.filename
          ? `${event.filename}:${event.lineno}:${event.colno}`
          : undefined;
    pushClientEntry('error', msg, detail, 'window.error');
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (!clientCaptureEnabled) return;
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : stringifyArg(reason);
    const detail = reason instanceof Error ? reason.stack : undefined;
    pushClientEntry('error', `Unhandled Rejection: ${msg}`, detail, 'promise');
  });

  // Monitor failed browser fetch() requests when debug console is active
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const skip = urlStr.includes('/api/admin/debug');
    try {
      const res = await origFetch(input, init);
      if (clientCaptureEnabled && !skip && !res.ok) {
        const method = (init?.method || 'GET').toUpperCase();
        const safeUrl = urlStr.split('?')[0];
        pushClientEntry(
          res.status >= 500 ? 'error' : 'warn',
          `Fetch ${method} ${safeUrl} → HTTP ${res.status}`,
          `Status: ${res.status} ${res.statusText}\nURL: ${safeUrl}`,
          'fetch'
        );
      }
      return res;
    } catch (err) {
      if (clientCaptureEnabled && !skip) {
        const method = (init?.method || 'GET').toUpperCase();
        const safeUrl = urlStr.split('?')[0];
        const errMsg = err instanceof Error ? err.message : String(err);
        pushClientEntry(
          'error',
          `Fetch Network Error: ${method} ${safeUrl} (${errMsg})`,
          err instanceof Error ? err.stack : undefined,
          'fetch'
        );
      }
      throw err;
    }
  };
}

export function setClientDebugCaptureEnabled(enabled: boolean): void {
  if (enabled) {
    ensureClientHooksInstalled();
  }
  clientCaptureEnabled = Boolean(enabled);
  notifyListeners();
}

export function isClientDebugCaptureEnabled(): boolean {
  return clientCaptureEnabled;
}

export function getClientDebugEntries(): DebugLogEntry[] {
  return [...clientEntries];
}

export function clearClientDebugEntries(): void {
  clientEntries.length = 0;
  notifyListeners();
}

export function subscribeClientDebugEntries(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
