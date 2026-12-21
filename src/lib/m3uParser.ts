export interface IptvChannel {
  id: string;
  name: string;
  url: string;
  group: string;
  logo?: string;
  referer?: string;
  userAgent?: string;
}

function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractAttr(line: string, attrName: string): string | undefined {
  const re = new RegExp(`${attrName}="([^"]*)"`, 'i');
  const m = line.match(re);
  if (m && m[1]?.trim()) return m[1].trim();
  const reUnquoted = new RegExp(`${attrName}=([^\\s,]+)`, 'i');
  const m2 = line.match(reUnquoted);
  return m2 && m2[1]?.trim() ? m2[1].trim() : undefined;
}

function guessNameFromUrl(urlStr: string, fallbackIndex: number): string {
  try {
    const u = new URL(urlStr);
    const seg = u.pathname.split('/').filter(Boolean).pop();
    if (seg) {
      const clean = decodeURIComponent(seg).replace(/\.(m3u8?|ts|mp4|webm)$/i, '').trim();
      if (clean) return clean.slice(0, 60);
    }
    return u.hostname || `شبکه ${fallbackIndex}`;
  } catch {
    return `شبکه ${fallbackIndex}`;
  }
}

/**
 * Parses standard #EXTM3U playlists as well as plain lists of stream URLs.
 * If the text is an HLS media/master stream manifest itself (contains #EXT-X-STREAM-INF or #EXTINF with .ts segments),
 * returns an empty list so callers know to play the source URL directly as a single stream.
 */
export function isDirectHlsStreamManifest(content: string): boolean {
  const sample = content.slice(0, 8000);
  if (
    sample.includes('#EXT-X-TARGETDURATION') ||
    sample.includes('#EXT-X-STREAM-INF') ||
    sample.includes('#EXT-X-MEDIA-SEQUENCE')
  ) {
    return true;
  }
  return false;
}

export function parseM3uPlaylist(content: string, baseUrl?: string): IptvChannel[] {
  const lines = content.split(/\r?\n/);
  const channels: IptvChannel[] = [];
  const seenUrls = new Set<string>();

  let pendingName = '';
  let pendingGroup = 'عمومی';
  let pendingLogo: string | undefined;
  let pendingReferer: string | undefined;
  let pendingUa: string | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      const logoAttr = extractAttr(line, 'tvg-logo');
      pendingLogo = isSafeHttpUrl(logoAttr) ? logoAttr : undefined;
      const grpAttr = extractAttr(line, 'group-title');
      pendingGroup = grpAttr && grpAttr.trim() ? grpAttr.trim() : 'عمومی';

      const commaIdx = line.lastIndexOf(',');
      const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const tvgName = extractAttr(line, 'tvg-name');
      pendingName = title || tvgName || '';
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      const grp = line.slice('#EXTGRP:'.length).trim();
      if (grp) pendingGroup = grp;
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      const lower = opt.toLowerCase();
      if (lower.startsWith('http-referrer=')) {
        pendingReferer = opt.slice('http-referrer='.length).trim();
      } else if (lower.startsWith('http-user-agent=')) {
        pendingUa = opt.slice('http-user-agent='.length).trim();
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Stream URL line (support Kodi pipe headers like url|User-Agent=...&Referer=...)
    let streamRaw = line;
    let inlineReferer = pendingReferer;
    let inlineUa = pendingUa;
    const pipeIdx = streamRaw.indexOf('|');
    if (pipeIdx > 0) {
      const headerPart = streamRaw.slice(pipeIdx + 1);
      streamRaw = streamRaw.slice(0, pipeIdx).trim();
      const params = new URLSearchParams(headerPart);
      inlineUa = params.get('User-Agent') || params.get('user-agent') || inlineUa;
      inlineReferer = params.get('Referer') || params.get('referer') || inlineReferer;
    }

    let resolvedUrl = streamRaw;
    if (baseUrl && !/^https?:\/\//i.test(resolvedUrl)) {
      try {
        resolvedUrl = new URL(resolvedUrl, baseUrl).toString();
      } catch {
        // leave as-is to fail validation below
      }
    }

    if (!isSafeHttpUrl(resolvedUrl)) {
      pendingName = '';
      pendingGroup = 'عمومی';
      pendingLogo = undefined;
      pendingReferer = undefined;
      pendingUa = undefined;
      continue;
    }

    if (seenUrls.has(resolvedUrl)) {
      pendingName = '';
      pendingLogo = undefined;
      pendingReferer = undefined;
      pendingUa = undefined;
      continue;
    }
    seenUrls.add(resolvedUrl);

    const idx = channels.length + 1;
    channels.push({
      id: `ch-${idx}-${resolvedUrl.slice(-16)}`,
      name: (pendingName || guessNameFromUrl(resolvedUrl, idx)).slice(0, 80),
      url: resolvedUrl,
      group: pendingGroup.slice(0, 48),
      logo: pendingLogo,
      referer: inlineReferer,
      userAgent: inlineUa,
    });

    pendingName = '';
    pendingGroup = 'عمومی';
    pendingLogo = undefined;
    pendingReferer = undefined;
    pendingUa = undefined;
  }

  return channels;
}

export function buildIptvProxyStreamUrl(channel: Pick<IptvChannel, 'url' | 'referer' | 'userAgent'>): string {
  const params = new URLSearchParams({ url: channel.url });
  if (channel.referer) params.set('ref', channel.referer);
  if (channel.userAgent) params.set('ua', channel.userAgent);
  return `/api/iptv/stream?${params.toString()}`;
}
