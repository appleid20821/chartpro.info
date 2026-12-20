import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from './AuthContext';
import {
  DEFAULT_LANGUAGE,
  getLanguageMeta,
  isValidLanguageCode,
  type LanguageCode,
  type LanguageMeta,
} from '../lib/i18n/languages';
import {
  CORE_TRANSLATIONS,
  formatCoreTranslation,
  type CoreTranslationKey,
} from '../lib/i18n/coreTranslations';
import { domI18nBridge } from '../lib/i18n/domI18nBridge';
import { translatePhrase } from '../lib/i18n/patternTranslator';
import {
  loadCloudUserLanguage,
  readLocalLanguage,
  saveCloudUserLanguage,
  writeLocalLanguage,
} from '../lib/userStorage';
import { apiSaveServerLanguage } from '../lib/serverAccountApi';

interface LanguageContextValue {
  lang: LanguageCode;
  meta: LanguageMeta;
  dir: 'ltr' | 'rtl';
  locale: string;
  isAccountSynced: boolean;
  setLanguage: (next: LanguageCode) => void;
  t: (key: CoreTranslationKey, vars?: Record<string, string | number>) => string;
  tr: (text: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const {
    authReady,
    authMode,
    activeScopeKey,
    user,
    serverUser,
    profileReady,
    updateServerUserLanguage,
  } = useAuth();

  // Default to English unless guest already explicitly chose a language in this browser
  const [lang, setLangState] = useState<LanguageCode>(() => {
    const savedGuest = readLocalLanguage('guest');
    return savedGuest ?? DEFAULT_LANGUAGE;
  });

  // Load the active account's saved language whenever account/scope changes
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    if (authMode === 'server' && serverUser) {
      const resolved =
        (isValidLanguageCode(serverUser.language) ? serverUser.language : null) ??
        readLocalLanguage(activeScopeKey) ??
        DEFAULT_LANGUAGE;
      setLangState(resolved);
      writeLocalLanguage(activeScopeKey, resolved);
      return;
    }

    if (authMode === 'firebase' && user?.uid) {
      const localCached = readLocalLanguage(activeScopeKey) ?? DEFAULT_LANGUAGE;
      setLangState(localCached);

      if (profileReady) {
        void loadCloudUserLanguage(user.uid)
          .then((cloudLang) => {
            if (cancelled) return;
            if (cloudLang && isValidLanguageCode(cloudLang)) {
              setLangState(cloudLang);
              writeLocalLanguage(activeScopeKey, cloudLang);
            }
          })
          .catch(() => undefined);
      }
      return () => {
        cancelled = true;
      };
    }

    // Guest mode: restore guest preference or default English
    const guestSaved = readLocalLanguage('guest') ?? DEFAULT_LANGUAGE;
    setLangState(guestSaved);
    return () => {
      cancelled = true;
    };
  }, [authReady, authMode, activeScopeKey, serverUser?.id, serverUser?.language, user?.uid, profileReady]);

  const meta = useMemo(() => getLanguageMeta(lang), [lang]);

  // Keep <html lang dir>, document.title, and DOM i18n bridge synced synchronously
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.lang = meta.code;
    html.dir = meta.dir;
    document.title = CORE_TRANSLATIONS[meta.code].pageTitle;
    domI18nBridge.start(meta.code);
    domI18nBridge.setLanguage(meta.code);
  }, [meta]);

  useEffect(() => {
    return () => {
      domI18nBridge.stop();
    };
  }, []);

  const setLanguage = useCallback(
    (next: LanguageCode) => {
      if (!isValidLanguageCode(next)) return;
      setLangState(next);
      writeLocalLanguage(activeScopeKey, next);

      if (authMode === 'server' && serverUser?.id) {
        updateServerUserLanguage(next);
        void apiSaveServerLanguage(next).catch((err) => {
          console.error('Failed to persist language on server:', err);
        });
      } else if (authMode === 'firebase' && user?.uid && profileReady) {
        void saveCloudUserLanguage(user.uid, next).catch((err) => {
          console.error('Failed to persist language in Firestore:', err);
        });
      }
    },
    [activeScopeKey, authMode, serverUser?.id, user?.uid, profileReady, updateServerUserLanguage]
  );

  const t = useCallback(
    (key: CoreTranslationKey, vars?: Record<string, string | number>) =>
      formatCoreTranslation(lang, key, vars),
    [lang]
  );

  const tr = useCallback((text: string) => translatePhrase(text, lang), [lang]);

  const isAccountSynced = authMode === 'server' || (authMode === 'firebase' && profileReady);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      meta,
      dir: meta.dir,
      locale: meta.locale,
      isAccountSynced,
      setLanguage,
      t,
      tr,
    }),
    [lang, meta, isAccountSynced, setLanguage, t, tr]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }
  return ctx;
}
