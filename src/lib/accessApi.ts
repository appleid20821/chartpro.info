import { auth } from './firebase';
import type {
  AdminApiHealth,
  AdminApiItem,
  AdminDashboardPayload,
  AdminIranProxyStatus,
  AdminIranProxyTestResult,
  AdminIranProxyUpdateInput,
  AdminPasswordResetResult,
  AdminSavedScriptRecord,
  AuthMailSupportPatch,
  AuthMailSupportSettingsView,
  DebugConsoleState,
  OptimizerJobStatus,
  OptimizerObjective,
  OptimizerParamInput,
  OptimizerServerHardwareInfo,
  PineCatalogAdminPayload,
  PineCatalogScript,
  PineLibraryRecord,
  SavedSshConfigView,
  SiteFeatureAccessMode,
  SiteFeatureId,
  SiteFeaturePolicyPayload,
  SiteSeoSettings,
  SshDeployConfigInput,
  SshDeployJobStatus,
  SshTestResult,
  UserAccessStatus,
} from '../types/access';
import type { BacktestSettings } from '../types/market';

async function buildAuthHeaders(isMutation: boolean, walletAddress?: string | null): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (isMutation) {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'ETHLab';
  }
  if (walletAddress) {
    headers['X-Wallet-Address'] = walletAddress;
  }
  try {
    const fbUser = auth.currentUser;
    if (fbUser) {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }
    }
  } catch {
    // fallback to server session cookie if present
  }
  return headers;
}

async function parseJsonSafe<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return {} as T & { error?: string };
  }
}

export async function apiGetAccessStatus(walletAddress?: string | null): Promise<UserAccessStatus> {
  const qs = walletAddress ? `?wallet=${encodeURIComponent(walletAddress)}` : '';
  const headers = await buildAuthHeaders(false, walletAddress);
  const retryDelaysMs = [450, 1100];
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      const res = await fetch(`/api/access/status${qs}`, {
        method: 'GET',
        credentials: 'include',
        headers,
      });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < retryDelaysMs.length) {
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
        continue;
      }
      const data = await parseJsonSafe<UserAccessStatus>(res);
      if (!res.ok) {
        throw new Error(data.error || 'خطا در بررسی سطح دسترسی');
      }
      return data;
    } catch (err) {
      lastErr = err;
      const isNetworkErr = err instanceof TypeError;
      if (isNetworkErr && attempt < retryDelaysMs.length) {
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('خطا در بررسی سطح دسترسی');
}

export async function apiRegisterConnectedWallet(payload: {
  address: string;
  walletName: string;
  brand: string;
}): Promise<UserAccessStatus> {
  const headers = await buildAuthHeaders(true, payload.address);
  const res = await fetch('/api/access/wallet-connect', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<UserAccessStatus>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ثبت اتصال ولت');
  }
  return data;
}

export async function apiGetAdminOverview(): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/overview', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'دسترسی به پنل مدیریت مجاز نیست.');
  }
  return data;
}

export async function apiAdminSetUserTier(payload: {
  email: string;
  tier: 'premium' | 'free' | 'auto';
  durationDays?: number;
  permanent?: boolean;
  note?: string;
}): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/users/tier', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ذخیره سطح دسترسی کاربر.');
  }
  return data;
}

export async function apiAdminSaveTokenGate(payload: {
  enabled: boolean;
  chainId: string;
  contractAddress: string;
  minAmount: number;
  tokenSymbol?: string;
}): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/token-gate', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ذخیره تنظیمات توکن‌گیت.');
  }
  return data;
}

export async function apiAdminRecheckWallets(): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/wallets/recheck', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بررسی مجدد ولت‌ها.');
  }
  return data;
}

export async function apiAdminAddAdmin(payload: {
  type: 'email' | 'wallet';
  value: string;
  label?: string;
}): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/admins', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در افزودن مدیر جدید.');
  }
  return data;
}

