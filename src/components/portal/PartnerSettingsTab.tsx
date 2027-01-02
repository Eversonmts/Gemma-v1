import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  CreditCard,
  Image as ImageIcon,
  KeyRound,
  MessageCircle,
  Printer,
  Save,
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
import {
  deriveDefaultPartnerLogin,
  getPartnerSimpleCredentials,
  isValidSimplePassword,
  normalizePartnerLogin,
  portalAtualizarMidiaParceiro,
  portalAtualizarWhatsappParceiro,
  savePartnerSimpleCredentials,
} from '../../lib/portalApi';
import { AutoCropImageUploader } from './AutoCropImageUploader';

interface PartnerSettingsTabProps {
  parceiroId: string;
  parceiroSlug: string;
  config: PartnerStoreConfig;
  categorias: PartnerCategory[];
  onSaved: (next: PartnerStoreConfig) => void;
}

export const PartnerSettingsTab: React.FC<PartnerSettingsTabProps> = ({
  parceiroId,
  parceiroSlug,
  config,
  categorias,
  onSaved,
}) => {
  const [form, setForm] = useState<PartnerStoreConfig>(config);
  const [copiedPix, setCopiedPix] = useState(false);

  const [loginLoja, setLoginLoja] = useState<string>(() => {
    const creds = getPartnerSimpleCredentials(parceiroId);
    return creds?.login || deriveDefaultPartnerLogin(config.nome_exibicao);
  });
  const [senhaSimples, setSenhaSimples] = useState<string>(() => {
    const creds = getPartnerSimpleCredentials(parceiroId);
    return creds?.senha || '';
  });

  useEffect(() => {
    setForm(config);
    const creds = getPartnerSimpleCredentials(parceiroId);
    if (creds) {
      setLoginLoja(creds.login);
      setSenhaSimples(creds.senha);
    }
  }, [config, parceiroId]);

  const openStatus = getStoreOpenStatus(form);

  const persistMediaToRpc = async (patch: {
    logo_url?: string;
    capa_url?: string;
    favicon_url?: string;
  }) => {
    const nextLogo = patch.logo_url !== undefined ? patch.logo_url : form.logo_url;
    const nextCapa = patch.capa_url !== undefined ? patch.capa_url : form.capa_url;
    const nextFav = patch.favicon_url !== undefined ? patch.favicon_url : form.favicon_url;

    const nextForm: PartnerStoreConfig = {
      ...form,
      logo_url: nextLogo,
      capa_url: nextCapa,
      favicon_url: nextFav,
    };
    setForm(nextForm);
    savePartnerConfig(parceiroId, nextForm);
    onSaved(nextForm);

    const res = await portalAtualizarMidiaParceiro({
      parceiro_id: parceiroId,
      logo_url: nextLogo || null,
      capa_url: nextCapa || null,
      favicon_url: nextFav || null,
    });
    if (!res.ok) {
      toast.error(`Erro Supabase ao salvar mídia: ${res.error}`);
    } else {
      toast.success('Mídia atualizada na loja e no banco!');
    }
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();

    if (senhaSimples.trim() && !isValidSimplePassword(senhaSimples)) {
      toast.error('A senha simples deve ter de 4 a 6 dígitos/caracteres.');
      return;
    }

    const saved = savePartnerConfig(parceiroId, {
      ...form,
      tempo_preparo_entrega_min: Math.max(5, Number(form.tempo_preparo_entrega_min) || 30),
      tempo_preparo_retirada_min: Math.max(5, Number(form.tempo_preparo_retirada_min) || 15),
    });

    if (loginLoja.trim() && senhaSimples.trim()) {
      savePartnerSimpleCredentials({
        parceiro_id: parceiroId,
        slug: parceiroSlug,
        nome: saved.nome_exibicao,
        login: loginLoja,
        senha: senhaSimples,
      });
    }

    if (saved.logo_url || saved.capa_url) {
      const mediaRes = await portalAtualizarMidiaParceiro({
        parceiro_id: parceiroId,
        logo_url: saved.logo_url || null,
        capa_url: saved.capa_url || null,
        favicon_url: saved.favicon_url || null,
      });
      if (!mediaRes.ok) {
        toast.error(`Erro Supabase ao sincronizar mídia: ${mediaRes.error}`);
      }
    }

    const waRes = await portalAtualizarWhatsappParceiro({
      parceiro_id: parceiroId,
      prazo_entrega_padrao: saved.prazo_entrega_padrao,
      whatsapp_templates: saved.whatsapp_templates,
    });
    if (!waRes.ok && waRes.error) {
      toast(`Mensagens salvas localmente (banco: ${waRes.error})`, { icon: 'ℹ️' });
    }

    onSaved(saved);
    toast.success('Configurações da loja salvas!');
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-6 pb-8">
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

      {/* 1. Identidade & Imagens com Auto-Enquadramento + Storage */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-5">
        <div className="flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Identidade Visual & Imagens (Auto-enquadradas)
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1 sm:col-span-2">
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
        </div>

        <AutoCropImageUploader
          parceiroId={parceiroId}
          kind="capa"
          value={form.capa_url}
          onChangeUrl={(url) => setForm((p) => ({ ...p, capa_url: url }))}
          onUploadedPublicUrl={(url) => persistMediaToRpc({ capa_url: url })}
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2 border-t border-[#F1F5F9]">
          <AutoCropImageUploader
            parceiroId={parceiroId}
            kind="logo"
            value={form.logo_url}
            onChangeUrl={(url) => setForm((p) => ({ ...p, logo_url: url }))}
            onUploadedPublicUrl={(url) => persistMediaToRpc({ logo_url: url })}
          />

          <AutoCropImageUploader
            parceiroId={parceiroId}
            kind="favicon"
            value={form.favicon_url}
            onChangeUrl={(url) => setForm((p) => ({ ...p, favicon_url: url }))}
            onUploadedPublicUrl={(url) => persistMediaToRpc({ favicon_url: url })}
          />
        </div>
      </section>

      {/* 2. Acesso Simples do Lojista */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Login Simplificado da Loja
          </h3>
        </div>
        <p className="text-xs text-[#64748B]">
          Permite entrar no painel deste parceiro usando apenas o primeiro nome da loja e uma senha curta (4 a 6 dígitos), sem precisar de e-mail.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">
              Login da loja (minúsculo, sem acentos)
            </label>
            <input
              type="text"
              value={loginLoja}
              onChange={(e) => setLoginLoja(normalizePartnerLogin(e.target.value))}
              placeholder={deriveDefaultPartnerLogin(form.nome_exibicao) || 'loja'}
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm font-mono focus:outline-none focus:border-[#0052FF]"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">
              Senha simples (4 a 6 dígitos)
            </label>
            <input
              type="text"
              maxLength={6}
              value={senhaSimples}
              onChange={(e) => setSenhaSimples(e.target.value.slice(0, 6))}
              placeholder="Ex: 1234 ou 123456"
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm font-mono tabular-nums focus:outline-none focus:border-[#0052FF]"
            />
          </div>
        </div>
      </section>

      {/* 3. Pagamentos */}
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

      {/* 4. Tempos de preparo & Prazo padrão de entrega */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#0052FF]" />
          <h3 className="text-sm font-extrabold text-[#0F172A]">
            Tempos de Preparo & Prazo de Entrega
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#334155]">
              Prazo padrão de entrega
            </label>
            <input
              type="text"
              value={form.prazo_entrega_padrao || ''}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  prazo_entrega_padrao: e.target.value,
                }))
              }
              placeholder="Ex.: 20 minutos, 45 minutos, 2 dias"
              className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
            />
          </div>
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

      {/* 4.5. Mensagens Prontas do WhatsApp desta Loja */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-extrabold text-[#0F172A]">
              Mensagens Prontas do WhatsApp
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[10.5px] font-mono">
            {['{{nome}}', '{{codigo}}', '{{loja}}', '{{prazo}}'].map((tok) => (
              <span
                key={tok}
                className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold"
              >
                {tok}
              </span>
            ))}
          </div>
        </div>
        <p className="text-xs text-[#64748B]">
          Esses textos são exclusivos desta loja e usados automaticamente no modal de WhatsApp (sem herdar mensagens ou prazos de outras lojas).
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(
            [
              { key: 'recebido', label: 'Pedido recebido (em análise)' },
              { key: 'aceito', label: 'Pedido aceito (em preparo)' },
              { key: 'em_rota', label: 'Saiu para entrega (com código)' },
              { key: 'concluido', label: 'Pedido concluído / entregue' },
            ] as const
          ).map((item) => (
            <div key={item.key} className="space-y-1">
              <label className="text-xs font-bold text-[#334155]">
                {item.label}
              </label>
              <textarea
                rows={3}
                value={form.whatsapp_templates?.[item.key] || ''}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    whatsapp_templates: {
                      ...p.whatsapp_templates,
                      [item.key]: e.target.value,
                    },
                  }))
                }
                className="w-full p-2.5 rounded-xl border border-[#CBD5E1] text-xs leading-relaxed focus:outline-none focus:border-emerald-600 resize-y"
              />
            </div>
          ))}
        </div>
      </section>

      {/* 5. Expediente semanal */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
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

      {/* 6. Impressão */}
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
