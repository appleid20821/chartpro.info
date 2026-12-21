import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tar from 'tar';
import { TELEGRAM_CHAT_ID_REGEX, TELEGRAM_TOKEN_REGEX } from './alertDispatch.ts';

const ROOT_DIR = path.resolve(process.cwd());
const CACHE_DIR = path.resolve(ROOT_DIR, '.cache');
const BACKUP_DIR = path.resolve(CACHE_DIR, 'backup');
const ARCHIVES_DIR = path.resolve(BACKUP_DIR, 'archives');
const SETTINGS_PATH = path.resolve(BACKUP_DIR, 'settings.json');
const TELEGRAM_SECRET_PATH = path.resolve(BACKUP_DIR, 'telegram-secret.json');
const TELEGRAM_MAX_FILE_BYTES = 49 * 1024 * 1024; // Telegram Bot API 50 MB upload cap (1 MB headroom)

const ACCESS_STATE_PATH = path.resolve(CACHE_DIR, 'access', 'state.json');
const CHAT_STORE_PATH = path.resolve(CACHE_DIR, 'chat-store.json');
const SITE_SETTINGS_PATH = path.resolve(CACHE_DIR, 'site-settings.json');
const API_CONFIG_PATH = path.resolve(CACHE_DIR, 'admin-api-config.json');
const SERVER_ALERTS_PATH = path.resolve(CACHE_DIR, 'server-alerts.json');
const WORKSPACE_PROFILES_PATH = path.resolve(CACHE_DIR, 'workspace-profiles.json');
const ACCOUNTS_DIR = path.resolve(CACHE_DIR, 'accounts');
const ACCOUNTS_USERS_PATH = path.resolve(ACCOUNTS_DIR, 'users.json');
const ACCOUNTS_DATA_DIR = path.resolve(ACCOUNTS_DIR, 'data');

const SAFE_BACKUP_ID_RE = /^[a-zA-Z0-9._-]{3,140}$/;
const SAFE_USER_DATA_FILE_RE = /^[a-zA-Z0-9._-]{1,120}\.json$/;

export interface BackupScheduleConfig {
  frequency: 'disabled' | '1h' | '6h' | '24h' | '7d';
  lastBackupAtMs: number | null;
  autoDriveSync: boolean;
  backupMode?: 'data' | 'full';
  autoTelegramSync?: boolean;
  telegramChatId?: string;
  telegramBotTokenConfigured?: boolean;
  telegramBotTokenMasked?: string;
  telegramLastSentAtMs?: number | null;
  telegramLastError?: string | null;
}

export interface SiteBackupPayload {
  version: number;
  timestamp: number;
  label: string;
  accessState: any;
  chatState: any;
  extraFiles?: {
    siteSettings?: any;
    apiConfig?: any;
    serverAlerts?: any;
    workspaceProfiles?: any;
    accountsUsers?: any;
    accountsData?: Record<string, any>;
  };
}

export interface BackupArchiveMeta {
  id: string;
  filename: string;
  timestamp: number;
  label: string;
  sizeBytes: number;
  type: 'data' | 'full';
  fileCount?: number;
}

function ensureDirs() {
  if (!fs.existsSync(ARCHIVES_DIR)) {
    fs.mkdirSync(ARCHIVES_DIR, { recursive: true });
  }
}

