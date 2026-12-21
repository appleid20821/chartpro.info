import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import { verifyMutationCsrf } from './accountStore.ts';
import {
  assertSafePublicUrl,
  fetchWithSafeRedirects,
  sanitizeHeaderValue,
  sanitizeMediaContentType,
} from './iptvProxy.ts';

export type IptvRecordingAccessMode = 'disabled' | 'admin_only' | 'vip' | 'all_users';

export interface IptvRecordingUserOverride {
  access: 'inherit' | 'allow' | 'deny';
  customQuotaMb: number | null;
  updatedAtMs: number;
}

export interface IptvRecordingSettings {
  accessMode: IptvRecordingAccessMode;
  maxTotalServerMb: number;
  maxPerUserMb: number;
  maxPerFileMb: number;
  maxDurationMinutes: number;
  maxAllowedUsers: number; // 0 = unlimited
  maxConcurrentTotal: number;
  maxConcurrentPerUser: number;
  userOverrides: Record<string, IptvRecordingUserOverride>;
}

interface StoredSegmentIndex {
  durationSec: number;
  byteOffset: number;
  byteLength: number;
}

export interface StoredIptvRecording {
  id: string;
  ownerEmail: string;
  ownerName: string;
  ownerHash: string;
  channelName: string;
  sourceUrl: string;
  fileName: string; // e.g. rec_xxx.ts or rec_xxx.mp4
  ext: 'ts' | 'mp4' | 'webm';
  mimeType: string;
  status: 'recording' | 'completed' | 'stopped' | 'quota_stopped' | 'error';
  stopReason?: string;
  startedAtMs: number;
  endedAtMs: number | null;
  durationSec: number;
  sizeBytes: number;
  isHlsTs: boolean;
  segments?: StoredSegmentIndex[];
}

interface PersistedRecorderState {
  version: 1;
  settings: IptvRecordingSettings;
  recordings: Record<string, StoredIptvRecording>;
}

