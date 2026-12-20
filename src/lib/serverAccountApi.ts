import type { ChartDrawing } from '../types/drawings';
import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import type { LanguageCode } from './i18n/languages';
import type { PersistedWorkspace, SavedPineScript } from './userStorage';

export interface ServerAccountUser {
  id: string;
  email: string;
  displayName: string;
  language?: LanguageCode;
}

export interface AuthPolicyInfo {
  registrationEnabled: boolean;
  registrationClosedMessage: string;
  requireEmailVerification: boolean;
  gmailOnlyRegistration: boolean;
  smtpConfigured: boolean;
}

export interface ServerUserDataResponse {
  scripts: SavedPineScript[];
  workspace: Partial<PersistedWorkspace> | null;
  drawings: Record<string, ChartDrawing[]>;
  profiles: unknown[];
}

async function parseJsonSafe<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return {} as T & { error?: string };
  }
}

export async function apiGetMe(): Promise<ServerAccountUser | null> {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe<{ user?: ServerAccountUser | null }>(res);
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function apiGetAuthPolicy(): Promise<AuthPolicyInfo> {
  const fallback: AuthPolicyInfo = {
    registrationEnabled: true,
    registrationClosedMessage:
      'ثبت‌نام کاربر جدید در حال حاضر موقتاً غیرفعال است. در صورت نیاز می‌توانید از بخش پشتیبانی بدون ورود با مدیر سایت در ارتباط باشید.',
    requireEmailVerification: false,
    gmailOnlyRegistration: true,
    smtpConfigured: false,
  };
  try {
    const res = await fetch('/api/auth/policy', {
      method: 'GET',
      credentials: 'include',
    });
    if (!res.ok) {
      return fallback;
    }
    const data = await parseJsonSafe<Partial<AuthPolicyInfo>>(res);
    return {
      registrationEnabled: data.registrationEnabled !== false,
      registrationClosedMessage:
        typeof data.registrationClosedMessage === 'string' && data.registrationClosedMessage.trim()
          ? data.registrationClosedMessage.trim()
          : fallback.registrationClosedMessage,
      requireEmailVerification: data.requireEmailVerification === true,
      gmailOnlyRegistration: data.gmailOnlyRegistration !== false,
      smtpConfigured: Boolean(data.smtpConfigured),
    };
  } catch {
    return fallback;
  }
}

export async function apiRequestRegisterCode(
  email: string,
  password: string,
  displayName?: string,
  language?: LanguageCode
): Promise<{ ok: true; email: string; expiresInSec: number; cooldownSec: number }> {
  const res = await fetch('/api/auth/register/request-code', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email, password, displayName, language }),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    email?: string;
    expiresInSec?: number;
    cooldownSec?: number;
    retryAfterSec?: number;
  }>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'ارسال کد تایید به جیمیل ناموفق بود.');
  }
  return {
    ok: true,
    email: data.email || email,
    expiresInSec: data.expiresInSec ?? 600,
    cooldownSec: data.cooldownSec ?? 60,
  };
}

export async function apiVerifyRegisterCode(
  email: string,
  code: string
): Promise<ServerAccountUser> {
  const res = await fetch('/api/auth/register/verify-code', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email, code }),
  });
  const data = await parseJsonSafe<{ user?: ServerAccountUser }>(res);
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'تایید کد ناموفق بود.');
  }
  return data.user;
}

export async function apiRequestPasswordResetCode(
  email: string
): Promise<{ ok: true; message: string; cooldownSec: number }> {
  const res = await fetch('/api/auth/password-reset/request-code', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email }),
  });
  const data = await parseJsonSafe<{ ok?: boolean; message?: string; cooldownSec?: number }>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'ارسال کد بازیابی رمز عبور ناموفق بود.');
  }
  return {
    ok: true,
    message: data.message || 'کد بازیابی ۶ رقمی به جیمیل شما ارسال شد.',
    cooldownSec: data.cooldownSec ?? 60,
  };
}

export async function apiConfirmPasswordReset(
  email: string,
  code: string,
  newPassword: string
): Promise<ServerAccountUser> {
  const res = await fetch('/api/auth/password-reset/confirm', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email, code, newPassword }),
  });
  const data = await parseJsonSafe<{ ok?: boolean; user?: ServerAccountUser }>(res);
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'بازنشانی رمز عبور ناموفق بود.');
  }
  return data.user;
}

export async function apiRegister(
  email: string,
  password: string,
  displayName?: string,
  language?: LanguageCode
): Promise<ServerAccountUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email, password, displayName, language }),
  });
  const data = await parseJsonSafe<{ user?: ServerAccountUser }>(res);
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Registration failed. Please try again.');
  }
  return data.user;
}