function resolveSafeArchivePath(filename: string): string | null {
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(ARCHIVES_DIR, filename);
  if (!resolved.startsWith(ARCHIVES_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function sanitizeBackupId(rawId: string): string | null {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/\.tar\.gz$/i, '')
    .replace(/\.json$/i, '');
  if (!SAFE_BACKUP_ID_RE.test(cleaned) || cleaned.includes('..')) {
    return null;
  }
  return cleaned;
}

function readJsonSafe(filePath: string): any {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {
    console.error(`Error reading ${filePath}:`, e);
  }
  return undefined;
}

function writeJsonAtomic(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function sanitizeTelegramError(raw: string, token?: string): string {
  let msg = String(raw || 'خطای نامشخص در ارتباط با تلگرام').trim();
  if (token) {
    msg = msg.split(token).join('[REDACTED]');
  }
  msg = msg.replace(/bot\d{6,15}:[A-Za-z0-9_-]{10,100}/g, 'bot[REDACTED]');
  return msg.slice(0, 320);
}

function maskBotToken(token: string): string {
  const cleaned = token.trim();
  if (!cleaned) return '';
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx > 0) {
    const prefix = cleaned.slice(0, colonIdx);
    const suffix = cleaned.slice(-4);
    return `${prefix}:••••${suffix}`;
  }
  return `••••${cleaned.slice(-4)}`;
}

function loadTelegramBackupBotToken(): string {
  ensureDirs();
  try {
    if (fs.existsSync(TELEGRAM_SECRET_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELEGRAM_SECRET_PATH, 'utf8')) as { botToken?: unknown };
      if (typeof parsed?.botToken === 'string') {
        return parsed.botToken.trim();
      }
    }
  } catch (e) {
    console.error('Error reading Telegram backup bot secret:', e);
  }
  return '';
}

function saveTelegramBackupBotToken(token: string | null): void {
  ensureDirs();
  const cleaned = typeof token === 'string' ? token.trim() : '';
  if (!cleaned) {
    try {
      if (fs.existsSync(TELEGRAM_SECRET_PATH)) {
        fs.unlinkSync(TELEGRAM_SECRET_PATH);
      }
    } catch (e) {
      console.error('Error removing Telegram backup bot secret:', e);
    }
    return;
  }
  writeJsonAtomic(TELEGRAM_SECRET_PATH, { botToken: cleaned, updatedAtMs: Date.now() });
  try {
    fs.chmodSync(TELEGRAM_SECRET_PATH, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

export function loadBackupSettings(): BackupScheduleConfig {
  ensureDirs();
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = fs.readFileSync(SETTINGS_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        frequency: ['disabled', '1h', '6h', '24h', '7d'].includes(parsed.frequency)
          ? parsed.frequency
          : 'disabled',
        lastBackupAtMs: typeof parsed.lastBackupAtMs === 'number' ? parsed.lastBackupAtMs : null,
        autoDriveSync: Boolean(parsed.autoDriveSync),
        backupMode: parsed.backupMode === 'full' ? 'full' : 'data',
        autoTelegramSync: Boolean(parsed.autoTelegramSync),
        telegramChatId: typeof parsed.telegramChatId === 'string' ? parsed.telegramChatId.trim() : '',
        telegramLastSentAtMs:
          typeof parsed.telegramLastSentAtMs === 'number' ? parsed.telegramLastSentAtMs : null,
        telegramLastError:
          typeof parsed.telegramLastError === 'string' && parsed.telegramLastError.trim()
            ? parsed.telegramLastError.trim()
            : null,
      };
    }
  } catch (e) {
    console.error('Error loading backup settings:', e);
  }
  return {
    frequency: 'disabled',
    lastBackupAtMs: null,
    autoDriveSync: false,
    backupMode: 'data',
    autoTelegramSync: false,
    telegramChatId: '',
    telegramLastSentAtMs: null,
    telegramLastError: null,
  };
}

export function getPublicBackupSettings(): BackupScheduleConfig {
  const base = loadBackupSettings();
  const savedToken = loadTelegramBackupBotToken();
  return {
    ...base,
    telegramBotTokenConfigured: savedToken.length > 0,
    telegramBotTokenMasked: savedToken ? maskBotToken(savedToken) : '',
  };
}

export function saveBackupSettings(config: BackupScheduleConfig): void {
  ensureDirs();
  try {
    const cleanToPersist: BackupScheduleConfig = {
      frequency: ['disabled', '1h', '6h', '24h', '7d'].includes(config.frequency)
        ? config.frequency
        : 'disabled',
      lastBackupAtMs: typeof config.lastBackupAtMs === 'number' ? config.lastBackupAtMs : null,
      autoDriveSync: Boolean(config.autoDriveSync),
      backupMode: config.backupMode === 'full' ? 'full' : 'data',
      autoTelegramSync: Boolean(config.autoTelegramSync),
      telegramChatId: typeof config.telegramChatId === 'string' ? config.telegramChatId.trim() : '',
      telegramLastSentAtMs:
        typeof config.telegramLastSentAtMs === 'number' ? config.telegramLastSentAtMs : null,
      telegramLastError:
        typeof config.telegramLastError === 'string' && config.telegramLastError.trim()
          ? config.telegramLastError.trim()
          : null,
    };
    writeJsonAtomic(SETTINGS_PATH, cleanToPersist);
  } catch (e) {
    console.error('Error saving backup settings:', e);
  }
}

export function updateTelegramBackupConfig(input: {
  autoTelegramSync?: boolean;
  telegramChatId?: string;
  telegramBotToken?: string;
  clearTelegramBotToken?: boolean;
}): BackupScheduleConfig {
  const current = loadBackupSettings();

  if (input.clearTelegramBotToken) {
    saveTelegramBackupBotToken(null);
  } else if (typeof input.telegramBotToken === 'string' && input.telegramBotToken.trim().length > 0) {
    const trimmedToken = input.telegramBotToken.trim();
    if (!TELEGRAM_TOKEN_REGEX.test(trimmedToken)) {
      throw new Error('فرمت توکن ربات تلگرام معتبر نیست (مثال: 123456789:ABCdef...).');
    }
    saveTelegramBackupBotToken(trimmedToken);
  }

  if (typeof input.telegramChatId === 'string') {
    const trimmedChatId = input.telegramChatId.trim();
    if (trimmedChatId && !TELEGRAM_CHAT_ID_REGEX.test(trimmedChatId)) {
      throw new Error('شناسه چت (Chat ID) معتبر نیست (عدد مثبت/منفی یا یوزرنیم کانال با @).');
    }
    current.telegramChatId = trimmedChatId;
  }

  if (typeof input.autoTelegramSync === 'boolean') {
    current.autoTelegramSync = input.autoTelegramSync;
  }

  saveBackupSettings(current);
  return getPublicBackupSettings();
}

export async function testTelegramBackupBot(
  overrideToken?: string,
  overrideChatId?: string
): Promise<{ ok: boolean; error?: string }> {
  const settings = loadBackupSettings();
  const token =
    typeof overrideToken === 'string' && overrideToken.trim().length > 0
      ? overrideToken.trim()
      : loadTelegramBackupBotToken();
  const chatId =
    typeof overrideChatId === 'string' && overrideChatId.trim().length > 0
      ? overrideChatId.trim()
      : (settings.telegramChatId || '').trim();

  if (!token) {
    return { ok: false, error: 'توکن ربات بکاپ تلگرام تنظیم نشده است.' };
  }
  if (!TELEGRAM_TOKEN_REGEX.test(token)) {
    return { ok: false, error: 'فرمت توکن ربات تلگرام نامعتبر است.' };
  }
  if (!chatId) {
    return { ok: false, error: 'شناسه چت (Chat ID) مقصد وارد نشده است.' };
  }
  if (!TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
    return { ok: false, error: 'فرمت شناسه چت (Chat ID) نامعتبر است.' };
  }

  try {
    const nowText = new Date().toLocaleString('fa-IR');
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `✅ اتصال ربات بکاپ تلگرام با موفقیت برقرار شد.\n🕒 زمان سرور: ${nowText}\nفایل‌های بکاپ سایت به این چت ارسال خواهند شد.`,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!resp.ok || !data.ok) {
      const errMsg = sanitizeTelegramError(
        data.description || `HTTP ${resp.status}`,
        token
      );
      return { ok: false, error: `خطای تلگرام: ${errMsg}` };
    }

    return { ok: true };
  } catch (err) {
    const errMsg = sanitizeTelegramError(
      err instanceof Error ? err.message : 'عدم دسترسی به سرور تلگرام',
      token
    );
    return { ok: false, error: `خطا در اتصال به تلگرام: ${errMsg}` };
  }
}

export async function sendBackupToTelegram(
  backupId: string
): Promise<{ ok: boolean; filename?: string; sizeBytes?: number; error?: string }> {
  const settings = loadBackupSettings();
  const token = loadTelegramBackupBotToken();
  const chatId = (settings.telegramChatId || '').trim();

  const recordFailure = (errorMessage: string) => {
    const fresh = loadBackupSettings();
    fresh.telegramLastError = errorMessage;
    saveBackupSettings(fresh);
    return { ok: false as const, error: errorMessage };
  };

  if (!token || !TELEGRAM_TOKEN_REGEX.test(token)) {
    return recordFailure('توکن ربات بکاپ تلگرام تنظیم یا معتبر نیست.');
  }
  if (!chatId || !TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
    return recordFailure('شناسه چت (Chat ID) تلگرام تنظیم یا معتبر نیست.');
  }

  const fileInfo = getBackupFileForDownload(backupId);
  if (!fileInfo) {
    return recordFailure('فایل بکاپ انتخاب‌شده روی سرور پیدا نشد.');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(fileInfo.filePath);
  } catch {
    return recordFailure('خطا در خواندن مشخصات فایل بکاپ روی سرور.');
  }

  if (stat.size <= 0) {
    return recordFailure('فایل بکاپ خالی است و قابل ارسال نیست.');
  }

  if (stat.size > TELEGRAM_MAX_FILE_BYTES) {
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
    return recordFailure(
      `حجم فایل بکاپ (${sizeMb} MB) از سقف ۵۰ مگابایتی ربات تلگرام بیشتر است. برای تلگرام از «بکاپ دیتا (JSON)» استفاده کنید.`
    );
  }

  try {
    const fileBuffer = fs.readFileSync(fileInfo.filePath);
    const sizeText =
      stat.size >= 1024 * 1024
        ? `${(stat.size / (1024 * 1024)).toFixed(2)} MB`
        : `${(stat.size / 1024).toFixed(1)} KB`;
    const typeLabel =
      fileInfo.type === 'full' ? 'بکاپ کامل کل سایت (فایل‌ها + دیتا)' : 'بکاپ دیتابیس و تنظیمات (JSON)';
    const nowText = new Date().toLocaleString('fa-IR');
    const caption = `📦 ${typeLabel}\n📄 فایل: ${fileInfo.filename}\n💾 حجم: ${sizeText}\n🕒 زمان ارسال: ${nowText}`.slice(
      0,
      1024
    );

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption);
    form.append(
      'document',
      new Blob([fileBuffer], { type: fileInfo.contentType }),
      fileInfo.filename
    );

    const resp = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(90_000),
    });

    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!resp.ok || !data.ok) {
      const errMsg = sanitizeTelegramError(data.description || `HTTP ${resp.status}`, token);
      return recordFailure(`ارسال به تلگرام ناموفق بود: ${errMsg}`);
    }

    const fresh = loadBackupSettings();
    fresh.telegramLastSentAtMs = Date.now();
    fresh.telegramLastError = null;
    saveBackupSettings(fresh);

    return { ok: true, filename: fileInfo.filename, sizeBytes: stat.size };
  } catch (err) {
    const errMsg = sanitizeTelegramError(
      err instanceof Error ? err.message : 'خطای ارتباط با تلگرام',
      token
    );
    return recordFailure(`خطا در ارسال فایل به تلگرام: ${errMsg}`);
  }
}

