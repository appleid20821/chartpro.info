import { useEffect, useState } from 'react';
import { Clock, Crown, Shield } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { UserAccessStatus } from '../types/access';

interface AccessCountdownTimerProps {
  accessStatus: UserAccessStatus | null;
  onClick?: () => void;
  onExpired?: () => void;
}

function formatExactExpiry(tsMs: number, locale: string): string {
  try {
    return new Date(tsMs).toLocaleString(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(tsMs).toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Live day & hour countdown timer displayed next to the account menu in the top bar.
 */
export function AccessCountdownTimer({
  accessStatus,
  onClick,
  onExpired,
}: AccessCountdownTimerProps) {
  const { locale, t } = useLanguage();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const targetEndMs =
    accessStatus?.effectiveTier === 'trial'
      ? accessStatus.trialEndsAtMs
      : accessStatus?.effectiveTier === 'premium' && accessStatus.reason === 'manual_premium'
      ? accessStatus.manualPremiumEndsAtMs
      : null;

  useEffect(() => {
    if (!targetEndMs) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= targetEndMs && onExpired) {
        onExpired();
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [targetEndMs, onExpired]);

  if (!accessStatus) return null;

  const formatRemaining = (remainingMs: number): string => {
    const safeMs = Math.max(0, remainingMs);
    if (safeMs <= 0) return t('zeroTimeRemaining');
    const totalMinutes = Math.floor(safeMs / 60_000);
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return t('daysAndHours', { days, hours });
    if (hours > 0) return t('hoursAndMinutes', { hours, minutes });
    return t('minutesOnly', { minutes: Math.max(1, minutes) });
  };

  // Admin account
  if (accessStatus.isAdmin) {
    return (
      <div
        title={t('siteAdminFullAccess')}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-purple-500/35 bg-purple-500/10 text-purple-700 dark:text-purple-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
      >
        <Shield className="w-3.5 h-3.5 shrink-0" />
        <span>{t('unlimited')}</span>
      </div>
    );
  }

  // Timed trial or timed manual premium -> live Day + Hour countdown
  if (targetEndMs !== null) {
    const remainingMs = Math.max(0, targetEndMs - nowMs);
    const label = formatRemaining(remainingMs);
    const isTrial = accessStatus.effectiveTier === 'trial';
    const isLow = remainingMs > 0 && remainingMs < 24 * 60 * 60 * 1000;
    const expiryDate = formatExactExpiry(targetEndMs, locale);

    return (
      <button
        type="button"
        onClick={onClick}
        title={
          isTrial
            ? t('trialExpiryTooltip', { date: expiryDate })
            : t('premiumExpiryTooltip', { date: expiryDate })
        }
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
          isLow
            ? 'border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
            : isTrial
            ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/15'
            : 'border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
        }`}
      >
        {isTrial ? (
          <Clock className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        )}
        <span className="font-mono-num">{label}</span>
      </button>
    );
  }

  // Unlimited manual premium or Token-Gate premium
  if (accessStatus.effectiveTier === 'premium') {
    const isTokenGate = accessStatus.reason === 'token_gate';
    return (
      <div
        title={isTokenGate ? t('autoPremiumWallet') : t('activePremiumPlan')}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap shrink-0"
      >
        <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        <span>{isTokenGate ? t('walletPremium') : t('unlimitedPremium')}</span>
      </div>
    );
  }

  // Expired trial -> free tier
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('expiredTrialTooltip')}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0"
    >
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span className="font-mono-num">{t('zeroTimeRemaining')}</span>
    </button>
  );
}
