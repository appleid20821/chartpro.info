import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  browserPopupRedirectResolver,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { ensureUserProfile } from '../lib/userStorage';
import {
  apiGetMe,
  apiLogin,
  apiLogout,
  apiRegister,
  type ServerAccountUser,
} from '../lib/serverAccountApi';
import { DEFAULT_LANGUAGE, isValidLanguageCode, type LanguageCode } from '../lib/i18n/languages';

export type AuthMode = 'server' | 'firebase' | 'guest';
export type AuthModalTab = 'login' | 'register';

interface AuthContextValue {
  user: User | null;
  serverUser: ServerAccountUser | null;
  authMode: AuthMode;
  activeEmail: string | null;
  activeDisplayName: string | null;
  activeScopeKey: string;
  isServerSynced: boolean;
  isCloudSynced: boolean;
  authReady: boolean;
  profileReady: boolean;
  authLoading: boolean;
  authError: string | null;
  authModalOpen: boolean;
  authModalTab: AuthModalTab;
  openAuthModal: (tab?: AuthModalTab) => void;
  closeAuthModal: () => void;
  registerWithEmail: (email: string, password: string, displayName?: string) => Promise<boolean>;
  loginWithEmail: (email: string, password: string) => Promise<boolean>;
  completeServerAuthUser: (account: ServerAccountUser) => Promise<void>;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  updateServerUserLanguage: (language: LanguageCode) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatFirebaseAuthError(err: unknown): string | null {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }

  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain') {
    return `دامنه «${host}» در دامنه‌های مجاز Firebase ثبت نشده است. برای ورود فوری روی همین دامنه، از فرم «ورود / ساخت حساب با جیمیل» در بالا استفاده کنید (ذخیره مستقیم روی سرور شما بدون نیاز به تنظیمات گوگل).`;
  }
  if (code === 'auth/popup-blocked') {
    return 'پنجره ورود گوگل توسط مرورگر مسدود شد. پاپ‌آپ را مجاز کنید یا با فرم جیمیل و رمز عبور بالا وارد شوید.';
  }
  if (code === 'auth/network-request-failed') {
    return 'اتصال به سرورهای گوگل برقرار نشد. می‌توانید بدون نیاز به فیلترشکن از فرم جیمیل و رمز عبور بالا وارد شوید.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'ورود مستقیم گوگل در تنظیمات پروژه فعال نیست. از فرم جیمیل و رمز عبور بالا استفاده کنید.';
  }
  if (code === 'auth/web-storage-unsupported' || code === 'auth/internal-error') {
    return 'مرورگر دسترسی پاپ‌آپ گوگل را محدود کرده است. از فرم جیمیل و رمز عبور بالا استفاده کنید.';
  }

  return `ورود با اکانت گوگل ناموفق بود (${code || rawMsg || 'خطای ناشناخته'}). می‌توانید از فرم جیمیل و رمز عبور بالا وارد شوید.`;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [serverUser, setServerUser] = useState<ServerAccountUser | null>(null);
  const [serverChecked, setServerChecked] = useState(false);
  const [firebaseChecked, setFirebaseChecked] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AuthModalTab>('login');

  // Check active server-side HttpOnly session cookie on mount
  useEffect(() => {
    let cancelled = false;
    apiGetMe()
      .then((u) => {
        if (!cancelled) {
          setServerUser(u);
          setServerChecked(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServerUser(null);
          setServerChecked(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen to Firebase Auth state (with a safe timeout if Google services are unreachable)
  useEffect(() => {
    let cancelled = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled) setFirebaseChecked(true);
    }, 2500);

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (cancelled) return;
      window.clearTimeout(fallbackTimer);
      setUser(nextUser);
      setFirebaseChecked(true);

      if (nextUser && nextUser.emailVerified && nextUser.email) {
        setProfileReady(false);
        try {
          await ensureUserProfile(nextUser);
          if (!cancelled) setProfileReady(true);
        } catch (err) {
          console.error('Failed to sync Firebase user profile:', err);
          if (!cancelled) {
            setProfileReady(false);
          }
        }
      } else {
        setProfileReady(false);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  const openAuthModal = useCallback((tab: AuthModalTab = 'login') => {
    setAuthError(null);
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setAuthError(null);
  }, []);

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName?: string): Promise<boolean> => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const htmlLang = typeof document !== 'undefined' ? document.documentElement.lang : '';
        const initialLang: LanguageCode = isValidLanguageCode(htmlLang) ? htmlLang : DEFAULT_LANGUAGE;
        const created = await apiRegister(email, password, displayName, initialLang);
        if (auth.currentUser) {
          await signOut(auth).catch(() => undefined);
        }
        setServerUser(created);
        setAuthModalOpen(false);
        return true;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'ثبت‌نام انجام نشد.');
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    []
  );

  const loginWithEmail = useCallback(async (email: string, password: string): Promise<boolean> => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const loggedIn = await apiLogin(email, password);
      if (auth.currentUser) {
        await signOut(auth).catch(() => undefined);
      }
      setServerUser(loggedIn);
      setAuthModalOpen(false);
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'ورود ناموفق بود.');
      return false;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const completeServerAuthUser = useCallback(async (account: ServerAccountUser) => {
    if (auth.currentUser) {
      await signOut(auth).catch(() => undefined);
    }
    setServerUser(account);
    setAuthError(null);
    setAuthModalOpen(false);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
      // Clear server session so Firebase Google session becomes the single active mode
      if (serverUser) {
        await apiLogout();
        setServerUser(null);
      }
      setAuthModalOpen(false);
      return true;
    } catch (err: unknown) {
      console.error('Firebase Google signInWithPopup failed:', err);
      const msg = formatFirebaseAuthError(err);
      if (msg) {
        setAuthError(msg);
      }
      return false;
    } finally {
      setAuthLoading(false);
    }
  }, [serverUser]);

  const signOutUser = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      if (serverUser) {
        await apiLogout();
        setServerUser(null);
      }
      if (auth.currentUser) {
        await signOut(auth);
      }
      setProfileReady(false);
    } catch {
      setAuthError('خطا در خروج از حساب کاربری.');
    } finally {
      setAuthLoading(false);
    }
  }, [serverUser]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const updateServerUserLanguage = useCallback((language: LanguageCode) => {
    setServerUser((prev) => (prev ? { ...prev, language } : prev));
  }, []);

  const authMode: AuthMode = serverUser ? 'server' : user ? 'firebase' : 'guest';
  const activeEmail = serverUser?.email ?? user?.email ?? null;
  const activeDisplayName = serverUser?.displayName ?? user?.displayName ?? null;

  const activeScopeKey = useMemo(() => {
    if (serverUser) return `srv_${serverUser.id}`;
    if (user?.uid) return user.uid;
    return 'guest';
  }, [serverUser, user?.uid]);

  const isServerSynced = Boolean(serverUser);
  const isCloudSynced = Boolean(!serverUser && user?.uid && profileReady);
  const authReady = serverChecked && firebaseChecked;

  return (
    <AuthContext.Provider
      value={{
        user,
        serverUser,
        authMode,
        activeEmail,
        activeDisplayName,
        activeScopeKey,
        isServerSynced,
        isCloudSynced,
        authReady,
        profileReady,
        authLoading,
        authError,
        authModalOpen,
        authModalTab,
        openAuthModal,
        closeAuthModal,
        registerWithEmail,
        loginWithEmail,
        completeServerAuthUser,
        signInWithGoogle,
        signOutUser,
        clearAuthError,
        updateServerUserLanguage,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