export function createServerBackup(
  label?: string
): { id: string; filename: string; label: string; payload: SiteBackupPayload } {
  ensureDirs();
  const accessState = readJsonSafe(ACCESS_STATE_PATH) ?? {};
  const chatState = readJsonSafe(CHAT_STORE_PATH) ?? {};
  const siteSettings = readJsonSafe(SITE_SETTINGS_PATH);
  const apiConfig = readJsonSafe(API_CONFIG_PATH);
  const serverAlerts = readJsonSafe(SERVER_ALERTS_PATH);
  const workspaceProfiles = readJsonSafe(WORKSPACE_PROFILES_PATH);
  const accountsUsers = readJsonSafe(ACCOUNTS_USERS_PATH);

  const accountsData: Record<string, any> = {};
  try {
    if (fs.existsSync(ACCOUNTS_DATA_DIR)) {
      const dataFiles = fs.readdirSync(ACCOUNTS_DATA_DIR).filter((f) => SAFE_USER_DATA_FILE_RE.test(f));
      for (const f of dataFiles) {
        const parsed = readJsonSafe(path.resolve(ACCOUNTS_DATA_DIR, f));
        if (parsed !== undefined) {
          accountsData[f] = parsed;
        }
      }
    }
  } catch (e) {
    console.error('Error reading accounts data for backup:', e);
  }

  const timestamp = Date.now();
  const dateStr = new Date(timestamp).toISOString().replace(/[:.]/g, '-');
  const backupId = `backup_${dateStr}_${crypto.randomBytes(2).toString('hex')}`;
  const filename = `${backupId}.json`;
  const finalLabel = (label && label.trim().slice(0, 120)) || `Data Backup - ${new Date(timestamp).toLocaleString()}`;

  const payload: SiteBackupPayload = {
    version: 2,
    timestamp,
    label: finalLabel,
    accessState,
    chatState,
    extraFiles: {
      ...(siteSettings !== undefined ? { siteSettings } : {}),
      ...(apiConfig !== undefined ? { apiConfig } : {}),
      ...(serverAlerts !== undefined ? { serverAlerts } : {}),
      ...(workspaceProfiles !== undefined ? { workspaceProfiles } : {}),
      ...(accountsUsers !== undefined ? { accountsUsers } : {}),
      ...(Object.keys(accountsData).length > 0 ? { accountsData } : {}),
    },
  };

  const filePath = resolveSafeArchivePath(filename);
  if (!filePath) throw new Error('Invalid backup archive filename');
  writeJsonAtomic(filePath, payload);

  const settings = loadBackupSettings();
  settings.lastBackupAtMs = timestamp;
  saveBackupSettings(settings);

  return { id: backupId, filename, label: finalLabel, payload };
}

