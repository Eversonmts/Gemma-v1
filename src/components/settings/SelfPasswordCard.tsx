import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { changeSelfPasswordApi } from '../../lib/teamRbacApi';
import { GemaCard } from '../ui/Card';
import { Button } from '../ui/Button';

export const SelfPasswordCard: React.FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      toast.error('Informe sua senha atual.');
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      toast.error('A nova senha deve ter pelo menos 8 caracteres com letras e números.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('A confirmação da nova senha não coincide.');
      return;
    }
    setSaving(true);
    try {
      const res = await changeSelfPasswordApi({ currentPassword, newPassword });
      if (!res.ok) {
        toast.error(res.error || 'Não foi possível alterar sua senha.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success(res.data?.message || 'Senha alterada com sucesso.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <GemaCard padding="md" className="space-y-3">
      <div className="flex items-start gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
          <KeyRound className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-ink">Minha Senha de Acesso</h2>
          <p className="text-[11px] text-muted">
            Altere sua própria senha confirmando a senha atual. A alteração é validada diretamente no servidor.
          </p>
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <div>
          <label className="block text-[11px] font-bold text-muted mb-1">Senha atual</label>
          <div className="relative">
            <input
              type={showCurrent ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Digite sua senha atual"
              className="w-full h-9 pl-3 pr-9 rounded-xl border border-border bg-surface text-xs text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="button"
              onClick={() => setShowCurrent((v) => !v)}
              aria-label={showCurrent ? 'Ocultar senha atual' : 'Mostrar senha atual'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
            >
              {showCurrent ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-muted mb-1">Nova senha</label>
          <div className="relative">
            <input
              type={showNew ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Mín. 8 chars (letras + números)"
              className="w-full h-9 pl-3 pr-9 rounded-xl border border-border bg-surface text-xs text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Ocultar nova senha' : 'Mostrar nova senha'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
            >
              {showNew ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-muted mb-1">Confirmar nova senha</label>
          <input
            type={showNew ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="Repita a nova senha"
            className="w-full h-9 px-3 rounded-xl border border-border bg-surface text-xs text-ink focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>

        <div className="md:col-span-3 flex items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            Senhas nunca são armazenadas em texto puro nem exibidas novamente.
          </span>
          <Button type="submit" size="sm" loading={saving}>
            Atualizar minha senha
          </Button>
        </div>
      </form>
    </GemaCard>
  );
};