export interface IptvRecorderAuthBridge {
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

interface ActiveRecorderJob {
  id: string;
  ownerEmail: string;
  controller: AbortController;
  stoppedByUser: boolean;
  stopReason?: string;
}

const DEFAULT_SETTINGS: IptvRecordingSettings = {
  accessMode: 'all_users',
  maxTotalServerMb: 2048,
  maxPerUserMb: 250,
  maxPerFileMb: 120,
  maxDurationMinutes: 60,
  maxAllowedUsers: 0, // 0 = unlimited
  maxConcurrentTotal: 6,
  maxConcurrentPerUser: 1,
  userOverrides: {},
};

const REC_ID_RE = /^rec_[a-z0-9_]{8,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const MAX_SEGMENTS_INDEX = 25000;

const MEDIA_TOKEN_SECRET =
  (process.env.IPTV_RECORDING_TOKEN_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

function ownerHashOf(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24);
}

function signMediaToken(recId: string, expMs: number): string {
  const payload = `${recId}.${expMs}`;
  const sig = crypto.createHmac('sha256', MEDIA_TOKEN_SECRET).update(payload).digest('hex').slice(0, 32);
  return `${expMs}.${sig}`;
}

function verifyMediaToken(recId: string, tokenRaw: string | undefined): boolean {
  if (!tokenRaw || typeof tokenRaw !== 'string') return false;
  const parts = tokenRaw.split('.');
  if (parts.length !== 2) return false;
  const expMs = Number(parts[0]);
  if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
  const expected = signMediaToken(recId, expMs).split('.')[1];
  const actual = parts[1];
  if (!expected || !actual || expected.length !== actual.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
  } catch {
    return false;
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeChannelName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/[\r\n\t\0<>:"/\\|?*]+/g, ' ').trim() : '';
  return (s || 'IPTV Channel').slice(0, 80);
}

function sanitizeDownloadFilename(channelName: string, ext: string, startedAtMs: number): string {
  const datePart = new Date(startedAtMs).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const asciiSafe = channelName
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return `${asciiSafe || 'iptv_rec'}_${datePart}.${ext}`;
}

async function readBinaryLimited(response: globalThis.Response, maxBytes: number): Promise<Uint8Array> {
  const contentLen = Number(response.headers.get('content-length') || '0');
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    response.body?.cancel().catch(() => {});
    throw new Error('حجم سگمنت از سقف مجاز بیشتر است.');
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new Error('حجم سگمنت از سقف مجاز بیشتر است.');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return merged;
}

async function readTextLimited(response: globalThis.Response, maxBytes: number): Promise<string> {
  const bytes = await readBinaryLimited(response, maxBytes);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function pickBestVariantPlaylist(masterText: string, baseUrl: string): string | null {
  const lines = masterText.split(/\r?\n/);
  let bestUrl: string | null = null;
  let bestBw = -1;
  let nextBw: number | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const m = line.match(/BANDWIDTH=(\d+)/i);
      nextBw = m ? Number(m[1]) : 0;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (nextBw !== null) {
      try {
        const abs = new URL(line, baseUrl).toString();
        if (nextBw >= bestBw || bestUrl === null) {
          bestBw = nextBw;
          bestUrl = abs;
        }
      } catch {
        // ignore invalid line
      }
      nextBw = null;
    }
  }
  return bestUrl;
}

function parseMediaPlaylistSegments(
  playlistText: string,
  baseUrl: string
): {
  segments: { url: string; durationSec: number }[];
  targetDurationSec: number;
  isEndList: boolean;
  hasEncryption: boolean;
} {
  const lines = playlistText.split(/\r?\n/);
  const segments: { url: string; durationSec: number }[] = [];
  let targetDurationSec = 4;
  let isEndList = false;
  let hasEncryption = false;
  let pendingDuration = 4;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      const n = Number(line.slice('#EXT-X-TARGETDURATION:'.length).trim());
      if (Number.isFinite(n) && n > 0 && n <= 60) targetDurationSec = n;
      continue;
    }
    if (line.startsWith('#EXT-X-ENDLIST')) {
      isEndList = true;
      continue;
    }
    if (line.startsWith('#EXT-X-KEY:') && !line.includes('METHOD=NONE')) {
      hasEncryption = true;
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      const durStr = line.slice('#EXTINF:'.length).split(',')[0].trim();
      const dur = Number(durStr);
      if (Number.isFinite(dur) && dur > 0 && dur <= 120) {
        pendingDuration = dur;
      }
      continue;
    }
    if (line.startsWith('#')) continue;

    try {
      const abs = new URL(line, baseUrl).toString();
      segments.push({ url: abs, durationSec: pendingDuration });
      pendingDuration = targetDurationSec;
    } catch {
      // ignore invalid segment line
    }
  }

  return { segments, targetDurationSec, isEndList, hasEncryption };
}

function checkMutationCsrf(req: Request, hasBearer: boolean): boolean {
  if (hasBearer) return true;
  if (req.headers['x-requested-with'] === 'ETHLab') return true;
  return verifyMutationCsrf(req);
}

export function registerIptvRecorderRoutes(
  app: Express,
  cacheDir: string,
  accessControl: IptvRecorderAuthBridge
): void {
  const recordingsRoot = path.resolve(cacheDir, 'iptv-recordings');
  const metaFilePath = path.resolve(cacheDir, 'iptv-recordings-meta.json');

  if (!fs.existsSync(recordingsRoot)) {
    fs.mkdirSync(recordingsRoot, { recursive: true });
  }

  const activeJobs = new Map<string, ActiveRecorderJob>();

  function resolveRecordingFilePath(rec: Pick<StoredIptvRecording, 'ownerHash' | 'fileName'>): string {
    const safeOwnerDir = path.resolve(recordingsRoot, rec.ownerHash);
    const resolved = path.resolve(safeOwnerDir, rec.fileName);
    if (!resolved.startsWith(recordingsRoot + path.sep)) {
      throw new Error('مسیر فایل نامعتبر است.');
    }
    return resolved;
  }

  function loadState(): PersistedRecorderState {
    try {
      if (!fs.existsSync(metaFilePath)) {
        return { version: 1, settings: { ...DEFAULT_SETTINGS, userOverrides: {} }, recordings: {} };
      }
      const raw = JSON.parse(fs.readFileSync(metaFilePath, 'utf8')) as Partial<PersistedRecorderState>;
      const s = raw.settings || ({} as Partial<IptvRecordingSettings>);
      const mode: IptvRecordingAccessMode =
        s.accessMode === 'disabled' ||
        s.accessMode === 'admin_only' ||
        s.accessMode === 'vip' ||
        s.accessMode === 'all_users'
          ? s.accessMode
          : DEFAULT_SETTINGS.accessMode;

      const userOverrides: Record<string, IptvRecordingUserOverride> = {};
      if (s.userOverrides && typeof s.userOverrides === 'object') {
        for (const [emailKey, ov] of Object.entries(s.userOverrides)) {
          const norm = emailKey.trim().toLowerCase();
          if (!EMAIL_RE.test(norm) || !ov || typeof ov !== 'object') continue;
          const access =
            ov.access === 'allow' || ov.access === 'deny' || ov.access === 'inherit'
              ? ov.access
              : 'inherit';
          const customQuotaMb =
            typeof ov.customQuotaMb === 'number' && Number.isFinite(ov.customQuotaMb) && ov.customQuotaMb > 0
              ? Math.max(10, Math.min(50_000, Math.round(ov.customQuotaMb)))
              : null;
          if (access !== 'inherit' || customQuotaMb !== null) {
            userOverrides[norm] = {
              access,
              customQuotaMb,
              updatedAtMs: typeof ov.updatedAtMs === 'number' ? ov.updatedAtMs : Date.now(),
            };
          }
        }
      }

      const recordings: Record<string, StoredIptvRecording> = {};
      if (raw.recordings && typeof raw.recordings === 'object') {
        for (const [id, rec] of Object.entries(raw.recordings)) {
          if (!REC_ID_RE.test(id) || !rec || typeof rec !== 'object') continue;
          // Any recording left in 'recording' status across server restarts is finalized cleanly
          const fixedStatus = rec.status === 'recording' ? 'stopped' : rec.status;
          let sizeBytes = Number(rec.sizeBytes) || 0;
          try {
            const fp = resolveRecordingFilePath(rec);
            if (!fs.existsSync(fp)) continue; // skip orphan metadata if file gone
            sizeBytes = fs.statSync(fp).size;
          } catch {
            continue;
          }
          recordings[id] = {
            ...rec,
            status: fixedStatus,
            endedAtMs: rec.endedAtMs ?? Date.now(),
            sizeBytes,
          };
        }
      }

      return {
        version: 1,
        settings: {
          accessMode: mode,
          maxTotalServerMb: clampInt(s.maxTotalServerMb, 50, 200_000, DEFAULT_SETTINGS.maxTotalServerMb),
          maxPerUserMb: clampInt(s.maxPerUserMb, 10, 50_000, DEFAULT_SETTINGS.maxPerUserMb),
          maxPerFileMb: clampInt(s.maxPerFileMb, 5, 10_000, DEFAULT_SETTINGS.maxPerFileMb),
          maxDurationMinutes: clampInt(s.maxDurationMinutes, 1, 720, DEFAULT_SETTINGS.maxDurationMinutes),
          maxAllowedUsers: clampInt(s.maxAllowedUsers, 0, 10_000, DEFAULT_SETTINGS.maxAllowedUsers),
          maxConcurrentTotal: clampInt(s.maxConcurrentTotal, 1, 50, DEFAULT_SETTINGS.maxConcurrentTotal),
          maxConcurrentPerUser: clampInt(s.maxConcurrentPerUser, 1, 10, DEFAULT_SETTINGS.maxConcurrentPerUser),
          userOverrides,
        },
        recordings,
      };
    } catch {
      return { version: 1, settings: { ...DEFAULT_SETTINGS, userOverrides: {} }, recordings: {} };
    }
  }

  const state: PersistedRecorderState = loadState();
  let persistTimer: NodeJS.Timeout | null = null;

  function persistNow(): void {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    try {
      const tmp = `${metaFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, metaFilePath);
    } catch {
      // ignore write errors
    }
  }

  function schedulePersist(): void {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, 1200);
  }

  function getTotalServerBytes(): number {
    let total = 0;
    for (const r of Object.values(state.recordings)) {
      total += r.sizeBytes || 0;
    }
    return total;
  }

  function getUserBytes(email: string): number {
    const norm = email.trim().toLowerCase();
    let total = 0;
    for (const r of Object.values(state.recordings)) {
      if (r.ownerEmail === norm) total += r.sizeBytes || 0;
    }
    return total;
  }

  function getDistinctRecorderUsers(): Set<string> {
    const users = new Set<string>();
    for (const r of Object.values(state.recordings)) {
      users.add(r.ownerEmail);
    }
    for (const job of activeJobs.values()) {
      users.add(job.ownerEmail);
    }
    return users;
  }

  function getUserQuotaMb(email: string, isAdmin: boolean): number {
    const norm = email.trim().toLowerCase();
    const ov = state.settings.userOverrides[norm];
    if (ov && typeof ov.customQuotaMb === 'number' && ov.customQuotaMb > 0) {
      return ov.customQuotaMb;
    }
    if (isAdmin) {
      return Math.max(state.settings.maxPerUserMb, Math.min(state.settings.maxTotalServerMb, 1024));
    }
    return state.settings.maxPerUserMb;
  }

  function evaluateUserRecordingAccess(auth: {
    authenticated: boolean;
    email: string;
    isAdmin: boolean;
    hasPremium: boolean;
  }): { allowed: boolean; reason?: string } {
    if (!auth.authenticated || !auth.email) {
      return { allowed: false, reason: 'برای ضبط استریم روی سرور، ابتدا وارد حساب کاربری خود شوید.' };
    }
    if (auth.isAdmin) {
      return { allowed: true };
    }

    const norm = auth.email.trim().toLowerCase();
    const ov = state.settings.userOverrides[norm];
    if (ov?.access === 'deny') {
      return { allowed: false, reason: 'امکان ضبط IPTV برای حساب شما توسط مدیر محدود شده است.' };
    }
    if (ov?.access === 'allow') {
      return { allowed: true };
    }

    const mode = state.settings.accessMode;
    if (mode === 'disabled') {
      return { allowed: false, reason: 'ضبط استریم روی سرور توسط مدیر غیرفعال شده است.' };
    }
    if (mode === 'admin_only') {
      return { allowed: false, reason: 'در حال حاضر ضبط استریم فقط برای مدیران فعال است.' };
    }
    if (mode === 'vip' && !auth.hasPremium) {
      return { allowed: false, reason: 'ضبط استریم روی سرور مخصوص کاربران VIP / پرمیوم است.' };
    }

    // Check maxAllowedUsers cap (only blocks new users who don't already have recordings)
    if (state.settings.maxAllowedUsers > 0) {
      const existingUsers = getDistinctRecorderUsers();
      if (!existingUsers.has(norm) && existingUsers.size >= state.settings.maxAllowedUsers) {
        return {
          allowed: false,
          reason: `ظرفیت تعداد کاربران مجاز به ضبط سرور (${state.settings.maxAllowedUsers} کاربر) تکمیل شده است.`,
        };
      }
    }

    return { allowed: true };
  }

  function serializeRecordingForClient(rec: StoredIptvRecording) {
    const expMs = Date.now() + TOKEN_TTL_MS;
    const token = signMediaToken(rec.id, expMs);
    const playUrl = rec.isHlsTs
      ? `/api/iptv/recordings/${rec.id}/playlist.m3u8?t=${encodeURIComponent(token)}`
      : `/api/iptv/recordings/${rec.id}/file?t=${encodeURIComponent(token)}`;
    const downloadUrl = `/api/iptv/recordings/${rec.id}/file?download=1&t=${encodeURIComponent(token)}`;
    return {
      id: rec.id,
      ownerEmail: rec.ownerEmail,
      ownerName: rec.ownerName,
      channelName: rec.channelName,
      ext: rec.ext,
      status: rec.status,
      stopReason: rec.stopReason,
      startedAtMs: rec.startedAtMs,
      endedAtMs: rec.endedAtMs,
      durationSec: Math.round(rec.durationSec),
      sizeBytes: rec.sizeBytes,
      isHlsTs: rec.isHlsTs,
      playUrl,
      downloadUrl,
    };
  }

  function stopJobById(recId: string, reason?: string): boolean {
    const job = activeJobs.get(recId);
    if (!job) return false;
    job.stoppedByUser = true;
    job.stopReason = reason;
    job.controller.abort();
    return true;
  }

  function deleteRecordingInternal(recId: string): boolean {
    const rec = state.recordings[recId];
    if (!rec) return false;
    stopJobById(recId, 'حذف شد');
    activeJobs.delete(recId);
    try {
      const fp = resolveRecordingFilePath(rec);
      if (fs.existsSync(fp)) {
        fs.unlinkSync(fp);
      }
    } catch {
      // ignore unlink error
    }
    delete state.recordings[recId];
    persistNow();
    return true;
  }

  // Background recording loop (supports both HLS playlists and direct binary streams)
  async function runRecordingJob(
    rec: StoredIptvRecording,
    job: ActiveRecorderJob,
    options: { referer?: string; userAgent?: string; isAdmin: boolean }
  ): Promise<void> {
    const filePath = resolveRecordingFilePath(rec);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const writeStream = fs.createWriteStream(filePath, { flags: 'a' });
    let streamErrored = false;
    writeStream.on('error', () => {
      streamErrored = true;
      job.controller.abort();
    });

    const maxFileBytes = state.settings.maxPerFileMb * 1024 * 1024;
    const maxUserBytes = getUserQuotaMb(rec.ownerEmail, options.isAdmin) * 1024 * 1024;
    const maxServerBytes = state.settings.maxTotalServerMb * 1024 * 1024;
    const maxDurationMs = state.settings.maxDurationMinutes * 60 * 1000;

    const checkQuotasBeforeAppend = (incomingBytes: number): string | null => {
      if (Date.now() - rec.startedAtMs >= maxDurationMs) {
        return `حداکثر مدت ضبط (${state.settings.maxDurationMinutes} دقیقه) به پایان رسید.`;
      }
      if (rec.sizeBytes + incomingBytes > maxFileBytes) {
        return `حجم فایل به سقف مجاز (${state.settings.maxPerFileMb} مگابایت) رسید.`;
      }
      if (getUserBytes(rec.ownerEmail) + incomingBytes > maxUserBytes) {
        return `سقف فضای اختصاصی شما (${getUserQuotaMb(rec.ownerEmail, options.isAdmin)} مگابایت) پر شد.`;
      }
      if (getTotalServerBytes() + incomingBytes > maxServerBytes) {
        return 'سقف کل فضای ضبط سرور تکمیل شد.';
      }
      return null;
    };

    const appendBuffer = async (buf: Uint8Array): Promise<void> => {
      if (streamErrored || buf.byteLength === 0) return;
      if (!writeStream.write(Buffer.from(buf))) {
        await new Promise<void>((resolve) => {
          writeStream.once('drain', resolve);
          writeStream.once('error', () => resolve());
          writeStream.once('close', resolve);
        });
      }
      rec.sizeBytes += buf.byteLength;
      rec.durationSec = Math.max(rec.durationSec, (Date.now() - rec.startedAtMs) / 1000);
      schedulePersist();
    };

    const sleepAbortable = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        if (job.controller.signal.aborted) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          job.controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          resolve();
        };
        job.controller.signal.addEventListener('abort', onAbort, { once: true });
      });

    try {
      const { response: firstRes, finalUrl: initialFinalUrl } = await fetchWithSafeRedirects(
        rec.sourceUrl,
        {
          signal: job.controller.signal,
          referer: options.referer,
          userAgent: options.userAgent,
        }
      );

      if (!firstRes.ok) {
        firstRes.body?.cancel().catch(() => {});
        throw new Error(`سرور استریم پاسخ خطا داد (HTTP ${firstRes.status}).`);
      }

      const ct = (firstRes.headers.get('content-type') || '').toLowerCase();
      const pathname = new URL(initialFinalUrl).pathname.toLowerCase();
      let isHls =
        ct.includes('mpegurl') || pathname.endsWith('.m3u8') || pathname.endsWith('.m3u');

      let firstManifestText: string | null = null;
      let firstBinaryChunk: Uint8Array | null = null;
      let binaryReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

      if (isHls) {
        firstManifestText = await readTextLimited(firstRes, MAX_MANIFEST_BYTES);
        if (!firstManifestText.trimStart().startsWith('#EXTM3U')) {
          isHls = false;
        }
      } else if (
        firstRes.body &&
        (!ct || ct.includes('text/plain') || ct.includes('octet-stream'))
      ) {
        // Peek initial bytes to see if upstream sent an HLS manifest without .m3u8 extension
        binaryReader = firstRes.body.getReader();
        const peek = await binaryReader.read();
        if (!peek.done && peek.value) {
          const head = new TextDecoder('utf-8', { fatal: false }).decode(
            peek.value.subarray(0, Math.min(32, peek.value.byteLength))
          );
          if (head.trimStart().startsWith('#EXTM3U')) {
            isHls = true;
            const chunks: Uint8Array[] = [peek.value];
            let total = peek.value.byteLength;
            while (true) {
              const nxt = await binaryReader.read();
              if (nxt.done) break;
              if (!nxt.value) continue;
              total += nxt.value.byteLength;
              if (total > MAX_MANIFEST_BYTES) break;
              chunks.push(nxt.value);
            }
            const merged = new Uint8Array(total);
            let off = 0;
            for (const c of chunks) {
              merged.set(c, off);
              off += c.byteLength;
            }
            firstManifestText = new TextDecoder('utf-8', { fatal: false }).decode(merged);
            binaryReader = null;
          } else {
            firstBinaryChunk = peek.value;
          }
        }
      }

      if (isHls && firstManifestText) {
        rec.isHlsTs = true;
        rec.segments = [];
        let mediaPlaylistUrl = initialFinalUrl;
        let currentManifestText = firstManifestText;

        // If master playlist, select best variant stream
        if (currentManifestText.includes('#EXT-X-STREAM-INF')) {
          const variantUrl = pickBestVariantPlaylist(currentManifestText, mediaPlaylistUrl);
          if (!variantUrl) {
            throw new Error('استریم قابل ضبطی در مانیفست HLS پیدا نشد.');
          }
          mediaPlaylistUrl = variantUrl;
          const variantRes = await fetchWithSafeRedirects(mediaPlaylistUrl, {
            signal: job.controller.signal,
            referer: options.referer,
            userAgent: options.userAgent,
          });
          if (!variantRes.response.ok) {
            variantRes.response.body?.cancel().catch(() => {});
            throw new Error(`دریافت زیرپلی‌لیست ناموفق بود (HTTP ${variantRes.response.status}).`);
          }
          mediaPlaylistUrl = variantRes.finalUrl;
          currentManifestText = await readTextLimited(variantRes.response, MAX_MANIFEST_BYTES);
        }

        const seenSegments = new Set<string>();
        const seenOrder: string[] = [];
        let consecutiveEmptyPolls = 0;

        while (!job.controller.signal.aborted && !streamErrored) {
          const parsed = parseMediaPlaylistSegments(currentManifestText, mediaPlaylistUrl);
          if (parsed.hasEncryption) {
            throw new Error('استریم‌های رمزگذاری‌شده (DRM/AES) برای ضبط مستقیم پشتیبانی نمی‌شوند.');
          }

          let wroteAny = false;
          // On the very first live poll, start from the last 2 segments so recording starts near live edge
          const startIdx =
            seenSegments.size === 0 && !parsed.isEndList && parsed.segments.length > 3
              ? parsed.segments.length - 2
              : 0;

          for (let i = startIdx; i < parsed.segments.length; i++) {
            if (job.controller.signal.aborted || streamErrored) break;
            const seg = parsed.segments[i];
            if (seenSegments.has(seg.url)) continue;

            const preQuotaErr = checkQuotasBeforeAppend(0);
            if (preQuotaErr) {
              rec.status = 'quota_stopped';
              rec.stopReason = preQuotaErr;
              job.controller.abort();
              break;
            }

            try {
              const segRes = await fetchWithSafeRedirects(seg.url, {
                signal: job.controller.signal,
                referer: options.referer,
                userAgent: options.userAgent,
              });
              if (!segRes.response.ok || !segRes.response.body) {
                segRes.response.body?.cancel().catch(() => {});
                continue;
              }
              const remainingBytes = Math.max(
                0,
                Math.min(
                  25 * 1024 * 1024,
                  maxFileBytes - rec.sizeBytes,
                  maxUserBytes - getUserBytes(rec.ownerEmail),
                  maxServerBytes - getTotalServerBytes()
                )
              );
              if (remainingBytes <= 0) {
                segRes.response.body.cancel().catch(() => {});
                rec.status = 'quota_stopped';
                rec.stopReason = checkQuotasBeforeAppend(1) || 'سقف حجم مجاز پر شد.';
                job.controller.abort();
                break;
              }
              const bytes = await readBinaryLimited(segRes.response, remainingBytes);

              const quotaErr = checkQuotasBeforeAppend(bytes.byteLength);
              if (quotaErr) {
                rec.status = 'quota_stopped';
                rec.stopReason = quotaErr;
                job.controller.abort();
                break;
              }

              const byteOffset = rec.sizeBytes;
              await appendBuffer(bytes);
              if (rec.segments && rec.segments.length < MAX_SEGMENTS_INDEX) {
                rec.segments.push({
                  durationSec: seg.durationSec,
                  byteOffset,
                  byteLength: bytes.byteLength,
                });
                rec.durationSec = rec.segments.reduce((acc, s) => acc + s.durationSec, 0);
              }
              seenSegments.add(seg.url);
              seenOrder.push(seg.url);
              if (seenOrder.length > 500) {
                const old = seenOrder.shift();
                if (old) seenSegments.delete(old);
              }
              wroteAny = true;
            } catch {
              if (job.controller.signal.aborted) break;
            }
          }

          if (job.controller.signal.aborted || streamErrored) break;
          if (parsed.isEndList) {
            rec.status = 'completed';
            break;
          }

          if (!wroteAny) {
            consecutiveEmptyPolls++;
            if (consecutiveEmptyPolls > 20) {
              rec.status = 'stopped';
              rec.stopReason = 'استریم متوقف شد یا سگمنت جدیدی دریافت نشد.';
              break;
            }
          } else {
            consecutiveEmptyPolls = 0;
          }

          const waitMs = Math.max(1200, Math.min(8000, Math.round(parsed.targetDurationSec * 500)));
          await sleepAbortable(waitMs);
          if (job.controller.signal.aborted || streamErrored) break;

          const nextRes = await fetchWithSafeRedirects(mediaPlaylistUrl, {
            signal: job.controller.signal,
            referer: options.referer,
            userAgent: options.userAgent,
          });
          if (!nextRes.response.ok) {
            nextRes.response.body?.cancel().catch(() => {});
            consecutiveEmptyPolls++;
            continue;
          }
          mediaPlaylistUrl = nextRes.finalUrl;
          currentManifestText = await readTextLimited(nextRes.response, MAX_MANIFEST_BYTES);
        }
      } else {
        // Direct continuous stream (MPEG-TS / MP4 / WebM)
        if (ct.includes('mp4') || pathname.endsWith('.mp4')) {
          rec.isHlsTs = false;
          rec.mimeType = 'video/mp4';
        } else if (ct.includes('webm') || pathname.endsWith('.webm')) {
          rec.isHlsTs = false;
          rec.mimeType = 'video/webm';
        } else {
          rec.isHlsTs = true;
          rec.mimeType = 'video/mp2t';
        }

        const reader = binaryReader || firstRes.body?.getReader() || null;
        if (firstBinaryChunk) {
          const qErr = checkQuotasBeforeAppend(firstBinaryChunk.byteLength);
          if (qErr) {
            rec.status = 'quota_stopped';
            rec.stopReason = qErr;
            job.controller.abort();
          } else {
            await appendBuffer(firstBinaryChunk);
          }
        }

        if (reader) {
          try {
            while (!job.controller.signal.aborted && !streamErrored) {
              const { done, value } = await reader.read();
              if (done) {
                rec.status = 'completed';
                break;
              }
              if (!value || value.byteLength === 0) continue;
              const qErr = checkQuotasBeforeAppend(value.byteLength);
              if (qErr) {
                rec.status = 'quota_stopped';
                rec.stopReason = qErr;
                job.controller.abort();
                break;
              }
              await appendBuffer(value);
            }
          } finally {
            reader.cancel().catch(() => {});
          }
        }
      }

      if (rec.status === 'recording') {
        rec.status = job.stoppedByUser ? 'stopped' : 'completed';
        if (job.stopReason && !rec.stopReason) rec.stopReason = job.stopReason;
      }
    } catch (err) {
      if (job.stoppedByUser || rec.status === 'quota_stopped') {
        if (rec.status === 'recording') {
          rec.status = 'stopped';
          rec.stopReason = job.stopReason;
        }
      } else {
        rec.status = 'error';
        rec.stopReason = err instanceof Error ? err.message : 'خطا در ضبط استریم.';
      }
    } finally {
      activeJobs.delete(rec.id);
      rec.endedAtMs = Date.now();
      rec.durationSec = Math.max(rec.durationSec, (rec.endedAtMs - rec.startedAtMs) / 1000);
      await new Promise<void>((resolve) => writeStream.end(resolve));

      // Remove zero-byte failed file cleanly
      if (rec.sizeBytes <= 0 && rec.status === 'error') {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
      persistNow();
    }
  }

  // ==================== CLIENT ROUTES ====================

  app.get('/api/iptv/recordings', async (req: Request, res: Response) => {
    try {
      const auth = await accessControl.resolveRequestChatAuth(req);
      const accessCheck = evaluateUserRecordingAccess(auth);
      const normEmail = auth.authenticated ? auth.email.trim().toLowerCase() : '';
      const quotaMb = auth.authenticated ? getUserQuotaMb(normEmail, auth.isAdmin) : 0;
      const usedBytes = auth.authenticated ? getUserBytes(normEmail) : 0;

      const userRecordings = auth.authenticated
        ? Object.values(state.recordings)
            .filter((r) => r.ownerEmail === normEmail)
            .sort((a, b) => b.startedAtMs - a.startedAtMs)
            .map(serializeRecordingForClient)
        : [];

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        authenticated: auth.authenticated,
        email: normEmail || null,
        canRecord: accessCheck.allowed,
        denyReason: accessCheck.reason || null,
        usedBytes,
        quotaBytes: quotaMb * 1024 * 1024,
        maxPerFileMb: state.settings.maxPerFileMb,
        maxDurationMinutes: state.settings.maxDurationMinutes,
        maxConcurrentPerUser: state.settings.maxConcurrentPerUser,
        recordings: userRecordings,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در دریافت لیست ضبط‌ها.' });
    }
  });

  app.post('/api/iptv/recordings/start', async (req: Request, res: Response) => {
    try {
      const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
      if (!checkMutationCsrf(req, hasBearer)) {
        res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }

      const auth = await accessControl.resolveRequestChatAuth(req);
      const accessCheck = evaluateUserRecordingAccess(auth);
      if (!accessCheck.allowed) {
        res.status(auth.authenticated ? 403 : 401).json({
          ok: false,
          error: accessCheck.reason || 'دسترسی ضبط ندارید.',
        });
        return;
      }

      const normEmail = auth.email.trim().toLowerCase();
      const body = (req.body || {}) as {
        streamUrl?: unknown;
        channelName?: unknown;
        referer?: unknown;
        userAgent?: unknown;
      };

      const rawUrl = typeof body.streamUrl === 'string' ? body.streamUrl.trim() : '';
      let validatedUrl: URL;
      try {
        validatedUrl = await assertSafePublicUrl(rawUrl);
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : 'آدرس استریم معتبر نیست.',
        });
        return;
      }

      // Check concurrency limits
      if (activeJobs.size >= state.settings.maxConcurrentTotal) {
        res.status(429).json({
          ok: false,
          error: `سقف ضبط همزمان کل سرور (${state.settings.maxConcurrentTotal}) پر است. لطفاً کمی بعد تلاش کنید.`,
        });
        return;
      }

      let userActiveCount = 0;
      for (const j of activeJobs.values()) {
        if (j.ownerEmail === normEmail) userActiveCount++;
      }
      if (userActiveCount >= state.settings.maxConcurrentPerUser) {
        res.status(429).json({
          ok: false,
          error: `شما هم‌اکنون در حال ضبط هستید (سقف همزمان هر کاربر: ${state.settings.maxConcurrentPerUser}).`,
        });
        return;
      }

      // Check storage quotas before starting
      const userQuotaMb = getUserQuotaMb(normEmail, auth.isAdmin);
      if (getUserBytes(normEmail) >= userQuotaMb * 1024 * 1024) {
        res.status(403).json({
          ok: false,
          error: `فضای اختصاصی شما (${userQuotaMb} مگابایت) پر شده است. ابتدا بخشی از ضبط‌های قبلی را حذف کنید.`,
        });
        return;
      }
      if (getTotalServerBytes() >= state.settings.maxTotalServerMb * 1024 * 1024) {
        res.status(507).json({
          ok: false,
          error: 'ظرفیت کل فضای ضبط سرور پر شده است.',
        });
        return;
      }

      const id = `rec_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
      const lowerPath = validatedUrl.pathname.toLowerCase();
      const ext: 'ts' | 'mp4' | 'webm' = lowerPath.endsWith('.mp4')
        ? 'mp4'
        : lowerPath.endsWith('.webm')
          ? 'webm'
          : 'ts';

      const rec: StoredIptvRecording = {
        id,
        ownerEmail: normEmail,
        ownerName: auth.displayName || normEmail.split('@')[0] || 'کاربر',
        ownerHash: ownerHashOf(normEmail),
        channelName: sanitizeChannelName(body.channelName),
        sourceUrl: validatedUrl.toString(),
        fileName: `${id}.${ext}`,
        ext,
        mimeType: ext === 'mp4' ? 'video/mp4' : ext === 'webm' ? 'video/webm' : 'video/mp2t',
        status: 'recording',
        startedAtMs: Date.now(),
        endedAtMs: null,
        durationSec: 0,
        sizeBytes: 0,
        isHlsTs: ext === 'ts',
      };

      const job: ActiveRecorderJob = {
        id,
        ownerEmail: normEmail,
        controller: new AbortController(),
        stoppedByUser: false,
      };

      state.recordings[id] = rec;
      activeJobs.set(id, job);
      persistNow();

      const referer = sanitizeHeaderValue(body.referer);
      const userAgent = sanitizeHeaderValue(body.userAgent);
      void runRecordingJob(rec, job, { referer, userAgent, isAdmin: auth.isAdmin });

      res.json({
        ok: true,
        recording: serializeRecordingForClient(rec),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'شروع ضبط با خطا مواجه شد.' });
    }
  });

  app.post('/api/iptv/recordings/:id/stop', async (req: Request, res: Response) => {
    try {
      const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
      if (!checkMutationCsrf(req, hasBearer)) {
        res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }

      const id = String(req.params.id || '');
      if (!REC_ID_RE.test(id)) {
        res.status(400).json({ ok: false, error: 'شناسه ضبط نامعتبر است.' });
        return;
      }

      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated) {
        res.status(401).json({ ok: false, error: 'ابتدا وارد حساب کاربری شوید.' });
        return;
      }

      const rec = state.recordings[id];
      if (!rec || (rec.ownerEmail !== auth.email.trim().toLowerCase() && !auth.isAdmin)) {
        res.status(404).json({ ok: false, error: 'ضبط مورد نظر پیدا نشد.' });
        return;
      }

      stopJobById(id, 'متوقف‌شده توسط کاربر');
      if (rec.status === 'recording') {
        rec.status = 'stopped';
        rec.endedAtMs = Date.now();
        persistNow();
      }
      res.json({ ok: true, recording: serializeRecordingForClient(rec) });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در توقف ضبط.' });
    }
  });