export async function apiLogin(email: string, password: string): Promise<ServerAccountUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ email, password }),
  });
  const data = await parseJsonSafe<{ user?: ServerAccountUser }>(res);
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'ورود ناموفق بود. جیمیل و رمز عبور را بررسی کنید.');
  }
  return data.user;
}

export async function apiLogout(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'ETHLab',
      },
    });
  } catch {
    // ignore network failure during sign-out
  }
}

export async function apiGetUserData(): Promise<ServerUserDataResponse> {
  const res = await fetch('/api/user/data', {
    method: 'GET',
    credentials: 'include',
  });
  const data = await parseJsonSafe<{
    scripts?: Array<Omit<SavedPineScript, 'source'>>;
    workspace?: Partial<PersistedWorkspace> | null;
    drawings?: Record<string, ChartDrawing[]>;
    profiles?: unknown[];
  }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت اطلاعات حساب از سرور.');
  }
  const scripts: SavedPineScript[] = Array.isArray(data.scripts)
    ? data.scripts.map((s) => ({
        id: String(s.id || ''),
        name: String(s.name || 'استراتژی'),
        description: String(s.description || ''),
        code: String(s.code || ''),
        createdAtMs: typeof s.createdAtMs === 'number' ? s.createdAtMs : Date.now(),
        updatedAtMs: typeof s.updatedAtMs === 'number' ? s.updatedAtMs : Date.now(),
        source: 'cloud' as const,
      }))
    : [];
  return {
    scripts,
    workspace: data.workspace ?? null,
    drawings: data.drawings && typeof data.drawings === 'object' ? data.drawings : {},
    profiles: Array.isArray(data.profiles) ? data.profiles : [],
  };
}

export async function apiSaveServerScript(payload: {
  id?: string;
  name: string;
  description: string;
  code: string;
}): Promise<{ script: SavedPineScript; scripts: SavedPineScript[] }> {
  const res = await fetch('/api/user/scripts', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    script?: Omit<SavedPineScript, 'source'>;
    scripts?: Array<Omit<SavedPineScript, 'source'>>;
  }>(res);
  if (!res.ok || !data.script) {
    throw new Error(data.error || 'خطا در ذخیره استراتژی روی سرور.');
  }
  const mapItem = (s: Omit<SavedPineScript, 'source'>): SavedPineScript => ({
    ...s,
    source: 'cloud' as const,
  });
  return {
    script: mapItem(data.script),
    scripts: Array.isArray(data.scripts) ? data.scripts.map(mapItem) : [mapItem(data.script)],
  };
}

export async function apiDeleteServerScript(scriptId: string): Promise<SavedPineScript[]> {
  const res = await fetch(`/api/user/scripts/${encodeURIComponent(scriptId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'ETHLab',
    },
  });
  const data = await parseJsonSafe<{ scripts?: Array<Omit<SavedPineScript, 'source'>> }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف استراتژی از سرور.');
  }
  return Array.isArray(data.scripts)
    ? data.scripts.map((s) => ({ ...s, source: 'cloud' as const }))
    : [];
}

export async function apiSaveServerLanguage(language: LanguageCode): Promise<void> {
  const res = await fetch('/api/user/language', {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ language }),
  });
  if (!res.ok) {
    const data = await parseJsonSafe<Record<string, unknown>>(res);
    throw new Error(data.error || 'Failed to save language preference.');
  }
}

export async function apiSaveServerWorkspace(workspace: {
  activeScriptId: string;
  draftScript: string;
  timeframe: Timeframe;
  settings: BacktestSettings;
  activePair: MarketPair;
  language?: LanguageCode;
}): Promise<void> {
  const res = await fetch('/api/user/workspace', {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify(workspace),
  });
  if (!res.ok) {
    const data = await parseJsonSafe<Record<string, unknown>>(res);
    throw new Error(data.error || 'Failed to save settings on server.');
  }
}

export async function apiSaveServerDrawings(
  pairKey: string,
  drawings: ChartDrawing[]
): Promise<void> {
  const safeKey = pairKey.replace(/[^a-zA-Z0-9_:\-]/g, '_').slice(0, 180) || 'default';
  const res = await fetch(`/api/user/drawings/${encodeURIComponent(safeKey)}`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ drawings: drawings.slice(-200) }),
  });
  if (!res.ok) {
    const data = await parseJsonSafe<Record<string, unknown>>(res);
    throw new Error(data.error || 'خطا در ذخیره ترسیم‌های چارت روی سرور.');
  }
}

export async function apiSaveServerProfiles(profiles: unknown[]): Promise<void> {
  const res = await fetch('/api/user/profiles', {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ profiles }),
  });
  if (!res.ok) {
    const data = await parseJsonSafe<Record<string, unknown>>(res);
    throw new Error(data.error || 'خطا در ذخیره بکاپ پروفایل‌ها روی سرور.');
  }
}
