import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Express, type Request, type Response } from 'express';
import { verifyMutationCsrf } from './accountStore.ts';

export interface MasterBackupAuthBridge {
  resolveRequestChatAuth: (
    req: { headers: Record<string, string | string[] | undefined> },
    optionalBearerToken?: string,
    optionalWalletAddress?: string
  ) => Promise<{
    authenticated: boolean;
    email: string;
    displayName: string;
    isAdmin: boolean;
    isOwnerAdmin: boolean;
    hasPremium: boolean;
  }>;
}

export interface ServerMasterWorkspaceBackup {
  id: string;
  version: 1;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeTabId: string;
  nextOrder: number;
  globalAppearance: Record<string, unknown>;
  tabs: unknown[];
  storageEntries: Record<string, string>;
  summary: {
    tabsCount: number;
    drawingsCount: number;
    alertsCount: number;
    scriptsCount: number;
    openWindowsCount: number;
  };
}

const SAFE_BACKUP_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const MAX_BACKUPS_PER_USER = 20;
const MAX_TABS_PER_BACKUP = 60;
const MAX_STORAGE_ENTRIES = 1200;
const MAX_BACKUP_BYTES = 12 * 1024 * 1024; // 12 MB per single backup (supports full 16-chart multi-tab workspaces)
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EXCLUDED_STORAGE_KEYS = new Set([
  'ethlab_master_backups_v1',
  'ethlab_master_backups_owner_v1',
  'ethlab_wallet_address',
  'ethlab_wallet_token',
  'ethlab_wallet_signature',
  'ethlab_session_token',
]);

function ownerHashOf(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24);
}

function checkMutationCsrf(req: Request, hasBearer: boolean): boolean {
  if (hasBearer) return true;
  if (req.headers['x-requested-with'] === 'ETHLab') return true;
  return verifyMutationCsrf(req);
}

function isAllowedBackupStorageKey(key: string): boolean {
  if (!key || key.length > 200) return false;
  if (FORBIDDEN_KEYS.has(key)) return false;
  if (!key.startsWith('ethlab_')) return false;
  if (EXCLUDED_STORAGE_KEYS.has(key)) return false;
  if (key.startsWith('ethlab_wallet_session') || key.startsWith('ethlab_auth_')) return false;
  return true;
}

function clampNonNegInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function sanitizeBackupPayload(
  raw: unknown,
  enforcedId: string
): ServerMasterWorkspaceBackup | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.tabs) || obj.tabs.length === 0 || obj.tabs.length > MAX_TABS_PER_BACKUP) {
    return null;
  }
  if (!obj.storageEntries || typeof obj.storageEntries !== 'object' || Array.isArray(obj.storageEntries)) {
    return null;
  }

  const now = Date.now();
  const rawName = typeof obj.name === 'string' ? obj.name.replace(/[\r\n\t\0]+/g, ' ').trim() : '';
  const name = (rawName || 'بکاپ کامل').slice(0, 60);

  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt > 0
      ? Math.floor(obj.createdAt)
      : now;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
      ? Math.floor(obj.updatedAt)
      : now;

  const activeTabId =
    typeof obj.activeTabId === 'string' && obj.activeTabId.trim()
      ? obj.activeTabId.trim().slice(0, 120)
      : '';
  const nextOrder = Math.max(
    obj.tabs.length + 1,
    clampNonNegInt(obj.nextOrder, obj.tabs.length + 1)
  );

  const globalAppearance =
    obj.globalAppearance &&
    typeof obj.globalAppearance === 'object' &&
    !Array.isArray(obj.globalAppearance)
      ? (obj.globalAppearance as Record<string, unknown>)
      : { themeId: 'midnight', layoutId: 'split_left' };

  const cleanStorageEntries: Record<string, string> = Object.create(null);
  let entriesCount = 0;
  for (const [k, v] of Object.entries(obj.storageEntries as Record<string, unknown>)) {
    if (entriesCount >= MAX_STORAGE_ENTRIES) break;
    if (!isAllowedBackupStorageKey(k) || typeof v !== 'string') continue;
    cleanStorageEntries[k] = v;
    entriesCount++;
  }

  const rawSummary =
    obj.summary && typeof obj.summary === 'object' && !Array.isArray(obj.summary)
      ? (obj.summary as Record<string, unknown>)
      : {};

  const summary = {
    tabsCount: clampNonNegInt(rawSummary.tabsCount, obj.tabs.length) || obj.tabs.length,
    drawingsCount: clampNonNegInt(rawSummary.drawingsCount, 0),
    alertsCount: clampNonNegInt(rawSummary.alertsCount, 0),
    scriptsCount: clampNonNegInt(rawSummary.scriptsCount, 0),
    openWindowsCount: clampNonNegInt(rawSummary.openWindowsCount, 0),
  };

  return {
    id: enforcedId,
    version: 1,
    name,
    createdAt,
    updatedAt,
    activeTabId,
    nextOrder,
    globalAppearance,
    tabs: obj.tabs,
    storageEntries: { ...cleanStorageEntries },
    summary,
  };
}