export async function apiAdminRemoveAdmin(
  type: 'email' | 'wallet',
  value: string
): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(
    `/api/admin/admins/${encodeURIComponent(type)}/${encodeURIComponent(value)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers,
    }
  );
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف مدیر.');
  }
  return data;
}

export async function apiRequestWalletAdminChallenge(
  address: string
): Promise<{ message: string; nonce: string }> {
  const headers = await buildAuthHeaders(true, address);
  const res = await fetch('/api/access/wallet-admin/challenge', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ address }),
  });
  const data = await parseJsonSafe<{ message?: string; nonce?: string }>(res);
  if (!res.ok || !data.message || !data.nonce) {
    throw new Error(data.error || 'خطا در دریافت چالش ورود مدیر با ولت.');
  }
  return { message: data.message, nonce: data.nonce };
}

export async function apiVerifyWalletAdminSignature(
  address: string,
  signature: string
): Promise<UserAccessStatus> {
  const headers = await buildAuthHeaders(true, address);
  const res = await fetch('/api/access/wallet-admin/verify', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ address, signature }),
  });
  const data = await parseJsonSafe<UserAccessStatus>(res);
  if (!res.ok) {
    throw new Error(data.error || 'تایید امضای مدیر با ولت ناموفق بود.');
  }
  return data;
}

export async function apiLogoutWalletAdmin(): Promise<void> {
  try {
    const headers = await buildAuthHeaders(true);
    await fetch('/api/access/wallet-admin/logout', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // ignore
  }
}

export async function apiAdminDeleteUser(email: string): Promise<AdminDashboardPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/users/${encodeURIComponent(email)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<AdminDashboardPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف کاربر.');
  }
  return data;
}

export async function apiAdminGetScripts(): Promise<AdminSavedScriptRecord[]> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/scripts', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ scripts?: AdminSavedScriptRecord[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست اسکریپت‌های ذخیره‌شده.');
  }
  return Array.isArray(data.scripts) ? data.scripts : [];
}

export async function apiAdminDeleteScript(
  ownerId: string,
  scriptId: string
): Promise<AdminSavedScriptRecord[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(
    `/api/admin/scripts/${encodeURIComponent(ownerId)}/${encodeURIComponent(scriptId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers,
    }
  );
  const data = await parseJsonSafe<{ scripts?: AdminSavedScriptRecord[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف اسکریپت.');
  }
  return Array.isArray(data.scripts) ? data.scripts : [];
}

export async function apiAdminGetApis(): Promise<AdminApiItem[]> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/apis', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ apis?: AdminApiItem[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست APIهای متصل.');
  }
  return Array.isArray(data.apis) ? data.apis : [];
}

export async function apiAdminUpdateApi(
  id: string,
  patch: import('../types/access').AdminApiUpdatePatch
): Promise<AdminApiItem[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/apis/${encodeURIComponent(id)}`, {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonSafe<{ apis?: AdminApiItem[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ذخیره تنظیمات API.');
  }
  return Array.isArray(data.apis) ? data.apis : [];
}

export async function apiAdminTestApi(
  id: string
): Promise<{ health: AdminApiHealth; apis: AdminApiItem[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/apis/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ health?: AdminApiHealth; apis?: AdminApiItem[] }>(res);
  if (!res.ok || !data.health) {
    throw new Error(data.error || 'خطا در تست اتصال API.');
  }
  return { health: data.health, apis: Array.isArray(data.apis) ? data.apis : [] };
}

export async function apiAdminTestAllApis(): Promise<AdminApiItem[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/apis/test-all', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ apis?: AdminApiItem[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در تست همه APIها.');
  }
  return Array.isArray(data.apis) ? data.apis : [];
}

export async function apiAdminClearApiCache(): Promise<{
  clearedMemoryEntries: number;
  clearedDiskFiles: number;
}> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/apis/clear-cache', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ clearedMemoryEntries?: number; clearedDiskFiles?: number }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در پاکسازی کش سرور.');
  }
  return {
    clearedMemoryEntries: data.clearedMemoryEntries ?? 0,
    clearedDiskFiles: data.clearedDiskFiles ?? 0,
  };
}

export async function apiAdminUpdateFeatureGate(
  featureId: SiteFeatureId,
  payload:
    | { mode: 'manual'; access: SiteFeatureAccessMode }
    | { mode: 'timed'; access: SiteFeatureAccessMode; durationMinutes: number }
    | { mode: 'clear_timed' }
): Promise<SiteFeaturePolicyPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/feature-gates/${encodeURIComponent(featureId)}`, {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ sitePolicy?: SiteFeaturePolicyPayload }>(res);
  if (!res.ok || !data.sitePolicy) {
    throw new Error(data.error || 'خطا در به‌روزرسانی سطح دسترسی بخش.');
  }
  return data.sitePolicy;
}

