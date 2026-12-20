import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { SUPPORTED_LANGUAGES } from '../lib/i18n/languages';

export function LanguageSwitcher() {
  const { lang, meta, dir, isAccountSynced, setLanguage, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative shrink-0" data-no-translate="true">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('selectLanguage')}
        title={t('selectLanguage')}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131926] hover:border-blue-500/50 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Globe className="w-3.5 h-3.5 text-blue-500 shrink-0" />
        <span className="font-mono-num text-[11px] tracking-wide">{meta.shortLabel}</span>
        <ChevronDown
          className={`w-3 h-3 text-slate-400 transition-transform shrink-0 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('language')}
          className={`absolute ${
            dir === 'rtl' ? 'left-0' : 'right-0'
          } mt-2 w-52 rounded-xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] shadow-2xl z-50 overflow-hidden`}
        >
          <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1E2636] flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {t('language')}
            </span>
            <span className="text-[10px] font-mono-num text-slate-400">
              {SUPPORTED_LANGUAGES.length}
            </span>
          </div>

          <div className="p-1.5 flex flex-col gap-0.5">
            {SUPPORTED_LANGUAGES.map((item) => {
              const active = item.code === lang;
              return (
                <button
                  key={item.code}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setLanguage(item.code);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600/12 text-blue-600 dark:text-blue-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192234]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center w-6 h-5 rounded bg-slate-100 dark:bg-[#182235] text-[10px] font-mono-num font-bold text-slate-600 dark:text-slate-300 shrink-0">
                      {item.shortLabel}
                    </span>
                    <span className="truncate">{item.nativeName}</span>
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-blue-500 shrink-0" />}
                </button>
              );
            })}
          </div>

          <div className="px-3 py-2 border-t border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0D121D]">
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
              {isAccountSynced ? t('savedToAccount') : t('savedLocally')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
