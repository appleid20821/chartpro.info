import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  FAMOUS_INDICATORS,
  INDICATOR_CATEGORIES,
  type ActiveIndicatorConfig,
  type IndicatorCategory,
  type IndicatorDefinition,
} from '../lib/technicalIndicators';

interface IndicatorsModalProps {
  open: boolean;
  onClose: () => void;
  activeIndicators: ActiveIndicatorConfig[];
  initialEditId?: string | null;
  onToggleIndicator: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onUpdateParams: (id: string, nextParams: Record<string, number>) => void;
  onResetParams: (id: string) => void;
  onClearAll: () => void;
  onOpenFloatingSettings?: (id: string) => void;
  onEditIndicatorPine?: (id: string) => void;
}

export function IndicatorsModal({
  open,
  onClose,
  activeIndicators,
  initialEditId = null,
  onToggleIndicator,
  onToggleVisible,
  onUpdateParams,
  onResetParams,
  onClearAll,
  onOpenFloatingSettings,
  onEditIndicatorPine,
}: IndicatorsModalProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | IndicatorCategory | 'active'>('all');
  const [editingId, setEditingId] = useState<string | null>(initialEditId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setEditingId(initialEditId ?? null);
    if (initialEditId) {
      setCategory('active');
    }
    const timer = setTimeout(() => {
      if (!initialEditId) searchInputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [open, initialEditId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activeMap = useMemo(
    () => new Map<string, ActiveIndicatorConfig>(activeIndicators.map((a) => [a.id, a])),
    [activeIndicators]
  );

  const filteredIndicators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FAMOUS_INDICATORS.filter((ind) => {
      if (category === 'active' && !activeMap.has(ind.id)) return false;
      if (category !== 'all' && category !== 'active' && ind.category !== category) return false;
      if (!q) return true;
      return (
        ind.shortName.toLowerCase().includes(q) ||
        ind.id.toLowerCase().includes(q) ||
        ind.nameFa.toLowerCase().includes(q) ||
        ind.descriptionFa.toLowerCase().includes(q)
      );
    });
  }, [search, category, activeMap]);

  if (!open) return null;

  const getCategoryCount = (catId: 'all' | IndicatorCategory | 'active'): number => {
    if (catId === 'all') return FAMOUS_INDICATORS.length;
    if (catId === 'active') return activeIndicators.length;
    return FAMOUS_INDICATORS.filter((i) => i.category === catId).length;
  };

  const renderParamSummary = (def: IndicatorDefinition, active?: ActiveIndicatorConfig): string => {
    if (def.params.length === 0) return 'خودکار';
    return def.params
      .map((p) => {
        const val = active?.params[p.key] ?? p.defaultValue;
        return `${p.label}: ${Number.isInteger(val) ? val : val.toFixed(2).replace(/\.?0+$/, '')}`;
      })
      .join(' · ');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="کتابخانه اندیکاتورهای تکنیکال"
        className="w-full max-w-2xl max-h-[84vh] flex flex-col rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-[#1E2636]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              اندیکاتورهای تکنیکال
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              بدون محدودیت تعداد — از هر اندیکاتور یک نمونه روی چارت قابل افزودن است
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeIndicators.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                حذف همه ({activeIndicators.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن"
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#161D2C] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search + Category Filter Bar */}
        <div className="px-5 py-3 space-y-3 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622]/70">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجوی اندیکاتور (مثلاً RSI، MACD، بولینگر، ایچیموکو، سوپرترند، EMA...)"
              className="w-full pr-9 pl-8 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="پاک کردن جستجو"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {INDICATOR_CATEGORIES.map((cat) => {
              const count = getCategoryCount(cat.id);
              const isSelected = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span
                    className={`font-mono-num text-[11px] ${
                      isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Indicator List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#182030]">
          {filteredIndicators.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {category === 'active'
                  ? 'هنوز هیچ اندیکاتوری روی چارت اضافه نشده است.'
                  : 'اندیکاتوری با این عبارت پیدا نشد.'}
              </p>
              {category === 'active' && (
                <button
                  type="button"
                  onClick={() => setCategory('all')}
                  className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                >
                  مشاهده همه اندیکاتورها
                </button>
              )}
            </div>
          ) : (
            filteredIndicators.map((ind) => {
              const activeCfg = activeMap.get(ind.id);
              const isAdded = Boolean(activeCfg);
              const isEditing = editingId === ind.id && isAdded;

              return (
                <div
                  key={ind.id}
                  className={`px-5 py-3 transition-colors ${
                    isAdded
                      ? 'bg-blue-500/[0.04] dark:bg-blue-500/[0.06]'
                      : 'hover:bg-slate-50 dark:hover:bg-[#121927]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-4">
                    {/* Indicator Info */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: ind.accentColor }}
                        />
                        <span
                          dir="ltr"
                          className="text-sm font-semibold font-mono-num text-slate-900 dark:text-white whitespace-nowrap"
                        >
                          {ind.shortName}
                        </span>
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                          {ind.nameFa}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{ind.placement === 'overlay' ? 'روی نمودار قیمت' : 'پنل مجزا پایین چارت'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{renderParamSummary(ind, activeCfg)}</span>
                        <span aria-hidden="true" className="hidden sm:inline">·</span>
                        <span className="hidden sm:inline truncate max-w-md">{ind.descriptionFa}</span>
                      </div>
                    </div>

                    {/* Row Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isAdded && activeCfg && (
                        <>
                          <button
                            type="button"
                            onClick={() => onToggleVisible(ind.id)}
                            title={activeCfg.visible ? 'مخفی کردن موقت' : 'نمایش روی چارت'}
                            aria-label={activeCfg.visible ? 'مخفی کردن' : 'نمایش'}
                            className={`p-1.5 rounded-md border transition-colors ${
                              activeCfg.visible
                                ? 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {activeCfg.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (onOpenFloatingSettings) {
                                onClose();
                                onOpenFloatingSettings(ind.id);
                              } else {
                                setEditingId(isEditing ? null : ind.id);
                              }
                            }}
                            title="باز کردن پنجره شناور تنظیمات"
                            aria-label="تنظیمات اندیکاتور"
                            className={`p-1.5 rounded-md border transition-colors ${
                              isEditing
                                ? 'border-blue-500/50 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                : 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                            }`}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      {onEditIndicatorPine && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onEditIndicatorPine(ind.id);
                          }}
                          title="ادیت کد اندیکاتور در پاین اسکریپت (اعمال زنده روی چارت)"
                          className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                            activeCfg?.customPineCode
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                              : 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400'
                          }`}
                        >
                          <Code2 className="w-3.5 h-3.5" />
                          <span>ادیت</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (isAdded && editingId === ind.id) setEditingId(null);
                          onToggleIndicator(ind.id);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          isAdded
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400'
                            : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#141B29] text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
                        }`}
                      >
                        {isAdded ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>روی چارت</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>افزودن</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Inline Parameter Editor */}
                  {isEditing && activeCfg && ind.params.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200/70 dark:border-[#1E2636] flex flex-wrap items-end gap-3">
                      {ind.params.map((spec) => {
                        const val = activeCfg.params[spec.key] ?? spec.defaultValue;
                        return (
                          <label key={spec.key} className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{spec.label}</span>
                            <input
                              type="number"
                              dir="ltr"
                              min={spec.min}
                              max={spec.max}
                              step={spec.step}
                              value={val}
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                if (!Number.isFinite(parsed)) return;
                                const clamped = Math.min(spec.max, Math.max(spec.min, parsed));
                                onUpdateParams(ind.id, { ...activeCfg.params, [spec.key]: clamped });
                              }}
                              className="w-24 px-2.5 py-1 text-xs font-mono-num rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </label>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => onResetParams(ind.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] rounded-md border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233] transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        پیش‌فرض
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622]/70 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>اندیکاتورهای فعال:</span>
            <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
              {activeIndicators.length}
            </span>
            <span aria-hidden="true">·</span>
            <span>مجموع کتابخانه: {FAMOUS_INDICATORS.length}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
          >
            تایید و بستن
          </button>
        </div>
      </div>
    </div>
  );
}