export async function apiAdminBulkFeatureGates(payload: {
  action: 'all_free' | 'all_vip' | 'timed_all_free' | 'timed_all_vip' | 'reset_defaults';
  durationMinutes?: number;
}): Promise<SiteFeaturePolicyPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/feature-gates/bulk', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ sitePolicy?: SiteFeaturePolicyPayload }>(res);
  if (!res.ok || !data.sitePolicy) {
    throw new Error(data.error || 'خطا در اعمال تغییرات گروهی.');
  }
  return data.sitePolicy;
}

export async function apiAdminSetChatMenuEnabled(enabled: boolean): Promise<SiteFeaturePolicyPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/site-settings/chat-menu', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify({ enabled }),
  });
  const data = await parseJsonSafe<{ sitePolicy?: SiteFeaturePolicyPayload }>(res);
  if (!res.ok || !data.sitePolicy) {
    throw new Error(data.error || 'خطا در تغییر وضعیت منوی چت روم.');
  }
  return data.sitePolicy;
}

export async function apiAdminUpdateTabLimits(
  freeMaxTabs: number,
  vipMaxTabs: number
): Promise<SiteFeaturePolicyPayload> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/site-settings/tab-limits', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify({ freeMaxTabs, vipMaxTabs }),
  });
  const data = await parseJsonSafe<{ sitePolicy?: SiteFeaturePolicyPayload }>(res);
  if (!res.ok || !data.sitePolicy) {
    throw new Error(data.error || 'خطا در ذخیره سقف تب‌های سایت.');
  }
  return data.sitePolicy;
}

export async function apiAdminGetBackups(): Promise<{ settings: any; backups: any[] }> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/backups', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست بکاپ‌ها.');
  }
  return { settings: data.settings, backups: data.backups || [] };
}

export async function apiAdminCreateBackup(label?: string): Promise<{ settings: any; backups: any[]; backup: any }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/create', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ label }),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ایجاد بکاپ سرور.');
  }
  return { settings: data.settings, backups: data.backups || [], backup: data.backup };
}

export async function apiAdminCreateFullBackup(label?: string): Promise<{ settings: any; backups: any[]; backup: any }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/create-full', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ label }),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ایجاد بکاپ کامل کل سایت.');
  }
  return { settings: data.settings, backups: data.backups || [], backup: data.backup };
}

export async function apiAdminRestoreBackup(backupId?: string, payload?: any): Promise<void> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/restore', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ backupId, payload }),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بازنشانی بکاپ.');
  }
}

export async function apiAdminRestoreFullBackupById(backupId: string): Promise<{ restoredFiles: number; message: string }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/restore-full', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ backupId }),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بازنشانی بکاپ کامل کل سایت.');
  }
  return { restoredFiles: data.restoredFiles ?? 0, message: data.message || 'بکاپ کامل بازنشانی شد.' };
}

export async function apiAdminRestoreFullBackupUpload(archiveBlob: Blob): Promise<{ restoredFiles: number; message: string }> {
  const headers = await buildAuthHeaders(false);
  headers['Content-Type'] = 'application/gzip';
  headers['X-Requested-With'] = 'ETHLab';
  const res = await fetch('/api/admin/backups/restore-full-upload', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: archiveBlob,
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بازنشانی فایل بکاپ کامل (.tar.gz).');
  }
  return { restoredFiles: data.restoredFiles ?? 0, message: data.message || 'بکاپ کامل بازنشانی شد.' };
}

