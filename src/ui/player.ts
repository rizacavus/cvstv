import Hls from 'hls.js';
import { VideoStream } from '../types';

export class VideoPlayer {
  private container: HTMLElement;
  private hls: Hls | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private onClose: () => void;

  constructor(container: HTMLElement, onClose: () => void) {
    this.container = container;
    this.onClose = onClose;
    this.handleKeyDown = this.handleKeyDown.bind(this);
  }

  public play(title: string, stream: VideoStream, referer?: string): void {
    this.destroyMedia();
    this.container.classList.remove('hidden');

    if (stream.type === 'iframe') {
      const iframeSrc =
        import.meta.env.DEV && referer
          ? `/__proxy?url=${encodeURIComponent(stream.url)}&referer=${encodeURIComponent(referer)}&base=1`
          : stream.url;
      this.container.innerHTML = `
        <div class="player-wrapper">
          <div class="player-header">
            <span class="player-title">${this.escapeHtml(title)}</span>
            <button class="btn-secondary" data-focusable="true" id="player-close-btn">Geri (Return)</button>
          </div>
          <iframe class="player-iframe" src="${this.escapeHtml(iframeSrc)}" allowfullscreen allow="autoplay; fullscreen"></iframe>
        </div>
      `;
    } else {
      const tracksHtml = (stream.subtitles || [])
        .map((sub, idx) => {
          const subUrl = import.meta.env.DEV
            ? `/__hls?url=${encodeURIComponent(sub.url)}`
            : sub.url;
          return `<track kind="subtitles" src="${this.escapeHtml(subUrl)}" label="${this.escapeHtml(sub.label)}" ${idx === 0 ? 'default' : ''} />`;
        })
        .join('');

      this.container.innerHTML = `
        <div class="player-wrapper">
          <div class="player-header">
            <span class="player-title">${this.escapeHtml(title)}</span>
            <div class="player-controls-hint">OK: Oynat/Duraklat • Sol/Sağ: ±10sn • Geri: Çıkış</div>
            <button class="btn-secondary" data-focusable="true" id="player-close-btn">Geri (Return)</button>
          </div>
          <video id="tv-video" class="player-video" crossorigin="anonymous" controls autoplay playsinline>
            ${tracksHtml}
          </video>
        </div>
      `;

      const video = this.container.querySelector('#tv-video') as HTMLVideoElement;
      this.videoEl = video;

      const streamUrl =
        import.meta.env.DEV && stream.type === 'hls'
          ? `/__hls?url=${encodeURIComponent(stream.url)}&referer=${encodeURIComponent('https://rapidvid.org/')}`
          : stream.url;

      if (stream.type === 'hls' && Hls.isSupported()) {
        this.hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        this.hls.loadSource(streamUrl);
        this.hls.attachMedia(video);
        this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
          video.play().catch(() => {});
        });
      } else {
        video.src = streamUrl;
        video.play().catch(() => {});
      }
    }

    const closeBtn = this.container.querySelector('#player-close-btn') as HTMLButtonElement | null;
    closeBtn?.addEventListener('click', () => this.close());
    closeBtn?.focus();

    window.addEventListener('keydown', this.handleKeyDown);
  }

  public close(): void {
    this.destroyMedia();
    this.container.classList.add('hidden');
    this.container.innerHTML = '';
    window.removeEventListener('keydown', this.handleKeyDown);
    this.onClose();
  }

  private destroyMedia(): void {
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

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.keyCode === 10009 || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }

    if (!this.videoEl) return;

    // Media Play/Pause (Space, Enter, Tizen MediaPlayPause 10252)
    if (e.key === ' ' || e.keyCode === 10252) {
      e.preventDefault();
      if (this.videoEl.paused) {
        this.videoEl.play().catch(() => {});
      } else {
        this.videoEl.pause();
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.videoEl.currentTime = Math.min(this.videoEl.duration || Infinity, this.videoEl.currentTime + 10);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.videoEl.currentTime = Math.max(0, this.videoEl.currentTime - 10);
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
