import React, { useState } from 'react';
import { Building2, Eye, EyeOff, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  atualizarEmpresaSaasAvancado,
  criarEmpresaSaas,
  fetchEmpresaOwnerAdmin,
  fetchTodasEmpresas,
  generateProvisionalPassword,
  getEmpresaPanelUrl,
  getEmpresaStoreUrl,
  maskCpfCnpj,
  resetOrSetEmpresaOwnerPassword,
  SAAS_BASE_DOMAIN,
  SAAS_PLAN_PRESETS,
} from '../../lib/saasAdminApi';
import { getHojeLocalISO } from '../../lib/format';
import type { ModulosAtivos } from '../../types/gema';
import { ModalShell } from '../ui/Modal';
import { Button } from '../ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../SupabaseErrorAlert';
import { DEFAULT_NEW_MODULES_SAAS, MODULE_OPTIONS_SAAS } from './saasStatusMeta';

export interface CreatedAccessSummary {
  empresaNome: string;
  slug: string;
  email: string;
  senhaProvisoria: string;
  dominioCustomizado?: string;
  authStatusMsg?: string;
  authOk: boolean;
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + Math.max(0, days)));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

interface SaasCreateCompanyModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (summary: CreatedAccessSummary) => Promise<void> | void;
}

export const SaasCreateCompanyModal: React.FC<SaasCreateCompanyModalProps> = ({
  open,
  onClose,
  onCreated,
}) => {
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<SupabaseErrorState | null>(null);

  // Dados da empresa
  const [nome, setNome] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [documento, setDocumento] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [dominioCustomizado, setDominioCustomizado] = useState('');
  const [responsavelNome, setResponsavelNome] = useState('');
  const [emailContato, setEmailContato] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [enderecoCompleto, setEnderecoCompleto] = useState('');
  const [chavePix, setChavePix] = useState('');
  const [observacoesAdmin, setObservacoesAdmin] = useState('');

  // Plano e assinatura
  const [planoNome, setPlanoNome] = useState('Profissional');
  const [valorMensalidade, setValorMensalidade] = useState('149.90');
  const [dataInicio, setDataInicio] = useState(getHojeLocalISO());
  const [diasTeste, setDiasTeste] = useState('7');
  const [diaVencimento, setDiaVencimento] = useState('10');

  // Administrador inicial
  const [donoNome, setDonoNome] = useState('');
  const [donoEmail, setDonoEmail] = useState('');
  const [donoSlug, setDonoSlug] = useState('');
  const [donoSlugTouched, setDonoSlugTouched] = useState(false);
  const [donoSenha, setDonoSenha] = useState(() => generateProvisionalPassword(10));
  const [showSenha, setShowSenha] = useState(true);

  const [modulos, setModulos] = useState<ModulosAtivos>({ ...DEFAULT_NEW_MODULES_SAAS });

  const resetForm = () => {
    setNome('');
    setNomeFantasia('');
    setRazaoSocial('');
    setDocumento('');
    setSlug('');
    setSlugTouched(false);
    setDominioCustomizado('');
    setResponsavelNome('');
    setEmailContato('');
    setWhatsapp('');
    setEnderecoCompleto('');
    setChavePix('');
    setObservacoesAdmin('');
    setPlanoNome('Profissional');
    setValorMensalidade('149.90');
    setDataInicio(getHojeLocalISO());
    setDiasTeste('7');
    setDiaVencimento('10');
    setDonoNome('');
    setDonoEmail('');
    setDonoSlug('');
    setDonoSlugTouched(false);
    setDonoSenha(generateProvisionalPassword(10));
    setShowSenha(true);
    setModulos({ ...DEFAULT_NEW_MODULES_SAAS });
    setCreateError(null);
  };

  const previewSlug = slugify(slug || nome) || 'minha-loja';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNome = nome.trim();
    const cleanSlug = slugify(slug || nome);
    const cleanDonoNome = (donoNome.trim() || responsavelNome.trim() || cleanNome).trim();
    const cleanDonoEmail = donoEmail.trim().toLowerCase();
    const cleanDonoSlug = slugify(donoSlug || cleanDonoNome || cleanSlug);
    const cleanDomain =
      dominioCustomizado
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '') || `${cleanSlug}.${SAAS_BASE_DOMAIN}`;

    if (!cleanNome || !cleanSlug) {
      toast.error('Informe o nome e o slug da empresa.');
      return;
    }
    if (!cleanDonoEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanDonoEmail)) {
      toast.error('Informe um e-mail válido para o administrador inicial.');
      return;
    }
    if (donoSenha.length < 6) {
      toast.error('A senha provisória deve ter pelo menos 6 caracteres.');
      return;
    }

    const mensalidade = Number(String(valorMensalidade).replace(',', '.'));
    if (Number.isNaN(mensalidade) || mensalidade < 0) {
      toast.error('Informe um valor de mensalidade válido.');
      return;
    }

    const parsedDiaVenc = Math.min(31, Math.max(1, parseInt(diaVencimento, 10) || 10));
    const parsedDiasTeste = Math.max(0, parseInt(diasTeste, 10) || 0);
    const dataFimAvaliacao =
      parsedDiasTeste > 0 ? addDaysISO(dataInicio || getHojeLocalISO(), parsedDiasTeste) : null;

    setCreating(true);
    setCreateError(null);
    try {
      const res = await criarEmpresaSaas({
        p_nome: cleanNome,
        p_slug: cleanSlug,
        p_whatsapp: whatsapp.trim() || null,
        p_chave_pix: chavePix.trim() || null,
        p_cor_primaria: '#4B0BDB',
        p_cor_secundaria: '#24105F',
        p_seo_titulo: nomeFantasia.trim() || cleanNome,
        p_seo_descricao: null,
        p_valor_mensalidade: mensalidade,
        p_dias_teste: parsedDiasTeste,
        p_modulos: modulos,
        p_dono_nome: cleanDonoNome,
        p_dono_email: cleanDonoEmail,
        p_dono_slug: cleanDonoSlug,
      });

      if (!res.ok) {
        setCreateError(extractSupabaseError(res.error, 'Erro ao criar empresa SaaS'));
        return;
      }

      const listRes = await fetchTodasEmpresas();
      const createdEmp = listRes.data.find((emp) => emp.slug === cleanSlug);
      let authOk = false;
      let authStatusMsg: string | undefined;

      if (createdEmp?.id) {
        await atualizarEmpresaSaasAvancado({
          empresaId: createdEmp.id,
          dados: {
            nome_fantasia: nomeFantasia.trim() || null,
            razao_social: razaoSocial.trim() || null,
            documento: documento.replace(/\D/g, '') || null,
            responsavel_nome: responsavelNome.trim() || cleanDonoNome,
            email_contato: emailContato.trim().toLowerCase() || cleanDonoEmail,
            endereco_completo: enderecoCompleto.trim() || null,
            dominio_customizado: cleanDomain,
            plano_nome: planoNome.trim() || 'Essencial',
            data_inicio: dataInicio || getHojeLocalISO(),
            dias_avaliacao: parsedDiasTeste,
            data_fim_avaliacao: dataFimAvaliacao,
            dia_vencimento: parsedDiaVenc,
            observacoes_admin: observacoesAdmin.trim() || null,
          },
          justificativa: 'Provisionamento inicial de nova empresa SaaS',
        });

        const ownerRes = await fetchEmpresaOwnerAdmin(createdEmp.id);
        const pwdRes = await resetOrSetEmpresaOwnerPassword({
          empresaId: createdEmp.id,
          ownerTeamId: ownerRes.data?.id || null,
          ownerAuthUserId: ownerRes.data?.auth_user_id || null,
          ownerName: cleanDonoNome,
          ownerEmail: cleanDonoEmail,
          newPassword: donoSenha,
          mode: 'create',
        });
        authOk = pwdRes.authUpdated;
        authStatusMsg = pwdRes.warning || pwdRes.error;
      }

      const summary: CreatedAccessSummary = {
        empresaNome: cleanNome,
        slug: cleanSlug,
        email: cleanDonoEmail,
        senhaProvisoria: donoSenha,
        dominioCustomizado: cleanDomain,
        authOk,
        authStatusMsg,
      };
      toast.success(`Empresa "${cleanNome}" criada com sucesso!`);
      resetForm();
      onClose();
      await onCreated(summary);
    } catch (err: any) {
      setCreateError(extractSupabaseError(err, 'Erro ao criar empresa SaaS'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={() => !creating && onClose()}
      title="Nova Empresa SaaS"
      subtitle="Provisiona empresa isolada, plano inicial e acesso do administrador"
      icon={<Building2 className="w-5 h-5" />}
      headerTone="gradient"
      maxWidth="2xl"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="p-4 space-y-4 max-h-[80vh] overflow-y-auto"
      >
        <SupabaseErrorAlert
          error={createError}
          onDismiss={() => setCreateError(null)}
        />

        {/* Bloco 1: Identificação e cadastro */}
        <div className="space-y-2.5">
          <p className="text-xs font-bold text-ink">1. Identificação e dados cadastrais</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Nome da empresa *</label>
              <input
                required
                type="text"
                value={nome}
                onChange={(e) => {
                  const val = e.target.value;
                  setNome(val);
                  if (!slugTouched) setSlug(slugify(val));
                }}
                placeholder="Ex: Atelier Horizonte"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Slug único *</label>
              <input
                required
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(slugify(e.target.value));
                }}
                placeholder="ex: atelier-horizonte"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Nome fantasia</label>
              <input
                type="text"
                value={nomeFantasia}
                onChange={(e) => setNomeFantasia(e.target.value)}
                placeholder="Nome comercial exibido"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Razão social</label>
              <input
                type="text"
                value={razaoSocial}
                onChange={(e) => setRazaoSocial(e.target.value)}
                placeholder="Razão social (quando aplicável)"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">CNPJ ou CPF</label>
              <input
                type="text"
                value={documento}
                onChange={(e) => setDocumento(maskCpfCnpj(e.target.value))}
                placeholder="00.000.000/0001-00"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Responsável</label>
              <input
                type="text"
                value={responsavelNome}
                onChange={(e) => setResponsavelNome(e.target.value)}
                placeholder="Nome do responsável"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">E-mail comercial</label>
              <input
                type="email"
                value={emailContato}
                onChange={(e) => setEmailContato(e.target.value)}
                placeholder="contato@empresa.com.br"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Telefone / WhatsApp</label>
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="(41) 99999-9999"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-muted">Endereço</label>
              <input
                type="text"
                value={enderecoCompleto}
                onChange={(e) => setEnderecoCompleto(e.target.value)}
                placeholder="Rua, número, bairro, cidade - UF"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Domínio personalizado</label>
              <input
                type="text"
                value={dominioCustomizado}
                onChange={(e) => setDominioCustomizado(e.target.value)}
                placeholder={`${previewSlug}.${SAAS_BASE_DOMAIN}`}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Chave PIX</label>
              <input
                type="text"
                value={chavePix}
                onChange={(e) => setChavePix(e.target.value)}
                placeholder="Opcional"
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-primary-soft/50 border border-primary/20 text-[11px] text-ink space-y-0.5 font-mono">
            <p className="truncate">
              <span className="font-sans font-semibold text-muted">Loja: </span>
              {getEmpresaStoreUrl(previewSlug)}
            </p>
            <p className="truncate">
              <span className="font-sans font-semibold text-muted">Painel: </span>
              {getEmpresaPanelUrl(previewSlug)}
            </p>
          </div>
        </div>

        {/* Bloco 2: Plano e assinatura */}
        <div className="space-y-2.5 pt-2 border-t border-border">
          <p className="text-xs font-bold text-ink">2. Plano e assinatura</p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-muted">Plano contratado</label>
              <select
                value={planoNome}
                onChange={(e) => {
                  const chosen = e.target.value;
                  setPlanoNome(chosen);
                  const preset = SAAS_PLAN_PRESETS.find((p) => p.nome === chosen);
                  if (preset) setValorMensalidade(preset.valorSugerido.toFixed(2));
                }}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
              >
                {SAAS_PLAN_PRESETS.map((p) => (
                  <option key={p.nome} value={p.nome}>
                    {p.nome} — R$ {p.valorSugerido.toFixed(2)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Mensalidade (R$) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={valorMensalidade}
                onChange={(e) => setValorMensalidade(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-muted">Dia vencimento</label>
              <input
                type="number"
                min="1"
                max="31"
                value={diaVencimento}
                onChange={(e) => setDiaVencimento(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-muted">Data de início</label>
              <input
                type="date"
                value={dataInicio}
                onChange={(e) => setDataInicio(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-semibold text-muted">Período de avaliação (dias)</label>
              <input
                type="number"
                min="0"
                max="365"
                value={diasTeste}
                onChange={(e) => setDiasTeste(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="sm:col-span-4 space-y-1">
              <label className="text-[11px] font-semibold text-muted">Observações administrativas</label>
              <textarea
                rows={2}
                value={observacoesAdmin}
                onChange={(e) => setObservacoesAdmin(e.target.value)}
                placeholder="Notas internas visíveis apenas para o Superadministrador."
                className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary resize-none"
              />
            </div>
          </div>
        </div>

        {/* Bloco 3: Acesso inicial */}
        <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2.5">
          <p className="text-xs font-bold text-ink">3. Acesso do administrador inicial</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Nome do administrador"
              value={donoNome}
              onChange={(e) => {
                const val = e.target.value;
                setDonoNome(val);
                if (!donoSlugTouched) setDonoSlug(slugify(val));
              }}
              className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
            />
            <input
              type="text"
              placeholder="Slug do administrador (auto)"
              value={donoSlug}
              onChange={(e) => {
                setDonoSlugTouched(true);
                setDonoSlug(slugify(e.target.value));
              }}
              className="h-9 px-3 bg-surface border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
            />
            <input
              required
              type="email"
              placeholder="E-mail de login *"
              value={donoEmail}
              onChange={(e) => setDonoEmail(e.target.value)}
              className="h-9 px-3 bg-surface border border-border rounded-lg text-sm text-ink outline-none focus:border-primary"
            />
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <input
                  required
                  type={showSenha ? 'text' : 'password'}
                  placeholder="Senha provisória *"
                  minLength={6}
                  value={donoSenha}
                  onChange={(e) => setDonoSenha(e.target.value)}
                  className="w-full h-9 pl-3 pr-8 bg-surface border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowSenha((v) => !v)}
                  aria-label={showSenha ? 'Ocultar senha' : 'Mostrar senha'}
                  className="h-8 w-8 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                >
                  {showSenha ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDonoSenha(generateProvisionalPassword(10));
                  setShowSenha(true);
                }}
                className="h-9 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Gerar
              </button>
            </div>
          </div>
          <p className="text-[10px] text-muted">
            O usuário será criado com perfil <code className="font-mono">admin</code> apenas nesta
            empresa (sem privilégios de Superadministrador) e com troca obrigatória de senha no 1º acesso.
          </p>
        </div>

        {/* Bloco 4: Módulos */}
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-ink">4. Módulos liberados</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {MODULE_OPTIONS_SAAS.map((mod) => (
              <label
                key={mod.key}
                className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-2 border border-border cursor-pointer text-[11px] text-ink"
              >
                <input
                  type="checkbox"
                  checked={modulos[mod.key] !== false}
                  onChange={(e) =>
                    setModulos((prev) => ({ ...prev, [mod.key]: e.target.checked }))
                  }
                  className="w-3.5 h-3.5 accent-primary rounded"
                />
                <span className="truncate">{mod.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex gap-2 pt-2 border-t border-border">
          <Button
            type="button"
            variant="outline"
            disabled={creating}
            onClick={onClose}
            className="flex-1"
          >
            Cancelar
          </Button>
          <Button type="submit" variant="gradient" loading={creating} className="flex-[2]">
            Criar Empresa SaaS
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
