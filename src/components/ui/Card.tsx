import React from 'react';

interface GemaCardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  variant?: 'default' | 'gradient' | 'tinted';
}

const PADDING_CLASSES = {
  none: '',
  sm: 'p-2.5 sm:p-3.5',
  md: 'p-3 sm:p-4',
  lg: 'p-3.5 sm:p-5',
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
      className={`rounded-xl sm:rounded-2xl transition-colors ${variantClass} ${PADDING_CLASSES[padding]} ${className}`}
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
      className={`text-left w-full min-w-0 rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 transition-all ${
        gradient
          ? 'gema-gradient-soft text-white border border-white/15 gema-elevated-shadow'
          : 'bg-surface text-ink border border-border gema-card-shadow'
      } ${onClick ? 'cursor-pointer hover:-translate-y-0.5 hover:border-primary/40' : ''}`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div
          className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 ${
            gradient ? 'bg-white/15 text-white border border-white/20' : ICON_TONE_CLASSES[tone]
          }`}
        >
          {icon}
        </div>
        {actionHint && (
          <span
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md truncate max-w-[110px] ${
              gradient ? 'bg-white/15 text-white/90' : 'bg-surface-2 text-muted'
            }`}
          >
            {actionHint}
          </span>
        )}
      </div>

      <p
        className={`mt-2 text-[11px] font-semibold leading-tight truncate ${
          gradient ? 'text-white/80' : 'text-muted'
        }`}
      >
        {label}
      </p>
      <p
        className={`mt-0.5 text-base sm:text-lg font-display font-bold font-mono-num tracking-tight leading-tight truncate ${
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
          className={`mt-0.5 text-[11px] leading-tight truncate ${
            gradient ? 'text-white/75' : 'text-muted'
          }`}
        >
          {helper}
        </p>
      )}
    </Tag>
  );
};
