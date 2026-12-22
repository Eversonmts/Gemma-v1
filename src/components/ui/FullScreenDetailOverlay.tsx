import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { useBodyScrollLock } from '../../lib/scrollLock';

export interface FullScreenDetailOverlayProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  backLabel?: string;
  headerTone?: 'default' | 'gradient' | 'danger' | 'emerald';
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  children: React.ReactNode;
}

export const FullScreenDetailOverlay: React.FC<FullScreenDetailOverlayProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  backLabel = 'Voltar',
  headerTone = 'default',
  headerActions,
  footer,
  maxWidthClass = 'max-w-5xl',
  zIndexClass = 'z-50',
  children,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;

    // Instant scroll to top on both container and window so user never lands mid-page
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    try {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    } catch {
      window.scrollTo(0, 0);
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Do not close underlying full-screen view when a child ModalShell is open on top
      const openModals = document.querySelectorAll('[data-gema-modal="true"]');
      if (openModals.length > 0) return;
      // Only close the topmost full-screen overlay when stacked
      const openOverlays = document.querySelectorAll('[data-gema-fullscreen="true"]');
      if (
        openOverlays.length > 0 &&
        scrollContainerRef.current &&
        openOverlays[openOverlays.length - 1] !== scrollContainerRef.current
      ) {
        return;
      }
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const isGradient = headerTone === 'gradient';
  const isDanger = headerTone === 'danger';
  const isEmerald = headerTone === 'emerald';

  const headerBgClass = isGradient
    ? 'gema-gradient-soft text-white border-white/15'
    : isEmerald
      ? 'bg-emerald-600 dark:bg-emerald-700 text-white border-white/15'
      : isDanger
        ? 'bg-rose-50 dark:bg-rose-950/90 text-ink border-rose-200 dark:border-rose-900/60'
        : 'bg-surface/95 backdrop-blur-md text-ink border-border';

  const isDarkHeader = isGradient || isEmerald;

  const overlayContent = (
    <div
      ref={scrollContainerRef}
      data-gema-fullscreen="true"
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 ${zIndexClass} bg-canvas text-ink overflow-y-auto overflow-x-hidden flex flex-col`}
    >
      {/* Sticky Top Header with clear ← Voltar and × Fechar */}
      <header className={`sticky top-0 z-10 w-full border-b shrink-0 ${headerBgClass}`}>
        <div
          className={`w-full ${maxWidthClass} mx-auto px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2.5 min-h-[56px]`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              className={`h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                isDarkHeader
                  ? 'bg-white/15 hover:bg-white/25 text-white border border-white/20'
                  : 'bg-surface-2 hover:bg-border/70 text-ink border border-border'
              }`}
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>{backLabel}</span>
            </button>

            {icon && (
              <div
                className={`hidden sm:flex w-9 h-9 rounded-xl items-center justify-center shrink-0 ${
                  isDarkHeader
                    ? 'bg-white/15 text-white border border-white/20'
                    : isDanger
                      ? 'bg-rose-100 text-rose-600 dark:bg-rose-900/50 dark:text-rose-300'
                      : 'bg-primary-soft text-primary'
                }`}
              >
                {icon}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <h2
                className={`font-display text-sm sm:text-base font-extrabold leading-tight truncate ${
                  isDarkHeader ? 'text-white' : 'text-ink'
                }`}
              >
                {title}
              </h2>
              {subtitle && (
                <p
                  className={`text-[11px] leading-tight truncate mt-0.5 ${
                    isDarkHeader ? 'text-white/80' : 'text-muted'
                  }`}
                >
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar tela"
              title="Fechar"
              className={`w-9 h-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                isDarkHeader
                  ? 'text-white/90 hover:text-white hover:bg-white/15'
                  : 'text-muted hover:text-ink hover:bg-surface-2 border border-transparent hover:border-border'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className={`w-full ${maxWidthClass} mx-auto flex-1 px-3 sm:px-5 py-4 pb-20 sm:pb-10`}>
        {children}
      </main>

      {/* Optional Sticky Footer */}
      {footer && (
        <footer className="sticky bottom-0 z-10 w-full bg-surface/95 backdrop-blur-md border-t border-border pb-safe shrink-0">
          <div className={`w-full ${maxWidthClass} mx-auto px-3 sm:px-5 py-3`}>
            {footer}
          </div>
        </footer>
      )}
    </div>
  );

  return createPortal(overlayContent, document.body);
};