export function registerMasterBackupRoutes(
  app: Express,
  cacheDir: string,
  accessControl: MasterBackupAuthBridge
): void {
  const masterBackupsRoot = path.resolve(cacheDir, 'master-backups');
  if (!fs.existsSync(masterBackupsRoot)) {
    fs.mkdirSync(masterBackupsRoot, { recursive: true });
  }

  function resolveUserDir(email: string): string {
    const hash = ownerHashOf(email);
    const dir = path.resolve(masterBackupsRoot, hash);
    if (!dir.startsWith(masterBackupsRoot + path.sep)) {
      throw new Error('مسیر کاربر نامعتبر است.');
    }
    return dir;
  }

  function resolveBackupPath(email: string, backupId: string): string {
    if (!SAFE_BACKUP_ID_RE.test(backupId)) {
      throw new Error('شناسه بکاپ نامعتبر است.');
    }
    const userDir = resolveUserDir(email);
    const filePath = path.resolve(userDir, `${backupId}.json`);
    if (!filePath.startsWith(userDir + path.sep)) {
      throw new Error('مسیر فایل بکاپ نامعتبر است.');
    }
    return filePath;
  }

  function listUserBackups(email: string): ServerMasterWorkspaceBackup[] {
    const userDir = resolveUserDir(email);
    if (!fs.existsSync(userDir)) return [];
    const entries = fs.readdirSync(userDir);
    const list: ServerMasterWorkspaceBackup[] = [];
    for (const fname of entries) {
      if (!fname.endsWith('.json')) continue;
      const id = fname.slice(0, -'.json'.length);
      if (!SAFE_BACKUP_ID_RE.test(id)) continue;
      try {
        const filePath = path.resolve(userDir, fname);
        if (!filePath.startsWith(userDir + path.sep)) continue;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const sanitized = sanitizeBackupPayload(parsed, id);
        if (sanitized) list.push(sanitized);
      } catch {
        // skip corrupted file
      }
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_BACKUPS_PER_USER);
  }

  function writeBackupAtomic(filePath: string, data: ServerMasterWorkspaceBackup): void {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(data);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_BACKUP_BYTES) {
      throw new Error('حجم این بکاپ بیش از حد مجاز (۱۲ مگابایت) است.');
    }
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  function enforceMaxBackupsPerUser(email: string): void {
    const userDir = resolveUserDir(email);
    if (!fs.existsSync(userDir)) return;
    const files = fs
      .readdirSync(userDir)
      .filter((f) => f.endsWith('.json') && SAFE_BACKUP_ID_RE.test(f.slice(0, -5)));
    if (files.length <= MAX_BACKUPS_PER_USER) return;

    const withTimes: Array<{ fname: string; updatedAt: number }> = [];
    for (const fname of files) {
      const filePath = path.resolve(userDir, fname);
      if (!filePath.startsWith(userDir + path.sep)) continue;
      let updatedAt = 0;
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { updatedAt?: number };
        updatedAt = typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : fs.statSync(filePath).mtimeMs;
      } catch {
        try {
          updatedAt = fs.statSync(filePath).mtimeMs;
        } catch {
          updatedAt = 0;
        }
      }
      withTimes.push({ fname, updatedAt });
    }
    withTimes.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const old of withTimes.slice(MAX_BACKUPS_PER_USER)) {
      const target = path.resolve(userDir, old.fname);
      if (!target.startsWith(userDir + path.sep)) continue;
      try {
        fs.unlinkSync(target);
      } catch {
        // ignore unlink errors
      }
    }
  }

  app.get('/api/workspace/master-backups', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated || !auth.email) {
        res.json({ ok: true, authenticated: false, email: null, backups: [] });
        return;
      }
      const backups = listUserBackups(auth.email);
      res.json({
        ok: true,
        authenticated: true,
        email: auth.email,
        backups,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در بازیابی بکاپ‌های ذخیره کلی از سرور.' });
    }
  });

  app.put(
    '/api/workspace/master-backups/:id',
    express.json({ limit: '12mb' }),
    async (req: Request, res: Response) => {
      try {
        const hasBearer =
          typeof req.headers.authorization === 'string' &&
          req.headers.authorization.startsWith('Bearer ');
        if (!checkMutationCsrf(req, hasBearer)) {
          res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
          return;
        }
        const auth = await accessControl.resolveRequestChatAuth(req);
        if (!auth.authenticated || !auth.email) {
          res.status(401).json({ ok: false, error: 'برای ذخیره روی سرور ابتدا وارد حساب کاربری شوید.' });
          return;
        }

        const backupId = String(req.params.id || '').trim();
        if (!SAFE_BACKUP_ID_RE.test(backupId)) {
          res.status(400).json({ ok: false, error: 'شناسه بکاپ معتبر نیست.' });
          return;
        }

        const sanitized = sanitizeBackupPayload(req.body, backupId);
        if (!sanitized) {
          res.status(400).json({ ok: false, error: 'ساختار داده بکاپ معتبر نیست.' });
          return;
        }

        const filePath = resolveBackupPath(auth.email, backupId);
        writeBackupAtomic(filePath, sanitized);
        enforceMaxBackupsPerUser(auth.email);

        res.json({ ok: true, backup: sanitized });
      } catch (err) {
        const msg =
          err instanceof Error && err.message.includes('حجم')
            ? err.message
            : 'خطا در ذخیره بکاپ کلی روی سرور.';
        res.status(500).json({ ok: false, error: msg });
      }
    }
  );

  app.patch(
    '/api/workspace/master-backups/:id',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      try {
        const hasBearer =
          typeof req.headers.authorization === 'string' &&
          req.headers.authorization.startsWith('Bearer ');
        if (!checkMutationCsrf(req, hasBearer)) {
          res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
          return;
        }
        const auth = await accessControl.resolveRequestChatAuth(req);
        if (!auth.authenticated || !auth.email) {
          res.status(401).json({ ok: false, error: 'برای تغییر نام بکاپ باید وارد حساب کاربری شوید.' });
          return;
        }

        const backupId = String(req.params.id || '').trim();
        if (!SAFE_BACKUP_ID_RE.test(backupId)) {
          res.status(400).json({ ok: false, error: 'شناسه بکاپ معتبر نیست.' });
          return;
        }

        const body = (req.body || {}) as { name?: unknown };
        const nextName =
          typeof body.name === 'string' ? body.name.replace(/[\r\n\t\0]+/g, ' ').trim().slice(0, 60) : '';
        if (!nextName) {
          res.status(400).json({ ok: false, error: 'نام جدید معتبر نیست.' });
          return;
        }

        const filePath = resolveBackupPath(auth.email, backupId);
        if (!fs.existsSync(filePath)) {
          res.status(404).json({ ok: false, error: 'بکاپ مورد نظر روی سرور پیدا نشد.' });
          return;
        }

        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const existing = sanitizeBackupPayload(parsed, backupId);
        if (!existing) {
          res.status(404).json({ ok: false, error: 'بکاپ مورد نظر قابل خواندن نیست.' });
          return;
        }

        existing.name = nextName;
        existing.updatedAt = Date.now();
        writeBackupAtomic(filePath, existing);
        res.json({ ok: true, id: backupId, name: existing.name, updatedAt: existing.updatedAt });
      } catch {
        res.status(500).json({ ok: false, error: 'خطا در تغییر نام بکاپ روی سرور.' });
      }
    }
  );

  app.delete('/api/workspace/master-backups/:id', async (req: Request, res: Response) => {
    try {
      const hasBearer =
        typeof req.headers.authorization === 'string' &&
        req.headers.authorization.startsWith('Bearer ');
      if (!checkMutationCsrf(req, hasBearer)) {
        res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }
      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated || !auth.email) {
        res.status(401).json({ ok: false, error: 'برای حذف بکاپ باید وارد حساب کاربری شوید.' });
        return;
      }

      const backupId = String(req.params.id || '').trim();
      if (!SAFE_BACKUP_ID_RE.test(backupId)) {
        res.status(400).json({ ok: false, error: 'شناسه بکاپ معتبر نیست.' });
        return;
      }

      const filePath = resolveBackupPath(auth.email, backupId);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      res.json({ ok: true, id: backupId });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در حذف بکاپ از سرور.' });
    }
  });
}
