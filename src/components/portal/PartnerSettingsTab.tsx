import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  CreditCard,
  Image as ImageIcon,
  Printer,
  Save,
  Upload,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  getStoreOpenStatus,
  PIX_KEY_TYPE_OPTIONS,
  PRINT_DESTINATION_OPTIONS,
  savePartnerConfig,
  type DaySchedule,
  type PartnerCategory,
  type PartnerStoreConfig,
  type PixKeyType,
  type PrintDestination,
} from '../../lib/partnerConfigApi';

interface PartnerSettingsTabProps {
  parceiroId: string;
  config: PartnerStoreConfig;
  categorias: PartnerCategory[];
  onSaved: (next: PartnerStoreConfig) => void;
}

export const PartnerSettingsTab: React.FC<PartnerSettingsTabProps> = ({
  parceiroId,
  config,
  categorias,
  onSaved,
}) => {
  const [form, setForm] = useState<PartnerStoreConfig>(config);
  const [copiedPix, setCopiedPix] = useState(false);

  useEffect(() => {
    setForm(config);
  }, [config]);

  const openStatus = getStoreOpenStatus(form);

  const handleImageUpload = (
    field: 'logo_url' | 'capa_url',
    file: File | undefined
  ) => {
    if (!file) return;
    if (file.size > 1_500_000) {
      toast.error('Use uma imagem de até 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, [field]: reader.result as string }));
        toast.success(
          field === 'logo_url' ? 'Logo carregada!' : 'Capa carregada!'
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopyPix = async () => {
    if (!form.chave_pix.trim()) {
      toast.error('Cadastre uma chave Pix primeiro.');
      return;
    }
    try {
      await navigator.clipboard.writeText(form.chave_pix.trim());
      setCopiedPix(true);
      toast.success('Chave Pix copiada!');
      window.setTimeout(() => setCopiedPix(false), 1600);
    } catch {
      toast.error('Não foi possível copiar a chave Pix.');
    }
  };

  const updateDay = (diaSemana: number, patch: Partial<DaySchedule>) => {
    setForm((prev) => ({
      ...prev,
      expediente: prev.expediente.map((d) =>
        d.dia_semana === diaSemana ? { ...d, ...patch } : d
      ),
    }));
  };

  const updateCategoryPrintDest = (catId: string, dest: PrintDestination) => {
    setForm((prev) => ({
      ...prev,
      mapeamento_impressao_categoria: {
        ...prev.mapeamento_impressao_categoria,
        [catId]: dest,
      },
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = savePartnerConfig(parceiroId, {
      ...form,
      tempo_preparo_entrega_min: Math.max(5, Number(form.tempo_preparo_entrega_min) || 30),
      tempo_preparo_retirada_min: Math.max(5, Number(form.tempo_preparo_retirada_min) || 15),
    });
    onSaved(saved);
    toast.success('Configurações da loja salvas!');
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 pb-8">
      {/* Status do expediente em tempo real */}
      <div
        className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          openStatus.aberto
            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
            : 'bg-rose-50/70 border-rose-200 text-rose-950'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Clock
            className={`w-5 h-5 shrink-0 ${
              openStatus.aberto ? 'text-emerald-600' : 'text-rose-600'
            }`}
          />
          <div>
            <p className="text-sm font-extrabold">{openStatus.label}</p>
            <p className="text-xs opacity-80">{openStatus.detalhe}</p>
          </div>
        </div>
        <button
          type="submit"
          className="h-10 px-5 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <Save className="w-4 h-4" />
          <span>Salvar configurações</span>
        </button>
      </div>

      {/* 1. Identidade */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">Identidade da Loja</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">Nome de exibição</label>
            <input
              type="text"
              required
              value={form.nome_exibicao}
              onChange={(e) => setForm((p) => ({ ...p, nome_exibicao: e.target.value }))}
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
            />
          </div>

          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-bold text-[#334155]">Descrição completa</label>
            <textarea
              rows={2}
              value={form.descricao_completa}
              onChange={(e) =>
                setForm((p) => ({ ...p, descricao_completa: e.target.value }))
              }
              className="w-full p-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF] resize-none"
            />
          </div>

          {/* Logo URL / Upload */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#334155]">Logo (URL ou upload)</label>
            <div className="flex items-center gap-2">
              <div className="w-12 h-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden flex items-center justify-center shrink-0">
                {form.logo_url ? (
                  <img
                    src={form.logo_url}
                    alt="Logo"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xs font-extrabold text-[#64748B]">
                    {form.nome_exibicao.slice(0, 2).toUpperCase()}
                  </span>
                )}
              </div>
              <input
                type="text"
                value={form.logo_url}
                onChange={(e) => setForm((p) => ({ ...p, logo_url: e.target.value }))}
                placeholder="https://... ou envie imagem"
                className="flex-1 h-10 px-3 rounded-xl border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#0052FF]"
              />
              <label className="h-10 px-3 rounded-xl border border-[#DCE2EC] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleImageUpload('logo_url', e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          {/* Capa URL / Upload */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#334155]">Capa (URL ou upload)</label>
            <div className="flex items-center gap-2">
              <div className="w-20 h-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden flex items-center justify-center shrink-0">
                {form.capa_url ? (
                  <img
                    src={form.capa_url}
                    alt="Capa"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[10px] font-bold text-[#94A3B8]">Sem capa</span>
                )}
              </div>
              <input
                type="text"
                value={form.capa_url}
                onChange={(e) => setForm((p) => ({ ...p, capa_url: e.target.value }))}
                placeholder="https://... ou envie imagem"
                className="flex-1 h-10 px-3 rounded-xl border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#0052FF]"
              />
              <label className="h-10 px-3 rounded-xl border border-[#DCE2EC] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleImageUpload('capa_url', e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Pagamentos */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">Pagamentos & Pix</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">Tipo da chave Pix</label>
            <select
              value={form.tipo_chave_pix}
              onChange={(e) =>
                setForm((p) => ({ ...p, tipo_chave_pix: e.target.value as PixKeyType }))
              }
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
            >
              {PIX_KEY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-bold text-[#334155]">Chave Pix</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={form.chave_pix}
                onChange={(e) => setForm((p) => ({ ...p, chave_pix: e.target.value }))}
                placeholder="Informe a chave Pix da loja"
                className="flex-1 h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
              />
              <button
                type="button"
                onClick={() => void handleCopyPix()}
                className="h-10 px-3.5 rounded-xl border border-[#DCE2EC] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedPix ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedPix ? 'Copiada' : 'Copiar'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-bold text-[#334155]">Formas de recebimento aceitas</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(
              [
                { key: 'pix', label: 'Pix' },
                { key: 'dinheiro', label: 'Dinheiro' },
                { key: 'cartao_entrega', label: 'Cartão na entrega' },
                { key: 'link', label: 'Link de pagamento' },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className={`h-10 px-3 rounded-xl border text-xs font-bold flex items-center gap-2 cursor-pointer select-none transition-colors ${
                  form.formas_pagamento[opt.key]
                    ? 'bg-blue-50 border-[#0052FF]/40 text-[#0F172A]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={form.formas_pagamento[opt.key]}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      formas_pagamento: {
                        ...p.formas_pagamento,
                        [opt.key]: e.target.checked,
                      },
                    }))
                  }
                  className="w-4 h-4 accent-[#0052FF]"
                />
                <span className="truncate">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Tempos de preparo */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">Tempos de Preparo</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">
              Tempo para ENTREGA (minutos)
            </label>
            <input
              type="number"
              min="5"
              max="240"
              value={form.tempo_preparo_entrega_min}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  tempo_preparo_entrega_min: Number(e.target.value) || 0,
                }))
              }
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">
              Tempo para RETIRADA (minutos)
            </label>
            <input
              type="number"
              min="5"
              max="180"
              value={form.tempo_preparo_retirada_min}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  tempo_preparo_retirada_min: Number(e.target.value) || 0,
                }))
              }
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
            />
          </div>
        </div>
      </section>

      {/* 4. Expediente semanal */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Expediente Semanal (Seg a Dom)
          </h3>
          <span className="text-[11px] font-semibold text-[#64748B]">
            Fora do horário a loja exibe aviso de “Fechado”
          </span>
        </div>

        <div className="space-y-2">
          {form.expediente.map((day) => (
            <div
              key={day.dia_semana}
              className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                day.ativo
                  ? 'bg-[#FAFBFD] border-[#E6E9EF]'
                  : 'bg-[#F1F5F9]/70 border-[#E2E8F0] opacity-75'
              }`}
            >
              <label className="inline-flex items-center gap-2.5 min-w-[130px] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={day.ativo}
                  onChange={(e) => updateDay(day.dia_semana, { ativo: e.target.checked })}
                  className="w-4 h-4 accent-[#0052FF]"
                />
                <span className="text-xs font-extrabold text-[#0F172A]">{day.label}</span>
              </label>

              {day.ativo ? (
                <div className="flex items-center gap-2 text-xs">
                  <input
                    type="time"
                    value={day.abertura}
                    onChange={(e) => updateDay(day.dia_semana, { abertura: e.target.value })}
                    className="h-9 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-bold tabular-nums"
                  />
                  <span className="text-[#64748B] font-semibold">às</span>
                  <input
                    type="time"
                    value={day.fechamento}
                    onChange={(e) =>
                      updateDay(day.dia_semana, { fechamento: e.target.value })
                    }
                    className="h-9 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-bold tabular-nums"
                  />
                </div>
              ) : (
                <span className="text-xs font-bold text-rose-600">Folga / Fechado</span>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 5. Impressão */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Printer className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Impressão & Destinos por Categoria
          </h3>
        </div>

        <div className="space-y-1 max-w-sm">
          <label className="text-xs font-bold text-[#334155]">
            Destino padrão da loja
          </label>
          <select
            value={form.destino_impressao_padrao}
            onChange={(e) =>
              setForm((p) => ({
                ...p,
                destino_impressao_padrao: e.target.value as PrintDestination,
              }))
            }
            className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
          >
            {PRINT_DESTINATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-bold text-[#334155]">
            Mapeamento por categoria
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {categorias.map((cat) => (
              <div
                key={cat.id}
                className="p-3 rounded-xl border border-[#E6E9EF] bg-[#FAFBFD] flex items-center justify-between gap-2"
              >
                <span className="text-xs font-extrabold text-[#0F172A] truncate">
                  {cat.nome}
                </span>
                <select
                  value={
                    form.mapeamento_impressao_categoria[cat.id] ||
                    cat.destino_impressao
                  }
                  onChange={(e) =>
                    updateCategoryPrintDest(cat.id, e.target.value as PrintDestination)
                  }
                  className="h-8 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold"
                >
                  {PRINT_DESTINATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="flex justify-end">
        <button
          type="submit"
          className="h-11 px-6 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors"
        >
          <Save className="w-4 h-4" />
          <span>Salvar todas as configurações</span>
        </button>
      </div>
    </form>
  );
};
