import Hls from 'hls.js';
import { getProxyOrigin } from '../services/http';
import { clearWatchProgress, loadWatchProgress, saveWatchProgress } from '../services/storage';
import { VideoStream } from '../types';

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

export interface PlayOptions {
  referer?: string;
  mediaId?: string;
  onProgress?: (positionSec: number, durationSec: number) => void;
  onEnded?: () => void;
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
  private resumePositionSec = 0;
  private resumeApplied = false;
  private seekHoldStart = 0;
  private seekLastKeyAt = 0;
  private seekLastJumpAt = 0;
  private seekDirection: -1 | 0 | 1 = 0;
  private playSessionId = 0;
  private onClose: () => void;
  private onProgressCallback?: (positionSec: number, durationSec: number) => void;
  private onEndedCallback?: () => void;

  constructor(container: HTMLElement, onClose: () => void) {
    this.container = container;
    this.onClose = onClose;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
  }

  private renderOsdMarkup(title: string): string {
    return `
      <div class="player-osd" id="player-osd">
        <div class="player-osd-row">
          <span class="player-osd-title">${this.escapeHtml(title)}</span>
          <span class="player-osd-status" id="player-osd-status"></span>
        </div>
        <div class="player-progress-track">
          <div class="player-progress-fill" id="player-progress-fill"></div>
        </div>
      </div>
    `;
  }

  public showStatus(message: string, durationMs = 3000): void {
    this.showOsd(message, durationMs);
  }

  public play(title: string, stream: VideoStream, options: PlayOptions = {}): void {
    this.playSessionId += 1;
    const sessionId = this.playSessionId;
    this.destroyMedia();
    this.currentTitle = title;
    this.currentMediaId = options.mediaId || '';
    this.onProgressCallback = options.onProgress;
    this.onEndedCallback = options.onEnded;
    const saved = this.currentMediaId ? loadWatchProgress(this.currentMediaId) : null;
    this.resumePositionSec = saved && saved.positionSec >= 10 ? saved.positionSec : 0;
    this.resumeApplied = false;
    this.avPlayCurrentMs = 0;
    this.container.classList.remove('hidden');
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    this.progressSaveTimer = window.setInterval(() => {
      this.persistProgress();
    }, 5000);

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
      this.showOsd('Yükleniyor...');
      return;
    }

    const resolvedStream = this.withProxyIfNeeded(stream, referer);
    const avplay = !import.meta.env.DEV ? getAvPlay() : null;

    if (getProxyOrigin() === null && resolvedStream.type === 'hls') {
      this.container.innerHTML = `
        <div class="player-wrapper">
          ${this.renderOsdMarkup(title)}
        </div>
      `;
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
    return fallbackReferer;
  }

  private async resolveCompatibleHlsUrl(masterUrl: string): Promise<string> {
    try {
      const text = await new Promise<string>((resolve, reject) => {
        let done = false;
        const timer = window.setTimeout(() => {
          if (!done) {
            done = true;
            reject(new Error('timeout'));
          }
        }, 6000);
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
    const needsProxy = import.meta.env.DEV || !stream.url.includes('test-streams.mux.dev');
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

    const tracksHtml = (stream.subtitles || [])
      .map(
        (sub, idx) =>
          `<track kind="subtitles" src="${this.escapeHtml(sub.url)}" label="${this.escapeHtml(sub.label)}" ${idx === 0 ? 'default' : ''} />`
      )
      .join('');

    this.container.innerHTML = `
      <div class="player-wrapper">
        <video id="tv-video" class="player-video" autoplay playsinline>
          ${tracksHtml}
        </video>
        ${this.renderOsdMarkup(title)}
      </div>
    `;

    const video = this.container.querySelector('#tv-video') as HTMLVideoElement;
    this.videoEl = video;

    if (stream.type === 'hls' && Hls.isSupported()) {
      this.hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
      });
      this.hls.loadSource(stream.url);
      this.hls.attachMedia(video);
      this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      this.hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          this.showOsd(`Oynatma hatası: ${data.details || data.type}`, 5000);
        }
      });
    } else {
      video.src = stream.url;
      video.play().catch(() => {});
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
      this.showOsd('Video yüklenemedi', 5000);
    });
  }

  public close(): void {
    this.playSessionId += 1;
    this.destroyMedia();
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
    if (!this.currentMediaId || (!this.usingAvPlay && !this.videoEl)) return;
    const { current, duration } = this.getPlaybackTimes();
    if (current >= 10) {
      saveWatchProgress(this.currentMediaId, current, duration);
      if (this.onProgressCallback) {
        this.onProgressCallback(current, duration);
      }
    }
  }

  private destroyMedia(): void {
    this.persistProgress();
    this.resetSeekHold();
    if (this.progressSaveTimer !== null) {
      window.clearInterval(this.progressSaveTimer);
      this.progressSaveTimer = null;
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

  private refreshOsdProgress(): void {
    const statusEl = this.container.querySelector('#player-osd-status');
    const fillEl = this.container.querySelector<HTMLElement>('#player-progress-fill');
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

  private showOsd(label: string, durationMs = 2500): void {
    this.currentLabelPrefix = label;
    const osd = this.container.querySelector('#player-osd');
    const titleEl = this.container.querySelector('.player-osd-title');
    if (titleEl) titleEl.textContent = this.currentTitle;
    this.refreshOsdProgress();
    if (osd) osd.classList.add('visible');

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

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.keyCode === 10009 || e.key === 'Escape' || e.keyCode === 413) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }

    if (e.key === 'ArrowRight' || e.keyCode === 417) {
      e.preventDefault();
      e.stopPropagation();
      this.applySeek(1);
      return;
    }

    if (e.key === 'ArrowLeft' || e.keyCode === 412) {
      e.preventDefault();
      e.stopPropagation();
      this.applySeek(-1);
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
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        this.showOsd(state === 'PAUSED' ? 'Duraklatıldı' : 'Oynatılıyor', 3000);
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
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      this.showOsd(this.videoEl.paused ? 'Duraklatıldı' : 'Oynatılıyor', 3000);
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
