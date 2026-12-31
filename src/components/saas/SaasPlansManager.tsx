import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  deleteSaasPlano,
  fetchSaasPlanos,
  SAAS_AVAILABLE_FEATURES,
  SAAS_PERIODICIDADE_LABELS,
  SAAS_PERIODICIDADE_SHORT,
  SaasPeriodicidade,
  SaasPlano,
  saveSaasPlano,
  slugifyPlanName,
  toggleSaasPlanoAtivo,
} from '../../lib/saasBillingApi';
import { formatBRL } from '../../lib/format';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';

interface PlanFormState {
  id?: string;
  nome: string;
  slug: string;
  descricao: string;
  valor: string;
  periodicidade: SaasPeriodicidade;
  trial_dias: string;
  limite_produtos: string;
  limite_usuarios: string;
  limite_pedidos_mes: string;
  recursos: string[];
  gateway_price_id: string;
  ordem: string;
  destaque: boolean;
  ativo: boolean;
}

const EMPTY_FORM: PlanFormState = {
  nome: '',
  slug: '',
  descricao: '',
  valor: '49.90',
  periodicidade: 'mensal',
  trial_dias: '7',
  limite_produtos: '',
  limite_usuarios: '',
  limite_pedidos_mes: '',
  recursos: [
    'Vitrine online pública',
    'Chat guiado / IA de atendimento',
    'Financeiro completo & fechamentos',
  ],
  gateway_price_id: '',
  ordem: '1',
  destaque: false,
  ativo: true,
};

