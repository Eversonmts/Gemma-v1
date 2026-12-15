import React from 'react';

interface GemaCardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  variant?: 'default' | 'gradient' | 'tinted';
}

const PADDING_CLASSES = {
  none: '',
  sm: 'p-4',
  md: 'p-5 sm:p-6',
  lg: 'p-6 sm:p-7',
};

export const GemaCard: React.FC<GemaCardProps> = ({
  children,
  className = '',
  padding = 'md',
  variant = 'default',
}) => {
  const variantClass =
    variant === 'gradient'
      ? 'gema-gradient-soft text-white border border-white/15 gema-elevated-shadow'
      : variant === 'tinted'
        ? 'bg-surface-2 text-ink border border-border'
        : 'bg-surface text-ink border border-border gema-card-shadow';

  return (
    <div
      className={`rounded-3xl transition-colors ${variantClass} ${PADDING_CLASSES[padding]} ${className}`}
    >
      {children}
    </div>
  );
};

interface StatCardProps {
  label: string;
  value: string;
  helper?: string;
  icon: React.ReactNode;
  tone?: 'purple' | 'success' | 'warning' | 'danger' | 'neutral';
  gradient?: boolean;
  onClick?: () => void;
  actionHint?: string;
}

const ICON_TONE_CLASSES = {
  purple: 'bg-primary-soft text-primary',
  success:
    'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
  warning:
    'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
  danger:
    'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
  neutral: 'bg-surface-2 text-muted',
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  helper,
  icon,
  tone = 'purple',
  gradient = false,
  onClick,
  actionHint,
}) => {
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`text-left w-full rounded-3xl p-5 transition-all ${
        gradient
          ? 'gema-gradient-soft text-white border border-white/15 gema-elevated-shadow'
          : 'bg-surface text-ink border border-border gema-card-shadow'
      } ${onClick ? 'cursor-pointer hover:-translate-y-0.5 hover:border-primary/40' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
            gradient ? 'bg-white/15 text-white border border-white/20' : ICON_TONE_CLASSES[tone]
          }`}
        >
          {icon}
        </div>
        {actionHint && (
          <span
            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
              gradient ? 'bg-white/15 text-white/90' : 'bg-surface-2 text-muted'
            }`}
          >
            {actionHint}
          </span>
        )}
      </div>

      <p
        className={`mt-4 text-xs font-semibold tracking-wide ${
          gradient ? 'text-white/75' : 'text-muted'
        }`}
      >
        {label}
      </p>
      <p
        className={`mt-1.5 text-2xl sm:text-[26px] font-display font-bold font-mono-num tracking-tight leading-tight ${
          gradient
            ? 'text-white'
            : tone === 'danger'
              ? 'text-danger'
              : tone === 'success'
                ? 'text-success'
                : 'text-ink'
        }`}
      >
        {value}
      </p>
      {helper && (
        <p
          className={`mt-1.5 text-xs leading-snug ${
            gradient ? 'text-white/75' : 'text-muted'
          }`}
        >
          {helper}
        </p>
      )}
    </Tag>
  );
};
