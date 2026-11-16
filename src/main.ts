import './style.css';
import {
  loadActiveSourceId,
  loadProxyUrl,
  loadSavedSources,
  loadWatchProgress,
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
  private activeCategoryId = 'all';
  private activeCategoryPath = '';
  private activeSearchQuery = '';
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
        <div class="brand-wrap">
          <img src="./brand-logo.png" class="brand-logo" alt="CVS TV" />
        </div>
        <div class="source-tabs" id="source-tabs"></div>
        <div class="topbar-actions">
          <form id="search-form" class="search-box" tabindex="0" data-focusable="true">
            <input type="search" id="search-input" class="search-input" placeholder="Film ara (OK)..." />
          </form>
          <button id="clear-search-btn" class="btn-secondary hidden" data-focusable="true">Temizle</button>
          <button id="settings-btn" class="btn-secondary" data-focusable="true">Kaynak Adresleri</button>
        </div>
      </header>
      <div class="sticky-subbar">
        <div class="category-bar" id="category-bar"></div>
        <div class="search-summary hidden" id="search-summary"></div>
      </div>
      <main class="main-content">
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
        const firstPlayable =
          openModal.querySelector<HTMLElement>('.stream-btn') ||
          openModal.querySelector<HTMLElement>('.episode-btn');
        if (firstPlayable) {
          firstPlayable.focus();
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
    this.renderCategoryBar();
    this.loadCategory();
  }

  private bindEvents(): void {
    const searchForm = document.querySelector('#search-form') as HTMLFormElement;
    const clearSearchBtn = document.querySelector('#clear-search-btn') as HTMLButtonElement;
    const searchInput = document.querySelector('#search-input') as HTMLInputElement;
    const settingsBtn = document.querySelector('#settings-btn') as HTMLButtonElement;

    const triggerSearch = () => {
      const q = searchInput.value.trim();
      if (q) {
        this.performSearch(q);
      } else {
        this.clearSearch();
      }
    };

    // Clicking or pressing OK on the focusable search box opens the keyboard/focuses input
    searchForm.addEventListener('click', (e) => {
      if (e.target !== searchInput) {
        searchInput.focus();
        searchInput.click();
      }
    });

    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      searchInput.blur();
      triggerSearch();
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.keyCode === 65376) {
        e.preventDefault();
        e.stopPropagation();
        searchInput.blur();
        triggerSearch();
      } else if (e.keyCode === 65385 || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        searchInput.blur();
        searchForm.focus();
      }
    });

    searchInput.addEventListener('change', () => {
      const q = searchInput.value.trim();
      if (q && q !== this.activeSearchQuery) {
        triggerSearch();
      }
    });

    clearSearchBtn.addEventListener('click', () => {
      searchInput.value = '';
      this.clearSearch();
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
          this.activeCategoryId = 'all';
          this.activeCategoryPath = '';
          this.activeSearchQuery = '';
          const searchInput = document.querySelector<HTMLInputElement>('#search-input');
          if (searchInput) searchInput.value = '';
          saveActiveSourceId(id);
          this.renderSourceTabs();
          this.renderCategoryBar();
          this.updateSearchUi();
          this.loadCategory();
        }
      });
    });
  }

  private renderCategoryBar(): void {
    const barEl = document.querySelector('#category-bar');
    if (!barEl) return;
    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    const categories = adapter?.getCategories ? adapter.getCategories() : [{ id: 'all', name: 'Tümü', path: '' }];

    barEl.innerHTML = categories
      .map(
        (cat) => `
        <button
          class="category-tab ${!this.activeSearchQuery && cat.id === this.activeCategoryId ? 'active' : ''}"
          data-cat-id="${cat.id}"
          data-cat-path="${cat.path}"
          data-focusable="true"
        >${cat.name}</button>
      `
      )
      .join('');

    barEl.querySelectorAll<HTMLButtonElement>('.category-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeCategoryId = btn.dataset.catId || 'all';
        this.activeCategoryPath = btn.dataset.catPath || '';
        this.activeSearchQuery = '';
        const searchInput = document.querySelector<HTMLInputElement>('#search-input');
        if (searchInput) searchInput.value = '';
        this.renderCategoryBar();
        this.updateSearchUi();
        this.loadCategory();
      });
    });
  }

  private updateSearchUi(): void {
    const clearBtn = document.querySelector('#clear-search-btn');
    const summaryEl = document.querySelector('#search-summary');
    if (this.activeSearchQuery) {
      clearBtn?.classList.remove('hidden');
      if (summaryEl) {
        summaryEl.classList.remove('hidden');
        summaryEl.textContent = this.isLoading
          ? `"${this.activeSearchQuery}" sitede aranıyor...`
          : `"${this.activeSearchQuery}" için ${this.items.length} sonuç`;
      }
    } else {
      clearBtn?.classList.add('hidden');
      summaryEl?.classList.add('hidden');
    }
  }

  private clearSearch(): void {
    this.activeSearchQuery = '';
    this.renderCategoryBar();
    this.updateSearchUi();
    this.loadCategory();
  }

  private async loadCategory(): Promise<void> {
    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    this.isLoading = true;
    this.errorMsg = '';
    this.updateSearchUi();
    this.renderGrid();

    try {
      this.items = adapter.fetchCategory
        ? await adapter.fetchCategory(source.baseUrl, this.activeCategoryPath, 1)
        : await adapter.fetchHome(source.baseUrl, 1);
    } catch (err) {
      this.items = [];
      this.errorMsg = `Bağlantı hatası (${source.baseUrl}): ${(err as Error).message}`;
    } finally {
      this.isLoading = false;
      this.updateSearchUi();
      this.renderGrid();
    }
  }

  private async performSearch(query: string): Promise<void> {
    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    this.activeSearchQuery = query;
    this.isLoading = true;
    this.errorMsg = '';
    this.renderCategoryBar();
    this.updateSearchUi();
    this.renderGrid();

    try {
      this.items = await adapter.search(source.baseUrl, query);
    } catch (err) {
      this.items = [];
      this.errorMsg = `Arama hatası: ${(err as Error).message}`;
    } finally {
      this.isLoading = false;
      this.updateSearchUi();
      this.renderGrid();
    }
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

      const savedProgress = loadWatchProgress(detail.id);
      const formatResume = (sec: number) => {
        const s = Math.floor(sec);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
        return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
      };

      const badges: string[] = [];
      if (detail.rating) badges.push(`<span class="detail-badge badge-imdb">IMDb ${detail.rating}</span>`);
      if (detail.year) badges.push(`<span class="detail-badge">${detail.year}</span>`);
      if (detail.duration) badges.push(`<span class="detail-badge">${detail.duration}</span>`);
      if (detail.quality) badges.push(`<span class="detail-badge">${detail.quality}</span>`);
      badges.push(
        `<span class="detail-badge badge-age">Yaş Sınırı: ${detail.ageRating || 'Belirtilmemiş'}</span>`
      );
      if (savedProgress && savedProgress.positionSec >= 10) {
        badges.push(
          `<span class="detail-badge badge-resume">Kaldığınız Yer: ${formatResume(savedProgress.positionSec)}</span>`
        );
      }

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

      const isSeries = Boolean((detail.seasons && detail.seasons.length > 0) || (detail.episodes && detail.episodes.length > 0));
      const streamsHtml =
        detail.streams.length > 0
          ? detail.streams
              .map(
                (s, i) =>
                  `<button class="btn-primary stream-btn" data-stream-idx="${i}" data-focusable="true">${s.label}</button>`
              )
              .join('')
          : isSeries
            ? ''
            : '<div class="detail-desc">Oynatılabilir video kaynağı bulunamadı.</div>';

      const seasonsHtml =
        detail.seasons && detail.seasons.length > 0
          ? `<div class="season-list" id="season-list">${detail.seasons
              .map(
                (s, idx) =>
                  `<button class="btn-secondary season-btn ${
                    (detail.activeSeasonUrl ? s.url === detail.activeSeasonUrl : idx === 0) ? 'active' : ''
                  }" data-season-url="${s.url}" data-focusable="true">${s.name}</button>`
              )
              .join('')}</div>`
          : '';

      const renderEpisodesMarkup = (eps: { title: string; url: string }[]) =>
        eps.length > 0
          ? eps
              .map((ep) => {
                const epProg = loadWatchProgress(ep.url);
                const resumeLabel =
                  epProg && epProg.positionSec >= 10
                    ? ` (${formatResume(epProg.positionSec)})`
                    : '';
                return `<button class="btn-secondary episode-btn" data-ep-url="${ep.url}" data-ep-title="${ep.title}" data-focusable="true">${ep.title}${resumeLabel}</button>`;
              })
              .join('')
          : '<div class="detail-desc">Bu sezonda bölüm bulunamadı.</div>';

      const episodesHtml = isSeries
        ? `<div class="episode-list" id="episode-list">${renderEpisodesMarkup(detail.episodes || [])}</div><div class="detail-desc hidden" id="episode-status"></div>`
        : '';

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
              ${seasonsHtml}
              ${episodesHtml}
              <div class="stream-list" id="stream-list">${streamsHtml}</div>
            </div>
          </div>
        </div>
      `;

      modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());

      const bindEpisodeButtons = () => {
        modal.querySelectorAll<HTMLButtonElement>('.episode-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            if (!adapter.fetchEpisodeStreams) return;
            const epUrl = btn.dataset.epUrl!;
            const epTitle = btn.dataset.epTitle || '';
            const statusEl = modal.querySelector('#episode-status');
            const streamListEl = modal.querySelector('#stream-list');
            if (statusEl) {
              statusEl.textContent = `${epTitle} kaynakları alınıyor...`;
              statusEl.classList.remove('hidden');
            }
            if (streamListEl) streamListEl.innerHTML = '';

            try {
              const epStreams = await adapter.fetchEpisodeStreams(source.baseUrl, epUrl);
              if (statusEl) statusEl.classList.add('hidden');
              if (epStreams.length === 0) {
                if (statusEl) {
                  statusEl.textContent = 'Bu bölüm için oynatılabilir kaynak bulunamadı.';
                  statusEl.classList.remove('hidden');
                }
                return;
              }
              if (streamListEl) {
                streamListEl.innerHTML = epStreams
                  .map(
                    (s, i) =>
                      `<button class="btn-primary stream-btn" data-ep-stream-idx="${i}" data-focusable="true">${epTitle} • ${s.label}</button>`
                  )
                  .join('');
                streamListEl.querySelectorAll<HTMLButtonElement>('.stream-btn').forEach((sBtn) => {
                  sBtn.addEventListener('click', () => {
                    const sIdx = Number(sBtn.dataset.epStreamIdx);
                    this.player.play(`${detail.title} - ${epTitle}`, epStreams[sIdx], epUrl, epUrl);
                  });
                });
              }
              this.player.play(`${detail.title} - ${epTitle}`, epStreams[0], epUrl, epUrl);
            } catch (epErr) {
              if (statusEl) {
                statusEl.textContent = `Bölüm yüklenemedi: ${(epErr as Error).message}`;
                statusEl.classList.remove('hidden');
              }
            }
          });
        });
      };

      bindEpisodeButtons();

      modal.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((sBtn) => {
        sBtn.addEventListener('click', async () => {
          if (!adapter.fetchSeasonEpisodes) return;
          const sUrl = sBtn.dataset.seasonUrl!;
          modal.querySelectorAll('.season-btn').forEach((b) => b.classList.remove('active'));
          sBtn.classList.add('active');
          const epListEl = modal.querySelector('#episode-list');
          if (epListEl) epListEl.innerHTML = '<div class="detail-desc">Bölümler yükleniyor...</div>';
          try {
            const eps = await adapter.fetchSeasonEpisodes(source.baseUrl, sUrl);
            if (epListEl) {
              epListEl.innerHTML = renderEpisodesMarkup(eps);
              bindEpisodeButtons();
              const firstEp = epListEl.querySelector<HTMLElement>('.episode-btn');
              firstEp?.focus();
            }
          } catch (sErr) {
            if (epListEl) {
              epListEl.innerHTML = `<div class="detail-desc">Sezon yüklenemedi: ${(sErr as Error).message}</div>`;
            }
          }
        });
      });

      modal.querySelectorAll<HTMLButtonElement>('.stream-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.streamIdx);
          this.player.play(detail.title, detail.streams[idx], source.baseUrl, detail.id);
        });
      });

      const firstPlayable =
        modal.querySelector<HTMLElement>('.stream-btn') ||
        modal.querySelector<HTMLElement>('.episode-btn');
      if (firstPlayable) {
        firstPlayable.focus();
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
      this.loadCategory();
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
