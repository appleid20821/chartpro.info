import fs from 'node:fs';
import path from 'node:path';
import type { SiteSeoSettings } from '../types/access.ts';

const DEFAULT_SITE_SETTINGS: SiteSeoSettings = {
  siteName: 'ETHLab',
  siteTagline: 'Live Crypto & Forex Chart & Pine Script Strategy Backtester',
  metaTitle: 'ETHLab — Live Crypto Chart & Pine Script Strategy Backtester',
  metaDescription:
    'Real-time Ethereum (ETH/USDT), Crypto & Forex live chart platform with direct market data and a Pine Script v5 strategy backtesting engine.',
  metaKeywords: [
    'ETHLab',
    'Crypto Chart',
    'Pine Script Backtester',
    'Ethereum Live Chart',
    'Forex Chart',
    'Strategy Backtesting',
  ],
  canonicalUrl: '',
  ogImageUrl: '',
  googleSiteVerification: '',
  robotsIndex: true,
  htmlLang: 'fa',
  author: 'ETHLab',
  updatedAtMs: null,
};

let settingsFilePath = path.resolve(process.cwd(), '.cache', 'site-settings.json');
let cachedSettings: SiteSeoSettings = { ...DEFAULT_SITE_SETTINGS, metaKeywords: [...DEFAULT_SITE_SETTINGS.metaKeywords] };

function sanitizeText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  // Strip control characters except normal spaces
  const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, maxLen);
}

function sanitizeUrl(val: unknown, allowRelative: boolean, maxLen = 512): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().replace(/\/$/, '');
    }
  } catch {
    // Try prepending https:// if admin typed bare domain like example.com
    if (!allowRelative && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmed)) {
      return `https://${trimmed.toLowerCase()}`;
    }
  }
  return '';
}

function sanitizeKeywords(val: unknown): string[] {
  let rawList: string[] = [];
  if (Array.isArray(val)) {
    rawList = val.map((item) => sanitizeText(item, 64));
  } else if (typeof val === 'string') {
    rawList = val.split(/[,،\n]/g).map((item) => sanitizeText(item, 64));
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const kw of rawList) {
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
    if (out.length >= 50) break;
  }
  return out;
}

export function sanitizeSiteSettings(raw: unknown, base: SiteSeoSettings = DEFAULT_SITE_SETTINGS): SiteSeoSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const siteName = sanitizeText(obj.siteName, 60, base.siteName) || DEFAULT_SITE_SETTINGS.siteName;
  const siteTagline = sanitizeText(obj.siteTagline, 140, base.siteTagline);
  const metaTitle =
    sanitizeText(obj.metaTitle, 120, base.metaTitle) ||
    (siteTagline ? `${siteName} — ${siteTagline}` : siteName);
  const metaDescription = sanitizeText(obj.metaDescription, 320, base.metaDescription);
  const metaKeywords =
    obj.metaKeywords !== undefined ? sanitizeKeywords(obj.metaKeywords) : [...base.metaKeywords];
  const canonicalUrl =
    obj.canonicalUrl !== undefined ? sanitizeUrl(obj.canonicalUrl, false, 256) : base.canonicalUrl;
  const ogImageUrl =
    obj.ogImageUrl !== undefined ? sanitizeUrl(obj.ogImageUrl, true, 512) : base.ogImageUrl;
  const googleSiteVerificationRaw =
    obj.googleSiteVerification !== undefined
      ? sanitizeText(obj.googleSiteVerification, 128)
      : base.googleSiteVerification;
  // Allow only safe verification token chars (alphanumeric, -, _, =)
  const googleSiteVerification = googleSiteVerificationRaw.replace(/[^a-zA-Z0-9._=-]/g, '').slice(0, 128);
  const robotsIndex = typeof obj.robotsIndex === 'boolean' ? obj.robotsIndex : base.robotsIndex;
  const htmlLang: 'fa' | 'en' = obj.htmlLang === 'en' ? 'en' : obj.htmlLang === 'fa' ? 'fa' : base.htmlLang;
  const author = sanitizeText(obj.author, 80, base.author || siteName) || siteName;
  const updatedAtMs = typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs) ? obj.updatedAtMs : base.updatedAtMs;

  return {
    siteName,
    siteTagline,
    metaTitle,
    metaDescription,
    metaKeywords,
    canonicalUrl,
    ogImageUrl,
    googleSiteVerification,
    robotsIndex,
    htmlLang,
    author,
    updatedAtMs,
  };
}

function writeAtomic(targetPath: string, data: SiteSeoSettings): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function initSiteSettingsStore(cacheDir: string): SiteSeoSettings {
  const resolvedCache = path.resolve(cacheDir);
  const candidate = path.resolve(resolvedCache, 'site-settings.json');
  if (!candidate.startsWith(resolvedCache + path.sep)) {
    throw new Error('Invalid site settings path');
  }
  settingsFilePath = candidate;
  try {
    if (fs.existsSync(settingsFilePath)) {
      const raw = JSON.parse(fs.readFileSync(settingsFilePath, 'utf8'));
      cachedSettings = sanitizeSiteSettings(raw, DEFAULT_SITE_SETTINGS);
      return getSiteSettings();
    }
  } catch (err) {
    console.error('[SiteSettings] Failed to read settings file, using defaults:', err);
  }
  cachedSettings = sanitizeSiteSettings(DEFAULT_SITE_SETTINGS, DEFAULT_SITE_SETTINGS);
  return getSiteSettings();
}

export function getSiteSettings(): SiteSeoSettings {
  return {
    ...cachedSettings,
    metaKeywords: [...cachedSettings.metaKeywords],
  };
}

