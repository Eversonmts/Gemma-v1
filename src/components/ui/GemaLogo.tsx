import React, { useState } from 'react';
import { useSystemBranding } from '../../lib/systemBranding';

interface GemaLogoProps {
  variant?: 'on-dark' | 'on-light' | 'auto';
  collapsed?: boolean;
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
}

export const GemaLogo: React.FC<GemaLogoProps> = ({
  variant = 'auto',
  collapsed = false,
  size = 'md',
  subtitle,
}) => {
  const branding = useSystemBranding();
  const [logoError, setLogoError] = useState(false);

  const iconSize = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';
  const titleClass =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-[17px]';

  const markBoxClass =
    variant === 'on-dark'
      ? 'bg-white/15 border border-white/25 text-white backdrop-blur-sm'
      : 'gema-gradient text-white shadow-sm';

  const wordmarkClass =
    variant === 'on-dark'
      ? 'text-white'
      : variant === 'on-light'
        ? 'text-[#15151B]'
        : 'text-ink';

  const subClass =
    variant === 'on-dark' ? 'text-white/75' : 'text-muted';

  const showCustomLogo = Boolean(branding.logoUrl && !logoError);
  const resolvedSubtitle = subtitle ?? (collapsed ? undefined : branding.subtitle);
  const initials = (branding.name || 'LK')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'LK';

  return (
    <div className="inline-flex items-center gap-2.5 min-w-0 select-none">
      <div
        className={`${iconSize} rounded-xl flex items-center justify-center shrink-0 overflow-hidden ${
          showCustomLogo
            ? variant === 'on-dark'
              ? 'bg-white border border-white/25'
              : 'bg-surface border border-border'
            : markBoxClass
        }`}
      >
        {showCustomLogo ? (
          <img
            src={branding.logoUrl!}
            alt={branding.name}
            onError={() => setLogoError(true)}
            className="w-full h-full object-contain p-0.5"
          />
        ) : (
          <span className="font-display font-extrabold tracking-tight text-xs leading-none">
            {initials.slice(0, 2)}
          </span>
        )}
      </div>

      {!collapsed && (
        <div className="flex flex-col min-w-0">
          <span
            className={`font-display font-extrabold tracking-tight leading-none truncate ${titleClass} ${wordmarkClass}`}
          >
            {branding.name}
          </span>
          {resolvedSubtitle && (
            <span className={`text-[10.5px] font-medium truncate mt-0.5 ${subClass}`}>
              {resolvedSubtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
