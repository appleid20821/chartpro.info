import { useEffect, useState } from 'react';
import {
  clampSignedLimitOffset,
  computeSignedLimitOrderPrice,
  normalizeExchangeOrderType,
  normalizeLimitOffsetMode,
  type ExchangeWebhookConfig,
  type LimitOffsetMode,
} from '../lib/exchangeWebhooks';
import { formatAssetPrice } from '../lib/format';

interface SignedOffsetInputProps {
  value: number;
  mode: LimitOffsetMode;
  isDark: boolean;
  inputBaseClass: string;
  placeholder?: string;
  onCommit: (next: number) => void;
}

function formatOffsetDisplay(v: number): string {
  if (!Number.isFinite(v) || v === 0) return '0';
  return v > 0 ? `+${v}` : String(v);
}

function SignedOffsetInput({
  value,
  mode,
  isDark,
  inputBaseClass,
  placeholder,
  onCommit,
}: SignedOffsetInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatOffsetDisplay(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatOffsetDisplay(value));
    }
  }, [value, focused]);

  const handleChange = (raw: string) => {
    setDraft(raw);
    const cleaned = raw
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/,/g, '')
      .trim();
    if (cleaned === '' || cleaned === '-' || cleaned === '+' || cleaned === '.' || cleaned === '-.' || cleaned === '+.') {
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) {
      onCommit(clampSignedLimitOffset(parsed, mode));
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const clamped = clampSignedLimitOffset(draft, mode);
    onCommit(clamped);
    setDraft(formatOffsetDisplay(clamped));
  };

  const handleFlipSign = () => {
    const flipped = value === 0 ? (mode === 'price' ? -0.01 : -0.05) : clampSignedLimitOffset(-value, mode);
    onCommit(flipped);
    setDraft(formatOffsetDisplay(flipped));
  };

  return (
    <div className="flex items-center gap-1">
      <input
        type="text"
        inputMode="decimal"
        dir="ltr"
        value={draft}
        placeholder={placeholder ?? (mode === 'price' ? '+0.01 / -0.01' : '+0.05 / -0.05')}
        onFocus={() => setFocused(true)}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        className={`w-full min-w-0 px-2 py-1 rounded-md border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
      />
      <button
        type="button"
        onClick={handleFlipSign}
        title="تغییر علامت بالا (+) / پایین (-)"
        className={`px-1.5 py-1 rounded-md border text-[10px] font-mono-num font-bold shrink-0 cursor-pointer transition-colors ${
          isDark
            ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-400/60 hover:text-sky-300'
            : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-sky-500 hover:text-sky-700'
        }`}
      >
        ±
      </button>
    </div>
  );
}

interface ExchangeOrderTypesSectionProps {
  config: ExchangeWebhookConfig;
  samplePrice: number;
  isDark: boolean;
  inputBaseClass: string;
  onChange: (patch: Partial<ExchangeWebhookConfig>) => void;
}

export function ExchangeOrderTypesSection({
  config,
  samplePrice,
  isDark,
  inputBaseClass,
  onChange,
}: ExchangeOrderTypesSectionProps) {
  const entryBuyType = normalizeExchangeOrderType(config.buyOrderType);
  const entrySellType = normalizeExchangeOrderType(config.sellOrderType);
  const tslBuyType =
    config.tslBuyOrderType !== undefined ? normalizeExchangeOrderType(config.tslBuyOrderType) : entryBuyType;
  const tslSellType =
    config.tslSellOrderType !== undefined ? normalizeExchangeOrderType(config.tslSellOrderType) : entrySellType;
  const offsetMode: LimitOffsetMode =
    config.limitOffsetMode !== undefined ? normalizeLimitOffsetMode(config.limitOffsetMode) : 'price';

  const entryBuyOff = config.entryBuyLimitOffset ?? 0;
  const entrySellOff = config.entrySellLimitOffset ?? 0;
  const tslBuyOff = config.tslBuyLimitOffset ?? 0;
  const tslSellOff = config.tslSellLimitOffset ?? 0;

  const hasEntryLimit = entryBuyType === 'limit' || entrySellType === 'limit';
  const hasTslLimit = tslBuyType === 'limit' || tslSellType === 'limit';
  const hasAnyLimit = hasEntryLimit || hasTslLimit;

  const previewEntryBuy = computeSignedLimitOrderPrice(samplePrice, entryBuyType, entryBuyOff, offsetMode);
  const previewEntrySell = computeSignedLimitOrderPrice(samplePrice, entrySellType, entrySellOff, offsetMode);
  const previewTslBuy = computeSignedLimitOrderPrice(samplePrice, tslBuyType, tslBuyOff, offsetMode);
  const previewTslSell = computeSignedLimitOrderPrice(samplePrice, tslSellType, tslSellOff, offsetMode);

  const unitLabel = offsetMode === 'price' ? '$' : '%';
  const boxClass = isDark
    ? 'border-slate-800/90 bg-slate-950/45'
    : 'border-slate-200 bg-slate-50/70';

  return (
    <div className="space-y-2">
      {/* 1. Entry Order Types */}
      <div className={`rounded-lg border p-2 space-y-1.5 ${boxClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[10px] font-bold ${isDark ? 'text-sky-300' : 'text-sky-700'}`}>
            نوع سفارش ورود (Entry)
          </span>
          <span className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            باز کردن پوزیشن
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className={`block text-[10px] font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
              ورود خرید (Buy / Long)
            </span>
            <div className="grid grid-cols-2 gap-1">
              {(['market', 'limit'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onChange({ buyOrderType: t })}
                  className={`py-1 rounded border text-[10.5px] font-bold cursor-pointer transition-colors ${
                    entryBuyType === t
                      ? isDark
                        ? 'border-emerald-400/80 bg-emerald-500/15 text-emerald-300'
                        : 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'market' ? 'مارکت' : 'لیمیت'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <span className={`block text-[10px] font-semibold ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
              ورود فروش (Sell / Short)
            </span>
            <div className="grid grid-cols-2 gap-1">
              {(['market', 'limit'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onChange({ sellOrderType: t })}
                  className={`py-1 rounded border text-[10.5px] font-bold cursor-pointer transition-colors ${
                    entrySellType === t
                      ? isDark
                        ? 'border-rose-400/80 bg-rose-500/15 text-rose-300'
                        : 'border-rose-500 bg-rose-50 text-rose-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'market' ? 'مارکت' : 'لیمیت'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Trailing Stop / Exit Order Types (completely separate from Entry) */}
      <div className={`rounded-lg border p-2 space-y-1.5 ${boxClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[10px] font-bold ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
            نوع سفارش استاپ تریل / خروج (TSL)
          </span>
          <span className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            بستن پوزیشن
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className={`block text-[10px] font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
              تریل خرید (بستن Short)
            </span>
            <div className="grid grid-cols-2 gap-1">
              {(['market', 'limit'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onChange({ tslBuyOrderType: t })}
                  className={`py-1 rounded border text-[10.5px] font-bold cursor-pointer transition-colors ${
                    tslBuyType === t
                      ? isDark
                        ? 'border-amber-400/80 bg-amber-500/15 text-amber-200'
                        : 'border-amber-500 bg-amber-50 text-amber-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'market' ? 'مارکت' : 'لیمیت'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <span className={`block text-[10px] font-semibold ${isDark ? 'text-rose-400' : 'text-rose-700'}`}>
              تریل فروش (بستن Long)
            </span>
            <div className="grid grid-cols-2 gap-1">
              {(['market', 'limit'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onChange({ tslSellOrderType: t })}
                  className={`py-1 rounded border text-[10.5px] font-bold cursor-pointer transition-colors ${
                    tslSellType === t
                      ? isDark
                        ? 'border-amber-400/80 bg-amber-500/15 text-amber-200'
                        : 'border-amber-500 bg-amber-50 text-amber-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t === 'market' ? 'مارکت' : 'لیمیت'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Per-Side Signed Limit Price Offsets (Entry & TSL separately, Buy & Sell separately) */}
      {hasAnyLimit && (
        <div
          className={`rounded-lg border p-2 space-y-2 ${
            isDark
              ? 'border-sky-500/30 bg-sky-500/[0.06]'
              : 'border-sky-200 bg-sky-50/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className={`text-[10px] font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
              اختلاف قیمت سفارش لیمیت نسبت به تریگر
            </span>
            <div className="inline-flex rounded-md border overflow-hidden border-slate-300 dark:border-slate-700">
              {([
                { id: 'price' as const, label: 'قیمت ($)' },
                { id: 'pct' as const, label: 'درصد (%)' },
              ]).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChange({ limitOffsetMode: m.id })}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer transition-colors ${
                    offsetMode === m.id
                      ? 'bg-sky-600 text-white'
                      : isDark
                        ? 'bg-slate-900 text-slate-400 hover:text-slate-200'
                        : 'bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {hasEntryLimit && (
            <div className="space-y-1">
              <span className={`block text-[9.5px] font-bold ${isDark ? 'text-sky-300' : 'text-sky-700'}`}>
                اختلاف لیمیت ورود (Entry) — واحد {unitLabel}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1 text-[9.5px]">
                    <span className={isDark ? 'text-emerald-400 font-semibold' : 'text-emerald-700 font-semibold'}>
                      خرید Buy ({unitLabel})
                    </span>
                    <span dir="ltr" className={`font-mono-num tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      {entryBuyType === 'limit' ? `$${formatAssetPrice(previewEntryBuy)}` : 'مارکت'}
                    </span>
                  </div>
                  {entryBuyType === 'limit' ? (
                    <SignedOffsetInput
                      value={entryBuyOff}
                      mode={offsetMode}
                      isDark={isDark}
                      inputBaseClass={inputBaseClass}
                      onCommit={(next) => onChange({ entryBuyLimitOffset: next })}
                    />
                  ) : (
                    <div className={`px-2 py-1 rounded-md border text-[10px] text-center ${isDark ? 'border-slate-800 text-slate-500 bg-slate-950/40' : 'border-slate-200 text-slate-400 bg-white/60'}`}>
                      روی مارکت است
                    </div>
                  )}
                </div>

                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1 text-[9.5px]">
                    <span className={isDark ? 'text-rose-400 font-semibold' : 'text-rose-700 font-semibold'}>
                      فروش Sell ({unitLabel})
                    </span>
                    <span dir="ltr" className={`font-mono-num tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      {entrySellType === 'limit' ? `$${formatAssetPrice(previewEntrySell)}` : 'مارکت'}
                    </span>
                  </div>
                  {entrySellType === 'limit' ? (
                    <SignedOffsetInput
                      value={entrySellOff}
                      mode={offsetMode}
                      isDark={isDark}
                      inputBaseClass={inputBaseClass}
                      onCommit={(next) => onChange({ entrySellLimitOffset: next })}
                    />
                  ) : (
                    <div className={`px-2 py-1 rounded-md border text-[10px] text-center ${isDark ? 'border-slate-800 text-slate-500 bg-slate-950/40' : 'border-slate-200 text-slate-400 bg-white/60'}`}>
                      روی مارکت است
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {hasTslLimit && (
            <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
              <span className={`block text-[9.5px] font-bold ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                اختلاف لیمیت استاپ تریل / خروج (TSL) — واحد {unitLabel}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1 text-[9.5px]">
                    <span className={isDark ? 'text-emerald-400 font-semibold' : 'text-emerald-700 font-semibold'}>
                      بستن شورت Buy ({unitLabel})
                    </span>
                    <span dir="ltr" className={`font-mono-num tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      {tslBuyType === 'limit' ? `$${formatAssetPrice(previewTslBuy)}` : 'مارکت'}
                    </span>
                  </div>
                  {tslBuyType === 'limit' ? (
                    <SignedOffsetInput
                      value={tslBuyOff}
                      mode={offsetMode}
                      isDark={isDark}
                      inputBaseClass={inputBaseClass}
                      onCommit={(next) => onChange({ tslBuyLimitOffset: next })}
                    />
                  ) : (
                    <div className={`px-2 py-1 rounded-md border text-[10px] text-center ${isDark ? 'border-slate-800 text-slate-500 bg-slate-950/40' : 'border-slate-200 text-slate-400 bg-white/60'}`}>
                      روی مارکت است
                    </div>
                  )}
                </div>

                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1 text-[9.5px]">
                    <span className={isDark ? 'text-rose-400 font-semibold' : 'text-rose-700 font-semibold'}>
                      بستن لانگ Sell ({unitLabel})
                    </span>
                    <span dir="ltr" className={`font-mono-num tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      {tslSellType === 'limit' ? `$${formatAssetPrice(previewTslSell)}` : 'مارکت'}
                    </span>
                  </div>
                  {tslSellType === 'limit' ? (
                    <SignedOffsetInput
                      value={tslSellOff}
                      mode={offsetMode}
                      isDark={isDark}
                      inputBaseClass={inputBaseClass}
                      onCommit={(next) => onChange({ tslSellLimitOffset: next })}
                    />
                  ) : (
                    <div className={`px-2 py-1 rounded-md border text-[10px] text-center ${isDark ? 'border-slate-800 text-slate-500 bg-slate-950/40' : 'border-slate-200 text-slate-400 bg-white/60'}`}>
                      روی مارکت است
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <p className={`text-[9.5px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            عدد مثبت (<span dir="ltr" className="font-mono-num font-bold text-emerald-500">+0.01</span>) = بالاتر از قیمت تریگر · عدد منفی (<span dir="ltr" className="font-mono-num font-bold text-rose-500">-0.01</span>) = پایین‌تر از قیمت تریگر · ۰ = دقیقاً قیمت تریگر.
          </p>
        </div>
      )}
    </div>
  );
}