  app.delete('/api/iptv/recordings/:id', async (req: Request, res: Response) => {
    try {
      const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
      if (!checkMutationCsrf(req, hasBearer)) {
        res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }

      const id = String(req.params.id || '');
      if (!REC_ID_RE.test(id)) {
        res.status(400).json({ ok: false, error: 'شناسه ضبط نامعتبر است.' });
        return;
      }

      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated) {
        res.status(401).json({ ok: false, error: 'ابتدا وارد حساب کاربری شوید.' });
        return;
      }

      const rec = state.recordings[id];
      if (!rec || (rec.ownerEmail !== auth.email.trim().toLowerCase() && !auth.isAdmin)) {
        res.status(404).json({ ok: false, error: 'ضبط مورد نظر پیدا نشد.' });
        return;
      }

      deleteRecordingInternal(id);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در حذف فایل ضبط.' });
    }
  });

  // VOD HLS manifest for in-browser playback of recorded .ts files
  app.get('/api/iptv/recordings/:id/playlist.m3u8', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!REC_ID_RE.test(id)) {
      res.status(400).send('Invalid ID');
      return;
    }
    const rec = state.recordings[id];
    if (!rec) {
      res.status(404).send('Not found');
      return;
    }

    const tokenParam = typeof req.query.t === 'string' ? req.query.t : undefined;
    let authorized = verifyMediaToken(id, tokenParam);
    if (!authorized) {
      const auth = await accessControl.resolveRequestChatAuth(req);
      authorized = auth.authenticated && (auth.isAdmin || auth.email.trim().toLowerCase() === rec.ownerEmail);
    }
    if (!authorized) {
      res.status(403).send('Forbidden');
      return;
    }

    const freshToken = tokenParam || signMediaToken(id, Date.now() + TOKEN_TTL_MS);
    const fileUrl = `/api/iptv/recordings/${id}/file?t=${encodeURIComponent(freshToken)}`;
    const segs = rec.segments && rec.segments.length > 0 ? rec.segments : null;
    const maxDur = segs
      ? Math.max(2, Math.ceil(Math.max(...segs.map((s) => s.durationSec))))
      : Math.max(2, Math.ceil(rec.durationSec || 10));

    const lines: string[] = [
      '#EXTM3U',
      '#EXT-X-VERSION:4',
      `#EXT-X-TARGETDURATION:${maxDur}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
    ];

    if (segs) {
      for (const s of segs) {
        lines.push(`#EXTINF:${s.durationSec.toFixed(3)},`);
        lines.push(`#EXT-X-BYTERANGE:${s.byteLength}@${s.byteOffset}`);
        lines.push(fileUrl);
      }
    } else {
      lines.push(`#EXTINF:${Math.max(1, rec.durationSec || 10).toFixed(3)},`);
      lines.push(fileUrl);
    }

    if (rec.status !== 'recording') {
      lines.push('#EXT-X-ENDLIST');
    }

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(lines.join('\n'));
  });

  // Stream / download the recorded file with HTTP Range support
  app.get('/api/iptv/recordings/:id/file', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!REC_ID_RE.test(id)) {
      res.status(400).send('Invalid ID');
      return;
    }
    const rec = state.recordings[id];
    if (!rec) {
      res.status(404).send('Not found');
      return;
    }

    const tokenParam = typeof req.query.t === 'string' ? req.query.t : undefined;
    let authorized = verifyMediaToken(id, tokenParam);
    if (!authorized) {
      const auth = await accessControl.resolveRequestChatAuth(req);
      authorized = auth.authenticated && (auth.isAdmin || auth.email.trim().toLowerCase() === rec.ownerEmail);
    }
    if (!authorized) {
      res.status(403).send('Forbidden');
      return;
    }

    let filePath: string;
    try {
      filePath = resolveRecordingFilePath(rec);
    } catch {
      res.status(400).send('Invalid path');
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).send('File missing');
      return;
    }

    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const isDownload = req.query.download === '1';

    res.setHeader('Content-Type', sanitizeMediaContentType(rec.mimeType, 'video/mp2t'));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');

    if (isDownload) {
      const safeName = sanitizeDownloadFilename(rec.channelName, rec.ext, rec.startedAtMs);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
    if (rangeHeader && fileSize > 0) {
      const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(fileSize - 1, Number(m[2])) : fileSize - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < fileSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const rs = fs.createReadStream(filePath, { start, end });
          req.on('close', () => rs.destroy());
          rs.pipe(res);
          return;
        }
      }
    }

    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const rs = fs.createReadStream(filePath);
    req.on('close', () => rs.destroy());
    rs.pipe(res);
  });

  // ==================== ADMIN ROUTES ====================

  async function requireAdmin(req: Request, res: Response, isMutation: boolean): Promise<boolean> {
    const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
    if (isMutation && !checkMutationCsrf(req, hasBearer)) {
      res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
      return false;
    }
    const auth = await accessControl.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ ok: false, error: 'دسترسی فقط برای مدیران سایت مجاز است.' });
      return false;
    }
    return true;
  }

  function buildAdminSnapshot() {
    const allRecs = Object.values(state.recordings).sort((a, b) => b.startedAtMs - a.startedAtMs);
    const totalUsedBytes = allRecs.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);

    const perUserMap = new Map<
      string,
      {
        email: string;
        displayName: string;
        recordingsCount: number;
        activeCount: number;
        usedBytes: number;
        quotaMb: number;
        accessOverride: 'inherit' | 'allow' | 'deny';
        customQuotaMb: number | null;
      }
    >();

    for (const r of allRecs) {
      let row = perUserMap.get(r.ownerEmail);
      if (!row) {
        const ov = state.settings.userOverrides[r.ownerEmail];
        row = {
          email: r.ownerEmail,
          displayName: r.ownerName,
          recordingsCount: 0,
          activeCount: 0,
          usedBytes: 0,
          quotaMb: ov?.customQuotaMb ?? state.settings.maxPerUserMb,
          accessOverride: ov?.access ?? 'inherit',
          customQuotaMb: ov?.customQuotaMb ?? null,
        };
        perUserMap.set(r.ownerEmail, row);
      }
      row.recordingsCount++;
      row.usedBytes += r.sizeBytes || 0;
      if (r.status === 'recording') row.activeCount++;
    }

    for (const [email, ov] of Object.entries(state.settings.userOverrides)) {
      if (!perUserMap.has(email)) {
        perUserMap.set(email, {
          email,
          displayName: email.split('@')[0] || email,
          recordingsCount: 0,
          activeCount: 0,
          usedBytes: 0,
          quotaMb: ov.customQuotaMb ?? state.settings.maxPerUserMb,
          accessOverride: ov.access,
          customQuotaMb: ov.customQuotaMb,
        });
      }
    }

    return {
      ok: true,
      settings: state.settings,
      stats: {
        totalUsedBytes,
        maxTotalServerBytes: state.settings.maxTotalServerMb * 1024 * 1024,
        totalRecordings: allRecs.length,
        activeRecordings: activeJobs.size,
        usersWithRecordings: new Set(allRecs.map((r) => r.ownerEmail)).size,
      },
      users: Array.from(perUserMap.values()).sort((a, b) => b.usedBytes - a.usedBytes),
      recordings: allRecs.map(serializeRecordingForClient),
    };
  }

  app.get('/api/admin/iptv-recordings', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, false))) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildAdminSnapshot());
  });

  app.put('/api/admin/iptv-recordings/settings', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, true))) return;
    const body = (req.body || {}) as Partial<IptvRecordingSettings>;
    if (
      body.accessMode === 'disabled' ||
      body.accessMode === 'admin_only' ||
      body.accessMode === 'vip' ||
      body.accessMode === 'all_users'
    ) {
      state.settings.accessMode = body.accessMode;
    }
    if (body.maxTotalServerMb !== undefined) {
      state.settings.maxTotalServerMb = clampInt(body.maxTotalServerMb, 50, 200_000, state.settings.maxTotalServerMb);
    }
    if (body.maxPerUserMb !== undefined) {
      state.settings.maxPerUserMb = clampInt(body.maxPerUserMb, 10, 50_000, state.settings.maxPerUserMb);
    }
    if (body.maxPerFileMb !== undefined) {
      state.settings.maxPerFileMb = clampInt(body.maxPerFileMb, 5, 10_000, state.settings.maxPerFileMb);
    }
    if (body.maxDurationMinutes !== undefined) {
      state.settings.maxDurationMinutes = clampInt(body.maxDurationMinutes, 1, 720, state.settings.maxDurationMinutes);
    }
    if (body.maxAllowedUsers !== undefined) {
      state.settings.maxAllowedUsers = clampInt(body.maxAllowedUsers, 0, 10_000, state.settings.maxAllowedUsers);
    }
    if (body.maxConcurrentTotal !== undefined) {
      state.settings.maxConcurrentTotal = clampInt(body.maxConcurrentTotal, 1, 50, state.settings.maxConcurrentTotal);
    }
    if (body.maxConcurrentPerUser !== undefined) {
      state.settings.maxConcurrentPerUser = clampInt(body.maxConcurrentPerUser, 1, 10, state.settings.maxConcurrentPerUser);
    }
    persistNow();
    res.json(buildAdminSnapshot());
  });

  app.put('/api/admin/iptv-recordings/user-override', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, true))) return;
    const body = (req.body || {}) as {
      email?: unknown;
      access?: unknown;
      customQuotaMb?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ ok: false, error: 'آدرس ایمیل کاربر معتبر نیست.' });
      return;
    }
    const access =
      body.access === 'allow' || body.access === 'deny' || body.access === 'inherit'
        ? body.access
        : 'inherit';
    const customQuotaMb =
      body.customQuotaMb === null || body.customQuotaMb === '' || body.customQuotaMb === undefined
        ? null
        : clampInt(body.customQuotaMb, 10, 50_000, state.settings.maxPerUserMb);

    if (access === 'inherit' && customQuotaMb === null) {
      delete state.settings.userOverrides[email];
    } else {
      state.settings.userOverrides[email] = {
        access,
        customQuotaMb,
        updatedAtMs: Date.now(),
      };
    }
    persistNow();
    res.json(buildAdminSnapshot());
  });

  app.post('/api/admin/iptv-recordings/:id/stop', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, true))) return;
    const id = String(req.params.id || '');
    if (!REC_ID_RE.test(id) || !state.recordings[id]) {
      res.status(404).json({ ok: false, error: 'ضبط مورد نظر پیدا نشد.' });
      return;
    }
    stopJobById(id, 'متوقف‌شده توسط مدیر');
    if (state.recordings[id].status === 'recording') {
      state.recordings[id].status = 'stopped';
      state.recordings[id].endedAtMs = Date.now();
      persistNow();
    }
    res.json(buildAdminSnapshot());
  });

  app.delete('/api/admin/iptv-recordings/:id', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, true))) return;
    const id = String(req.params.id || '');
    if (!REC_ID_RE.test(id) || !state.recordings[id]) {
      res.status(404).json({ ok: false, error: 'ضبط مورد نظر پیدا نشد.' });
      return;
    }
    deleteRecordingInternal(id);
    res.json(buildAdminSnapshot());
  });

  app.delete('/api/admin/iptv-recordings/user/:email', async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res, true))) return;
    const email = decodeURIComponent(String(req.params.email || '')).trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ ok: false, error: 'ایمیل نامعتبر است.' });
      return;
    }
    const ids = Object.values(state.recordings)
      .filter((r) => r.ownerEmail === email)
      .map((r) => r.id);
    for (const id of ids) {
      deleteRecordingInternal(id);
    }
    res.json(buildAdminSnapshot());
  });

  // ==================== USER IPTV LIBRARY (PLAYLIST + FULL-URL FAVORITES) ====================

  interface StoredIptvChannel {
    id: string;
    name: string;
    url: string;
    group: string;
    logo?: string;
    referer?: string;
    userAgent?: string;
  }

  interface StoredIptvLibrary {
    version: 1;
    playlistUrl: string;
    channels: StoredIptvChannel[];
    favoriteChannels: StoredIptvChannel[];
    activeChannel: StoredIptvChannel | null;
    updatedAtMs: number;
  }

  const libraryRoot = path.resolve(cacheDir, 'iptv-library');
  if (!fs.existsSync(libraryRoot)) {
    fs.mkdirSync(libraryRoot, { recursive: true });
  }

  const MAX_SAVED_PLAYLIST_CHANNELS = 2500;
  const MAX_SAVED_FAVORITES = 1000;

  function sanitizeHttpUrl(raw: unknown, maxLen = 2048): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > maxLen || /[\r\n\0]/.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return trimmed;
    } catch {
      return null;
    }
  }

  function sanitizePlainText(raw: unknown, maxLen: number, fallback: string): string {
    if (typeof raw !== 'string') return fallback;
    const cleaned = raw.replace(/[\r\n\t\0]+/g, ' ').trim().slice(0, maxLen);
    return cleaned || fallback;
  }

  function sanitizeStoredChannel(raw: unknown, idx: number): StoredIptvChannel | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const url = sanitizeHttpUrl(obj.url, 2048);
    if (!url) return null;

    const id = sanitizePlainText(obj.id, 120, `ch_${idx}`);
    const name = sanitizePlainText(obj.name, 160, 'شبکه');
    const group = sanitizePlainText(obj.group, 80, 'عمومی');
    const logo = sanitizeHttpUrl(obj.logo, 1024) ?? undefined;
    const referer = sanitizeHttpUrl(obj.referer, 1024) ?? undefined;
    const userAgent = sanitizeHeaderValue(typeof obj.userAgent === 'string' ? obj.userAgent : undefined, 256);

    const out: StoredIptvChannel = { id, name, url, group };
    if (logo) out.logo = logo;
    if (referer) out.referer = referer;
    if (userAgent) out.userAgent = userAgent;
    return out;
  }

  function sanitizeChannelArray(raw: unknown, maxCount: number): StoredIptvChannel[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: StoredIptvChannel[] = [];
    for (let i = 0; i < raw.length && out.length < maxCount; i++) {
      const ch = sanitizeStoredChannel(raw[i], i);
      if (!ch || seen.has(ch.url)) continue;
      seen.add(ch.url);
      out.push(ch);
    }
    return out;
  }

  function resolveUserLibraryPath(email: string): string {
    const hash = ownerHashOf(email);
    const resolved = path.resolve(libraryRoot, `${hash}.json`);
    if (!resolved.startsWith(libraryRoot + path.sep)) {
      throw new Error('مسیر فایل کتابخانه نامعتبر است.');
    }
    return resolved;
  }

  function readUserLibrary(email: string): StoredIptvLibrary | null {
    try {
      const filePath = resolveUserLibraryPath(email);
      if (!fs.existsSync(filePath)) return null;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<StoredIptvLibrary>;
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        version: 1,
        playlistUrl: sanitizeHttpUrl(parsed.playlistUrl, 2048) ?? '',
        channels: sanitizeChannelArray(parsed.channels, MAX_SAVED_PLAYLIST_CHANNELS),
        favoriteChannels: sanitizeChannelArray(parsed.favoriteChannels, MAX_SAVED_FAVORITES),
        activeChannel: parsed.activeChannel ? sanitizeStoredChannel(parsed.activeChannel, 0) : null,
        updatedAtMs:
          typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
            ? parsed.updatedAtMs
            : 0,
      };
    } catch {
      return null;
    }
  }

  function writeUserLibrary(email: string, library: StoredIptvLibrary): void {
    const filePath = resolveUserLibraryPath(email);
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(library), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  app.get('/api/iptv/library', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated || !auth.email) {
        res.json({ ok: true, authenticated: false, library: null });
        return;
      }
      const library = readUserLibrary(auth.email);
      res.json({ ok: true, authenticated: true, library });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در بازیابی پلی‌لیست و علاقه‌مندی‌ها.' });
    }
  });

  app.put('/api/iptv/library', async (req: Request, res: Response) => {
    try {
      const hasBearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
      if (!checkMutationCsrf(req, hasBearer)) {
        res.status(403).json({ ok: false, error: 'درخواست نامعتبر است.' });
        return;
      }
      const auth = await accessControl.resolveRequestChatAuth(req);
      if (!auth.authenticated || !auth.email) {
        res.status(401).json({ ok: false, error: 'برای ذخیره روی حساب کاربری باید وارد شوید.' });
        return;
      }

      const body = (req.body || {}) as {
        playlistUrl?: unknown;
        channels?: unknown;
        favoriteChannels?: unknown;
        activeChannel?: unknown;
      };

      const rawPlaylistUrl = typeof body.playlistUrl === 'string' ? body.playlistUrl.trim() : '';
      const playlistUrl = rawPlaylistUrl ? sanitizeHttpUrl(rawPlaylistUrl, 2048) ?? '' : '';
      const channels = sanitizeChannelArray(body.channels, MAX_SAVED_PLAYLIST_CHANNELS);
      const favoriteChannels = sanitizeChannelArray(body.favoriteChannels, MAX_SAVED_FAVORITES);
      const activeChannel = body.activeChannel ? sanitizeStoredChannel(body.activeChannel, 0) : null;
      const updatedAtMs = Date.now();

      const library: StoredIptvLibrary = {
        version: 1,
        playlistUrl,
        channels,
        favoriteChannels,
        activeChannel,
        updatedAtMs,
      };

      writeUserLibrary(auth.email, library);
      res.json({ ok: true, updatedAtMs });
    } catch {
      res.status(500).json({ ok: false, error: 'خطا در ذخیره پلی‌لیست و علاقه‌مندی‌ها.' });
    }
  });
}
