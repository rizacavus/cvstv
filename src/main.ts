import './style.css';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { getCachedAgeRating, isAdultAgeRating, lookupAgeRating } from './services/ageRating';
import {
  FavoriteEntry,
  TrackPreference,
  WatchHistoryEntry,
  getWatchHistoryEntry,
  isFavorite,
  loadFavorites,
  loadParentalPin,
  loadProxyUrl,
  loadSavedSources,
  loadTrackPreference,
  loadWatchHistory,
  loadWatchProgress,
  normalizeMediaKey,
  removeFavorite,
  removeWatchHistoryEntry,
  saveParentalPin,
  saveProxyUrl,
  saveSources,
  saveTrackPreference,
  saveWatchHistoryEntry,
  toggleFavorite,
  updateWatchHistoryProgress,
  updateWatchHistoryTrackPref,
} from './services/storage';
import { DEFAULT_SOURCES, getAdapter } from './sources/registry';
import { MediaItem, SourceConfig, VideoStream } from './types';
import { SpatialNavigator } from './ui/navigation';
import { VideoPlayer } from './ui/player';

class CvsTvApp {
  private sources: SourceConfig[];
  private activeSourceId: string;
  private activeCategoryId = 'all';
  private activeCategoryPath = '';
  private activeSearchQuery = '';
  private viewMode: 'browse' | 'history' | 'favorites' = 'browse';
  private historyEntries: WatchHistoryEntry[] = [];
  private favoriteEntries: FavoriteEntry[] = [];
  private items: MediaItem[] = [];
  private isLoading = false;
  private isLoadingMore = false;
  private hasMorePages = true;
  private currentPage = 1;
  private loadGeneration = 0;
  private errorMsg = '';
  private lastFocusedCard: HTMLElement | null = null;

  private navigator: SpatialNavigator;
  private player!: VideoPlayer;
  private pinCancelHandler: (() => void) | null = null;
  private pinCanCancel = true;
  private liveZapGeneration = 0;

