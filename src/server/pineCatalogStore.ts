import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, NextFunction, Request, Response } from 'express';
import type {
  PineAccessTier,
  PineCatalogScript,
  PineCatalogStatus,
  PineLibraryRecord,
  PineScriptKind,
  PineScriptVersion,
} from '../types/access.ts';
import { BUILTIN_PINE_LIBRARIES, STARTER_PINE_SCRIPTS } from '../lib/pineCatalogSeed.ts';
import {
  listExportedFunctionNames,
  setRuntimePineLibraries,
} from '../lib/pineLibraryRegistry.ts';
import { detectPineKind, detectPineVersion, validatePineScript } from '../lib/pineEngine.ts';
import type { AccessControlHandle } from './accessControl.ts';

interface PineCatalogFileData {
  version: number;
  scripts: PineCatalogScript[];
  libraries: PineLibraryRecord[];
}

const MAX_SCRIPT_CODE_CHARS = 180_000;
const MAX_BULK_IMPORT_ITEMS = 60;
const MAX_GITHUB_FILES = 25;
const MAX_GITHUB_FILE_BYTES = 200_000;
const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'raw.githubusercontent.com',
  'api.github.com',
]);

let storeFilePath = '';
let catalogState: PineCatalogFileData = {
  version: 1,
  scripts: [],
  libraries: [],
};

function sanitizeShortText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim().slice(0, maxLen);
}

function sanitizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\x00/g, '').slice(0, MAX_SCRIPT_CODE_CHARS);
}

function sanitizePineVersion(raw: unknown, code: string): PineScriptVersion {
  const num = Number(raw);
  if (num >= 2 && num <= 6 && Number.isInteger(num)) {
    return num as PineScriptVersion;
  }
  return detectPineVersion(code);
}

function sanitizeKind(raw: unknown, code: string): PineScriptKind {
  if (raw === 'strategy' || raw === 'indicator') return raw;
  return detectPineKind(code);
}

function sanitizeStatus(raw: unknown): PineCatalogStatus {
  return raw === 'published' ? 'published' : 'draft';
}

function sanitizeAccessTier(raw: unknown): PineAccessTier {
  return raw === 'vip' ? 'vip' : 'free';
}

