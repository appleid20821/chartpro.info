export type DirectExchangeId = 'mexc' | 'tabdeal' | 'bingx' | 'hyperliquid' | 'lbank';
export type ProfileMarketMode = 'spot' | 'futures';
export type ProfileOrderSizeUnit = 'usdt' | 'base';
export type ProfileMarginMode = 'isolated' | 'cross';

export interface PublicExchangeProfile {
  id: string;
  exchange: DirectExchangeId;
  label: string;
  isDefault: boolean;
  apiKeyMasked: string;
  accountAddressMasked?: string;
  marketMode: ProfileMarketMode;
  orderSizeUnit: ProfileOrderSizeUnit;
  leverage: number;
  marginMode: ProfileMarginMode;
  createdAt: number;
  updatedAt: number;
}

export interface AlertExchangeTarget {
  profileId: string;
  exchange: DirectExchangeId;
  label: string;
  orderSize?: string;
}

export interface AlertApiDeliveryItem {
  profileId: string;
  profileName: string;
  exchange: DirectExchangeId;
  ok: boolean;
  summaryFa?: string;
  error?: string;
  orderId?: string;
  executedPrice?: number;
  executedQty?: number;
}

export const DIRECT_EXCHANGE_OPTIONS: Array<{
  id: DirectExchangeId;
  nameFa: string;
  shortName: string;
  supportsSpot: boolean;
  supportsFutures: boolean;
  isWalletAuth?: boolean;
  badgeClass: string;
}> = [
  {
    id: 'mexc',
    nameFa: 'MEXC (مکسی)',
    shortName: 'MEXC',
    supportsSpot: true,
    supportsFutures: true,
    badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30',
  },
  {
    id: 'bingx',
    nameFa: 'BingX (بینگ‌اکس)',
    shortName: 'BingX',
    supportsSpot: false,
    supportsFutures: true,
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
  },
  {
    id: 'tabdeal',
    nameFa: 'تبدیل (Tabdeal)',
    shortName: 'تبدیل',
    supportsSpot: false,
    supportsFutures: true,
    badgeClass: 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30',
  },
  {
    id: 'hyperliquid',
    nameFa: 'Hyperliquid (هایپرلیکویید)',
    shortName: 'Hyperliquid',
    supportsSpot: false,
    supportsFutures: true,
    isWalletAuth: true,
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
  },
  {
    id: 'lbank',
    nameFa: 'LBank (ال‌بانک)',
    shortName: 'LBank',
    supportsSpot: true,
    supportsFutures: true,
    badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30',
  },
];

export function getDirectExchangeMeta(exchange: DirectExchangeId) {
  return (
    DIRECT_EXCHANGE_OPTIONS.find((item) => item.id === exchange) ??
    DIRECT_EXCHANGE_OPTIONS[0]
  );
}

export async function fetchExchangeProfiles(ownerKey: string): Promise<{
  ok: boolean;
  profiles: PublicExchangeProfile[];
  outboundIp?: string | null;
  error?: string;
}> {
  if (!ownerKey) return { ok: false, profiles: [], error: 'شناسه کاربر نامعتبر است.' };
  try {
    const res = await fetch('/api/exchange-profiles', {
      headers: { 'X-Alert-Owner-Key': ownerKey },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profiles?: PublicExchangeProfile[];
      outboundIp?: string | null;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, profiles: [], error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      profiles: Array.isArray(json.profiles) ? json.profiles : [],
      outboundIp: json.outboundIp ?? null,
    };
  } catch {
    return { ok: false, profiles: [], error: 'خطا در ارتباط با سرور برای دریافت لیست APIها.' };
  }
}

export async function createExchangeProfile(
  ownerKey: string,
  payload: {
    exchange: DirectExchangeId;
    label: string;
    apiKey?: string;
    apiSecret?: string;
    accountAddress?: string;
    apiPrivateKey?: string;
    marketMode?: ProfileMarketMode;
    orderSizeUnit?: ProfileOrderSizeUnit;
    leverage?: number;
    marginMode?: ProfileMarginMode;
    isDefault?: boolean;
  }
): Promise<{
  ok: boolean;
  profile?: PublicExchangeProfile;
  profiles?: PublicExchangeProfile[];
  error?: string;
}> {
  if (!ownerKey) return { ok: false, error: 'شناسه کاربر نامعتبر است.' };
  try {
    const res = await fetch('/api/exchange-profiles', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': ownerKey,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: PublicExchangeProfile;
      profiles?: PublicExchangeProfile[];
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      profile: json.profile,
      profiles: Array.isArray(json.profiles) ? json.profiles : undefined,
    };
  } catch {
    return { ok: false, error: 'خطا در ارتباط با سرور هنگام ذخیره API.' };
  }
}

export async function updateExchangeProfile(
  ownerKey: string,
  id: string,
  patch: {
    label?: string;
    apiKey?: string;
    apiSecret?: string;
    accountAddress?: string;
    apiPrivateKey?: string;
    marketMode?: ProfileMarketMode;
    orderSizeUnit?: ProfileOrderSizeUnit;
    leverage?: number;
    marginMode?: ProfileMarginMode;
    isDefault?: boolean;
  }
): Promise<{
  ok: boolean;
  profile?: PublicExchangeProfile;
  profiles?: PublicExchangeProfile[];
  error?: string;
}> {
  if (!ownerKey || !id) return { ok: false, error: 'پارامتر نامعتبر است.' };
  try {
    const res = await fetch(`/api/exchange-profiles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': ownerKey,
      },
      body: JSON.stringify(patch),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: PublicExchangeProfile;
      profiles?: PublicExchangeProfile[];
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      profile: json.profile,
      profiles: Array.isArray(json.profiles) ? json.profiles : undefined,
    };
  } catch {
    return { ok: false, error: 'خطا در بروزرسانی پروفایل API.' };
  }
}

export async function deleteExchangeProfile(
  ownerKey: string,
  id: string
): Promise<{
  ok: boolean;
  profiles?: PublicExchangeProfile[];
  error?: string;
}> {
  if (!ownerKey || !id) return { ok: false, error: 'پارامتر نامعتبر است.' };
  try {
    const res = await fetch(`/api/exchange-profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'X-Alert-Owner-Key': ownerKey },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      profiles?: PublicExchangeProfile[];
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      profiles: Array.isArray(json.profiles) ? json.profiles : undefined,
    };
  } catch {
    return { ok: false, error: 'خطا در حذف پروفایل API.' };
  }
}

export async function testExchangeProfile(
  ownerKey: string,
  id: string
): Promise<{ ok: boolean; summaryFa?: string; error?: string }> {
  if (!ownerKey || !id) return { ok: false, error: 'پارامتر نامعتبر است.' };
  try {
    const res = await fetch(`/api/exchange-profiles/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      headers: { 'X-Alert-Owner-Key': ownerKey },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      summaryFa?: string;
      error?: string;
    };
    return {
      ok: res.ok && Boolean(json.ok),
      summaryFa: json.summaryFa,
      error: json.error || (!res.ok ? `HTTP ${res.status}` : undefined),
    };
  } catch {
    return { ok: false, error: 'خطا در تست اتصال API.' };
  }
}
