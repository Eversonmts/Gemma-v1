import { useEffect } from 'react';

let activeScrollLockCount = 0;
let savedBodyOverflow: string | null = null;
let savedHtmlOverflow: string | null = null;

/**
 * Ref-counted body scroll lock for modals, drawers, and floating menus.
 * Safely supports stacked/nested overlays without prematurely unlocking.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked || typeof document === 'undefined') return;

    if (activeScrollLockCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      savedHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    activeScrollLockCount += 1;

    return () => {
      activeScrollLockCount = Math.max(0, activeScrollLockCount - 1);
      if (activeScrollLockCount === 0) {
        document.body.style.overflow = savedBodyOverflow ?? '';
        document.documentElement.style.overflow = savedHtmlOverflow ?? '';
        savedBodyOverflow = null;
        savedHtmlOverflow = null;
      }
    };
  }, [locked]);
}
