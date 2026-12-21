import { auth } from './firebase';
import type { IptvChannel } from './m3uParser';

export type IptvRecordingAccessMode = 'disabled' | 'admin_only' | 'vip' | 'all_users';

export interface ServerIptvLibrary {
  playlistUrl: string;
  channels: IptvChannel[];
  favoriteChannels: IptvChannel[];
  activeChannel: IptvChannel | null;
  updatedAtMs: number;
}

export interface ServerIptvLibraryResponse {
  ok: boolean;
  authenticated: boolean;
  library: ServerIptvLibrary | null;
}

export interface ClientIptvRecording {
  id: string;
  ownerEmail: string;
  ownerName: string;
  channelName: string;
  ext: 'ts' | 'mp4' | 'webm';
  status: 'recording' | 'completed' | 'stopped' | 'quota_stopped' | 'error';
  stopReason?: string;
  startedAtMs: number;
  endedAtMs: number | null;
  durationSec: number;
  sizeBytes: number;
  isHlsTs: boolean;
  playUrl: string;
  downloadUrl: string;
}

export interface ClientIptvRecordingsPayload {
  ok: boolean;
  authenticated: boolean;
  email: string | null;
  canRecord: boolean;
  denyReason: string | null;
  usedBytes: number;
  quotaBytes: number;
  maxPerFileMb: number;
  maxDurationMinutes: number;
  maxConcurrentPerUser: number;
  recordings: ClientIptvRecording[];
}

export interface AdminIptvRecordingUserOverride {
  access: 'inherit' | 'allow' | 'deny';
  customQuotaMb: number | null;
  updatedAtMs: number;
}

export interface AdminIptvRecordingSettings {
  accessMode: IptvRecordingAccessMode;
  maxTotalServerMb: number;
  maxPerUserMb: number;
  maxPerFileMb: number;
  maxDurationMinutes: number;
  maxAllowedUsers: number;
  maxConcurrentTotal: number;
  maxConcurrentPerUser: number;
  userOverrides: Record<string, AdminIptvRecordingUserOverride>;
}

export interface AdminIptvRecordingUserRow {
  email: string;
  displayName: string;
  recordingsCount: number;
  activeCount: number;
  usedBytes: number;
  quotaMb: number;
  accessOverride: 'inherit' | 'allow' | 'deny';
  customQuotaMb: number | null;
}

export interface AdminIptvRecordingsSnapshot {
  ok: boolean;
  settings: AdminIptvRecordingSettings;
  stats: {
    totalUsedBytes: number;
    maxTotalServerBytes: number;
    totalRecordings: number;
    activeRecordings: number;
    usersWithRecordings: number;
  };
  users: AdminIptvRecordingUserRow[];
  recordings: ClientIptvRecording[];
}

async function buildHeaders(isMutation: boolean): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (isMutation) {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'ETHLab';
  }
  try {
    const fbUser = auth.currentUser;
    if (fbUser) {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    }
  } catch {
    // fallback to session cookie
  }
  return headers;
}

async function parseJson<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return {} as T & { error?: string };
  }
}