/**
 * Full Site Backup (.tar.gz):
 * Includes ALL site source code, public assets, configuration files, AND all persistent server data
 * (.cache/access, .cache/accounts, .cache/chat-store.json, .cache/site-settings.json, .cache/admin-api-config.json, .cache/server-alerts.json).
 * Excludes transient/secret/generated items: node_modules, dist, .git, .env*, .cache/backup, .cache/klines, .cache/archive, .cache/.alert-key.
 */
export async function createFullSiteBackup(label?: string): Promise<BackupArchiveMeta> {
  ensureDirs();
  const timestamp = Date.now();
  const dateStr = new Date(timestamp).toISOString().replace(/[:.]/g, '-');
  const backupId = `full_${dateStr}_${crypto.randomBytes(2).toString('hex')}`;
  const filename = `${backupId}.tar.gz`;
  const metaFilename = `${backupId}.meta.json`;
  const finalLabel =
    (label && label.trim().slice(0, 120)) ||
    `Full Site Backup (Files + Data) - ${new Date(timestamp).toLocaleString()}`;

  const archivePath = resolveSafeArchivePath(filename);
  const metaPath = resolveSafeArchivePath(metaFilename);
  if (!archivePath || !metaPath) {
    throw new Error('Invalid full backup archive path');
  }

  const rootEntries = fs.readdirSync(ROOT_DIR);
  const excludedTopLevel = new Set([
    'node_modules',
    'dist',
    '.git',
    '.cache',
    '.aistudio',
    '.vite',
    'tmp',
  ]);

  const includeEntries: string[] = [];
  for (const name of rootEntries) {
    if (excludedTopLevel.has(name)) continue;
    if (name.startsWith('.env')) continue;
    includeEntries.push(name);
  }

  // Include all persistent server data inside .cache (excluding backup archives, market kline caches, and local encryption key)
  const persistentCacheEntries = [
    '.cache/access',
    '.cache/accounts',
    '.cache/chat-store.json',
    '.cache/site-settings.json',
    '.cache/admin-api-config.json',
    '.cache/server-alerts.json',
    '.cache/workspace-profiles.json',
    '.cache/master-backups',
    '.cache/iptv-library',
  ];
  for (const rel of persistentCacheEntries) {
    const abs = path.resolve(ROOT_DIR, rel);
    if (fs.existsSync(abs)) {
      includeEntries.push(rel);
    }
  }

  let includedCount = 0;
  await tar.create(
    {
      gzip: { level: 6 },
      cwd: ROOT_DIR,
      file: archivePath,
      filter: (entryPath) => {
        const norm = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
        if (
          norm === 'node_modules' ||
          norm.startsWith('node_modules/') ||
          norm.includes('/node_modules/') ||
          norm === '.git' ||
          norm.startsWith('.git/') ||
          norm.startsWith('.cache/backup') ||
          norm.startsWith('.cache/klines') ||
          norm.startsWith('.cache/archive') ||
          norm === '.cache/.alert-key' ||
          path.basename(norm).startsWith('.env')
        ) {
          return false;
        }
        includedCount++;
        return true;
      },
    },
    includeEntries
  );

  const stat = fs.statSync(archivePath);
  const meta: BackupArchiveMeta = {
    id: backupId,
    filename,
    timestamp,
    label: finalLabel,
    sizeBytes: stat.size,
    type: 'full',
    fileCount: includedCount,
  };

  writeJsonAtomic(metaPath, meta);

  const settings = loadBackupSettings();
  settings.lastBackupAtMs = timestamp;
  saveBackupSettings(settings);

  return meta;
}

