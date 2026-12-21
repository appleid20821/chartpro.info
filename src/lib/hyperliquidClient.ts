export type HyperliquidOrderSizeUnit = 'usdt' | 'base';
export type HyperliquidMarginMode = 'isolated' | 'cross';

export interface HyperliquidStatusResponse {
  configured: boolean;
  accountAddressMasked: string;
  apiWalletAddressMasked: string;
  marketMode: 'futures';
  orderSizeUnit: HyperliquidOrderSizeUnit;
  leverage: number;
  marginMode: HyperliquidMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface HyperliquidTestResponse {
  ok: boolean;
  marketMode?: 'futures';
  statusCode?: number;
  usdcAvailable?: string;
  usdcTotal?: string;
  openPositionsCount?: number;
  agentAuthorized?: boolean;
  agentValidUntil?: number | null;
  summaryFa?: string;
  error?: string;
}

export interface HyperliquidManualOrderResult {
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

export interface HyperliquidLivePositionSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: HyperliquidMarginMode;
  entryPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  liquidationPrice: number | null;
  openedAt: number;
}

export interface HyperliquidLiveOpenOrderSnapshot {
  id: string;
  pairId: string;
  pairLabel: string;
  symbol: string;
  side: 'long' | 'short';
  leverage: number;
  marginMode: HyperliquidMarginMode;
  limitPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  createdAt: number;
  exchangeOrderId: string;
}

export interface HyperliquidLivePositionsResult {
  ok: boolean;
  configured: boolean;
  positions: HyperliquidLivePositionSnapshot[];
  openOrders: HyperliquidLiveOpenOrderSnapshot[];
  ordersSynced: boolean;
  syncedAt: number;
  error?: string;
}

export async function fetchHyperliquidStatus(ownerKey: string): Promise<HyperliquidStatusResponse | null> {
  if (!ownerKey) return null;
  try {
    const res = await fetch('/api/hyperliquid/status', {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; status?: HyperliquidStatusResponse };
    return data.ok && data.status ? data.status : null;
  } catch {
    return null;
  }
}

export async function saveHyperliquidCredentials(params: {
  ownerKey: string;
  accountAddress?: string;
  apiPrivateKey?: string;
  orderSizeUnit: HyperliquidOrderSizeUnit;
  leverage: number;
  marginMode: HyperliquidMarginMode;
}): Promise<{ ok: boolean; status?: HyperliquidStatusResponse; error?: string }> {
  try {
    const res = await fetch('/api/hyperliquid/credentials', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        accountAddress: params.accountAddress,
        apiPrivateKey: params.apiPrivateKey,
        orderSizeUnit: params.orderSizeUnit,
        leverage: params.leverage,
        marginMode: params.marginMode,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: HyperliquidStatusResponse;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'خطا در ذخیره کلیدهای Hyperliquid روی سرور.' };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey: params.ownerKey } })
      );
    }
    return { ok: true, status: data.status };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ذخیره کلیدهای Hyperliquid برقرار نشد.' };
  }
}

export async function deleteHyperliquidCredentials(ownerKey: string): Promise<boolean> {
  try {
    const res = await fetch('/api/hyperliquid/credentials', {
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

export async function testHyperliquidConnectionClient(params: {
  ownerKey: string;
  accountAddress?: string;
  apiPrivateKey?: string;
}): Promise<HyperliquidTestResponse> {
  try {
    const res = await fetch('/api/hyperliquid/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        accountAddress: params.accountAddress,
        apiPrivateKey: params.apiPrivateKey,
      }),
    });
    return (await res.json().catch(() => ({}))) as HyperliquidTestResponse;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای تست اتصال Hyperliquid برقرار نشد.' };
  }
}

export async function fetchHyperliquidLivePositions(
  ownerKey: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<HyperliquidLivePositionsResult | null> {
  if (!ownerKey) return null;
  try {
    const qs = options?.fresh ? '?fresh=1' : '';
    const res = await fetch(`/api/hyperliquid/positions${qs}`, {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
      signal: options?.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as HyperliquidLivePositionsResult;
  } catch {
    return null;
  }
}

export async function executeHyperliquidManualTrade(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  action: 'buy' | 'sell';
  orderType: 'market' | 'limit';
  price: number;
  orderSize: string;
  orderSizeUnit?: HyperliquidOrderSizeUnit;
  leverage?: number;
  marginMode?: HyperliquidMarginMode;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}): Promise<HyperliquidManualOrderResult> {
  try {
    const res = await fetch('/api/hyperliquid/trade/order', {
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
    const data = (await res.json().catch(() => ({}))) as HyperliquidManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'اجرای سفارش در فیوچرز Hyperliquid ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ارسال سفارش به Hyperliquid برقرار نشد.' };
  }
}

export async function cancelHyperliquidManualOrder(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
}): Promise<HyperliquidManualOrderResult> {
  try {
    const res = await fetch('/api/hyperliquid/trade/cancel', {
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
    const data = (await res.json().catch(() => ({}))) as HyperliquidManualOrderResult;
    if (!res.ok || !data.ok) {
      return { ok: false, status: res.status, error: data.error || 'لغو سفارش در Hyperliquid ناموفق بود.' };
    }
    return data;
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای لغو سفارش در Hyperliquid برقرار نشد.' };
  }
}
