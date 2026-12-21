export type TabdealOrderSizeUnit = 'usdt' | 'base';
export type TabdealMarginMode = 'isolated' | 'cross';

export interface TabdealStatusResponse {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: 'futures';
  orderSizeUnit: TabdealOrderSizeUnit;
  leverage: number;
  marginMode: TabdealMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface TabdealWalletAssetBalance {
  asset: string;
  available: number;
  total: number;
}

export interface TabdealOtherWalletSummary {
  wallet: 'spot' | 'funding' | 'isolated_margin';
  labelFa: string;
  assets: TabdealWalletAssetBalance[];
}

export interface TabdealTestResponse {
  ok: boolean;
  marketMode?: 'futures';
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  openPositionsCount?: number;
  canTrade?: boolean;
  futuresAssets?: TabdealWalletAssetBalance[];
  otherWallets?: TabdealOtherWalletSummary[];
  summaryFa?: string;
  error?: string;
}

export interface TabdealManualOrderResult {
  ok: boolean;
  status?: number;
  orderId?: string;
  alreadyClosed?: boolean;
  summaryFa?: string;
  error?: string;
  executedPrice?: number;
  filledQty?: number;
  notionalUsd?: number;
  marginUsd?: number;
  leverage?: number;
  realizedPnlUsd?: number;
  feeUsd?: number;
  priceSource?: 'exchange_fill' | 'exchange_position' | 'estimated';
}

export interface TabdealLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: TabdealMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface TabdealLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: TabdealMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface TabdealLivePositionsResult {
  ok: boolean;
  configured: boolean;
  positions: TabdealLivePositionSnapshot[];
  openOrders: TabdealLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

export async function fetchTabdealStatus(ownerKey: string): Promise<TabdealStatusResponse | null> {
  if (!ownerKey) return null;
  try {
    const res = await fetch('/api/tabdeal/status', {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; status?: TabdealStatusResponse };
    return data.ok && data.status ? data.status : null;
  } catch {
    return null;
  }
}

export async function saveTabdealCredentials(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  orderSizeUnit: TabdealOrderSizeUnit;
  leverage: number;
  marginMode: TabdealMarginMode;
}): Promise<{ ok: boolean; status?: TabdealStatusResponse; error?: string }> {
  try {
    const res = await fetch('/api/tabdeal/credentials', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        apiKey: params.apiKey,
        apiSecret: params.apiSecret,
        orderSizeUnit: params.orderSizeUnit,
        leverage: params.leverage,
        marginMode: params.marginMode,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: TabdealStatusResponse;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'خطا در ذخیره کلیدهای صرافی تبدیل روی سرور.' };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey: params.ownerKey } })
      );
    }
    return { ok: true, status: data.status };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ذخیره کلیدهای صرافی تبدیل برقرار نشد.' };
  }
}

export async function deleteTabdealCredentials(ownerKey: string): Promise<boolean> {
  try {
    const res = await fetch('/api/tabdeal/credentials', {
      method: 'DELETE',
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (res.ok && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey } })
      );
    }
    return res.ok;
  } catch {
    return false;
  }
}

export async function testTabdealConnectionClient(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
}): Promise<TabdealTestResponse> {
  try {
    const res = await fetch('/api/tabdeal/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        apiKey: params.apiKey,
        apiSecret: params.apiSecret,
      }),
    });
    return (await res.json().catch(() => ({}))) as TabdealTestResponse;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای تست اتصال صرافی تبدیل برقرار نشد.' };
  }
}

export async function fetchTabdealLivePositions(
  ownerKey: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<TabdealLivePositionsResult | null> {
  if (!ownerKey) return null;
  try {
    const qs = options?.fresh ? '?fresh=1' : '';
    const res = await fetch(`/api/tabdeal/positions${qs}`, {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
      signal: options?.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as TabdealLivePositionsResult;
  } catch {
    return null;
  }
}

export async function executeTabdealManualTrade(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  action: 'buy' | 'sell';
  orderType: 'market' | 'limit';
  price: number;
  orderSize: string;
  orderSizeUnit?: TabdealOrderSizeUnit;
  leverage?: number;
  marginMode?: TabdealMarginMode;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}): Promise<TabdealManualOrderResult> {
  try {
    const res = await fetch('/api/tabdeal/trade/order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        pairLabel: params.pairLabel,
        symbol: params.symbol,
        action: params.action,
        orderType: params.orderType,
        price: params.price,
        orderSize: params.orderSize,
        orderSizeUnit: params.orderSizeUnit,
        leverage: params.leverage,
        marginMode: params.marginMode,
        isExit: params.isExit,
        closedDirection: params.closedDirection,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as TabdealManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'اجرای سفارش در فیوچرز تبدیل ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ارسال سفارش به صرافی تبدیل برقرار نشد.' };
  }
}

export async function cancelTabdealManualOrder(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<TabdealManualOrderResult> {
  try {
    const res = await fetch('/api/tabdeal/trade/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        pairLabel: params.pairLabel,
        symbol: params.symbol,
        orderId: params.orderId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as TabdealManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'لغو سفارش در فیوچرز تبدیل ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای لغو سفارش در صرافی تبدیل برقرار نشد.' };
  }
}
