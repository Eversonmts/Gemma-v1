import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '../../lib/scrollLock';

interface ModalShellProps {
  open?: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';
  headerTone?: 'default' | 'gradient' | 'danger';
  children: React.ReactNode;
  footer?: React.ReactNode;
  zIndexClass?: string;
}

const MAX_WIDTH_MAP = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
  '3xl': 'sm:max-w-3xl',
};

export const ModalShell: React.FC<ModalShellProps> = ({
  open = true,
  onClose,
  title,
  subtitle,
  icon,
  maxWidth = 'lg',
  headerTone = 'default',
  children,
  footer,
  zIndexClass = 'z-[60]',
}) => {
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const isGradient = headerTone === 'gradient';
  const isDanger = headerTone === 'danger';

  const modalNode = (
    <div
      data-gema-modal="true"
      className={`fixed inset-0 ${zIndexClass} bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-x-hidden`}
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-full ${MAX_WIDTH_MAP[maxWidth]} bg-surface text-ink sm:rounded-3xl rounded-t-3xl border border-border gema-elevated-shadow overflow-hidden flex flex-col max-h-[92vh]`}
      >
        {(title || subtitle) && (
          <div
            className={`px-5 py-4 flex items-center justify-between gap-3 shrink-0 border-b ${
              isGradient
                ? 'gema-gradient-soft text-white border-white/15'
                : isDanger
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-ink border-rose-200 dark:border-rose-900/60'
                  : 'bg-surface border-border'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              {icon && (
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    isGradient
                      ? 'bg-white/15 text-white border border-white/20'
                      : isDanger
                        ? 'bg-rose-100 text-rose-600 dark:bg-rose-900/50 dark:text-rose-300'
                        : 'bg-primary-soft text-primary'
                  }`}
                >
                  {icon}
                </div>
              )}
              <div className="min-w-0">
                {title && (
                  <h2
                    className={`font-display font-bold text-base sm:text-lg leading-tight truncate ${
                      isGradient ? 'text-white' : 'text-ink'
                    }`}
                  >
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <p
                    className={`text-xs mt-0.5 truncate ${
                      isGradient ? 'text-white/75' : 'text-muted'
                    }`}
                  >
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela"
              className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                isGradient
                  ? 'text-white/80 hover:text-white hover:bg-white/15'
                  : 'text-muted hover:text-ink hover:bg-surface-2'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overflow-x-hidden">{children}</div>

        {footer && (
          <div className="px-5 py-4 border-t border-border bg-surface-2/60 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(modalNode, document.body);
};
