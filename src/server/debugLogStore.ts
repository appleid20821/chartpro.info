import fs from 'node:fs';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import path from 'node:path';
import util from 'node:util';
import type { Express, NextFunction, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { DebugLogEntry, DebugLogLevel, DebugLogSource } from '../types/access.ts';
import type { AccessControlHandle } from './accessControl.ts';

const MAX_BUFFER_ENTRIES = 600;
const MAX_MESSAGE_LEN = 2000;
const MAX_DETAIL_LEN = 6000;

let debugEnabled = false;
let configFilePath = path.resolve(process.cwd(), '.cache', 'debug-console.json');
let seqCounter = 0;
const logBuffer: DebugLogEntry[] = [];
const activeAdminSockets = new Set<WebSocket>();
let hooksInstalled = false;

function redactSensitive(text: string): string {
  if (!text) return '';
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie)\s*([:=]\s*["']?)([^"'\s,;}\]]+)/gi, '$1$2[REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]');
}

function saveConfig(): void {
  try {
    const dir = path.dirname(configFilePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${configFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ enabled: debugEnabled, updatedAtMs: Date.now() }, null, 2), 'utf8');
    fs.renameSync(tmp, configFilePath);
  } catch {
    // ignore disk errors
  }
}

function loadConfig(cacheDir: string): void {
  const resolvedCache = path.resolve(cacheDir);
  const candidate = path.resolve(resolvedCache, 'debug-console.json');
  if (candidate.startsWith(resolvedCache + path.sep)) {
    configFilePath = candidate;
  }
  try {
    if (fs.existsSync(configFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(configFilePath, 'utf8')) as { enabled?: unknown };
      debugEnabled = parsed.enabled === true;
    }
  } catch {
    debugEnabled = false;
  }
}

function broadcastJson(payload: Record<string, unknown>): void {
  if (activeAdminSockets.size === 0) return;
  const raw = JSON.stringify(payload);
  for (const ws of activeAdminSockets) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(raw);
      } catch {
        // ignore closed socket
      }
    }
  }
}

export function isDebugConsoleEnabled(): boolean {
  return debugEnabled;
}

export function setDebugConsoleEnabled(next: boolean): boolean {
  const changed = debugEnabled !== next;
  debugEnabled = Boolean(next);
  saveConfig();
  if (changed) {
    if (debugEnabled) {
      pushDebugEntry('server', 'info', 'کنسول دیباگ زنده فعال شد.', undefined, 'debug');
    }
    broadcastJson({ type: 'status', enabled: debugEnabled });
  }
  return debugEnabled;
}

export function clearDebugLogs(): void {
  logBuffer.length = 0;
  broadcastJson({ type: 'cleared' });
}

export function getDebugLogs(): DebugLogEntry[] {
  return [...logBuffer];
}

export function pushDebugEntry(
  source: DebugLogSource,
  level: DebugLogLevel,
  rawMessage: string,
  rawDetail?: string,
  category?: string
): void {
  if (!debugEnabled) return;
  const message = redactSensitive(String(rawMessage || '')).slice(0, MAX_MESSAGE_LEN);
  if (!message.trim()) return;
  const detail = rawDetail ? redactSensitive(String(rawDetail)).slice(0, MAX_DETAIL_LEN) : undefined;
  const entry: DebugLogEntry = {
    id: `srv_${Date.now().toString(36)}_${++seqCounter}`,
    ts: Date.now(),
    source,
    level,
    category,
    message,
    detail,
  };
  logBuffer.push(entry);
  if (logBuffer.length > MAX_BUFFER_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_BUFFER_ENTRIES);
  }
  broadcastJson({ type: 'entry', entry });
}

function formatConsoleArgs(args: unknown[]): { message: string; detail?: string } {
  const errObj = args.find((a): a is Error => a instanceof Error);
  const formatted = util.format(...args);
  if (errObj?.stack) {
    return {
      message: formatted.split('\n')[0] || errObj.message || 'Server Error',
      detail: errObj.stack,
    };
  }
  const lines = formatted.split('\n');
  if (lines.length > 1) {
    return {
      message: lines[0],
      detail: formatted,
    };
  }
  return { message: formatted };
}

function installProcessAndConsoleHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  const origLog = console.log.bind(console);
  const origInfo = console.info.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.log = (...args: unknown[]) => {
    origLog(...args);
    if (debugEnabled) {
      const { message, detail } = formatConsoleArgs(args);
      pushDebugEntry('server', 'info', message, detail, 'console');
    }
  };

  console.info = (...args: unknown[]) => {
    origInfo(...args);
    if (debugEnabled) {
      const { message, detail } = formatConsoleArgs(args);
      pushDebugEntry('server', 'info', message, detail, 'console');
    }
  };

  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    if (debugEnabled) {
      const { message, detail } = formatConsoleArgs(args);
      pushDebugEntry('server', 'warn', message, detail, 'console');
    }
  };

  console.error = (...args: unknown[]) => {
    origError(...args);
    if (debugEnabled) {
      const { message, detail } = formatConsoleArgs(args);
      pushDebugEntry('server', 'error', message, detail, 'console');
    }
  };

  process.on('uncaughtExceptionMonitor', (err: Error) => {
    if (debugEnabled) {
      pushDebugEntry(
        'server',
        'error',
        `Uncaught Exception: ${err?.message || String(err)}`,
        err?.stack,
        'process'
      );
    }
  });

  process.on('unhandledRejection', (reason: unknown) => {
    if (debugEnabled) {
      const err = reason instanceof Error ? reason : null;
      pushDebugEntry(
        'server',
        'error',
        `Unhandled Promise Rejection: ${err ? err.message : String(reason)}`,
        err?.stack,
        'process'
      );
    }
  });
}