export function listServerBackups(): BackupArchiveMeta[] {
  ensureDirs();
  try {
    const files = fs.readdirSync(ARCHIVES_DIR);
    const list: BackupArchiveMeta[] = [];

    for (const filename of files) {
      if (filename.endsWith('.meta.json')) continue;
      const filePath = resolveSafeArchivePath(filename);
      if (!filePath) continue;
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) continue;

      if (filename.endsWith('.tar.gz')) {
        const id = filename.slice(0, -'.tar.gz'.length);
        const metaPath = resolveSafeArchivePath(`${id}.meta.json`);
        const meta = metaPath ? readJsonSafe(metaPath) : null;
        list.push({
          id,
          filename,
          timestamp: typeof meta?.timestamp === 'number' ? meta.timestamp : stat.mtimeMs,
          label: typeof meta?.label === 'string' && meta.label ? meta.label : `Full Site Backup (${id})`,
          sizeBytes: stat.size,
          type: 'full',
          fileCount: typeof meta?.fileCount === 'number' ? meta.fileCount : undefined,
        });
      } else if (filename.endsWith('.json')) {
        const id = filename.slice(0, -'.json'.length);
        let label = filename;
        let timestamp = stat.mtimeMs;
        try {
          const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          if (typeof parsed.label === 'string' && parsed.label) label = parsed.label;
          if (typeof parsed.timestamp === 'number') timestamp = parsed.timestamp;
        } catch {
          // ignore
        }
        list.push({
          id,
          filename,
          timestamp,
          label,
          sizeBytes: stat.size,
          type: 'data',
        });
      }
    }

    return list.sort((a, b) => b.timestamp - a.timestamp);
  } catch (e) {
    console.error('Error listing server backups:', e);
    return [];
  }
}

