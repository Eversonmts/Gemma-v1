import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  Globe,
  ImagePlus,
  MapPin,
  Palette,
  Save,
  Share2,
  ShieldCheck,
  Store,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useEmpresaAtiva } from '../../contexts/EmpresaContext';
import { atualizarEmpresaSaas } from '../../lib/saasAdminApi';
import { uploadStoreImage } from '../../lib/storefrontApi';
import {
  buildTenantStoreUrl,
  buildTenantSubdomainUrl,
  DEFAULT_STORE_PRIMARY,
  DEFAULT_STORE_SECONDARY,
  formatCepMask,
  getStoreMonogram,
  isSafePublicImageUrl,
  normalizeHexColor,
  normalizeLojaAparenciaConfig,
  normalizeLojaCheckoutConfig,
  normalizeLojaFreteConfig,
  normalizeLojaModalidade,
} from '../../lib/storefrontConfig';
import type { LojaModalidade, LojaPagamentoProvedor } from '../../types/gema';
import { GemaCard } from '../ui/Card';
import { Button } from '../ui/Button';
import { StorefrontDemoPreviewModal } from './StorefrontDemoPreviewModal';

type StorefrontConfigTab =
  | 'identidade'
  | 'seo'
  | 'modalidade'
  | 'frete'
  | 'pagamentos';

interface StorefrontConfigPanelProps {
  onOpenRegionalFees?: () => void;
  onConfigSaved?: () => void;
}

const CONFIG_TABS: Array<{
  key: StorefrontConfigTab;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}> = [
  {
    key: 'identidade',
    label: 'A. Identidade visual',
    shortLabel: 'Identidade',
    icon: <Palette className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'seo',
    label: 'B. Compartilhamento e SEO',
    shortLabel: 'SEO',
    icon: <Share2 className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'modalidade',
    label: 'C. Modalidade comercial',
    shortLabel: 'Modalidade',
    icon: <Store className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'frete',
    label: 'D. Entrega e frete',
    shortLabel: 'Entrega',
    icon: <Truck className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    key: 'pagamentos',
    label: 'E. Pagamentos',
    shortLabel: 'Pagamentos',
    icon: <CreditCard className="w-3.5 h-3.5 shrink-0" />,
  },
];