export function createDebugHttpMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!debugEnabled) {
      next();
      return;
    }
    const reqPath = req.path || '';
    // Skip debug endpoints themselves and noisy market stream polling
    if (!reqPath.startsWith('/api/') || reqPath.startsWith('/api/admin/debug')) {
      next();
      return;
    }
    const startedAt = Date.now();
    res.on('finish', () => {
      if (!debugEnabled) return;
      const ms = Date.now() - startedAt;
      const status = res.statusCode;
      const level: DebugLogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      pushDebugEntry(
        'http',
        level,
        `${req.method} ${reqPath} → ${status} (${ms}ms)`,
        status >= 400 ? `Method: ${req.method}\nPath: ${reqPath}\nStatus: ${status}\nDuration: ${ms}ms` : undefined,
        String(status)
      );
    });
    next();
  };
}

export function registerDebugConsole(
  app: Express,
  httpServer: HttpServer,
  cacheDir: string,
  accessControl: AccessControlHandle
): void {
  loadConfig(cacheDir);
  installProcessAndConsoleHooks();

  const requireAdminCheck = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const walletHeader =
      typeof req.headers['x-wallet-address'] === 'string' ? req.headers['x-wallet-address'].trim() : undefined;
    const auth = await accessControl.resolveRequestChatAuth(
      { headers: req.headers },
      bearer,
      walletHeader
    );
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیر سایت به کنسول دیباگ دسترسی دارد.' });
      return;
    }
    next();
  };

  // REST routes (all strictly admin-only)
  app.get(
    '/api/admin/debug/state',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        enabled: debugEnabled,
        entries: getDebugLogs(),
      });
    }
  );

  app.post(
    '/api/admin/debug/toggle',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = req.body as { enabled?: unknown };
      if (typeof body?.enabled !== 'boolean') {
        res.status(400).json({ error: 'مقدار enabled باید true یا false باشد.' });
        return;
      }
      const nextState = setDebugConsoleEnabled(body.enabled);
      res.json({
        ok: true,
        enabled: nextState,
        entries: getDebugLogs(),
      });
    }
  );

  app.post(
    '/api/admin/debug/clear',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (_req: Request, res: Response) => {
      clearDebugLogs();
      res.json({ ok: true, enabled: debugEnabled, entries: [] });
    }
  );

  app.post(
    '/api/admin/debug/test',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (_req: Request, res: Response) => {
      if (!debugEnabled) {
        res.status(400).json({ error: 'ابتدا کنسول دیباگ را فعال کنید.' });
        return;
      }
      pushDebugEntry('server', 'info', 'تست زنده لاگ سرور (Info) با موفقیت ثبت شد.', undefined, 'test');
      pushDebugEntry('server', 'warn', 'تست هشدار سرور (Warning) — نمونه پیام هشدار.', undefined, 'test');
      pushDebugEntry(
        'server',
        'error',
        'تست ارور سرور (Error) — نمونه خطا برای بررسی نمایش زنده کنسول دیباگ.',
        'SimulatedDebugError: Sample stack trace\n  at DebugConsoleTest (server.ts)',
        'test'
      );
      res.json({ ok: true });
    }
  );

  // Admin-only WebSocket live log stream at /ws/admin-debug
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== '/ws/admin-debug') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    let authed = false;
    let alive = true;

    const authTimeout = setTimeout(() => {
      if (!authed && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Auth timeout');
      }
    }, 10_000);

    const pingInterval = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 25_000);

    ws.on('pong', () => {
      alive = true;
    });

    ws.on('message', async (raw) => {
      let msg: { type?: string; token?: string; walletAddress?: string; enabled?: unknown };
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 16_384) return;
        msg = JSON.parse(text);
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        clearTimeout(authTimeout);
        const auth = await accessControl.resolveRequestChatAuth(
          { headers: req.headers },
          typeof msg.token === 'string' ? msg.token : undefined,
          typeof msg.walletAddress === 'string' ? msg.walletAddress : undefined
        );
        if (!auth.authenticated || !auth.isAdmin) {
          ws.close(4003, 'Admin required');
          return;
        }
        authed = true;
        activeAdminSockets.add(ws);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'init',
              enabled: debugEnabled,
              entries: getDebugLogs(),
            })
          );
        }
        return;
      }

      if (!authed) return;

      if (msg.type === 'set_enabled' && typeof msg.enabled === 'boolean') {
        setDebugConsoleEnabled(msg.enabled);
      } else if (msg.type === 'clear') {
        clearDebugLogs();
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      clearInterval(pingInterval);
      activeAdminSockets.delete(ws);
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      clearInterval(pingInterval);
      activeAdminSockets.delete(ws);
    });
  });
}
