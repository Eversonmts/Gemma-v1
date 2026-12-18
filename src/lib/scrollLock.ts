import { useEffect } from 'react';

let activeLockCount = 0;
let prevBodyOverflow: string | null = null;
let prevHtmlOverflow: string | null = null;

export function lockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount === 0) {
    prevBodyOverflow = document.body.style.overflow;
    prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  activeLockCount += 1;
}

export function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount <= 0) {
    activeLockCount = 0;
    return;
  }
  activeLockCount -= 1;
  if (activeLockCount === 0) {
    document.body.style.overflow = prevBodyOverflow ?? '';
    document.documentElement.style.overflow = prevHtmlOverflow ?? '';
    prevBodyOverflow = null;
    prevHtmlOverflow = null;
  }
}

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [locked]);
}