export function restoreServerBackup(payload: SiteBackupPayload): boolean {
  try {
    if (!payload || typeof payload !== 'object') return false;

    if (payload.accessState && typeof payload.accessState === 'object') {
      writeJsonAtomic(ACCESS_STATE_PATH, payload.accessState);
    }

    if (payload.chatState && typeof payload.chatState === 'object') {
      writeJsonAtomic(CHAT_STORE_PATH, payload.chatState);
    }

    const extra = payload.extraFiles;
    if (extra && typeof extra === 'object') {
      if (extra.siteSettings && typeof extra.siteSettings === 'object') {
        writeJsonAtomic(SITE_SETTINGS_PATH, extra.siteSettings);
      }
      if (extra.apiConfig && typeof extra.apiConfig === 'object') {
        writeJsonAtomic(API_CONFIG_PATH, extra.apiConfig);
      }
      if (extra.serverAlerts && typeof extra.serverAlerts === 'object') {
        writeJsonAtomic(SERVER_ALERTS_PATH, extra.serverAlerts);
      }
      if (extra.workspaceProfiles && typeof extra.workspaceProfiles === 'object') {
        writeJsonAtomic(WORKSPACE_PROFILES_PATH, extra.workspaceProfiles);
      }
      if (extra.accountsUsers && typeof extra.accountsUsers === 'object') {
        writeJsonAtomic(ACCOUNTS_USERS_PATH, extra.accountsUsers);
      }
      if (extra.accountsData && typeof extra.accountsData === 'object') {
        if (!fs.existsSync(ACCOUNTS_DATA_DIR)) {
          fs.mkdirSync(ACCOUNTS_DATA_DIR, { recursive: true });
        }
        for (const [fname, content] of Object.entries(extra.accountsData)) {
          if (!SAFE_USER_DATA_FILE_RE.test(fname)) continue;
          const target = path.resolve(ACCOUNTS_DATA_DIR, fname);
          if (!target.startsWith(ACCOUNTS_DATA_DIR + path.sep)) continue;
          if (content && typeof content === 'object') {
            writeJsonAtomic(target, content);
          }
        }
      }
    }

    return true;
  } catch (e) {
    console.error('Error restoring backup:', e);
    return false;
  }
}

