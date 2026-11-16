import { SourceConfig } from '../types';

const STORAGE_KEYS = {
  SOURCES: 'cvstv_sources_v1',
  ACTIVE_SOURCE: 'cvstv_active_source_v1',
  PROXY_URL: 'cvstv_proxy_url_v1',
};

const DEFAULT_TV_PROXY = 'http://192.168.34.10:5173';

export function loadSavedSources(defaults: SourceConfig[]): SourceConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SOURCES);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as SourceConfig[];
    return defaults.map((def) => {
      const match = saved.find((s) => s.id === def.id);
      return match ? { ...def, baseUrl: match.baseUrl, enabled: match.enabled } : def;
    });
  } catch {
    return defaults;
  }
}

export function saveSources(sources: SourceConfig[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SOURCES, JSON.stringify(sources));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveSourceId(fallbackId: string): string {
  try {
    return localStorage.getItem(STORAGE_KEYS.ACTIVE_SOURCE) || fallbackId;
  } catch {
    return fallbackId;
  }
}

export function saveActiveSourceId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_SOURCE, id);
  } catch {
    // Ignore
  }
}

export function loadProxyUrl(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.PROXY_URL);
    if (saved !== null) return saved;
    return import.meta.env.DEV ? '' : DEFAULT_TV_PROXY;
  } catch {
    return import.meta.env.DEV ? '' : DEFAULT_TV_PROXY;
  }
}

export function saveProxyUrl(url: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PROXY_URL, url.trim().replace(/\/+$/, ''));
  } catch {
    // Ignore
  }
}
