import { Capacitor } from '@capacitor/core';
import Hls from 'hls.js';
import { fetchText, getProxyOrigin } from '../services/http';
import {
  TrackPreference,
  clearWatchProgress,
  loadWatchProgress,
  saveWatchProgress,
} from '../services/storage';
import { SubtitleTrack, VideoStream } from '../types';

interface AvPlayTrackInfo {
  type?: string;
  index?: number;
  extra_info?: string;
}

interface AvPlayApi {
  open(url: string): void;
  close(): void;
  prepareAsync(onSuccess: () => void, onError?: (err: unknown) => void): void;
  setDisplayRect(x: number, y: number, w: number, h: number): void;
  setDisplayMethod(method: string): void;
  setStreamingProperty(type: string, param: string): void;
  setListener(listeners: {
    onbufferingstart?: () => void;
    onbufferingcomplete?: () => void;
    oncurrentplaytime?: (ms: number) => void;
    onerror?: (err: unknown) => void;
    onstreamcompleted?: () => void;
  }): void;
  play(): void;
  pause(): void;
  stop(): void;
  seekTo(ms: number, onSuccess?: () => void, onError?: (err: unknown) => void): void;
  jumpForward(ms: number): void;
  jumpBackward(ms: number): void;
  getState(): string;
  getCurrentTime(): number;
  getDuration(): number;
  getTotalTrackInfo?: () => AvPlayTrackInfo[];
  setSelectTrack?: (trackType: string, trackIndex: number) => void;
}

interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestampSec(raw: string): number {
  const clean = raw.trim().replace(',', '.').split(' ')[0];
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(clean) || 0;
}

