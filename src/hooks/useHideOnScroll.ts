import { useEffect, useRef, useState } from 'react';

export interface UseHideOnScrollOptions {
  /** Minimum scroll delta in pixels before toggling visibility (anti-jitter). */
  threshold?: number;
  /** Distance from top (px) where the bar must stay visible. */
  topOffset?: number;
  /** Distance from bottom (px) where the bar must stay visible. */
  bottomOffset?: number;
  /** Forces the bar visible and disables hiding (e.g., modal/drawer open). */
  disabled?: boolean;
  /** Optional internal scroll container element in addition to window. */
  scrollContainer?: HTMLElement | null;
  /** Value that forces the bar back into view when it changes (e.g., active tab). */
  resetKey?: unknown;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function getWindowScrollMetrics() {
  const doc = document.documentElement;
  const rawY = window.scrollY || doc.scrollTop || 0;
  const clientHeight = window.innerHeight || doc.clientHeight || 0;
  const scrollHeight = Math.max(doc.scrollHeight, document.body?.scrollHeight || 0);
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  return {
    y: Math.max(0, Math.min(rawY, maxScroll)),
    maxScroll,
  };
}

function getElementScrollMetrics(el: HTMLElement) {
  const rawY = el.scrollTop || 0;
  const clientHeight = el.clientHeight || 0;
  const scrollHeight = el.scrollHeight || 0;
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  return {
    y: Math.max(0, Math.min(rawY, maxScroll)),
    maxScroll,
  };
}

/**
 * Hides a fixed bottom navigation bar when scrolling down and reveals it
 * when scrolling up, at the top/bottom bounds, during input focus, or while
 * overlays/body scroll locks are active.
 */
export function useHideOnScroll({
  threshold = 10,
  topOffset = 64,
  bottomOffset = 24,
  disabled = false,
  scrollContainer = null,
  resetKey,
}: UseHideOnScrollOptions = {}): boolean {
  const [isHidden, setIsHidden] = useState(false);
  const isHiddenRef = useRef(false);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isBodyLocked, setIsBodyLocked] = useState(false);

  const shouldForceVisible = disabled || isInputFocused || isBodyLocked;

  const updateHidden = (next: boolean) => {
    if (isHiddenRef.current === next) return;
    isHiddenRef.current = next;
    setIsHidden(next);
  };

  // Reveal bar whenever caller changes resetKey (e.g. tab/route switch)
  useEffect(() => {
    updateHidden(false);
  }, [resetKey]);

  // Track focused text fields (virtual keyboard protection on mobile/PWA)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let rafId: number | null = null;

    const syncFocusState = () => {
      setIsInputFocused(isEditableElement(document.activeElement));
    };

    const handleFocusIn = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      syncFocusState();
    };

    const handleFocusOut = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncFocusState();
      });
    };

    syncFocusState();
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
    };
  }, []);

  // Track body scroll locks triggered by child modals/drawers
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncBodyLock = () => {
      setIsBodyLocked(document.body.style.overflow === 'hidden');
    };
    syncBodyLock();

    const observer = new MutationObserver(syncBodyLock);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['style'],
    });

    return () => {
      observer.disconnect();
    };
  }, []);

  // Force visible whenever a guard becomes active
  useEffect(() => {
    if (shouldForceVisible) {
      updateHidden(false);
    }
  }, [shouldForceVisible]);

  // Attach passive rAF-throttled scroll listeners to window and optional container
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (shouldForceVisible) return;

    let lastWindowY = getWindowScrollMetrics().y;
    let lastContainerY = scrollContainer ? getElementScrollMetrics(scrollContainer).y : 0;
    let windowRafId: number | null = null;
    let containerRafId: number | null = null;

    const processScroll = (
      y: number,
      maxScroll: number,
      prevY: number
    ): number => {
      if (maxScroll <= bottomOffset || y <= topOffset || y >= maxScroll - bottomOffset) {
        updateHidden(false);
        return y;
      }

      const delta = y - prevY;
      if (!isHiddenRef.current) {
        if (delta > threshold) {
          updateHidden(true);
          return y;
        }
        // Track upward movement so the next downward scroll measures cleanly
        return delta < 0 ? y : prevY;
      }

      if (delta < -threshold) {
        updateHidden(false);
        return y;
      }
      // Track downward movement so reversing upward reveals promptly after threshold
      return delta > 0 ? y : prevY;
    };

    const handleWindowScroll = () => {
      if (windowRafId !== null) return;
      windowRafId = requestAnimationFrame(() => {
        windowRafId = null;
        const { y, maxScroll } = getWindowScrollMetrics();
        lastWindowY = processScroll(y, maxScroll, lastWindowY);
      });
    };

    const handleContainerScroll = () => {
      if (!scrollContainer || containerRafId !== null) return;
      containerRafId = requestAnimationFrame(() => {
        containerRafId = null;
        const { y, maxScroll } = getElementScrollMetrics(scrollContainer);
        if (maxScroll <= 1) return;
        lastContainerY = processScroll(y, maxScroll, lastContainerY);
      });
    };

    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    if (scrollContainer) {
      scrollContainer.addEventListener('scroll', handleContainerScroll, { passive: true });
    }

    return () => {
      if (windowRafId !== null) cancelAnimationFrame(windowRafId);
      if (containerRafId !== null) cancelAnimationFrame(containerRafId);
      window.removeEventListener('scroll', handleWindowScroll);
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', handleContainerScroll);
      }
    };
  }, [bottomOffset, resetKey, scrollContainer, shouldForceVisible, threshold, topOffset]);

  return shouldForceVisible ? false : isHidden;
}
