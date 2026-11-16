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
    try {
      const tizen = (window as unknown as { tizen?: { tvinputdevice?: { registerKeyBatch: (k: string[]) => void } } }).tizen;
      tizen?.tvinputdevice?.registerKeyBatch([
        'MediaPlayPause',
        'MediaPlay',
        'MediaPause',
        'MediaStop',
        'MediaFastForward',
        'MediaRewind',
      ]);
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
    // Tizen Return keyCode is 10009; Escape / Backspace for desktop testing
    if (e.keyCode === 10009 || e.key === 'Escape') {
      if (this.onBack) {
        e.preventDefault();
        this.onBack();
      }
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (active && active.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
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

    e.preventDefault();
    const modal = document.querySelector('.modal-overlay:not(.hidden)');
    const scope: ParentNode = modal || document;
    const focusables = this.getFocusables(scope);
    if (focusables.length === 0) return;

    if (!active || !focusables.includes(active)) {
      focusables[0].focus();
      return;
    }

    const next = this.findNextElement(active, focusables, e.key);
    if (next) {
      next.focus();
      next.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }

  private findNextElement(
    current: HTMLElement,
    candidates: HTMLElement[],
    direction: string
  ): HTMLElement | null {
    const rect = current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let best: HTMLElement | null = null;
    let bestScore = Infinity;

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
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }

    return best;
  }
}