export async function apiAdminDownloadBackupBlob(
  backupId: string,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}/download`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const data = await parseJsonSafe<any>(res);
    throw new Error(data.error || 'خطا در دانلود فایل بکاپ از سرور.');
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(cd);
  const filename = match?.[1] || fallbackFilename;
  const blob = await res.blob();
  return { blob, filename };
}

export async function apiAdminUpdateBackupSettings(
  frequency?: string,
  autoDriveSync?: boolean,
  backupMode?: 'data' | 'full',
  telegram?: {
    autoTelegramSync?: boolean;
    telegramChatId?: string;
    telegramBotToken?: string;
    clearTelegramBotToken?: boolean;
  }
): Promise<{ settings: any; backups: any[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/settings', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      ...(frequency !== undefined ? { frequency } : {}),
      ...(autoDriveSync !== undefined ? { autoDriveSync } : {}),
      ...(backupMode !== undefined ? { backupMode } : {}),
      ...(telegram || {}),
    }),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در به‌روزرسانی تنظیمات پشتیبان‌گیری.');
  }
  return { settings: data.settings, backups: data.backups || [] };
}

export async function apiAdminTestTelegramBackup(payload?: {
  botToken?: string;
  chatId?: string;
}): Promise<{ message: string }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/telegram/test', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload || {}),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'تست اتصال ربات بکاپ تلگرام ناموفق بود.');
  }
  return { message: data.message || 'پیام تست با موفقیت ارسال شد.' };
}

export async function apiAdminSendBackupToTelegram(payload: {
  backupId?: string;
  mode?: 'data' | 'full';
}): Promise<{ filename?: string; sizeBytes?: number; settings: any; backups: any[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/backups/telegram/send', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ارسال فایل بکاپ به ربات تلگرام.');
  }
  return {
    filename: data.filename,
    sizeBytes: data.sizeBytes,
    settings: data.settings,
    backups: data.backups || [],
  };
}

export async function apiAdminDeleteServerBackup(backupId: string): Promise<any[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<any>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف فایل بکاپ سرور.');
  }
  return data.backups || [];
}

export async function apiGetSiteSettings(): Promise<SiteSeoSettings> {
  const res = await fetch('/api/site-settings', {
    method: 'GET',
    credentials: 'include',
  });
  const data = await parseJsonSafe<{ settings?: SiteSeoSettings }>(res);
  if (!res.ok || !data.settings) {
    throw new Error(data.error || 'خطا در دریافت تنظیمات سایت.');
  }
  return data.settings;
}

export async function apiAdminUpdateSiteSettings(
  patch: Partial<SiteSeoSettings>
): Promise<SiteSeoSettings> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/site-settings/seo', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonSafe<{ settings?: SiteSeoSettings }>(res);
  if (!res.ok || !data.settings) {
    throw new Error(data.error || 'خطا در ذخیره تنظیمات سایت و سئو.');
  }
  return data.settings;
}

export async function apiAdminGetSavedSshConfig(): Promise<SavedSshConfigView> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/deploy/saved-config', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ config?: SavedSshConfigView }>(res);
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'خطا در دریافت مشخصات ذخیره‌شده سرور SSH.');
  }
  return data.config;
}

export async function apiAdminSaveSshConfig(
  config: SshDeployConfigInput
): Promise<SavedSshConfigView> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/deploy/saved-config', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(config),
  });
  const data = await parseJsonSafe<{ config?: SavedSshConfigView }>(res);
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'خطا در ذخیره مشخصات سرور SSH.');
  }
  return data.config;
}

export async function apiAdminDeleteSavedSshConfig(): Promise<SavedSshConfigView> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/deploy/saved-config', {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ config?: SavedSshConfigView }>(res);
  if (!res.ok || !data.config) {
    throw new Error(data.error || 'خطا در حذف مشخصات ذخیره‌شده سرور SSH.');
  }
  return data.config;
}

export async function apiAdminTestSshDeploy(
  config: SshDeployConfigInput
): Promise<SshTestResult & { savedConfig?: SavedSshConfigView }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/deploy/test-ssh', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(config),
  });
  const data = await parseJsonSafe<SshTestResult & { savedConfig?: SavedSshConfigView }>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'تست اتصال SSH ناموفق بود.');
  }
  return data;
}

export async function apiAdminStartSshDeploy(
  config: SshDeployConfigInput
): Promise<{ job: SshDeployJobStatus; savedConfig?: SavedSshConfigView }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/deploy/start', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(config),
  });
  const data = await parseJsonSafe<{ job?: SshDeployJobStatus; savedConfig?: SavedSshConfigView }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در شروع نصب خودکار روی سرور.');
  }
  return { job: data.job, savedConfig: data.savedConfig };
}

export async function apiAdminStartSshUpdate(
  config: SshDeployConfigInput
): Promise<{ job: SshDeployJobStatus; savedConfig?: SavedSshConfigView }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/deploy/update', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(config),
  });
  const data = await parseJsonSafe<{ job?: SshDeployJobStatus; savedConfig?: SavedSshConfigView }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در شروع آپدیت سایت اصلی با SSH.');
  }
  return { job: data.job, savedConfig: data.savedConfig };
}

export async function apiAdminGetSshDeployStatus(
  jobId: string
): Promise<SshDeployJobStatus> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch(`/api/admin/deploy/status/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ job?: SshDeployJobStatus }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در دریافت وضعیت نصب.');
  }
  return data.job;
}

