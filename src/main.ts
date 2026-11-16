import './style.css';
import {
  loadActiveSourceId,
  loadProxyUrl,
  loadSavedSources,
  saveActiveSourceId,
  saveProxyUrl,
  saveSources,
} from './services/storage';
import { DEFAULT_SOURCES, getAdapter } from './sources/registry';
import { MediaItem, SourceConfig } from './types';
import { SpatialNavigator } from './ui/navigation';
import { VideoPlayer } from './ui/player';

class CvsTvApp {
  private sources: SourceConfig[];
  private activeSourceId: string;
  private items: MediaItem[] = [];
  private isLoading = false;
  private errorMsg = '';
  private lastFocusedCard: HTMLElement | null = null;

  private navigator: SpatialNavigator;
  private player!: VideoPlayer;

  constructor() {
    this.sources = loadSavedSources(DEFAULT_SOURCES);
    this.activeSourceId = loadActiveSourceId(this.sources[0].id);
    this.navigator = new SpatialNavigator({
      onBack: () => this.handleBack(),
    });
  }

  public mount(): void {
    const app = document.querySelector<HTMLDivElement>('#app');
    if (!app) return;

    app.innerHTML = `
      <header class="topbar">
        <div class="brand">CVS TV</div>
        <div class="source-tabs" id="source-tabs"></div>
        <div class="topbar-actions">
          <input type="text" id="search-input" class="search-input" data-focusable="true" placeholder="Film ara..." />
          <button id="search-btn" class="btn-primary" data-focusable="true">Ara</button>
          <button id="settings-btn" class="btn-secondary" data-focusable="true">Kaynak Adresleri</button>
        </div>
      </header>
      <main class="main-content">
        <div class="status-bar" id="status-bar"></div>
        <div class="media-grid" id="media-grid"></div>
      </main>
      <div class="modal-overlay hidden" id="detail-modal"></div>
      <div class="modal-overlay hidden" id="settings-modal"></div>
      <div class="player-overlay hidden" id="player-overlay"></div>
    `;

    const playerEl = document.querySelector<HTMLElement>('#player-overlay')!;
    this.player = new VideoPlayer(playerEl, () => {
      const openModal = document.querySelector('#detail-modal:not(.hidden)');
      if (openModal) {
        const firstStream = openModal.querySelector<HTMLElement>('.stream-btn');
        if (firstStream) {
          firstStream.focus();
          return;
        }
        this.navigator.focusFirst(openModal);
      } else {
        this.navigator.focusFirst(document);
      }
    });

    this.bindEvents();
    this.navigator.init();
    this.renderSourceTabs();
    this.loadHome();
  }

  private bindEvents(): void {
    const searchBtn = document.querySelector('#search-btn') as HTMLButtonElement;
    const searchInput = document.querySelector('#search-input') as HTMLInputElement;
    const settingsBtn = document.querySelector('#settings-btn') as HTMLButtonElement;

    searchBtn.addEventListener('click', () => {
      const q = searchInput.value.trim();
      if (q) {
        this.performSearch(q);
      } else {
        this.loadHome();
      }
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        searchBtn.click();
      }
    });

