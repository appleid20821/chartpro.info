import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Sparkles, Wand2 } from 'lucide-react';
import {
  analyzePineDiagnostics,
  getPineCompletions,
  type PineCompletionResult,
  type PineDiagnostic,
  type PineDictCategory,
  type PineDictEntry,
} from '../lib/pineIntelliSense';

interface PineCodeEditorProps {
  value: string;
  onChange: (nextCode: string) => void;
  disabled?: boolean;
  externalError?: string | null;
  ariaLabel?: string;
  minHeightClass?: string;
  compact?: boolean;
  onRunShortcut?: () => void;
  onSaveShortcut?: () => void;
}

const CATEGORY_BADGE: Record<PineDictCategory, { label: string; cls: string }> = {
  ta: { label: 'TA', cls: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30' },
  strategy: { label: 'STR', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30' },
  input: { label: 'INP', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30' },
  plot: { label: 'PLT', cls: 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30' },
  math: { label: 'MTH', cls: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30' },
  color: { label: 'CLR', cls: 'bg-pink-500/15 text-pink-600 dark:text-pink-300 border-pink-500/30' },
  series: { label: 'SER', cls: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30' },
  keyword: { label: 'KEY', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30' },
  variable: { label: 'VAR', cls: 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/30' },
};

/** Compute pixel coordinates of the textarea caret relative to viewport (fixed positioning) */
function getCaretViewportPosition(
  textarea: HTMLTextAreaElement,
  caretIndex: number
): { left: number; top: number; lineHeight: number } {
  const rect = textarea.getBoundingClientRect();
  const cs = window.getComputedStyle(textarea);
  const lineHeight = parseFloat(cs.lineHeight) || 20;
  const padTop = parseFloat(cs.paddingTop) || 12;
  const padLeft = parseFloat(cs.paddingLeft) || 12;

  const before = textarea.value.slice(0, caretIndex);
  const linesBefore = before.split('\n');
  const currentLineIdx = linesBefore.length - 1;
  const colText = linesBefore[currentLineIdx] ?? '';

  // Measure monospace column width accurately using a temporary canvas context
  let colPx = colText.length * 7.2;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      colPx = ctx.measureText(colText).width;
    }
  } catch {
    // fallback character width
  }

  const left = rect.left + padLeft + colPx - textarea.scrollLeft;
  const top = rect.top + padTop + currentLineIdx * lineHeight - textarea.scrollTop;
  return { left, top, lineHeight };
}

/** Lightweight Pine syntax highlighter that also wraps exact diagnostic token ranges with wavy red markers */
function renderHighlightedLine(
  lineText: string,
  lineDiagnostics: PineDiagnostic[],
  lineIdx: number
) {
  if (!lineText) return '\u00A0';

  // Split line into segments preserving exact diagnostic boundaries
  const cuts = new Set<number>([0, lineText.length]);
  for (const d of lineDiagnostics) {
    const s = Math.max(0, Math.min(lineText.length, d.startCol));
    const e = Math.max(s + 1, Math.min(lineText.length, d.endCol));
    cuts.add(s);
    cuts.add(e);
  }
  const sortedCuts = Array.from(cuts).sort((a, b) => a - b);

  // Determine comment start outside strings
  let commentStart = -1;
  let inQ: '"' | "'" | null = null;
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i];
    if (inQ) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQ) inQ = null;
    } else {
      if (ch === '"' || ch === "'") inQ = ch;
      else if (ch === '/' && lineText[i + 1] === '/') {
        commentStart = i;
        break;
      }
    }
  }

  const renderSyntaxChunk = (text: string, absOffset: number, keyPrefix: string) => {
    if (commentStart >= 0 && absOffset >= commentStart) {
      return (
        <span key={keyPrefix} className="text-slate-400 dark:text-slate-500 italic">
          {text}
        </span>
      );
    }

    // Sub-tokenize plain code into comments, strings, numbers, namespaces/keywords
    const parts: React.ReactNode[] = [];
    const subRe =
      /(\/\/.*$|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\b(?:ta|strategy|input|math|color|barstate|timeframe|syminfo)\.[A-Za-z0-9_]+\b|\b(?:if|else|for|var|varip|and|or|not|true|false|na|indicator|strategy|plot|hline|fill|plotshape|bgcolor|barcolor|alert|alertcondition)\b|\b(?:open|high|low|close|volume|hl2|hlc3|ohlc4|hlcc4|bar_index|time)\b|\b\d+(?:\.\d+)?\b)/g;

    let last = 0;
    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = subRe.exec(text)) !== null) {
      if (m.index > last) {
        parts.push(<span key={`${keyPrefix}_t${idx++}`}>{text.slice(last, m.index)}</span>);
      }
      const tok = m[0];
      let cls = '';
      if (tok.startsWith('//')) {
        cls = 'text-slate-400 dark:text-slate-500 italic';
      } else if (tok.startsWith('"') || tok.startsWith("'")) {
        cls = 'text-amber-600 dark:text-amber-300';
      } else if (/^\d/.test(tok)) {
        cls = 'text-orange-600 dark:text-orange-300';
      } else if (tok.startsWith('ta.')) {
        cls = 'text-cyan-600 dark:text-cyan-400';
      } else if (tok.startsWith('strategy.')) {
        cls = 'text-emerald-600 dark:text-emerald-400';
      } else if (tok.startsWith('input.')) {
        cls = 'text-amber-600 dark:text-amber-400';
      } else if (tok.startsWith('math.') || tok.startsWith('color.')) {
        cls = 'text-purple-600 dark:text-purple-400';
      } else if (/^(open|high|low|close|volume|hl2|hlc3|ohlc4|hlcc4|bar_index|time)$/.test(tok)) {
        cls = 'text-sky-600 dark:text-sky-300';
      } else {
        cls = 'text-blue-600 dark:text-blue-400 font-semibold';
      }
      parts.push(
        <span key={`${keyPrefix}_h${idx++}`} className={cls}>
          {tok}
        </span>
      );
      last = m.index + tok.length;
    }
    if (last < text.length) {
      parts.push(<span key={`${keyPrefix}_e`}>{text.slice(last)}</span>);
    }
    return parts;
  };

  const out: React.ReactNode[] = [];
  for (let i = 0; i < sortedCuts.length - 1; i++) {
    const s = sortedCuts[i];
    const e = sortedCuts[i + 1];
    if (e <= s) continue;
    const slice = lineText.slice(s, e);
    const matchingDiag = lineDiagnostics.find((d) => s >= d.startCol && e <= Math.max(d.startCol + 1, d.endCol));
    if (matchingDiag) {
      out.push(
        <span
          key={`l${lineIdx}_err_${s}`}
          className="bg-rose-500/22 text-rose-700 dark:text-rose-200 underline decoration-wavy decoration-rose-500 decoration-2 underline-offset-2 rounded-[2px]"
        >
          {slice}
        </span>
      );
    } else {
      out.push(renderSyntaxChunk(slice, s, `l${lineIdx}_c_${s}`));
    }
  }
  return out;
}

