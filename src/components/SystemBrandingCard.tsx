import React, { useRef, useState } from 'react';
import { RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { GemaCard } from './ui/Card';
import { Button } from './ui/Button';
import {
  DEFAULT_SYSTEM_BRANDING,
  getSystemBranding,
  resetSystemBranding,
  saveSystemBranding,
} from '../lib/systemBranding';

export const SystemBrandingCard: React.FC = () => {
  const initial = getSystemBranding();
  const [name, setName] = useState(initial.name);
  const [subtitle, setSubtitle] = useState(initial.subtitle);
  const [logoUrl, setLogoUrl] = useState<string | null>(initial.logoUrl);
  const [logoInput, setLogoInput] = useState(
    initial.logoUrl && !initial.logoUrl.startsWith('data:') ? initial.logoUrl : ''
  );
  const [primaryColor, setPrimaryColor] = useState(initial.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(initial.secondaryColor);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem válido (PNG, JPG, SVG ou WebP).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('A logo deve ter no máximo 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrl(reader.result);
        setLogoInput('');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedLogo = logoInput.trim() || logoUrl;
    const saved = saveSystemBranding({
      name: name.trim() || DEFAULT_SYSTEM_BRANDING.name,
      subtitle: subtitle.trim(),
      logoUrl: resolvedLogo,
      primaryColor,
      secondaryColor,
    });
    setName(saved.name);
    setSubtitle(saved.subtitle);
    setLogoUrl(saved.logoUrl);
    toast.success('Identidade do sistema salva.');
  };

  const handleReset = () => {
    const def = resetSystemBranding();
    setName(def.name);
    setSubtitle(def.subtitle);
    setLogoUrl(null);
    setLogoInput('');
    setPrimaryColor(def.primaryColor);
    setSecondaryColor(def.secondaryColor);
    toast.success('Identidade restaurada para LojaKi — Gestão Comercial.');
  };

  return (
    <GemaCard padding="sm" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-ink">
            Identidade do Sistema ({DEFAULT_SYSTEM_BRANDING.name})
          </h2>
          <p className="text-[11px] text-muted">
            Personaliza nome, logo e cores do sistema. Não altera o nome nem a marca das empresas clientes no Micro SaaS.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="h-7 px-2.5 rounded-lg border border-border bg-surface-2 hover:border-primary/40 text-[11px] font-bold text-muted hover:text-ink inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Restaurar padrão</span>
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="block text-[11px] font-bold text-muted">
              Nome comercial do sistema
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="LojaKi"
              maxLength={60}
              className="w-full h-9 px-3 rounded-lg bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-bold text-muted">
              Subtítulo institucional
            </label>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Gestão Comercial"
              maxLength={80}
              className="w-full h-9 px-3 rounded-lg bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl bg-surface-2/60 border border-border">
          <div className="w-14 h-14 rounded-xl bg-surface border border-border flex items-center justify-center overflow-hidden shrink-0">
            {logoInput.trim() || logoUrl ? (
              <img
                src={logoInput.trim() || logoUrl!}
                alt="Prévia da logo"
                className="w-full h-full object-contain p-1"
              />
            ) : (
              <span className="font-display font-extrabold text-sm text-primary">
                {(name || 'LK').slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3 rounded-lg bg-surface border border-border hover:border-primary/45 text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-primary" />
                <span>{logoUrl ? 'Trocar logo' : 'Enviar logo'}</span>
              </button>
              {(logoUrl || logoInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setLogoUrl(null);
                    setLogoInput('');
                  }}
                  className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover</span>
                </button>
              )}
            </div>
            <input
              type="url"
              value={logoInput}
              onChange={(e) => setLogoInput(e.target.value)}
              placeholder="Ou cole a URL pública da logo (https://...)"
              className="w-full h-8 px-2.5 rounded-lg bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-surface-2/60 border border-border cursor-pointer">
            <span className="text-xs font-semibold text-ink">Cor primária</span>
            <input
              type="color"
              value={primaryColor}
              onChange={(e) => setPrimaryColor(e.target.value)}
              className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
            />
          </label>
          <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-surface-2/60 border border-border cursor-pointer">
            <span className="text-xs font-semibold text-ink">Cor secundária</span>
            <input
              type="color"
              value={secondaryColor}
              onChange={(e) => setSecondaryColor(e.target.value)}
              className="w-7 h-7 rounded border border-border cursor-pointer bg-transparent"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="gradient"
            size="sm"
            leftIcon={<Save className="w-3.5 h-3.5" />}
            className="h-8 px-3 text-xs rounded-lg"
          >
            Salvar identidade do sistema
          </Button>
        </div>
      </form>
    </GemaCard>
  );
};
