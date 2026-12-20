import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { CORE_TRANSLATIONS } from '../lib/i18n/coreTranslations';
import { getLanguageMeta, sanitizeLanguage } from '../lib/i18n/languages';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function getActiveLang() {
  const htmlLang = typeof document !== 'undefined' ? document.documentElement.lang : 'en';
  return sanitizeLanguage(htmlLang);
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const lang = getActiveLang();
    let readable = error?.message || CORE_TRANSLATIONS[lang].errorBoundaryFallback;
    try {
      const parsed = JSON.parse(readable) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `Database error (${parsed.operationType ?? 'op'}): ${parsed.error}`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ETHLab ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      const lang = getActiveLang();
      const meta = getLanguageMeta(lang);
      const copy = CORE_TRANSLATIONS[lang];

      return (
        <div
          dir={meta.dir}
          className="min-h-screen flex items-center justify-center bg-[#0B0F17] text-slate-100 p-6"
        >
          <div className="max-w-md w-full rounded-xl border border-rose-500/30 bg-[#111622] p-6 space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-base font-bold">{copy.errorBoundaryTitle}</h1>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {copy.reloadPage}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
