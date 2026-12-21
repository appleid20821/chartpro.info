export type MexcMarketMode = 'spot' | 'futures';
export type MexcOrderSizeUnit = 'usdt' | 'base';
export type MexcMarginMode = 'isolated' | 'cross';

export interface MexcStatusResponse {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: MexcMarketMode;
  orderSizeUnit: MexcOrderSizeUnit;
  leverage: number;
  marginMode: MexcMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface MexcTestResponse {
  ok: boolean;
  marketMode?: MexcMarketMode;
  statusCode?: number;
  usdtAvailable?: string;
  usdtTotal?: string;
  summaryFa?: string;
  error?: string;
}

export async function fetchMexcStatus(ownerKey: string): Promise<MexcStatusResponse | null> {
  if (!ownerKey) return null;
  try {
    const res = await fetch('/api/mexc/status', {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; status?: MexcStatusResponse };
    return data.ok && data.status ? data.status : null;
  } catch {
    return null;
  }
}

export async function saveMexcCredentials(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  marketMode: MexcMarketMode;
  orderSizeUnit: MexcOrderSizeUnit;
  leverage: number;
  marginMode: MexcMarginMode;
}): Promise<{ ok: boolean; status?: MexcStatusResponse; error?: string }> {
  try {
    const res = await fetch('/api/mexc/credentials', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        apiKey: params.apiKey,
        apiSecret: params.apiSecret,
        marketMode: params.marketMode,
        orderSizeUnit: params.orderSizeUnit,
        leverage: params.leverage,
        marginMode: params.marginMode,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: MexcStatusResponse;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'خطا در ذخیره کلیدهای MEXC روی سرور.' };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey: params.ownerKey } })
      );
    }
    return { ok: true, status: data.status };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ذخیره کلیدهای MEXC برقرار نشد.' };
  }
}

export async function deleteMexcCredentials(ownerKey: string): Promise<boolean> {
  try {
    const res = await fetch('/api/mexc/credentials', {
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

export async function testMexcConnectionClient(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  marketMode: MexcMarketMode;
}): Promise<MexcTestResponse> {
  try {
    const res = await fetch('/api/mexc/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        apiKey: params.apiKey,
        apiSecret: params.apiSecret,
        marketMode: params.marketMode,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as MexcTestResponse;
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای تست اتصال MEXC برقرار نشد.' };
  }
}

export interface MexcManualOrderResult {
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

export interface MexcLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: MexcMarginMode;
  entryPrice: number;
  holdVol: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
  positionId?: number;
}

export interface MexcLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: MexcMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface MexcLivePositionsResult {
  ok: boolean;
  configured: boolean;
  positions: MexcLivePositionSnapshot[];
  openOrders: MexcLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

export async function fetchMexcLivePositions(
  ownerKey: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<MexcLivePositionsResult | null> {
  if (!ownerKey) return null;
  try {
    const qs = options?.fresh ? '?fresh=1' : '';
    const res = await fetch(`/api/mexc/positions${qs}`, {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
      signal: options?.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MexcLivePositionsResult;
    return data;
  } catch {
    return null;
  }
}

export async function executeMexcManualTrade(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  action: 'buy' | 'sell';
  orderType: 'market' | 'limit';
  marketMode: MexcMarketMode;
  price: number;
  orderSize: string;
  orderSizeUnit?: MexcOrderSizeUnit;
  leverage?: number;
  marginMode?: MexcMarginMode;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}): Promise<MexcManualOrderResult> {
  try {
    const res = await fetch('/api/mexc/trade/order', {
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
        marketMode: params.marketMode,
        price: params.price,
        orderSize: params.orderSize,
        orderSizeUnit: params.orderSizeUnit,
        leverage: params.leverage,
        marginMode: params.marginMode,
        isExit: params.isExit,
        closedDirection: params.closedDirection,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as MexcManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'اجرای سفارش در صرافی MEXC ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ارسال سفارش به MEXC برقرار نشد.' };
  }
}

export async function cancelMexcManualOrder(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  marketMode: MexcMarketMode;
  orderId: string;
}): Promise<MexcManualOrderResult> {
  try {
    const res = await fetch('/api/mexc/trade/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        pairLabel: params.pairLabel,
        symbol: params.symbol,
        marketMode: params.marketMode,
        orderId: params.orderId,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as MexcManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'لغو سفارش در MEXC ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای لغو سفارش در MEXC برقرار نشد.' };
  }
}