function isSafeRestoreTarEntryPath(entryPath: string): boolean {
  const norm = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm.startsWith('/') || norm.includes('\0')) return false;
  const segments = norm.split('/');
  if (segments.some((s) => s === '..')) return false;
  // Block sensitive/system paths from ever being overwritten
  const first = segments[0];
  if (first === '.git' || first === 'node_modules' || first === '.aistudio' || first.startsWith('.env')) {
    return false;
  }
  if (norm.startsWith('.cache/backup') || norm === '.cache/.alert-key') {
    return false;
  }
  if (segments.some((s) => s.startsWith('.env'))) {
    return false;
  }
  const resolved = path.resolve(ROOT_DIR, norm);
  return resolved === ROOT_DIR || resolved.startsWith(ROOT_DIR + path.sep);
}

/**
 * Safely validates and extracts a full-site .tar.gz archive into ROOT_DIR.
 * Strictly blocks path traversal (tar-slip), symlinks/hardlinks, and .env / .git / node_modules overwrites.
 */
export async function restoreFullSiteBackupFromPath(
  archivePath: string
): Promise<{ restoredFiles: number }> {
  if (!fs.existsSync(archivePath)) {
    throw new Error('فایل آرشیو بکاپ کامل پیدا نشد.');
  }

  let validEntries = 0;
  let unsafeReason: string | null = null;

  await tar.list({
    file: archivePath,
    onReadEntry: (entry) => {
      if (unsafeReason) return;
      const entryType = String(entry.type || '');
      if (entryType !== 'File' && entryType !== 'Directory' && entryType !== 'OldFile') {
        unsafeReason = `آرشیو شامل فایل غیرمجاز (${entryType}: ${entry.path}) است.`;
        return;
      }
      if (!isSafeRestoreTarEntryPath(entry.path)) {
        unsafeReason = `مسیر ناامن در آرشیو شناسایی شد: ${entry.path}`;
        return;
      }
      validEntries++;
    },
  });

  if (unsafeReason) {
    throw new Error(unsafeReason);
  }
  if (validEntries === 0) {
    throw new Error('فایل آرشیو بکاپ خالی یا نامعتبر است.');
  }

  let restoredFiles = 0;
  await tar.extract({
    file: archivePath,
    cwd: ROOT_DIR,
    preserveOwner: false,
    unlink: true,
    filter: (entryPath, entry) => {
      const entryType = String((entry as { type?: string }).type || '');
      if (entryType !== 'File' && entryType !== 'Directory' && entryType !== 'OldFile') {
        return false;
      }
      const ok = isSafeRestoreTarEntryPath(entryPath);
      if (ok && entryType !== 'Directory') restoredFiles++;
      return ok;
    },
  });

  return { restoredFiles };
}

export async function restoreFullSiteBackupById(id: string): Promise<{ restoredFiles: number }> {
  ensureDirs();
  const safeId = sanitizeBackupId(id);
  if (!safeId) throw new Error('شناسه بکاپ کامل نامعتبر است.');
  const archivePath = resolveSafeArchivePath(`${safeId}.tar.gz`);
  if (!archivePath || !fs.existsSync(archivePath)) {
    throw new Error('فایل بکاپ کامل روی سرور پیدا نشد.');
  }
  return restoreFullSiteBackupFromPath(archivePath);
}

