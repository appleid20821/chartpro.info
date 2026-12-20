import { useCallback, useEffect, useState } from 'react';

export type ViewportModePreference = 'auto' | 'mobile' | 'desktop';

const STORAGE_KEY = 'ethlab_viewport_mode_v1';

const MOBILE_UA_REGEX =
  /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile Safari|SamsungBrowser|CriOS|FxiOS|EdgiOS/i;

export function detectMobileBrowser(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  // 1. Modern Client Hints API (Chrome/Edge/Android)
  const navAny = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };
  if (navAny.userAgentData && typeof navAny.userAgentData.mobile === 'boolean') {
    if (navAny.userAgentData.mobile) return true;
  }

  // 2. Classic Mobile User-Agent detection (iOS Safari, Android browsers, etc.)
  const ua = navigator.userAgent || '';
  if (MOBILE_UA_REGEX.test(ua)) {
    return true;
  }

  // 3. Responsive narrow / touch viewport detection
  const width = window.innerWidth;
  if (width > 0 && width < 768) {
    return true;
  }

  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  if (isCoarsePointer && width <= 900) {
    return true;
  }

  return false;
}

export function loadViewportModePreference(): ViewportModePreference {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'mobile' || raw === 'desktop') return raw;
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveViewportModePreference(mode: ViewportModePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore storage quota errors
  }
}

export function useViewportMode(): {
  preference: ViewportModePreference;
  isMobileBrowserDetected: boolean;
  isMobileView: boolean;
  setPreference: (next: ViewportModePreference) => void;
} {
  const [preference, setPreferenceState] = useState<ViewportModePreference>(() =>
    loadViewportModePreference()
  );
  const [isMobileBrowserDetected, setIsMobileBrowserDetected] = useState<boolean>(() =>
    detectMobileBrowser()
  );

  useEffect(() => {
    const update = () => {
      setIsMobileBrowserDetected(detectMobileBrowser());
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const isMobileView =
    preference === 'mobile'
      ? true
      : preference === 'desktop'
        ? false
        : isMobileBrowserDetected;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.mobileMode = isMobileView ? 'true' : 'false';
    }
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 90);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [isMobileView]);

  const setPreference = useCallback((next: ViewportModePreference) => {
    setPreferenceState(next);
    saveViewportModePreference(next);
  }, []);

  return {
    preference,
    isMobileBrowserDetected,
    isMobileView,
    setPreference,
  };
}
