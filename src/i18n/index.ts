import { de, type MessageKey } from './locales/de';
import { en } from './locales/en';

export type Locale = 'de' | 'en';
export type { MessageKey };
export { de, en };

export const SUPPORTED_LOCALES: readonly Locale[] = ['de', 'en'];

const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  de,
  en,
};

let currentLocale: Locale = 'de';
const listeners = new Set<(locale: Locale) => void>();

/**
 * Normalizes a BCP-47 language tag (e.g. "de-DE", "en-GB") to a supported Locale, or null.
 */
export function normalizeLocale(raw: unknown): Locale | null {
  if (typeof raw !== 'string') return null;
  const tag = raw.trim().toLowerCase();
  if (!tag) return null;
  if (tag === 'de' || tag.startsWith('de-')) return 'de';
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  return null;
}

/**
 * Reads an optional `?lang=de` or `?lang=en` URL query override.
 */
export function getUrlLocale(
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): Locale | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  return normalizeLocale(params.get('lang'));
}

/**
 * Detects the initial locale from browser language preferences:
 * any German tag (`de*`) resolves to `'de'`, everything else to `'en'`.
 */
export function detectBrowserLocale(
  languages?: readonly string[],
  fallbackLanguage?: string
): Locale {
  const candidates: string[] = [];
  if (languages !== undefined) {
    for (const l of languages) {
      if (typeof l === 'string' && l.trim()) candidates.push(l.trim());
    }
  } else if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) {
      for (const l of navigator.languages) {
        if (typeof l === 'string' && l.trim()) candidates.push(l.trim());
      }
    }
    if (typeof navigator.language === 'string' && navigator.language.trim()) {
      candidates.push(navigator.language.trim());
    }
  }
  if (fallbackLanguage && fallbackLanguage.trim()) {
    candidates.push(fallbackLanguage.trim());
  }

  const primary = candidates[0];
  if (!primary) return 'en';
  return primary.toLowerCase().startsWith('de') ? 'de' : 'en';
}

/**
 * Resolves startup locale with priority:
 * 1. URL query parameter (`?lang=de` / `?lang=en`)
 * 2. Persisted user setting
 * 3. Browser language (`de*` -> `'de'`, else `'en'`)
 */
export function resolveInitialLocale(
  savedLanguage: Locale | null,
  search?: string,
  browserLanguages?: readonly string[],
  browserLanguage?: string
): Locale {
  const urlLocale = getUrlLocale(search);
  if (urlLocale) return urlLocale;
  const normalizedSaved = normalizeLocale(savedLanguage);
  if (normalizedSaved) return normalizedSaved;
  return detectBrowserLocale(browserLanguages, browserLanguage);
}

export function getLocale(): Locale {
  return currentLocale;
}

export function getIntlLocale(locale: Locale = currentLocale): string {
  return locale === 'de' ? 'de-DE' : 'en-US';
}

export function tFor(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  const dict = MESSAGES[locale] ?? MESSAGES.de;
  let text = dict[key] ?? MESSAGES.de[key] ?? key;
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
    );
  }
  return text;
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return tFor(currentLocale, key, params);
}

export function onLocaleChange(listener: (locale: Locale) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyDomTranslations(
  root: ParentNode = typeof document !== 'undefined' ? document : (null as unknown as ParentNode)
): void {
  if (!root || typeof root.querySelectorAll !== 'function') return;

  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n') as MessageKey | null;
    if (key) el.textContent = t(key);
  });

  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title') as MessageKey | null;
    if (key) el.title = t(key);
  });

  root.querySelectorAll<HTMLElement>('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label') as MessageKey | null;
    if (key) el.setAttribute('aria-label', t(key));
  });

  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder') as MessageKey | null;
    if (key) el.placeholder = t(key);
  });
}

export function setLocale(locale: Locale, options?: { silent?: boolean }): void {
  const next = normalizeLocale(locale) ?? 'en';
  currentLocale = next;

  if (typeof document !== 'undefined') {
    if (document.documentElement) {
      document.documentElement.lang = next;
    }
    applyDomTranslations(document);
  }

  if (!options?.silent) {
    for (const listener of listeners) {
      listener(next);
    }
  }
}

export function initLocale(savedLanguage: Locale | null, search?: string): Locale {
  const resolved = resolveInitialLocale(savedLanguage, search);
  setLocale(resolved, { silent: true });
  return resolved;
}