export function updateSiteSettings(patch: Partial<SiteSeoSettings>): SiteSeoSettings {
  const merged = sanitizeSiteSettings(
    {
      ...cachedSettings,
      ...patch,
      updatedAtMs: Date.now(),
    },
    cachedSettings
  );
  cachedSettings = merged;
  writeAtomic(settingsFilePath, merged);
  return getSiteSettings();
}

export function reloadSiteSettingsFromDisk(): SiteSeoSettings {
  try {
    if (fs.existsSync(settingsFilePath)) {
      const raw = JSON.parse(fs.readFileSync(settingsFilePath, 'utf8'));
      cachedSettings = sanitizeSiteSettings(raw, DEFAULT_SITE_SETTINGS);
    }
  } catch {
    // ignore
  }
  return getSiteSettings();
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLdStringify(obj: Record<string, unknown>): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function injectSiteSeoIntoHtml(html: string, reqOrigin?: string): string {
  const s = getSiteSettings();
  const titleEsc = escapeHtmlAttr(s.metaTitle || s.siteName);
  const descEsc = escapeHtmlAttr(s.metaDescription);
  const siteNameEsc = escapeHtmlAttr(s.siteName);
  const authorEsc = escapeHtmlAttr(s.author || s.siteName);
  const keywordsStr = s.metaKeywords.join(', ');
  const keywordsEsc = escapeHtmlAttr(keywordsStr);
  const robotsValue = s.robotsIndex ? 'index, follow, max-image-preview:large' : 'noindex, nofollow';

  const resolvedOrigin = s.canonicalUrl || (reqOrigin ? sanitizeUrl(reqOrigin, false) : '');
  const canonicalEsc = resolvedOrigin ? escapeHtmlAttr(resolvedOrigin) : '';
  const ogImageResolved = s.ogImageUrl
    ? s.ogImageUrl.startsWith('/') && resolvedOrigin
      ? `${resolvedOrigin}${s.ogImageUrl}`
      : s.ogImageUrl
    : '';
  const ogImageEsc = ogImageResolved ? escapeHtmlAttr(ogImageResolved) : '';

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: s.siteName,
    alternateName: s.metaTitle,
    description: s.metaDescription,
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'All',
    inLanguage: s.htmlLang,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
  };
  if (keywordsStr) {
    jsonLd.keywords = keywordsStr;
  }
  if (resolvedOrigin) {
    jsonLd.url = resolvedOrigin;
  }
  if (ogImageResolved) {
    jsonLd.image = ogImageResolved;
  }

  const seoLines: string[] = [
    `<!-- DYNAMIC_SEO_START -->`,
    `<title>${titleEsc}</title>`,
    `<meta name="description" content="${descEsc}" />`,
    ...(keywordsEsc ? [`<meta name="keywords" content="${keywordsEsc}" />`] : []),
    `<meta name="robots" content="${robotsValue}" />`,
    `<meta name="author" content="${authorEsc}" />`,
    `<meta name="application-name" content="${siteNameEsc}" />`,
    ...(s.googleSiteVerification
      ? [`<meta name="google-site-verification" content="${escapeHtmlAttr(s.googleSiteVerification)}" />`]
      : []),
    ...(canonicalEsc ? [`<link rel="canonical" href="${canonicalEsc}" />`] : []),
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${siteNameEsc}" />`,
    `<meta property="og:title" content="${titleEsc}" />`,
    `<meta property="og:description" content="${descEsc}" />`,
    ...(canonicalEsc ? [`<meta property="og:url" content="${canonicalEsc}" />`] : []),
    ...(ogImageEsc ? [`<meta property="og:image" content="${ogImageEsc}" />`] : []),
    `<meta name="twitter:card" content="${ogImageEsc ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${titleEsc}" />`,
    `<meta name="twitter:description" content="${descEsc}" />`,
    ...(ogImageEsc ? [`<meta name="twitter:image" content="${ogImageEsc}" />`] : []),
    `<script type="application/ld+json" id="site-seo-jsonld">${safeJsonLdStringify(jsonLd)}</script>`,
    `<!-- DYNAMIC_SEO_END -->`,
  ];

  // Strip static title / description / og / twitter / keywords / robots / canonical tags to prevent duplicates
  let out = html
    .replace(/<html\s+lang="[^"]*"/i, `<html lang="${s.htmlLang}"`)
    .replace(/<!-- DYNAMIC_SEO_START -->[\s\S]*?<!-- DYNAMIC_SEO_END -->/gi, '')
    .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
    .replace(/<meta\s+name="(?:description|keywords|robots|author|application-name|google-site-verification|twitter:[^"]*)"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');

  const seoBlock = seoLines.join('\n    ');
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `    ${seoBlock}\n  </head>`);
  }
  return out;
}

export function buildRobotsTxt(reqOrigin?: string): string {
  const s = getSiteSettings();
  const base = s.canonicalUrl || (reqOrigin ? sanitizeUrl(reqOrigin, false) : '');
  if (!s.robotsIndex) {
    return ['User-agent: *', 'Disallow: /', ''].join('\n');
  }
  const lines = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
  ];
  if (base) {
    lines.push(`Sitemap: ${base}/sitemap.xml`);
  }
  lines.push('');
  return lines.join('\n');
}

export function buildSitemapXml(reqOrigin?: string): string {
  const s = getSiteSettings();
  const base = s.canonicalUrl || (reqOrigin ? sanitizeUrl(reqOrigin, false) : 'https://localhost');
  const lastmod = new Date(s.updatedAtMs || Date.now()).toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${escapeHtmlAttr(base)}/</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '    <changefreq>daily</changefreq>',
    '    <priority>1.0</priority>',
    '  </url>',
    '</urlset>',
    '',
  ].join('\n');
}
