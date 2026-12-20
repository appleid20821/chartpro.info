import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  CloudCheck,
  Crown,
  LogIn,
  LogOut,
  Server,
  Shield,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import type { UserAccessStatus } from '../types/access';

interface AccountMenuProps {
  savedScriptsCount: number;
  accessStatus?: UserAccessStatus | null;
}

export function AccountMenu({ savedScriptsCount, accessStatus }: AccountMenuProps) {
  const {
    user,
    serverUser,
    activeEmail,
    activeDisplayName,
    isServerSynced,
    isCloudSynced,
    authReady,
    authLoading,
    openAuthModal,
    signOutUser,
  } = useAuth();
  const { dir, t } = useLanguage();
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

  if (!authReady) {
    return (
      <div className="h-8 w-28 rounded-lg bg-slate-100 dark:bg-[#141A29] animate-pulse shrink-0" />
    );
  }

  const isSignedIn = Boolean(serverUser || user);

  if (!isSignedIn) {
    return (
      <button
        type="button"
        onClick={() => openAuthModal('login')}
        disabled={authLoading}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#131926] hover:bg-slate-50 dark:hover:bg-[#182032] text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        title="ورود یا ثبت‌نام با جیمیل برای ذخیره اختصاصی استراتژی‌ها و ترسیم‌ها"
      >
        <LogIn className="w-3.5 h-3.5 text-blue-500 shrink-0" />
        <span>{t('signInRegister')}</span>
      </button>
    );
  }

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131926] hover:border-blue-500/50 text-xs text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0"
        title={activeEmail || t('account')}
      >
        {user?.photoURL && !serverUser ? (
          <img
            src={user.photoURL}
            alt={activeDisplayName || 'Google'}
            referrerPolicy="no-referrer"
            className="w-5 h-5 rounded-full object-cover shrink-0 border border-slate-200 dark:border-[#2A354B]"
          />
        ) : (
          <span
            className={`w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0 ${
              isServerSynced ? 'bg-emerald-600' : 'bg-blue-600'
            }`}
          >
            {(activeEmail || 'U')[0].toUpperCase()}
          </span>
        )}
        <span dir="ltr" className="max-w-[125px] truncate font-medium text-[11px]">
          {activeEmail}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div
          className={`absolute ${
            dir === 'rtl' ? 'left-0' : 'right-0'
          } mt-2 w-80 rounded-xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] shadow-2xl z-50 overflow-hidden`}
        >
          <div className="p-3.5 border-b border-slate-200 dark:border-[#1E2636] space-y-2">
            <div className="flex items-center gap-2.5">
              {user?.photoURL && !serverUser ? (
                <img
                  src={user.photoURL}
                  alt={activeDisplayName || 'Google'}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-[#2A354B]"
                />
              ) : (
                <span
                  className={`w-9 h-9 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0 ${
                    isServerSynced ? 'bg-emerald-600' : 'bg-blue-600'
                  }`}
                >
                  {(activeEmail || 'U')[0].toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {activeDisplayName || t('account')}
                </p>
                <p
                  dir="ltr"
                  className={`text-[11px] text-slate-500 dark:text-slate-400 truncate ${
                    dir === 'rtl' ? 'text-right' : 'text-left'
                  }`}
                >
                  {activeEmail}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                {isServerSynced ? (
                  <>
                    <Server className="w-3.5 h-3.5 shrink-0" />
                    {t('serverSyncActive')}
                  </>
                ) : isCloudSynced ? (
                  <>
                    <CloudCheck className="w-3.5 h-3.5 shrink-0" />
                    {t('cloudSyncActive')}
                  </>
                ) : (
                  <>
                    <CloudCheck className="w-3.5 h-3.5 shrink-0" />
                    {t('accountSyncActive')}
                  </>
                )}
              </span>
              <span className="font-mono-num font-semibold">
                {t('scriptsCount', { count: savedScriptsCount })}
              </span>
            </div>

            {accessStatus && (
              <div
                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                  accessStatus.isAdmin
                    ? 'bg-purple-500/10 border-purple-500/25 text-purple-700 dark:text-purple-300'
                    : accessStatus.effectiveTier === 'premium'
                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
                    : accessStatus.effectiveTier === 'trial'
                    ? 'bg-blue-500/10 border-blue-500/25 text-blue-700 dark:text-blue-300'
                    : 'bg-slate-100 dark:bg-[#171F30] border-slate-200 dark:border-[#243047] text-slate-600 dark:text-slate-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {accessStatus.isAdmin ? (
                    <>
                      <Shield className="w-3.5 h-3.5 shrink-0" />
                      {t('siteAdminFullAccess')}
                    </>
                  ) : accessStatus.effectiveTier === 'premium' ? (
                    <>
                      <Crown className="w-3.5 h-3.5 shrink-0" />
                      {accessStatus.reason === 'token_gate'
                        ? t('autoPremiumWallet')
                        : t('activePremiumPlan')}
                    </>
                  ) : accessStatus.effectiveTier === 'trial' ? (
                    <>
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      {t('freeTrialDaysLeft', { days: accessStatus.trialDaysRemaining })}
                    </>
                  ) : (
                    <>{t('freePlan')}</>
                  )}
                </span>
              </div>
            )}

            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-blue-500 mt-0.5" />
              {t('accountIsolationHint')}
            </p>
          </div>

          <div className="p-2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                openAuthModal('login');
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192234] transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5 text-blue-500" />
              {t('switchAccount')}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void signOutUser();
              }}
              disabled={authLoading}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t('signOut')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
