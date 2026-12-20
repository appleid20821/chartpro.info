import type { LanguageCode } from './languages';
import { translatePhrase } from './patternTranslator';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'CODE', 'PRE']);
const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label'] as const;

/**
 * React-safe DOM translation bridge.
 * Stores canonical source text per Text node and per element attribute in WeakMaps,
 * so switching between any pair of languages (en <-> fa <-> ar <-> tr <-> ru <-> zh)
 * always re-translates from the original source string without losing fidelity.
 */
class DomI18nBridge {
  private currentLang: LanguageCode = 'en';
  private observer: MutationObserver | null = null;
  private isApplying = false;
  private scheduled = false;
  private pendingRoots = new Set<Node>();

  private originalTextMap = new WeakMap<Text, string>();
  private lastAppliedTextMap = new WeakMap<Text, string>();
  private originalAttrMap = new WeakMap<Element, Map<string, string>>();
  private lastAppliedAttrMap = new WeakMap<Element, Map<string, string>>();

  private shouldSkipElement(el: Element | null): boolean {
    if (!el) return false;
    let cur: Element | null = el;
    while (cur) {
      if (SKIP_TAGS.has(cur.tagName)) return true;
      if (cur.getAttribute('data-no-translate') === 'true') return true;
      if (cur instanceof HTMLElement && cur.isContentEditable) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  private processTextNode(node: Text) {
    if (this.shouldSkipElement(node.parentElement)) return;
    const liveValue = node.nodeValue ?? '';
    const lastApplied = this.lastAppliedTextMap.get(node);

    let canonical = this.originalTextMap.get(node);
    if (canonical === undefined || (lastApplied !== undefined && liveValue !== lastApplied)) {
      // React updated this text node to new content; refresh canonical source if it contains Persian
      if (PERSIAN_RE.test(liveValue)) {
        canonical = liveValue;
        this.originalTextMap.set(node, canonical);
      } else {
        // Non-Persian text written directly by React (e.g., native coreTranslations or numbers)
        this.originalTextMap.delete(node);
        this.lastAppliedTextMap.delete(node);
        return;
      }
    }

    const nextValue = this.currentLang === 'fa' ? canonical : translatePhrase(canonical, this.currentLang);
    if (liveValue !== nextValue) {
      node.nodeValue = nextValue;
    }
    this.lastAppliedTextMap.set(node, nextValue);
  }

  private processElementAttributes(el: Element) {
    if (el.getAttribute('data-no-translate') === 'true') return;
    if (SKIP_TAGS.has(el.tagName) && el.tagName !== 'TEXTAREA') return;

    let origMap = this.originalAttrMap.get(el);
    let lastMap = this.lastAppliedAttrMap.get(el);

    for (const attr of TRANSLATABLE_ATTRS) {
      // Allow placeholder translation on inputs/textareas unless explicitly opted out
      if (el.tagName === 'TEXTAREA' && attr !== 'placeholder' && attr !== 'aria-label') continue;
      if (!el.hasAttribute(attr)) continue;

      const liveVal = el.getAttribute(attr) ?? '';
      const lastVal = lastMap?.get(attr);
      let canonical = origMap?.get(attr);

      if (canonical === undefined || (lastVal !== undefined && liveVal !== lastVal)) {
        if (PERSIAN_RE.test(liveVal)) {
          if (!origMap) {
            origMap = new Map();
            this.originalAttrMap.set(el, origMap);
          }
          canonical = liveVal;
          origMap.set(attr, canonical);
        } else {
          origMap?.delete(attr);
          lastMap?.delete(attr);
          continue;
        }
      }

      const nextVal = this.currentLang === 'fa' ? canonical : translatePhrase(canonical, this.currentLang);
      if (liveVal !== nextVal) {
        el.setAttribute(attr, nextVal);
      }
      if (!lastMap) {
        lastMap = new Map();
        this.lastAppliedAttrMap.set(el, lastMap);
      }
      lastMap.set(attr, nextVal);
    }
  }

  private translateSubtree(root: Node) {
    if (root.nodeType === Node.TEXT_NODE) {
      this.processTextNode(root as Text);
      return;
    }

    if (root.nodeType === Node.ELEMENT_NODE) {
      const el = root as Element;
      this.processElementAttributes(el);
      if (this.shouldSkipElement(el)) return;
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
    );
    let current: Node | null = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) {
        this.processTextNode(current as Text);
      } else if (current.nodeType === Node.ELEMENT_NODE) {
        this.processElementAttributes(current as Element);
      }
      current = walker.nextNode();
    }
  }

  private flushPending() {
    this.scheduled = false;
    if (this.pendingRoots.size === 0) return;
    const roots = Array.from(this.pendingRoots);
    this.pendingRoots.clear();

    this.isApplying = true;
    try {
      for (const root of roots) {
        if (root.isConnected || root === document.body) {
          this.translateSubtree(root);
        }
      }
    } finally {
      this.isApplying = false;
    }
  }

  private scheduleRoot(node: Node) {
    this.pendingRoots.add(node);
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => this.flushPending());
    }
  }

  public start(lang: LanguageCode) {
    this.currentLang = lang;
    if (typeof document === 'undefined' || !document.body) return;

    this.isApplying = true;
    try {
      this.translateSubtree(document.body);
    } finally {
      this.isApplying = false;
    }

    if (this.observer) return;

    this.observer = new MutationObserver((mutations) => {
      if (this.isApplying) return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          this.scheduleRoot(m.target);
        } else if (m.type === 'attributes') {
          this.scheduleRoot(m.target);
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            this.scheduleRoot(added);
          }
        }
      }
    });

    this.observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    });
  }

  public setLanguage(lang: LanguageCode) {
    this.currentLang = lang;
    if (typeof document === 'undefined' || !document.body) return;
    this.isApplying = true;
    try {
      this.translateSubtree(document.body);
    } finally {
      this.isApplying = false;
    }
  }

  public stop() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.pendingRoots.clear();
  }
}

export const domI18nBridge = new DomI18nBridge();
