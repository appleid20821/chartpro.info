import type { LanguageCode } from './languages';

export type CoreTranslationKey =
  | 'pageTitle'
  | 'language'
  | 'selectLanguage'
  | 'savedToAccount'
  | 'savedLocally'
  | 'defaultEnglish'
  | 'navLiveChart'
  | 'navDexTrending'
  | 'navPineEditor'
  | 'navCustomRange'
  | 'navBacktestStats'
  | 'navTradeList'
  | 'adminPanel'
  | 'verifying'
  | 'verifyWalletAdmin'
  | 'connectWalletNft'
  | 'runBacktest'
  | 'close'
  | 'signInRegister'
  | 'account'
  | 'serverSyncActive'
  | 'cloudSyncActive'
  | 'accountSyncActive'
  | 'scriptsCount'
  | 'siteAdminFullAccess'
  | 'autoPremiumWallet'
  | 'activePremiumPlan'
  | 'freeTrialDaysLeft'
  | 'freePlan'
  | 'accountIsolationHint'
  | 'switchAccount'
  | 'signOut'
  | 'unlimited'
  | 'walletPremium'
  | 'unlimitedPremium'
  | 'daysAndHours'
  | 'hoursAndMinutes'
  | 'minutesOnly'
  | 'zeroTimeRemaining'
  | 'trialExpiryTooltip'
  | 'premiumExpiryTooltip'
  | 'expiredTrialTooltip'
  | 'errorBoundaryTitle'
  | 'errorBoundaryFallback'
  | 'reloadPage';

type TranslationDict = Record<CoreTranslationKey, string>;

