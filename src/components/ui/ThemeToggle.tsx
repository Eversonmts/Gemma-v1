import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { ThemeMode } from '../../hooks/useTheme';

interface ThemeToggleProps {
  theme: ThemeMode;
  onToggle: () => void;
  compact?: boolean;
  onGradient?: boolean;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  theme,
  onToggle,
  compact = false,
  onGradient = false,
}) => {
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? 'Ativar modo claro' : 'Ativar modo escuro'}
      title={isDark ? 'Modo Claro' : 'Modo Escuro'}
      className={
        onGradient
          ? 'inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/20 transition-colors cursor-pointer shrink-0'
          : 'inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-surface-2 hover:bg-primary-soft text-ink border border-border transition-colors cursor-pointer shrink-0'
      }
    >
      {isDark ? (
        <Sun className="w-4 h-4 text-amber-400" />
      ) : (
        <Moon className="w-4 h-4 text-primary" />
      )}
      {!compact && (
        <span className="hidden sm:inline text-xs font-semibold whitespace-nowrap">
          {isDark ? 'Claro' : 'Escuro'}
        </span>
      )}
    </button>
  );
};
