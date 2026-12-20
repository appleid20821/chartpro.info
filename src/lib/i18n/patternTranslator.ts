import type { LanguageCode } from './languages';
import { PHRASE_CATALOG_A, type MultiLangEntry } from './phraseCatalogA';
import { PHRASE_CATALOG_B } from './phraseCatalogB';
import { PHRASE_CATALOG_C } from './phraseCatalogC';

type TargetLang = Exclude<LanguageCode, 'fa'>;

const PERSIAN_CHAR_RE = /[\u0600-\u06FF]/;
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toAsciiDigits(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx !== -1) {
      out += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    if (aIdx !== -1) {
      out += String(aIdx);
      continue;
    }
    if (ch === '٬') {
      out += ',';
      continue;
    }
    if (ch === '،') {
      out += ', ';
      continue;
    }
    if (ch === '؟') {
      out += '?';
      continue;
    }
    if (ch === '؛') {
      out += ';';
      continue;
    }
    out += ch;
  }
  return out.replace(/\s+,/g, ',').replace(/, {2,}/g, ', ');
}

function normalizeLookupKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const EXACT_MAP = new Map<string, MultiLangEntry>();
const NORMALIZED_ASCII_MAP = new Map<string, MultiLangEntry>();

function registerCatalog(catalog: Record<string, MultiLangEntry>) {
  for (const [fa, entry] of Object.entries(catalog)) {
    const key = normalizeLookupKey(fa);
    if (!EXACT_MAP.has(key)) {
      EXACT_MAP.set(key, entry);
    }
    const asciiKey = toAsciiDigits(key);
    if (!NORMALIZED_ASCII_MAP.has(asciiKey)) {
      NORMALIZED_ASCII_MAP.set(asciiKey, entry);
    }
  }
}

registerCatalog(PHRASE_CATALOG_A);
registerCatalog(PHRASE_CATALOG_B);
registerCatalog(PHRASE_CATALOG_C);

interface PatternRule {
  regex: RegExp;
  render: (m: RegExpMatchArray, lang: TargetLang) => string;
}

const pick = (lang: TargetLang, map: MultiLangEntry): string => map[lang];

