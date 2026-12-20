import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Server,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth, type AuthModalTab } from '../context/AuthContext';
import {
  apiConfirmPasswordReset,
  apiGetAuthPolicy,
  apiRequestPasswordResetCode,
  apiRequestRegisterCode,
  apiVerifyRegisterCode,
  type AuthPolicyInfo,
} from '../lib/serverAccountApi';
import { DEFAULT_LANGUAGE, isValidLanguageCode, type LanguageCode } from '../lib/i18n/languages';

type AuthViewMode = AuthModalTab | 'forgot';

interface AuthModalProps {
  onOpenGuestSupport?: () => void;
}

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.94H1.28v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.31A7.22 7.22 0 0 1 4.9 12c0-.8.14-1.58.38-2.31V6.59H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.41l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.59l4 3.1C6.23 6.86 8.88 4.75 12 4.75z"
      />
    </svg>
  );
}

function isStrictGmailClient(email: string): boolean {
  const norm = email.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@gmail\.com$/.test(norm);
}

export function AuthModal({ onOpenGuestSupport }: AuthModalProps) {
  const {
    authModalOpen,
    authModalTab,
    authLoading,
    authError,
    closeAuthModal,
    clearAuthError,
    loginWithEmail,
    registerWithEmail,
    completeServerAuthUser,
    signInWithGoogle,
  } = useAuth();

  const [viewMode, setViewMode] = useState<AuthViewMode>(authModalTab);
  const [policy, setPolicy] = useState<AuthPolicyInfo>({
    registrationEnabled: true,
    registrationClosedMessage: '',
    requireEmailVerification: false,
    gmailOnlyRegistration: true,
    smtpConfigured: false,
  });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // 2FA Registration step state
  const [registerStep, setRegisterStep] = useState<'form' | 'otp'>('form');
  const [otpCode, setOtpCode] = useState('');

  // Password Recovery step state
  const [forgotStep, setForgotStep] = useState<'email' | 'confirm'>('email');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Shared UI states
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (authModalOpen) {
      setViewMode(authModalTab);
      setRegisterStep('form');
      setForgotStep('email');
      setOtpCode('');
      setResetCode('');
      setNewPassword('');
      setPassword('');
      setLocalError(null);
      setLocalSuccess(null);
      setResendCooldownSec(0);
      apiGetAuthPolicy().then(setPolicy).catch(() => undefined);
    }
  }, [authModalOpen, authModalTab]);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (!authModalOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAuthModal();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [authModalOpen, closeAuthModal]);

  if (!authModalOpen) return null;

  const switchMode = (next: AuthViewMode) => {
    setViewMode(next);
    setRegisterStep('form');
    setForgotStep('email');
    setOtpCode('');
    setResetCode('');
    setNewPassword('');
    setLocalError(null);
    setLocalSuccess(null);
    clearAuthError();
  };

  const getCurrentLang = (): LanguageCode => {
    const htmlLang = typeof document !== 'undefined' ? document.documentElement.lang : '';
    return isValidLanguageCode(htmlLang) ? htmlLang : DEFAULT_LANGUAGE;
  };

  const handleLoginOrRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearAuthError();

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setLocalError('لطفاً یک آدرس جیمیل معتبر وارد کنید (مثلاً name@gmail.com).');
      return;
    }

    if (viewMode === 'register') {
      if (!policy.registrationEnabled) {
        setLocalError(
          policy.registrationClosedMessage || 'ثبت‌نام کاربر جدید در حال حاضر غیرفعال است.'
        );
        return;
      }
      if (policy.gmailOnlyRegistration && !isStrictGmailClient(cleanEmail)) {
        setLocalError('ثبت‌نام فقط با آدرس جیمیل (@gmail.com) مجاز است.');
        return;
      }

      if (registerStep === 'form') {
        if (password.length < 6) {
          setLocalError('رمز عبور باید حداقل ۶ کاراکتر باشد.');
          return;
        }
        if (policy.requireEmailVerification) {
          setBusy(true);
          try {
            const res = await apiRequestRegisterCode(
              cleanEmail,
              password,
              displayName.trim() || undefined,
              getCurrentLang()
            );
            setRegisterStep('otp');
            setOtpCode('');
            setResendCooldownSec(res.cooldownSec || 60);
            setLocalSuccess(`کد تایید ۶ رقمی به جیمیل ${cleanEmail} ارسال شد. لطفاً صندوق ورودی یا پوشه Spam را بررسی کنید.`);
          } catch (err) {
            setLocalError(err instanceof Error ? err.message : 'ارسال کد تایید ناموفق بود.');
          } finally {
            setBusy(false);
          }
        } else {
          await registerWithEmail(cleanEmail, password, displayName.trim() || undefined);
        }
        return;
      }

      // Step 2: Verify 6-digit OTP code
      const cleanCode = otpCode.replace(/\D/g, '').slice(0, 6);
      if (cleanCode.length !== 6) {
        setLocalError('لطفاً کد تایید ۶ رقمی ارسال‌شده به جیمیل خود را وارد کنید.');
        return;
      }
      setBusy(true);
      try {
        const createdUser = await apiVerifyRegisterCode(cleanEmail, cleanCode);
        await completeServerAuthUser(createdUser);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'کد تایید اشتباه یا منقضی شده است.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Login flow
    if (password.length < 6) {
      setLocalError('رمز عبور باید حداقل ۶ کاراکتر باشد.');
      return;
    }
    await loginWithEmail(cleanEmail, password);
  };

  const handleResendRegisterCode = async () => {
    if (resendCooldownSec > 0 || busy) return;
    setLocalError(null);
    setLocalSuccess(null);
    const cleanEmail = email.trim().toLowerCase();
    setBusy(true);
    try {
      const res = await apiRequestRegisterCode(
        cleanEmail,
        password,
        displayName.trim() || undefined,
        getCurrentLang()
      );
      setResendCooldownSec(res.cooldownSec || 60);
      setLocalSuccess('کد تایید جدید به جیمیل شما ارسال شد.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'ارسال مجدد کد ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearAuthError();

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setLocalError('لطفاً آدرس جیمیل حساب خود را به‌درستی وارد کنید.');
      return;
    }

    if (forgotStep === 'email') {
      setBusy(true);
      try {
        const res = await apiRequestPasswordResetCode(cleanEmail);
        setForgotStep('confirm');
        setResetCode('');
        setNewPassword('');
        setResendCooldownSec(res.cooldownSec || 60);
        setLocalSuccess(res.message);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'ارسال کد بازیابی ناموفق بود.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Confirm password reset
    const cleanCode = resetCode.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setLocalError('لطفاً کد بازیابی ۶ رقمی ارسال‌شده به جیمیل را وارد کنید.');
      return;
    }
    if (newPassword.length < 6) {
      setLocalError('رمز عبور جدید باید حداقل ۶ کاراکتر باشد.');
      return;
    }
    setBusy(true);
    try {
      const updatedUser = await apiConfirmPasswordReset(cleanEmail, cleanCode, newPassword);
      await completeServerAuthUser(updatedUser);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'بازنشانی رمز عبور ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendForgotCode = async () => {
    if (resendCooldownSec > 0 || busy) return;
    setLocalError(null);
    setLocalSuccess(null);
    const cleanEmail = email.trim().toLowerCase();
    setBusy(true);
    try {
      const res = await apiRequestPasswordResetCode(cleanEmail);
      setResendCooldownSec(res.cooldownSec || 60);
      setLocalSuccess('کد بازیابی مجدد به جیمیل شما ارسال شد.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'ارسال مجدد کد بازیابی ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const isLoading = authLoading || busy;
  const activeError = localError || authError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeAuthModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ethlab-auth-title"
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#101521] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#1E2636]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
              {viewMode === 'forgot' ? <KeyRound className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
            </span>
            <div>
              <h2
                id="ethlab-auth-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                {viewMode === 'forgot'
                  ? 'بازیابی رمز عبور با جیمیل'
                  : 'حساب کاربری جیمیل ETHLab'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {viewMode === 'forgot'
                  ? 'کد تایید ۶ رقمی به جیمیل شما ارسال می‌شود'
                  : 'ذخیره دائمی استراتژی‌ها، ترسیم‌ها و تنظیمات'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="بستن پنجره ورود"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#192234] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs (Login / Register) */}
        {viewMode !== 'forgot' ? (
          <div className="px-5 pt-4">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
                  viewMode === 'login'
                    ? 'bg-white dark:bg-[#1A2438] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                ورود با جیمیل
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 ${
                  viewMode === 'register'
                    ? 'bg-white dark:bg-[#1A2438] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {!policy.registrationEnabled && <Lock className="w-3 h-3 text-rose-500" />}
                <span>ساخت حساب جدید</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-5 pt-4">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              بازگشت به صفحه ورود
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-5 space-y-4">
          {viewMode === 'register' && policy.registrationEnabled && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-700 dark:text-blue-300 leading-relaxed">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {policy.gmailOnlyRegistration
                  ? 'ثبت‌نام فقط با آدرس جیمیل (@gmail.com) امکان‌پذیر است.'
                  : 'با ایمیل شخصی خود ثبت‌نام کنید.'}{' '}
                {policy.requireEmailVerification
                  ? 'پس از وارد کردن مشخصات، یک کد تایید ۲ مرحله‌ای ۶ رقمی به جیمیل شما ارسال می‌شود.'
                  : 'ثبت‌نام به‌صورت مستقیم و بدون نیاز به تایید ۲ مرحله‌ای انجام می‌شود.'}
              </span>
            </div>
          )}

          {viewMode === 'login' && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-300 leading-relaxed">
              <Server className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                تمام استراتژی‌ها و ترسیم‌های شما مستقیماً روی سرور ذخیره می‌شود و از هر مرورگر یا دستگاهی قابل دسترسی است.
              </span>
            </div>
          )}

          {activeError && (
            <div className="px-3 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-200 leading-relaxed">
              {activeError}
            </div>
          )}

          {localSuccess && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{localSuccess}</span>
            </div>
          )}

          {/* FORGOT PASSWORD VIEW */}
          {viewMode === 'forgot' ? (
            <form onSubmit={(e) => void handleForgotSubmit(e)} className="space-y-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  آدرس جیمیل حساب کاربری
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    dir="ltr"
                    required
                    disabled={forgotStep === 'confirm'}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setLocalError(null);
                    }}
                    placeholder="yourname@gmail.com"
                    className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 text-left disabled:opacity-65"
                  />
                </div>
              </div>

              {forgotStep === 'confirm' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      کد تایید ۶ رقمی ارسال‌شده به جیمیل
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      maxLength={6}
                      required
                      value={resetCode}
                      onChange={(e) => {
                        setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setLocalError(null);
                      }}
                      placeholder="123456"
                      className="w-full px-3 py-2.5 rounded-xl border border-amber-400/50 bg-slate-50 dark:bg-[#0B0F17] text-center text-base font-mono font-bold tracking-[0.45em] text-slate-900 dark:text-amber-300 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      رمز عبور جدید (حداقل ۶ کاراکتر)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        dir="ltr"
                        required
                        minLength={6}
                        maxLength={128}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="••••••••"
                        className="w-full ps-9 pe-9 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 text-left"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition-colors disabled:opacity-60"
              >
                {isLoading
                  ? 'لطفاً صبر کنید...'
                  : forgotStep === 'email'
                  ? 'ارسال کد بازیابی ۶ رقمی به جیمیل'
                  : 'تایید کد و تغییر رمز عبور'}
              </button>

              {forgotStep === 'confirm' && (
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotStep('email');
                      setLocalError(null);
                      setLocalSuccess(null);
                    }}
                    className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                  >
                    ویرایش جیمیل
                  </button>
                  <button
                    type="button"
                    disabled={resendCooldownSec > 0 || isLoading}
                    onClick={() => void handleResendForgotCode()}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {resendCooldownSec > 0
                      ? `ارسال مجدد (${resendCooldownSec} ثانیه)`
                      : 'ارسال مجدد کد'}
                  </button>
                </div>
              )}
            </form>
          ) : viewMode === 'register' && !policy.registrationEnabled ? (
            <div className="p-4 rounded-2xl border border-rose-500/35 bg-rose-500/10 space-y-3 text-right">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <Lock className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-xs font-bold text-rose-800 dark:text-rose-200">
                    ثبت‌نام کاربر جدید موقتاً غیرفعال است
                  </h3>
                  <p className="text-[10.5px] text-rose-700/80 dark:text-rose-300/80">
                    توضیحات مدیر سایت:
                  </p>
                </div>
              </div>

              <div className="px-3.5 py-3 rounded-xl bg-white/85 dark:bg-[#0B0F17]/90 border border-rose-500/20 text-xs text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                {policy.registrationClosedMessage ||
                  'ثبت‌نام کاربر جدید در حال حاضر غیرفعال است. در صورت نیاز می‌توانید از بخش پشتیبانی با مدیر سایت در ارتباط باشید.'}
              </div>

              <button
                type="button"
                onClick={() => switchMode('login')}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
              >
                حساب کاربری دارم — بازگشت به ورود
              </button>
            </div>
          ) : (
            /* LOGIN OR 2FA REGISTER FORM */
            <form onSubmit={(e) => void handleLoginOrRegisterSubmit(e)} className="space-y-3">
              {viewMode === 'register' && registerStep === 'otp' ? (
                <>
                  <div className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636] text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span className="truncate" dir="ltr">
                      {email}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRegisterStep('form');
                        setLocalError(null);
                        setLocalSuccess(null);
                      }}
                      className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold hover:underline shrink-0 ms-2"
                    >
                      ویرایش
                    </button>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      کد تایید ۲ مرحله‌ای (۶ رقم ارسال‌شده به جیمیل)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      autoFocus
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setLocalError(null);
                      }}
                      placeholder="123456"
                      className="w-full px-3 py-2.5 rounded-xl border border-blue-500/50 bg-slate-50 dark:bg-[#0B0F17] text-center text-lg font-mono font-bold tracking-[0.45em] text-slate-900 dark:text-blue-300 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors disabled:opacity-60"
                  >
                    {isLoading ? 'در حال بررسی کد...' : 'تایید کد و ساخت حساب کاربری'}
                  </button>

                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      disabled={resendCooldownSec > 0 || isLoading}
                      onClick={() => void handleResendRegisterCode()}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      {resendCooldownSec > 0
                        ? `ارسال مجدد کد (${resendCooldownSec} ثانیه)`
                        : 'ارسال مجدد کد تایید'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {viewMode === 'register' && (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        نام نمایشی (اختیاری)
                      </label>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="مثلاً علی رضایی"
                          maxLength={80}
                          className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {viewMode === 'register' && policy.gmailOnlyRegistration
                        ? 'آدرس جیمیل (فقط @gmail.com)'
                        : 'آدرس جیمیل'}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        dir="ltr"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="yourname@gmail.com"
                        className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 text-left"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        رمز عبور{' '}
                        {viewMode === 'register' && (
                          <span className="text-slate-400">(حداقل ۶ کاراکتر)</span>
                        )}
                      </label>
                      {viewMode === 'login' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          فراموشی رمز عبور؟
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        dir="ltr"
                        autoComplete={viewMode === 'register' ? 'new-password' : 'current-password'}
                        required
                        minLength={6}
                        maxLength={128}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="••••••••"
                        className="w-full ps-9 pe-9 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500 text-left"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
                        className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {isLoading
                      ? 'لطفاً صبر کنید...'
                      : viewMode === 'register'
                      ? policy.requireEmailVerification
                        ? 'ارسال کد تایید ۲ مرحله‌ای به جیمیل'
                        : 'ساخت حساب و ورود به فضای شخصی'
                      : 'ورود به حساب کاربری'}
                  </button>
                </>
              )}
            </form>
          )}

          {/* Divider + Optional Firebase Google Popup */}
          {viewMode !== 'forgot' && (viewMode !== 'register' || policy.registrationEnabled) && (
            <>
              <div className="relative flex items-center py-0.5">
                <div className="flex-1 border-t border-slate-200 dark:border-[#1E2636]" />
                <span className="px-3 text-[11px] text-slate-400">یا</span>
                <div className="flex-1 border-t border-slate-200 dark:border-[#1E2636]" />
              </div>

              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={isLoading}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131926] hover:bg-slate-100 dark:hover:bg-[#192234] text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-60"
              >
                <GoogleGlyph />
                <span>ورود با پاپ‌آپ اکانت گوگل (Firebase)</span>
              </button>
            </>
          )}

          {/* Guest Direct Support Button (No Login Required) */}
          {onOpenGuestSupport && (
            <div className="pt-2 border-t border-slate-200 dark:border-[#1E2636]">
              <button
                type="button"
                onClick={() => {
                  closeAuthModal();
                  onOpenGuestSupport();
                }}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-bold text-emerald-700 dark:text-emerald-300 transition-colors"
              >
                <Headphones className="w-4 h-4 shrink-0" />
                <span>پیام مستقیم به مدیر / پشتیبانی (بدون نیاز به ورود)</span>
              </button>
              <p className="mt-1.5 text-[10px] text-center text-slate-500 dark:text-slate-400">
                سوال یا مشکل در ورود دارید؟ بدون ثبت‌نام مستقیم با مدیر سایت چت کنید.
              </p>
            </div>
          )}

          <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            رمز عبور شما به صورت یک‌طرفه رمزنگاری می‌شود و هر حساب فضای کاملاً جداگانه دارد.
          </p>
        </div>
      </div>
    </div>
  );
}
