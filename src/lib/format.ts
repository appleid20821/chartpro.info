export function formatAssetPrice(value: number, forcedDecimals?: number): string {
  if (!Number.isFinite(value)) return '—';
  if (typeof forcedDecimals === 'number' && Number.isFinite(forcedDecimals) && forcedDecimals >= 0) {
    const d = Math.min(8, Math.max(0, Math.floor(forcedDecimals)));
    return value.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const abs = Math.abs(value);
  if (abs === 0) return '0.00';
  if (abs >= 1000) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }
  if (abs >= 0.1) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  }
  if (abs >= 0.0001) {
    return value.toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 });
  }
  if (abs >= 0.000001) {
    return value.toFixed(8);
  }
  return value.toFixed(10).replace(/0+$/, '').replace(/\.$/, '.0');
}

export function getChartPriceFormat(samplePrice: number): {
  type: 'price';
  precision: number;
  minMove: number;
} {
  const abs = Math.abs(samplePrice);
  if (!Number.isFinite(abs) || abs === 0 || abs >= 100) {
    return { type: 'price', precision: 2, minMove: 0.01 };
  }
  if (abs >= 1) {
    return { type: 'price', precision: 4, minMove: 0.0001 };
  }
  if (abs >= 0.1) {
    return { type: 'price', precision: 5, minMove: 0.00001 };
  }
  if (abs >= 0.0001) {
    return { type: 'price', precision: 6, minMove: 0.000001 };
  }
  if (abs >= 0.000001) {
    return { type: 'price', precision: 8, minMove: 0.00000001 };
  }
  return { type: 'price', precision: 10, minMove: 0.0000000001 };
}

export function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function truncateAddress(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function formatFeeUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value === 0) return '$0.00';
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (value >= 1) return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (value >= 0.01) return `$${value.toFixed(2)}`;
  if (value >= 0.0001) return `$${value.toFixed(4)}`;
  return '<$0.0001';
}

export function formatFeeTierPct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return 'متغیر';
  const clean = Number(pct.toFixed(4)).toString();
  return `${clean}%`;
}

export function formatIsoDate(unixMs?: number): string {
  if (!unixMs || !Number.isFinite(unixMs) || unixMs <= 0) return '';
  return new Date(unixMs).toISOString().slice(0, 10);
}

export function formatPoolAgeFa(createdAtMs?: number): string {
  if (!createdAtMs || !Number.isFinite(createdAtMs) || createdAtMs <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000));
  if (diffSec < 60) return 'کمتر از ۱ دقیقه';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} دقیقه پیش`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ساعت پیش`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} روز پیش`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ماه پیش`;
  const years = Math.floor(days / 365);
  const remMonths = Math.floor((days % 365) / 30);
  return remMonths > 0 ? `${years} سال و ${remMonths} ماه` : `${years} سال`;
}