export async function apiAdminListSshDeployJobs(): Promise<SshDeployJobStatus[]> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/deploy/jobs', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ jobs?: SshDeployJobStatus[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست عملیات‌های نصب.');
  }
  return Array.isArray(data.jobs) ? data.jobs : [];
}

export async function apiAdminCancelSshDeploy(
  jobId: string
): Promise<SshDeployJobStatus> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/deploy/cancel/${encodeURIComponent(jobId)}`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ job?: SshDeployJobStatus }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در لغو عملیات نصب.');
  }
  return data.job;
}

export async function apiAdminGetDebugState(): Promise<DebugConsoleState> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/debug/state', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<DebugConsoleState>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت وضعیت کنسول دیباگ.');
  }
  return {
    enabled: Boolean(data.enabled),
    entries: Array.isArray(data.entries) ? data.entries : [],
  };
}

export async function apiAdminToggleDebugConsole(enabled: boolean): Promise<DebugConsoleState> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/debug/toggle', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ enabled }),
  });
  const data = await parseJsonSafe<DebugConsoleState>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در تغییر وضعیت کنسول دیباگ.');
  }
  return {
    enabled: Boolean(data.enabled),
    entries: Array.isArray(data.entries) ? data.entries : [],
  };
}

export async function apiAdminClearDebugLogs(): Promise<void> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/debug/clear', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ ok?: boolean }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در پاکسازی لاگ‌ها.');
  }
}

export async function apiAdminSendDebugTest(): Promise<void> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/debug/test', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ ok?: boolean }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ثبت لاگ تستی.');
  }
}

export async function buildPremiumFetchHeaders(walletAddress?: string | null): Promise<Record<string, string>> {
  return buildAuthHeaders(true, walletAddress);
}

// ---------------- Pine Script Catalog & Libraries APIs ----------------

export async function apiGetActivePineLibraries(): Promise<PineLibraryRecord[]> {
  const res = await fetch('/api/pine-catalog/libraries', {
    method: 'GET',
    credentials: 'include',
  });
  const data = await parseJsonSafe<{ libraries?: PineLibraryRecord[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت کتابخانه‌های پاین‌اسکریپت.');
  }
  return Array.isArray(data.libraries) ? data.libraries : [];
}

export async function apiGetPublishedPineCatalog(
  walletAddress?: string | null
): Promise<{ canAccessVip: boolean; scripts: PineCatalogScript[] }> {
  const headers = await buildAuthHeaders(false, walletAddress);
  const res = await fetch('/api/pine-catalog/published', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ canAccessVip?: boolean; scripts?: PineCatalogScript[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت لیست اسکریپت‌های منتشرشده.');
  }
  return {
    canAccessVip: Boolean(data.canAccessVip),
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
  };
}

export async function apiAdminGetPineCatalog(): Promise<PineCatalogAdminPayload> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/pine-catalog', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<PineCatalogAdminPayload>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت کاتالوگ اسکریپت‌ها و کتابخانه‌ها.');
  }
  return {
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminCreatePineScript(
  payload: Partial<PineCatalogScript> & { code: string }
): Promise<{ script: PineCatalogScript; scripts: PineCatalogScript[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/scripts', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ script?: PineCatalogScript; scripts?: PineCatalogScript[] }>(res);
  if (!res.ok || !data.script) {
    throw new Error(data.error || 'خطا در ایجاد اسکریپت جدید.');
  }
  return {
    script: data.script,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
  };
}

export async function apiAdminUpdatePineScript(
  id: string,
  patch: Partial<PineCatalogScript>
): Promise<{ script: PineCatalogScript; scripts: PineCatalogScript[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/pine-catalog/scripts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonSafe<{ script?: PineCatalogScript; scripts?: PineCatalogScript[] }>(res);
  if (!res.ok || !data.script) {
    throw new Error(data.error || 'خطا در ذخیره تغییرات اسکریپت.');
  }
  return {
    script: data.script,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
  };
}

export async function apiAdminDeletePineScript(id: string): Promise<PineCatalogScript[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/pine-catalog/scripts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ scripts?: PineCatalogScript[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف اسکریپت.');
  }
  return Array.isArray(data.scripts) ? data.scripts : [];
}

export async function apiAdminTestAllPineScripts(
  ids?: string[]
): Promise<{ passed: number; failed: number; scripts: PineCatalogScript[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/scripts/test-all', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ ids }),
  });
  const data = await parseJsonSafe<{ passed?: number; failed?: number; scripts?: PineCatalogScript[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در اجرای تست دسته‌ای اسکریپت‌ها.');
  }
  return {
    passed: data.passed ?? 0,
    failed: data.failed ?? 0,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
  };
}

export async function apiAdminBulkImportPineFiles(
  items: { name: string; code: string; category?: string; author?: string }[]
): Promise<{
  importedScripts: number;
  importedLibraries: number;
  scripts: PineCatalogScript[];
  libraries: PineLibraryRecord[];
}> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/scripts/bulk-import', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ items }),
  });
  const data = await parseJsonSafe<{
    importedScripts?: number;
    importedLibraries?: number;
    scripts?: PineCatalogScript[];
    libraries?: PineLibraryRecord[];
  }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در وارد کردن دسته‌ای فایل‌ها.');
  }
  return {
    importedScripts: data.importedScripts ?? 0,
    importedLibraries: data.importedLibraries ?? 0,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminImportPineFromGitHub(
  url: string,
  target: 'auto' | 'script' | 'library' = 'auto'
): Promise<{
  importedScriptsCount: number;
  importedLibrariesCount: number;
  skipped: number;
  scripts: PineCatalogScript[];
  libraries: PineLibraryRecord[];
}> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/import-github', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ url, target }),
  });
  const data = await parseJsonSafe<{
    importedScriptsCount?: number;
    importedLibrariesCount?: number;
    skipped?: number;
    scripts?: PineCatalogScript[];
    libraries?: PineLibraryRecord[];
  }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در دریافت از گیت‌هاب.');
  }
  return {
    importedScriptsCount: data.importedScriptsCount ?? 0,
    importedLibrariesCount: data.importedLibrariesCount ?? 0,
    skipped: data.skipped ?? 0,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminRestorePineStarters(): Promise<{
  addedScripts: number;
  addedLibraries: number;
  scripts: PineCatalogScript[];
  libraries: PineLibraryRecord[];
}> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/restore-starters', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{
    addedScripts?: number;
    addedLibraries?: number;
    scripts?: PineCatalogScript[];
    libraries?: PineLibraryRecord[];
  }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در بازیابی بسته اولیه اسکریپت‌ها.');
  }
  return {
    addedScripts: data.addedScripts ?? 0,
    addedLibraries: data.addedLibraries ?? 0,
    scripts: Array.isArray(data.scripts) ? data.scripts : [],
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminCreatePineLibrary(
  payload: Partial<PineLibraryRecord> & { importPath: string; code: string }
): Promise<{ library: PineLibraryRecord; libraries: PineLibraryRecord[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/pine-catalog/libraries', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ library?: PineLibraryRecord; libraries?: PineLibraryRecord[] }>(res);
  if (!res.ok || !data.library) {
    throw new Error(data.error || 'خطا در افزودن کتابخانه جدید.');
  }
  return {
    library: data.library,
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminUpdatePineLibrary(
  id: string,
  patch: Partial<PineLibraryRecord>
): Promise<{ library: PineLibraryRecord; libraries: PineLibraryRecord[] }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/pine-catalog/libraries/${encodeURIComponent(id)}`, {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonSafe<{ library?: PineLibraryRecord; libraries?: PineLibraryRecord[] }>(res);
  if (!res.ok || !data.library) {
    throw new Error(data.error || 'خطا در ذخیره کتابخانه.');
  }
  return {
    library: data.library,
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
  };
}