export function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDurationClock(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// ==================== CLIENT API ====================

export async function apiGetMyIptvRecordings(): Promise<ClientIptvRecordingsPayload> {
  const headers = await buildHeaders(false);
  const res = await fetch('/api/iptv/recordings', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<ClientIptvRecordingsPayload>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست ضبط‌ها.');
  }
  return data;
}

export async function apiStartIptvRecording(input: {
  streamUrl: string;
  channelName: string;
  referer?: string;
  userAgent?: string;
}): Promise<ClientIptvRecording> {
  const headers = await buildHeaders(true);
  const res = await fetch('/api/iptv/recordings/start', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ ok?: boolean; recording?: ClientIptvRecording }>(res);
  if (!res.ok || !data.ok || !data.recording) {
    throw new Error(data.error || 'شروع ضبط ناموفق بود.');
  }
  return data.recording;
}

export async function apiStopIptvRecording(id: string): Promise<ClientIptvRecording> {
  const headers = await buildHeaders(true);
  const res = await fetch(`/api/iptv/recordings/${encodeURIComponent(id)}/stop`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<{ ok?: boolean; recording?: ClientIptvRecording }>(res);
  if (!res.ok || !data.ok || !data.recording) {
    throw new Error(data.error || 'توقف ضبط ناموفق بود.');
  }
  return data.recording;
}

export async function apiDeleteIptvRecording(id: string): Promise<void> {
  const headers = await buildHeaders(true);
  const res = await fetch(`/api/iptv/recordings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<{ ok?: boolean }>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'حذف فایل ضبط ناموفق بود.');
  }
}

export async function apiGetMyIptvLibrary(): Promise<ServerIptvLibraryResponse> {
  const headers = await buildHeaders(false);
  const res = await fetch('/api/iptv/library', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<ServerIptvLibraryResponse>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'خطا در دریافت پلی‌لیست ذخیره‌شده.');
  }
  return data;
}

export async function apiSaveMyIptvLibrary(payload: {
  playlistUrl: string;
  channels: IptvChannel[];
  favoriteChannels: IptvChannel[];
  activeChannel: IptvChannel | null;
}): Promise<{ ok: boolean; updatedAtMs: number }> {
  const headers = await buildHeaders(true);
  // Keep request safely under the 1MB JSON body limit without ever dropping favorites
  const MAX_BODY_CHARS = 880_000;
  let channelsToSend = payload.channels.slice(0, 2500);
  let serialized = JSON.stringify({
    playlistUrl: payload.playlistUrl,
    channels: channelsToSend,
    favoriteChannels: payload.favoriteChannels,
    activeChannel: payload.activeChannel,
  });
  while (serialized.length > MAX_BODY_CHARS && channelsToSend.length > 50) {
    channelsToSend = channelsToSend.slice(0, Math.floor(channelsToSend.length * 0.7));
    serialized = JSON.stringify({
      playlistUrl: payload.playlistUrl,
      channels: channelsToSend,
      favoriteChannels: payload.favoriteChannels,
      activeChannel: payload.activeChannel,
    });
  }

  const res = await fetch('/api/iptv/library', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: serialized,
  });
  const data = await parseJson<{ ok?: boolean; updatedAtMs?: number }>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'ذخیره پلی‌لیست روی سرور ناموفق بود.');
  }
  return { ok: true, updatedAtMs: data.updatedAtMs ?? Date.now() };
}

// ==================== ADMIN API ====================

export async function apiAdminGetIptvRecordings(): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(false);
  const res = await fetch('/api/admin/iptv-recordings', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'خطا در دریافت اطلاعات ضبط‌های IPTV.');
  }
  return data;
}

export async function apiAdminUpdateIptvSettings(
  patch: Partial<Omit<AdminIptvRecordingSettings, 'userOverrides'>>
): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(true);
  const res = await fetch('/api/admin/iptv-recordings/settings', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'ذخیره تنظیمات ضبط IPTV ناموفق بود.');
  }
  return data;
}

export async function apiAdminSetIptvUserOverride(input: {
  email: string;
  access: 'inherit' | 'allow' | 'deny';
  customQuotaMb: number | null;
}): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(true);
  const res = await fetch('/api/admin/iptv-recordings/user-override', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'ثبت محدودیت اختصاصی کاربر ناموفق بود.');
  }
  return data;
}

export async function apiAdminStopIptvRecording(id: string): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(true);
  const res = await fetch(`/api/admin/iptv-recordings/${encodeURIComponent(id)}/stop`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'توقف ضبط ناموفق بود.');
  }
  return data;
}

export async function apiAdminDeleteIptvRecording(id: string): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(true);
  const res = await fetch(`/api/admin/iptv-recordings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'حذف فایل ضبط ناموفق بود.');
  }
  return data;
}

export async function apiAdminDeleteUserIptvRecordings(
  email: string
): Promise<AdminIptvRecordingsSnapshot> {
  const headers = await buildHeaders(true);
  const res = await fetch(`/api/admin/iptv-recordings/user/${encodeURIComponent(email)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJson<AdminIptvRecordingsSnapshot>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'پاک‌سازی ضبط‌های کاربر ناموفق بود.');
  }
  return data;
}
