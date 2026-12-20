import { useState } from 'react';
import { Check, Coins, Copy, Crown, LogIn, ShieldCheck, Sparkles, Wallet, X } from 'lucide-react';
import type { UserAccessStatus } from '../types/access';

interface PremiumUpgradeModalProps {
  isOpen: boolean;
  featureName: string;
  accessStatus: UserAccessStatus | null;
  onClose: () => void;
  onOpenAuth: () => void;
  onOpenWallet: () => void;
}

export function PremiumUpgradeModal({
  isOpen,
  featureName,
  accessStatus,
  onClose,
  onOpenAuth,
  onOpenWallet,
}: PremiumUpgradeModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const isGuest = !accessStatus?.email;
  const tg = accessStatus?.tokenGate;

  const handleCopyContract = async () => {
    if (!tg?.contractAddress) return;
    try {
      await navigator.clipboard.writeText(tg.contractAddress);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#101521] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#1E2636]">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-500">
              <Crown className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                نیاز به اشتراک پرمیوم
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                امکان «{featureName}» ویژه کاربران پرمیوم یا ترایال است
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isGuest && (
            <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/25 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-blue-800 dark:text-blue-200">
                <Sparkles className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                <span>
                  با ورود یا ثبت‌نام با جیمیل، به صورت خودکار{' '}
                  <strong>۷ روز اشتراک ترایال رایگان</strong> برای تمام امکانات پرمیوم دریافت می‌کنید!
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                ورود با جیمیل و شروع ترایال ۷ روزه
              </button>
            </div>
          )}

          <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <p className="font-semibold text-slate-900 dark:text-white">
              راه‌های فعال‌سازی دائمی اشتراک پرمیوم:
            </p>
            <ul className="space-y-1.5 text-[11px] list-disc pr-4">
              <li>
                <strong>روش ۱ (تایید جیمیل توسط مدیر):</strong> ثبت جیمیل شما در لیست پرمیوم سایت توسط مدیریت.
              </li>
              <li>
                <strong>روش ۲ (پرمیوم خودکار با کوین ولت):</strong> اتصال ولت دکس (Rabby / MetaMask) حاوی حداقل مقدار کوین تعیین‌شده — بررسی خودکار هر ۱ ساعت.
              </li>
            </ul>
          </div>

          {tg?.enabled && tg.contractAddress && (
            <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5" />
                  شرط پرمیوم خودکار ولت
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  {tg.chainLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-700 dark:text-slate-200">
                حداقل موجودی مورد نیاز:{' '}
                <strong dir="ltr" className="font-mono-num">
                  {tg.minAmount.toLocaleString('en-US')} {tg.tokenSymbol}
                </strong>
              </p>
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#243047]">
                <span dir="ltr" className="text-[10px] font-mono-num text-slate-600 dark:text-slate-300 truncate">
                  {tg.contractAddress}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyContract()}
                  className="text-slate-400 hover:text-blue-500 shrink-0"
                  title="کپی آدرس کانترکت"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              {accessStatus?.walletAddress && accessStatus.walletTokenBalance !== null && (
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  موجودی فعلی ولت شما:{' '}
                  <span dir="ltr" className="font-mono-num font-semibold">
                    {accessStatus.walletTokenBalance} {tg.tokenSymbol}
                  </span>
                </p>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWallet();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
              >
                <Wallet className="w-3.5 h-3.5" />
                اتصال ولت (Rabby / MetaMask) برای بررسی موجودی
              </button>
            </div>
          )}

          <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            امکانات پرمیوم: دکس ترند، بکتست بازه تاریخ دستی، تاریخچه عمیق تا 300K کندل و ذخیره نامحدود استراتژی‌ها.
          </p>
        </div>
      </div>
    </div>
  );
}