function extractTitleFromPine(code: string, fallback: string): string {
  const m = code.match(/(?:strategy|indicator|study|library)\s*\(\s*(?:title\s*=\s*)?["']([^"']+)["']/);
  return m?.[1]?.trim().slice(0, 96) || fallback;
}

function persistCatalog(): void {
  if (!storeFilePath) return;
  try {
    const dir = path.dirname(storeFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${storeFilePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(catalogState, null, 2), 'utf8');
    fs.renameSync(tmp, storeFilePath);
  } catch (err) {
    console.error('[pineCatalogStore] Failed to persist catalog:', err);
  }
}

function syncRuntimeLibraries(): void {
  setRuntimePineLibraries(catalogState.libraries);
}

function loadOrSeedCatalog(cacheDir: string): void {
  storeFilePath = path.join(cacheDir, 'pine-catalog.json');
  try {
    if (fs.existsSync(storeFilePath)) {
      const raw = fs.readFileSync(storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PineCatalogFileData>;
      const scripts = Array.isArray(parsed.scripts) ? parsed.scripts : [];
      const libraries = Array.isArray(parsed.libraries) ? parsed.libraries : [];

      // Ensure built-in standard libraries exist if deleted/upgraded only when completely empty
      const mergedLibs = libraries.length > 0 ? libraries : [...BUILTIN_PINE_LIBRARIES];
      const mergedScripts = scripts.length > 0 ? scripts : [...STARTER_PINE_SCRIPTS];

      catalogState = {
        version: 1,
        scripts: mergedScripts,
        libraries: mergedLibs.map((lib) => ({
          ...lib,
          exportedFunctions: listExportedFunctionNames(lib.code || ''),
        })),
      };
      syncRuntimeLibraries();
      return;
    }
  } catch (err) {
    console.error('[pineCatalogStore] Failed to read existing catalog, seeding defaults:', err);
  }

  catalogState = {
    version: 1,
    scripts: [...STARTER_PINE_SCRIPTS],
    libraries: [...BUILTIN_PINE_LIBRARIES],
  };
  syncRuntimeLibraries();
  persistCatalog();
}

function assertSafeGitHubUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('آدرس URL معتبر نیست.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('فقط آدرس‌های امن HTTPS گیت‌هاب مجاز هستند.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_GITHUB_HOSTS.has(host)) {
    throw new Error('فقط لینک‌های رسمی GitHub (github.com یا raw.githubusercontent.com) مجاز هستند.');
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('آدرس شامل پارامتر غیرمجاز است.');
  }
  return parsed;
}

async function fetchSafeGitHubText(urlObj: URL): Promise<string> {
  assertSafeGitHubUrl(urlObj.toString());
  const res = await fetch(urlObj.toString(), {
    method: 'GET',
    redirect: 'manual',
    headers: {
      'User-Agent': 'ETHLab-PineCatalog-Importer/1.0',
      Accept: 'application/vnd.github.v3+json, text/plain;q=0.9, */*;q=0.5',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location');
    if (!loc) throw new Error('ریدایرکت نامعتبر از سمت گیت‌هاب.');
    const nextUrl = assertSafeGitHubUrl(new URL(loc, urlObj).toString());
    const nextRes = await fetch(nextUrl.toString(), {
      method: 'GET',
      redirect: 'error',
      headers: {
        'User-Agent': 'ETHLab-PineCatalog-Importer/1.0',
        Accept: 'text/plain, application/json;q=0.9',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!nextRes.ok) {
      throw new Error(`خطا در دریافت فایل از گیت‌هاب (HTTP ${nextRes.status}).`);
    }
    const text = await nextRes.text();
    if (text.length > MAX_GITHUB_FILE_BYTES) {
      throw new Error('حجم فایل گیت‌هاب بیش از حد مجاز (۲۰۰ کیلوبایت) است.');
    }
    return text;
  }
  if (!res.ok) {
    throw new Error(`خطا در دریافت از گیت‌هاب (HTTP ${res.status}).`);
  }
  const text = await res.text();
  if (text.length > MAX_GITHUB_FILE_BYTES * 3) {
    throw new Error('حجم پاسخ گیت‌هاب بیش از حد مجاز است.');
  }
  return text;
}

interface GitHubContentItem {
  name?: string;
  path?: string;
  type?: string;
  size?: number;
  download_url?: string | null;
  html_url?: string;
}

async function importFromGitHubUrl(
  rawUrl: string,
  target: 'auto' | 'script' | 'library'
): Promise<{ importedScripts: PineCatalogScript[]; importedLibraries: PineLibraryRecord[]; skipped: number }> {
  const parsed = assertSafeGitHubUrl(rawUrl);
  const host = parsed.hostname.toLowerCase();
  const importedScripts: PineCatalogScript[] = [];
  const importedLibraries: PineLibraryRecord[] = [];
  let skipped = 0;

  const filesToImport: { name: string; code: string; sourceUrl: string; author: string }[] = [];

  if (host === 'raw.githubusercontent.com') {
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length < 4) {
      throw new Error('آدرس raw.githubusercontent.com ناقص است.');
    }
    const owner = segs[0];
    const fileName = decodeURIComponent(segs[segs.length - 1]);
    const code = await fetchSafeGitHubText(parsed);
    filesToImport.push({ name: fileName, code, sourceUrl: parsed.toString(), author: owner });
  } else if (host === 'github.com' || host === 'www.github.com') {
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length < 2) {
      throw new Error('آدرس مخزن یا فایل گیت‌هاب باید حداقل شامل owner/repo باشد.');
    }
    const owner = segs[0];
    const repo = segs[1].replace(/\.git$/i, '');

    if (segs[2] === 'blob' && segs.length >= 5) {
      // Single file URL: https://github.com/{owner}/{repo}/blob/{branch}/{path...}
      const branch = segs[3];
      const filePath = segs.slice(4).join('/');
      const rawFileUrl = new URL(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`);
      const code = await fetchSafeGitHubText(rawFileUrl);
      filesToImport.push({
        name: decodeURIComponent(segs[segs.length - 1]),
        code,
        sourceUrl: parsed.toString(),
        author: owner,
      });
    } else {
      // Repo root or folder URL: https://github.com/{owner}/{repo} or /tree/{branch}/{dir...}
      let branch = '';
      let subPath = '';
      if (segs[2] === 'tree' && segs.length >= 4) {
        branch = segs[3];
        subPath = segs.slice(4).join('/');
      }
      const apiPath = subPath
        ? `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${subPath
            .split('/')
            .map(encodeURIComponent)
            .join('/')}`
        : `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`;
      const apiUrl = new URL(apiPath);
      if (branch) apiUrl.searchParams.set('ref', branch);

      const listRaw = await fetchSafeGitHubText(apiUrl);
      let items: GitHubContentItem[];
      try {
        const parsedJson = JSON.parse(listRaw);
        items = Array.isArray(parsedJson) ? parsedJson : [parsedJson];
      } catch {
        throw new Error('پاسخ API گیت‌هاب معتبر نبود.');
      }

      const candidates = items.filter((item) => {
        if (item.type !== 'file' || !item.download_url || !item.name) return false;
        const lower = item.name.toLowerCase();
        return (
          lower.endsWith('.pine') ||
          lower.endsWith('.pinescript') ||
          lower.endsWith('.ps') ||
          lower.endsWith('.txt')
        );
      });

      if (candidates.length === 0) {
        throw new Error('در این مسیر گیت‌هاب هیچ فایل پاین‌اسکریپتی (.pine / .txt) پیدا نشد.');
      }

      for (const item of candidates.slice(0, MAX_GITHUB_FILES)) {
        if ((item.size ?? 0) > MAX_GITHUB_FILE_BYTES) {
          skipped++;
          continue;
        }
        try {
          const dlUrl = assertSafeGitHubUrl(item.download_url!);
          const code = await fetchSafeGitHubText(dlUrl);
          if (!code.trim() || (!code.includes('//@version') && !/(strategy|indicator|study|library)\s*\(/.test(code))) {
            skipped++;
            continue;
          }
          filesToImport.push({
            name: item.name || 'script.pine',
            code,
            sourceUrl: item.html_url || parsed.toString(),
            author: owner,
          });
        } catch {
          skipped++;
        }
      }
    }
  } else {
    throw new Error('فرمت لینک گیت‌هاب پشتیبانی نمی‌شود. لینک فایل یا پوشه github.com را وارد کنید.');
  }

  const now = Date.now();
  for (const file of filesToImport) {
    const cleanCode = sanitizeCode(file.code);
    if (!cleanCode.trim()) {
      skipped++;
      continue;
    }
    const isLib = target === 'library' || (target === 'auto' && /\blibrary\s*\(/.test(cleanCode));
    const baseName = file.name.replace(/\.(pine|pinescript|ps|txt)$/i, '').replace(/[_-]+/g, ' ').trim();
    const title = extractTitleFromPine(cleanCode, baseName || 'Imported Pine Script');
    const ver = detectPineVersion(cleanCode);

    if (isLib) {
      const safeLibSlug = title.replace(/[^a-zA-Z0-9_]/g, '') || 'CustomLib';
      const importPath = `${file.author}/${safeLibSlug}/1`;
      const existingIdx = catalogState.libraries.findIndex(
        (l) => l.importPath.toLowerCase() === importPath.toLowerCase()
      );
      const record: PineLibraryRecord = {
        id: existingIdx >= 0 ? catalogState.libraries[existingIdx].id : `lib_${crypto.randomBytes(6).toString('hex')}`,
        importPath,
        name: title,
        description: `وارد شده از گیت‌هاب (${file.author})`,
        pineVersion: ver,
        author: file.author,
        code: cleanCode,
        enabled: true,
        builtIn: false,
        exportedFunctions: listExportedFunctionNames(cleanCode),
        createdAtMs: existingIdx >= 0 ? catalogState.libraries[existingIdx].createdAtMs : now,
        updatedAtMs: now,
      };
      if (existingIdx >= 0) catalogState.libraries[existingIdx] = record;
      else catalogState.libraries.unshift(record);
      importedLibraries.push(record);
    } else {
      const kind = detectPineKind(cleanCode);
      const record: PineCatalogScript = {
        id: `cat_${crypto.randomBytes(6).toString('hex')}`,
        name: title,
        description: `وارد شده از گیت‌هاب (${file.author}) — آماده تست و بررسی ادمین`,
        category: kind === 'indicator' ? 'اندیکاتورهای نمایشی (Indicators)' : 'واردشده از گیت‌هاب (GitHub)',
        kind,
        pineVersion: ver,
        status: 'draft',
        accessTier: 'free',
        code: cleanCode,
        author: file.author,
        sourceLabel: 'GitHub Open-Source',
        sourceUrl: file.sourceUrl,
        recommendedTimeframe: '15m',
        lastTestOk: null,
        lastTestError: null,
        lastTestSummary: null,
        lastTestedAtMs: null,
        createdAtMs: now,
        updatedAtMs: now,
      };
      catalogState.scripts.unshift(record);
      importedScripts.push(record);
    }
  }

  if (importedLibraries.length > 0) {
    syncRuntimeLibraries();
  }
  persistCatalog();
  return { importedScripts, importedLibraries, skipped };
}

export function registerPineCatalogRoutes(
  app: Express,
  cacheDir: string,
  accessControl: AccessControlHandle
): void {
  loadOrSeedCatalog(cacheDir);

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
      res.status(403).json({ error: 'فقط مدیر سایت به مدیریت اسکریپت‌ها و کتابخانه‌ها دسترسی دارد.' });
      return;
    }
    next();
  };

  // ---------------- PUBLIC / USER ROUTES ----------------

  // Returns active Pine Script libraries so client-side engine resolves `import` statements
  app.get('/api/pine-catalog/libraries', (_req: Request, res: Response) => {
    const activeLibs = catalogState.libraries.filter((lib) => lib.enabled);
    res.json({ ok: true, libraries: activeLibs });
  });

  // Returns published scripts; VIP script code is strictly withheld on server unless user is VIP/Admin
  app.get('/api/pine-catalog/published', async (req: Request, res: Response) => {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const walletHeader =
      typeof req.headers['x-wallet-address'] === 'string' ? req.headers['x-wallet-address'].trim() : undefined;

    let canAccessVip = false;
    try {
      const chatAuth = await accessControl.resolveRequestChatAuth(
        { headers: req.headers },
        bearer,
        walletHeader
      );
      if (chatAuth.isAdmin || chatAuth.hasPremium) {
        canAccessVip = true;
      } else {
        canAccessVip = await accessControl.checkRequestHasPremium(req);
      }
    } catch {
      canAccessVip = false;
    }

    const published = catalogState.scripts
      .filter((s) => s.status === 'published')
      .map((s) => {
        if (s.accessTier === 'vip' && !canAccessVip) {
          return {
            ...s,
            code: '',
            locked: true,
          };
        }
        return {
          ...s,
          locked: false,
        };
      });

    res.json({ ok: true, canAccessVip, scripts: published });
  });

  // ---------------- ADMIN ROUTES ----------------

  app.get(
    '/api/admin/pine-catalog',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (_req: Request, res: Response) => {
      res.json({
        ok: true,
        scripts: catalogState.scripts,
        libraries: catalogState.libraries,
      });
    }
  );

  // Create new script
  app.post(
    '/api/admin/pine-catalog/scripts',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const code = sanitizeCode(body.code);
      if (!code.trim()) {
        res.status(400).json({ error: 'کد Pine Script نمی‌تواند خالی باشد.' });
        return;
      }
      const now = Date.now();
      const name = sanitizeShortText(body.name, 100, extractTitleFromPine(code, 'اسکریپت جدید'));
      const record: PineCatalogScript = {
        id: `cat_${crypto.randomBytes(6).toString('hex')}`,
        name,
        description: sanitizeShortText(body.description, 400, ''),
        category: sanitizeShortText(body.category, 64, 'سفارشی (Custom)'),
        kind: sanitizeKind(body.kind, code),
        pineVersion: sanitizePineVersion(body.pineVersion, code),
        status: sanitizeStatus(body.status),
        accessTier: sanitizeAccessTier(body.accessTier),
        code,
        author: sanitizeShortText(body.author, 80, 'Admin'),
        sourceLabel: sanitizeShortText(body.sourceLabel, 60, 'Admin Studio'),
        sourceUrl: sanitizeShortText(body.sourceUrl, 240, '') || undefined,
        recommendedTimeframe: sanitizeShortText(body.recommendedTimeframe, 16, '15m'),
        lastTestOk: null,
        lastTestError: null,
        lastTestSummary: null,
        lastTestedAtMs: null,
        createdAtMs: now,
        updatedAtMs: now,
      };
      catalogState.scripts.unshift(record);
      persistCatalog();
      res.json({ ok: true, script: record, scripts: catalogState.scripts });
    }
  );

  // Update existing script (code, metadata, status, accessTier, test results)
  app.put(
    '/api/admin/pine-catalog/scripts/:id',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const idx = catalogState.scripts.findIndex((s) => s.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'اسکریپت مورد نظر یافت نشد.' });
        return;
      }
      const prev = catalogState.scripts[idx];
      const body = (req.body ?? {}) as Record<string, unknown>;
      const nextCode = body.code !== undefined ? sanitizeCode(body.code) : prev.code;
      if (!nextCode.trim()) {
        res.status(400).json({ error: 'کد Pine Script نمی‌تواند خالی باشد.' });
        return;
      }

      const updated: PineCatalogScript = {
        ...prev,
        name: body.name !== undefined ? sanitizeShortText(body.name, 100, prev.name) : prev.name,
        description:
          body.description !== undefined ? sanitizeShortText(body.description, 400, prev.description) : prev.description,
        category: body.category !== undefined ? sanitizeShortText(body.category, 64, prev.category) : prev.category,
        kind: body.kind !== undefined ? sanitizeKind(body.kind, nextCode) : prev.kind,
        pineVersion:
          body.pineVersion !== undefined ? sanitizePineVersion(body.pineVersion, nextCode) : detectPineVersion(nextCode),
        status: body.status !== undefined ? sanitizeStatus(body.status) : prev.status,
        accessTier: body.accessTier !== undefined ? sanitizeAccessTier(body.accessTier) : prev.accessTier,
        code: nextCode,
        author: body.author !== undefined ? sanitizeShortText(body.author, 80, prev.author) : prev.author,
        recommendedTimeframe:
          body.recommendedTimeframe !== undefined
            ? sanitizeShortText(body.recommendedTimeframe, 16, prev.recommendedTimeframe || '15m')
            : prev.recommendedTimeframe,
        lastTestOk:
          typeof body.lastTestOk === 'boolean' || body.lastTestOk === null
            ? (body.lastTestOk as boolean | null)
            : prev.lastTestOk,
        lastTestError:
          typeof body.lastTestError === 'string' || body.lastTestError === null
            ? (body.lastTestError as string | null)
            : prev.lastTestError,
        lastTestSummary:
          typeof body.lastTestSummary === 'string' || body.lastTestSummary === null
            ? (body.lastTestSummary as string | null)
            : prev.lastTestSummary,
        lastTestedAtMs:
          typeof body.lastTestedAtMs === 'number' || body.lastTestedAtMs === null
            ? (body.lastTestedAtMs as number | null)
            : prev.lastTestedAtMs,
        updatedAtMs: Date.now(),
      };

      catalogState.scripts[idx] = updated;
      persistCatalog();
      res.json({ ok: true, script: updated, scripts: catalogState.scripts });
    }
  );

  // Delete script
  app.delete(
    '/api/admin/pine-catalog/scripts/:id',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const before = catalogState.scripts.length;
      catalogState.scripts = catalogState.scripts.filter((s) => s.id !== id);
      if (catalogState.scripts.length === before) {
        res.status(404).json({ error: 'اسکریپت مورد نظر یافت نشد.' });
        return;
      }
      persistCatalog();
      res.json({ ok: true, scripts: catalogState.scripts });
    }
  );

  // Run server-side validation test on all scripts or specific script IDs
  app.post(
    '/api/admin/pine-catalog/scripts/test-all',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      syncRuntimeLibraries();
      const body = (req.body ?? {}) as { ids?: string[] };
      const targetIds = Array.isArray(body.ids) && body.ids.length > 0 ? new Set(body.ids) : null;
      const now = Date.now();
      let passed = 0;
      let failed = 0;

      catalogState.scripts = catalogState.scripts.map((s) => {
        if (targetIds && !targetIds.has(s.id)) return s;
        const report = validatePineScript(s.code);
        if (report.ok) passed++;
        else failed++;
        return {
          ...s,
          pineVersion: report.version,
          lastTestOk: report.ok,
          lastTestError: report.error,
          lastTestSummary: report.summary,
          lastTestedAtMs: now,
        };
      });

      persistCatalog();
      res.json({ ok: true, passed, failed, scripts: catalogState.scripts });
    }
  );

  // Bulk import from uploaded .pine / .txt files
  app.post(
    '/api/admin/pine-catalog/scripts/bulk-import',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = (req.body ?? {}) as {
        items?: { name?: string; code?: string; category?: string; author?: string }[];
      };
      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(400).json({ error: 'هیچ فایلی برای وارد کردن ارسال نشده است.' });
        return;
      }

      const now = Date.now();
      let importedScripts = 0;
      let importedLibraries = 0;

      for (const rawItem of body.items.slice(0, MAX_BULK_IMPORT_ITEMS)) {
        const code = sanitizeCode(rawItem?.code);
        if (!code.trim()) continue;
        const rawName = sanitizeShortText(rawItem?.name, 96, 'Imported Script').replace(
          /\.(pine|pinescript|ps|txt)$/i,
          ''
        );
        const title = extractTitleFromPine(code, rawName || 'Imported Script');
        const ver = detectPineVersion(code);

        if (/\blibrary\s*\(/.test(code)) {
          const slug = title.replace(/[^a-zA-Z0-9_]/g, '') || 'CustomLib';
          const author = sanitizeShortText(rawItem?.author, 50, 'Admin').replace(/[^a-zA-Z0-9_-]/g, '') || 'Admin';
          const lib: PineLibraryRecord = {
            id: `lib_${crypto.randomBytes(6).toString('hex')}`,
            importPath: `${author}/${slug}/1`,
            name: title,
            description: 'کتابخانه واردشده توسط ادمین',
            pineVersion: ver,
            author,
            code,
            enabled: true,
            builtIn: false,
            exportedFunctions: listExportedFunctionNames(code),
            createdAtMs: now,
            updatedAtMs: now,
          };
          catalogState.libraries.unshift(lib);
          importedLibraries++;
        } else {
          const kind = detectPineKind(code);
          const rec: PineCatalogScript = {
            id: `cat_${crypto.randomBytes(6).toString('hex')}`,
            name: title,
            description: 'واردشده از فایل محلی — در انتظار تست و انتشار ادمین',
            category: sanitizeShortText(
              rawItem?.category,
              64,
              kind === 'indicator' ? 'اندیکاتورهای نمایشی (Indicators)' : 'واردشده از فایل (.pine)'
            ),
            kind,
            pineVersion: ver,
            status: 'draft',
            accessTier: 'free',
            code,
            author: sanitizeShortText(rawItem?.author, 80, 'Open-Source'),
            sourceLabel: 'File Upload (.pine)',
            recommendedTimeframe: '15m',
            lastTestOk: null,
            lastTestError: null,
            lastTestSummary: null,
            lastTestedAtMs: null,
            createdAtMs: now,
            updatedAtMs: now,
          };
          catalogState.scripts.unshift(rec);
          importedScripts++;
        }
      }

      if (importedLibraries > 0) syncRuntimeLibraries();
      persistCatalog();
      res.json({
        ok: true,
        importedScripts,
        importedLibraries,
        scripts: catalogState.scripts,
        libraries: catalogState.libraries,
      });
    }
  );

  // SSRF-safe GitHub importer
  app.post(
    '/api/admin/pine-catalog/import-github',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as { url?: string; target?: 'auto' | 'script' | 'library' };
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      if (!url) {
        res.status(400).json({ error: 'لطفاً آدرس فایل یا پوشه گیت‌هاب را وارد کنید.' });
        return;
      }
      const target =
        body.target === 'script' || body.target === 'library' ? body.target : 'auto';
      try {
        const result = await importFromGitHubUrl(url, target);
        res.json({
          ok: true,
          importedScriptsCount: result.importedScripts.length,
          importedLibrariesCount: result.importedLibraries.length,
          skipped: result.skipped,
          scripts: catalogState.scripts,
          libraries: catalogState.libraries,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'خطا در وارد کردن از گیت‌هاب.',
        });
      }
    }
  );

  // Restore starter pack scripts if missing
  app.post(
    '/api/admin/pine-catalog/restore-starters',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (_req: Request, res: Response) => {
      const existingScriptIds = new Set(catalogState.scripts.map((s) => s.id));
      const existingLibIds = new Set(catalogState.libraries.map((l) => l.id));
      let addedScripts = 0;
      let addedLibraries = 0;

      for (const lib of BUILTIN_PINE_LIBRARIES) {
        if (!existingLibIds.has(lib.id)) {
          catalogState.libraries.push({ ...lib });
          addedLibraries++;
        }
      }
      for (const sc of STARTER_PINE_SCRIPTS) {
        if (!existingScriptIds.has(sc.id)) {
          catalogState.scripts.push({ ...sc });
          addedScripts++;
        }
      }

      syncRuntimeLibraries();
      persistCatalog();
      res.json({
        ok: true,
        addedScripts,
        addedLibraries,
        scripts: catalogState.scripts,
        libraries: catalogState.libraries,
      });
    }
  );

  // ---------------- ADMIN LIBRARIES CRUD ----------------

  app.post(
    '/api/admin/pine-catalog/libraries',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const importPath = sanitizeShortText(body.importPath, 120, '').replace(/\s+/g, '');
      const code = sanitizeCode(body.code);
      if (!importPath || !importPath.includes('/')) {
        res.status(400).json({ error: 'مسیر import کتابخانه باید شبیه User/LibName/1 باشد.' });
        return;
      }
      if (!code.trim()) {
        res.status(400).json({ error: 'کد کتابخانه نمی‌تواند خالی باشد.' });
        return;
      }

      const duplicate = catalogState.libraries.find(
        (l) => l.importPath.toLowerCase() === importPath.toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({ error: `کتابخانه‌ای با مسیر "${importPath}" از قبل وجود دارد.` });
        return;
      }

      const now = Date.now();
      const record: PineLibraryRecord = {
        id: `lib_${crypto.randomBytes(6).toString('hex')}`,
        importPath,
        name: sanitizeShortText(body.name, 100, extractTitleFromPine(code, importPath)),
        description: sanitizeShortText(body.description, 400, ''),
        pineVersion: sanitizePineVersion(body.pineVersion, code),
        author: sanitizeShortText(body.author, 80, importPath.split('/')[0] || 'Admin'),
        code,
        enabled: body.enabled !== false,
        builtIn: false,
        exportedFunctions: listExportedFunctionNames(code),
        createdAtMs: now,
        updatedAtMs: now,
      };

      catalogState.libraries.unshift(record);
      syncRuntimeLibraries();
      persistCatalog();
      res.json({ ok: true, library: record, libraries: catalogState.libraries });
    }
  );

  app.put(
    '/api/admin/pine-catalog/libraries/:id',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const idx = catalogState.libraries.findIndex((l) => l.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'کتابخانه مورد نظر یافت نشد.' });
        return;
      }
      const prev = catalogState.libraries[idx];
      const body = (req.body ?? {}) as Record<string, unknown>;
      const nextCode = body.code !== undefined ? sanitizeCode(body.code) : prev.code;
      const nextImportPath =
        body.importPath !== undefined
          ? sanitizeShortText(body.importPath, 120, prev.importPath).replace(/\s+/g, '')
          : prev.importPath;

      if (!nextImportPath || !nextImportPath.includes('/')) {
        res.status(400).json({ error: 'مسیر import کتابخانه باید شبیه User/LibName/1 باشد.' });
        return;
      }

      const updated: PineLibraryRecord = {
        ...prev,
        importPath: nextImportPath,
        name: body.name !== undefined ? sanitizeShortText(body.name, 100, prev.name) : prev.name,
        description:
          body.description !== undefined ? sanitizeShortText(body.description, 400, prev.description) : prev.description,
        pineVersion:
          body.pineVersion !== undefined ? sanitizePineVersion(body.pineVersion, nextCode) : detectPineVersion(nextCode),
        author: body.author !== undefined ? sanitizeShortText(body.author, 80, prev.author) : prev.author,
        code: nextCode,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
        exportedFunctions: listExportedFunctionNames(nextCode),
        updatedAtMs: Date.now(),
      };

      catalogState.libraries[idx] = updated;
      syncRuntimeLibraries();
      persistCatalog();
      res.json({ ok: true, library: updated, libraries: catalogState.libraries });
    }
  );

  app.delete(
    '/api/admin/pine-catalog/libraries/:id',
    (req, res, next) => {
      void requireAdminCheck(req, res, next);
    },
    (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const before = catalogState.libraries.length;
      catalogState.libraries = catalogState.libraries.filter((l) => l.id !== id);
      if (catalogState.libraries.length === before) {
        res.status(404).json({ error: 'کتابخانه مورد نظر یافت نشد.' });
        return;
      }
      syncRuntimeLibraries();
      persistCatalog();
      res.json({ ok: true, libraries: catalogState.libraries });
    }
  );
}
