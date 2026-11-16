import { MediaItem, SourceConfig } from '../types';

const STORAGE_KEYS = {
  SOURCES: 'cvstv_sources_v1',
  ACTIVE_SOURCE: 'cvstv_active_source_v1',
  PROXY_URL: 'cvstv_proxy_url_v2',
  WATCH_PROGRESS: 'cvstv_watch_progress_v1',
  WATCH_HISTORY: 'cvstv_watch_history_v1',
};

export interface WatchProgressEntry {
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface WatchHistoryEntry {
  key: string;
  sourceId: string;
  item: MediaItem;
  episodeTitle?: string;
  episodeUrl?: string;
  seasonUrl?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export function normalizeMediaKey(mediaId: string): string {
  try {
    if (mediaId.startsWith('http://') || mediaId.startsWith('https://')) {
      return new URL(mediaId).pathname.replace(/\/+$/, '') || mediaId;
    }
  } catch {
    // Fallback to raw ID
  }
  return mediaId;
}

function loadAllWatchProgress(): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WATCH_PROGRESS);
    return raw ? (JSON.parse(raw) as Record<string, WatchProgressEntry>) : {};
  } catch {
    return {};
  }
}

export function loadWatchProgress(mediaId: string): WatchProgressEntry | null {
  if (!mediaId) return null;
  const map = loadAllWatchProgress();
  return map[normalizeMediaKey(mediaId)] || null;
}

export function saveWatchProgress(mediaId: string, positionSec: number, durationSec: number): void {
  if (!mediaId || !isFinite(positionSec) || positionSec < 10) return;
  try {
    const key = normalizeMediaKey(mediaId);
    const map = loadAllWatchProgress();

    // Clear progress when finished (within last 60s or >= 95%)
    if (durationSec > 0 && (positionSec >= durationSec - 60 || positionSec / durationSec >= 0.95)) {
      delete map[key];
      localStorage.setItem(STORAGE_KEYS.WATCH_PROGRESS, JSON.stringify(map));
      return;
    }

    map[key] = {
      positionSec: Math.floor(positionSec),
      durationSec: Math.floor(durationSec || 0),
      updatedAt: Date.now(),
    };

    // Keep latest 200 entries
    const entries = Object.entries(map);
    if (entries.length > 200) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const trimmed: Record<string, WatchProgressEntry> = {};
      for (let i = 0; i < 200; i++) {
        trimmed[entries[i][0]] = entries[i][1];
      }
      localStorage.setItem(STORAGE_KEYS.WATCH_PROGRESS, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(STORAGE_KEYS.WATCH_PROGRESS, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearWatchProgress(mediaId: string): void {
  if (!mediaId) return;
  try {
    const map = loadAllWatchProgress();
    delete map[normalizeMediaKey(mediaId)];
    localStorage.setItem(STORAGE_KEYS.WATCH_PROGRESS, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function loadWatchHistory(): WatchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.WATCH_HISTORY);
    if (!raw) return [];
    const list = JSON.parse(raw) as WatchHistoryEntry[];
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function getWatchHistoryEntry(itemId: string): WatchHistoryEntry | null {
  if (!itemId) return null;
  const key = normalizeMediaKey(itemId);
  const list = loadWatchHistory();
  for (let i = 0; i < list.length; i++) {
    if (list[i].key === key) return list[i];
  }
  return null;
}

export function saveWatchHistoryEntry(entry: Omit<WatchHistoryEntry, 'key' | 'updatedAt'>): void {
  if (!entry.item || !entry.item.id) return;
  try {
    const key = normalizeMediaKey(entry.item.id);
    const list = loadWatchHistory().filter((x) => x.key !== key);
    list.unshift({
      ...entry,
      key,
      updatedAt: Date.now(),
    });
    localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(list.slice(0, 60)));
  } catch {
    // Ignore
  }
}

export function updateWatchHistoryProgress(
  itemId: string,
  positionSec: number,
  durationSec: number,
  episodeTitle?: string,
  episodeUrl?: string,
  seasonUrl?: string
): void {
  if (!itemId) return;
  try {
    const key = normalizeMediaKey(itemId);
    const list = loadWatchHistory();
    let found = false;
    for (let i = 0; i < list.length; i++) {
      if (list[i].key === key) {
        list[i].positionSec = Math.floor(positionSec);
        list[i].durationSec = Math.floor(durationSec || 0);
        if (episodeTitle) list[i].episodeTitle = episodeTitle;
        if (episodeUrl) list[i].episodeUrl = episodeUrl;
        if (seasonUrl) list[i].seasonUrl = seasonUrl;
        list[i].updatedAt = Date.now();
        found = true;
        break;
      }
    }
    if (found) {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(list));
    }
  } catch {
    // Ignore
  }
}

export function clearAllWatchHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.WATCH_HISTORY);
  } catch {
    // Ignore
  }
}

const DEFAULT_TV_PROXY = '';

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
    return DEFAULT_TV_PROXY;
  } catch {
    return DEFAULT_TV_PROXY;
  }
}

export function saveProxyUrl(url: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PROXY_URL, url.trim().replace(/\/+$/, ''));
  } catch {
    // Ignore
  }
}
