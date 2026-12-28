// Shared pointer/touch swipe-up gesture helper for dismissing floating HUD cards.

export interface SwipeDismissOptions {
  /** Sub-elements (e.g., card header and bottom drag handle) where upward drag always triggers swipe even if the card is scrollable. */
  alwaysDragEls?: readonly HTMLElement[];
  /** Upward travel in px required to dismiss on slow drag (default: 36). */
  thresholdPx?: number;
  /** Upward velocity in px/ms for quick flick dismissal after >= 16px upward travel (default: 0.45). */
  flickVelocityPxMs?: number;
}

export function bindSwipeUpDismiss(
  cardEl: HTMLElement,
  onDismiss: () => void,
  opts: SwipeDismissOptions = {},
): void {
  const alwaysDragEls = opts.alwaysDragEls ?? [];
  const thresholdPx = opts.thresholdPx ?? 36;
  const flickVelocityPxMs = opts.flickVelocityPxMs ?? 0.45;

  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let startMs = 0;
  let dragging = false;
  let lastDy = 0;
  let snapTimer: number | null = null;

  const resetStyles = () => {
    cardEl.style.transition = '';
    cardEl.style.transform = '';
    cardEl.style.opacity = '';
  };

  cardEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, select, option, input, textarea, a')) return;

    const isScrollable = cardEl.scrollHeight > cardEl.clientHeight + 2;
    const inAlwaysDrag = Boolean(target && alwaysDragEls.some((el) => el.contains(target)));
    if (isScrollable && !inAlwaysDrag) return;

    if (snapTimer !== null) {
      window.clearTimeout(snapTimer);
      snapTimer = null;
    }
    cardEl.style.transition = '';

    activePointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startMs = e.timeStamp;
    dragging = false;
    lastDy = 0;
  });

  cardEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!dragging) {
      if ((Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy)) || dy > 10) {
        activePointerId = null;
        return;
      }
      if (dy <= -8 && Math.abs(dy) > Math.abs(dx) * 1.15) {
        dragging = true;
        cardEl.style.transition = 'none';
        try {
          cardEl.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable or already lost.
        }
      }
    }

    if (dragging) {
      const clampedDy = Math.min(0, dy);
      lastDy = clampedDy;
      cardEl.style.transform = `translateY(${clampedDy}px)`;
      cardEl.style.opacity = String(Math.max(0.25, 1 + clampedDy / 140));
    }
  });

  const finish = (e: PointerEvent) => {
    if (e.pointerId !== activePointerId) return;
    const wasDragging = dragging;
    const dy = lastDy;
    const dt = Math.max(1, e.timeStamp - startMs);

    activePointerId = null;
    dragging = false;
    lastDy = 0;

    try {
      if (cardEl.hasPointerCapture(e.pointerId)) {
        cardEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors when pointer was already released.
    }

    if (!wasDragging) return;

    const velocityUp = -dy / dt;
    const shouldDismiss =
      e.type === 'pointerup' && (dy <= -thresholdPx || (dy <= -16 && velocityUp >= flickVelocityPxMs));

    if (shouldDismiss) {
      resetStyles();
      onDismiss();
    } else {
      cardEl.style.transition = 'transform 140ms ease-out, opacity 140ms ease-out';
      cardEl.style.transform = '';
      cardEl.style.opacity = '';
      snapTimer = window.setTimeout(() => {
        cardEl.style.transition = '';
        snapTimer = null;
      }, 160);
    }
  };

  cardEl.addEventListener('pointerup', finish);
  cardEl.addEventListener('pointercancel', finish);
}
