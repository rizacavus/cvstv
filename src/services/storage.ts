import { MediaItem, SourceConfig } from '../types';

const STORAGE_KEYS = {
  SOURCES: 'cvstv_sources_v1',
  ACTIVE_SOURCE: 'cvstv_active_source_v1',
  PROXY_URL: 'cvstv_proxy_url_v3',
  WATCH_PROGRESS: 'cvstv_watch_progress_v1',
  WATCH_HISTORY: 'cvstv_watch_history_v1',
  FAVORITES: 'cvstv_favorites_v1',
  TRACK_PREFS: 'cvstv_track_prefs_v1',
  PARENTAL_PIN: 'cvstv_parental_pin_v1',
};

export interface TrackPreference {
  streamLabel?: string;
  audioLabel?: string;
  audioTrackIndex?: number;
  subtitleLabel?: string;
  updatedAt?: number;
}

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
  trackPref?: TrackPreference;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface FavoriteEntry {
  key: string;
  sourceId: string;
  item: MediaItem;
  addedAt: number;
}

export function normalizeMediaKey(mediaId: string): string {
  try {
    if (mediaId.startsWith('http://') || mediaId.startsWith('https://')) {
      const u = new URL(mediaId);
      const path = u.pathname.replace(/\/+$/, '') || '/';
      return `${path}${u.hash || ''}` || mediaId;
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

export function removeWatchHistoryEntry(itemIdOrKey: string): void {
  if (!itemIdOrKey) return;
  try {
    const normalized = normalizeMediaKey(itemIdOrKey);
    const list = loadWatchHistory().filter(
      (entry) => entry.key !== itemIdOrKey && entry.key !== normalized
    );
    localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(list));
  } catch {
    // Ignore
  }
}

export function loadFavorites(): FavoriteEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.FAVORITES);
    if (!raw) return [];
    const list = JSON.parse(raw) as FavoriteEntry[];
    return list.sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export function isFavorite(itemId: string): boolean {
  if (!itemId) return false;
  const key = normalizeMediaKey(itemId);
  return loadFavorites().some((entry) => entry.key === key);
}

export function toggleFavorite(sourceId: string, item: MediaItem): boolean {
  if (!item || !item.id) return false;
  try {
    const key = normalizeMediaKey(item.id);
    const current = loadFavorites();
    const exists = current.some((entry) => entry.key === key);
    if (exists) {
      const next = current.filter((entry) => entry.key !== key);
      localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(next));
      return false;
    }
    const next: FavoriteEntry[] = [
      { key, sourceId, item, addedAt: Date.now() },
      ...current,
    ];
    localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(next.slice(0, 120)));
    return true;
  } catch {
    return false;
  }
}

export function removeFavorite(itemIdOrKey: string): void {
  if (!itemIdOrKey) return;
  try {
    const normalized = normalizeMediaKey(itemIdOrKey);
    const next = loadFavorites().filter(
      (entry) => entry.key !== itemIdOrKey && entry.key !== normalized
    );
    localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(next));
  } catch {
    // Ignore
  }
}

function loadAllTrackPreferences(): Record<string, TrackPreference> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TRACK_PREFS);
    return raw ? (JSON.parse(raw) as Record<string, TrackPreference>) : {};
  } catch {
    return {};
  }
}

export function loadTrackPreference(mediaId: string): TrackPreference | null {
  if (!mediaId) return null;
  const map = loadAllTrackPreferences();
  return map[normalizeMediaKey(mediaId)] || null;
}

export function saveTrackPreference(mediaId: string, pref: TrackPreference): void {
  if (!mediaId) return;
  try {
    const key = normalizeMediaKey(mediaId);
    const map = loadAllTrackPreferences();
    map[key] = {
      ...map[key],
      ...pref,
      updatedAt: Date.now(),
    };
    const entries = Object.entries(map);
    if (entries.length > 200) {
      entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      const trimmed: Record<string, TrackPreference> = {};
      for (let i = 0; i < 200; i++) {
        trimmed[entries[i][0]] = entries[i][1];
      }
      localStorage.setItem(STORAGE_KEYS.TRACK_PREFS, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(STORAGE_KEYS.TRACK_PREFS, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function updateWatchHistoryTrackPref(itemId: string, trackPref: TrackPreference): void {
  if (!itemId) return;
  try {
    const key = normalizeMediaKey(itemId);
    const list = loadWatchHistory();
    for (let i = 0; i < list.length; i++) {
      if (list[i].key === key) {
        list[i].trackPref = { ...list[i].trackPref, ...trackPref, updatedAt: Date.now() };
        localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(list));
        break;
      }
    }
  } catch {
    // Ignore
  }
}

const DEFAULT_TV_PROXY = 'https://cvstv-nu.vercel.app';

const LEGACY_DEFAULT_NAMES: Record<string, string> = {
  fullhdfilmizlesene: 'FullHDFilmizlesene',
  diziyou: 'DiziYOU',
};

const KULT_DEFAULT_OFF_MIGRATION_KEY = 'cvstv_migrated_kult_off_v1';

export function loadSavedSources(defaults: SourceConfig[]): SourceConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SOURCES);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as SourceConfig[];
    const needsKultMigration = !localStorage.getItem(KULT_DEFAULT_OFF_MIGRATION_KEY);
    if (needsKultMigration) {
      localStorage.setItem(KULT_DEFAULT_OFF_MIGRATION_KEY, '1');
    }
    return defaults.map((def) => {
      const match = saved.find((s) => s.id === def.id);
      if (!match) return def;
      const savedName = match.name?.trim();
      const name =
        savedName && savedName !== LEGACY_DEFAULT_NAMES[def.id] ? savedName : def.name;
      const savedBase = (match.baseUrl || '').trim();
      const baseUrl =
        def.id === 'diziyou' && /diziyou\.(one|net)\b/i.test(savedBase)
          ? def.baseUrl
          : savedBase || def.baseUrl;
      const enabled =
        needsKultMigration && def.id === 'kultfilmler'
          ? false
          : typeof match.enabled === 'boolean'
            ? match.enabled
            : def.enabled;
      return { ...def, name, baseUrl, enabled };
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

export function loadParentalPin(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PARENTAL_PIN);
    if (raw && /^\d{4}$/.test(raw.trim())) {
      return raw.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export function saveParentalPin(pin: string): boolean {
  if (!/^\d{4}$/.test(pin)) return false;
  try {
    localStorage.setItem(STORAGE_KEYS.PARENTAL_PIN, pin);
    return true;
  } catch {
    return false;
  }
}
