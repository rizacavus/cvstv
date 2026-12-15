export interface NavigationOptions {
  onBack?: () => void;
}

export class SpatialNavigator {
  private onBack?: () => void;

  constructor(options: NavigationOptions = {}) {
    this.onBack = options.onBack;
    this.handleKeyDown = this.handleKeyDown.bind(this);
  }

  public init(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener(
      'touchstart',
      () => {
        if (!document.documentElement.classList.contains('platform-android-tv')) {
          document.documentElement.classList.add('platform-touch');
          document.documentElement.classList.remove('platform-dpad');
        }
      },
      { passive: true }
    );
    try {
      const tizen = (
        window as unknown as {
          tizen?: {
            tvinputdevice?: {
              registerKeyBatch: (k: string[]) => void;
              registerKey?: (k: string) => void;
            };
          };
        }
      ).tizen;
      tizen?.tvinputdevice?.registerKeyBatch([
        'MediaPlayPause',
        'MediaPlay',
        'MediaPause',
        'MediaStop',
        'MediaFastForward',
        'MediaRewind',
        'ChannelUp',
        'ChannelDown',
      ]);
      const extraKeys = ['ColorF2Yellow', 'ColorF3Blue', 'Info'];
      for (const k of extraKeys) {
        try {
          tizen?.tvinputdevice?.registerKey?.(k);
        } catch {
          // Optional key on older Tizen models
        }
      }
    } catch {
      // Ignore on non-Tizen browsers
    }
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
  }

  public focusFirst(container: ParentNode = document): void {
    const focusables = this.getFocusables(container);
    if (focusables.length > 0) {
      focusables[0].focus();
    }
  }

  private getFocusables(container: ParentNode = document): HTMLElement[] {
    const nodes = Array.from(
      container.querySelectorAll<HTMLElement>('[data-focusable="true"]:not([disabled])')
    );
    return nodes.filter((el) => el.offsetParent !== null);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const playerOpen = !document.querySelector('#player-overlay')?.classList.contains('hidden');
    if (playerOpen) {
      return;
    }

    // Tizen Return keyCode is 10009; Escape / Backspace for desktop testing
    if (e.keyCode === 10009 || e.key === 'Escape') {
      if (this.onBack) {
        e.preventDefault();
        this.onBack();
      }
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (active && active.tagName === 'INPUT') {
      const input = active as HTMLInputElement;
      if (e.keyCode === 65376 || e.keyCode === 65385) {
        input.blur();
        return;
      }
      if (e.key === 'Enter') {
        return;
      }
      if (e.key === 'ArrowLeft' && (input.selectionStart ?? 0) > 0) {
        return;
      }
      if (e.key === 'ArrowRight' && (input.selectionEnd ?? 0) < input.value.length) {
        return;
      }
    }

    if (e.key === 'Enter' && active) {
      if (active.tagName !== 'INPUT' && active.tagName !== 'BUTTON') {
        e.preventDefault();
        active.click();
      }
      return;
    }

    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      return;
    }

    document.documentElement.classList.remove('platform-touch');
    document.documentElement.classList.add('platform-dpad');

    e.preventDefault();
    const modal =
      document.querySelector('#pin-modal:not(.hidden)') ||
      document.querySelector('.modal-overlay:not(.hidden)');
    const scope: ParentNode = modal || document;
    const focusables = this.getFocusables(scope);
    if (focusables.length === 0) return;

    if (!active || !focusables.includes(active)) {
      focusables[0].focus();
      return;
    }

    const next = this.findNextElement(active, focusables, e.key);
    if (next) {
      next.focus({ preventScroll: true });
      this.ensureVisible(next);
    }
  }