export async function apiAdminDeletePineLibrary(id: string): Promise<PineLibraryRecord[]> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch(`/api/admin/pine-catalog/libraries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ libraries?: PineLibraryRecord[] }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'خطا در حذف کتابخانه.');
  }
  return Array.isArray(data.libraries) ? data.libraries : [];
}

// ---------------- Server-Side Strategy Parameter Optimizer APIs ----------------

function appendTabScopeHeader(headers: Record<string, string>, tabScopeId?: string): Record<string, string> {
  if (tabScopeId && tabScopeId !== 'legacy') {
    headers['X-Workspace-Tab-Id'] = tabScopeId;
  }
  return headers;
}

export async function apiStartStrategyOptimizer(
  payload: {
    marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
    symbol?: string;
    chainId?: string;
    pairAddress?: string;
    interval: string;
    candleCount: number;
    script: string;
    strategyName?: string;
    settings: BacktestSettings;
    objective: OptimizerObjective;
    trials: number;
    unlimited?: boolean;
    minTrades: number;
    workerThreads?: number | 'auto';
    selectedParams: OptimizerParamInput[];
    telegram?: {
      enabled?: boolean;
      botToken?: string;
      chatId?: string;
    };
  },
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<OptimizerJobStatus> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(true, walletAddress), tabScopeId);
  const res = await fetch('/api/optimizer/start', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ job?: OptimizerJobStatus; code?: string }>(res);
  if (!res.ok || !data.job) {
    const err = new Error(data.error || 'خطا در شروع بهینه‌ساز استراتژی روی سرور.') as Error & {
      code?: string;
    };
    err.code = data.code;
    throw err;
  }
  return data.job;
}

export async function apiGetLatestOptimizerJob(
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<OptimizerJobStatus | null> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(false, walletAddress), tabScopeId);
  const res = await fetch('/api/optimizer/latest', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (res.status === 403 || res.status === 404) {
    return null;
  }
  const data = await parseJsonSafe<{ job?: OptimizerJobStatus | null }>(res);
  if (!res.ok) {
    return null;
  }
  return data.job ?? null;
}

export async function apiGetOptimizerHardware(
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<OptimizerServerHardwareInfo | null> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(false, walletAddress), tabScopeId);
  const res = await fetch('/api/optimizer/hardware', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) return null;
  const data = await parseJsonSafe<{ hardware?: OptimizerServerHardwareInfo }>(res);
  return data.hardware ?? null;
}

export async function apiGetOptimizerStatus(
  jobId: string,
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<OptimizerJobStatus> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(false, walletAddress), tabScopeId);
  const res = await fetch(`/api/optimizer/status/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ job?: OptimizerJobStatus }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در دریافت وضعیت بهینه‌ساز.');
  }
  return data.job;
}