  constructor() {
    this.sources = loadSavedSources(DEFAULT_SOURCES);
    const enabledSources = this.getEnabledSources();
    this.activeSourceId =
      enabledSources.find((s) => s.id === 'fullhdfilmizlesene')?.id || enabledSources[0].id;
    this.resetActiveCategoryToFirst();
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
            <input type="search" id="search-input" class="search-input" placeholder="Arama" />
          </form>
          <button
            id="clear-search-btn"
            class="btn-secondary btn-icon hidden"
            aria-label="Aramayı temizle"
            title="Aramayı temizle"
            data-focusable="true"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
          <button id="favorites-btn" class="btn-secondary btn-icon topbar-fav-btn" aria-label="Favoriler" title="Favoriler" data-focusable="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
            </svg>
          </button>
          <button id="history-btn" class="btn-secondary btn-icon topbar-history-btn" aria-label="Geçmiş" title="Geçmiş" data-focusable="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>
              <path d="M3 3v5h5"></path>
              <path d="M12 7v5l3 2"></path>
            </svg>
          </button>
          <button id="settings-btn" class="btn-secondary btn-icon" aria-label="Ayarlar" title="Ayarlar" data-focusable="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
            </svg>
          </button>
        </div>
      </header>
      <div class="sticky-subbar">
        <div class="category-bar" id="category-bar"></div>
        <div class="search-summary hidden" id="search-summary"></div>
      </div>
      <main class="main-content">
        <div class="media-grid" id="media-grid"></div>
        <div class="grid-load-more hidden" id="grid-load-more"></div>
      </main>
      <div class="modal-overlay hidden" id="detail-modal"></div>
      <div class="modal-overlay hidden" id="settings-modal"></div>
      <div class="modal-overlay hidden pin-overlay" id="pin-modal"></div>
      <div class="player-overlay hidden" id="player-overlay"></div>
    `;

    const playerEl = document.querySelector<HTMLElement>('#player-overlay')!;
    this.player = new VideoPlayer(playerEl, () => {
      if (this.viewMode === 'history') {
        this.historyEntries = loadWatchHistory();
      } else if (this.viewMode === 'favorites') {
        this.favoriteEntries = loadFavorites();
      }
      const openModal = document.querySelector('#detail-modal:not(.hidden)');
      if (openModal) {
        const firstPlayable =
          openModal.querySelector<HTMLElement>('.episode-btn.last-watched') ||
          openModal.querySelector<HTMLElement>('.stream-btn') ||
          openModal.querySelector<HTMLElement>('.episode-btn');
        if (firstPlayable) {
          firstPlayable.focus();
          return;
        }
        this.navigator.focusFirst(openModal);
      } else {
        if (this.viewMode !== 'browse') {
          this.renderCategoryBar();
          this.renderGrid();
        }
        if (this.lastFocusedCard && document.body.contains(this.lastFocusedCard)) {
          this.lastFocusedCard.focus();
          if (typeof this.lastFocusedCard.scrollIntoView === 'function') {
            this.lastFocusedCard.scrollIntoView({ block: 'nearest' });
          }
        } else {
          this.navigator.focusFirst(document);
        }
      }
    });

    this.bindEvents();
    this.navigator.init();
    this.renderSourceTabs();
    this.renderCategoryBar();
    this.loadCategory();
    if (!loadParentalPin()) {
      void this.openPinModal({ mode: 'setup', canCancel: false });
    }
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

    searchInput.addEventListener('focus', () => {
      searchForm.classList.add('editing');
    });

    searchInput.addEventListener('blur', () => {
      searchForm.classList.remove('editing');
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

    const favoritesBtn = document.querySelector('#favorites-btn') as HTMLButtonElement | null;
    favoritesBtn?.addEventListener('click', () => this.openCollectionTab('favorites'));

    const historyBtn = document.querySelector('#history-btn') as HTMLButtonElement | null;
    historyBtn?.addEventListener('click', () => this.openCollectionTab('history'));

    settingsBtn.addEventListener('click', () => this.openSettingsModal());

    const mainContent = document.querySelector<HTMLElement>('.main-content');
    const gridEl = document.querySelector<HTMLElement>('#media-grid');
    if (gridEl) {
      gridEl.addEventListener('focusin', (e) => {
        const card = (e.target as HTMLElement | null)?.closest?.('.media-card') as HTMLElement | null;
        if (!card || card.dataset.index === undefined) return;
        const idx = Number(card.dataset.index);
        if (idx >= Math.max(0, this.items.length - 6)) {
          void this.loadNextPage();
        }
      });
    }
    if (mainContent) {
      mainContent.addEventListener('scroll', () => {
        if (mainContent.scrollTop + mainContent.clientHeight >= mainContent.scrollHeight - 250) {
          void this.loadNextPage();
        }
      });
    }

    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('backButton', () => {
        const playerOpen = !document.querySelector('#player-overlay')?.classList.contains('hidden');
        if (playerOpen) {
          if (this.player.isSpeedPanelOpen()) {
            this.player.closeSpeedPanel();
            return;
          }
          this.player.close();
          return;
        }
        const pinOpen = !document.querySelector('#pin-modal')?.classList.contains('hidden');
        if (pinOpen) {
          if (this.pinCanCancel && this.pinCancelHandler) {
            this.pinCancelHandler();
          }
          return;
        }
        const detailOpen = !document.querySelector('#detail-modal')?.classList.contains('hidden');
        const settingsOpen = !document.querySelector('#settings-modal')?.classList.contains('hidden');
        if (detailOpen || settingsOpen) {
          this.closeModals();
          return;
        }
        if (this.activeSearchQuery) {
          searchInput.value = '';
          this.clearSearch();
          return;
        }
        if (this.viewMode !== 'browse') {
          this.viewMode = 'browse';
          this.resetActiveCategoryToFirst();
          this.renderSourceTabs();
          this.renderCategoryBar();
          this.updateSearchUi();
          void this.loadCategory('source');
          return;
        }
        void CapApp.exitApp();
      });
    }
  }

  private getEnabledSources(): SourceConfig[] {
    const list = this.sources.filter((s) => s.enabled !== false);
    return list.length > 0 ? list : [this.sources[0]];
  }

  private getActiveSource(): SourceConfig {
    const enabled = this.getEnabledSources();
    return enabled.find((s) => s.id === this.activeSourceId) || enabled[0];
  }

  private resetActiveCategoryToFirst(): void {
    const adapter = getAdapter(this.activeSourceId);
    const categories = adapter?.getCategories ? adapter.getCategories() : [];
    const first = categories[0];
    this.activeCategoryId = first ? first.id : 'all';
    this.activeCategoryPath = first ? first.path : '';
  }

  private formatTimeShort(sec: number): string {
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  private rewriteUrlToBase(rawUrl: string, baseUrl: string): string {
    try {
      const target = new URL(rawUrl);
      const base = new URL(baseUrl);
      return `${base.origin}${target.pathname}${target.search}${target.hash}`;
    } catch {
      return rawUrl;
    }
  }

  private openCollectionTab(mode: 'history' | 'favorites'): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.activeSearchQuery = '';
    const searchInput = document.querySelector<HTMLInputElement>('#search-input');
    if (searchInput) searchInput.value = '';
    if (mode === 'history') {
      this.historyEntries = loadWatchHistory();
    } else {
      this.favoriteEntries = loadFavorites();
    }
    this.renderSourceTabs();
    const targetBtnId = mode === 'history' ? '#history-btn' : '#favorites-btn';
    document.querySelector<HTMLElement>(targetBtnId)?.focus();
    this.renderCategoryBar();
    this.updateSearchUi();
    this.renderGrid('source');
  }

  private renderSourceTabs(): void {
    const tabsEl = document.querySelector('#source-tabs')!;
    const sourceButtonsHtml = this.getEnabledSources()
      .map(
        (s) => `
        <button
          class="source-tab ${this.viewMode === 'browse' && s.id === this.activeSourceId ? 'active' : ''}"
          data-source-id="${s.id}"
          data-focusable="true"
        >${s.name}</button>
      `
      )
      .join('');
    tabsEl.innerHTML = sourceButtonsHtml;

    const favoritesBtn = document.querySelector('#favorites-btn');
    favoritesBtn?.classList.toggle('active', this.viewMode === 'favorites');
    const historyBtn = document.querySelector('#history-btn');
    historyBtn?.classList.toggle('active', this.viewMode === 'history');

    tabsEl.querySelectorAll<HTMLButtonElement>('.source-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.sourceId!;
        if (this.viewMode !== 'browse' || id !== this.activeSourceId) {
          this.viewMode = 'browse';
          this.activeSourceId = id;
          this.resetActiveCategoryToFirst();
          this.activeSearchQuery = '';
          const searchInput = document.querySelector<HTMLInputElement>('#search-input');
          if (searchInput) searchInput.value = '';
          this.renderSourceTabs();
          tabsEl.querySelector<HTMLElement>('.source-tab.active')?.focus();
          this.renderCategoryBar();
          this.updateSearchUi();
          this.loadCategory('source');
        }
      });
    });
  }

  private renderCategoryBar(): void {
    const barEl = document.querySelector('#category-bar');
    if (!barEl) return;

    if (this.viewMode === 'history') {
      barEl.innerHTML = `
        <div class="history-header-bar">
          <span class="history-title">İzleme Geçmişi (${this.historyEntries.length})</span>
        </div>
      `;
      return;
    }

    if (this.viewMode === 'favorites') {
      barEl.innerHTML = `
        <div class="history-header-bar">
          <span class="history-title">Favoriler (${this.favoriteEntries.length})</span>
        </div>
      `;
      return;
    }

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
        const activeBtn = barEl.querySelector<HTMLElement>('.category-tab.active');
        if (activeBtn) {
          activeBtn.focus();
          if (typeof activeBtn.scrollIntoView === 'function') {
            activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }
        this.updateSearchUi();
        this.loadCategory('category');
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
        const count =
          this.viewMode === 'history'
            ? this.filterCollectionEntries(this.historyEntries).length
            : this.viewMode === 'favorites'
              ? this.filterCollectionEntries(this.favoriteEntries).length
              : this.items.length;
        summaryEl.textContent = this.isLoading
          ? `"${this.activeSearchQuery}" sitede aranıyor...`
          : `"${this.activeSearchQuery}" için ${count} sonuç`;
      }
    } else {
      clearBtn?.classList.add('hidden');
      summaryEl?.classList.add('hidden');
    }
  }

  private filterCollectionEntries<T extends { item: MediaItem }>(entries: T[]): T[] {
    if (!this.activeSearchQuery) return entries;
    const q = this.activeSearchQuery.toLowerCase();
    return entries.filter((entry) => entry.item.title.toLowerCase().indexOf(q) !== -1);
  }

  private clearSearch(): void {
    this.activeSearchQuery = '';
    this.renderCategoryBar();
    this.updateSearchUi();
    if (this.viewMode !== 'browse') {
      this.renderGrid();
      return;
    }
    this.loadCategory();
  }

  private updateLoadMoreUi(): void {
    const el = document.querySelector('#grid-load-more');
    if (!el) return;
    if (this.viewMode === 'browse' && !this.activeSearchQuery && this.isLoadingMore) {
      el.textContent = 'Sonraki sayfa yükleniyor...';
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  private async loadCategory(focusMode: 'grid' | 'category' | 'source' = 'grid'): Promise<void> {
    this.loadGeneration += 1;
    const gen = this.loadGeneration;
    this.currentPage = 1;
    this.isLoadingMore = false;
    this.hasMorePages = this.viewMode === 'browse';
    this.updateLoadMoreUi();

    if (this.viewMode === 'history') {
      this.historyEntries = loadWatchHistory();
      this.renderCategoryBar();
      this.updateSearchUi();
      this.renderGrid(focusMode);
      return;
    }

    if (this.viewMode === 'favorites') {
      this.favoriteEntries = loadFavorites();
      this.renderCategoryBar();
      this.updateSearchUi();
      this.renderGrid(focusMode);
      return;
    }

    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    this.isLoading = true;
    this.errorMsg = '';
    this.updateSearchUi();
    this.renderGrid(focusMode);

    try {
      const firstPage = adapter.fetchCategory
        ? await adapter.fetchCategory(source.baseUrl, this.activeCategoryPath, 1)
        : await adapter.fetchHome(source.baseUrl, 1);
      if (gen !== this.loadGeneration) return;
      this.items = firstPage;
      this.hasMorePages = firstPage.length > 0;
    } catch (err) {
      if (gen !== this.loadGeneration) return;
      this.items = [];
      this.hasMorePages = false;
      this.errorMsg = `Bağlantı hatası (${source.baseUrl}): ${(err as Error).message}`;
    } finally {
      if (gen === this.loadGeneration) {
        this.isLoading = false;
        this.updateSearchUi();
        this.renderGrid(focusMode);
      }
    }
  }

  private async loadNextPage(): Promise<void> {
    if (
      this.isLoading ||
      this.isLoadingMore ||
      !this.hasMorePages ||
      this.viewMode !== 'browse' ||
      this.activeSearchQuery
    ) {
      return;
    }

    const source = this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    const gen = this.loadGeneration;
    const nextPage = this.currentPage + 1;
    this.isLoadingMore = true;
    this.updateLoadMoreUi();

    try {
      const nextItems = adapter.fetchCategory
        ? await adapter.fetchCategory(source.baseUrl, this.activeCategoryPath, nextPage)
        : await adapter.fetchHome(source.baseUrl, nextPage);
      if (gen !== this.loadGeneration) return;

      const existingUrls = new Set(this.items.map((item) => item.url));
      const freshItems = nextItems.filter((item) => !existingUrls.has(item.url));
      if (freshItems.length === 0) {
        this.hasMorePages = false;
        return;
      }

      const startIdx = this.items.length;
      this.currentPage = nextPage;
      this.items.push(...freshItems);
      this.appendCardsToGrid(freshItems, startIdx);
    } catch {
      if (gen === this.loadGeneration) {
        this.hasMorePages = false;
      }
    } finally {
      if (gen === this.loadGeneration) {
        this.isLoadingMore = false;
        this.updateLoadMoreUi();
      }
    }
  }

  private async performSearch(query: string): Promise<void> {
    this.loadGeneration += 1;
    const gen = this.loadGeneration;
    this.currentPage = 1;
    this.isLoadingMore = false;
    this.hasMorePages = false;
    this.updateLoadMoreUi();

    if (this.viewMode !== 'browse') {
      this.activeSearchQuery = query;
      this.updateSearchUi();
      this.renderGrid();
      return;
    }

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
      const found = await adapter.search(source.baseUrl, query);
      if (gen !== this.loadGeneration) return;
      this.items = found;
    } catch (err) {
      if (gen !== this.loadGeneration) return;
      this.items = [];
      this.errorMsg = `Arama hatası: ${(err as Error).message}`;
    } finally {
      if (gen === this.loadGeneration) {
        this.isLoading = false;
        this.updateSearchUi();
        this.renderGrid();
      }
    }
  }

  private getChannelInitials(title: string): string {
    const words = (title || '')
      .replace(/[^0-9A-Za-zÇĞİÖŞÜçğıöşü\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return 'TV';
    if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }

  private createTvCardMarkup(item: MediaItem, idx: number, isRadio = false): string {
    const initials = this.getChannelInitials(item.title);
    const hasPoster = Boolean(item.poster);
    const pillClass = isRadio ? 'tv-live-pill tv-live-pill--radio' : 'tv-live-pill';
    const pillText = isRadio ? 'RADYO' : 'CANLI';
    return `
      <div role="button" tabindex="0" class="media-card media-card--tv" data-index="${idx}" data-focusable="true">
        <div class="tv-logo-wrap">
          ${
            hasPoster
              ? `<img class="tv-logo-img" src="${item.poster}" alt="${item.title}" loading="lazy" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}" />`
              : ''
          }
          <div class="tv-logo-fallback" style="${hasPoster ? 'display:none' : 'display:flex'}">${initials}</div>
          <span class="${pillClass}"><span class="tv-live-dot"></span>${pillText}</span>
        </div>
        <div class="tv-card-info">
          <div class="tv-card-title">${item.title}</div>
        </div>
      </div>
    `;
  }

  private createMediaCardMarkup(item: MediaItem, idx: number): string {
    if (this.viewMode === 'browse' && (this.activeSourceId === 'canlitv' || this.activeSourceId === 'radyo')) {
      return this.createTvCardMarkup(item, idx, this.activeSourceId === 'radyo');
    }
    return `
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
    `;
  }

  private bindCardClicks(cards: Iterable<HTMLElement>): void {
    Array.from(cards).forEach((card) => {
      card.addEventListener('click', () => {
        this.lastFocusedCard = card;
        const idx = Number(card.dataset.index);
        if (this.viewMode === 'browse' && (this.activeSourceId === 'canlitv' || this.activeSourceId === 'radyo')) {
          void this.openLiveChannelDirect(this.items[idx], this.items, idx, this.activeSourceId);
          return;
        }
        this.openDetailModal(this.items[idx]);
      });
    });
  }

  private async openLiveChannelDirect(
    item: MediaItem,
    channelList: MediaItem[],
    channelIdx: number,
    sourceId = 'canlitv'
  ): Promise<void> {
    if (!item) return;
    this.liveZapGeneration += 1;
    const gen = this.liveZapGeneration;

    const source = this.sources.find((s) => s.id === sourceId) || this.getActiveSource();
    const adapter = getAdapter(source.id);
    if (!adapter) return;

    const isRadio = source.id === 'radyo';
    const liveChannels = channelList.map((ch) => ({ title: ch.title, poster: ch.poster }));
    const activeCatObj = adapter.getCategories
      ? adapter.getCategories().find((c) => c.id === this.activeCategoryId)
      : undefined;
    const liveCategoryName =
      this.viewMode === 'favorites'
        ? isRadio
          ? 'Favori Radyolar'
          : 'Favori Kanallar'
        : this.viewMode === 'history'
          ? 'Son İzlenenler'
          : activeCatObj?.name || (isRadio ? 'Radyo' : 'Canlı TV');

    const selectChannelAt = (targetIdx: number) => {
      if (targetIdx < 0 || targetIdx >= channelList.length) return;
      const nextItem = channelList[targetIdx];
      if (!nextItem) return;
      const targetCard = document.querySelector<HTMLElement>(
        `#media-grid .media-card[data-index="${targetIdx}"]`
      );
      if (targetCard) {
        this.lastFocusedCard = targetCard;
      }
      void this.openLiveChannelDirect(nextItem, channelList, targetIdx, sourceId);
    };

    const stepChannel =
      channelList.length > 1
        ? (delta: 1 | -1) => {
            const nextIdx = (channelIdx + delta + channelList.length) % channelList.length;
            selectChannelAt(nextIdx);
          }
        : undefined;

    this.player.showLoading(item.title, isRadio ? 'Radyo yayını bağlanıyor...' : 'Canlı yayın bağlanıyor...', {
      isLive: true,
      isRadio,
      radioPoster: item.poster,
      onChannelStep: stepChannel,
      liveChannels,
      activeChannelIndex: channelIdx,
      liveCategoryName,
      onSelectChannel: selectChannelAt,
    });

    try {
      const detail = await adapter.fetchDetail(source.baseUrl, item);
      if (gen !== this.liveZapGeneration) return;
      const overlayHidden = document.querySelector('#player-overlay')?.classList.contains('hidden');
      if (overlayHidden) return;

      if (!detail.streams || detail.streams.length === 0) {
        this.player.showStatus('Bu kanal için aktif yayın bulunamadı (CH▲/▼ ile diğer kanala geçin)', 4500);
        return;
      }

      this.player.play(detail.title, detail.streams[0], {
        referer: isRadio ? item.url : source.baseUrl,
        mediaId: detail.id,
        isLive: true,
        isRadio,
        radioPoster: detail.poster || item.poster,
        alternatives: detail.streams,
        activeStreamIndex: 0,
        onChannelStep: stepChannel,
        liveChannels,
        activeChannelIndex: channelIdx,
        liveCategoryName,
        onSelectChannel: selectChannelAt,
      });
    } catch (err) {
      if (gen !== this.liveZapGeneration) return;
      const overlayHidden = document.querySelector('#player-overlay')?.classList.contains('hidden');
      if (overlayHidden) return;
      this.player.showStatus(`Kanal açılamadı: ${(err as Error).message}`, 4500);
    }
  }

  private appendCardsToGrid(newItems: MediaItem[], startIdx: number): void {
    const gridEl = document.querySelector('#media-grid');
    if (!gridEl || newItems.length === 0) return;
    const temp = document.createElement('div');
    temp.innerHTML = newItems.map((item, offset) => this.createMediaCardMarkup(item, startIdx + offset)).join('');
    const createdCards = Array.from(temp.querySelectorAll<HTMLElement>('.media-card'));
    createdCards.forEach((card) => gridEl.appendChild(card));
    this.bindCardClicks(createdCards);
  }

  private applyFocusMode(focusMode: 'grid' | 'category' | 'source', gridEl: Element): void {
    if (document.querySelector('.modal-overlay:not(.hidden)')) {
      return;
    }
    if (focusMode === 'source') {
      const activeSource = document.querySelector<HTMLElement>(
        '.topbar .source-tab.active, .topbar .topbar-fav-btn.active, .topbar .topbar-history-btn.active'
      );
      if (activeSource && (!document.activeElement || document.activeElement === document.body)) {
        activeSource.focus();
      }
      return;
    }
    if (focusMode === 'category') {
      const activeCat = document.querySelector<HTMLElement>('#category-bar .category-tab.active');
      if (activeCat && (!document.activeElement || document.activeElement === document.body)) {
        activeCat.focus();
      }
      return;
    }
    if (gridEl.querySelector('.media-card')) {
      this.navigator.focusFirst(gridEl);
    } else {
      this.navigator.focusFirst();
    }
  }

  private renderGrid(focusMode: 'grid' | 'category' | 'source' = 'grid'): void {
    const gridEl = document.querySelector('#media-grid')!;
    const isTvGrid =
      this.viewMode === 'browse' && (this.activeSourceId === 'canlitv' || this.activeSourceId === 'radyo');
    gridEl.classList.toggle('media-grid--tv', isTvGrid);
    if (this.viewMode === 'history') {
      const entries = this.filterCollectionEntries(this.historyEntries);
      if (entries.length === 0) {
        gridEl.innerHTML = `
          <div class="empty-state">
            ${
              this.activeSearchQuery
                ? `"${this.activeSearchQuery}" için izleme geçmişinde sonuç bulunamadı.`
                : 'İzleme geçmişi boş. Bir film veya dizi izlediğinizde buradan kaldığınız yerden devam edebilirsiniz.'
            }
          </div>
        `;
        this.applyFocusMode(focusMode, gridEl);
        return;
      }

      gridEl.innerHTML = entries
        .map((entry, idx) => {
          const sourceObj = this.sources.find((s) => s.id === entry.sourceId);
          const sourceLabel = sourceObj ? sourceObj.name : entry.sourceId;
          const timeText = entry.positionSec >= 10 ? this.formatTimeShort(entry.positionSec) : '';
          const progressMeta = [entry.episodeTitle, timeText].filter(Boolean).join(' • ');
          const fallbackMeta = [entry.item.year, entry.item.rating ? `IMDb ${entry.item.rating}` : '']
            .filter(Boolean)
            .join(' • ');
          return `
            <div class="history-card-slot">
              <div role="button" tabindex="0" class="media-card" data-history-index="${idx}" data-history-key="${entry.key}" data-focusable="true">
                <div class="media-poster-wrap">
                  <img class="media-poster" src="${entry.item.poster}" alt="${entry.item.title}" />
                  <span class="media-badge">${sourceLabel}</span>
                </div>
                <div class="media-info">
                  <div class="media-title">${entry.item.title}</div>
                  <div class="media-meta">${progressMeta || fallbackMeta}</div>
                </div>
              </div>
              <button class="btn-secondary history-remove-btn" data-remove-index="${idx}" data-remove-key="${entry.key}" data-focusable="true">Geçmişten Sil</button>
            </div>
          `;
        })
        .join('');

      gridEl.querySelectorAll<HTMLElement>('.media-card').forEach((card) => {
        card.addEventListener('click', () => {
          this.lastFocusedCard = card;
          const idx = Number(card.dataset.historyIndex);
          const entry = entries[idx];
          if (entry) {
            if (entry.sourceId === 'canlitv') {
              const tvEntries = entries.filter((e) => e.sourceId === 'canlitv').map((e) => e.item);
              const tvIdx = Math.max(0, tvEntries.findIndex((t) => t.id === entry.item.id));
              void this.openLiveChannelDirect(entry.item, tvEntries, tvIdx, 'canlitv');
            } else {
              this.openDetailModal(entry.item, entry);
            }
          }
        });
      });

      gridEl.querySelectorAll<HTMLButtonElement>('.history-remove-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.removeKey;
          const removedIdx = Number(btn.dataset.removeIndex || 0);
          if (!key) return;
          removeWatchHistoryEntry(key);
          this.historyEntries = loadWatchHistory();
          this.renderCategoryBar();
          this.updateSearchUi();
          this.renderGrid();
          const remainingCards = gridEl.querySelectorAll<HTMLElement>('.media-card');
          if (remainingCards.length > 0) {
            const nextCard = remainingCards[Math.min(removedIdx, remainingCards.length - 1)];
            nextCard?.focus();
          } else {
            document.querySelector<HTMLElement>('#history-btn')?.focus();
          }
        });
      });

      this.applyFocusMode(focusMode, gridEl);
      return;
    }

    if (this.viewMode === 'favorites') {
      const entries = this.filterCollectionEntries(this.favoriteEntries);
      if (entries.length === 0) {
        gridEl.innerHTML = `
          <div class="empty-state">
            ${
              this.activeSearchQuery
                ? `"${this.activeSearchQuery}" için favorilerde sonuç bulunamadı.`
                : 'Henüz favori eklenmedi. Film veya dizi tanıtım kartındaki kalp düğmesiyle favorilere ekleyebilirsiniz.'
            }
          </div>
        `;
        this.applyFocusMode(focusMode, gridEl);
        return;
      }

      gridEl.innerHTML = entries
        .map((entry, idx) => {
          const sourceObj = this.sources.find((s) => s.id === entry.sourceId);
          const sourceLabel = sourceObj ? sourceObj.name : entry.sourceId;
          const meta = [entry.item.year, entry.item.rating ? `IMDb ${entry.item.rating}` : '']
            .filter(Boolean)
            .join(' • ');
          return `
            <div class="history-card-slot">
              <div role="button" tabindex="0" class="media-card" data-fav-index="${idx}" data-history-key="${entry.key}" data-focusable="true">
                <div class="media-poster-wrap">
                  <img class="media-poster" src="${entry.item.poster}" alt="${entry.item.title}" />
                  <span class="media-badge">${sourceLabel}</span>
                </div>
                <div class="media-info">
                  <div class="media-title">${entry.item.title}</div>
                  <div class="media-meta">${meta}</div>
                </div>
              </div>
              <button class="btn-secondary history-remove-btn" data-fav-remove-index="${idx}" data-fav-remove-key="${entry.key}" data-focusable="true">Favoriden Çıkar</button>
            </div>
          `;
        })
        .join('');

      gridEl.querySelectorAll<HTMLElement>('.media-card').forEach((card) => {
        card.addEventListener('click', () => {
          this.lastFocusedCard = card;
          const idx = Number(card.dataset.favIndex);
          const entry = entries[idx];
          if (entry) {
            if (entry.sourceId === 'canlitv') {
              const tvEntries = entries.filter((e) => e.sourceId === 'canlitv').map((e) => e.item);
              const tvIdx = Math.max(0, tvEntries.findIndex((t) => t.id === entry.item.id));
              void this.openLiveChannelDirect(entry.item, tvEntries, tvIdx, 'canlitv');
            } else {
              this.openDetailModal(entry.item, undefined, entry.sourceId);
            }
          }
        });
      });

      gridEl.querySelectorAll<HTMLButtonElement>('.history-remove-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.favRemoveKey;
          const removedIdx = Number(btn.dataset.favRemoveIndex || 0);
          if (!key) return;
          removeFavorite(key);
          this.favoriteEntries = loadFavorites();
          this.renderCategoryBar();
          this.updateSearchUi();
          this.renderGrid();
          const remainingCards = gridEl.querySelectorAll<HTMLElement>('.media-card');
          if (remainingCards.length > 0) {
            const nextCard = remainingCards[Math.min(removedIdx, remainingCards.length - 1)];
            nextCard?.focus();
          } else {
            document.querySelector<HTMLElement>('#favorites-btn')?.focus();
          }
        });
      });

      this.applyFocusMode(focusMode, gridEl);
      return;
    }

    if (this.isLoading) {
      gridEl.innerHTML = '<div class="empty-state">İçerikler yükleniyor...</div>';
      return;
    }

    if (this.items.length === 0) {
      gridEl.innerHTML = `
        <div class="empty-state">
          ${this.errorMsg || 'İçerik bulunamadı. Kaynak adresini sağ üstteki Ayarlar menüsünden güncelleyebilirsiniz.'}
        </div>
      `;
      this.applyFocusMode(focusMode, gridEl);
      return;
    }

    gridEl.innerHTML = this.items.map((item, idx) => this.createMediaCardMarkup(item, idx)).join('');
    this.bindCardClicks(gridEl.querySelectorAll<HTMLElement>('.media-card'));

    this.applyFocusMode(focusMode, gridEl);
  }

  private async openDetailModal(
    item: MediaItem,
    historyEntry?: WatchHistoryEntry,
    overrideSourceId?: string
  ): Promise<void> {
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

    const targetSourceId = overrideSourceId || historyEntry?.sourceId || this.activeSourceId;
    const source =
      this.sources.find((s) => s.id === targetSourceId) ||
      (targetSourceId === 'demo'
        ? {
            id: 'demo',
            name: 'Test Yayınları (HLS)',
            baseUrl: 'https://test-streams.mux.dev',
            enabled: true,
          }
        : this.getActiveSource());
    const adapter = getAdapter(source.id);
    if (!adapter) {
      modal.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>${item.title}</h2>
            <button class="btn-secondary" id="detail-close-btn" data-focusable="true">Kapat</button>
          </div>
          <div class="detail-desc">Bu içerik kaynağı artık desteklenmiyor veya kaldırılmış.</div>
        </div>
      `;
      modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());
      this.navigator.focusFirst(modal);
      return;
    }

    const targetItem =
      historyEntry || overrideSourceId
        ? { ...item, url: this.rewriteUrlToBase(item.url, source.baseUrl) }
        : item;

    try {
      const detail = await adapter.fetchDetail(source.baseUrl, targetItem);
      const remembered = historyEntry || getWatchHistoryEntry(detail.id) || getWatchHistoryEntry(item.id);
      const savedProgress = loadWatchProgress(detail.id);
      const savedMediaPref =
        loadTrackPreference(detail.id) || loadTrackPreference(item.id) || remembered?.trackPref || null;
      const isSeries = Boolean(
        (detail.seasons && detail.seasons.length > 0) || (detail.episodes && detail.episodes.length > 0)
      );
      let preferredSeriesLang: 'altyazi' | 'dublaj' =
        savedMediaPref?.streamLabel &&
        savedMediaPref.streamLabel.toLowerCase().includes('altyaz') &&
        !savedMediaPref.streamLabel.toLowerCase().includes('dublaj')
          ? 'altyazi'
          : 'dublaj';
      let userPickedSeriesLang = false;

      let currentSeasonUrl =
        detail.activeSeasonUrl || (detail.seasons && detail.seasons[0] ? detail.seasons[0].url : undefined);
      let currentEpisodes = detail.episodes || [];

      if (
        isSeries &&
        remembered &&
        remembered.seasonUrl &&
        detail.seasons &&
        detail.seasons.length > 0 &&
        adapter.fetchSeasonEpisodes
      ) {
        const rememberedSeasonKey = normalizeMediaKey(remembered.seasonUrl);
        const matchedSeason = detail.seasons.find(
          (s) => normalizeMediaKey(s.url) === rememberedSeasonKey
        );
        if (matchedSeason) {
          if (!currentSeasonUrl || normalizeMediaKey(currentSeasonUrl) !== rememberedSeasonKey) {
            try {
              currentEpisodes = await adapter.fetchSeasonEpisodes(source.baseUrl, matchedSeason.url);
            } catch {
              // Keep initial season episodes if fetch fails
            }
          }
          currentSeasonUrl = matchedSeason.url;
        }
      }

      const isLiveTv = source.id === 'canlitv' || detail.category === 'Canlı TV';
      const ageKind = isSeries ? 'SHOW' : 'MOVIE';
      const initialAgeRating = isLiveTv
        ? 'Genel İzleyici'
        : detail.ageRating || getCachedAgeRating(detail.title, detail.year, ageKind);

      const badges: string[] = [];
      if (isLiveTv) {
        badges.push('<span class="detail-badge badge-live">● CANLI YAYIN</span>');
      } else {
        if (detail.rating) badges.push(`<span class="detail-badge badge-imdb">IMDb ${detail.rating}</span>`);
        if (detail.year) badges.push(`<span class="detail-badge">${detail.year}</span>`);
        if (detail.duration) badges.push(`<span class="detail-badge">${detail.duration}</span>`);
        if (detail.quality) badges.push(`<span class="detail-badge">${detail.quality}</span>`);
        badges.push(
          `<span class="detail-badge badge-age" id="detail-age-badge">Yaş Sınırı: ${initialAgeRating || 'Kontrol ediliyor...'}</span>`
        );
        if (savedProgress && savedProgress.positionSec >= 10) {
          badges.push(
            `<span class="detail-badge badge-resume">Kaldığınız Yer: ${this.formatTimeShort(savedProgress.positionSec)}</span>`
          );
        } else if (isSeries && remembered && remembered.episodeTitle) {
          const timePart =
            remembered.positionSec >= 10 ? ` (${this.formatTimeShort(remembered.positionSec)})` : '';
          badges.push(
            `<span class="detail-badge badge-resume">Kaldığınız Bölüm: ${remembered.episodeTitle}${timePart}</span>`
          );
        }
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

      const streamsHtml =
        detail.streams.length > 0
          ? `<div class="detail-section-label">${
              isLiveTv
                ? 'Canlı Yayın Kaynakları (Oynatıcıda ▲ Yayın Değiştir)'
                : 'Dil / Kaynak Seçimi (Oynatıcıda ▲ Dil/Ses • ▼ Altyazı)'
            }</div>` +
            detail.streams
              .map(
                (s, i) =>
                  `<button class="btn-primary stream-btn" data-stream-idx="${i}" data-focusable="true">${s.label}</button>`
              )
              .join('')
          : isSeries
            ? ''
            : '<div class="detail-desc">Oynatılabilir yayın kaynağı bulunamadı.</div>';

      const seriesLangPrefHtml = isSeries
        ? `
          <div class="lang-pref-bar" id="series-lang-pref">
            <span class="detail-section-label">Dil Tercihi:</span>
            <button class="btn-secondary lang-btn${preferredSeriesLang === 'altyazi' ? ' active' : ''}" data-lang-pref="altyazi" data-focusable="true">Türkçe Altyazılı</button>
            <button class="btn-secondary lang-btn${preferredSeriesLang === 'dublaj' ? ' active' : ''}" data-lang-pref="dublaj" data-focusable="true">Türkçe Dublaj</button>
          </div>
        `
        : '';

      const seasonsHtml =
        detail.seasons && detail.seasons.length > 0
          ? `<div class="season-list" id="season-list">${detail.seasons
              .map(
                (s, idx) =>
                  `<button class="btn-secondary season-btn ${
                    (
                      currentSeasonUrl
                        ? normalizeMediaKey(s.url) === normalizeMediaKey(currentSeasonUrl)
                        : idx === 0
                    )
                      ? 'active'
                      : ''
                  }" data-season-url="${s.url}" data-focusable="true">${s.name}</button>`
              )
              .join('')}</div>`
          : '';

      let lastWatchedEpKey =
        remembered && remembered.episodeUrl ? normalizeMediaKey(remembered.episodeUrl) : '';

      const renderEpisodesMarkup = (eps: { title: string; url: string }[]) =>
        eps.length > 0
          ? eps
              .map((ep, idx) => {
                const epProg = loadWatchProgress(ep.url);
                const resumeLabel =
                  epProg && epProg.positionSec >= 10
                    ? ` (${this.formatTimeShort(epProg.positionSec)})`
                    : '';
                const isLast = Boolean(lastWatchedEpKey && normalizeMediaKey(ep.url) === lastWatchedEpKey);
                return `<button class="btn-secondary episode-btn${
                  isLast ? ' last-watched' : ''
                }" data-ep-idx="${idx}" data-ep-url="${ep.url}" data-ep-title="${ep.title}" data-focusable="true">${ep.title}${resumeLabel}</button>`;
              })
              .join('')
          : '<div class="detail-desc">Bu sezonda bölüm bulunamadı.</div>';

      const episodesHtml = isSeries
        ? `<div class="episode-list" id="episode-list">${renderEpisodesMarkup(currentEpisodes)}</div><div class="detail-desc hidden" id="episode-status"></div>`
        : '';

      const detailPosterHtml = isLiveTv
        ? `
          <div class="detail-poster-tv">
            ${
              detail.poster
                ? `<img class="detail-poster-tv-img" src="${detail.poster}" alt="${detail.title}" onerror="this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}" />`
                : ''
            }
            <div class="tv-logo-fallback tv-logo-fallback--detail" style="${detail.poster ? 'display:none' : 'display:flex'}">${this.getChannelInitials(detail.title)}</div>
          </div>
        `
        : `<img class="detail-poster" src="${detail.poster}" alt="${detail.title}" />`;

      const isFav = isFavorite(detail.id) || isFavorite(targetItem.id);
      modal.innerHTML = `
        <div class="modal-card ${isLiveTv ? 'modal-card--tv' : ''}">
          <div class="modal-header">
            <h2>${detail.title}</h2>
            <div class="modal-header-actions">
              <button
                class="btn-secondary btn-icon detail-fav-btn ${isFav ? 'active' : ''}"
                id="detail-fav-btn"
                aria-label="${isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}"
                title="${isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}"
                data-focusable="true"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                </svg>
              </button>
              <button class="btn-secondary" id="detail-close-btn" data-focusable="true">Kapat</button>
            </div>
          </div>
          <div class="detail-layout ${isLiveTv ? 'detail-layout--tv' : ''}">
            ${detailPosterHtml}
            <div class="detail-body">
              ${badges.length > 0 ? `<div class="detail-badges">${badges.join('')}</div>` : ''}
              <div class="detail-desc">${detail.description}</div>
              ${metaRows.length > 0 ? `<div class="detail-extra">${metaRows.join('')}</div>` : ''}
              ${seasonsHtml}
              ${seriesLangPrefHtml}
              ${episodesHtml}
              <div class="stream-list" id="stream-list">${streamsHtml}</div>
            </div>
          </div>
        </div>
      `;

      modal.querySelector('#detail-close-btn')?.addEventListener('click', () => this.closeModals());

      let resolvedAgeRating: string | undefined = initialAgeRating;
      let ageLookupPromise: Promise<string | undefined> = Promise.resolve(initialAgeRating);
      let adultUnlocked = false;

      if (!initialAgeRating) {
        const ageBadgeEl = modal.querySelector<HTMLElement>('#detail-age-badge');
        ageLookupPromise = lookupAgeRating(detail.title, detail.year, ageKind).then((resolvedAge) => {
          resolvedAgeRating = resolvedAge;
          if (ageBadgeEl && document.body.contains(ageBadgeEl)) {
            ageBadgeEl.textContent = `Yaş Sınırı: ${resolvedAge || 'Belirtilmemiş'}`;
          }
          return resolvedAge;
        });
      }

      const ensureAdultUnlocked = async (): Promise<boolean> => {
        if (adultUnlocked) return true;
        let finalAge = resolvedAgeRating;
        if (!finalAge) {
          try {
            finalAge = await Promise.race([
              ageLookupPromise,
              new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 2000)),
            ]);
          } catch {
            finalAge = undefined;
          }
        }
        if (!isAdultAgeRating(finalAge)) return true;
        if (!loadParentalPin()) {
          const setupOk = await this.openPinModal({ mode: 'setup', canCancel: true });
          if (!setupOk) return false;
        }
        const verified = await this.openPinModal({
          mode: 'verify',
          subtitle: detail.title,
          canCancel: true,
        });
        if (verified) {
          adultUnlocked = true;
        }
        return verified;
      };

      const buildHistoryItem = (): MediaItem => ({
        id: detail.id,
        title: detail.title,
        poster: detail.poster,
        url: targetItem.url,
        year: detail.year,
        rating: detail.rating,
        quality: detail.quality,
      });

      const detailFavBtn = modal.querySelector<HTMLButtonElement>('#detail-fav-btn');
      detailFavBtn?.addEventListener('click', () => {
        const nowFav = toggleFavorite(source.id, buildHistoryItem());
        detailFavBtn.classList.toggle('active', nowFav);
        const label = nowFav ? 'Favorilerden çıkar' : 'Favorilere ekle';
        detailFavBtn.setAttribute('aria-label', label);
        detailFavBtn.setAttribute('title', label);
      });

      modal.querySelectorAll<HTMLButtonElement>('#series-lang-pref .lang-btn').forEach((lBtn) => {
        lBtn.addEventListener('click', () => {
          preferredSeriesLang = lBtn.dataset.langPref === 'dublaj' ? 'dublaj' : 'altyazi';
          userPickedSeriesLang = true;
          modal.querySelectorAll('#series-lang-pref .lang-btn').forEach((b) => b.classList.remove('active'));
          lBtn.classList.add('active');
          const langPref: TrackPreference = {
            streamLabel: preferredSeriesLang === 'dublaj' ? 'Türkçe Dublaj' : 'Türkçe Altyazılı',
            subtitleLabel: preferredSeriesLang === 'dublaj' ? 'off' : undefined,
          };
          saveTrackPreference(detail.id, langPref);
          updateWatchHistoryTrackPref(detail.id, langPref);
        });
      });

      const playEpisodeAt = async (epIdx: number, fromAutoAdvance = false): Promise<void> => {
        if (epIdx < 0 || epIdx >= currentEpisodes.length || !adapter.fetchEpisodeStreams) return;
        if (!fromAutoAdvance) {
          const allowed = await ensureAdultUnlocked();
          if (!allowed) return;
        }
        const ep = currentEpisodes[epIdx];
        lastWatchedEpKey = normalizeMediaKey(ep.url);

        modal.querySelectorAll<HTMLButtonElement>('.episode-btn').forEach((b) => {
          const bKey = b.dataset.epUrl ? normalizeMediaKey(b.dataset.epUrl) : '';
          if (bKey === lastWatchedEpKey) {
            b.classList.add('last-watched');
          } else {
            b.classList.remove('last-watched');
          }
        });

        const statusEl = modal.querySelector('#episode-status');
        const streamListEl = modal.querySelector('#stream-list');
        if (statusEl) {
          statusEl.textContent = `${ep.title} kaynakları alınıyor...`;
          statusEl.classList.remove('hidden');
        }
        if (streamListEl) streamListEl.innerHTML = '';

        try {
          const epStreams = await adapter.fetchEpisodeStreams(source.baseUrl, ep.url);
          if (statusEl) statusEl.classList.add('hidden');
          if (epStreams.length === 0) {
            if (fromAutoAdvance) {
              this.player.close();
            }
            if (statusEl) {
              statusEl.textContent = 'Bu bölüm için oynatılabilir kaynak bulunamadı.';
              statusEl.classList.remove('hidden');
            }
            return;
          }

          const latestSeriesPref = loadTrackPreference(detail.id) || remembered?.trackPref || null;
          const savedEpPref = userPickedSeriesLang
            ? null
            : loadTrackPreference(ep.url) || latestSeriesPref;
          const preferredIdx = this.findPreferredStreamIndex(epStreams, savedEpPref, preferredSeriesLang);

          const startEpisodeStream = (streamIdx: number, customPref?: TrackPreference) => {
            const stream = epStreams[streamIdx];
            const initialPref: TrackPreference = customPref || { streamLabel: stream.label };
            const existingEpProg = loadWatchProgress(ep.url);
            saveTrackPreference(ep.url, initialPref);
            saveTrackPreference(detail.id, initialPref);
            saveWatchHistoryEntry({
              sourceId: source.id,
              item: buildHistoryItem(),
              episodeTitle: ep.title,
              episodeUrl: ep.url,
              seasonUrl: currentSeasonUrl,
              trackPref: initialPref,
              positionSec: existingEpProg ? existingEpProg.positionSec : 0,
              durationSec: existingEpProg ? existingEpProg.durationSec : 0,
            });

            const hasNextInSeason = epIdx + 1 < currentEpisodes.length;
            this.player.play(`${detail.title} - ${ep.title}`, stream, {
              referer: ep.url,
              mediaId: ep.url,
              alternatives: epStreams,
              activeStreamIndex: streamIdx,
              initialPreference: initialPref,
              onTrackPreferenceChange: (pref) => {
                saveTrackPreference(ep.url, pref);
                saveTrackPreference(detail.id, pref);
                updateWatchHistoryTrackPref(detail.id, pref);
              },
              onProgress: (pos, dur) => {
                updateWatchHistoryProgress(detail.id, pos, dur, ep.title, ep.url, currentSeasonUrl);
              },
              onEnded: hasNextInSeason
                ? () => {
                    const nextEp = currentEpisodes[epIdx + 1];
                    this.player.showStatus(`Sonraki bölüm: ${nextEp.title}`, 4000);
                    void playEpisodeAt(epIdx + 1, true);
                  }
                : undefined,
            });
          };

          if (streamListEl) {
            streamListEl.innerHTML =
              `<div class="detail-section-label" style="width:100%">Bölüm Dil / Altyazı Seçenekleri (Oynatıcıda ▲ Dil/Ses • ▼ Altyazı)</div>` +
              epStreams
                .map(
                  (s, i) =>
                    `<button class="btn-primary stream-btn" data-ep-stream-idx="${i}" data-focusable="true">${ep.title} • ${s.label}</button>`
                )
                .join('');
            streamListEl.querySelectorAll<HTMLButtonElement>('.stream-btn').forEach((sBtn) => {
              sBtn.addEventListener('click', () => {
                const sIdx = Number(sBtn.dataset.epStreamIdx);
                const picked = epStreams[sIdx];
                const matchingPref =
                  savedEpPref && savedEpPref.streamLabel?.toLowerCase() === picked.label.toLowerCase()
                    ? savedEpPref
                    : { streamLabel: picked.label };
                startEpisodeStream(sIdx, matchingPref);
              });
            });
          }

          startEpisodeStream(preferredIdx, savedEpPref || { streamLabel: epStreams[preferredIdx].label });
        } catch (epErr) {
          if (fromAutoAdvance) {
            this.player.close();
          }
          if (statusEl) {
            statusEl.textContent = `Bölüm yüklenemedi: ${(epErr as Error).message}`;
            statusEl.classList.remove('hidden');
          }
        }
      };

      const bindEpisodeButtons = () => {
        modal.querySelectorAll<HTMLButtonElement>('.episode-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const epIdx = Number(btn.dataset.epIdx);
            void playEpisodeAt(epIdx, false);
          });
        });
      };

      bindEpisodeButtons();

      modal.querySelectorAll<HTMLButtonElement>('.season-btn').forEach((sBtn) => {
        sBtn.addEventListener('click', async () => {
          if (!adapter.fetchSeasonEpisodes) return;
          const sUrl = sBtn.dataset.seasonUrl!;
          currentSeasonUrl = sUrl;
          modal.querySelectorAll('.season-btn').forEach((b) => b.classList.remove('active'));
          sBtn.classList.add('active');
          const epListEl = modal.querySelector('#episode-list');
          if (epListEl) epListEl.innerHTML = '<div class="detail-desc">Bölümler yükleniyor...</div>';
          try {
            currentEpisodes = await adapter.fetchSeasonEpisodes(source.baseUrl, sUrl);
            if (epListEl) {
              epListEl.innerHTML = renderEpisodesMarkup(currentEpisodes);
              bindEpisodeButtons();
              const targetEp =
                epListEl.querySelector<HTMLElement>('.episode-btn.last-watched') ||
                epListEl.querySelector<HTMLElement>('.episode-btn');
              targetEp?.focus();
            }
          } catch (sErr) {
            if (epListEl) {
              epListEl.innerHTML = `<div class="detail-desc">Sezon yüklenemedi: ${(sErr as Error).message}</div>`;
            }
          }
        });
      });

      modal.querySelectorAll<HTMLButtonElement>('.stream-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const allowed = await ensureAdultUnlocked();
          if (!allowed) return;
          const idx = Number(btn.dataset.streamIdx);
          const picked = detail.streams[idx];
          const currentMoviePref =
            loadTrackPreference(detail.id) || loadTrackPreference(item.id) || remembered?.trackPref || null;
          const initialMoviePref: TrackPreference =
            currentMoviePref &&
            (!currentMoviePref.streamLabel ||
              currentMoviePref.streamLabel.toLowerCase() === picked.label.toLowerCase())
              ? { ...currentMoviePref, streamLabel: picked.label }
              : { streamLabel: picked.label };
          saveTrackPreference(detail.id, initialMoviePref);
          const existingProg = isLiveTv ? null : loadWatchProgress(detail.id);
          if (!isLiveTv) {
            saveWatchHistoryEntry({
              sourceId: source.id,
              item: buildHistoryItem(),
              trackPref: initialMoviePref,
              positionSec: existingProg ? existingProg.positionSec : 0,
              durationSec: existingProg ? existingProg.durationSec : 0,
            });
          }
          this.player.play(detail.title, picked, {
            referer: source.baseUrl,
            mediaId: detail.id,
            isLive: isLiveTv,
            alternatives: detail.streams,
            activeStreamIndex: idx,
            initialPreference: initialMoviePref,
            onTrackPreferenceChange: (pref) => {
              saveTrackPreference(detail.id, pref);
              updateWatchHistoryTrackPref(detail.id, pref);
            },
            onProgress: isLiveTv
              ? undefined
              : (pos, dur) => {
                  updateWatchHistoryProgress(detail.id, pos, dur);
                },
          });
        });
      });

      const lastWatchedEpBtn = modal.querySelector<HTMLElement>('.episode-btn.last-watched');
      const preferredMovieStreamIdx =
        detail.streams.length > 0
          ? this.findPreferredStreamIndex(detail.streams, savedMediaPref, 'dublaj')
          : 0;
      const preferredMovieBtn =
        detail.streams.length > 0
          ? modal.querySelector<HTMLElement>(`.stream-btn[data-stream-idx="${preferredMovieStreamIdx}"]`)
          : null;
      const firstPlayable =
        lastWatchedEpBtn ||
        preferredMovieBtn ||
        modal.querySelector<HTMLElement>('.stream-btn') ||
        modal.querySelector<HTMLElement>('.episode-btn');
      if (firstPlayable) {
        firstPlayable.focus();
        if (lastWatchedEpBtn && typeof lastWatchedEpBtn.scrollIntoView === 'function') {
          lastWatchedEpBtn.scrollIntoView({ block: 'nearest' });
        }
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

  private async openSettingsModal(): Promise<void> {
    const modal = document.querySelector('#settings-modal')!;
    modal.classList.remove('hidden');

    const proxyUrl = loadProxyUrl();
    const demoAdapter = getAdapter('demo');
    const demoItems = demoAdapter ? await demoAdapter.fetchHome('').catch(() => []) : [];
    const itemsHtml = this.sources
      .map((s) => {
        const isEnabled = s.enabled !== false;
        const hasHostDigits = /\d+/.test(s.baseUrl.replace(/^https?:\/\//i, '').split('/')[0] || '');
        const incBtnHtml = hasHostDigits
          ? `<button class="btn-secondary settings-inc-btn" data-inc-source-id="${s.id}" title="Site adresindeki sayıyı 1 artır" data-focusable="true">+1</button>`
          : '';
        return `
        <div class="settings-item settings-row">
          <button
            type="button"
            class="btn-secondary settings-toggle-btn ${isEnabled ? 'active' : ''}"
            data-toggle-source-id="${s.id}"
            data-enabled="${isEnabled ? '1' : '0'}"
            title="Üst menüde göster / gizle"
            data-focusable="true"
          >${isEnabled ? 'Açık' : 'Kapalı'}</button>
          <div class="settings-input-box settings-name-box" tabindex="0" data-focusable="true">
            <input
              id="src-name-${s.id}"
              class="settings-input"
              type="text"
              tabindex="-1"
              readonly
              value="${s.name}"
              placeholder="Menü Adı"
              data-source-name-id="${s.id}"
            />
          </div>
          <div class="settings-input-box settings-url-box" tabindex="0" data-focusable="true">
            <input
              id="src-url-${s.id}"
              class="settings-input"
              type="text"
              tabindex="-1"
              readonly
              value="${s.baseUrl}"
              placeholder="https://..."
              data-source-url-id="${s.id}"
            />
          </div>
          ${incBtnHtml}
        </div>
      `;
      })
      .join('');

    const demoHtml =
      demoItems.length > 0
        ? `
          <div class="settings-section">
            <div class="settings-section-title">Test Videoları (HLS)</div>
            <div class="settings-test-list">
              ${demoItems
                .map(
                  (d, idx) =>
                    `<button class="btn-secondary settings-test-btn" data-demo-idx="${idx}" data-focusable="true">${d.title}</button>`
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h2>Ayarlar</h2>
          <button class="btn-secondary" id="settings-cancel-btn" data-focusable="true">Kapat</button>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">Kaynak Adları ve Adresleri (OK ile düzenleyin)</div>
          <div class="settings-list">
            ${itemsHtml}
            <div class="settings-item settings-row">
              <span class="settings-row-label">Proxy Adresi</span>
              <div class="settings-input-box settings-url-box" tabindex="0" data-focusable="true">
                <input
                  id="proxy-url-input"
                  class="settings-input"
                  type="text"
                  tabindex="-1"
                  readonly
                  value="${proxyUrl}"
                  placeholder="Boş = Doğrudan TV bağlantısı"
                />
              </div>
            </div>
          </div>
          <div class="settings-actions">
            <button class="btn-primary" id="settings-save-btn" data-focusable="true">Kaydet ve Yenile</button>
          </div>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">İçerik Kilidi</div>
          <div class="settings-list">
            <div class="settings-item settings-row">
              <span class="settings-row-label">4 Haneli Şifre</span>
              <button class="btn-secondary" id="settings-change-pin-btn" data-focusable="true">Şifreyi Değiştir</button>
              <span class="settings-pin-status" id="settings-pin-status"></span>
            </div>
          </div>
        </div>
        ${demoHtml}
      </div>
    `;

    modal.querySelectorAll<HTMLElement>('.settings-input-box').forEach((box) => {
      const input = box.querySelector<HTMLInputElement>('input');
      if (!input) return;

      const openKeyboard = () => {
        box.classList.add('editing');
        input.readOnly = false;
        input.focus();
        input.click();
      };

      const finishEditing = (restoreFocus: boolean) => {
        input.readOnly = true;
        box.classList.remove('editing');
        if (restoreFocus) {
          box.focus();
        }
      };

      box.addEventListener('click', () => {
        openKeyboard();
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.keyCode === 65376 || e.keyCode === 65385 || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          input.blur();
          finishEditing(true);
        }
      });

      input.addEventListener('blur', () => {
        finishEditing(false);
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('.settings-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const currentlyOn = btn.dataset.enabled === '1';
        if (currentlyOn) {
          const onCount = modal.querySelectorAll('.settings-toggle-btn[data-enabled="1"]').length;
          if (onCount <= 1) return; // Keep at least one menu option enabled
        }
        const nextOn = !currentlyOn;
        btn.dataset.enabled = nextOn ? '1' : '0';
        btn.textContent = nextOn ? 'Açık' : 'Kapalı';
        btn.classList.toggle('active', nextOn);
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('.settings-inc-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.incSourceId;
        if (!id) return;
        const urlInput = modal.querySelector<HTMLInputElement>(`#src-url-${id}`);
        if (!urlInput) return;
        const bumped = this.incrementHostnameNumber(urlInput.value);
        if (!bumped) return;
        urlInput.value = bumped;
        const target = this.sources.find((s) => s.id === id);
        if (target) {
          target.baseUrl = bumped;
          saveSources(this.sources);
        }
      });
    });

    modal.querySelector('#settings-cancel-btn')?.addEventListener('click', () => this.closeModals());
    const changePinBtn = modal.querySelector<HTMLButtonElement>('#settings-change-pin-btn');
    const pinStatusEl = modal.querySelector<HTMLElement>('#settings-pin-status');
    changePinBtn?.addEventListener('click', async () => {
      const mode = loadParentalPin() ? 'change' : 'setup';
      const changed = await this.openPinModal({ mode, canCancel: true });
      if (changed && pinStatusEl) {
        pinStatusEl.textContent = 'Şifre güncellendi';
      }
      changePinBtn.focus();
    });
    modal.querySelector('#settings-save-btn')?.addEventListener('click', () => {
      modal.querySelectorAll<HTMLButtonElement>('.settings-toggle-btn').forEach((btn) => {
        const id = btn.dataset.toggleSourceId!;
        const target = this.sources.find((s) => s.id === id);
        if (target) {
          target.enabled = btn.dataset.enabled === '1';
        }
      });
      modal.querySelectorAll<HTMLInputElement>('input[data-source-name-id]').forEach((input) => {
        const id = input.dataset.sourceNameId!;
        const target = this.sources.find((s) => s.id === id);
        if (target && input.value.trim()) {
          target.name = input.value.trim();
        }
      });
      modal.querySelectorAll<HTMLInputElement>('input[data-source-url-id]').forEach((input) => {
        const id = input.dataset.sourceUrlId!;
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
      const enabledSources = this.getEnabledSources();
      if (!enabledSources.some((s) => s.id === this.activeSourceId)) {
        this.activeSourceId = enabledSources[0].id;
        this.resetActiveCategoryToFirst();
      }
      this.closeModals();
      this.renderSourceTabs();
      this.renderCategoryBar();
      this.loadCategory();
    });

    modal.querySelectorAll<HTMLButtonElement>('.settings-test-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.demoIdx);
        const testItem = demoItems[idx];
        if (!testItem) return;
        this.closeModals();
        this.openDetailModal(testItem, undefined, 'demo');
      });
    });

    this.navigator.focusFirst(modal);
  }

  private closeModals(): void {
    document.querySelector('#detail-modal')?.classList.add('hidden');
    document.querySelector('#settings-modal')?.classList.add('hidden');
    if (this.viewMode !== 'browse') {
      const prevKey = this.lastFocusedCard?.dataset.historyKey;
      if (this.viewMode === 'history') {
        this.historyEntries = loadWatchHistory();
      } else {
        this.favoriteEntries = loadFavorites();
      }
      this.renderCategoryBar();
      this.renderGrid();
      if (prevKey) {
        const refreshedCard = Array.prototype.find.call(
          document.querySelectorAll<HTMLElement>('.media-card'),
          (el: HTMLElement) => el.dataset.historyKey === prevKey
        ) as HTMLElement | undefined;
        if (refreshedCard) {
          refreshedCard.focus();
          return;
        }
      }
    }
    if (this.lastFocusedCard && document.body.contains(this.lastFocusedCard)) {
      this.lastFocusedCard.focus();
      return;
    }
    this.navigator.focusFirst(document.querySelector('#media-grid') || document);
  }

  private incrementHostnameNumber(rawUrl: string): string | null {
    try {
      const u = new URL(rawUrl.trim());
      const nextHost = u.hostname.replace(/(\d+)(?!.*\d)/, (num) => String(Number(num) + 1));
      if (nextHost === u.hostname) return null;
      u.hostname = nextHost;
      return u.toString().replace(/\/+$/, '');
    } catch {
      return rawUrl.replace(/(\d+)(?!.*\d)/, (num) => String(Number(num) + 1));
    }
  }

  private findPreferredStreamIndex(
    streams: VideoStream[],
    pref?: TrackPreference | null,
    fallbackLang: 'altyazi' | 'dublaj' = 'dublaj'
  ): number {
    if (streams.length === 0) return 0;
    if (pref?.streamLabel) {
      const target = pref.streamLabel.toLowerCase();
      const exactIdx = streams.findIndex((s) => s.label.toLowerCase() === target);
      if (exactIdx >= 0) return exactIdx;
      if (target.includes('dublaj') && !target.includes('altyaz')) {
        const dubIdx = streams.findIndex(
          (s) => s.label.toLowerCase().includes('dublaj') && !s.label.toLowerCase().includes('altyaz')
        );
        if (dubIdx >= 0) return dubIdx;
      } else if (target.includes('ingilizce altyaz')) {
        const enIdx = streams.findIndex((s) => s.label.toLowerCase().includes('ingilizce altyaz'));
        if (enIdx >= 0) return enIdx;
      } else if (target.includes('türkçe altyaz')) {
        const trIdx = streams.findIndex((s) => s.label.toLowerCase().includes('türkçe altyaz'));
        if (trIdx >= 0) return trIdx;
      }
    }
    if (fallbackLang === 'dublaj') {
      const dubIdx = streams.findIndex(
        (s) => s.label.toLowerCase().includes('dublaj') && !s.label.toLowerCase().includes('altyaz')
      );
      if (dubIdx >= 0) return dubIdx;
    } else {
      const subIdx = streams.findIndex((s) => s.label.toLowerCase().includes('türkçe altyaz'));
      if (subIdx >= 0) return subIdx;
    }
    return 0;
  }

  private handleBack(): void {
    const pinOpen = !document.querySelector('#pin-modal')?.classList.contains('hidden');
    if (pinOpen) {
      if (this.pinCanCancel && this.pinCancelHandler) {
        this.pinCancelHandler();
      }
      return;
    }
    const detailOpen = !document.querySelector('#detail-modal')?.classList.contains('hidden');
    const settingsOpen = !document.querySelector('#settings-modal')?.classList.contains('hidden');
    if (detailOpen || settingsOpen) {
      this.closeModals();
    }
  }

  private openPinModal(options: {
    mode: 'setup' | 'verify' | 'change';
    subtitle?: string;
    canCancel: boolean;
  }): Promise<boolean> {
    const modal = document.querySelector<HTMLElement>('#pin-modal');
    if (!modal) return Promise.resolve(false);

    const prevFocus = document.activeElement as HTMLElement | null;
    this.pinCanCancel = options.canCancel;

    return new Promise<boolean>((resolve) => {
      let step: 'verify_old' | 'new_1' | 'new_2' | 'verify_unlock' =
        options.mode === 'setup'
          ? 'new_1'
          : options.mode === 'change'
            ? 'verify_old'
            : 'verify_unlock';
      let digits = '';
      let pendingNewPin = '';
      let errorText = '';

      const cleanup = (result: boolean) => {
        window.removeEventListener('keydown', onPinKeyDown, true);
        this.pinCancelHandler = null;
        this.pinCanCancel = true;
        modal.classList.add('hidden');
        modal.innerHTML = '';
        if (prevFocus && document.body.contains(prevFocus)) {
          prevFocus.focus();
        } else {
          this.navigator.focusFirst(document.querySelector('#media-grid') || document);
        }
        resolve(result);
      };

      this.pinCancelHandler = () => cleanup(false);

      const getStepPrompt = (): { title: string; subtitle: string } => {
        if (step === 'verify_old') {
          return {
            title: 'Şifre Değiştir',
            subtitle: 'Mevcut 4 haneli şifreyi girin',
          };
        }
        if (step === 'new_1') {
          return {
            title: options.mode === 'setup' ? 'İçerik Kilidi Şifresi' : 'Yeni Şifre',
            subtitle: 'İçerik kilidi için 4 haneli numerik şifre belirleyin',
          };
        }
        if (step === 'new_2') {
          return {
            title: 'Şifreyi Onayla',
            subtitle: 'Yeni 4 haneli şifreyi tekrar girin',
          };
        }
        return {
          title: 'İçerik Kilidi',
          subtitle: options.subtitle || 'İzlemek için 4 haneli şifreyi girin',
        };
      };

      const render = () => {
        const prompt = getStepPrompt();
        const dotsHtml = [0, 1, 2, 3]
          .map((i) => `<span class="pin-dot${i < digits.length ? ' filled' : ''}">${i < digits.length ? '●' : ''}</span>`)
          .join('');
        const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Sil', '0', options.canCancel ? 'İptal' : 'Temizle'];
        const keysHtml = keys
          .map((k) => {
            const action = k === 'Sil' ? 'del' : k === 'İptal' ? 'cancel' : k === 'Temizle' ? 'clear' : k;
            return `<button type="button" class="btn-secondary pin-key" data-pin-key="${action}" data-focusable="true">${k}</button>`;
          })
          .join('');

        modal.innerHTML = `
          <div class="modal-card pin-card">
            <div class="pin-header">
              <h2>${prompt.title}</h2>
              <p class="pin-subtitle">${prompt.subtitle}</p>
            </div>
            <div class="pin-dots">${dotsHtml}</div>
            <div class="pin-error">${errorText}</div>
            <div class="pin-keypad">${keysHtml}</div>
          </div>
        `;
        modal.classList.remove('hidden');

        modal.querySelectorAll<HTMLButtonElement>('.pin-key').forEach((btn) => {
          btn.addEventListener('click', () => {
            handleInput(btn.dataset.pinKey || '');
          });
        });
      };

      const focusKey = (keyVal: string) => {
        const btn = modal.querySelector<HTMLElement>(`.pin-key[data-pin-key="${keyVal}"]`);
        if (btn) btn.focus();
        else this.navigator.focusFirst(modal);
      };

      const processCompletePin = (entered: string) => {
        if (step === 'verify_unlock') {
          const saved = loadParentalPin();
          if (saved && entered === saved) {
            cleanup(true);
            return;
          }
          errorText = 'Hatalı şifre, tekrar deneyin.';
          digits = '';
          render();
          focusKey('1');
          return;
        }

        if (step === 'verify_old') {
          const saved = loadParentalPin();
          if (saved && entered === saved) {
            errorText = '';
            digits = '';
            step = 'new_1';
            render();
            focusKey('1');
            return;
          }
          errorText = 'Mevcut şifre hatalı.';
          digits = '';
          render();
          focusKey('1');
          return;
        }

        if (step === 'new_1') {
          pendingNewPin = entered;
          errorText = '';
          digits = '';
          step = 'new_2';
          render();
          focusKey('1');
          return;
        }

        if (step === 'new_2') {
          if (entered === pendingNewPin) {
            saveParentalPin(entered);
            cleanup(true);
            return;
          }
          errorText = 'Şifreler eşleşmedi, baştan girin.';
          pendingNewPin = '';
          digits = '';
          step = 'new_1';
          render();
          focusKey('1');
        }
      };

      const handleInput = (val: string) => {
        if (val === 'cancel') {
          if (options.canCancel) cleanup(false);
          return;
        }
        if (val === 'clear') {
          digits = '';
          errorText = '';
          render();
          focusKey('clear');
          return;
        }
        if (val === 'del') {
          if (digits.length > 0) {
            digits = digits.slice(0, -1);
            errorText = '';
            render();
            focusKey('del');
          }
          return;
        }
        if (/^\d$/.test(val) && digits.length < 4) {
          digits += val;
          errorText = '';
          render();
          if (digits.length === 4) {
            const entered = digits;
            window.setTimeout(() => processCompletePin(entered), 120);
          } else {
            focusKey(val);
          }
        }
      };

      const onPinKeyDown = (e: KeyboardEvent) => {
        if (e.key >= '0' && e.key <= '9') {
          e.preventDefault();
          e.stopPropagation();
          handleInput(e.key);
          return;
        }
        if (e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          handleInput('del');
          return;
        }
        if (e.keyCode === 10009 || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (options.canCancel) {
            cleanup(false);
          }
        }
      };

      window.addEventListener('keydown', onPinKeyDown, true);
      render();
      focusKey('1');
    });
  }
}

new CvsTvApp().mount();