const PATTERN_RULES: PatternRule[] = [
  // Countdown & Relative Time
  {
    regex: /^(\d+)\s+روز و\s+(\d+)\s+ساعت$/,
    render: (m, l) => pick(l, {
      en: `${m[1]}d ${m[2]}h`,
      ar: `${m[1]} يوم و ${m[2]} ساعة`,
      tr: `${m[1]}g ${m[2]}s`,
      ru: `${m[1]}д ${m[2]}ч`,
      zh: `${m[1]}天 ${m[2]}小时`,
    }),
  },
  {
    regex: /^(\d+)\s+ساعت و\s+(\d+)\s+دقیقه$/,
    render: (m, l) => pick(l, {
      en: `${m[1]}h ${m[2]}m`,
      ar: `${m[1]} ساعة و ${m[2]} دقيقة`,
      tr: `${m[1]}s ${m[2]}dk`,
      ru: `${m[1]}ч ${m[2]}м`,
      zh: `${m[1]}小时 ${m[2]}分钟`,
    }),
  },
  {
    regex: /^(\d+)\s+سال و\s+(\d+)\s+ماه$/,
    render: (m, l) => pick(l, {
      en: `${m[1]}y ${m[2]}mo`,
      ar: `${m[1]} سنة و ${m[2]} شهر`,
      tr: `${m[1]}y ${m[2]}ay`,
      ru: `${m[1]}г ${m[2]}мес`,
      zh: `${m[1]}年${m[2]}个月`,
    }),
  },
  {
    regex: /^(\d+)\s+سال$/,
    render: (m, l) => pick(l, { en: `${m[1]}y`, ar: `${m[1]} سنة`, tr: `${m[1]}y`, ru: `${m[1]}г`, zh: `${m[1]}年` }),
  },
  {
    regex: /^(\d+)\s+ماه پیش$/,
    render: (m, l) => pick(l, { en: `${m[1]}mo ago`, ar: `منذ ${m[1]} شهر`, tr: `${m[1]} ay önce`, ru: `${m[1]} мес. назад`, zh: `${m[1]} 个月前` }),
  },
  {
    regex: /^(\d+)\s+روز پیش$/,
    render: (m, l) => pick(l, { en: `${m[1]}d ago`, ar: `منذ ${m[1]} يوم`, tr: `${m[1]}g önce`, ru: `${m[1]} дн. назад`, zh: `${m[1]} 天前` }),
  },
  {
    regex: /^(\d+)\s+ساعت پیش$/,
    render: (m, l) => pick(l, { en: `${m[1]}h ago`, ar: `منذ ${m[1]} ساعة`, tr: `${m[1]}s önce`, ru: `${m[1]} ч. назад`, zh: `${m[1]} 小时前` }),
  },
  {
    regex: /^(\d+)\s+دقیقه پیش$/,
    render: (m, l) => pick(l, { en: `${m[1]}m ago`, ar: `منذ ${m[1]} دقيقة`, tr: `${m[1]}dk önce`, ru: `${m[1]} мин. назад`, zh: `${m[1]} 分钟前` }),
  },
  {
    regex: /^(\d+)\s+دقیقه$/,
    render: (m, l) => pick(l, { en: `${m[1]}m`, ar: `${m[1]} دقيقة`, tr: `${m[1]}dk`, ru: `${m[1]}м`, zh: `${m[1]}分钟` }),
  },
  {
    regex: /^(\d+)\s+کد$/,
    render: (m, l) => pick(l, { en: `${m[1]} scripts`, ar: `${m[1]} أكواد`, tr: `${m[1]} kod`, ru: `${m[1]} скр.`, zh: `${m[1]} 个脚本` }),
  },
  {
    regex: /^ترایال رایگان \((\d+) روز مانده\)$/,
    render: (m, l) => pick(l, {
      en: `Free Trial (${m[1]}d left)`,
      ar: `تجربة مجانية (${m[1]} يوم متبقي)`,
      tr: `Ücretsiz Deneme (${m[1]}g kaldı)`,
      ru: `Триал (${m[1]} дн. осталось)`,
      zh: `免费试用（剩余 ${m[1]} 天）`,
    }),
  },

  // Chart Price Alert & Crosshair Tooltips
  {
    regex: /^تعیین هشدار قیمت روی\s+\$?(.+)$/,
    render: (m, l) => pick(l, {
      en: `Set price alert at $${m[1]}`,
      ar: `تعيين تنبيه السعر عند $${m[1]}`,
      tr: `$${m[1]} için fiyat alarmı kur`,
      ru: `Установить алерт цены на $${m[1]}`,
      zh: `在 $${m[1]} 设置价格警报`,
    }),
  },
  {
    regex: /^هشدار قیمت\s+(.+?)\s+—\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `Price Alert ${m[1]} — $${m[2]}`,
      ar: `تنبيه السعر ${m[1]} — $${m[2]}`,
      tr: `Fiyat Alarmı ${m[1]} — $${m[2]}`,
      ru: `Ценовой алерт ${m[1]} — $${m[2]}`,
      zh: `价格警报 ${m[1]} — $${m[2]}`,
    }),
  },
  {
    regex: /^هشدار قیمت روی\s+\$(.+?)\s+ثبت شد(.*)$/,
    render: (m, l) => {
      const hasSrv = m[2].includes('سرور');
      return pick(l, {
        en: hasSrv ? `Price alert set at $${m[1]} and activated on 24/7 server.` : `Price alert set at $${m[1]}.`,
        ar: hasSrv ? `تم تسجيل تنبيه السعر عند $${m[1]} وتفعيله على خادم 24/7.` : `تم تسجيل تنبيه السعر عند $${m[1]}.`,
        tr: hasSrv ? `$${m[1]} fiyat alarmı kaydedildi ve 7/24 sunucuda aktifleştirildi.` : `$${m[1]} fiyat alarmı kaydedildi.`,
        ru: hasSrv ? `Алерт на $${m[1]} создан и активирован на сервере 24/7.` : `Алерт на $${m[1]} создан.`,
        zh: hasSrv ? `已在 $${m[1]} 设置价格警报并在 24/7 服务器激活。` : `已在 $${m[1]} 设置价格警报。`,
      });
    },
  },
  {
    regex: /^هشدار اسیلاتور\s+(.+?)\s+\((.+?)\)\s+روی سرور 24\/7 فعال شد\.?$/,
    render: (m, l) => pick(l, {
      en: `Oscillator alert ${m[1]} (${m[2]}) activated on 24/7 server.`,
      ar: `تم تفعيل تنبيه المؤشر ${m[1]} (${m[2]}) على خادم 24/7.`,
      tr: `${m[1]} (${m[2]}) osilatör alarmı 7/24 sunucuda aktifleştirildi.`,
      ru: `Алерт осциллятора ${m[1]} (${m[2]}) активирован на сервере 24/7.`,
      zh: `震荡指标警报 ${m[1]} (${m[2]}) 已在 24/7 服务器激活。`,
    }),
  },
  {
    regex: /^هشدار بای\/سل پاین‌اسکریپت\s+\((.+?)\)\s+روی سرور 24\/7 فعال شد\.?$/,
    render: (m, l) => pick(l, {
      en: `Pine Script Buy/Sell alert (${m[1]}) activated on 24/7 server.`,
      ar: `تم تفعيل تنبيه شراء/بيع Pine Script (${m[1]}) على خادم 24/7.`,
      tr: `Pine Script Al/Sat alarmı (${m[1]}) 7/24 sunucuda aktifleştirildi.`,
      ru: `Алерт Pine Script Buy/Sell (${m[1]}) активирован на сервере 24/7.`,
      zh: `Pine Script 买卖警报 (${m[1]}) 已在 24/7 服务器激活。`,
    }),
  },
  {
    regex: /^هدف:\s+\$(.+?)\s+\|\s+لحظه‌ای:\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `Target: $${m[1]} | Live: $${m[2]}`,
      ar: `الهدف: $${m[1]} | المباشر: $${m[2]}`,
      tr: `Hedef: $${m[1]} | Anlık: $${m[2]}`,
      ru: `Цель: $${m[1]} | Текущая: $${m[2]}`,
      zh: `目标：$${m[1]} | 实时：$${m[2]}`,
    }),
  },
  {
    regex: /^قیمت کندل:\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `Candle Price: $${m[1]}`,
      ar: `سعر الشمعة: $${m[1]}`,
      tr: `Mum Fiyatı: $${m[1]}`,
      ru: `Цена свечи: $${m[1]}`,
      zh: `K线价格：$${m[1]}`,
    }),
  },
  {
    regex: /^قیمت هدف:\s+\$(.+)$/,
    render: (m, l) => pick(l, { en: `Target Price: $${m[1]}`, ar: `السعر المستهدف: $${m[1]}`, tr: `Hedef Fiyat: $${m[1]}`, ru: `Целевая цена: $${m[1]}`, zh: `目标价：$${m[1]}` }),
  },
  {
    regex: /^قیمت لحظه‌ای:\s+\$(.+)$/,
    render: (m, l) => pick(l, { en: `Live Price: $${m[1]}`, ar: `السعر المباشر: $${m[1]}`, tr: `Anlık Fiyat: $${m[1]}`, ru: `Текущая цена: $${m[1]}`, zh: `实时价：$${m[1]}` }),
  },
  {
    regex: /^برخورد قیمت\s+(.+?)\s+به\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} touched $${m[2]}`,
      ar: `ملامسة سعر ${m[1]} لـ $${m[2]}`,
      tr: `${m[1]} fiyatı $${m[2]} seviyesine değdi`,
      ru: `${m[1]} коснулась $${m[2]}`,
      zh: `${m[1]} 触及 $${m[2]}`,
    }),
  },
  {
    regex: /^عبور\s+(.+?)\s+به بالای\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} crossed above $${m[2]}`,
      ar: `اختراق ${m[1]} فوق $${m[2]}`,
      tr: `${m[1]} fiyatı $${m[2]} üzerine çıktı`,
      ru: `${m[1]} пробила $${m[2]} вверх`,
      zh: `${m[1]} 上穿 $${m[2]}`,
    }),
  },
  {
    regex: /^عبور\s+(.+?)\s+به پایین\s+\$(.+)$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} crossed below $${m[2]}`,
      ar: `اختراق ${m[1]} تحت $${m[2]}`,
      tr: `${m[1]} fiyatı $${m[2]} altına indi`,
      ru: `${m[1]} пробила $${m[2]} вниз`,
      zh: `${m[1]} 下穿 $${m[2]}`,
    }),
  },
  {
    regex: /^عبور به بالای\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Crosses above ${m[1]}`, ar: `اختراق فوق ${m[1]}`, tr: `${m[1]} üzerini kes`, ru: `Пересечение выше ${m[1]}`, zh: `上穿 ${m[1]}` }),
  },
  {
    regex: /^عبور به پایین\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Crosses below ${m[1]}`, ar: `اختراق تحت ${m[1]}`, tr: `${m[1]} altını kes`, ru: `Пересечение ниже ${m[1]}`, zh: `下穿 ${m[1]}` }),
  },
  {
    regex: /^برخورد با سطح\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Touches level ${m[1]}`, ar: `ملامسة المستوى ${m[1]}`, tr: `${m[1]} seviyesine temas`, ru: `Касание уровня ${m[1]}`, zh: `触及水平 ${m[1]}` }),
  },
  {
    regex: /^تست\s+(Buy|Sell)\s+\((لیمیت|مارکت)\)$/,
    render: (m, l) => {
      const ord = m[2] === 'لیمیت'
        ? pick(l, { en: 'Limit', ar: 'محدد', tr: 'Limit', ru: 'Лимит', zh: '限价' })
        : pick(l, { en: 'Market', ar: 'سوق', tr: 'Market', ru: 'Маркет', zh: '市价' });
      return pick(l, {
        en: `Test ${m[1]} (${ord})`,
        ar: `اختبار ${m[1]} (${ord})`,
        tr: `${m[1]} Testi (${ord})`,
        ru: `Тест ${m[1]} (${ord})`,
        zh: `测试 ${m[1]} (${ord})`,
      });
    },
  },
  {
    regex: /^ارسال تست\s+(Buy|Sell)\s+\((لیمیت|مارکت)\)$/,
    render: (m, l) => {
      const ord = m[2] === 'لیمیت'
        ? pick(l, { en: 'Limit', ar: 'محدد', tr: 'Limit', ru: 'Лимит', zh: '限价' })
        : pick(l, { en: 'Market', ar: 'سوق', tr: 'Market', ru: 'Маркет', zh: '市价' });
      return pick(l, {
        en: `Send Test ${m[1]} (${ord})`,
        ar: `إرسال اختبار ${m[1]} (${ord})`,
        tr: `Test ${m[1]} Gönder (${ord})`,
        ru: `Отправить тест ${m[1]} (${ord})`,
        zh: `发送测试 ${m[1]} (${ord})`,
      });
    },
  },
  {
    regex: /^سیگنال تست\s+(\w+)\s*(?:\(([^)]+)\))?\s*با موفقیت به\s+(.+?)\s+ارسال شد\s+\(HTTP\s+(\d+)\)\.?$/,
    render: (m, l) => pick(l, {
      en: `Test ${m[1]} signal sent to ${m[3]} successfully (HTTP ${m[4]}).`,
      ar: `تم إرسال إشارة الاختبار ${m[1]} إلى ${m[3]} بنجاح (HTTP ${m[4]}).`,
      tr: `Test ${m[1]} sinyali ${m[3]} borsasına başarıyla gönderildi (HTTP ${m[4]}).`,
      ru: `Тестовый сигнал ${m[1]} успешно отправлен на ${m[3]} (HTTP ${m[4]}).`,
      zh: `测试信号 ${m[1]} 已成功发送至 ${m[3]} (HTTP ${m[4]})。`,
    }),
  },
  {
    regex: /^درخواست تست با موفقیت تحویل داده شد\s+\(HTTP\s+(\d+)\)\.?$/,
    render: (m, l) => pick(l, {
      en: `Test webhook delivered successfully (HTTP ${m[1]}).`,
      ar: `تم تسليم طلب الاختبار بنجاح (HTTP ${m[1]}).`,
      tr: `Test isteği başarıyla iletildi (HTTP ${m[1]}).`,
      ru: `Тестовый запрос успешно доставлен (HTTP ${m[1]}).`,
      zh: `测试请求已成功送达 (HTTP ${m[1]})。`,
    }),
  },
  {
    regex: /^ارسال سیگنال تست به\s+(.+?)\s+ناموفق بود\.?$/,
    render: (m, l) => pick(l, {
      en: `Failed to send test signal to ${m[1]}.`,
      ar: `فشل إرسال إشارة الاختبار إلى ${m[1]}.`,
      tr: `${m[1]} borsasına test sinyali gönderilemedi.`,
      ru: `Не удалось отправить тестовый сигнал на ${m[1]}.`,
      zh: `向 ${m[1]} 发送测试信号失败。`,
    }),
  },
  {
    regex: /^ارسال تست\s+(\w+)\s+به\s+(.+?)\s+ناموفق بود\.?$/,
    render: (m, l) => pick(l, {
      en: `Failed to send test ${m[1]} to ${m[2]}.`,
      ar: `فشل إرسال اختبار ${m[1]} إلى ${m[2]}.`,
      tr: `${m[2]} borsasına ${m[1]} testi gönderilemedi.`,
      ru: `Не удалось отправить тест ${m[1]} на ${m[2]}.`,
      zh: `向 ${m[2]} 发送 ${m[1]} 测试失败。`,
    }),
  },
  {
    regex: /^برای ارسال سیگنال به صرافی\s+(.+?)،\s+ابتدا آدرس Webhook API را در تب «تنظیمات کانال‌ها» وارد کنید\.?$/,
    render: (m, l) => pick(l, {
      en: `Enter the ${m[1]} Webhook API URL in "Channel Settings" first.`,
      ar: `أدخل رابط Webhook API لمنصة ${m[1]} في «إعدادات القنوات» أولاً.`,
      tr: `${m[1]} için önce "Kanal Ayarları"ndan Webhook API URL girin.`,
      ru: `Сначала введите Webhook API URL для ${m[1]} в «Настройках каналов».`,
      zh: `请先在“通知渠道设置”中输入 ${m[1]} 的 Webhook API 地址。`,
    }),
  },
  {
    regex: /^صرافی\s+(.+?)\s+کد HTTP\s+(\d+)\s+برگرداند(?::\s*(.*))?\.?$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} returned HTTP ${m[2]}${m[3] ? `: ${m[3]}` : '.'}`,
      ar: `أعادت منصة ${m[1]} رمز HTTP ${m[2]}${m[3] ? `: ${m[3]}` : '.'}`,
      tr: `${m[1]} HTTP ${m[2]} döndürdü${m[3] ? `: ${m[3]}` : '.'}`,
      ru: `${m[1]} вернула HTTP ${m[2]}${m[3] ? `: ${m[3]}` : '.'}`,
      zh: `${m[1]} 返回了 HTTP ${m[2]}${m[3] ? `：${m[3]}` : '。'}`,
    }),
  },
  {
    regex: /^خطا در اتصال به آدرس وبهوک صرافی\s+(.+?)\.?$/,
    render: (m, l) => pick(l, {
      en: `Failed to connect to ${m[1]} webhook URL.`,
      ar: `فشل الاتصال بعنوان Webhook لمنصة ${m[1]}.`,
      tr: `${m[1]} webhook adresine bağlanılamadı.`,
      ru: `Ошибка подключения к webhook ${m[1]}.`,
      zh: `无法连接到 ${m[1]} 的 Webhook 地址。`,
    }),
  },
  {
    regex: /^سرور وبهوک کد HTTP\s+(\d+)\s+برگرداند\.?$/,
    render: (m, l) => pick(l, {
      en: `Webhook server returned HTTP ${m[1]}.`,
      ar: `أعاد خادم Webhook رمز HTTP ${m[1]}.`,
      tr: `Webhook sunucusu HTTP ${m[1]} döndürdü.`,
      ru: `Сервер Webhook вернул HTTP ${m[1]}.`,
      zh: `Webhook 服务器返回 HTTP ${m[1]}。`,
    }),
  },
  {
    regex: /^خطای تلگرام\s+\(HTTP\s+(\d+)\)$/,
    render: (m, l) => pick(l, {
      en: `Telegram error (HTTP ${m[1]})`,
      ar: `خطأ تيليجرام (HTTP ${m[1]})`,
      tr: `Telegram hatası (HTTP ${m[1]})`,
      ru: `Ошибка Telegram (HTTP ${m[1]})`,
      zh: `Telegram 错误 (HTTP ${m[1]})`,
    }),
  },
  {
    regex: /^حداکثر\s+(\d+)\s+هشدار سرور برای هر کاربر مجاز است\.?$/,
    render: (m, l) => pick(l, {
      en: `Maximum ${m[1]} active server alerts allowed per user.`,
      ar: `الحد الأقصى هو ${m[1]} تنبيهاً نشطاً لكل مستخدم.`,
      tr: `Kullanıcı başına en fazla ${m[1]} aktif sunucu alarmına izin verilir.`,
      ru: `Максимум ${m[1]} активных серверных алертов на пользователя.`,
      zh: `每位用户最多允许创建 ${m[1]} 个 24/7 服务器警报。`,
    }),
  },

  // Chart, Indicators, Pine & Strategy Dynamic Labels
  {
    regex: /^پاین‌اسکریپت\s+·\s+(.+)$/,
    render: (m, l) => pick(l, {
      en: `Pine Script · ${m[1]}`,
      ar: `Pine Script · ${m[1]}`,
      tr: `Pine Script · ${m[1]}`,
      ru: `Pine Script · ${m[1]}`,
      zh: `Pine Script · ${m[1]}`,
    }),
  },
  {
    regex: /^تنظیمات\s+(.+)$/,
    render: (m, l) => pick(l, { en: `${m[1]} Settings`, ar: `إعدادات ${m[1]}`, tr: `${m[1]} Ayarları`, ru: `Настройки ${m[1]}`, zh: `${m[1]} 设置` }),
  },
  {
    regex: /^اندیکاتور\s+(.+)$/,
    render: (m, l) => pick(l, { en: `${m[1]} Indicator`, ar: `مؤشر ${m[1]}`, tr: `${m[1]} Göstergesi`, ru: `Индикатор ${m[1]}`, zh: `${m[1]} 指标` }),
  },
  {
    regex: /^ویرایشگر زنده Pine Script اندیکاتور\s+(.+)$/,
    render: (m, l) => pick(l, {
      en: `Live Pine Script Editor — ${m[1]}`,
      ar: `محرر Pine المباشر — ${m[1]}`,
      tr: `Canlı Pine Script Editörü — ${m[1]}`,
      ru: `Живой редактор Pine — ${m[1]}`,
      zh: `${m[1]} 实时 Pine Script 编辑器`,
    }),
  },
  {
    regex: /^نمایش لیست اندیکاتورها\s+\((\d+)\)$/,
    render: (m, l) => pick(l, {
      en: `Show indicators list (${m[1]})`,
      ar: `إظهار قائمة المؤشرات (${m[1]})`,
      tr: `Gösterge listesini göster (${m[1]})`,
      ru: `Показать индикаторы (${m[1]})`,
      zh: `显示指标列表 (${m[1]})`,
    }),
  },
  {
    regex: /^پاک کردن همه ترسیم‌ها\s+\((\d+)\)$/,
    render: (m, l) => pick(l, {
      en: `Clear all drawings (${m[1]})`,
      ar: `مسح جميع الرسومات (${m[1]})`,
      tr: `Tüm çizimleri temizle (${m[1]})`,
      ru: `Удалить все рисунки (${m[1]})`,
      zh: `清除所有绘图 (${m[1]})`,
    }),
  },
  {
    regex: /^شفافیت پنجره:\s*(\d+)%$/,
    render: (m, l) => pick(l, {
      en: `Window Opacity: ${m[1]}%`,
      ar: `شفافية النافذة: ${m[1]}%`,
      tr: `Pencere Saydamlığı: %${m[1]}`,
      ru: `Прозрачность окна: ${m[1]}%`,
      zh: `窗口透明度：${m[1]}%`,
    }),
  },
  {
    regex: /^نمایش\s+([\d,]+)\s+کندل روی چارت$/,
    render: (m, l) => pick(l, {
      en: `Show ${m[1]} candles on chart`,
      ar: `عرض ${m[1]} شمعة على المخطط`,
      tr: `Grafikte ${m[1]} mum göster`,
      ru: `Показать ${m[1]} свечей на графике`,
      zh: `在图表上显示 ${m[1]} 根K线`,
    }),
  },
  {
    regex: /^بکتست فوری روی\s+([\d,]+)\s+کندل چارت\s+\((.+?)\)$/,
    render: (m, l) => pick(l, {
      en: `Instant backtest on ${m[1]} chart candles (${m[2]})`,
      ar: `اختبار فوري على ${m[1]} شمعة (${m[2]})`,
      tr: `${m[1]} grafik mumunda anlık backtest (${m[2]})`,
      ru: `Мгновенный бэктест на ${m[1]} свечах (${m[2]})`,
      zh: `基于 ${m[1]} 根图表K线的即时回测 (${m[2]})`,
    }),
  },
  {
    regex: /^بکتست سرور روی بازه\s+(.+?)\s+تا\s+(.+?)\s+\((.+?)\)$/,
    render: (m, l) => pick(l, {
      en: `Server backtest: ${m[1]} to ${m[2]} (${m[3]})`,
      ar: `اختبار الخادم من ${m[1]} إلى ${m[2]} (${m[3]})`,
      tr: `Sunucu backtesti: ${m[1]} – ${m[2]} (${m[3]})`,
      ru: `Серверный бэктест: ${m[1]} – ${m[2]} (${m[3]})`,
      zh: `服务器回测：${m[1]} 至 ${m[2]} (${m[3]})`,
    }),
  },
  {
    regex: /^نمایش\s+([\d,]+)\s+معامله آخر از مجموع\s+([\d,]+)\s+معامله$/,
    render: (m, l) => pick(l, {
      en: `Showing last ${m[1]} of ${m[2]} total trades`,
      ar: `عرض آخر ${m[1]} صفقة من أصل ${m[2]}`,
      tr: `Toplam ${m[2]} işlemden son ${m[1]} tanesi gösteriliyor`,
      ru: `Показаны последние ${m[1]} из ${m[2]} сделок`,
      zh: `显示共 ${m[2]} 笔交易中的最近 ${m[1]} 笔`,
    }),
  },
  {
    regex: /^در حال همگام‌سازی تاریخچه\s+(.+?)\s+\(([\d,]+)\s+از\s+([\d,]+)\s+کندل\)$/,
    render: (m, l) => pick(l, {
      en: `Syncing ${m[1]} history (${m[2]} of ${m[3]} candles)`,
      ar: `مزامنة تاريخ ${m[1]} (${m[2]} من ${m[3]} شمعة)`,
      tr: `${m[1]} geçmişi senkronize ediliyor (${m[2]} / ${m[3]} mum)`,
      ru: `Синхронизация истории ${m[1]} (${m[2]} из ${m[3]} свечей)`,
      zh: `正在同步 ${m[1]} 历史数据（${m[2]} / ${m[3]} 根K线）`,
    }),
  },
  {
    regex: /^در حال دریافت کندل‌های تاریخی\s+(.+?)\.\.\.$/,
    render: (m, l) => pick(l, {
      en: `Fetching historical candles for ${m[1]}...`,
      ar: `جارٍ جلب الشموع التاريخية لـ ${m[1]}...`,
      tr: `${m[1]} geçmiş mumları indiriliyor...`,
      ru: `Загрузка исторических свечей ${m[1]}...`,
      zh: `正在获取 ${m[1]} 历史K线...`,
    }),
  },
  {
    regex: /^در حال اجرای موتور Pine Script روی\s+([\d,]+)\s+کندل\.\.\.$/,
    render: (m, l) => pick(l, {
      en: `Running Pine Script engine on ${m[1]} candles...`,
      ar: `تشغيل محرك Pine Script على ${m[1]} شمعة...`,
      tr: `Pine Script motoru ${m[1]} mum üzerinde çalışıyor...`,
      ru: `Выполнение Pine Script на ${m[1]} свечах...`,
      zh: `正在对 ${m[1]} 根K线运行 Pine Script 引擎...`,
    }),
  },
  {
    regex: /^منبع:\s+(.+?)\s+·\s+(\d+)%\s+\(در دیسک کش می‌شود\)$/,
    render: (m, l) => pick(l, {
      en: `Source: ${m[1]} · ${m[2]}% (cached on disk)`,
      ar: `المصدر: ${m[1]} · ${m[2]}% (يُحفظ في الذاكرة)`,
      tr: `Kaynak: ${m[1]} · %${m[2]} (diskte önbelleklenir)`,
      ru: `Источник: ${m[1]} · ${m[2]}% (кешируется на диске)`,
      zh: `数据源：${m[1]} · ${m[2]}%（自动磁盘缓存）`,
    }),
  },
  {
    regex: /^نمایش\s+(\d+)\s+جفت‌ارز برای\s+«(.+)»$/,
    render: (m, l) => pick(l, {
      en: `Showing ${m[1]} pairs for "${m[2]}"`,
      ar: `عرض ${m[1]} زوج لـ «${m[2]}»`,
      tr: `"${m[2]}" için ${m[1]} parite gösteriliyor`,
      ru: `Показано ${m[1]} пар по запросу «${m[2]}»`,
      zh: `显示“${m[2]}”的 ${m[1]} 个交易对`,
    }),
  },
  {
    regex: /^نمایش\s+(\d+)\s+جفت‌ارز برای اسمارت کانترکت جستجوشده$/,
    render: (m, l) => pick(l, {
      en: `Showing ${m[1]} pairs for searched smart contract`,
      ar: `عرض ${m[1]} زوج للعقد الذكي المطلوب`,
      tr: `Aranan akıllı kontrat için ${m[1]} parite gösteriliyor`,
      ru: `Найдено ${m[1]} пар для указанного смарт-контракта`,
      zh: `显示所搜索智能合约的 ${m[1]} 个交易对`,
    }),
  },
  {
    regex: /^کپی آدرس کانترکت پیر \(استخر\):\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Copy Pair (Pool) Contract: ${m[1]}`,
      ar: `نسخ عقد الزوج (المجمع): ${m[1]}`,
      tr: `Parite (Havuz) Kontratını Kopyala: ${m[1]}`,
      ru: `Копировать контракт пары (пула): ${m[1]}`,
      zh: `复制交易对（池）合约：${m[1]}`,
    }),
  },
  {
    regex: /^کپی آدرس کانترکت\s+([^:]+):\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Copy ${m[1]} contract: ${m[2]}`,
      ar: `نسخ عقد ${m[1]}: ${m[2]}`,
      tr: `${m[1]} kontratını kopyala: ${m[2]}`,
      ru: `Копировать контракт ${m[1]}: ${m[2]}`,
      zh: `复制 ${m[1]} 合约：${m[2]}`,
    }),
  },
  {
    regex: /^کپی آدرس کانترکت\s+(.+)$/,
    render: (m, l) => pick(l, {
      en: `Copy ${m[1]} contract address`,
      ar: `نسخ عنوان عقد ${m[1]}`,
      tr: `${m[1]} kontrat adresini kopyala`,
      ru: `Копировать адрес контракта ${m[1]}`,
      zh: `复制 ${m[1]} 合约地址`,
    }),
  },
  {
    regex: /^متن پیام اختیاری — پیش‌فرض:\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Optional message — Default: ${m[1]}`,
      ar: `رسالة اختيارية — الافتراضي: ${m[1]}`,
      tr: `İsteğe bağlı mesaj — Varsayılan: ${m[1]}`,
      ru: `Текст (необязательно) — По умолч.: ${m[1]}`,
      zh: `可选消息 — 默认：${m[1]}`,
    }),
  },
  {
    regex: /^درج متغیر\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Insert variable ${m[1]}`, ar: `إدراج المتغير ${m[1]}`, tr: `${m[1]} değişkenini ekle`, ru: `Вставить переменную ${m[1]}`, zh: `插入变量 ${m[1]}` }),
  },
  {
    regex: /^افزایش\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Increase ${m[1]}`, ar: `زيادة ${m[1]}`, tr: `${m[1]} artır`, ru: `Увеличить ${m[1]}`, zh: `增加 ${m[1]}` }),
  },
  {
    regex: /^کاهش\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Decrease ${m[1]}`, ar: `تقليل ${m[1]}`, tr: `${m[1]} azalt`, ru: `Уменьшить ${m[1]}`, zh: `减少 ${m[1]}` }),
  },
  {
    regex: /^تغییر نام\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Rename ${m[1]}`, ar: `إعادة تسمية ${m[1]}`, tr: `${m[1]} yeniden adlandır`, ru: `Переименовать ${m[1]}`, zh: `重命名 ${m[1]}` }),
  },
  {
    regex: /^حذف\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Delete ${m[1]}`, ar: `حذف ${m[1]}`, tr: `${m[1]} sil`, ru: `Удалить ${m[1]}`, zh: `删除 ${m[1]}` }),
  },
  {
    regex: /^مخفی کردن\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Hide ${m[1]}`, ar: `إخفاء ${m[1]}`, tr: `${m[1]} gizle`, ru: `Скрыть ${m[1]}`, zh: `隐藏 ${m[1]}` }),
  },
  {
    regex: /^نمایش\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Show ${m[1]}`, ar: `إظهار ${m[1]}`, tr: `${m[1]} göster`, ru: `Показать ${m[1]}`, zh: `显示 ${m[1]}` }),
  },
  {
    regex: /^رنگ\s+(.+)$/,
    render: (m, l) => pick(l, { en: `Color ${m[1]}`, ar: `اللون ${m[1]}`, tr: `Renk ${m[1]}`, ru: `Цвет ${m[1]}`, zh: `颜色 ${m[1]}` }),
  },
  {
    regex: /^شبکه:\s*(.+)$/,
    render: (m, l) => pick(l, { en: `Network: ${m[1]}`, ar: `الشبكة: ${m[1]}`, tr: `Ağ: ${m[1]}`, ru: `Сеть: ${m[1]}`, zh: `网络：${m[1]}` }),
  },
  {
    regex: /^خودکار:\s*(.+)$/,
    render: (m, l) => pick(l, { en: `Auto: ${m[1]}`, ar: `تلقائي: ${m[1]}`, tr: `Otomatik: ${m[1]}`, ru: `Авто: ${m[1]}`, zh: `自动：${m[1]}` }),
  },
  {
    regex: /^انتقال\s+(\d+)\s+کد مهمان به این جیمیل$/,
    render: (m, l) => pick(l, {
      en: `Import ${m[1]} guest scripts into this account`,
      ar: `نقل ${m[1]} كود زائر إلى هذا الحساب`,
      tr: `${m[1]} misafir kodunu bu hesaba aktar`,
      ru: `Перенести ${m[1]} гостевых скриптов в этот аккаунт`,
      zh: `将 ${m[1]} 个访客脚本导入此账户`,
    }),
  },

  // Admin & Auth Dynamic Messages
  {
    regex: /^اشتراک پرمیوم برای\s+(.+?)\s+با موفقیت فعال شد\.?$/,
    render: (m, l) => pick(l, {
      en: `Premium activated successfully for ${m[1]}.`,
      ar: `تم تفعيل الاشتراك المميز لـ ${m[1]} بنجاح.`,
      tr: `${m[1]} için Premium başarıyla aktifleştirildi.`,
      ru: `Premium успешно активирован для ${m[1]}.`,
      zh: `已成功为 ${m[1]} 开通高级会员。`,
    }),
  },
  {
    regex: /^سطح دسترسی\s+(.+?)\s+به رایگان تغییر یافت\.?$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} access changed to Free.`,
      ar: `تم تغيير صلاحية ${m[1]} إلى مجاني.`,
      tr: `${m[1]} erişimi Ücretsiz olarak değiştirildi.`,
      ru: `Доступ ${m[1]} изменён на Бесплатный.`,
      zh: `已将 ${m[1]} 的权限更改为免费版。`,
    }),
  },
  {
    regex: /^سطح دسترسی\s+(.+?)\s+به حالت خودکار \(ترایال\/ولت\) بازگشت\.?$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} access reset to automatic (trial/wallet).`,
      ar: `تمت إعادة صلاحية ${m[1]} إلى الوضع التلقائي.`,
      tr: `${m[1]} erişimi otomatik (deneme/cüzdan) moduna alındı.`,
      ru: `Доступ ${m[1]} сброшен в авторежим (триал/кошелёк).`,
      zh: `已将 ${m[1]} 的权限恢复为自动模式（试用/钱包）。`,
    }),
  },
  {
    regex: /^مدیر جدید با جیمیل\s+(.+?)\s+به سایت اضافه شد\.?$/,
    render: (m, l) => pick(l, {
      en: `New email admin added: ${m[1]}.`,
      ar: `تمت إضافة مشرف جديد: ${m[1]}.`,
      tr: `Yeni e-posta yöneticisi eklendi: ${m[1]}.`,
      ru: `Добавлен новый email-админ: ${m[1]}.`,
      zh: `已添加新邮箱管理员：${m[1]}。`,
    }),
  },
  {
    regex: /^مدیر جدید با ولت\s+(.+?)\s+به سایت اضافه شد\.?$/,
    render: (m, l) => pick(l, {
      en: `New wallet admin added: ${m[1]}.`,
      ar: `تمت إضافة محفظة مشرف جديدة: ${m[1]}.`,
      tr: `Yeni cüzdan yöneticisi eklendi: ${m[1]}.`,
      ru: `Добавлен новый кошелёк-админ: ${m[1]}.`,
      zh: `已添加新钱包管理员：${m[1]}。`,
    }),
  },
  {
    regex: /^دسترسی مدیریت جیمیل\s+(.+?)\s+حذف شد\.?$/,
    render: (m, l) => pick(l, {
      en: `Admin access removed for ${m[1]}.`,
      ar: `تمت إزالة صلاحية الإدارة عن ${m[1]}.`,
      tr: `${m[1]} yönetici erişimi kaldırıldı.`,
      ru: `Права админа для ${m[1]} удалены.`,
      zh: `已移除 ${m[1]} 的管理员权限。`,
    }),
  },
  {
    regex: /^دسترسی مدیریت ولت\s+(.+?)\s+حذف و نشست آن باطل شد\.?$/,
    render: (m, l) => pick(l, {
      en: `Admin wallet ${m[1]} removed and session revoked.`,
      ar: `تمت إزالة محفظة المشرف ${m[1]} وإلغاء جلستها.`,
      tr: `${m[1]} yönetici cüzdanı kaldırıldı ve oturumu sonlandırıldı.`,
      ru: `Кошелёк админа ${m[1]} удалён, сессия отозвана.`,
      zh: `已移除管理员钱包 ${m[1]} 并注销会话。`,
    }),
  },
  {
    regex: /^دامنه «(.+?)» در دامنه‌های مجاز Firebase ثبت نشده است\.(.*)$/,
    render: (m, l) => pick(l, {
      en: `Domain "${m[1]}" is not authorized in Firebase. Sign in instantly using the Email & Password form above.`,
      ar: `النطاق «${m[1]}» غير مصرح به في Firebase. سجّل الدخول فوراً باستخدام نموذج البريد وكلمة المرور أعلاه.`,
      tr: `"${m[1]}" alan adı Firebase’de yetkilendirilmemiş. Yukarıdaki E-posta ve Şifre formundan hemen giriş yapın.`,
      ru: `Домен «${m[1]}» не разрешён в Firebase. Войдите через форму Email и пароля выше.`,
      zh: `域名“${m[1]}”未在 Firebase 授权列表中。请直接使用上方邮箱密码登录。`,
    }),
  },
  {
    regex: /^ورود با اکانت گوگل ناموفق بود \((.+?)\)\. می‌توانید از فرم جیمیل و رمز عبور بالا وارد شوید\.?$/,
    render: (m, l) => pick(l, {
      en: `Google sign-in failed (${m[1]}). You can sign in with Email & Password above.`,
      ar: `فشل الدخول بحساب جوجل (${m[1]}). يمكنك استخدام البريد وكلمة المرور أعلاه.`,
      tr: `Google girişi başarısız (${m[1]}). Yukarıdaki E-posta ve Şifre formunu kullanabilirsiniz.`,
      ru: `Ошибка входа Google (${m[1]}). Воспользуйтесь формой Email и пароля выше.`,
      zh: `Google 登录失败 (${m[1]})。您可使用上方邮箱密码登录。`,
    }),
  },
  {
    regex: /^خط\s+(\d+):\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Line ${m[1]}: ${translatePhrase(m[2], l)}`,
      ar: `السطر ${m[1]}: ${translatePhrase(m[2], l)}`,
      tr: `Satır ${m[1]}: ${translatePhrase(m[2], l)}`,
      ru: `Строка ${m[1]}: ${translatePhrase(m[2], l)}`,
      zh: `第 ${m[1]} 行：${translatePhrase(m[2], l)}`,
    }),
  },
  {
    regex: /^تابع "(.+?)" در این نسخه پشتیبانی نمی‌شود$/,
    render: (m, l) => pick(l, {
      en: `Function "${m[1]}" is not supported in this version`,
      ar: `الدالة "${m[1]}" غير مدعومة في هذا الإصدار`,
      tr: `"${m[1]}" fonksiyonu bu sürümde desteklenmiyor`,
      ru: `Функция "${m[1]}" не поддерживается в этой версии`,
      zh: `当前版本不支持函数 "${m[1]}"`,
    }),
  },
  {
    regex: /^متغیر یا شناسه ناشناخته:\s*"(.+?)"$/,
    render: (m, l) => pick(l, {
      en: `Unknown variable or identifier: "${m[1]}"`,
      ar: `متغير أو معرف غير معروف: "${m[1]}"`,
      tr: `Bilinmeyen değişken veya tanımlayıcı: "${m[1]}"`,
      ru: `Неизвестная переменная или идентификатор: "${m[1]}"`,
      zh: `未知变量或标识符："${m[1]}"`,
    }),
  },
  {
    regex: /^خطای دیتابیس \((.+?)\):\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Database error (${m[1]}): ${m[2]}`,
      ar: `خطأ في قاعدة البيانات (${m[1]}): ${m[2]}`,
      tr: `Veritabanı hatası (${m[1]}): ${m[2]}`,
      ru: `Ошибка базы данных (${m[1]}): ${m[2]}`,
      zh: `数据库错误 (${m[1]})：${m[2]}`,
    }),
  },
  {
    regex: /^خطا:\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Error: ${translatePhrase(m[1], l)}`,
      ar: `خطأ: ${translatePhrase(m[1], l)}`,
      tr: `Hata: ${translatePhrase(m[1], l)}`,
      ru: `Ошибка: ${translatePhrase(m[1], l)}`,
      zh: `错误：${translatePhrase(m[1], l)}`,
    }),
  },
  {
    regex: /^خطای ارسال:\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Send error: ${translatePhrase(m[1], l)}`,
      ar: `خطأ الإرسال: ${translatePhrase(m[1], l)}`,
      tr: `Gönderim hatası: ${translatePhrase(m[1], l)}`,
      ru: `Ошибка отправки: ${translatePhrase(m[1], l)}`,
      zh: `发送错误：${translatePhrase(m[1], l)}`,
    }),
  },
  {
    regex: /^خطا در دریافت NFTها\s+\(HTTP\s+(\d+)\)$/,
    render: (m, l) => pick(l, {
      en: `Failed to fetch NFTs (HTTP ${m[1]})`,
      ar: `فشل جلب NFTs (HTTP ${m[1]})`,
      tr: `NFT’ler alınamadı (HTTP ${m[1]})`,
      ru: `Ошибка загрузки NFT (HTTP ${m[1]})`,
      zh: `获取 NFT 失败 (HTTP ${m[1]})`,
    }),
  },
  {
    regex: /^(.+?)\s+—\s+برای استفاده ابتدا با جیمیل یا ولت وارد شوید \(VIP\)$/,
    render: (m, l) => `${translatePhrase(m[1], l)} — ${translatePhrase('برای استفاده ابتدا با جیمیل یا ولت وارد شوید (VIP)', l)}`,
  },
  {
    regex: /^مهلت ترایال رایگان 7 روزه — پایان:\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `7-Day Free Trial — Ends: ${m[1]}`,
      ar: `تجربة مجانية 7 أيام — تنتهي: ${m[1]}`,
      tr: `7 Günlük Deneme — Bitiş: ${m[1]}`,
      ru: `7-дневный триал — до: ${m[1]}`,
      zh: `7 天免费试用 — 截止：${m[1]}`,
    }),
  },
  {
    regex: /^مهلت اشتراک پرمیوم — پایان:\s*(.+)$/,
    render: (m, l) => pick(l, {
      en: `Premium Subscription — Ends: ${m[1]}`,
      ar: `الاشتراك المميز — ينتهي: ${m[1]}`,
      tr: `Premium Abonelik — Bitiş: ${m[1]}`,
      ru: `Подписка Premium — до: ${m[1]}`,
      zh: `高级会员订阅 — 截止：${m[1]}`,
    }),
  },
  // Indicator parameter/band short labels (e.g. "EMA دوره", "BB بالا", "DC سقف")
  {
    regex: /^([A-Za-z0-9%+-]+)\s+دوره$/,
    render: (m, l) => pick(l, {
      en: `${m[1]} Length`,
      ar: `فترة ${m[1]}`,
      tr: `${m[1]} Periyot`,
      ru: `Период ${m[1]}`,
      zh: `${m[1]} 周期`,
    }),
  },
  {
    regex: /^([A-Za-z0-9]+)\s+(بالا|میانی|پایین|سقف|کف|سریع|کند)$/,
    render: (m, l) => {
      const partMap: Record<string, MultiLangEntry> = {
        بالا: { en: 'Upper', ar: 'علوي', tr: 'Üst', ru: 'Верхняя', zh: '上轨' },
        میانی: { en: 'Middle', ar: 'أوسط', tr: 'Orta', ru: 'Средняя', zh: '中轨' },
        پایین: { en: 'Lower', ar: 'سفلي', tr: 'Alt', ru: 'Нижняя', zh: '下轨' },
        سقف: { en: 'High', ar: 'قمة', tr: 'Üst', ru: 'Макс.', zh: '高点' },
        کف: { en: 'Low', ar: 'قاع', tr: 'Alt', ru: 'Мин.', zh: '低点' },
        سریع: { en: 'Fast', ar: 'سريع', tr: 'Hızlı', ru: 'Быстрая', zh: '快线' },
        کند: { en: 'Slow', ar: 'بطيء', tr: 'Yavaş', ru: 'Медленная', zh: '慢线' },
      };
      return `${m[1]} ${partMap[m[2]][l]}`;
    },
  },
  {
    regex: /^([A-Za-z0-9 ]+?)\s+\([^)]*[\u0600-\u06FF][^)]*\)$/,
    render: (m) => m[1].trim(),
  },
];

// Fallback glossary for unseen composite Persian clauses (longest-first)
const GLOSSARY: Array<[string, MultiLangEntry]> = [
  ['پاین‌اسکریپت', { en: 'Pine Script', ar: 'Pine Script', tr: 'Pine Script', ru: 'Pine Script', zh: 'Pine Script' }],
  ['پاین اسکریپت', { en: 'Pine Script', ar: 'Pine Script', tr: 'Pine Script', ru: 'Pine Script', zh: 'Pine Script' }],
  ['اسمارت کانترکت', { en: 'Smart Contract', ar: 'العقد الذكي', tr: 'Akıllı Kontrat', ru: 'Смарт-контракт', zh: '智能合约' }],
  ['تنظیمات کانال‌ها', { en: 'Channel Settings', ar: 'إعدادات القنوات', tr: 'Kanal Ayarları', ru: 'Настройки каналов', zh: '通知渠道设置' }],
  ['پنجره شناور', { en: 'Floating Window', ar: 'النافذة العائمة', tr: 'Yüzer Pencere', ru: 'Плавающее окно', zh: '浮动窗口' }],
  ['جفت‌ارزهای', { en: 'Trading Pairs', ar: 'أزواج التداول', tr: 'İşlem Pariteleri', ru: 'Торговых пар', zh: '交易对' }],
  ['جفت‌ارز', { en: 'Pair', ar: 'زوج', tr: 'Parite', ru: 'Пара', zh: '交易对' }],
  ['استخرهای ترند', { en: 'Trending Pools', ar: 'المجمعات الرائجة', tr: 'Trend Havuzlar', ru: 'Трендовые пулы', zh: '热门流动性池' }],
  ['استخرهای جدید', { en: 'New Pools', ar: 'مجمعات جديدة', tr: 'Yeni Havuzlar', ru: 'Новые пулы', zh: '新池子' }],
  ['استراتژی‌های', { en: 'Strategies', ar: 'الاستراتيجيات', tr: 'Stratejiler', ru: 'Стратегии', zh: '策略' }],
  ['استراتژی', { en: 'Strategy', ar: 'الاستراتيجية', tr: 'Strateji', ru: 'Стратегия', zh: '策略' }],
  ['اندیکاتورهای', { en: 'Indicators', ar: 'المؤشرات', tr: 'Göstergeler', ru: 'Индикаторы', zh: '指标' }],
  ['اندیکاتور', { en: 'Indicator', ar: 'المؤشر', tr: 'Gösterge', ru: 'Индикатор', zh: '指标' }],
  ['اسیلاتور', { en: 'Oscillator', ar: 'المذبذب', tr: 'Osilatör', ru: 'Осциллятор', zh: '震荡指标' }],
  ['بکتست', { en: 'Backtest', ar: 'اختبار رجعي', tr: 'Backtest', ru: 'Бэктест', zh: '回测' }],
  ['هشدارهای', { en: 'Alerts', ar: 'التنبيهات', tr: 'Alarmlar', ru: 'Алерты', zh: '警报' }],
  ['هشدار', { en: 'Alert', ar: 'تنبيه', tr: 'Alarm', ru: 'Алерт', zh: '警报' }],
  ['آلارم', { en: 'Alert', ar: 'تنبيه', tr: 'Alarm', ru: 'Алерт', zh: '警报' }],
  ['سیگنال', { en: 'Signal', ar: 'إشارة', tr: 'Sinyal', ru: 'Сигнал', zh: '信号' }],
  ['صرافی', { en: 'Exchange', ar: 'المنصة', tr: 'Borsa', ru: 'Биржа', zh: '交易所' }],
  ['وبهوک', { en: 'Webhook', ar: 'Webhook', tr: 'Webhook', ru: 'Webhook', zh: 'Webhook' }],
  ['تلگرام', { en: 'Telegram', ar: 'تيليجرام', tr: 'Telegram', ru: 'Telegram', zh: 'Telegram' }],
  ['پرمیوم', { en: 'Premium', ar: 'مميز', tr: 'Premium', ru: 'Premium', zh: '高级版' }],
  ['ترایال', { en: 'Trial', ar: 'تجربة', tr: 'Deneme', ru: 'Триал', zh: '试用' }],
  ['جیمیل', { en: 'Email', ar: 'البريد', tr: 'E-posta', ru: 'Email', zh: '邮箱' }],
  ['ولت مدیر', { en: 'Admin Wallet', ar: 'محفظة المشرف', tr: 'Yönetici Cüzdanı', ru: 'Кошелёк админа', zh: '管理员钱包' }],
  ['ولت', { en: 'Wallet', ar: 'المحفظة', tr: 'Cüzdan', ru: 'Кошелёк', zh: '钱包' }],
  ['تایم‌فریم', { en: 'Timeframe', ar: 'الإطار الزمني', tr: 'Zaman Dilimi', ru: 'Таймфрейм', zh: '时间周期' }],
  ['کندل‌ها', { en: 'Candles', ar: 'الشموع', tr: 'Mumlar', ru: 'Свечи', zh: 'K线' }],
  ['کندل', { en: 'Candle', ar: 'شمعة', tr: 'Mum', ru: 'Свеча', zh: 'K线' }],
  ['چارت', { en: 'Chart', ar: 'المخطط', tr: 'Grafik', ru: 'График', zh: '图表' }],
  ['ترسیم‌ها', { en: 'Drawings', ar: 'الرسومات', tr: 'Çizimler', ru: 'Рисунки', zh: '绘图' }],
  ['تنظیمات', { en: 'Settings', ar: 'الإعدادات', tr: 'Ayarlar', ru: 'Настройки', zh: '设置' }],
  ['پارامترهای', { en: 'Parameters', ar: 'المعاملات', tr: 'Parametreler', ru: 'Параметры', zh: '参数' }],
  ['پارامترها', { en: 'Parameters', ar: 'المعاملات', tr: 'Parametreler', ru: 'Параметры', zh: '参数' }],
  ['سرور 24/7', { en: '24/7 Server', ar: 'خادم 24/7', tr: '7/24 Sunucu', ru: 'Сервер 24/7', zh: '24/7 服务器' }],
  ['سرور', { en: 'Server', ar: 'الخادم', tr: 'Sunucu', ru: 'Сервер', zh: '服务器' }],
  ['قیمت', { en: 'Price', ar: 'السعر', tr: 'Fiyat', ru: 'Цена', zh: '价格' }],
  ['سفارش', { en: 'Order', ar: 'أمر', tr: 'Emir', ru: 'Ордер', zh: '订单' }],
  ['لیمیت', { en: 'Limit', ar: 'محدد', tr: 'Limit', ru: 'Лимит', zh: '限价' }],
  ['مارکت', { en: 'Market', ar: 'سوق', tr: 'Market', ru: 'Маркет', zh: '市价' }],
  ['خرید', { en: 'Buy', ar: 'شراء', tr: 'Al', ru: 'Покупка', zh: '买入' }],
  ['فروش', { en: 'Sell', ar: 'بيع', tr: 'Sat', ru: 'Продажа', zh: '卖出' }],
  ['ذخیره', { en: 'Save', ar: 'حفظ', tr: 'Kaydet', ru: 'Сохранить', zh: '保存' }],
  ['تست', { en: 'Test', ar: 'اختبار', tr: 'Test', ru: 'Тест', zh: '测试' }],
  ['مورد', { en: 'items', ar: 'عناصر', tr: 'öğe', ru: 'шт.', zh: '项' }],
  ['تغییر', { en: 'Change', ar: 'تغيير', tr: 'Değişiklik', ru: 'Изменение', zh: '更改' }],
  ['شرط:', { en: 'Condition:', ar: 'الشرط:', tr: 'Koşul:', ru: 'Условие:', zh: '条件：' }],
  ['پیام:', { en: 'Message:', ar: 'الرسالة:', tr: 'Mesaj:', ru: 'Сообщение:', zh: '消息：' }],
  ['سیگنال:', { en: 'Signal:', ar: 'الإشارة:', tr: 'Sinyal:', ru: 'Сигнал:', zh: '信号：' }],
  ['جفت‌ارز:', { en: 'Pair:', ar: 'الزوج:', tr: 'Parite:', ru: 'Пара:', zh: '交易对：' }],
  ['خطا در', { en: 'Error in', ar: 'خطأ في', tr: 'Hata:', ru: 'Ошибка:', zh: '错误：' }],
  ['موفق', { en: 'Success', ar: 'نجاح', tr: 'Başarılı', ru: 'Успешно', zh: '成功' }],
  ['ناموفق', { en: 'Failed', ar: 'فشل', tr: 'Başarısız', ru: 'Неудачно', zh: '失败' }],
  ['فعال', { en: 'Active', ar: 'نشط', tr: 'Aktif', ru: 'Активен', zh: '已启用' }],
  ['غیرفعال', { en: 'Inactive', ar: 'غير نشط', tr: 'Devre dışı', ru: 'Неактивен', zh: '未启用' }],
  ['در حال', { en: 'In progress:', ar: 'جارٍ', tr: 'İşleniyor:', ru: 'Выполняется:', zh: '正在' }],
  [' و ', { en: ' & ', ar: ' و ', tr: ' ve ', ru: ' и ', zh: ' 和 ' }],
];

function applyGlossaryFallback(asciiText: string, lang: TargetLang): string {
  let out = asciiText;
  for (const [term, entry] of GLOSSARY) {
    if (out.includes(term)) {
      out = out.split(term).join(entry[lang]);
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Translates any Persian UI string (exact, dynamic template, or composite)
 * into the selected target language while preserving surrounding whitespace.
 */
export function translatePhrase(rawText: string, lang: LanguageCode): string {
  if (!rawText) return rawText;
  if (lang === 'fa') return rawText;
  if (!PERSIAN_CHAR_RE.test(rawText)) return rawText;

  const leadingWs = rawText.match(/^\s*/)?.[0] ?? '';
  const trailingWs = rawText.match(/\s*$/)?.[0] ?? '';
  const core = rawText.slice(leadingWs.length, rawText.length - trailingWs.length);
  if (!core) return rawText;

  const normalized = normalizeLookupKey(core);

  // 1. Exact catalog match
  const exact = EXACT_MAP.get(normalized);
  if (exact) {
    return `${leadingWs}${exact[lang]}${trailingWs}`;
  }

  // 2. Digit-normalized exact catalog match
  const asciiCore = toAsciiDigits(normalized);
  const asciiExact = NORMALIZED_ASCII_MAP.get(asciiCore);
  if (asciiExact) {
    return `${leadingWs}${asciiExact[lang]}${trailingWs}`;
  }

  // 3. Ordered dynamic pattern rules
  for (const rule of PATTERN_RULES) {
    const match = asciiCore.match(rule.regex);
    if (match) {
      return `${leadingWs}${rule.render(match, lang)}${trailingWs}`;
    }
  }

  // 4. Split on separator ` · ` or ` — ` or ` | ` and translate parts recursively
  for (const sep of [' · ', ' — ', ' | ']) {
    if (asciiCore.includes(sep)) {
      const parts = asciiCore.split(sep);
      const translatedParts = parts.map((p) => translatePhrase(p, lang));
      const joined = translatedParts.join(sep);
      if (joined !== asciiCore) {
        return `${leadingWs}${joined}${trailingWs}`;
      }
    }
  }

  // 5. Glossary fallback for unseen composite labels
  const fallback = applyGlossaryFallback(asciiCore, lang);
  return `${leadingWs}${fallback}${trailingWs}`;
}