export async function apiCancelOptimizer(
  jobId: string,
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<OptimizerJobStatus> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(true, walletAddress), tabScopeId);
  const res = await fetch(`/api/optimizer/cancel/${encodeURIComponent(jobId)}`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ job?: OptimizerJobStatus }>(res);
  if (!res.ok || !data.job) {
    throw new Error(data.error || 'خطا در توقف بهینه‌ساز.');
  }
  return data.job;
}

export async function apiDownloadOptimizerExcel(
  jobId: string,
  walletAddress?: string | null,
  tabScopeId?: string
): Promise<{ blob: Blob; filename: string }> {
  const headers = appendTabScopeHeader(await buildAuthHeaders(false, walletAddress), tabScopeId);
  const res = await fetch(`/api/optimizer/export/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    let msg = 'خطا در دانلود فایل اکسل.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(cd);
  const filename = match?.[1] || `ethlab-optimizer-${Date.now()}.xlsx`;
  const blob = await res.blob();
  return { blob, filename };
}

// ---------------- Account Profiles Backup Sync APIs ----------------

export async function apiGetAccountProfilesBackup(
  walletAddress?: string | null
): Promise<unknown[]> {
  try {
    const headers = await buildAuthHeaders(false, walletAddress);
    const res = await fetch('/api/profiles', {
      method: 'GET',
      credentials: 'include',
      headers,
    });
    if (!res.ok) return [];
    const data = await parseJsonSafe<{ profiles?: unknown[] }>(res);
    return Array.isArray(data.profiles) ? data.profiles : [];
  } catch {
    return [];
  }
}

export async function apiSyncAccountProfilesBackup(
  profiles: unknown[],
  walletAddress?: string | null
): Promise<boolean> {
  try {
    const headers = await buildAuthHeaders(true, walletAddress);
    const res = await fetch('/api/profiles', {
      method: 'PUT',
      credentials: 'include',
      headers,
      body: JSON.stringify({ profiles }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------- Auth 2FA, SMTP Email, Support Telegram Bot & Admin Password Reset APIs ----------------

export async function apiAdminGetAuthMailSettings(): Promise<AuthMailSupportSettingsView> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/auth-mail-settings', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ settings?: AuthMailSupportSettingsView }>(res);
  if (!res.ok || !data.settings) {
    throw new Error(data.error || 'خطا در دریافت تنظیمات ایمیل و ربات پشتیبانی.');
  }
  return data.settings;
}

export async function apiAdminUpdateAuthMailSettings(
  patch: AuthMailSupportPatch
): Promise<AuthMailSupportSettingsView> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/auth-mail-settings', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(patch),
  });
  const data = await parseJsonSafe<{ settings?: AuthMailSupportSettingsView }>(res);
  if (!res.ok || !data.settings) {
    throw new Error(data.error || 'خطا در ذخیره تنظیمات ایمیل و ربات پشتیبانی.');
  }
  return data.settings;
}

export async function apiAdminTestSmtpEmail(toEmail?: string): Promise<string> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/auth-mail-settings/test-email', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ toEmail }),
  });
  const data = await parseJsonSafe<{ message?: string }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'ارسال ایمیل تست ناموفق بود.');
  }
  return data.message || 'ایمیل تست با موفقیت ارسال شد.';
}

export async function apiAdminTestSupportBot(payload?: {
  botToken?: string;
  chatId?: string;
}): Promise<string> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/support-bot/test', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload || {}),
  });
  const data = await parseJsonSafe<{ message?: string }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'ارسال پیام تست به ربات پشتیبانی ناموفق بود.');
  }
  return data.message || 'پیام تست با موفقیت به ربات پشتیبانی ارسال شد.';
}

export async function apiAdminResetUserPassword(payload: {
  email: string;
  customPassword?: string;
  sendEmail?: boolean;
}): Promise<AdminPasswordResetResult> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/users/reset-password', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ result?: AdminPasswordResetResult }>(res);
  if (!res.ok || !data.result) {
    throw new Error(data.error || 'بازنشانی رمز عبور کاربر ناموفق بود.');
  }
  return data.result;
}

export async function apiAdminSendUserResetCode(email: string): Promise<string> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/users/send-reset-code', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ email }),
  });
  const data = await parseJsonSafe<{ message?: string }>(res);
  if (!res.ok) {
    throw new Error(data.error || 'ارسال کد بازیابی به ایمیل کاربر ناموفق بود.');
  }
  return data.message || 'کد بازیابی رمز عبور به ایمیل کاربر ارسال شد.';
}

// ---------------- Admin-Only Iran HTTP Proxy APIs (for Tabdeal) ----------------

export async function apiAdminGetIranProxy(): Promise<AdminIranProxyStatus> {
  const headers = await buildAuthHeaders(false);
  const res = await fetch('/api/admin/iran-proxy', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ proxy?: AdminIranProxyStatus }>(res);
  if (!res.ok || !data.proxy) {
    throw new Error(data.error || 'خطا در دریافت تنظیمات پراکسی HTTP ایران.');
  }
  return data.proxy;
}

export async function apiAdminUpdateIranProxy(
  input: AdminIranProxyUpdateInput
): Promise<AdminIranProxyStatus> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/iran-proxy', {
    method: 'PUT',
    credentials: 'include',
    headers,
    body: JSON.stringify(input),
  });
  const data = await parseJsonSafe<{ proxy?: AdminIranProxyStatus }>(res);
  if (!res.ok || !data.proxy) {
    throw new Error(data.error || 'خطا در ذخیره تنظیمات پراکسی HTTP ایران.');
  }
  return data.proxy;
}

export async function apiAdminTestIranProxy(
  proxyUrl?: string
): Promise<{ result: AdminIranProxyTestResult; proxy: AdminIranProxyStatus }> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/iran-proxy/test', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(proxyUrl && proxyUrl.trim() ? { proxyUrl: proxyUrl.trim() } : {}),
  });
  const data = await parseJsonSafe<{
    result?: AdminIranProxyTestResult;
    proxy?: AdminIranProxyStatus;
  }>(res);
  if (!data.result || !data.proxy) {
    throw new Error(data.error || 'تست اتصال پراکسی HTTP ایران ناموفق بود.');
  }
  return { result: data.result, proxy: data.proxy };
}

export async function apiAdminDeleteIranProxy(): Promise<AdminIranProxyStatus> {
  const headers = await buildAuthHeaders(true);
  const res = await fetch('/api/admin/iran-proxy', {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ proxy?: AdminIranProxyStatus }>(res);
  if (!res.ok || !data.proxy) {
    throw new Error(data.error || 'خطا در حذف پراکسی HTTP ایران.');
  }
  return data.proxy;
}