export const StorefrontConfigPanel: React.FC<StorefrontConfigPanelProps> = ({
  onOpenRegionalFees,
  onConfigSaved,
}) => {
  const { empresa, refreshEmpresa } = useEmpresaAtiva();
  const [activeSubTab, setActiveSubTab] =
    useState<StorefrontConfigTab>('identidade');
  const [saving, setSaving] = useState(false);
  const [schemaWarning, setSchemaWarning] = useState<string | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  // A. Identidade visual
  const [nome, setNome] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [faviconUrl, setFaviconUrl] = useState('');
  const [corPrimaria, setCorPrimaria] = useState(DEFAULT_STORE_PRIMARY);
  const [corSecundaria, setCorSecundaria] = useState(DEFAULT_STORE_SECONDARY);
  const [lojaDescricao, setLojaDescricao] = useState('');
  const [slogan, setSlogan] = useState('');
  const [whatsappOficial, setWhatsappOficial] = useState('');
  const [emailContato, setEmailContato] = useState('');
  const [instagramUrl, setInstagramUrl] = useState('');
  const [enderecoExibicao, setEnderecoExibicao] = useState('');
  const [horarioAtendimento, setHorarioAtendimento] = useState('');
  const [personalizacaoAtiva, setPersonalizacaoAtiva] = useState(true);
  const [mostrarBusca, setMostrarBusca] = useState(true);
  const [mostrarCategorias, setMostrarCategorias] = useState(true);
  const [mostrarRastreio, setMostrarRastreio] = useState(true);
  const [msgVazioTitulo, setMsgVazioTitulo] = useState(
    'Estamos preparando nosso catálogo'
  );
  const [msgVazioDescricao, setMsgVazioDescricao] = useState(
    'Em breve nossos produtos estarão disponíveis aqui. Enquanto isso, fale conosco pelo WhatsApp.'
  );

  // B. SEO & Compartilhamento
  const [seoTitulo, setSeoTitulo] = useState('');
  const [seoDescricao, setSeoDescricao] = useState('');
  const [seoImagemUrl, setSeoImagemUrl] = useState('');

  // C. Modalidade comercial
  const [modalidade, setModalidade] = useState<LojaModalidade>('regional');

  // D. Entrega e frete
  const [regraPrazoRegional, setRegraPrazoRegional] = useState('');
  const [permiteRetirada, setPermiteRetirada] = useState(false);
  const [cepOrigem, setCepOrigem] = useState('');
  const [prazoPreparoDias, setPrazoPreparoDias] = useState(1);
  const [freteGratisAcima, setFreteGratisAcima] = useState('');
  const [avisoFrete, setAvisoFrete] = useState('');
  const [transpCorreios, setTranspCorreios] = useState(false);
  const [transpMelhorEnvio, setTranspMelhorEnvio] = useState(false);
  const [transpJadlog, setTranspJadlog] = useState(false);
  const [transpMotoboy, setTranspMotoboy] = useState(true);
  const [freteStatus, setFreteStatus] = useState<'pendente' | 'configurada'>(
    'pendente'
  );

  // E. Pagamentos
  const [chavePix, setChavePix] = useState('');
  const [provedor, setProvedor] = useState<LojaPagamentoProvedor | string>(
    'nenhum'
  );
  const [ambiente, setAmbiente] = useState<'sandbox' | 'producao'>('sandbox');
  const [pagamentoStatus, setPagamentoStatus] = useState<
    'pendente' | 'configurada'
  >('pendente');
  const [payPix, setPayPix] = useState(true);
  const [payCredito, setPayCredito] = useState(true);
  const [payDebito, setPayDebito] = useState(false);
  const [payBoleto, setPayBoleto] = useState(false);
  const [payDinheiroEntrega, setPayDinheiroEntrega] = useState(true);
  const [exigirCep, setExigirCep] = useState(false);
  const [exigirCpfCnpj, setExigirCpfCnpj] = useState(false);
  const [obsPagamento, setObsPagamento] = useState('');

  // Uploads e previews
  const [uploadingField, setUploadingField] = useState<
    null | 'logo' | 'banner' | 'favicon' | 'seo'
  >(null);
  const [logoErr, setLogoErr] = useState(false);
  const [bannerErr, setBannerErr] = useState(false);
  const [faviconErr, setFaviconErr] = useState(false);
  const [seoImgErr, setSeoImgErr] = useState(false);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);
  const seoImgInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!empresa) return;
    const ap = normalizeLojaAparenciaConfig(empresa.loja_aparencia_config);
    const fr = normalizeLojaFreteConfig(empresa.loja_frete_config);
    const ck = normalizeLojaCheckoutConfig(empresa.loja_checkout_config);

    setNome(empresa.nome || '');
    setLogoUrl(empresa.logo_url || '');
    setBannerUrl(ap.banner_url || empresa.seo_imagem_url || '');
    setFaviconUrl(empresa.favicon_url || '');
    setCorPrimaria(
      normalizeHexColor(empresa.cor_primaria, DEFAULT_STORE_PRIMARY)
    );
    setCorSecundaria(
      normalizeHexColor(empresa.cor_secundaria, DEFAULT_STORE_SECONDARY)
    );
    setLojaDescricao(empresa.loja_descricao || '');
    setSlogan(ap.slogan || '');
    setWhatsappOficial(empresa.whatsapp_oficial || '');
    setEmailContato(ap.email_contato || '');
    setInstagramUrl(ap.instagram_url || '');
    setEnderecoExibicao(ap.endereco_exibicao || '');
    setHorarioAtendimento(ap.horario_atendimento || '');
    setPersonalizacaoAtiva(empresa.loja_personalizacao_ativa !== false);
    setMostrarBusca(ap.mostrar_busca);
    setMostrarCategorias(ap.mostrar_categorias);
    setMostrarRastreio(ap.mostrar_rastreio_whatsapp);
    setMsgVazioTitulo(ap.mensagem_vazio_titulo);
    setMsgVazioDescricao(ap.mensagem_vazio_descricao);

    setSeoTitulo(empresa.seo_titulo || '');
    setSeoDescricao(empresa.seo_descricao || '');
    setSeoImagemUrl(empresa.seo_imagem_url || '');

    setModalidade(normalizeLojaModalidade(empresa.loja_modalidade));

    setRegraPrazoRegional(fr.regra_prazo_regional);
    setPermiteRetirada(fr.permite_retirada);
    setCepOrigem(formatCepMask(fr.cep_origem));
    setPrazoPreparoDias(fr.prazo_preparo_dias);
    setFreteGratisAcima(
      fr.frete_gratis_acima !== null ? String(fr.frete_gratis_acima) : ''
    );
    setAvisoFrete(fr.aviso_frete);
    setTranspCorreios(fr.transportadoras.correios);
    setTranspMelhorEnvio(fr.transportadoras.melhor_envio);
    setTranspJadlog(fr.transportadoras.jadlog);
    setTranspMotoboy(fr.transportadoras.motoboy_regional);
    setFreteStatus(fr.integracao_status);

    setChavePix(empresa.chave_pix || '');
    setProvedor(ck.provedor);
    setAmbiente(ck.ambiente);
    setPagamentoStatus(ck.integracao_status);
    setPayPix(ck.metodos.pix);
    setPayCredito(ck.metodos.cartao_credito);
    setPayDebito(ck.metodos.cartao_debito);
    setPayBoleto(ck.metodos.boleto);
    setPayDinheiroEntrega(ck.metodos.dinheiro_entrega);
    setExigirCep(ck.exigir_cep);
    setExigirCpfCnpj(ck.exigir_cpf_cnpj);
    setObsPagamento(ck.observacao_pagamento);

    setLogoErr(false);
    setBannerErr(false);
    setFaviconErr(false);
    setSeoImgErr(false);
  }, [empresa]);

  const handleUpload = async (
    field: 'logo' | 'banner' | 'favicon' | 'seo',
    file: File | undefined
  ) => {
    if (!file) return;
    setUploadingField(field);
    try {
      const folder = field === 'favicon' ? 'favicon' : 'loja';
      const maxWidth =
        field === 'favicon' ? 256 : field === 'logo' ? 480 : 1280;
      const res = await uploadStoreImage(file, folder, {
        maxWidth,
        quality: field === 'favicon' ? 0.92 : 0.84,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error?.message || 'Não foi possível enviar a imagem.');
        return;
      }
      const url = res.data.url;
      if (field === 'logo') {
        setLogoUrl(url);
        setLogoErr(false);
      } else if (field === 'banner') {
        setBannerUrl(url);
        setBannerErr(false);
        if (!seoImagemUrl.trim()) {
          setSeoImagemUrl(url);
          setSeoImgErr(false);
        }
      } else if (field === 'favicon') {
        setFaviconUrl(url);
        setFaviconErr(false);
      } else {
        setSeoImagemUrl(url);
        setSeoImgErr(false);
      }
      toast.success('Imagem carregada! Clique em "Salvar configurações" para publicar.');
    } finally {
      setUploadingField(null);
    }
  };

  const handleSaveAll = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!empresa?.id) {
      toast.error('Nenhuma empresa ativa identificada.');
      return;
    }

    const cleanName = nome.trim();
    if (!cleanName) {
      toast.error('Informe o nome comercial da loja.');
      setActiveSubTab('identidade');
      return;
    }

    const parsedFreeAbove = freteGratisAcima.trim()
      ? Number(freteGratisAcima.replace(',', '.'))
      : null;

    setSaving(true);
    setSchemaWarning(null);
    try {
      const effectiveBanner = bannerUrl.trim() || seoImagemUrl.trim() || null;
      const effectiveSeoImage = seoImagemUrl.trim() || bannerUrl.trim() || null;

      const res = await atualizarEmpresaSaas(empresa.id, {
        nome: cleanName,
        logo_url: logoUrl.trim() || null,
        favicon_url: faviconUrl.trim() || null,
        cor_primaria: normalizeHexColor(corPrimaria, DEFAULT_STORE_PRIMARY),
        cor_secundaria: normalizeHexColor(
          corSecundaria,
          DEFAULT_STORE_SECONDARY
        ),
        seo_titulo: seoTitulo.trim() || null,
        seo_descricao: seoDescricao.trim() || null,
        seo_imagem_url: effectiveSeoImage,
        whatsapp_oficial: whatsappOficial.trim() || null,
        chave_pix: chavePix.trim() || null,
        loja_descricao: lojaDescricao.trim() || null,
        loja_modalidade: modalidade,
        loja_personalizacao_ativa: personalizacaoAtiva,
        loja_aparencia_config: {
          slogan: slogan.trim(),
          banner_url: effectiveBanner || '',
          estilo_card: 'editorial',
          mostrar_busca: mostrarBusca,
          mostrar_categorias: mostrarCategorias,
          mostrar_rastreio_whatsapp: mostrarRastreio,
          mensagem_vazio_titulo:
            msgVazioTitulo.trim() || 'Estamos preparando nosso catálogo',
          mensagem_vazio_descricao:
            msgVazioDescricao.trim() ||
            'Em breve nossos produtos estarão disponíveis aqui.',
          email_contato: emailContato.trim(),
          instagram_url: instagramUrl.trim(),
          endereco_exibicao: enderecoExibicao.trim(),
          horario_atendimento: horarioAtendimento.trim(),
        },
        loja_frete_config: {
          integracao_status: freteStatus,
          cep_origem: cepOrigem.replace(/\D/g, '').slice(0, 8),
          prazo_preparo_dias: Math.max(0, Math.min(60, Number(prazoPreparoDias) || 0)),
          frete_gratis_acima:
            parsedFreeAbove !== null && Number.isFinite(parsedFreeAbove)
              ? Math.max(0, parsedFreeAbove)
              : null,
          transportadoras: {
            correios: transpCorreios,
            melhor_envio: transpMelhorEnvio,
            jadlog: transpJadlog,
            retirada_local: permiteRetirada,
            motoboy_regional: transpMotoboy,
          },
          regra_prazo_regional: regraPrazoRegional.trim(),
          permite_retirada: permiteRetirada,
          aviso_frete: avisoFrete.trim(),
        },
        loja_checkout_config: {
          provedor,
          ambiente,
          integracao_status: pagamentoStatus,
          metodos: {
            pix: payPix,
            cartao_credito: payCredito,
            cartao_debito: payDebito,
            boleto: payBoleto,
            dinheiro_entrega: payDinheiroEntrega,
          },
          exigir_cep: modalidade === 'nacional' ? true : exigirCep,
          exigir_cpf_cnpj: exigirCpfCnpj,
          permitir_pagamento_na_entrega:
            modalidade === 'regional' ? true : payDinheiroEntrega,
          observacao_pagamento: obsPagamento.trim(),
        },
      });

      if (!res.ok) {
        toast.error(
          res.error?.message || 'Não foi possível salvar as configurações da loja.'
        );
        return;
      }

      if (res.warning) {
        setSchemaWarning(res.warning);
        toast(res.warning, { icon: '⚠️' });
      } else {
        toast.success('Configurações da Loja Virtual salvas no Supabase!');
      }

      await refreshEmpresa();
      onConfigSaved?.();
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(key);
      toast.success('Link copiado!');
      setTimeout(() => setCopiedLink((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const canonicalUrl = buildTenantStoreUrl(empresa);
  const subdomainUrl = buildTenantSubdomainUrl(empresa);
  const safePrimary = normalizeHexColor(corPrimaria, DEFAULT_STORE_PRIMARY);
  const safeSecondary = normalizeHexColor(corSecundaria, DEFAULT_STORE_SECONDARY);
  const shareCardTitle = seoTitulo.trim() || nome.trim() || empresa?.nome || 'Loja Online';
  const shareCardDesc =
    seoDescricao.trim() ||
    lojaDescricao.trim() ||
    'Confira nossos produtos e faça seu pedido online.';
  const shareCardImg =
    (isSafePublicImageUrl(seoImagemUrl) && seoImagemUrl.trim()) ||
    (isSafePublicImageUrl(bannerUrl) && bannerUrl.trim()) ||
    '';

  return (
    <div className="space-y-3.5">
      {/* Cabeçalho da seção */}
      <GemaCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
            <Store className="w-4 h-4 text-primary shrink-0" />
            <span>Configurações da Loja Virtual Multiempresa</span>
          </h2>
          <p className="text-[11px] text-muted">
            Fonte oficial: registro desta empresa no Supabase ({empresa?.slug || '—'}). Alterações afetam somente esta loja.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDemoOpen(true)}
            leftIcon={<Eye className="w-3.5 h-3.5" />}
          >
            Prévia Demonstrativa
          </Button>
          <a
            href={empresa?.slug ? `/lojavirtual/${empresa.slug}` : '/lojavirtual'}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3 rounded-xl border border-border bg-surface-2 hover:bg-surface text-xs font-bold text-ink inline-flex items-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Abrir Loja</span>
          </a>
          <Button
            type="button"
            variant="gradient"
            size="sm"
            loading={saving}
            onClick={() => void handleSaveAll()}
            leftIcon={<Save className="w-3.5 h-3.5" />}
          >
            {saving ? 'Salvando...' : 'Salvar configurações'}
          </Button>
        </div>
      </GemaCard>

      {schemaWarning && (
        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{schemaWarning}</p>
        </div>
      )}

      {/* 5 Abas obrigatórias (A–E) */}
      <div
        role="tablist"
        aria-label="Abas de configuração da Loja Virtual"
        className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-border overflow-x-auto no-scrollbar"
      >
        {CONFIG_TABS.map((tab) => {
          const active = activeSubTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSubTab(tab.key)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 lg:flex-1 transition-all ${
                active
                  ? 'gema-gradient text-white shadow-xs'
                  : 'text-muted hover:text-ink hover:bg-surface-2'
              }`}
            >
              {tab.icon}
              <span className="md:hidden">{tab.shortLabel}</span>
              <span className="hidden md:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Formulário principal */}
      <form onSubmit={handleSaveAll} className="space-y-3.5">
        {/* A. IDENTIDADE VISUAL */}
        {activeSubTab === 'identidade' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
            <GemaCard padding="md" className="xl:col-span-7 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div>
                  <h3 className="text-sm font-bold text-ink">Identidade comercial da loja</h3>
                  <p className="text-[11px] text-muted">
                    Nome, textos institucionais, imagens e cores exclusivas desta empresa
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={personalizacaoAtiva}
                    onChange={(e) => setPersonalizacaoAtiva(e.target.checked)}
                    className="rounded border-border accent-primary"
                  />
                  <span>Personalização ativa</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Nome comercial *
                  </label>
                  <input
                    type="text"
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Nome exibido aos clientes"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    WhatsApp de atendimento
                  </label>
                  <input
                    type="tel"
                    value={whatsappOficial}
                    onChange={(e) => setWhatsappOficial(e.target.value)}
                    placeholder="(00) 00000-0000"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Slogan / chamada curta
                </label>
                <input
                  type="text"
                  value={slogan}
                  onChange={(e) => setSlogan(e.target.value)}
                  placeholder="Ex.: Atendimento direto e entrega rápida na sua região"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Descrição institucional (loja_descricao)
                </label>
                <textarea
                  rows={3}
                  value={lojaDescricao}
                  onChange={(e) => setLojaDescricao(e.target.value)}
                  placeholder="Apresente sua loja, diferenciais, política de atendimento..."
                  className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                />
              </div>

              {/* Cores */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Cor primária da loja
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={safePrimary}
                      onChange={(e) => setCorPrimaria(e.target.value)}
                      className="w-11 h-10 rounded-xl border border-border bg-surface-2 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={corPrimaria}
                      onChange={(e) => setCorPrimaria(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Cor secundária da loja
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={safeSecondary}
                      onChange={(e) => setCorSecundaria(e.target.value)}
                      className="w-11 h-10 rounded-xl border border-border bg-surface-2 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={corSecundaria}
                      onChange={(e) => setCorSecundaria(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              {/* Uploads: Logo, Capa, Favicon */}
              <div className="space-y-3 pt-1">
                {/* Logo */}
                <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Logotipo
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleUpload('logo', f);
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingField === 'logo'}
                        onClick={() => logoInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>{uploadingField === 'logo' ? 'Enviando...' : 'Enviar arquivo'}</span>
                      </button>
                      {logoUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setLogoUrl('');
                            setLogoErr(false);
                          }}
                          className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={logoUrl}
                    onChange={(e) => {
                      setLogoUrl(e.target.value);
                      setLogoErr(false);
                    }}
                    placeholder="https://... (ou envie um arquivo acima)"
                    className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>

                {/* Banner / Capa */}
                <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Imagem de capa (Banner)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={bannerInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleUpload('banner', f);
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingField === 'banner'}
                        onClick={() => bannerInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>{uploadingField === 'banner' ? 'Enviando...' : 'Enviar arquivo'}</span>
                      </button>
                      {bannerUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setBannerUrl('');
                            setBannerErr(false);
                          }}
                          className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={bannerUrl}
                    onChange={(e) => {
                      setBannerUrl(e.target.value);
                      setBannerErr(false);
                    }}
                    placeholder="https://... (recomendado 1200×500px)"
                    className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>

                {/* Favicon */}
                <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Favicon (ícone da aba do navegador)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={faviconInputRef}
                        type="file"
                        accept="image/png,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,image/webp,image/jpeg,.ico,.svg,.png,.webp,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          void handleUpload('favicon', f);
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingField === 'favicon'}
                        onClick={() => faviconInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>{uploadingField === 'favicon' ? 'Enviando...' : 'Enviar favicon'}</span>
                      </button>
                      {faviconUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setFaviconUrl('');
                            setFaviconErr(false);
                          }}
                          className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-lg border border-border bg-surface flex items-center justify-center shrink-0 overflow-hidden">
                      {faviconUrl && !faviconErr && isSafePublicImageUrl(faviconUrl) ? (
                        <img
                          src={faviconUrl}
                          alt="Favicon"
                          onError={() => setFaviconErr(true)}
                          className="w-5 h-5 object-contain"
                        />
                      ) : (
                        <Globe className="w-4 h-4 text-muted" />
                      )}
                    </div>
                    <input
                      type="text"
                      value={faviconUrl}
                      onChange={(e) => {
                        setFaviconUrl(e.target.value);
                        setFaviconErr(false);
                      }}
                      placeholder="https://... (PNG, SVG, ICO ou WebP)"
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              {/* Informações comerciais complementares */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    E-mail de contato
                  </label>
                  <input
                    type="email"
                    value={emailContato}
                    onChange={(e) => setEmailContato(e.target.value)}
                    placeholder="contato@sualoja.com.br"
                    className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Instagram (URL completa)
                  </label>
                  <input
                    type="url"
                    value={instagramUrl}
                    onChange={(e) => setInstagramUrl(e.target.value)}
                    placeholder="https://instagram.com/sualoja"
                    className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Endereço exibido (opcional)
                  </label>
                  <input
                    type="text"
                    value={enderecoExibicao}
                    onChange={(e) => setEnderecoExibicao(e.target.value)}
                    placeholder="Cidade / UF ou endereço comercial"
                    className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Horário de atendimento
                  </label>
                  <input
                    type="text"
                    value={horarioAtendimento}
                    onChange={(e) => setHorarioAtendimento(e.target.value)}
                    placeholder="Seg a Sex, 9h às 18h"
                    className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              {/* Opções de exibição */}
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border text-xs font-medium text-ink">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mostrarBusca}
                    onChange={(e) => setMostrarBusca(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Exibir busca</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mostrarCategorias}
                    onChange={(e) => setMostrarCategorias(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Exibir categorias</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mostrarRastreio}
                    onChange={(e) => setMostrarRastreio(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Exibir rastreio via WhatsApp</span>
                </label>
              </div>
            </GemaCard>

            {/* Prévia ao vivo da identidade */}
            <GemaCard padding="md" className="xl:col-span-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
                  Prévia da sua identidade
                </h3>
                <button
                  type="button"
                  onClick={() => setDemoOpen(true)}
                  className="text-xs font-bold text-primary hover:underline cursor-pointer"
                >
                  Abrir demonstração completa →
                </button>
              </div>

              <div className="rounded-2xl overflow-hidden border border-black/10 bg-[#FAF9F7] text-[#18181B]">
                <div
                  className="h-32 w-full relative overflow-hidden"
                  style={{
                    background: `linear-gradient(135deg, ${safePrimary} 0%, ${safeSecondary} 100%)`,
                  }}
                >
                  {bannerUrl && !bannerErr && isSafePublicImageUrl(bannerUrl) && (
                    <img
                      src={bannerUrl}
                      alt="Prévia da capa"
                      onError={() => setBannerErr(true)}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/30 to-transparent" />
                </div>

                <div className="px-4 pb-4 relative bg-white">
                  <div
                    className="-mt-8 w-16 h-16 rounded-2xl border-4 border-white shadow-md overflow-hidden flex items-center justify-center text-white font-bold text-lg"
                    style={{ backgroundColor: safePrimary }}
                  >
                    {logoUrl && !logoErr && isSafePublicImageUrl(logoUrl) ? (
                      <img
                        src={logoUrl}
                        alt={nome || 'Logo'}
                        onError={() => setLogoErr(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{getStoreMonogram(nome)}</span>
                    )}
                  </div>

                  <div className="mt-2.5 space-y-1">
                    <p className="text-base font-extrabold leading-tight">
                      {nome.trim() || 'Nome da sua loja'}
                    </p>
                    <p className="text-xs text-[#52525B] leading-relaxed">
                      {slogan.trim() || lojaDescricao.trim() || 'Sua chamada institucional aparecerá aqui.'}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <span
                      className="h-8 px-3 rounded-lg text-white text-[11px] font-bold inline-flex items-center"
                      style={{ backgroundColor: safePrimary }}
                    >
                      Ver catálogo
                    </span>
                    <span className="h-8 px-3 rounded-lg border border-black/12 text-[11px] font-semibold text-[#3F3F46] inline-flex items-center">
                      {modalidade === 'nacional' ? 'Envio nacional' : 'Entrega regional'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Mensagem para catálogo vazio
                </label>
                <input
                  type="text"
                  value={msgVazioTitulo}
                  onChange={(e) => setMsgVazioTitulo(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                />
                <textarea
                  rows={2}
                  value={msgVazioDescricao}
                  onChange={(e) => setMsgVazioDescricao(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary resize-none"
                />
              </div>
            </GemaCard>
          </div>
        )}

        {/* B. COMPARTILHAMENTO E SEO */}
        {activeSubTab === 'seo' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
            <GemaCard padding="md" className="xl:col-span-7 space-y-4">
              <div className="pb-2 border-b border-border">
                <h3 className="text-sm font-bold text-ink">
                  Metadados de compartilhamento (WhatsApp, Facebook e Google)
                </h3>
                <p className="text-[11px] text-muted">
                  Servidos diretamente na resposta HTML para que redes sociais e mensageiros exibam sua marca sem depender de JavaScript.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Título ao compartilhar (seo_titulo)
                </label>
                <input
                  type="text"
                  maxLength={90}
                  value={seoTitulo}
                  onChange={(e) => setSeoTitulo(e.target.value)}
                  placeholder={nome || 'Ex.: Nome da Loja — Loja Oficial'}
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Descrição ao compartilhar (seo_descricao)
                </label>
                <textarea
                  rows={3}
                  maxLength={220}
                  value={seoDescricao}
                  onChange={(e) => setSeoDescricao(e.target.value)}
                  placeholder="Descreva em poucas linhas o que sua loja oferece."
                  className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                />
              </div>

              <div className="p-3 rounded-xl border border-border bg-surface-2/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Imagem de compartilhamento (1200×630 recomendado)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={seoImgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void handleUpload('seo', f);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingField === 'seo'}
                      onClick={() => seoImgInputRef.current?.click()}
                      className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>{uploadingField === 'seo' ? 'Enviando...' : 'Enviar imagem'}</span>
                    </button>
                    {seoImagemUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setSeoImagemUrl('');
                          setSeoImgErr(false);
                        }}
                        className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  value={seoImagemUrl}
                  onChange={(e) => {
                    setSeoImagemUrl(e.target.value);
                    setSeoImgErr(false);
                  }}
                  placeholder="https://... (se vazio, exibimos um cartão neutro com o nome e cor da sua loja)"
                  className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                />
                <p className="text-[11px] text-muted">
                  Dica: use uma URL HTTPS pública (ou envie o arquivo para o Storage) para compatibilidade máxima com WhatsApp e Facebook.
                </p>
              </div>

              {/* Links oficiais da loja */}
              <div className="space-y-2 pt-2 border-t border-border">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Links oficiais desta empresa
                </span>

                {[
                  { key: 'path', label: 'Link personalizado (/lojavirtual/slug)', url: canonicalUrl },
                  { key: 'sub', label: 'Subdomínio exclusivo', url: subdomainUrl },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="p-2.5 rounded-xl bg-surface-2 border border-border flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                        {item.label}
                      </p>
                      <p className="text-xs font-mono-num text-ink truncate">{item.url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.key, item.url)}
                      className="h-8 px-3 rounded-lg bg-primary-soft text-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedLink === item.key ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copiar</span>
                    </button>
                  </div>
                ))}
              </div>
            </GemaCard>

            {/* Prévia do cartão social */}
            <GemaCard padding="md" className="xl:col-span-5 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
                Prévia de compartilhamento (WhatsApp / Facebook)
              </h3>
              <div className="rounded-2xl overflow-hidden border border-black/10 bg-white text-[#18181B]">
                <div
                  className="aspect-[1.91/1] w-full flex items-center justify-center overflow-hidden"
                  style={{
                    background: `linear-gradient(135deg, ${safePrimary} 0%, ${safeSecondary} 100%)`,
                  }}
                >
                  {shareCardImg && !seoImgErr ? (
                    <img
                      src={shareCardImg}
                      alt={shareCardTitle}
                      onError={() => setSeoImgErr(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-white px-6 space-y-2">
                      <div className="w-14 h-14 rounded-2xl bg-white text-[#18181B] font-extrabold text-lg flex items-center justify-center mx-auto">
                        <span style={{ color: safePrimary }}>
                          {getStoreMonogram(shareCardTitle)}
                        </span>
                      </div>
                      <p className="text-sm font-bold">{shareCardTitle}</p>
                    </div>
                  )}
                </div>
                <div className="p-3.5 space-y-1 bg-[#F4F4F5] border-t border-black/8">
                  <p className="text-[10px] uppercase tracking-wider text-[#71717A] truncate">
                    {canonicalUrl.replace(/^https?:\/\//i, '')}
                  </p>
                  <p className="text-sm font-bold text-[#18181B] line-clamp-1">
                    {shareCardTitle}
                  </p>
                  <p className="text-xs text-[#52525B] line-clamp-2">
                    {shareCardDesc}
                  </p>
                </div>
              </div>
            </GemaCard>
          </div>
        )}

        {/* C. MODALIDADE COMERCIAL */}
        {activeSubTab === 'modalidade' && (
          <GemaCard padding="md" className="space-y-4">
            <div className="pb-2 border-b border-border">
              <h3 className="text-sm font-bold text-ink">
                Escolha o modelo de operação desta loja
              </h3>
              <p className="text-[11px] text-muted">
                Compare os dois formatos antes de selecionar. A troca não apaga pedidos, clientes nem produtos existentes.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Regional */}
              <button
                type="button"
                onClick={() => setModalidade('regional')}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer space-y-3 ${
                  modalidade === 'regional'
                    ? 'border-primary bg-primary-soft/25'
                    : 'border-border bg-surface-2/40 hover:border-primary/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                      Modalidade A
                    </p>
                    <h4 className="text-base font-extrabold text-ink">
                      Loja Regional
                    </h4>
                  </div>
                  {modalidade === 'regional' && (
                    <CheckCircle2 className="w-5 h-5 text-primary shrink-0" />
                  )}
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  Ideal para entregas locais com motoboy, equipe própria ou atendimento consultivo via WhatsApp.
                </p>
                <ul className="space-y-1.5 text-xs text-ink">
                  <li>• Catálogo rápido com carrinho simples</li>
                  <li>• Nome, telefone, endereço e observações</li>
                  <li>• Forma de pagamento informativa (paga na entrega ou combinação)</li>
                  <li>• Sem checkout financeiro nem cálculo automático de transportadora</li>
                  <li>• Pedido entra direto no painel com rastreio via WhatsApp</li>
                </ul>
              </button>

              {/* Nacional */}
              <button
                type="button"
                onClick={() => setModalidade('nacional')}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer space-y-3 ${
                  modalidade === 'nacional'
                    ? 'border-primary bg-primary-soft/25'
                    : 'border-border bg-surface-2/40 hover:border-primary/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                      Modalidade B
                    </p>
                    <h4 className="text-base font-extrabold text-ink">
                      Loja Nacional (E-commerce)
                    </h4>
                  </div>
                  {modalidade === 'nacional' && (
                    <CheckCircle2 className="w-5 h-5 text-primary shrink-0" />
                  )}
                </div>
                <p className="text-xs text-muted leading-relaxed">
                  Arquitetura estruturada para envio para todo o Brasil com CEP obrigatório, transportadoras e pagamento online.
                </p>
                <ul className="space-y-1.5 text-xs text-ink">
                  <li>• Estrutura pronta para cadastro de cliente e endereço completo</li>
                  <li>• CEP obrigatório para cálculo de frete</li>
                  <li>• Configuração de transportadoras e prazos de preparo</li>
                  <li>• Configuração de gateway de pagamento e confirmação via webhook</li>
                  <li>• Exibe aviso honesto enquanto integrações externas estiverem pendentes</li>
                </ul>
              </button>
            </div>
          </GemaCard>
        )}

        {/* D. ENTREGA E FRETE */}
        {activeSubTab === 'frete' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
            <GemaCard padding="md" className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-bold text-ink">Entrega regional</h3>
                </div>
                {onOpenRegionalFees && (
                  <button
                    type="button"
                    onClick={onOpenRegionalFees}
                    className="text-xs font-bold text-primary hover:underline cursor-pointer"
                  >
                    Taxas por cidade/bairro →
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Regras e prazo regional
                </label>
                <textarea
                  rows={3}
                  value={regraPrazoRegional}
                  onChange={(e) => setRegraPrazoRegional(e.target.value)}
                  placeholder="Informe prazo médio, modalidade de entrega local e observações..."
                  className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                />
              </div>

              <div className="flex flex-wrap gap-4 text-xs font-medium text-ink">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transpMotoboy}
                    onChange={(e) => setTranspMotoboy(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Motoboy / entrega própria</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permiteRetirada}
                    onChange={(e) => setPermiteRetirada(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Permite retirada no local</span>
                </label>
              </div>
            </GemaCard>

            <GemaCard padding="md" className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-bold text-ink">
                    Frete nacional (transportadoras)
                  </h3>
                </div>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                    freteStatus === 'configurada'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {freteStatus === 'configurada' ? 'Integrada' : 'Integração pendente'}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                A cotação em tempo real via Correios, Melhor Envio ou Jadlog exige credenciais no backend/Edge Function. Nenhum valor de frete é simulado como real.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    CEP de origem
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={cepOrigem}
                    onChange={(e) => setCepOrigem(formatCepMask(e.target.value))}
                    placeholder="00000-000"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Prazo de preparo (dias úteis)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={prazoPreparoDias}
                    onChange={(e) => setPrazoPreparoDias(Number(e.target.value) || 0)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Frete grátis acima de (R$, opcional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={freteGratisAcima}
                  onChange={(e) => setFreteGratisAcima(e.target.value)}
                  placeholder="Ex.: 299,00"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Transportadoras desejadas
                </span>
                <div className="flex flex-wrap gap-4 text-xs font-medium text-ink">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transpCorreios}
                      onChange={(e) => setTranspCorreios(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Correios</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transpMelhorEnvio}
                      onChange={(e) => setTranspMelhorEnvio(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Melhor Envio</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transpJadlog}
                      onChange={(e) => setTranspJadlog(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Jadlog</span>
                  </label>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Aviso adicional de frete (opcional)
                </label>
                <input
                  type="text"
                  value={avisoFrete}
                  onChange={(e) => setAvisoFrete(e.target.value)}
                  placeholder="Ex.: Postagem realizada em dias úteis"
                  className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                />
              </div>
            </GemaCard>
          </div>
        )}

        {/* E. PAGAMENTOS */}
        {activeSubTab === 'pagamentos' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
            <GemaCard padding="md" className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-primary" />
                  <h3 className="text-sm font-bold text-ink">
                    Formas de pagamento e provedor
                  </h3>
                </div>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                    pagamentoStatus === 'configurada'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {pagamentoStatus === 'configurada' ? 'Webhook ativo' : 'Integração pendente'}
                </span>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Chave Pix da empresa (exibição informativa)
                </label>
                <input
                  type="text"
                  value={chavePix}
                  onChange={(e) => setChavePix(e.target.value)}
                  placeholder="CNPJ, telefone, e-mail ou chave aleatória"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Provedor de pagamento
                  </label>
                  <select
                    value={provedor}
                    onChange={(e) => setProvedor(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                  >
                    <option value="nenhum">Nenhum (apenas informativo)</option>
                    <option value="mercado_pago">Mercado Pago</option>
                    <option value="asaas">Asaas</option>
                    <option value="pagarme">Pagar.me</option>
                    <option value="stripe">Stripe</option>
                    <option value="outro">Outro gateway</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                    Ambiente
                  </label>
                  <select
                    value={ambiente}
                    onChange={(e) =>
                      setAmbiente(e.target.value === 'producao' ? 'producao' : 'sandbox')
                    }
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                  >
                    <option value="sandbox">Sandbox (testes)</option>
                    <option value="producao">Produção</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Métodos aceitos
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs font-medium text-ink">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payPix}
                      onChange={(e) => setPayPix(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Pix</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payCredito}
                      onChange={(e) => setPayCredito(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Cartão de crédito</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payDebito}
                      onChange={(e) => setPayDebito(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Cartão de débito</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payBoleto}
                      onChange={(e) => setPayBoleto(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Boleto</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={payDinheiroEntrega}
                      onChange={(e) => setPayDinheiroEntrega(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>Dinheiro na entrega</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs font-medium text-ink">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={modalidade === 'nacional' ? true : exigirCep}
                    disabled={modalidade === 'nacional'}
                    onChange={(e) => setExigirCep(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Exigir CEP no pedido</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exigirCpfCnpj}
                    onChange={(e) => setExigirCpfCnpj(e.target.checked)}
                    className="accent-primary"
                  />
                  <span>Exigir CPF/CNPJ</span>
                </label>
              </div>
            </GemaCard>

            <GemaCard padding="md" className="space-y-3.5">
              <div className="flex items-center gap-2 pb-2 border-b border-border">
                <ShieldCheck className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-bold text-ink">
                  Segurança e status da integração
                </h3>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 space-y-1.5 leading-relaxed">
                <p className="font-bold">Nenhuma chave privada fica no navegador</p>
                <p>
                  Tokens de API e segredos de webhook do provedor escolhido devem ser configurados exclusivamente no servidor (variáveis de ambiente ou Edge Functions no Supabase). Este painel salva apenas as preferências públicas da sua loja.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Observação de pagamento exibida ao cliente
                </label>
                <textarea
                  rows={3}
                  value={obsPagamento}
                  onChange={(e) => setObsPagamento(e.target.value)}
                  placeholder="Ex.: O pagamento é combinado após a confirmação do pedido."
                  className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary resize-none"
                />
              </div>

              <p className="text-[11px] text-muted leading-relaxed">
                Status atual: <strong>{pagamentoStatus === 'configurada' ? 'Configurada' : 'Pendente de integração no backend'}</strong>. Pagamentos online nunca são simulados ou aprovados sem confirmação real via webhook autenticado.
              </p>
            </GemaCard>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="submit"
            variant="gradient"
            size="md"
            loading={saving}
            leftIcon={<Save className="w-4 h-4" />}
          >
            {saving ? 'Salvando configurações...' : 'Salvar configurações da Loja Virtual'}
          </Button>
        </div>
      </form>

      <StorefrontDemoPreviewModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        storeName={nome}
        primaryColor={safePrimary}
        secondaryColor={safeSecondary}
        logoUrl={isSafePublicImageUrl(logoUrl) ? logoUrl : ''}
        bannerUrl={
          isSafePublicImageUrl(bannerUrl)
            ? bannerUrl
            : isSafePublicImageUrl(seoImagemUrl)
              ? seoImagemUrl
              : ''
        }
        slogan={slogan || lojaDescricao}
      />
    </div>
  );
};
