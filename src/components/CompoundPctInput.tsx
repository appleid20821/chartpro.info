import React, { useEffect, useState } from 'react';

interface CompoundPctInputProps {
  value: number;
  onChange: (pct: number) => void;
  disabled?: boolean;
  isDark?: boolean;
  /** 'tailwind' uses dark: classes (for StrategyPanel); 'explicit' uses isDark prop (for floating modals) */
  themeMode?: 'tailwind' | 'explicit';
  size?: 'xs' | 'sm';
  ariaLabel?: string;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 100;
  return Math.max(1, Math.min(100, Math.round(n)));
}

export function CompoundPctInput({
  value,
  onChange,
  disabled = false,
  isDark = true,
  themeMode = 'explicit',
  size = 'xs',
  ariaLabel = 'درصد سود مرکب (۱ تا ۱۰۰)',
}: CompoundPctInputProps) {
  const safeValue = clampPct(value);
  const [draft, setDraft] = useState<string>(String(safeValue));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(safeValue));
    } else if (draft !== '' && Number(draft) !== safeValue) {
      setDraft(String(safeValue));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
    if (raw === '') {
      setDraft('');
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    if (num > 100) {
      setDraft('100');
      onChange(100);
      return;
    }
    setDraft(raw);
    if (num >= 1) {
      onChange(num);
    }
  };

  const commitDraft = () => {
    setIsFocused(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(String(safeValue));
      return;
    }
    const clamped = clampPct(Number(trimmed));
    setDraft(String(clamped));
    if (clamped !== safeValue) {
      onChange(clamped);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = e.shiftKey ? 5 : 1;
      const base = draft.trim() === '' ? safeValue : Number(draft);
      const next = clampPct((Number.isFinite(base) ? base : safeValue) + (e.key === 'ArrowUp' ? step : -step));
      setDraft(String(next));
      onChange(next);
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const containerColors =
    themeMode === 'tailwind'
      ? 'border-emerald-500/40 bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-emerald-200 focus-within:border-emerald-500'
      : isDark
        ? 'border-emerald-500/45 bg-slate-950/85 text-emerald-200 focus-within:border-emerald-400'
        : 'border-emerald-400 bg-white text-emerald-900 focus-within:border-emerald-600';

  const suffixColors =
    themeMode === 'tailwind'
      ? 'text-slate-500 dark:text-emerald-400/80'
      : isDark
        ? 'text-emerald-400/80'
        : 'text-emerald-700/80';

  const sizeClasses =
    size === 'sm'
      ? 'h-7 px-2 text-xs w-[68px]'
      : 'h-[22px] px-1.5 text-[10px] w-[56px]';

  return (
    <div
      dir="ltr"
      className={`inline-flex items-center rounded border font-mono-num transition-colors ${containerColors} ${sizeClasses} ${
        disabled ? 'opacity-60 cursor-not-allowed' : ''
      }`}
    >
      <input
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        disabled={disabled}
        value={draft}
        onFocus={(e) => {
          setIsFocused(true);
          e.currentTarget.select();
        }}
        onChange={handleChange}
        onBlur={commitDraft}
        onKeyDown={handleKeyDown}
        placeholder="100"
        className="w-full min-w-0 bg-transparent text-center font-bold outline-none disabled:cursor-not-allowed"
      />
      <span className={`select-none font-bold pl-0.5 ${suffixColors}`}>%</span>
    </div>
  );
}