export async function restoreFullSiteBackupFromBuffer(buffer: Buffer): Promise<{ restoredFiles: number }> {
  if (!Buffer.isBuffer(buffer) || buffer.length < 32) {
    throw new Error('فایل آپلودشده نامعتبر یا خالی است.');
  }
  // Verify gzip magic header (0x1f 0x8b)
  if (buffer[0] !== 0x1f || buffer[1] !== 0x8b) {
    throw new Error('فرمت فایل باید آرشیو فشرده .tar.gz معتبر باشد.');
  }
  const tmpPath = path.join(os.tmpdir(), `ethlab-restore-${crypto.randomBytes(6).toString('hex')}.tar.gz`);
  try {
    fs.writeFileSync(tmpPath, buffer);
    return await restoreFullSiteBackupFromPath(tmpPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function getBackupPayloadById(id: string): SiteBackupPayload | null {
  ensureDirs();
  const safeId = sanitizeBackupId(id);
  if (!safeId) return null;
  const filePath = resolveSafeArchivePath(`${safeId}.json`);
  if (!filePath) return null;
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as SiteBackupPayload;
    }
  } catch (e) {
    console.error('Error reading backup file:', e);
  }
  return null;
}

export function getBackupFileForDownload(id: string): {
  filePath: string;
  filename: string;
  contentType: string;
  type: 'data' | 'full';
} | null {
  ensureDirs();
  const safeId = sanitizeBackupId(id);
  if (!safeId) return null;

  const tarPath = resolveSafeArchivePath(`${safeId}.tar.gz`);
  if (tarPath && fs.existsSync(tarPath)) {
    return {
      filePath: tarPath,
      filename: `${safeId}.tar.gz`,
      contentType: 'application/gzip',
      type: 'full',
    };
  }

  const jsonPath = resolveSafeArchivePath(`${safeId}.json`);
  if (jsonPath && fs.existsSync(jsonPath)) {
    return {
      filePath: jsonPath,
      filename: `${safeId}.json`,
      contentType: 'application/json; charset=utf-8',
      type: 'data',
    };
  }

  return null;
}

let scheduledInterval: NodeJS.Timeout | null = null;
export function initScheduledBackups() {
  if (scheduledInterval) clearInterval(scheduledInterval);
  scheduledInterval = setInterval(() => {
    const settings = loadBackupSettings();
    if (settings.frequency === 'disabled') return;
    const now = Date.now();
    let intervalMs = 24 * 60 * 60 * 1000;
    if (settings.frequency === '1h') intervalMs = 60 * 60 * 1000;
    else if (settings.frequency === '6h') intervalMs = 6 * 60 * 60 * 1000;
    else if (settings.frequency === '24h') intervalMs = 24 * 60 * 60 * 1000;
    else if (settings.frequency === '7d') intervalMs = 7 * 24 * 60 * 60 * 1000;

    if (!settings.lastBackupAtMs || now - settings.lastBackupAtMs >= intervalMs) {
      const shouldSendTelegram = Boolean(
        settings.autoTelegramSync && settings.telegramChatId && loadTelegramBackupBotToken()
      );
      if (settings.backupMode === 'full') {
        void createFullSiteBackup(
          `Scheduled Full Site Backup (${settings.frequency}) - ${new Date().toLocaleString()}`
        )
          .then((created) => {
            if (shouldSendTelegram) {
              return sendBackupToTelegram(created.id);
            }
            return undefined;
          })
          .catch((err) => console.error('Scheduled full site backup failed:', err));
      } else {
        const created = createServerBackup(
          `Scheduled Data Backup (${settings.frequency}) - ${new Date().toLocaleString()}`
        );
        if (shouldSendTelegram) {
          void sendBackupToTelegram(created.id).catch((err) =>
            console.error('Scheduled Telegram backup send failed:', err)
          );
        }
      }
    }
  }, 60_000);
}

export function deleteServerBackup(id: string): boolean {
  ensureDirs();
  const safeId = sanitizeBackupId(id);
  if (!safeId) return false;
  let deletedAny = false;

  const candidates = [`${safeId}.tar.gz`, `${safeId}.meta.json`, `${safeId}.json`];
  for (const fname of candidates) {
    const filePath = resolveSafeArchivePath(fname);
    if (!filePath) continue;
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        deletedAny = true;
      }
    } catch (e) {
      console.error('Error deleting server backup file:', e);
    }
  }
  return deletedAny;
}