export function PineCodeEditor({
  value,
  onChange,
  disabled = false,
  externalError = null,
  ariaLabel = 'ویرایشگر کد Pine Script v5',
  minHeightClass = 'min-h-[300px]',
  compact = false,
  onRunShortcut,
  onSaveShortcut,
}: PineCodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const [completion, setCompletion] = useState<PineCompletionResult | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [popupCoords, setPopupCoords] = useState<{ left: number; top: number; lineHeight: number } | null>(
    null
  );
  const [activeCursorLine, setActiveCursorLine] = useState<number>(1);

  const lines = useMemo(() => value.split('\n'), [value]);
  const lineCount = Math.max(compact ? 14 : 15, lines.length);

  const diagnostics = useMemo(
    () => analyzePineDiagnostics(value, externalError),
    [value, externalError]
  );

  const diagnosticsByLine = useMemo(() => {
    const map = new Map<number, PineDiagnostic[]>();
    for (const d of diagnostics) {
      const arr = map.get(d.line);
      if (arr) arr.push(d);
      else map.set(d.line, [d]);
    }
    return map;
  }, [diagnostics]);

  const activeDiagnostic = useMemo(() => {
    const onLine = diagnosticsByLine.get(activeCursorLine);
    if (onLine && onLine.length > 0) return onLine[0];
    return diagnostics[0] ?? null;
  }, [diagnosticsByLine, activeCursorLine, diagnostics]);

  const syncScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }, []);

  const refreshCompletions = useCallback(
    (codeStr: string, caret: number, forceOpen = false) => {
      const ta = textareaRef.current;
      if (!ta || disabled) {
        setCompletion(null);
        return;
      }
      const lineNum = codeStr.slice(0, caret).split('\n').length;
      setActiveCursorLine(lineNum);

      const res = getPineCompletions(codeStr, caret);
      if (!res && !forceOpen) {
        setCompletion(null);
        return;
      }
      if (res) {
        setCompletion(res);
        setSelectedIdx(0);
        setPopupCoords(getCaretViewportPosition(ta, res.replaceStart));
      } else {
        setCompletion(null);
      }
    },
    [disabled]
  );

  const applyCompletion = useCallback(
    (entry: PineDictEntry) => {
      const ta = textareaRef.current;
      if (!ta || !completion) return;
      const before = value.slice(0, completion.replaceStart);
      const after = value.slice(completion.replaceEnd);
      // Avoid double '(' if next char is already '('
      const insertText =
        entry.insertText.endsWith('(') && after.startsWith('(')
          ? entry.insertText.slice(0, -1)
          : entry.insertText;
      const nextVal = before + insertText + after;
      const nextCaret = before.length + insertText.length;

      onChange(nextVal);
      setCompletion(null);

      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.selectionStart = nextCaret;
          textareaRef.current.selectionEnd = nextCaret;
          syncScroll();
        }
      });
    },
    [completion, value, onChange, syncScroll]
  );

  const applyQuickFix = useCallback(
    (diag: PineDiagnostic) => {
      if (!diag.suggestion) return;
      const arr = value.split('\n');
      const idx = diag.line - 1;
      if (idx < 0 || idx >= arr.length) return;
      const lineStr = arr[idx];
      arr[idx] = lineStr.slice(0, diag.startCol) + diag.suggestion + lineStr.slice(diag.endCol);
      onChange(arr.join('\n'));
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    },
    [value, onChange]
  );

  // Close popup when scrolling window or resizing
  useEffect(() => {
    if (!completion) return;
    const hide = () => setCompletion(null);
    window.addEventListener('resize', hide);
    return () => window.removeEventListener('resize', hide);
  }, [completion]);

  const textStyleCls = compact
    ? 'py-3 px-3 font-mono-num text-xs leading-5'
    : 'py-3.5 px-4 font-mono-num text-xs leading-6';
  const gutterStyleCls = compact
    ? 'py-3 px-2 text-right font-mono-num text-[11px] leading-5'
    : 'py-3.5 px-2.5 text-right font-mono-num text-xs leading-6';

  // Position popup directly ABOVE the word being typed (clamped cleanly within viewport)
  const popupStyle = useMemo(() => {
    if (!completion || !popupCoords) return null;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const popupW = 310;
    const clampedLeft = Math.max(10, Math.min(vw - popupW - 10, popupCoords.left));
    const spaceAbove = popupCoords.top;
    // Place ABOVE the word whenever there is at least 110px above it; only flip below if pinned to very top of screen
    if (spaceAbove >= 110) {
      return {
        left: clampedLeft,
        bottom: Math.max(12, window.innerHeight - popupCoords.top + 6),
        width: popupW,
      } as React.CSSProperties;
    }
    return {
      left: clampedLeft,
      top: popupCoords.top + popupCoords.lineHeight + 6,
      width: popupW,
    } as React.CSSProperties;
  }, [completion, popupCoords]);

  return (
    <div className={`relative flex flex-col flex-1 min-h-0 ${minHeightClass}`}>
      {/* Code Area: Gutter + Aligned Highlight Layer + Transparent Textarea */}
      <div dir="ltr" className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Line Numbers & Inline Error Badges */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className={`select-none overflow-hidden text-slate-400 dark:text-slate-500 bg-slate-50/70 dark:bg-[#0A0E17]/75 border-r border-slate-200/80 dark:border-[#1E2A40] shrink-0 ${gutterStyleCls}`}
        >
          {Array.from({ length: lineCount }, (_, idx) => {
            const ln = idx + 1;
            const lineErrs = diagnosticsByLine.get(ln);
            const hasErr = Boolean(lineErrs && lineErrs.length > 0);
            return (
              <div
                key={ln}
                className={`flex items-center justify-end gap-1 ${
                  hasErr ? 'text-rose-500 font-bold' : ''
                }`}
              >
                {hasErr && (
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0"
                    title={lineErrs![0].message}
                  />
                )}
                <span>{ln}</span>
              </div>
            );
          })}
        </div>

        {/* Aligned Code Canvas */}
        <div className="relative flex-1 min-w-0 overflow-hidden">
          {/* Highlight & Red Squiggle Underlay */}
          <pre
            ref={highlightRef}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre text-slate-800 dark:text-slate-100 ${textStyleCls}`}
          >
            {lines.map((lnText, i) => (
              <div key={i} className="min-h-[inherit]">
                {renderHighlightedLine(lnText, diagnosticsByLine.get(i + 1) ?? [], i)}
              </div>
            ))}
          </pre>

          {/* Interactive Transparent-Text Textarea */}
          <textarea
            ref={textareaRef}
            value={value}
            disabled={disabled}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label={ariaLabel}
            onScroll={() => {
              syncScroll();
              if (completion) setCompletion(null);
            }}
            onClick={(e) => {
              const caret = e.currentTarget.selectionStart ?? 0;
              setActiveCursorLine(value.slice(0, caret).split('\n').length);
              setCompletion(null);
            }}
            onBlur={() => {
              window.setTimeout(() => setCompletion(null), 160);
            }}
            onChange={(e) => {
              const nextVal = e.target.value;
              const caret = e.target.selectionStart ?? nextVal.length;
              onChange(nextVal);
              refreshCompletions(nextVal, caret);
            }}
            onKeyDown={(e) => {
              if (disabled) return;

              // Autocomplete popup keyboard navigation
              if (completion && completion.items.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i + 1) % completion.items.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i - 1 + completion.items.length) % completion.items.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  applyCompletion(completion.items[selectedIdx] ?? completion.items[0]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setCompletion(null);
                  return;
                }
              }

              // Manual trigger Ctrl+Space
              if (e.ctrlKey && e.code === 'Space') {
                e.preventDefault();
                refreshCompletions(value, e.currentTarget.selectionStart ?? value.length, true);
                return;
              }

              // Standard 4-space Tab indent when autocomplete is closed
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const nextVal = value.slice(0, start) + '    ' + value.slice(end);
                onChange(nextVal);
                window.requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = start + 4;
                  syncScroll();
                });
                return;
              }

              if (onRunShortcut && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onRunShortcut();
                return;
              }

              if (onSaveShortcut && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                onSaveShortcut();
              }
            }}
            className={`relative z-[1] w-full h-full bg-transparent text-transparent caret-blue-500 dark:caret-cyan-400 selection:bg-blue-500/30 focus:outline-none resize-none overflow-auto whitespace-pre disabled:opacity-55 disabled:cursor-not-allowed ${textStyleCls}`}
          />
        </div>
      </div>

      {/* Inline Diagnostic Inspector Bar (shows exact error word + 1-click Quick Fix) */}
      {activeDiagnostic && (
        <div
          dir="rtl"
          className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-rose-500/35 bg-rose-500/10 text-[11px] text-rose-700 dark:text-rose-300 shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span className="font-mono-num font-bold shrink-0">خط {activeDiagnostic.line}:</span>
            {activeDiagnostic.token && (
              <code
                dir="ltr"
                className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/35 font-mono text-[10.5px] font-bold text-rose-800 dark:text-rose-200 shrink-0"
              >
                {activeDiagnostic.token}
              </code>
            )}
            <span className="truncate">{activeDiagnostic.message}</span>
            {diagnostics.length > 1 && (
              <span className="text-[10px] opacity-75 shrink-0">
                ({diagnostics.length} خطا)
              </span>
            )}
          </div>

          {activeDiagnostic.suggestion && !disabled && (
            <button
              type="button"
              onClick={() => applyQuickFix(activeDiagnostic)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] font-semibold shrink-0 transition-colors cursor-pointer"
            >
              <Wand2 className="w-3 h-3" />
              <span>تبدیل به</span>
              <span dir="ltr" className="font-mono">
                {activeDiagnostic.suggestion}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Autocomplete Popup positioned directly ABOVE the typed word */}
      {completion && popupStyle && (
        <div
          style={popupStyle}
          dir="ltr"
          role="listbox"
          aria-label="پیشنهادهای دیکشنری پاین اسکریپت"
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-[160] rounded-xl border border-slate-300 dark:border-[#2A3955] bg-white/98 dark:bg-[#0D1322]/98 backdrop-blur-md shadow-2xl overflow-hidden"
        >
          <div
            dir="rtl"
            className="flex items-center justify-between px-2.5 py-1 border-b border-slate-200 dark:border-[#1E2A40] bg-slate-50/90 dark:bg-[#11192C] text-[10px] text-slate-500 dark:text-slate-400"
          >
            <span className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400">
              <Sparkles className="w-3 h-3" />
              دیکشنری پاین‌اسکریپت
            </span>
            <span dir="ltr" className="font-mono text-[9.5px]">
              Tab / Enter
            </span>
          </div>
          <div className="max-h-52 overflow-y-auto py-1">
            {completion.items.map((item, idx) => {
              const isSelected = idx === selectedIdx;
              const badge = CATEGORY_BADGE[item.category];
              return (
                <button
                  key={`${item.category}:${item.label}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyCompletion(item);
                  }}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-600/15 dark:bg-blue-500/25'
                      : 'hover:bg-slate-100 dark:hover:bg-[#17223B]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1 py-0.5 rounded border text-[9px] font-mono font-bold leading-none shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.label}
                      </span>
                    </div>
                    <div
                      dir="rtl"
                      className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5 text-right"
                    >
                      {item.descriptionFa}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
