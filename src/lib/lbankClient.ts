export type LBankMarketMode = 'spot' | 'futures';
export type LBankOrderSizeUnit = 'usdt' | 'base';
export type LBankMarginMode = 'isolated' | 'cross';

export interface LBankStatusResponse {
  configured: boolean;
  apiKeyMasked: string;
  marketMode: LBankMarketMode;
  orderSizeUnit: LBankOrderSizeUnit;
  leverage: number;
  marginMode: LBankMarginMode;
  updatedAt: number | null;
  serverIp: string | null;
}

export interface LBankTestResponse {
  ok: boolean;
  marketMode?: LBankMarketMode;
  usdtAvailable?: string;
  usdtTotal?: string;
  summaryFa?: string;
  error?: string;
}

export async function fetchLBankStatus(ownerKey: string): Promise<LBankStatusResponse | null> {
  if (!ownerKey) return null;
  try {
    const res = await fetch('/api/lbank/status', {
      headers: {
        'X-Alert-Owner-Key': ownerKey,
      },
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; status?: LBankStatusResponse };
    return json.ok && json.status ? json.status : null;
  } catch {
    return null;
  }
}

export async function saveLBankCredentials(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  marketMode: LBankMarketMode;
  orderSizeUnit: LBankOrderSizeUnit;
  leverage: number;
  marginMode: LBankMarginMode;
}): Promise<{ ok: boolean; status?: LBankStatusResponse; error?: string }> {
  try {
    const res = await fetch('/api/lbank/credentials', {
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
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: LBankStatusResponse;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ethlab-direct-api-changed', { detail: { ownerKey: params.ownerKey } })
      );
    }
    return { ok: true, status: json.status };
  } catch {
    return { ok: false, error: 'عدم دسترسی به سرور برای ذخیره کلید LBank.' };
  }
}

export async function deleteLBankCredentials(ownerKey: string): Promise<boolean> {
  try {
    const res = await fetch('/api/lbank/credentials', {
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

export async function testLBankConnectionClient(params: {
  ownerKey: string;
  apiKey?: string;
  apiSecret?: string;
  marketMode: LBankMarketMode;
}): Promise<LBankTestResponse> {
  try {
    const res = await fetch('/api/lbank/test', {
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
    const json = (await res.json().catch(() => ({}))) as LBankTestResponse;
    if (!res.ok && !json.error) {
      return { ok: false, error: `خطای HTTP ${res.status}` };
    }
    return json;
  } catch {
    return { ok: false, error: 'خطا در برقراری ارتباط با سرور برای تست LBank.' };
  }
}

export async function executeLBankManualTrade(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  action: 'buy' | 'sell';
  orderType: 'market' | 'limit';
  marketMode: LBankMarketMode;
  leverage?: number;
  marginMode?: LBankMarginMode;
  price: number;
  orderSize: string;
  orderSizeUnit?: LBankOrderSizeUnit;
  isExit?: boolean;
  closedDirection?: 'long' | 'short';
}): Promise<{
  ok: boolean;
  orderId?: string;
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
}> {
  try {
    const res = await fetch('/api/lbank/trade/order', {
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
        leverage: params.leverage,
        marginMode: params.marginMode,
        price: params.price,
        orderSize: params.orderSize,
        orderSizeUnit: params.orderSizeUnit,
        isExit: Boolean(params.isExit),
        closedDirection: params.closedDirection,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      orderId?: string;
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
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `خطای HTTP ${res.status}` };
    }
    return {
      ok: true,
      orderId: json.orderId,
      summaryFa: json.summaryFa,
      executedPrice: json.executedPrice,
      filledQty: json.filledQty,
      notionalUsd: json.notionalUsd,
      marginUsd: json.marginUsd,
      leverage: json.leverage,
      realizedPnlUsd: json.realizedPnlUsd,
      feeUsd: json.feeUsd,
      priceSource: json.priceSource,
    };
  } catch {
    return { ok: false, error: 'عدم دسترسی به سرور برای ثبت سفارش مستقیم LBank.' };
  }
}

export async function cancelLBankManualOrder(params: {
  ownerKey: string;
  pairLabel: string;
  symbol?: string;
  orderId: string;
  marketMode: LBankMarketMode;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/lbank/trade/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alert-Owner-Key': params.ownerKey,
      },
      body: JSON.stringify({
        pairLabel: params.pairLabel,
        symbol: params.symbol,
        orderId: params.orderId,
        marketMode: params.marketMode,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && Boolean(json.ok), error: json.error };
  } catch {
    return { ok: false, error: 'عدم دسترسی به سرور برای لغو سفارش LBank.' };
  }
}