  private ensureVisible(el: HTMLElement): void {
    const mainContent = el.closest('.main-content') as HTMLElement | null;
    if (mainContent) {
      const mainRect = mainContent.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const margin = 24;
      if (elRect.top < mainRect.top + margin) {
        mainContent.scrollTop += elRect.top - (mainRect.top + margin);
      } else if (elRect.bottom > mainRect.bottom - margin) {
        mainContent.scrollTop += elRect.bottom - (mainRect.bottom - margin);
      }
      return;
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private findNextElement(
    current: HTMLElement,
    candidates: HTMLElement[],
    direction: string
  ): HTMLElement | null {
    const grid = current.closest('#media-grid');
    if (grid && direction === 'ArrowUp') {
      const gridCandidates = candidates.filter((el) => el.closest('#media-grid') === grid);
      const inGridUp = this.findDirectionalCandidate(current, gridCandidates, direction);
      if (inGridUp) return inGridUp;
      const nonGridCandidates = candidates.filter((el) => el.closest('#media-grid') !== grid);
      return this.findDirectionalCandidate(current, nonGridCandidates, direction);
    }

    if (!grid && direction === 'ArrowUp' && current.closest('.sticky-subbar')) {
      const topCandidates = candidates.filter((el) => !el.closest('.main-content'));
      return this.findDirectionalCandidate(current, topCandidates, direction);
    }

    if (current.closest('.modal-card') && (direction === 'ArrowUp' || direction === 'ArrowDown')) {
      return this.findNearestRowCandidate(current, candidates, direction);
    }

    return this.findDirectionalCandidate(current, candidates, direction);
  }

  private findNearestRowCandidate(
    current: HTMLElement,
    candidates: HTMLElement[],
    direction: 'ArrowUp' | 'ArrowDown'
  ): HTMLElement | null {
    const rect = current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const valid: { el: HTMLElement; dy: number; dxAbs: number }[] = [];
    for (const el of candidates) {
      if (el === current) continue;
      const r = el.getBoundingClientRect();
      const ex = r.left + r.width / 2;
      const ey = r.top + r.height / 2;
      const dy = direction === 'ArrowDown' ? ey - cy : cy - ey;
      if (dy > 10) {
        valid.push({ el, dy, dxAbs: Math.abs(ex - cx) });
      }
    }
    if (valid.length === 0) return null;

    let minDy = Infinity;
    for (const v of valid) {
      if (v.dy < minDy) minDy = v.dy;
    }

    // Stay strictly in the nearest vertical row band before considering horizontal alignment
    const rowBand = valid.filter((v) => v.dy <= minDy + 28);
    rowBand.sort((a, b) => a.dxAbs - b.dxAbs || a.dy - b.dy);
    return rowBand[0].el;
  }

  private findDirectionalCandidate(
    current: HTMLElement,
    candidates: HTMLElement[],
    direction: string
  ): HTMLElement | null {
    const rect = current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let bestSameRow: HTMLElement | null = null;
    let bestSameRowScore = Infinity;
    let bestAny: HTMLElement | null = null;
    let bestAnyScore = Infinity;

    const isHorizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';

    for (const el of candidates) {
      if (el === current) continue;
      const r = el.getBoundingClientRect();
      const ex = r.left + r.width / 2;
      const ey = r.top + r.height / 2;

      const dx = ex - cx;
      const dy = ey - cy;

      let isValid = false;
      let primaryDist = 0;
      let secondaryDist = 0;

      if (direction === 'ArrowRight' && dx > 10) {
        isValid = true;
        primaryDist = dx;
        secondaryDist = Math.abs(dy);
      } else if (direction === 'ArrowLeft' && dx < -10) {
        isValid = true;
        primaryDist = -dx;
        secondaryDist = Math.abs(dy);
      } else if (direction === 'ArrowDown' && dy > 10) {
        isValid = true;
        primaryDist = dy;
        secondaryDist = Math.abs(dx);
      } else if (direction === 'ArrowUp' && dy < -10) {
        isValid = true;
        primaryDist = -dy;
        secondaryDist = Math.abs(dx);
      }

      if (!isValid) continue;

      const score = primaryDist + secondaryDist * 2.5;
      if (isHorizontal) {
        const sameRowThreshold = Math.max(rect.height, r.height) * 0.75;
        if (Math.abs(dy) <= sameRowThreshold && score < bestSameRowScore) {
          bestSameRowScore = score;
          bestSameRow = el;
        }
      }
      if (score < bestAnyScore) {
        bestAnyScore = score;
        bestAny = el;
      }
    }

    if (isHorizontal) {
      return bestSameRow;
    }
    return bestAny;
  }
}