    settingsBtn.addEventListener('click', () => this.openSettingsModal());
  }

  private getActiveSource(): SourceConfig {
    return this.sources.find((s) => s.id === this.activeSourceId) || this.sources[0];
  }

  private renderSourceTabs(): void {
    const tabsEl = document.querySelector('#source-tabs')!;
    tabsEl.innerHTML = this.sources
      .map(
        (s) => `
        <button
          class="source-tab ${s.id === this.activeSourceId ? 'active' : ''}"
          data-source-id="${s.id}"
          data-focusable="true"
        >${s.name}</button>
      `
      )
      .join('');

    tabsEl.querySelectorAll<HTMLButtonElement>('.source-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.sourceId!;
        if (id !== this.activeSourceId) {
          this.activeSourceId = id;
          saveActiveSourceId(id);
          this.renderSourceTabs();
          this.loadHome();
        }
      });
    });
  }

  private async loadHome(): Promise<void> {
    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    this.isLoading = true;
    this.errorMsg = '';
    this.renderStatus();

    try {
      this.items = await adapter.fetchHome(source.baseUrl, 1);
    } catch (err) {
      this.items = [];
      this.errorMsg = `Bağlantı hatası (${source.baseUrl}): ${(err as Error).message}`;
    } finally {
      this.isLoading = false;
      this.renderStatus();
      this.renderGrid();
    }
  }

  private async performSearch(query: string): Promise<void> {
    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    this.isLoading = true;
    this.errorMsg = '';
    this.renderStatus(`"${query}" aranıyor...`);

    try {
      this.items = await adapter.search(source.baseUrl, query);
    } catch (err) {
      this.items = [];
      this.errorMsg = `Arama hatası: ${(err as Error).message}`;
    } finally {
      this.isLoading = false;
      this.renderStatus(`"${query}" için ${this.items.length} sonuç`);
      this.renderGrid();
    }
  }

  private renderStatus(customText?: string): void {
    const statusEl = document.querySelector('#status-bar')!;
    const source = this.getActiveSource();
    const left = this.isLoading
      ? 'Yükleniyor...'
      : customText || `${source.name} (${source.baseUrl})`;
    const right = this.errorMsg ? this.errorMsg : `${this.items.length} içerik`;
    statusEl.innerHTML = `<span>${left}</span><span>${right}</span>`;
  }

  private renderGrid(): void {
    const gridEl = document.querySelector('#media-grid')!;
    if (this.isLoading) {
      gridEl.innerHTML = '<div class="empty-state">İçerikler yükleniyor...</div>';
      return;
    }

    if (this.items.length === 0) {
      gridEl.innerHTML = `
        <div class="empty-state">
          ${this.errorMsg || 'İçerik bulunamadı. Kaynak adresini "Kaynak Adresleri" menüsünden güncelleyebilirsiniz.'}
        </div>
      `;
      this.navigator.focusFirst();
      return;
    }

    gridEl.innerHTML = this.items
      .map(
        (item, idx) => `
        <div role="button" tabindex="0" class="media-card" data-index="${idx}" data-focusable="true">
          <div class="media-poster-wrap">
            <img class="media-poster" src="${item.poster}" alt="${item.title}" />
            ${item.quality ? `<span class="media-badge">${item.quality}</span>` : ''}
          </div>
          <div class="media-info">
            <div class="media-title">${item.title}</div>
            <div class="media-meta">${[item.year, item.rating ? `IMDb ${item.rating}` : ''].filter(Boolean).join(' • ')}</div>
          </div>
        </div>
      `
      )
      .join('');

    gridEl.querySelectorAll<HTMLElement>('.media-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.lastFocusedCard = card;
        const idx = Number(card.dataset.index);
        this.openDetailModal(this.items[idx]);
      });
    });

    this.navigator.focusFirst(gridEl);
  }

  private async openDetailModal(item: MediaItem): Promise<void> {
    const modal = document.querySelector('#detail-modal')!;
    modal.classList.remove('hidden');
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h2>${item.title}</h2>
          <button class="btn-secondary" id="detail-close-btn" data-focusable="true">Kapat</button>
        </div>
        <div class="empty-state">Video kaynakları alınıyor...</div>
      </div>
    `;

    modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());

    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    try {
      const detail = await adapter.fetchDetail(source.baseUrl, item);

      const badges: string[] = [];
      if (detail.rating) badges.push(`<span class="detail-badge badge-imdb">IMDb ${detail.rating}</span>`);
      if (detail.year) badges.push(`<span class="detail-badge">${detail.year}</span>`);
      if (detail.duration) badges.push(`<span class="detail-badge">${detail.duration}</span>`);
      if (detail.quality) badges.push(`<span class="detail-badge">${detail.quality}</span>`);
      badges.push(
        `<span class="detail-badge badge-age">Yaş Sınırı: ${detail.ageRating || 'Belirtilmemiş'}</span>`
      );

      const metaRows: string[] = [];
      if (detail.category) {
        metaRows.push(`<div><strong>Kategori:</strong> ${detail.category}</div>`);
      }
      if (detail.genres && detail.genres.length > 0) {
        metaRows.push(`<div><strong>Tür:</strong> ${detail.genres.join(', ')}</div>`);
      }
      if (detail.language) {
        metaRows.push(`<div><strong>Dil:</strong> ${detail.language}</div>`);
      }
      if (detail.director) {
        metaRows.push(`<div><strong>Yönetmen:</strong> ${detail.director}</div>`);
      }
      if (detail.cast) {
        metaRows.push(`<div><strong>Oyuncular:</strong> ${detail.cast}</div>`);
      }

      const streamsHtml =
        detail.streams.length > 0
          ? detail.streams
              .map(
                (s, i) =>
                  `<button class="btn-primary stream-btn" data-stream-idx="${i}" data-focusable="true">${s.label}</button>`
              )
              .join('')
          : '<div class="detail-desc">Oynatılabilir video kaynağı bulunamadı.</div>';

      modal.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>${detail.title}</h2>
            <button class="btn-secondary" id="detail-close-btn" data-focusable="true">Kapat</button>
          </div>
          <div class="detail-layout">
            <img class="detail-poster" src="${detail.poster}" alt="${detail.title}" />
            <div class="detail-body">
              ${badges.length > 0 ? `<div class="detail-badges">${badges.join('')}</div>` : ''}
              <div class="detail-desc">${detail.description}</div>
              ${metaRows.length > 0 ? `<div class="detail-extra">${metaRows.join('')}</div>` : ''}
              <div class="stream-list">${streamsHtml}</div>
            </div>
          </div>
        </div>
      `;

      modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());
      modal.querySelectorAll<HTMLButtonElement>('.stream-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.streamIdx);
          this.player.play(detail.title, detail.streams[idx], source.baseUrl);
        });
      });

      const firstStreamBtn = modal.querySelector<HTMLElement>('.stream-btn');
      if (firstStreamBtn) {
        firstStreamBtn.focus();
      } else {
        this.navigator.focusFirst(modal);
      }
    } catch (err) {
      modal.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>${item.title}</h2>
            <button class="btn-secondary" id="detail-close-btn" data-focusable="true">Kapat</button>
          </div>
          <div class="detail-desc">Detay yüklenemedi: ${(err as Error).message}</div>
        </div>
      `;
      modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());
      this.navigator.focusFirst(modal);
    }
  }

  private openSettingsModal(): void {
    const modal = document.querySelector('#settings-modal')!;
    modal.classList.remove('hidden');

    const proxyUrl = loadProxyUrl();
    const itemsHtml = this.sources
      .map(
        (s) => `
        <div class="settings-item">
          <label for="src-url-${s.id}">${s.name}</label>
          <input
            id="src-url-${s.id}"
            type="text"
            value="${s.baseUrl}"
            data-source-id="${s.id}"
            data-focusable="true"
          />
        </div>
      `
      )
      .join('');

    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h2>Kaynak Adreslerini Düzenle</h2>
          <button class="btn-secondary" id="settings-cancel-btn" data-focusable="true">İptal</button>
        </div>
        <div class="settings-list">
          ${itemsHtml}
          <div class="settings-item">
            <label for="proxy-url-input">Proxy Adresi (Referer/CORS Aşımı - Opsiyonel)</label>
            <input
              id="proxy-url-input"
              type="text"
              value="${proxyUrl}"
              placeholder="Örn: http://192.168.34.10:5173"
              data-focusable="true"
            />
          </div>
        </div>
        <div class="settings-actions">
          <button class="btn-primary" id="settings-save-btn" data-focusable="true">Kaydet ve Yenile</button>
        </div>
      </div>
    `;

    modal.querySelector('#settings-cancel-btn')?.addEventListener('click', () => this.closeModals());
    modal.querySelector('#settings-save-btn')?.addEventListener('click', () => {
      modal.querySelectorAll<HTMLInputElement>('input[data-source-id]').forEach((input) => {
        const id = input.dataset.sourceId!;
        const target = this.sources.find((s) => s.id === id);
        if (target && input.value.trim()) {
          target.baseUrl = input.value.trim().replace(/\/+$/, '');
        }
      });
      const proxyInput = modal.querySelector<HTMLInputElement>('#proxy-url-input');
      if (proxyInput) {
        saveProxyUrl(proxyInput.value);
      }
      saveSources(this.sources);
      this.closeModals();
      this.loadHome();
    });

    this.navigator.focusFirst(modal);
  }

  private closeModals(): void {
    document.querySelector('#detail-modal')?.classList.add('hidden');
    document.querySelector('#settings-modal')?.classList.add('hidden');
    if (this.lastFocusedCard && document.body.contains(this.lastFocusedCard)) {
      this.lastFocusedCard.focus();
      return;
    }
    this.navigator.focusFirst(document.querySelector('#media-grid') || document);
  }

  private handleBack(): void {
    const detailOpen = !document.querySelector('#detail-modal')?.classList.contains('hidden');
    const settingsOpen = !document.querySelector('#settings-modal')?.classList.contains('hidden');
    if (detailOpen || settingsOpen) {
      this.closeModals();
    }
  }
}

new CvsTvApp().mount();