export const SaasPlansManager: React.FC = () => {
  const [planos, setPlanos] = useState<SaasPlano[]>([]);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<PlanFormState>(EMPTY_FORM);
  const [slugTouched, setSlugTouched] = useState(false);
  const [customFeature, setCustomFeature] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadPlanos = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchSaasPlanos();
    setLoading(false);
    setTableMissing(res.tableMissing);
    if (res.error) {
      setErrorMsg(
        res.tableMissing
          ? 'A tabela public.saas_planos ainda não foi criada no Supabase. Aplique o SQL da especificação entregue.'
          : res.error.message || 'Erro ao carregar planos.'
      );
      return;
    }
    setPlanos(res.data);
  }, []);

  useEffect(() => {
    void loadPlanos();
  }, [loadPlanos]);

  const openCreateModal = () => {
    setForm({ ...EMPTY_FORM, ordem: String(planos.length + 1) });
    setSlugTouched(false);
    setCustomFeature('');
    setIsModalOpen(true);
  };

  const openEditModal = (plano: SaasPlano) => {
    setForm({
      id: plano.id,
      nome: plano.nome,
      slug: plano.slug,
      descricao: plano.descricao || '',
      valor: String(plano.valor ?? 0),
      periodicidade: plano.periodicidade,
      trial_dias: String(plano.trial_dias ?? 0),
      limite_produtos: plano.limite_produtos ? String(plano.limite_produtos) : '',
      limite_usuarios: plano.limite_usuarios ? String(plano.limite_usuarios) : '',
      limite_pedidos_mes: plano.limite_pedidos_mes
        ? String(plano.limite_pedidos_mes)
        : '',
      recursos: [...(plano.recursos || [])],
      gateway_price_id: plano.gateway_price_id || '',
      ordem: String(plano.ordem ?? 0),
      destaque: Boolean(plano.destaque),
      ativo: plano.ativo !== false,
    });
    setSlugTouched(true);
    setCustomFeature('');
    setIsModalOpen(true);
  };

  const handleToggleFeature = (label: string) => {
    setForm((prev) => ({
      ...prev,
      recursos: prev.recursos.includes(label)
        ? prev.recursos.filter((f) => f !== label)
        : [...prev.recursos, label],
    }));
  };

  const handleAddCustomFeature = () => {
    const clean = customFeature.trim();
    if (!clean) return;
    if (!form.recursos.includes(clean)) {
      setForm((prev) => ({ ...prev, recursos: [...prev.recursos, clean] }));
    }
    setCustomFeature('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nome.trim()) {
      toast.error('Informe o nome do plano.');
      return;
    }
    const valorNum = Number(String(form.valor).replace(',', '.'));
    if (!Number.isFinite(valorNum) || valorNum < 0) {
      toast.error('Informe um valor válido em R$.');
      return;
    }
    setSaving(true);
    const res = await saveSaasPlano({
      id: form.id,
      nome: form.nome.trim(),
      slug: form.slug.trim() || slugifyPlanName(form.nome),
      descricao: form.descricao.trim() || null,
      valor: valorNum,
      periodicidade: form.periodicidade,
      trial_dias: Math.max(0, Number(form.trial_dias) || 0),
      limite_produtos: form.limite_produtos.trim()
        ? Math.max(0, Number(form.limite_produtos) || 0) || null
        : null,
      limite_usuarios: form.limite_usuarios.trim()
        ? Math.max(0, Number(form.limite_usuarios) || 0) || null
        : null,
      limite_pedidos_mes: form.limite_pedidos_mes.trim()
        ? Math.max(0, Number(form.limite_pedidos_mes) || 0) || null
        : null,
      recursos: form.recursos,
      gateway_price_id: form.gateway_price_id.trim() || null,
      ordem: Number(form.ordem) || 0,
      destaque: form.destaque,
      ativo: form.ativo,
    });
    setSaving(false);

    if (res.error) {
      toast.error(res.error.message || 'Erro ao salvar plano.');
      return;
    }
    toast.success(form.id ? 'Plano atualizado!' : 'Plano criado com sucesso!');
    setIsModalOpen(false);
    void loadPlanos();
  };

  const handleToggleAtivo = async (plano: SaasPlano) => {
    const res = await toggleSaasPlanoAtivo(plano.id, !plano.ativo);
    if (res.error) {
      toast.error(res.error.message || 'Erro ao alterar status do plano.');
      return;
    }
    toast.success(plano.ativo ? 'Plano desativado.' : 'Plano ativado.');
    void loadPlanos();
  };

  const handleDelete = async (plano: SaasPlano) => {
    setDeletingId(plano.id);
    const res = await deleteSaasPlano(plano.id);
    setDeletingId(null);
    if (res.error) {
      toast.error(
        res.error.message ||
          'Não foi possível excluir o plano (verifique se existem assinaturas vinculadas).'
      );
      return;
    }
    toast.success('Plano excluído.');
    void loadPlanos();
  };

  const fmtLimit = (val: number | null, suffix: string) =>
    !val || val <= 0 ? 'Ilimitado' : `${val} ${suffix}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm sm:text-base font-bold text-ink">
            Gestão de Planos
          </h2>
          <p className="text-[11px] text-muted">
            Crie, edite e controle os planos exibidos em /painel/assinatura (saas_planos).
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadPlanos()}
            className="h-8 w-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
            title="Atualizar planos"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <Button
            variant="gradient"
            size="sm"
            onClick={openCreateModal}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            disabled={tableMissing}
          >
            Novo Plano
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10 text-muted text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando planos...
        </div>
      ) : planos.length === 0 ? (
        <EmptyState
          icon={<Layers className="w-6 h-6 text-primary" />}
          title="Nenhum plano cadastrado"
          description="Crie seus planos (ex.: Grátis/Teste, Mensal, Trimestral, Anual) para liberar a assinatura real dos lojistas."
          action={
            !tableMissing ? (
              <Button variant="gradient" size="sm" onClick={openCreateModal}>
                Criar primeiro plano
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {planos.map((plano) => (
            <div
              key={plano.id}
              className={`rounded-2xl border p-4 bg-surface flex flex-col gap-3 transition-colors ${
                plano.destaque
                  ? 'border-primary/60 shadow-sm'
                  : 'border-border'
              } ${!plano.ativo ? 'opacity-70' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="font-display text-sm font-bold text-ink truncate">
                      {plano.nome}
                    </h3>
                    {plano.destaque && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/15 text-primary border border-primary/25">
                        <Star className="w-2.5 h-2.5 fill-current" /> Mais popular
                      </span>
                    )}
                    {!plano.ativo && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-300">
                        Inativo
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-muted mt-0.5">
                    slug: {plano.slug} · ordem #{plano.ordem}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono-num text-lg font-extrabold text-ink">
                    {formatBRL(plano.valor)}
                  </p>
                  <p className="text-[10px] font-semibold text-muted">
                    {SAAS_PERIODICIDADE_SHORT[plano.periodicidade]}
                  </p>
                </div>
              </div>

              {plano.descricao && (
                <p className="text-xs text-muted leading-relaxed">{plano.descricao}</p>
              )}

              <div className="grid grid-cols-3 gap-1.5 text-[10px] bg-surface-2 rounded-xl p-2 border border-border/60">
                <div>
                  <span className="text-muted block">Produtos</span>
                  <strong className="text-ink">
                    {fmtLimit(plano.limite_produtos, 'itens')}
                  </strong>
                </div>
                <div>
                  <span className="text-muted block">Equipe</span>
                  <strong className="text-ink">
                    {fmtLimit(plano.limite_usuarios, 'users')}
                  </strong>
                </div>
                <div>
                  <span className="text-muted block">Pedidos/mês</span>
                  <strong className="text-ink">
                    {fmtLimit(plano.limite_pedidos_mes, '/mês')}
                  </strong>
                </div>
              </div>

              {plano.trial_dias > 0 && (
                <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                  Teste grátis: {plano.trial_dias} {plano.trial_dias === 1 ? 'dia' : 'dias'}
                </p>
              )}

              {plano.recursos.length > 0 && (
                <ul className="space-y-1 text-xs text-ink/90 flex-1">
                  {plano.recursos.slice(0, 6).map((item) => (
                    <li key={item} className="flex items-start gap-1.5">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span className="leading-snug">{item}</span>
                    </li>
                  ))}
                  {plano.recursos.length > 6 && (
                    <li className="text-[11px] text-muted pl-5">
                      + {plano.recursos.length - 6} recurso(s)
                    </li>
                  )}
                </ul>
              )}

              {plano.gateway_price_id && (
                <p className="text-[10px] font-mono text-muted truncate">
                  ID Gateway: {plano.gateway_price_id}
                </p>
              )}

              <div className="flex items-center gap-1.5 pt-2 border-t border-border">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openEditModal(plano)}
                  leftIcon={<Edit3 className="w-3 h-3" />}
                  className="flex-1 h-8 text-[11px]"
                >
                  Editar
                </Button>
                <button
                  type="button"
                  onClick={() => void handleToggleAtivo(plano)}
                  className="h-8 px-2.5 rounded-lg border border-border bg-surface-2 hover:bg-surface text-[11px] font-semibold text-ink cursor-pointer"
                >
                  {plano.ativo ? 'Desativar' : 'Ativar'}
                </button>
                <button
                  type="button"
                  disabled={deletingId === plano.id}
                  onClick={() => void handleDelete(plano)}
                  title="Excluir plano"
                  className="h-8 w-8 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                >
                  {deletingId === plano.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ModalShell
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={form.id ? 'Editar Plano' : 'Novo Plano SaaS'}
        subtitle="Defina valor, periodicidade, limites e benefícios do plano."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Nome do plano *</label>
              <input
                type="text"
                required
                value={form.nome}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    nome: v,
                    slug: slugTouched ? prev.slug : slugifyPlanName(v),
                  }));
                }}
                placeholder="Ex.: Profissional"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Slug *</label>
              <input
                type="text"
                required
                value={form.slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setForm((prev) => ({ ...prev, slug: slugifyPlanName(e.target.value) }));
                }}
                placeholder="profissional"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Descrição curta</label>
            <input
              type="text"
              value={form.descricao}
              onChange={(e) => setForm((prev) => ({ ...prev, descricao: e.target.value }))}
              placeholder="Ideal para lojas em crescimento com equipe e entregas próprias."
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Valor (R$) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.valor}
                onChange={(e) => setForm((prev) => ({ ...prev, valor: e.target.value }))}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Periodicidade</label>
              <select
                value={form.periodicidade}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    periodicidade: e.target.value as SaasPeriodicidade,
                  }))
                }
                className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              >
                {Object.entries(SAAS_PERIODICIDADE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Dias de teste</label>
              <input
                type="number"
                min="0"
                value={form.trial_dias}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, trial_dias: e.target.value }))
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">Ordem</label>
              <input
                type="number"
                value={form.ordem}
                onChange={(e) => setForm((prev) => ({ ...prev, ordem: e.target.value }))}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">
                Limite produtos (0 = ilimitado)
              </label>
              <input
                type="number"
                min="0"
                value={form.limite_produtos}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, limite_produtos: e.target.value }))
                }
                placeholder="Ilimitado"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">
                Limite usuários (0 = ilimitado)
              </label>
              <input
                type="number"
                min="0"
                value={form.limite_usuarios}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, limite_usuarios: e.target.value }))
                }
                placeholder="Ilimitado"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">
                Limite pedidos/mês (0 = ilimitado)
              </label>
              <input
                type="number"
                min="0"
                value={form.limite_pedidos_mes}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, limite_pedidos_mes: e.target.value }))
                }
                placeholder="Ilimitado"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">
              ID externo do gateway (opcional — ex.: price_id Stripe / plan_id MP)
            </label>
            <input
              type="text"
              value={form.gateway_price_id}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, gateway_price_id: e.target.value }))
              }
              placeholder="price_1234567890"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-muted block">
              Recursos & benefícios liberados
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {SAAS_AVAILABLE_FEATURES.map((feat) => {
                const checked = form.recursos.includes(feat);
                return (
                  <label
                    key={feat}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-primary/50 bg-primary/10 text-ink font-semibold'
                        : 'border-border bg-surface-2 text-muted'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleFeature(feat)}
                      className="rounded border-border"
                    />
                    <span>{feat}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={customFeature}
                onChange={(e) => setCustomFeature(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomFeature();
                  }
                }}
                placeholder="Adicionar benefício personalizado..."
                className="flex-1 h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddCustomFeature}
              >
                Adicionar
              </Button>
            </div>
            {form.recursos.some(
              (f) => !(SAAS_AVAILABLE_FEATURES as readonly string[]).includes(f)
            ) && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {form.recursos
                  .filter(
                    (f) => !(SAAS_AVAILABLE_FEATURES as readonly string[]).includes(f)
                  )
                  .map((custom) => (
                    <span
                      key={custom}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-2 border border-border text-[11px] text-ink"
                    >
                      {custom}
                      <button
                        type="button"
                        onClick={() => handleToggleFeature(custom)}
                        className="text-muted hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={form.destaque}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, destaque: e.target.checked }))
                }
              />
              Selo &quot;Mais popular&quot;
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={form.ativo}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, ativo: e.target.checked }))
                }
              />
              Plano ativo (visível para contratação)
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="gradient" size="sm" loading={saving}>
              {form.id ? 'Salvar alterações' : 'Criar plano'}
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