function parseSubtitleCues(raw: string): SubtitleCue[] {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = cleaned.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    let timeLineIdx = -1;
    for (let j = 0; j < lines.length; j++) {
      if (lines[j].indexOf('-->') !== -1) {
        timeLineIdx = j;
        break;
      }
    }
    if (timeLineIdx === -1) continue;
    const arrowParts = lines[timeLineIdx].split('-->');
    if (arrowParts.length < 2) continue;
    const start = parseTimestampSec(arrowParts[0]);
    const end = parseTimestampSec(arrowParts[1]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (text && isFinite(start) && isFinite(end) && end > start) {
      cues.push({ start, end, text });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

function formatLanguageCode(lang?: string): string {
  const code = (lang || '').toLowerCase().trim();
  if (code === 'tr' || code === 'tur') return 'Türkçe';
  if (code === 'en' || code === 'eng') return 'İngilizce';
  if (code === 'de' || code === 'deu' || code === 'ger') return 'Almanca';
  if (code === 'fr' || code === 'fra' || code === 'fre') return 'Fransızca';
  if (code === 'es' || code === 'spa') return 'İspanyolca';
  return lang || 'Bilinmiyor';
}

function getAvPlay(): AvPlayApi | null {
  try {
    const w = window as unknown as { webapis?: { avplay?: AvPlayApi } };
    return w.webapis?.avplay || null;
  } catch {
    return null;
  }
}

function formatTime(totalSec: number): string {
  if (!isFinite(totalSec) || totalSec < 0) return '00:00';
  const s = Math.floor(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export interface LiveChannelSummary {
  title: string;
  poster: string;
}

export interface PlayOptions {
  referer?: string;
  mediaId?: string;
  isLive?: boolean;
  isRadio?: boolean;
  radioPoster?: string;
  alternatives?: VideoStream[];
  activeStreamIndex?: number;
  startPositionSec?: number;
  initialPreference?: TrackPreference;
  onProgress?: (positionSec: number, durationSec: number) => void;
  onEnded?: () => void;
  onTrackPreferenceChange?: (pref: TrackPreference) => void;
  onChannelStep?: (delta: 1 | -1) => void;
  liveChannels?: LiveChannelSummary[];
  activeChannelIndex?: number;
  liveCategoryName?: string;
  onSelectChannel?: (index: number) => void;
}

export class VideoPlayer {
  private container: HTMLElement;
  private hls: Hls | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private usingAvPlay = false;
  private osdTimer: number | null = null;
  private osdTickTimer: number | null = null;
  private progressSaveTimer: number | null = null;
  private currentTitle = '';
  private currentMediaId = '';
  private currentLabelPrefix = '';
  private avPlayCurrentMs = 0;
  private liveDvrBehindSec = 0;
  private resumePositionSec = 0;
  private resumeApplied = false;
  private seekHoldStart = 0;
  private seekLastKeyAt = 0;
  private seekLastJumpAt = 0;
  private seekDirection: -1 | 0 | 1 = 0;
  private playSessionId = 0;
  private currentOptions: PlayOptions = {};
  private alternatives: VideoStream[] = [];
  private activeAlternativeIndex = 0;
  private activeAudioLabel = 'Varsayılan';
  private activeAvPlayAudioPos = 0;
  private currentAudioTrackIndex: number | undefined;
  private subtitles: SubtitleTrack[] = [];
  private activeSubtitleIndex = -1;
  private activeCues: SubtitleCue[] = [];
  private subtitleCache = new Map<string, SubtitleCue[]>();
  private subtitleTickTimer: number | null = null;
  private proxyFallbackTried = false;
  private touchHoldTimer: number | null = null;
  private touchScrubTimer: number | null = null;
  private gestureBadgeTimer: number | null = null;
  private touchHoldActive = false;
  private touchHoldDir: -1 | 0 | 1 = 0;
  private touchHoldSpeed = 2;
  private touchHoldPrevMuted = false;
  private touchHoldWasPlaying = false;
  private lastTouchGestureAt = 0;
  private webBrightness = 1;
  private onClose: () => void;
  private onProgressCallback?: (positionSec: number, durationSec: number) => void;
  private onEndedCallback?: () => void;

  constructor(container: HTMLElement, onClose: () => void) {
    this.container = container;
    this.onClose = onClose;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
  }

  private renderLiveChannelsMarkup(): string {
    const channels = this.currentOptions.liveChannels;
    if (!this.currentOptions.isLive || !channels || channels.length === 0) {
      return '';
    }
    const total = channels.length;
    const activeIdx =
      typeof this.currentOptions.activeChannelIndex === 'number' &&
      this.currentOptions.activeChannelIndex >= 0 &&
      this.currentOptions.activeChannelIndex < total
        ? this.currentOptions.activeChannelIndex
        : 0;

    // Dynamically adapt visible channel count to viewport height so list never overlaps OSD
    const vh = window.innerHeight || 1080;
    const radius = vh <= 430 ? 1 : vh <= 620 ? 2 : vh <= 820 ? 3 : 5;
    const maxVisible = radius * 2 + 1;
    const indices: number[] = [];
    if (total <= maxVisible) {
      for (let i = 0; i < total; i++) {
        indices.push(i);
      }
    } else {
      for (let offset = -radius; offset <= radius; offset++) {
        indices.push((activeIdx + offset + total) % total);
      }
    }

    const catTitle = this.currentOptions.liveCategoryName || 'Kanallar';
    const rowsHtml = indices
      .map((chIdx) => {
        const ch = channels[chIdx];
        const isActive = chIdx === activeIdx;
        const initials = (ch.title || 'TV')
          .replace(/[^0-9A-Za-zÇĞİÖŞÜçğıöşü\s]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0] || '')
          .join('')
          .toUpperCase() || 'TV';
        const logoHtml = ch.poster
          ? `<img class="player-live-ch-logo" src="${this.escapeHtml(ch.poster)}" alt="${this.escapeHtml(ch.title)}" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}" /><span class="player-live-ch-fallback" style="display:none">${this.escapeHtml(initials)}</span>`
          : `<span class="player-live-ch-fallback" style="display:flex">${this.escapeHtml(initials)}</span>`;
        return `
          <button type="button" class="player-live-ch-item${isActive ? ' active' : ''}" data-live-ch-idx="${chIdx}" tabindex="-1">
            <span class="player-live-ch-num">${chIdx + 1}</span>
            <span class="player-live-ch-logo-box">${logoHtml}</span>
            <span class="player-live-ch-name">${this.escapeHtml(ch.title)}</span>
          </button>
        `;
      })
      .join('');

    return `
      <div class="player-live-channels" id="player-live-channels">
        <div class="player-live-channels-header">${this.escapeHtml(catTitle)} (${activeIdx + 1}/${total})</div>
        <div class="player-live-channels-list">${rowsHtml}</div>
        <div class="player-live-channels-hint">CH▲ / CH▼ Kanal Değiştir</div>
      </div>
    `;
  }

  private renderLiveSourcesMarkup(): string {
    if (!this.currentOptions.isLive || this.alternatives.length <= 1) {
      return '';
    }
    const itemsHtml = this.alternatives
      .map((s, idx) => {
        const active = idx === this.activeAlternativeIndex ? ' active' : '';
        return `<button type="button" class="player-live-source-item${active}" data-live-src-idx="${idx}" tabindex="-1"><span class="player-live-source-num">${idx + 1}</span><span class="player-live-source-name">${this.escapeHtml(s.label)}</span></button>`;
      })
      .join('');
    return `
      <div class="player-live-sources" id="player-live-sources">
        <div class="player-live-sources-header">Yayın Kaynakları (${this.activeAlternativeIndex + 1}/${this.alternatives.length})</div>
        <div class="player-live-sources-list">${itemsHtml}</div>
        <div class="player-live-sources-hint">▲ / ▼ ile geçiş yapın</div>
      </div>
    `;
  }

  private renderRadioStageMarkup(title: string): string {
    if (!this.currentOptions.isRadio) return '';
    const poster = this.currentOptions.radioPoster || '';
    const initials = (title || 'FM')
      .replace(/[^0-9A-Za-zÇĞİÖŞÜçğıöşü\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || 'FM';
    const artHtml = poster
      ? `<img class="player-radio-logo" src="${this.escapeHtml(poster)}" alt="${this.escapeHtml(title)}" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}" /><div class="player-radio-fallback" style="display:none">${this.escapeHtml(initials)}</div>`
      : `<div class="player-radio-fallback" style="display:flex">${this.escapeHtml(initials)}</div>`;
    return `
      <div class="player-radio-stage">
        <div class="player-radio-card">
          <div class="player-radio-art">${artHtml}</div>
          <div class="player-radio-badge"><span class="tv-live-dot"></span>CANLI RADYO</div>
          <div class="player-radio-title">${this.escapeHtml(title)}</div>
          <div class="player-radio-bars" aria-hidden="true">
            <span></span><span></span><span></span><span></span><span></span>
          </div>
        </div>
      </div>
    `;
  }

  private renderOsdMarkup(title: string): string {
    const isLive = Boolean(this.currentOptions.isLive);
    const liveControlsHtml = `
      <div class="player-touch-controls" id="player-touch-controls">
        <div class="player-ctrl-side player-ctrl-side-left">
          ${
            this.alternatives.length > 1
              ? '<button type="button" class="player-ctrl-btn" data-action="audio" tabindex="-1">📡 Yayın</button>'
              : ''
          }
        </div>
        <div class="player-ctrl-center">
          ${
            this.currentOptions.onChannelStep
              ? '<button type="button" class="player-ctrl-btn" data-action="prev-ch" tabindex="-1">◀ Önceki</button>'
              : ''
          }
          <button type="button" class="player-ctrl-btn player-ctrl-primary" data-action="toggle" tabindex="-1"><span class="ctrl-label-full">⏯ Oynat / Duraklat</span><span class="ctrl-label-short">⏯</span></button>
          ${
            this.currentOptions.onChannelStep
              ? '<button type="button" class="player-ctrl-btn" data-action="next-ch" tabindex="-1">Sonraki ▶</button>'
              : ''
          }
        </div>
        <div class="player-ctrl-side player-ctrl-side-right"></div>
      </div>
    `;
    const vodControlsHtml = `
      <div class="player-touch-controls" id="player-touch-controls">
        <div class="player-ctrl-side player-ctrl-side-left">
          <button type="button" class="player-ctrl-btn" data-action="audio" tabindex="-1">🔊 Ses</button>
        </div>
        <div class="player-ctrl-center">
          <button type="button" class="player-ctrl-btn" data-action="rew" tabindex="-1">⏪ 10sn</button>
          <button type="button" class="player-ctrl-btn player-ctrl-primary" data-action="toggle" tabindex="-1"><span class="ctrl-label-full">⏯ Oynat / Duraklat</span><span class="ctrl-label-short">⏯</span></button>
          <button type="button" class="player-ctrl-btn" data-action="fwd" tabindex="-1">10sn ⏩</button>
        </div>
        <div class="player-ctrl-side player-ctrl-side-right">
          <button type="button" class="player-ctrl-btn" data-action="sub" tabindex="-1">💬 Altyazı</button>
        </div>
      </div>
    `;
    return `
      <div class="player-brightness-dimmer" id="player-brightness-dimmer"></div>
      ${this.renderRadioStageMarkup(title)}
      <div class="player-subtitle" id="player-subtitle"></div>
      <div class="player-gesture-badge" id="player-gesture-badge"></div>
      <button type="button" class="player-close-btn" id="player-close-btn" data-action="close" tabindex="-1">✕ Kapat</button>
      ${this.renderLiveChannelsMarkup()}
      ${this.renderLiveSourcesMarkup()}
      <div class="player-osd" id="player-osd">
        <div class="player-osd-row">
          <span class="player-osd-title">${this.escapeHtml(title)}</span>
          <span class="player-osd-status" id="player-osd-status"></span>
        </div>
        <div class="player-progress-track" id="player-progress-track">
          <div class="player-progress-bar">
            <div class="player-progress-fill" id="player-progress-fill"></div>
          </div>
        </div>
        ${isLive ? liveControlsHtml : vodControlsHtml}
        <div class="player-osd-hints" id="player-osd-hints"></div>
      </div>
    `;
  }

  private getNativeControls(): {
    getVolume?: () => number;
    setVolume?: (level: number) => number;
    getBrightness?: () => number;
    setBrightness?: (level: number) => number;
    resetBrightness?: () => void;
  } | null {
    try {
      const w = window as unknown as {
        AndroidWebFetch?: {
          getVolume?: () => number;
          setVolume?: (level: number) => number;
          getBrightness?: () => number;
          setBrightness?: (level: number) => number;
          resetBrightness?: () => void;
        };
      };
      return w.AndroidWebFetch || null;
    } catch {
      return null;
    }
  }

  private getCurrentVolumeLevel(): number {
    const native = this.getNativeControls();
    if (native && typeof native.getVolume === 'function') {
      try {
        const val = Number(native.getVolume());
        if (isFinite(val)) return Math.max(0, Math.min(1, val));
      } catch {
        // Fallback
      }
    }
    if (this.videoEl) {
      return this.videoEl.muted ? 0 : Math.max(0, Math.min(1, this.videoEl.volume));
    }
    return 1;
  }

  private setCurrentVolumeLevel(level: number): number {
    const clamped = Math.max(0, Math.min(1, level));
    const native = this.getNativeControls();
    if (native && typeof native.setVolume === 'function') {
      try {
        const actual = Number(native.setVolume(clamped));
        if (isFinite(actual)) return Math.max(0, Math.min(1, actual));
      } catch {
        // Fallback
      }
    }
    if (this.videoEl) {
      this.videoEl.muted = clamped <= 0.005;
      this.videoEl.volume = clamped;
    }
    return clamped;
  }

  private getCurrentBrightnessLevel(): number {
    const native = this.getNativeControls();
    if (native && typeof native.getBrightness === 'function') {
      try {
        const val = Number(native.getBrightness());
        if (isFinite(val)) return Math.max(0.02, Math.min(1, val));
      } catch {
        // Fallback
      }
    }
    return this.webBrightness;
  }

  private setCurrentBrightnessLevel(level: number): number {
    const clamped = Math.max(0.02, Math.min(1, level));
    const native = this.getNativeControls();
    if (native && typeof native.setBrightness === 'function') {
      try {
        const actual = Number(native.setBrightness(clamped));
        if (isFinite(actual)) return Math.max(0.02, Math.min(1, actual));
      } catch {
        // Fallback
      }
    }
    this.webBrightness = clamped;
    const dimmer = this.container.querySelector<HTMLElement>('#player-brightness-dimmer');
    if (dimmer) {
      dimmer.style.opacity = String(Math.max(0, Math.min(0.8, (1 - clamped) * 0.8)));
    }
    return clamped;
  }

  private resetScreenBrightness(): void {
    const native = this.getNativeControls();
    if (native && typeof native.resetBrightness === 'function') {
      try {
        native.resetBrightness();
      } catch {
        // Ignore
      }
    }
    this.webBrightness = 1;
  }

  private showGestureBadge(text: string, autoHideMs = 0): void {
    const badge = this.container.querySelector<HTMLElement>('#player-gesture-badge');
    if (!badge) return;
    badge.textContent = text;
    badge.classList.add('visible');
    if (this.gestureBadgeTimer !== null) {
      window.clearTimeout(this.gestureBadgeTimer);
      this.gestureBadgeTimer = null;
    }
    if (autoHideMs > 0) {
      this.gestureBadgeTimer = window.setTimeout(() => {
        badge.classList.remove('visible');
        this.gestureBadgeTimer = null;
      }, autoHideMs);
    }
  }

  private hideGestureBadge(): void {
    if (this.gestureBadgeTimer !== null) {
      window.clearTimeout(this.gestureBadgeTimer);
      this.gestureBadgeTimer = null;
    }
    const badge = this.container.querySelector<HTMLElement>('#player-gesture-badge');
    if (badge) badge.classList.remove('visible');
  }

  private clearTouchHold(restorePlayback = true): void {
    if (this.touchHoldTimer !== null) {
      window.clearTimeout(this.touchHoldTimer);
      this.touchHoldTimer = null;
    }
    if (this.touchScrubTimer !== null) {
      window.clearInterval(this.touchScrubTimer);
      this.touchScrubTimer = null;
    }
    if (!this.touchHoldActive) {
      this.touchHoldDir = 0;
      this.touchHoldSpeed = 2;
      return;
    }
    this.touchHoldActive = false;
    this.touchHoldDir = 0;
    this.touchHoldSpeed = 2;
    this.hideGestureBadge();

    if (restorePlayback && this.videoEl) {
      try {
        this.videoEl.playbackRate = 1;
      } catch {
        // Ignore
      }
      this.videoEl.muted = this.touchHoldPrevMuted;
      if (this.touchHoldWasPlaying && this.videoEl.paused) {
        this.videoEl.play().catch(() => {});
      }
      this.persistProgress();
      this.refreshOsdProgress();
    }
  }

  private applyTouchHoldSpeed(dir: -1 | 1, speed: number): void {
    const clamped = Math.min(10, Math.max(2, Math.round(speed)));
    this.touchHoldSpeed = clamped;
    this.showGestureBadge(dir > 0 ? `⏩ ${clamped}x` : `⏪ ${clamped}x`, 0);

    const video = this.videoEl;
    if (!video) return;

    if (dir > 0 && clamped <= 4) {
      if (this.touchScrubTimer !== null) {
        window.clearInterval(this.touchScrubTimer);
        this.touchScrubTimer = null;
      }
      video.muted = this.touchHoldPrevMuted;
      if (video.paused) {
        video.play().catch(() => {});
      }
      try {
        video.playbackRate = clamped;
      } catch {
        // Fallback to scrub interval if playbackRate is unsupported
      }
      this.refreshOsdProgress();
      return;
    }

    // For fast-forward 5x..10x or any rewind (-2x..-10x), scrub smoothly on interval
    try {
      video.playbackRate = 1;
    } catch {
      // Ignore
    }
    video.muted = true;
    if (this.touchScrubTimer === null) {
      this.touchScrubTimer = window.setInterval(() => {
        if (!this.videoEl || !this.touchHoldActive || this.touchHoldDir === 0) return;
        const stepSec = this.touchHoldSpeed * 0.2;
        if (this.touchHoldDir > 0) {
          const maxDur = isFinite(this.videoEl.duration) ? this.videoEl.duration : Infinity;
          this.videoEl.currentTime = Math.min(maxDur, this.videoEl.currentTime + stepSec);
        } else {
          this.videoEl.currentTime = Math.max(0, this.videoEl.currentTime - stepSec);
        }
        this.refreshOsdProgress();
      }, 200);
    }
  }

  private bindTouchControls(): void {
    const wrapper = this.container.querySelector<HTMLElement>('.player-wrapper');
    const osd = this.container.querySelector<HTMLElement>('#player-osd');
    const closeBtn = this.container.querySelector<HTMLButtonElement>('#player-close-btn');
    const liveChannelsEl = this.container.querySelector<HTMLElement>('#player-live-channels');
    const liveSourcesEl = this.container.querySelector<HTMLElement>('#player-live-sources');
    const track = this.container.querySelector<HTMLElement>('#player-progress-track');
    const controls = this.container.querySelector<HTMLElement>('#player-touch-controls');

    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close();
      });
    }

    if (liveChannelsEl) {
      liveChannelsEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const chBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-live-ch-idx]');
        if (!chBtn) return;
        const idx = Number(chBtn.dataset.liveChIdx);
        if (isFinite(idx) && idx >= 0 && this.currentOptions.onSelectChannel) {
          this.currentOptions.onSelectChannel(idx);
        }
      });
    }

    if (liveSourcesEl) {
      liveSourcesEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const itemBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-live-src-idx]');
        if (!itemBtn) return;
        const idx = Number(itemBtn.dataset.liveSrcIdx);
        if (isFinite(idx) && idx >= 0 && idx < this.alternatives.length && idx !== this.activeAlternativeIndex) {
          this.switchLiveStreamIndex(idx);
        }
      });
    }

    if (wrapper && osd) {
      // Desktop / non-touch click toggles OSD
      wrapper.addEventListener('click', (e) => {
        if (Date.now() - this.lastTouchGestureAt < 500) return;
        const target = e.target as HTMLElement | null;
        if (target && target.closest('#player-osd, #player-close-btn, #player-live-sources, #player-live-channels')) return;
        if (osd.classList.contains('visible')) {
          osd.classList.remove('visible');
          closeBtn?.classList.remove('visible');
          liveSourcesEl?.classList.remove('visible');
          liveChannelsEl?.classList.remove('visible');
        } else {
          const paused = this.videoEl ? this.videoEl.paused : false;
          this.showOsd(paused ? 'Duraklatıldı' : 'Oynatılıyor', paused ? 0 : 3500);
        }
      });

      // Touch gestures:
      // - Tap left (<25%): rewind 10s
      // - Tap center (25%..75%): play/pause
      // - Tap right (>75%): forward 10s
      // - Hold right (>75%) & slide right: 2x..10x fast-forward
      // - Hold left (<25%) & slide left: 2x..10x fast-rewind
      // - Vertical drag on right half (>=50%): volume up/down
      // - Vertical drag on left half (<50%): brightness up/down
      let activeTouchId: number | null = null;
      let startX = 0;
      let startY = 0;
      let startRatio = 0.5;
      let movedTooFarForTap = false;
      let startedInUi = false;
      let verticalMode: 'none' | 'volume' | 'brightness' = 'none';
      let verticalBaseVal = 0.5;

      const getZone = (clientX: number, rect: DOMRect): -1 | 0 | 1 => {
        if (rect.width <= 0) return 0;
        const ratio = (clientX - rect.left) / rect.width;
        if (ratio < 0.25) return -1;
        if (ratio > 0.75) return 1;
        return 0;
      };

      const startVerticalGesture = (mode: 'volume' | 'brightness') => {
        if (this.touchHoldTimer !== null) {
          window.clearTimeout(this.touchHoldTimer);
          this.touchHoldTimer = null;
        }
        if (this.touchHoldActive) {
          this.clearTouchHold(true);
        }
        verticalMode = mode;
        verticalBaseVal =
          mode === 'volume' ? this.getCurrentVolumeLevel() : this.getCurrentBrightnessLevel();
      };

      wrapper.addEventListener(
        'touchstart',
        (e) => {
          const target = e.target as HTMLElement | null;
          if (target && target.closest('#player-osd, #player-close-btn, #player-live-sources, #player-live-channels')) {
            startedInUi = true;
            return;
          }
          if (e.touches.length !== 1) {
            this.clearTouchHold(true);
            verticalMode = 'none';
            activeTouchId = null;
            return;
          }
          startedInUi = false;
          verticalMode = 'none';
          const touch = e.touches[0];
          activeTouchId = touch.identifier;
          startX = touch.clientX;
          startY = touch.clientY;
          movedTooFarForTap = false;
          this.clearTouchHold(false);

          const rect = wrapper.getBoundingClientRect();
          startRatio = rect.width > 0 ? (startX - rect.left) / rect.width : 0.5;
          const zone = getZone(startX, rect);
          if (zone !== 0 && this.videoEl) {
            this.touchHoldTimer = window.setTimeout(() => {
              this.touchHoldTimer = null;
              if (activeTouchId === null || verticalMode !== 'none' || !this.videoEl) return;
              this.touchHoldActive = true;
              this.touchHoldDir = zone;
              this.touchHoldPrevMuted = this.videoEl.muted;
              this.touchHoldWasPlaying = !this.videoEl.paused;
              this.applyTouchHoldSpeed(zone, 2);
            }, 260);
          }
        },
        { passive: true }
      );

      wrapper.addEventListener(
        'touchmove',
        (e) => {
          if (startedInUi || activeTouchId === null) return;
          let touch: Touch | null = null;
          for (let i = 0; i < e.touches.length; i++) {
            if (e.touches[i].identifier === activeTouchId) {
              touch = e.touches[i];
              break;
            }
          }
          if (!touch) return;

          const dx = touch.clientX - startX;
          const dy = touch.clientY - startY;
          if (Math.abs(dx) > 16 || Math.abs(dy) > 16) {
            movedTooFarForTap = true;
          }

          const rect = wrapper.getBoundingClientRect();

          // Switch into vertical volume/brightness drag if sliding vertically
          if (verticalMode === 'none') {
            const isVerticalPending =
              !this.touchHoldActive && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.2;
            const isVerticalFromHold =
              this.touchHoldActive &&
              Math.abs(dy) > 24 &&
              Math.abs(dy) > Math.abs(dx) * 1.6 &&
              Math.abs(dx) < 22;
            if (isVerticalPending || isVerticalFromHold) {
              startVerticalGesture(startRatio >= 0.5 ? 'volume' : 'brightness');
            }
          }

          if (verticalMode !== 'none') {
            if (e.cancelable) e.preventDefault();
            const rangePx = Math.max(160, rect.height * 0.55);
            const nextVal = Math.max(0, Math.min(1, verticalBaseVal + -dy / rangePx));
            if (verticalMode === 'volume') {
              const applied = this.setCurrentVolumeLevel(nextVal);
              const pct = Math.round(applied * 100);
              this.showGestureBadge(pct <= 0 ? '🔇 Ses: %0' : `🔊 Ses: %${pct}`, 0);
            } else {
              const applied = this.setCurrentBrightnessLevel(nextVal);
              const pct = Math.round(applied * 100);
              this.showGestureBadge(`☀️ Parlaklık: %${pct}`, 0);
            }
            return;
          }

          if (this.touchHoldActive && this.touchHoldDir !== 0) {
            if (e.cancelable) e.preventDefault();
            const slidePx = this.touchHoldDir > 0 ? Math.max(0, dx) : Math.max(0, -dx);
            const availableSpan =
              this.touchHoldDir > 0 ? rect.right - startX : startX - rect.left;
            const maxTravel = Math.max(70, Math.min(180, availableSpan * 0.9));
            const ratio = Math.min(1, slidePx / maxTravel);
            const speed = 2 + Math.round(ratio * 8);
            if (speed !== this.touchHoldSpeed) {
              this.applyTouchHoldSpeed(this.touchHoldDir, speed);
            }
          }
        },
        { passive: false }
      );

      const handleTouchEnd = (e: TouchEvent) => {
        if (startedInUi) {
          startedInUi = false;
          return;
        }
        if (activeTouchId === null) return;
        let endedTouch: Touch | null = null;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === activeTouchId) {
            endedTouch = e.changedTouches[i];
            break;
          }
        }
        if (!endedTouch) return;

        activeTouchId = null;
        this.lastTouchGestureAt = Date.now();

        if (verticalMode !== 'none') {
          verticalMode = 'none';
          const badge = this.container.querySelector<HTMLElement>('#player-gesture-badge');
          if (badge && badge.textContent) {
            this.showGestureBadge(badge.textContent, 700);
          }
          return;
        }

        if (this.touchHoldActive) {
          this.clearTouchHold(true);
          return;
        }

        if (this.touchHoldTimer !== null) {
          window.clearTimeout(this.touchHoldTimer);
          this.touchHoldTimer = null;
        }

        if (movedTooFarForTap) return;

        const rect = wrapper.getBoundingClientRect();
        const zone = getZone(endedTouch.clientX, rect);
        if (zone === 0) {
          this.togglePlayPause();
        } else if (zone < 0) {
          this.applySeek(-1);
          this.showGestureBadge('⏪ -10sn', 900);
        } else {
          this.applySeek(1);
          this.showGestureBadge('⏩ +10sn', 900);
        }
      };

      wrapper.addEventListener('touchend', handleTouchEnd, { passive: true });
      wrapper.addEventListener(
        'touchcancel',
        () => {
          activeTouchId = null;
          startedInUi = false;
          verticalMode = 'none';
          this.clearTouchHold(true);
          this.hideGestureBadge();
        },
        { passive: true }
      );
    }

    if (track) {
      let draggingTrack = false;
      let trackTouchId: number | null = null;

      const seekTrackAt = (clientX: number, finalize: boolean) => {
        if (!this.videoEl || !isFinite(this.videoEl.duration) || this.videoEl.duration <= 0) return;
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        const targetSec = Math.floor(ratio * this.videoEl.duration);
        const fillEl = this.container.querySelector<HTMLElement>('#player-progress-fill');
        if (fillEl) {
          fillEl.style.width = `${(ratio * 100).toFixed(1)}%`;
        }
        this.videoEl.currentTime = targetSec;
        const holdMs = finalize ? (this.videoEl.paused ? 0 : 3000) : 0;
        this.showOsd(`${formatTime(targetSec)}`, holdMs);
        if (finalize) {
          this.persistProgress();
        }
      };

      track.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - this.lastTouchGestureAt < 400) return;
        seekTrackAt(e.clientX, true);
      });

      track.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        draggingTrack = true;
        track.classList.add('dragging');
        seekTrackAt(e.clientX, false);

        const onMouseMove = (ev: MouseEvent) => {
          if (!draggingTrack) return;
          seekTrackAt(ev.clientX, false);
        };
        const onMouseUp = (ev: MouseEvent) => {
          window.removeEventListener('mousemove', onMouseMove);
          window.removeEventListener('mouseup', onMouseUp);
          if (!draggingTrack) return;
          draggingTrack = false;
          track.classList.remove('dragging');
          seekTrackAt(ev.clientX, true);
        };
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
      });

      track.addEventListener(
        'touchstart',
        (e) => {
          e.stopPropagation();
          if (e.touches.length !== 1) return;
          const t = e.touches[0];
          trackTouchId = t.identifier;
          draggingTrack = true;
          track.classList.add('dragging');
          seekTrackAt(t.clientX, false);
        },
        { passive: true }
      );

      track.addEventListener(
        'touchmove',
        (e) => {
          e.stopPropagation();
          if (!draggingTrack || trackTouchId === null) return;
          if (e.cancelable) e.preventDefault();
          for (let i = 0; i < e.touches.length; i++) {
            if (e.touches[i].identifier === trackTouchId) {
              seekTrackAt(e.touches[i].clientX, false);
              break;
            }
          }
        },
        { passive: false }
      );

      const endTrackTouch = (e: TouchEvent) => {
        e.stopPropagation();
        if (!draggingTrack || trackTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === trackTouchId) {
            draggingTrack = false;
            trackTouchId = null;
            track.classList.remove('dragging');
            this.lastTouchGestureAt = Date.now();
            seekTrackAt(e.changedTouches[i].clientX, true);
            break;
          }
        }
      };

      track.addEventListener('touchend', endTrackTouch, { passive: true });
      track.addEventListener(
        'touchcancel',
        (e) => {
          e.stopPropagation();
          draggingTrack = false;
          trackTouchId = null;
          track.classList.remove('dragging');
        },
        { passive: true }
      );
    }

    if (controls) {
      controls.addEventListener('click', (e) => {
        e.stopPropagation();
        const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'close') {
          this.close();
        } else if (action === 'prev-ch') {
          this.currentOptions.onChannelStep?.(-1);
        } else if (action === 'next-ch') {
          this.currentOptions.onChannelStep?.(1);
        } else if (action === 'rew') {
          this.applySeek(-1);
        } else if (action === 'fwd') {
          this.applySeek(1);
        } else if (action === 'toggle') {
          this.togglePlayPause();
        } else if (action === 'audio') {
          if (this.currentOptions.isLive) {
            this.handleLiveSourceStep(1);
          } else {
            this.handleAudioOrLangSwitch();
          }
        } else if (action === 'sub') {
          this.handleSubtitleSwitch();
        }
      });
    }
  }

  private togglePlayPause(): void {
    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (!avplay) return;
      if (avplay.getState() === 'PLAYING') {
        avplay.pause();
        this.showOsd('Duraklatıldı', 0);
      } else {
        avplay.play();
        this.showOsd('Oynatılıyor', 2500);
      }
      return;
    }
    if (!this.videoEl) return;
    if (this.videoEl.paused) {
      this.videoEl.play().catch(() => {});
      this.showOsd('Oynatılıyor', 2500);
    } else {
      this.videoEl.pause();
      this.showOsd('Duraklatıldı', 0);
    }
  }

  public showLoading(
    title: string,
    message = 'Yayın hazırlanıyor...',
    options: Pick<
      PlayOptions,
      | 'isLive'
      | 'isRadio'
      | 'radioPoster'
      | 'onChannelStep'
      | 'liveChannels'
      | 'activeChannelIndex'
      | 'liveCategoryName'
      | 'onSelectChannel'
    > = {}
  ): void {
    this.playSessionId += 1;
    this.destroyMedia();
    this.currentTitle = title;
    this.currentOptions = { ...options };
    this.currentMediaId = '';
    this.alternatives = [];
    this.activeAlternativeIndex = 0;
    this.subtitles = [];
    this.activeCues = [];
    this.liveDvrBehindSec = 0;
    this.container.classList.remove('hidden');
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.container.innerHTML = `
      <div class="player-wrapper">
        ${this.renderOsdMarkup(title)}
      </div>
    `;
    this.bindTouchControls();
    this.showOsd(message, 0);
  }

  public showStatus(message: string, durationMs = 3000): void {
    this.showOsd(message, durationMs);
  }

  public play(title: string, stream: VideoStream, options: PlayOptions = {}): void {
    this.playSessionId += 1;
    const sessionId = this.playSessionId;
    this.destroyMedia();
    this.proxyFallbackTried = false;
    this.currentTitle = title;
    this.currentOptions = options;
    this.currentMediaId = options.mediaId || '';
    this.alternatives = options.alternatives && options.alternatives.length > 0 ? options.alternatives : [stream];
    this.activeAlternativeIndex =
      typeof options.activeStreamIndex === 'number' &&
      options.activeStreamIndex >= 0 &&
      options.activeStreamIndex < this.alternatives.length
        ? options.activeStreamIndex
        : 0;
    this.activeAudioLabel = stream.label || 'Varsayılan';
    this.activeAvPlayAudioPos = 0;
    this.currentAudioTrackIndex = options.initialPreference?.audioTrackIndex;
    this.subtitles = stream.subtitles || [];
    this.activeCues = [];

    const isDubStream =
      stream.label.toLowerCase().includes('dublaj') && !stream.label.toLowerCase().includes('altyaz');
    const trIdx = this.subtitles.findIndex((s) => /türkçe|turkce|\btr\b/i.test(s.label));
    const defaultSubIndex = this.subtitles.length > 0 && !isDubStream ? (trIdx >= 0 ? trIdx : 0) : -1;

    const prefSub = options.initialPreference?.subtitleLabel;
    if (this.subtitles.length > 0 && prefSub) {
      if (prefSub === 'off') {
        this.activeSubtitleIndex = -1;
      } else {
        const lowerPref = prefSub.toLowerCase();
        let matchedIdx = this.subtitles.findIndex((s) => s.label.toLowerCase() === lowerPref);
        if (matchedIdx < 0 && /türkçe|turkce|\btr\b/i.test(prefSub)) {
          matchedIdx = trIdx;
        } else if (matchedIdx < 0 && /english|ingilizce|\ben\b/i.test(prefSub)) {
          matchedIdx = this.subtitles.findIndex((s) => /english|ingilizce|\ben\b/i.test(s.label));
        }
        this.activeSubtitleIndex = matchedIdx >= 0 ? matchedIdx : defaultSubIndex;
      }
    } else {
      this.activeSubtitleIndex = defaultSubIndex;
    }

    this.onProgressCallback = options.onProgress;
    this.onEndedCallback = options.onEnded;
    const saved = !options.isLive && this.currentMediaId ? loadWatchProgress(this.currentMediaId) : null;
    this.resumePositionSec = options.isLive
      ? 0
      : options.startPositionSec && options.startPositionSec >= 10
        ? options.startPositionSec
        : saved && saved.positionSec >= 10
          ? saved.positionSec
          : 0;
    this.resumeApplied = false;
    this.avPlayCurrentMs = 0;
    this.liveDvrBehindSec = 0;
    this.container.classList.remove('hidden');
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    this.progressSaveTimer = window.setInterval(() => {
      this.persistProgress();
    }, 5000);
    this.subtitleTickTimer = window.setInterval(() => {
      this.refreshSubtitleOverlay();
    }, 250);

    if (this.activeSubtitleIndex >= 0) {
      void this.loadSubtitleTrack(this.activeSubtitleIndex, sessionId);
    }

    const referer = options.referer;
    if (stream.type === 'iframe') {
      const proxyOrigin = getProxyOrigin();
      const iframeSrc =
        proxyOrigin !== null && referer
          ? `${proxyOrigin}/__proxy?url=${encodeURIComponent(stream.url)}&referer=${encodeURIComponent(referer)}&base=1`
          : stream.url;
      this.container.innerHTML = `
        <div class="player-wrapper">
          <iframe class="player-iframe" src="${this.escapeHtml(iframeSrc)}" allowfullscreen allow="autoplay; fullscreen"></iframe>
          ${this.renderOsdMarkup(title)}
        </div>
      `;
      this.bindTouchControls();
      this.showOsd('Yükleniyor...');
      return;
    }

    const resolvedStream = this.withProxyIfNeeded(stream, referer);
    const avplay = !import.meta.env.DEV && !options.isRadio ? getAvPlay() : null;
    const isDirectHls = resolvedStream.url === stream.url && resolvedStream.type === 'hls';

    if (!import.meta.env.DEV && isDirectHls) {
      this.container.innerHTML = `
        <div class="player-wrapper">
          ${this.renderOsdMarkup(title)}
        </div>
      `;
      this.bindTouchControls();
      this.showOsd('Yayın hazırlanıyor...', 5000);

      void this.resolveCompatibleHlsUrl(resolvedStream.url).then((compatibleUrl) => {
        if (sessionId !== this.playSessionId) return;
        const playStream =
          compatibleUrl !== resolvedStream.url ? { ...resolvedStream, url: compatibleUrl } : resolvedStream;
        const streamReferer = this.inferStreamReferer(stream.url, referer);

        if (avplay) {
          this.playWithAvPlay(avplay, title, playStream, streamReferer);
          return;
        }
        this.playWithHtml5(title, playStream);
      });
      return;
    }

    if (avplay && resolvedStream.type === 'hls') {
      this.playWithAvPlay(avplay, title, resolvedStream, referer);
      return;
    }

    this.playWithHtml5(title, resolvedStream);
  }

  private inferStreamReferer(streamUrl: string, fallbackReferer?: string): string | undefined {
    if (streamUrl.includes('rapidvid') || streamUrl.includes('cdnimg')) {
      return 'https://rapidvid.org/';
    }
    if (streamUrl.includes('molystream')) {
      return 'https://dbx.molystream.org/';
    }
    if (streamUrl.includes('vidpapi') || streamUrl.includes('moliy')) {
      return 'https://vidpapi.xyz/';
    }
    return fallbackReferer;
  }

  private async resolveCompatibleHlsUrl(masterUrl: string): Promise<string> {
    try {
      const text = Capacitor.isNativePlatform()
        ? await fetchText(masterUrl)
        : await new Promise<string>((resolve, reject) => {
            let done = false;
            const timer = window.setTimeout(() => {
              if (!done) {
                done = true;
                reject(new Error('timeout'));
              }
            }, 2000);
            fetch(masterUrl)
              .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
              .then((body) => {
                if (!done) {
                  done = true;
                  window.clearTimeout(timer);
                  resolve(body);
                }
              })
              .catch((e) => {
                if (!done) {
                  done = true;
                  window.clearTimeout(timer);
                  reject(e);
                }
              });
          });

      if (!text.trimStart().startsWith('#EXTM3U') || !/\bav01\./i.test(text)) {
        return masterUrl;
      }

      const lines = text.split(/\r?\n/);
      const variants: { uri: string; bandwidth: number; hasAudioRef: boolean }[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
        let uri = '';
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j].trim();
          if (!next) continue;
          if (!next.startsWith('#')) {
            uri = next;
            break;
          }
        }
        if (!uri || /\bav01\./i.test(line)) continue;
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
        variants.push({
          uri,
          bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
          hasAudioRef: /AUDIO="/i.test(line),
        });
      }

      if (variants.length === 0) return masterUrl;
      const muxed = variants.filter((v) => !v.hasAudioRef);
      const pool = muxed.length > 0 ? muxed : variants;
      pool.sort((a, b) => b.bandwidth - a.bandwidth);
      return new URL(pool[0].uri, masterUrl).toString();
    } catch {
      return masterUrl;
    }
  }

  private withProxyIfNeeded(stream: VideoStream, referer?: string): VideoStream {
    const proxyOrigin = getProxyOrigin();
    if (proxyOrigin === null || stream.type !== 'hls') {
      return stream;
    }
    const needsProxy =
      import.meta.env.DEV ||
      stream.url.includes('molystream') ||
      stream.url.includes('rapidvid') ||
      stream.url.includes('vidpapi') ||
      stream.url.includes('moliy');
    if (!needsProxy) {
      return stream;
    }
    const ref = this.inferStreamReferer(stream.url, referer) || '';
    const refParam = ref ? `&referer=${encodeURIComponent(ref)}` : '';
    return {
      ...stream,
      url: `${proxyOrigin}/__hls?url=${encodeURIComponent(stream.url)}${refParam}`,
      subtitles: (stream.subtitles || []).map((sub) => ({
        ...sub,
        url: `${proxyOrigin}/__hls?url=${encodeURIComponent(sub.url)}`,
      })),
    };
  }

  private playWithAvPlay(
    avplay: AvPlayApi,
    title: string,
    stream: VideoStream,
    referer?: string
  ): void {
    this.usingAvPlay = true;
    document.body.classList.add('avplay-active');

    this.container.innerHTML = `
      <div class="player-wrapper">
        <object id="av-player" type="application/avplayer" class="avplayer-object"></object>
        ${this.renderOsdMarkup(title)}
      </div>
    `;
    this.showOsd('Bağlanıyor...', 4000);

    try {
      avplay.open(stream.url);
      avplay.setDisplayRect(0, 0, 1920, 1080);
      avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');

      try {
        avplay.setStreamingProperty(
          'USER_AGENT',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        );
        const ref = this.inferStreamReferer(stream.url, referer);
        if (ref) {
          avplay.setStreamingProperty('HTTP_HEADER', `Referer: ${ref}\r\n`);
        }
      } catch {
        // Optional streaming properties
      }

      avplay.setListener({
        onbufferingstart: () => {
          this.showOsd('Tamponlanıyor...', 3000);
        },
        onbufferingcomplete: () => {
          this.showOsd('Oynatılıyor', 2500);
        },
        oncurrentplaytime: (ms: number) => {
          this.avPlayCurrentMs = ms;
        },
        onerror: (err) => {
          this.stopAvPlayOnly();
          this.showOsd(`AVPlay hatası (${String(err)}), HTML5 deneniyor...`, 3000);
          this.playWithHtml5(title, stream);
        },
        onstreamcompleted: () => {
          this.handleStreamCompleted();
        },
      });

      avplay.prepareAsync(
        () => {
          if (!this.usingAvPlay) return;
          this.applySavedAvPlayAudioTrack(avplay);
          if (this.resumePositionSec > 0 && !this.resumeApplied) {
            this.resumeApplied = true;
            try {
              avplay.seekTo(
                this.resumePositionSec * 1000,
                () => {
                  avplay.play();
                  this.showOsd(`Kaldığı yerden (${formatTime(this.resumePositionSec)})`, 3500);
                },
                () => {
                  avplay.play();
                  this.showOsd('Oynatılıyor', 3000);
                }
              );
              return;
            } catch {
              // Fallback to normal play
            }
          }
          avplay.play();
          this.showOsd('Oynatılıyor', 3000);
        },
        () => {
          this.stopAvPlayOnly();
          this.playWithHtml5(title, stream);
        }
      );
    } catch {
      this.stopAvPlayOnly();
      this.playWithHtml5(title, stream);
    }
  }

  private playWithHtml5(title: string, stream: VideoStream): void {
    this.usingAvPlay = false;
    document.body.classList.remove('avplay-active');

    this.container.innerHTML = `
      <div class="player-wrapper">
        <video id="tv-video" class="player-video awaiting-frame" autoplay playsinline></video>
        <div id="player-video-curtain" class="player-video-curtain"></div>
        ${this.renderOsdMarkup(title)}
      </div>
    `;
    this.bindTouchControls();

    const video = this.container.querySelector('#tv-video') as HTMLVideoElement;
    const curtain = this.container.querySelector('#player-video-curtain') as HTMLElement | null;
    this.videoEl = video;

    let frameRevealed = false;
    let revealScheduled = false;
    const revealVideoFrame = () => {
      if (frameRevealed || revealScheduled || this.videoEl !== video) return;
      if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0 || video.seeking) return;
      revealScheduled = true;
      const finishReveal = () => {
        window.setTimeout(() => {
          if (this.videoEl !== video) return;
          frameRevealed = true;
          video.classList.remove('awaiting-frame');
          if (curtain) curtain.classList.add('hidden');
        }, 120);
      };
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => window.requestAnimationFrame(finishReveal));
      } else {
        finishReveal();
      }
    };

    if (stream.type === 'hls' && Hls.isSupported()) {
      this.hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        enableWebVTT: false,
      });
      this.hls.subtitleDisplay = false;
      this.hls.subtitleTrack = -1;
      this.hls.loadSource(stream.url);
      this.hls.attachMedia(video);
      this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (this.hls) {
          this.hls.subtitleDisplay = false;
          this.hls.subtitleTrack = -1;
        }
        this.disableNativeTextTracks(video);
        this.applySavedHlsAudioTrack();
        video.play().catch(() => {});
      });
      this.hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
        if (this.hls) {
          this.hls.subtitleDisplay = false;
          this.hls.subtitleTrack = -1;
        }
        this.disableNativeTextTracks(video);
      });
      this.hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          const proxyOrigin = getProxyOrigin();
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            !this.proxyFallbackTried &&
            proxyOrigin &&
            stream.url.indexOf('/__hls') === -1
          ) {
            this.proxyFallbackTried = true;
            const ref = this.inferStreamReferer(stream.url, this.currentOptions.referer) || '';
            const refParam = ref ? `&referer=${encodeURIComponent(ref)}` : '';
            const proxiedUrl = `${proxyOrigin}/__hls?url=${encodeURIComponent(stream.url)}${refParam}`;
            this.showOsd('Proxy ile yeniden bağlanıyor...', 3500);
            this.hls?.loadSource(proxiedUrl);
            return;
          }
          if (this.currentOptions.isLive && this.alternatives.length > 1) {
            const nextIdx = this.activeAlternativeIndex + 1;
            if (nextIdx < this.alternatives.length) {
              const nextStream = this.alternatives[nextIdx];
              this.showOsd(`Alternatif yayına geçiliyor: ${nextStream.label}`, 3500);
              this.play(this.currentTitle, nextStream, {
                ...this.currentOptions,
                activeStreamIndex: nextIdx,
              });
              return;
            }
          }
          this.showOsd(`Oynatma hatası: ${data.details || data.type}`, 5000);
        }
      });
    } else {
      video.src = stream.url;
      video.play().catch(() => {});
    }

    if (video.textTracks) {
      this.disableNativeTextTracks(video);
      try {
        video.textTracks.addEventListener('addtrack', () => {
          this.disableNativeTextTracks(video);
        });
      } catch {
        // Ignore on older browsers
      }
    }

    video.addEventListener('playing', () => {
      if (this.resumePositionSec > 0 && !this.resumeApplied) {
        this.resumeApplied = true;
        if (!isFinite(video.duration) || this.resumePositionSec < video.duration - 10) {
          video.currentTime = this.resumePositionSec;
          this.showOsd(`Kaldığı yerden (${formatTime(this.resumePositionSec)})`, 3500);
          return;
        }
      }
      this.showOsd('Oynatılıyor', 3000);
      revealVideoFrame();
    });
    video.addEventListener('timeupdate', () => {
      if (!video.paused && video.currentTime > 0.05) {
        revealVideoFrame();
      }
    });
    video.addEventListener('seeked', () => {
      if (!video.paused) {
        revealVideoFrame();
      }
    });
    video.addEventListener('loadedmetadata', () => {
      if (this.resumePositionSec > 0 && !this.resumeApplied) {
        this.resumeApplied = true;
        if (!isFinite(video.duration) || this.resumePositionSec < video.duration - 10) {
          video.currentTime = this.resumePositionSec;
          this.showOsd(`Kaldığı yerden (${formatTime(this.resumePositionSec)})`, 3500);
        }
      }
      this.refreshOsdProgress();
    });
    video.addEventListener('ended', () => {
      this.handleStreamCompleted();
    });
    video.addEventListener('error', () => {
      if (this.currentOptions.isLive && this.alternatives.length > 1) {
        const nextIdx = this.activeAlternativeIndex + 1;
        if (nextIdx < this.alternatives.length) {
          const nextStream = this.alternatives[nextIdx];
          this.showOsd(`Alternatif yayına geçiliyor: ${nextStream.label}`, 3500);
          this.play(this.currentTitle, nextStream, {
            ...this.currentOptions,
            activeStreamIndex: nextIdx,
          });
          return;
        }
      }
      this.showOsd(this.currentOptions.isRadio ? 'Radyo yayını açılamadı' : 'Video yüklenemedi', 5000);
    });
  }

  public close(): void {
    this.playSessionId += 1;
    this.destroyMedia();
    this.resetScreenBrightness();
    this.container.classList.add('hidden');
    this.container.innerHTML = '';
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.onClose();
  }

  private stopAvPlayOnly(): void {
    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      try {
        avplay?.stop();
        avplay?.close();
      } catch {
        // Ignore
      }
      this.usingAvPlay = false;
      document.body.classList.remove('avplay-active');
    }
  }

  private resetSeekHold(): void {
    this.seekHoldStart = 0;
    this.seekLastKeyAt = 0;
    this.seekLastJumpAt = 0;
    this.seekDirection = 0;
  }

  private handleStreamCompleted(): void {
    if (this.currentMediaId) {
      clearWatchProgress(this.currentMediaId);
    }
    const cb = this.onEndedCallback;
    this.onEndedCallback = undefined;
    this.currentMediaId = '';
    if (cb) {
      cb();
    } else {
      this.close();
    }
  }

  private persistProgress(): void {
    if (this.currentOptions.isLive || !this.currentMediaId || (!this.usingAvPlay && !this.videoEl)) return;
    const { current, duration } = this.getPlaybackTimes();
    if (current >= 10) {
      saveWatchProgress(this.currentMediaId, current, duration);
      if (this.onProgressCallback) {
        this.onProgressCallback(current, duration);
      }
    }
  }

  private destroyMedia(): void {
    this.clearTouchHold(false);
    this.hideGestureBadge();
    this.persistProgress();
    this.resetSeekHold();
    if (this.progressSaveTimer !== null) {
      window.clearInterval(this.progressSaveTimer);
      this.progressSaveTimer = null;
    }
    if (this.subtitleTickTimer !== null) {
      window.clearInterval(this.subtitleTickTimer);
      this.subtitleTickTimer = null;
    }
    if (this.osdTimer !== null) {
      window.clearTimeout(this.osdTimer);
      this.osdTimer = null;
    }
    if (this.osdTickTimer !== null) {
      window.clearInterval(this.osdTickTimer);
      this.osdTickTimer = null;
    }
    this.stopAvPlayOnly();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.removeAttribute('src');
      this.videoEl.load();
      this.videoEl = null;
    }
  }

  private getPlaybackTimes(): { current: number; duration: number } {
    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (!avplay) return { current: 0, duration: 0 };
      try {
        const cur = (avplay.getCurrentTime() || this.avPlayCurrentMs || 0) / 1000;
        const dur = (avplay.getDuration() || 0) / 1000;
        return { current: cur, duration: dur };
      } catch {
        return { current: this.avPlayCurrentMs / 1000, duration: 0 };
      }
    }
    if (this.videoEl) {
      return {
        current: this.videoEl.currentTime || 0,
        duration: isFinite(this.videoEl.duration) ? this.videoEl.duration : 0,
      };
    }
    return { current: 0, duration: 0 };
  }

  private getLiveDvrProgress(): { behindSec: number; pct: number } {
    if (this.usingAvPlay) {
      if (this.liveDvrBehindSec >= 5) {
        const refWindow = Math.max(600, this.liveDvrBehindSec * 1.4);
        const pct = Math.min(96, Math.max(4, ((refWindow - this.liveDvrBehindSec) / refWindow) * 100));
        return { behindSec: this.liveDvrBehindSec, pct };
      }
      return { behindSec: 0, pct: 100 };
    }
    if (this.videoEl) {
      try {
        const seekable = this.videoEl.seekable;
        if (seekable && seekable.length > 0) {
          const rangeStart = seekable.start(0);
          const rangeEnd = seekable.end(seekable.length - 1);
          const span = rangeEnd - rangeStart;
          if (isFinite(rangeStart) && isFinite(rangeEnd) && span >= 12) {
            const behindSec = Math.max(0, rangeEnd - this.videoEl.currentTime);
            if (behindSec >= 6) {
              const pct = Math.min(98, Math.max(2, ((this.videoEl.currentTime - rangeStart) / span) * 100));
              return { behindSec, pct };
            }
          }
        }
      } catch {
        // Ignore seekable read errors
      }
    }
    return { behindSec: 0, pct: 100 };
  }

  private refreshOsdProgress(): void {
    const statusEl = this.container.querySelector('#player-osd-status');
    const fillEl = this.container.querySelector<HTMLElement>('#player-progress-fill');
    if (this.currentOptions.isLive) {
      const { behindSec, pct } = this.getLiveDvrProgress();
      const prefix = this.currentLabelPrefix ? `${this.currentLabelPrefix} • ` : '';
      if (statusEl) {
        statusEl.textContent =
          behindSec >= 5
            ? `${prefix}-${formatTime(behindSec)} (Canlıdan geri)`
            : `${prefix}● CANLI YAYIN`;
      }
      if (fillEl) {
        fillEl.style.width = `${pct.toFixed(1)}%`;
      }
      return;
    }
    const { current, duration } = this.getPlaybackTimes();

    if (statusEl) {
      if (duration > 0) {
        statusEl.textContent = `${this.currentLabelPrefix} • ${formatTime(current)} / ${formatTime(duration)}`;
      } else if (current > 0) {
        statusEl.textContent = `${this.currentLabelPrefix} • ${formatTime(current)}`;
      } else {
        statusEl.textContent = this.currentLabelPrefix;
      }
    }
    if (fillEl) {
      const pct = duration > 0 ? Math.min(100, Math.max(0, (current / duration) * 100)) : 0;
      fillEl.style.width = `${pct.toFixed(1)}%`;
    }
  }

  private async loadSubtitleTrack(index: number, sessionId = this.playSessionId): Promise<void> {
    if (index < 0 || index >= this.subtitles.length) {
      this.activeCues = [];
      this.refreshSubtitleOverlay();
      return;
    }

    const track = this.subtitles[index];
    const cached = this.subtitleCache.get(track.url);
    if (cached && cached.length > 0) {
      if (sessionId === this.playSessionId && this.activeSubtitleIndex === index) {
        this.activeCues = cached;
        this.refreshSubtitleOverlay();
      }
      return;
    }

    const tryFetchSimple = (url: string, timeoutMs = 20000): Promise<string> =>
      new Promise((resolve, reject) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('Altyazı zaman aşımı'));
          }
        }, timeoutMs);
        fetch(url)
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.text();
          })
          .then((txt) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(txt);
            }
          })
          .catch((e) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              reject(e);
            }
          });
      });

    const tryFetchSub = async (): Promise<string> => {
      if (import.meta.env.DEV) {
        const proxyOrigin = getProxyOrigin();
        const url = proxyOrigin !== null ? `${proxyOrigin}/__hls?url=${encodeURIComponent(track.url)}` : track.url;
        return tryFetchSimple(url);
      }
      try {
        return await tryFetchSimple(track.url);
      } catch {
        return fetchText(track.url);
      }
    };

    try {
      let raw = '';
      try {
        raw = await tryFetchSub();
      } catch {
        raw = await tryFetchSub();
      }
      const cues = parseSubtitleCues(raw);
      if (cues.length > 0) {
        this.subtitleCache.set(track.url, cues);
      }
      if (sessionId === this.playSessionId && this.activeSubtitleIndex === index) {
        this.activeCues = cues;
        this.refreshSubtitleOverlay();
      }
    } catch {
      if (sessionId === this.playSessionId && this.activeSubtitleIndex === index) {
        this.showOsd('Altyazı yüklenemedi', 2500);
      }
    }
  }

  private refreshSubtitleOverlay(): void {
    const subEl = this.container.querySelector('#player-subtitle');
    if (!subEl) return;
    if (this.activeSubtitleIndex < 0 || this.activeCues.length === 0) {
      subEl.classList.remove('visible');
      subEl.innerHTML = '';
      return;
    }

    const { current } = this.getPlaybackTimes();
    const activeLines: string[] = [];
    for (let i = 0; i < this.activeCues.length; i++) {
      const cue = this.activeCues[i];
      if (current >= cue.start && current <= cue.end) {
        activeLines.push(cue.text);
      }
    }
    const activeText = activeLines.join('\n');

    if (activeText) {
      subEl.innerHTML = `<span class="player-subtitle-box">${this.escapeHtml(activeText)}</span>`;
      subEl.classList.add('visible');
    } else {
      subEl.classList.remove('visible');
      subEl.innerHTML = '';
    }
  }

  private refreshOsdHints(): void {
    const hintsEl = this.container.querySelector('#player-osd-hints');
    if (!hintsEl) return;
    if (this.currentOptions.isLive) {
      const chHint = this.currentOptions.onChannelStep ? '<span>CH▲/▼ Kanal Değiştir</span>' : '';
      const srcHint =
        this.alternatives.length > 1
          ? `<span>▲/▼ Yayın (${this.activeAlternativeIndex + 1}/${this.alternatives.length}): ${this.escapeHtml(this.activeAudioLabel)}</span>`
          : `<span>● ${this.escapeHtml(this.activeAudioLabel || 'Canlı Yayın')}</span>`;
      hintsEl.innerHTML = `${chHint}${srcHint}`;
      return;
    }
    const subLabel =
      this.activeSubtitleIndex >= 0 && this.subtitles[this.activeSubtitleIndex]
        ? this.subtitles[this.activeSubtitleIndex].label
        : this.subtitles.length > 0
          ? 'Kapalı'
          : 'Yok';
    hintsEl.innerHTML = `<span>▲ Dil / Ses: ${this.escapeHtml(this.activeAudioLabel)}</span><span>▼ Altyazı: ${this.escapeHtml(subLabel)}</span>`;
  }

  private parseAvPlayAudioLabel(extraInfo: string | undefined, pos: number): string {
    if (extraInfo) {
      try {
        const info = JSON.parse(extraInfo) as { language?: string };
        if (info.language) return formatLanguageCode(info.language);
      } catch {
        // Keep default label
      }
    }
    return `Ses ${pos + 1}`;
  }

  private emitTrackPreference(): void {
    const cb = this.currentOptions.onTrackPreferenceChange;
    if (!cb) return;
    const activeSub =
      this.activeSubtitleIndex >= 0 && this.subtitles[this.activeSubtitleIndex]
        ? this.subtitles[this.activeSubtitleIndex].label
        : 'off';
    const currentStream = this.alternatives[this.activeAlternativeIndex];
    cb({
      streamLabel: currentStream ? currentStream.label : undefined,
      audioLabel: this.activeAudioLabel,
      audioTrackIndex: this.currentAudioTrackIndex,
      subtitleLabel: this.subtitles.length > 0 ? activeSub : undefined,
    });
  }

  private disableNativeTextTracks(video: HTMLVideoElement): void {
    try {
      const tracks = video.textTracks;
      if (!tracks) return;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].mode = 'disabled';
      }
    } catch {
      // Ignore
    }
  }

  private applySavedAvPlayAudioTrack(avplay: AvPlayApi): void {
    const pref = this.currentOptions.initialPreference;
    if (!avplay.getTotalTrackInfo || !avplay.setSelectTrack) return;
    try {
      const allTracks = avplay.getTotalTrackInfo() || [];
      const audioTracks = allTracks.filter((t) => t.type === 'AUDIO' && typeof t.index === 'number');
      if (audioTracks.length <= 1) return;

      let targetPos = -1;
      if (pref?.audioLabel) {
        const targetLower = pref.audioLabel.toLowerCase();
        targetPos = audioTracks.findIndex(
          (t, i) => this.parseAvPlayAudioLabel(t.extra_info, i).toLowerCase() === targetLower
        );
      }
      if (
        targetPos < 0 &&
        typeof pref?.audioTrackIndex === 'number' &&
        pref.audioTrackIndex >= 0 &&
        pref.audioTrackIndex < audioTracks.length
      ) {
        targetPos = pref.audioTrackIndex;
      }
      if (targetPos < 0 && pref?.audioTrackIndex === undefined && !pref?.audioLabel) {
        targetPos = audioTracks.findIndex((t, i) =>
          /türkçe|turkce|dublaj|\btr\b|\btur\b/i.test(this.parseAvPlayAudioLabel(t.extra_info, i))
        );
        if (targetPos >= 0 && !pref?.subtitleLabel) {
          this.activeSubtitleIndex = -1;
          this.activeCues = [];
          this.refreshSubtitleOverlay();
        }
      }
      if (targetPos >= 0) {
        this.activeAvPlayAudioPos = targetPos;
        this.currentAudioTrackIndex = targetPos;
        avplay.setSelectTrack('AUDIO', audioTracks[targetPos].index!);
        this.activeAudioLabel = this.parseAvPlayAudioLabel(audioTracks[targetPos].extra_info, targetPos);
        this.refreshOsdHints();
      }
    } catch {
      // Ignore unsupported track selection
    }
  }

  private applySavedHlsAudioTrack(): void {
    const pref = this.currentOptions.initialPreference;
    if (!this.hls || !this.hls.audioTracks || this.hls.audioTracks.length <= 1) return;
    const tracks = this.hls.audioTracks;
    let targetIdx = -1;
    if (pref?.audioLabel) {
      const lower = pref.audioLabel.toLowerCase();
      targetIdx = tracks.findIndex((t) => {
        const label = (t.name || formatLanguageCode(t.lang)).toLowerCase();
        return label === lower;
      });
    }
    if (
      targetIdx < 0 &&
      typeof pref?.audioTrackIndex === 'number' &&
      pref.audioTrackIndex >= 0 &&
      pref.audioTrackIndex < tracks.length
    ) {
      targetIdx = pref.audioTrackIndex;
    }
    if (targetIdx < 0 && pref?.audioTrackIndex === undefined && !pref?.audioLabel) {
      targetIdx = tracks.findIndex((t) => {
        const label = `${t.name || ''} ${t.lang || ''} ${formatLanguageCode(t.lang)}`;
        return /türkçe|turkce|dublaj|\btr\b|\btur\b/i.test(label);
      });
      if (targetIdx >= 0 && !pref?.subtitleLabel) {
        this.activeSubtitleIndex = -1;
        this.activeCues = [];
        this.refreshSubtitleOverlay();
      }
    }
    if (targetIdx >= 0) {
      this.hls.audioTrack = targetIdx;
      this.currentAudioTrackIndex = targetIdx;
      const track = tracks[targetIdx];
      this.activeAudioLabel = track.name || formatLanguageCode(track.lang);
      this.refreshOsdHints();
    }
  }

  private handleAudioOrLangSwitch(): void {
    if (this.alternatives.length > 1) {
      const nextIdx = (this.activeAlternativeIndex + 1) % this.alternatives.length;
      const nextStream = this.alternatives[nextIdx];
      const { current } = this.getPlaybackTimes();
      this.play(this.currentTitle, nextStream, {
        ...this.currentOptions,
        activeStreamIndex: nextIdx,
        startPositionSec: !this.currentOptions.isLive && current >= 10 ? Math.floor(current) : undefined,
        initialPreference: { streamLabel: nextStream.label },
      });
      this.emitTrackPreference();
      this.showOsd(`Dil / Kaynak: ${nextStream.label}`, 3500);
      return;
    }

    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (avplay && avplay.getTotalTrackInfo && avplay.setSelectTrack) {
        try {
          const allTracks = avplay.getTotalTrackInfo() || [];
          const audioTracks = allTracks.filter((t) => t.type === 'AUDIO' && typeof t.index === 'number');
          if (audioTracks.length > 1) {
            this.activeAvPlayAudioPos = (this.activeAvPlayAudioPos + 1) % audioTracks.length;
            this.currentAudioTrackIndex = this.activeAvPlayAudioPos;
            const picked = audioTracks[this.activeAvPlayAudioPos];
            avplay.setSelectTrack('AUDIO', picked.index!);
            const langLabel = this.parseAvPlayAudioLabel(picked.extra_info, this.activeAvPlayAudioPos);
            this.activeAudioLabel = langLabel;
            this.emitTrackPreference();
            this.showOsd(`Ses Dili: ${langLabel}`, 3000);
            return;
          }
        } catch {
          // Ignore unsupported track switching
        }
      }
    } else if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length > 1) {
      const nextAudioIdx = (this.hls.audioTrack + 1) % this.hls.audioTracks.length;
      this.hls.audioTrack = nextAudioIdx;
      this.currentAudioTrackIndex = nextAudioIdx;
      const track = this.hls.audioTracks[nextAudioIdx];
      const label = track.name || formatLanguageCode(track.lang);
      this.activeAudioLabel = label;
      this.emitTrackPreference();
      this.showOsd(`Ses Dili: ${label}`, 3000);
      return;
    }

    this.showOsd(`Dil / Ses: ${this.activeAudioLabel}`, 2500);
  }

  private handleSubtitleSwitch(): void {
    if (this.subtitles.length === 0) {
      this.showOsd('Altyazı bulunamadı', 2500);
      return;
    }
    const nextIdx =
      this.activeSubtitleIndex < this.subtitles.length - 1 ? this.activeSubtitleIndex + 1 : -1;
    this.activeSubtitleIndex = nextIdx;
    void this.loadSubtitleTrack(nextIdx);
    this.emitTrackPreference();
    const label = nextIdx >= 0 ? this.subtitles[nextIdx].label : 'Kapalı';
    this.showOsd(`Altyazı: ${label}`, 3000);
  }

  private switchLiveStreamIndex(targetIdx: number): void {
    if (targetIdx < 0 || targetIdx >= this.alternatives.length) return;
    const nextStream = this.alternatives[targetIdx];
    this.play(this.currentTitle, nextStream, {
      ...this.currentOptions,
      activeStreamIndex: targetIdx,
      startPositionSec: undefined,
      initialPreference: { streamLabel: nextStream.label },
    });
    this.showOsd(`Yayın (${targetIdx + 1}/${this.alternatives.length}): ${nextStream.label}`, 4000);
  }

  private handleLiveSourceStep(delta: -1 | 1): void {
    if (this.alternatives.length <= 1) {
      this.showOsd('Tek yayın kaynağı mevcut', 2000);
      return;
    }
    const nextIdx = (this.activeAlternativeIndex + delta + this.alternatives.length) % this.alternatives.length;
    this.switchLiveStreamIndex(nextIdx);
  }

  private showOsd(label: string, durationMs = 2500): void {
    this.currentLabelPrefix = label;
    const osd = this.container.querySelector('#player-osd');
    const closeBtn = this.container.querySelector('#player-close-btn');
    const liveSourcesEl = this.container.querySelector('#player-live-sources');
    const liveChannelsEl = this.container.querySelector('#player-live-channels');
    const titleEl = this.container.querySelector('.player-osd-title');
    if (titleEl) titleEl.textContent = this.currentTitle;
    this.refreshOsdProgress();
    this.refreshOsdHints();
    if (osd) osd.classList.add('visible');
    if (closeBtn) closeBtn.classList.add('visible');
    if (liveSourcesEl) liveSourcesEl.classList.add('visible');
    if (liveChannelsEl) liveChannelsEl.classList.add('visible');

    if (this.osdTimer !== null) {
      window.clearTimeout(this.osdTimer);
      this.osdTimer = null;
    }
    if (this.osdTickTimer !== null) {
      window.clearInterval(this.osdTickTimer);
      this.osdTickTimer = null;
    }

    this.osdTickTimer = window.setInterval(() => {
      this.refreshOsdProgress();
    }, 500);

    if (durationMs > 0) {
      this.osdTimer = window.setTimeout(() => {
        osd?.classList.remove('visible');
        closeBtn?.classList.remove('visible');
        liveSourcesEl?.classList.remove('visible');
        liveChannelsEl?.classList.remove('visible');
        if (this.osdTickTimer !== null) {
          window.clearInterval(this.osdTickTimer);
          this.osdTickTimer = null;
        }
      }, durationMs);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (
      e.key === 'ArrowRight' ||
      e.key === 'ArrowLeft' ||
      e.keyCode === 417 ||
      e.keyCode === 412
    ) {
      this.resetSeekHold();
    }
  }

  private getProgressiveSeekStep(direction: -1 | 1): { seconds: number; label: string } | null {
    const now = Date.now();
    const isNewPress =
      this.seekDirection !== direction ||
      this.seekHoldStart === 0 ||
      now - this.seekLastKeyAt > 600;

    this.seekLastKeyAt = now;

    if (isNewPress) {
      this.seekDirection = direction;
      this.seekHoldStart = now;
      this.seekLastJumpAt = now;
      return { seconds: 10, label: direction > 0 ? '+10sn' : '-10sn' };
    }

    // Throttle hold repeats so AVPlay/video seeks smoothly every ~500ms
    if (now - this.seekLastJumpAt < 500) {
      return null;
    }
    this.seekLastJumpAt = now;

    const heldMs = now - this.seekHoldStart;
    if (heldMs >= 5500) {
      return { seconds: 600, label: direction > 0 ? '+10dk' : '-10dk' };
    }
    if (heldMs >= 3500) {
      return { seconds: 300, label: direction > 0 ? '+5dk' : '-5dk' };
    }
    if (heldMs >= 1800) {
      return { seconds: 60, label: direction > 0 ? '+1dk' : '-1dk' };
    }
    return { seconds: 30, label: direction > 0 ? '+30sn' : '-30sn' };
  }

  private applySeek(direction: -1 | 1): void {
    const step = this.getProgressiveSeekStep(direction);
    if (!step) return;

    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (!avplay) return;
      if (direction > 0) {
        avplay.jumpForward(step.seconds * 1000);
      } else {
        avplay.jumpBackward(step.seconds * 1000);
      }
      this.showOsd(step.label, 2500);
      this.persistProgress();
      return;
    }

    if (!this.videoEl) return;
    if (direction > 0) {
      this.videoEl.currentTime = Math.min(
        this.videoEl.duration || Infinity,
        this.videoEl.currentTime + step.seconds
      );
    } else {
      this.videoEl.currentTime = Math.max(0, this.videoEl.currentTime - step.seconds);
    }
    this.showOsd(step.label, 2500);
    this.persistProgress();
  }

  private applyLiveDvrSeek(direction: -1 | 1): void {
    const step = this.getProgressiveSeekStep(direction);
    if (!step) return;

    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (!avplay) return;
      try {
        if (direction > 0) {
          if (this.liveDvrBehindSec <= 0) {
            this.showOsd('Canlı yayındasınız', 2000);
            return;
          }
          const jumpSec = Math.min(step.seconds, this.liveDvrBehindSec);
          avplay.jumpForward(jumpSec * 1000);
          this.liveDvrBehindSec = Math.max(0, this.liveDvrBehindSec - jumpSec);
        } else {
          avplay.jumpBackward(step.seconds * 1000);
          this.liveDvrBehindSec += step.seconds;
        }
        this.showOsd(step.label, 3000);
      } catch {
        this.showOsd('Bu yayın geri sarmayı desteklemiyor', 2500);
      }
      return;
    }

    if (!this.videoEl) return;
    try {
      const seekable = this.videoEl.seekable;
      if (!seekable || seekable.length === 0) {
        this.showOsd('Bu yayın geri sarmayı desteklemiyor', 2500);
        return;
      }
      const rangeStart = seekable.start(0);
      const rangeEnd = seekable.end(seekable.length - 1);
      if (!isFinite(rangeStart) || !isFinite(rangeEnd) || rangeEnd - rangeStart < 12) {
        this.showOsd('Bu yayın geri sarmayı desteklemiyor', 2500);
        return;
      }
      const target = Math.min(rangeEnd - 1, Math.max(rangeStart, this.videoEl.currentTime + direction * step.seconds));
      this.videoEl.currentTime = target;
      this.showOsd(step.label, 3000);
    } catch {
      this.showOsd('Bu yayın geri sarmayı desteklemiyor', 2500);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.keyCode === 10009 || e.key === 'Escape' || e.keyCode === 413) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }

    // Live TV remote Channel Up / Down keys:
    // ChannelUp moves UP in the visual channel list (-1), ChannelDown moves DOWN (+1)
    if (this.currentOptions.isLive && this.currentOptions.onChannelStep) {
      if (
        e.keyCode === 427 ||
        e.key === 'ChannelUp' ||
        e.key === 'PageUp' ||
        e.keyCode === 33 ||
        e.keyCode === 166
      ) {
        e.preventDefault();
        e.stopPropagation();
        this.currentOptions.onChannelStep(-1);
        return;
      }
      if (
        e.keyCode === 428 ||
        e.key === 'ChannelDown' ||
        e.key === 'PageDown' ||
        e.keyCode === 34 ||
        e.keyCode === 167
      ) {
        e.preventDefault();
        e.stopPropagation();
        this.currentOptions.onChannelStep(1);
        return;
      }
    }

    if (e.key === 'ArrowRight' || e.keyCode === 417) {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentOptions.isLive) {
        this.applyLiveDvrSeek(1);
        return;
      }
      this.applySeek(1);
      return;
    }

    if (e.key === 'ArrowLeft' || e.keyCode === 412) {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentOptions.isLive) {
        this.applyLiveDvrSeek(-1);
        return;
      }
      this.applySeek(-1);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentOptions.isLive) {
        this.handleLiveSourceStep(-1);
      } else {
        this.handleAudioOrLangSwitch();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentOptions.isLive) {
        this.handleLiveSourceStep(1);
      } else {
        this.handleSubtitleSwitch();
      }
      return;
    }

    if (this.usingAvPlay) {
      const avplay = getAvPlay();
      if (!avplay) return;
      const state = avplay.getState();

      if (
        e.key === ' ' ||
        e.key === 'Enter' ||
        e.keyCode === 10252 ||
        e.keyCode === 415 ||
        e.keyCode === 19
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (state === 'PLAYING' && e.keyCode !== 415) {
          avplay.pause();
          this.showOsd('Duraklatıldı', 0);
        } else {
          avplay.play();
          this.showOsd('Oynatılıyor', 2500);
        }
      }
      return;
    }

    if (!this.videoEl) return;

    if (
      e.key === ' ' ||
      e.key === 'Enter' ||
      e.keyCode === 10252 ||
      e.keyCode === 415 ||
      e.keyCode === 19
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (this.videoEl.paused && e.keyCode !== 19) {
        this.videoEl.play().catch(() => {});
        this.showOsd('Oynatılıyor', 2500);
      } else {
        this.videoEl.pause();
        this.showOsd('Duraklatıldı', 0);
      }
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
