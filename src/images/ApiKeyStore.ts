export type ApiKeyProvider = 'pexels' | 'pixabay';

const STORAGE_KEY = 'JigsawWorkshop.ImageApiKeys.v1';

const memoryFallback = new Map<ApiKeyProvider, string>();

function readStore(): Partial<Record<ApiKeyProvider, string>> {
  try {
    if (typeof localStorage === 'undefined') {
      return Object.fromEntries(memoryFallback.entries());
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Partial<Record<ApiKeyProvider, string>>;
  } catch {
    return Object.fromEntries(memoryFallback.entries());
  }
}

function writeStore(store: Partial<Record<ApiKeyProvider, string>>): void {
  memoryFallback.clear();
  for (const [k, v] of Object.entries(store)) {
    if (typeof v === 'string' && v.trim()) {
      memoryFallback.set(k as ApiKeyProvider, v.trim());
    }
  }
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = Object.entries(store).filter(([, v]) => typeof v === 'string' && v.trim().length > 0);
    if (entries.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    }
  } catch {
    // Ignore storage quota or restricted-context errors
  }
}

export function getApiKey(provider: ApiKeyProvider): string {
  const val = readStore()[provider];
  return typeof val === 'string' ? val.trim() : '';
}

export function setApiKey(provider: ApiKeyProvider, key: string): void {
  const trimmed = key.trim();
  const next = { ...readStore() };
  if (trimmed) {
    next[provider] = trimmed;
  } else {
    delete next[provider];
  }
  writeStore(next);
}

export function hasApiKey(provider: ApiKeyProvider): boolean {
  return getApiKey(provider).length > 0;
}
