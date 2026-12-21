export type BingxOrderSizeUnit = 'usdt' | 'base';
export type BingxMarginMode = 'isolated' | 'cross';

export interface BingxStatusResponse {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: 'futures';
  orderSizeUnit: BingxOrderSizeUnit;
  leverage: number;
  marginMode: BingxMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface BingxTestResponse {
  ok: boolean;
  marketMode?: 'futures';
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  openPositionsCount?: number;
  dualSidePosition?: boolean;
  summaryFa?: string;
  error?: string;
}

export interface BingxManualOrderResult {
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

export interface BingxLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: BingxMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface BingxLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: BingxMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface BingxLivePositionsResult {
  ok: boolean;
  configured: boolean;
  positions: BingxLivePositionSnapshot[];
  openOrders: BingxLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

export async function fetchBingxStatus(ownerKey: string): Promise<BingxStatusResponse | null> {
  if (!ownerKey) return null;
  try {
    const res = await fetch('/api/bingx/status', {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; status?: BingxStatusResponse };
    return data.ok && data.status ? data.status : null;
  } catch {
    return null;
  }
}

export async function saveBingxCredentials(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  orderSizeUnit: BingxOrderSizeUnit;
  leverage: number;
  marginMode: BingxMarginMode;
}): Promise<{ ok: boolean; status?: BingxStatusResponse; error?: string }> {
  try {
    const res = await fetch('/api/bingx/credentials', {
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
      status?: BingxStatusResponse;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'خطا در ذخیره کلیدهای صرافی BingX روی سرور.' };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey: params.ownerKey } })
      );
    }
    return { ok: true, status: data.status };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ذخیره کلیدهای صرافی BingX برقرار نشد.' };
  }
}

export async function deleteBingxCredentials(ownerKey: string): Promise<boolean> {
  try {
    const res = await fetch('/api/bingx/credentials', {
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

export async function testBingxConnectionClient(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
}): Promise<BingxTestResponse> {
  try {
    const res = await fetch('/api/bingx/test', {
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
    return (await res.json().catch(() => ({}))) as BingxTestResponse;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای تست اتصال صرافی BingX برقرار نشد.' };
  }
}

export async function fetchBingxLivePositions(
  ownerKey: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<BingxLivePositionsResult | null> {
  if (!ownerKey) return null;
  try {
    const qs = options?.fresh ? '?fresh=1' : '';
    const res = await fetch(`/api/bingx/positions${qs}`, {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
      signal: options?.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as BingxLivePositionsResult;
  } catch {
    return null;
  }
}

export async function executeBingxManualTrade(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  action: 'buy' | 'sell';
  orderType: 'market' | 'limit';
  price: number;
  orderSize: string;
  orderSizeUnit?: BingxOrderSizeUnit;
  leverage?: number;
  marginMode?: BingxMarginMode;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}): Promise<BingxManualOrderResult> {
  try {
    const res = await fetch('/api/bingx/trade/order', {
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
    const data = (await res.json().catch(() => ({}))) as BingxManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'اجرای سفارش در فیوچرز BingX ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ارسال سفارش به صرافی BingX برقرار نشد.' };
  }
}

export async function cancelBingxManualOrder(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<BingxManualOrderResult> {
  try {
    const res = await fetch('/api/bingx/trade/cancel', {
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
    const data = (await res.json().catch(() => ({}))) as BingxManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'لغو سفارش در فیوچرز BingX ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای لغو سفارش در صرافی BingX برقرار نشد.' };
  }
}
