import React from 'react';
import { LogOut, Users, X } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { UsuarioEquipe } from '../types/gema';
import { useBodyScrollLock } from '../lib/scrollLock';
import { PWAInstallButton } from './PWAHelpers';
import { Button } from './ui/Button';
import { TeamManagementPanel } from './TeamManagementPanel';

interface SettingsModalProps {
  isOpen: boolean;
  currentUser?: UsuarioEquipe | null;
  onClose: () => void;
  onConfigChanged: () => void;
  onLogout?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  currentUser = null,
  onClose,
  onConfigChanged,
  onLogout,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  useBodyScrollLock(isOpen && isAdmin);
  if (!isOpen || !isAdmin) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-full sm:max-w-2xl bg-surface text-ink rounded-t-3xl sm:rounded-3xl border border-border gema-elevated-shadow overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-4 sm:px-6 py-4 border-b border-border bg-surface flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-ink truncate">
                Equipe, Permissões &amp; Auditoria
              </h2>
              <p className="text-[11px] text-muted truncate">
                Controle de acessos, credenciais e histórico
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            {currentUser && onLogout && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<LogOut className="w-3.5 h-3.5 text-muted" />}
                onClick={() => {
                  onClose();
                  onLogout();
                }}
              >
                <span className="hidden sm:inline">Sair / Trocar Conta</span>
                <span className="sm:hidden">Sair</span>
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 sm:p-6">
          <TeamManagementPanel
            currentUser={currentUser}
            active={isOpen}
            onConfigChanged={onConfigChanged}
          />
        </div>
      </div>
    </div>
  );
};