export const CORE_TRANSLATIONS: Record<LanguageCode, TranslationDict> = {
  en: {
    pageTitle: 'ETHLab — Live Crypto Chart & Pine Script Strategy Backtester',
    language: 'Language',
    selectLanguage: 'Select language',
    savedToAccount: 'Saved to your account',
    savedLocally: 'Saved on this browser (sign in to sync)',
    defaultEnglish: 'Default',
    navLiveChart: 'Live Chart',
    navDexTrending: 'DEX Trending',
    navPineEditor: 'Pine Editor',
    navCustomRange: 'Custom Date Range',
    navBacktestStats: 'Backtest Stats',
    navTradeList: 'Trade List',
    adminPanel: 'Admin Panel',
    verifying: 'Verifying...',
    verifyWalletAdmin: 'Verify Admin Wallet',
    connectWalletNft: 'Connect Wallet (NFT)',
    runBacktest: 'Run Backtest',
    close: 'Close',
    signInRegister: 'Sign In / Sign Up',
    account: 'Account',
    serverSyncActive: 'Permanent server sync active',
    cloudSyncActive: 'Google cloud sync active',
    accountSyncActive: 'Account sync active',
    scriptsCount: '{count} scripts',
    siteAdminFullAccess: 'Site Admin (Full Access)',
    autoPremiumWallet: 'Auto Premium (Wallet Token)',
    activePremiumPlan: 'Premium Plan Active',
    freeTrialDaysLeft: 'Free Trial ({days} days left)',
    freePlan: 'Free Plan',
    accountIsolationHint: 'Pine Script strategies, chart drawings, language, and settings are saved separately for this account.',
    switchAccount: 'Switch Account / Sign In with Another Email',
    signOut: 'Sign Out',
    unlimited: 'Unlimited',
    walletPremium: 'Wallet Premium',
    unlimitedPremium: 'Unlimited Premium',
    daysAndHours: '{days}d {hours}h',
    hoursAndMinutes: '{hours}h {minutes}m',
    minutesOnly: '{minutes}m',
    zeroTimeRemaining: '0d 0h',
    trialExpiryTooltip: '7-day free trial — expires: {date}',
    premiumExpiryTooltip: 'Premium subscription — expires: {date}',
    expiredTrialTooltip: 'Your 7-day free trial has expired — click to activate Premium',
    errorBoundaryTitle: 'Something went wrong',
    errorBoundaryFallback: 'An unexpected error occurred in the application.',
    reloadPage: 'Reload Page',
  },
  fa: {
    pageTitle: 'ETHLab — چارت زنده و بکتست استراتژی اتریوم',
    language: 'زبان',
    selectLanguage: 'انتخاب زبان',
    savedToAccount: 'ذخیره اختصاصی روی اکانت شما',
    savedLocally: 'ذخیره روی این مرورگر (برای همگام‌سازی وارد شوید)',
    defaultEnglish: 'پیش‌فرض',
    navLiveChart: 'چارت زنده',
    navDexTrending: 'دکس ترند',
    navPineEditor: 'ادیتور پاین‌اسکریپت',
    navCustomRange: 'بازه تاریخ دستی',
    navBacktestStats: 'آمار بکتست',
    navTradeList: 'لیست معاملات',
    adminPanel: 'پنل مدیریت',
    verifying: 'در حال تایید...',
    verifyWalletAdmin: 'تایید ورود مدیر با ولت',
    connectWalletNft: 'اتصال ولت (NFT)',
    runBacktest: 'اجرای بکتست',
    close: 'بستن',
    signInRegister: 'ورود / ثبت‌نام',
    account: 'حساب کاربری',
    serverSyncActive: 'ذخیره دائمی روی سرور اختصاصی فعال است',
    cloudSyncActive: 'ذخیره ابری گوگل فعال است',
    accountSyncActive: 'همگام‌سازی حساب فعال است',
    scriptsCount: '{count} کد',
    siteAdminFullAccess: 'مدیر سایت (دسترسی کامل)',
    autoPremiumWallet: 'پرمیوم خودکار (کوین ولت)',
    activePremiumPlan: 'اشتراک پرمیوم فعال',
    freeTrialDaysLeft: 'ترایال رایگان ({days} روز مانده)',
    freePlan: 'پلن رایگان (Free)',
    accountIsolationHint: 'استراتژی‌های پاین اسکریپت، ترسیم‌های چارت، زبان و تنظیمات این اکانت کاملاً جدا و دائمی ذخیره می‌شود.',
    switchAccount: 'تغییر حساب / ورود با جیمیل دیگر',
    signOut: 'خروج از حساب',
    unlimited: 'نامحدود',
    walletPremium: 'پرمیوم ولت',
    unlimitedPremium: 'پرمیوم نامحدود',
    daysAndHours: '{days} روز و {hours} ساعت',
    hoursAndMinutes: '{hours} ساعت و {minutes} دقیقه',
    minutesOnly: '{minutes} دقیقه',
    zeroTimeRemaining: '0 روز و 0 ساعت',
    trialExpiryTooltip: 'مهلت ترایال رایگان ۷ روزه — پایان: {date}',
    premiumExpiryTooltip: 'مهلت اشتراک پرمیوم — پایان: {date}',
    expiredTrialTooltip: 'مهلت ترایال ۷ روزه به پایان رسیده است — برای فعال‌سازی اشتراک پرمیوم کلیک کنید',
    errorBoundaryTitle: 'خطایی در اجرای برنامه رخ داد',
    errorBoundaryFallback: 'خطای غیرمنتظره در برنامه رخ داد.',
    reloadPage: 'بارگذاری مجدد صفحه',
  },
  ar: {
    pageTitle: 'ETHLab — مخطط مباشر واختبار استراتيجيات Pine Script',
    language: 'اللغة',
    selectLanguage: 'اختر اللغة',
    savedToAccount: 'محفوظة في حسابك',
    savedLocally: 'محفوظة في هذا المتصفح (سجّل الدخول للمزامنة)',
    defaultEnglish: 'افتراضي',
    navLiveChart: 'المخطط المباشر',
    navDexTrending: 'الأكثر رواجاً DEX',
    navPineEditor: 'محرر Pine Script',
    navCustomRange: 'نطاق تاريخ مخصص',
    navBacktestStats: 'إحصائيات الاختبار',
    navTradeList: 'قائمة الصفقات',
    adminPanel: 'لوحة الإدارة',
    verifying: 'جارٍ التحقق...',
    verifyWalletAdmin: 'تأكيد محفظة المدير',
    connectWalletNft: 'ربط المحفظة (NFT)',
    runBacktest: 'تشغيل الاختبار',
    close: 'إغلاق',
    signInRegister: 'تسجيل الدخول / إنشاء حساب',
    account: 'الحساب',
    serverSyncActive: 'المزامنة الدائمة على الخادم مفعّلة',
    cloudSyncActive: 'المزامنة السحابية مع Google مفعّلة',
    accountSyncActive: 'مزامنة الحساب مفعّلة',
    scriptsCount: '{count} سكربت',
    siteAdminFullAccess: 'مدير الموقع (وصول كامل)',
    autoPremiumWallet: 'بريميوم تلقائي (عملة المحفظة)',
    activePremiumPlan: 'اشتراك بريميوم مفعّل',
    freeTrialDaysLeft: 'تجربة مجانية ({days} يوم متبقٍ)',
    freePlan: 'الخطة المجانية',
    accountIsolationHint: 'يتم حفظ استراتيجيات Pine Script والرسومات واللغة والإعدادات بشكل منفصل ودائم لهذا الحساب.',
    switchAccount: 'تبديل الحساب / الدخول ببريد آخر',
    signOut: 'تسجيل الخروج',
    unlimited: 'غير محدود',
    walletPremium: 'بريميوم المحفظة',
    unlimitedPremium: 'بريميوم غير محدود',
    daysAndHours: '{days} يوم و {hours} ساعة',
    hoursAndMinutes: '{hours} ساعة و {minutes} دقيقة',
    minutesOnly: '{minutes} دقيقة',
    zeroTimeRemaining: '0 يوم و 0 ساعة',
    trialExpiryTooltip: 'تجربة مجانية لمدة 7 أيام — ينتهي: {date}',
    premiumExpiryTooltip: 'اشتراك بريميوم — ينتهي: {date}',
    expiredTrialTooltip: 'انتهت التجربة المجانية — انقر لتفعيل اشتراك بريميوم',
    errorBoundaryTitle: 'حدث خطأ في التطبيق',
    errorBoundaryFallback: 'حدث خطأ غير متوقع في التطبيق.',
    reloadPage: 'إعادة تحميل الصفحة',
  },
  tr: {
    pageTitle: 'ETHLab — Canlı Kripto Grafik & Pine Script Backtest',
    language: 'Dil',
    selectLanguage: 'Dil seçin',
    savedToAccount: 'Hesabınıza kaydedildi',
    savedLocally: 'Bu tarayıcıda kaydedildi (senkronize etmek için giriş yapın)',
    defaultEnglish: 'Varsayılan',
    navLiveChart: 'Canlı Grafik',
    navDexTrending: 'DEX Trend',
    navPineEditor: 'Pine Editör',
    navCustomRange: 'Özel Tarih Aralığı',
    navBacktestStats: 'Backtest İstatistikleri',
    navTradeList: 'İşlem Listesi',
    adminPanel: 'Yönetim Paneli',
    verifying: 'Doğrulanıyor...',
    verifyWalletAdmin: 'Yönetici Cüzdanı Doğrula',
    connectWalletNft: 'Cüzdan Bağla (NFT)',
    runBacktest: 'Backtest Çalıştır',
    close: 'Kapat',
    signInRegister: 'Giriş / Kayıt',
    account: 'Hesap',
    serverSyncActive: 'Kalıcı sunucu senkronizasyonu aktif',
    cloudSyncActive: 'Google bulut senkronizasyonu aktif',
    accountSyncActive: 'Hesap senkronizasyonu aktif',
    scriptsCount: '{count} kod',
    siteAdminFullAccess: 'Site Yöneticisi (Tam Erişim)',
    autoPremiumWallet: 'Oto Premium (Cüzdan Token)',
    activePremiumPlan: 'Premium Plan Aktif',
    freeTrialDaysLeft: 'Ücretsiz Deneme ({days} gün kaldı)',
    freePlan: 'Ücretsiz Plan',
    accountIsolationHint: 'Pine Script stratejileri, grafik çizimleri, dil ve ayarlar bu hesap için ayrı olarak kalıcı kaydedilir.',
    switchAccount: 'Hesap Değiştir / Başka E-posta ile Giriş',
    signOut: 'Çıkış Yap',
    unlimited: 'Sınırsız',
    walletPremium: 'Cüzdan Premium',
    unlimitedPremium: 'Sınırsız Premium',
    daysAndHours: '{days}g {hours}s',
    hoursAndMinutes: '{hours}s {minutes}dk',
    minutesOnly: '{minutes}dk',
    zeroTimeRemaining: '0g 0s',
    trialExpiryTooltip: '7 günlük ücretsiz deneme — bitiş: {date}',
    premiumExpiryTooltip: 'Premium abonelik — bitiş: {date}',
    expiredTrialTooltip: '7 günlük ücretsiz deneme sona erdi — Premium için tıklayın',
    errorBoundaryTitle: 'Bir hata oluştu',
    errorBoundaryFallback: 'Uygulamada beklenmeyen bir hata oluştu.',
    reloadPage: 'Sayfayı Yenile',
  },
  ru: {
    pageTitle: 'ETHLab — Живой крипто-график и бэктест Pine Script',
    language: 'Язык',
    selectLanguage: 'Выберите язык',
    savedToAccount: 'Сохранено в вашем аккаунте',
    savedLocally: 'Сохранено в браузере (войдите для синхронизации)',
    defaultEnglish: 'По умолчанию',
    navLiveChart: 'График',
    navDexTrending: 'DEX Тренды',
    navPineEditor: 'Редактор Pine',
    navCustomRange: 'Период дат',
    navBacktestStats: 'Статистика',
    navTradeList: 'Список сделок',
    adminPanel: 'Админ-панель',
    verifying: 'Проверка...',
    verifyWalletAdmin: 'Подтвердить админ-кошелек',
    connectWalletNft: 'Кошелек (NFT)',
    runBacktest: 'Запустить бэктест',
    close: 'Закрыть',
    signInRegister: 'Войти / Регистрация',
    account: 'Аккаунт',
    serverSyncActive: 'Постоянная синхронизация с сервером активна',
    cloudSyncActive: 'Облачная синхронизация Google активна',
    accountSyncActive: 'Синхронизация аккаунта активна',
    scriptsCount: '{count} скриптов',
    siteAdminFullAccess: 'Администратор (Полный доступ)',
    autoPremiumWallet: 'Авто Премиум (Токен кошелька)',
    activePremiumPlan: 'Премиум активен',
    freeTrialDaysLeft: 'Пробный период (осталось {days} дн.)',
    freePlan: 'Бесплатный план',
    accountIsolationHint: 'Стратегии Pine Script, рисунки на графике, язык и настройки сохраняются отдельно для этого аккаунта.',
    switchAccount: 'Сменить аккаунт / Другой email',
    signOut: 'Выйти',
    unlimited: 'Безлимит',
    walletPremium: 'Кошелек Премиум',
    unlimitedPremium: 'Безлимит Премиум',
    daysAndHours: '{days}д {hours}ч',
    hoursAndMinutes: '{hours}ч {minutes}м',
    minutesOnly: '{minutes}м',
    zeroTimeRemaining: '0д 0ч',
    trialExpiryTooltip: '7-дневный пробный период — до: {date}',
    premiumExpiryTooltip: 'Премиум-подписка — до: {date}',
    expiredTrialTooltip: '7-дневный пробный период истек — нажмите для активации Премиум',
    errorBoundaryTitle: 'Произошла ошибка',
    errorBoundaryFallback: 'В приложении произошла непредвиденная ошибка.',
    reloadPage: 'Перезагрузить страницу',
  },
  zh: {
    pageTitle: 'ETHLab — 实时加密货币图表与 Pine Script 策略回测',
    language: '语言',
    selectLanguage: '选择语言',
    savedToAccount: '已保存到您的账户',
    savedLocally: '已保存在此浏览器（登录以同步）',
    defaultEnglish: '默认',
    navLiveChart: '实时图表',
    navDexTrending: 'DEX 热门',
    navPineEditor: 'Pine 编辑器',
    navCustomRange: '自定义日期',
    navBacktestStats: '回测统计',
    navTradeList: '交易记录',
    adminPanel: '管理面板',
    verifying: '验证中...',
    verifyWalletAdmin: '验证管理员钱包',
    connectWalletNft: '连接钱包 (NFT)',
    runBacktest: '运行回测',
    close: '关闭',
    signInRegister: '登录 / 注册',
    account: '账户',
    serverSyncActive: '永久服务器同步已启用',
    cloudSyncActive: 'Google 云端同步已启用',
    accountSyncActive: '账户同步已启用',
    scriptsCount: '{count} 个脚本',
    siteAdminFullAccess: '站点管理员（完整权限）',
    autoPremiumWallet: '自动高级版（钱包代币）',
    activePremiumPlan: '高级版已激活',
    freeTrialDaysLeft: '免费试用（剩余 {days} 天）',
    freePlan: '免费版',
    accountIsolationHint: 'Pine Script 策略、图表绘图、语言和设置均独立永久保存至此账户。',
    switchAccount: '切换账户 / 使用其他邮箱登录',
    signOut: '退出登录',
    unlimited: '无限制',
    walletPremium: '钱包高级版',
    unlimitedPremium: '无限高级版',
    daysAndHours: '{days}天 {hours}小时',
    hoursAndMinutes: '{hours}小时 {minutes}分',
    minutesOnly: '{minutes}分',
    zeroTimeRemaining: '0天 0小时',
    trialExpiryTooltip: '7天免费试用 — 到期：{date}',
    premiumExpiryTooltip: '高级订阅 — 到期：{date}',
    expiredTrialTooltip: '7天免费试用已到期 — 点击升级高级版',
    errorBoundaryTitle: '应用程序出错',
    errorBoundaryFallback: '应用程序发生意外错误。',
    reloadPage: '重新加载页面',
  },
};

export function formatCoreTranslation(
  lang: LanguageCode,
  key: CoreTranslationKey,
  vars?: Record<string, string | number>
): string {
  const raw = CORE_TRANSLATIONS[lang]?.[key] ?? CORE_TRANSLATIONS.en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`
  );
}
