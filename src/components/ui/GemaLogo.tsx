import React from 'react';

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
  const iconSize = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-12 h-12' : 'w-10 h-10';
  const titleClass =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  const markBoxClass =
    variant === 'on-dark'
      ? 'bg-white/15 border border-white/25 text-white backdrop-blur-sm'
      : 'gema-gradient text-white shadow-md shadow-[#4B0BDB]/25';

  const wordmarkClass =
    variant === 'on-dark'
      ? 'text-white'
      : variant === 'on-light'
        ? 'text-[#15151B]'
        : 'text-ink';

  const subClass =
    variant === 'on-dark'
      ? 'text-white/70'
      : 'text-muted';

  return (
    <div className="inline-flex items-center gap-3 min-w-0 select-none">
      <div
        className={`${iconSize} rounded-2xl flex items-center justify-center shrink-0 ${markBoxClass}`}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-[58%] h-[58%]"
          aria-hidden="true"
        >
          <path
            d="M9.5 5.5H22.5L28 12.5L16 27L4 12.5L9.5 5.5Z"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.14"
          />
          <path
            d="M4.5 12.5H27.5M10 5.8L12.5 12.5L16 26.5L19.5 12.5L22 5.8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      {!collapsed && (
        <div className="flex flex-col min-w-0">
          <span
            className={`font-display font-extrabold tracking-tight leading-none ${titleClass} ${wordmarkClass}`}
          >
            GEMA
          </span>
          {subtitle && (
            <span className={`text-[11px] font-medium truncate mt-1 ${subClass}`}>
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
