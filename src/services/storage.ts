import { SourceConfig } from '../types';

const STORAGE_KEYS = {
  SOURCES: 'cvstv_sources_v1',
  ACTIVE_SOURCE: 'cvstv_active_source_v1',
};

export function loadSavedSources(defaults: SourceConfig[]): SourceConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SOURCES);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as SourceConfig[];
    // Merge with defaults so newly added adapters appear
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
