import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Hash,
  Package,
  Phone,
  Search,
  Share,
  ShieldCheck,
  Smartphone,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { formatarDataBR, formatBRL } from '../../lib/format';
import {
  identifyCustomerOrderByPhone,
  lookupCustomerOrder,
  normalizeBrazilPhoneInput,
  normalizeOrderCodeInput,
  OrderVisualStatus,
  PublicOrderLookupResult,
} from '../../lib/orderLookupApi';
import { formatBrazilianWhatsAppMask } from '../../lib/storefrontTracking';

interface OrderLookupModalProps {
  open: boolean;
  onClose: () => void;
  empresaId?: string | null;
  empresaSlug: string;
  empresaNome: string;
  primaryColor?: string;
  initialPhone?: string;
  initialOrderCode?: string;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    return Boolean((window.navigator as { standalone?: boolean }).standalone);
  } catch {
    return false;
  }
}

function readPwaDismissed(storageKey: string): boolean {
  if (!storageKey || typeof window === 'undefined') return false;
  try {
    const val = window.localStorage.getItem(storageKey);
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

type Step = 'phone' | 'order_code' | 'result';

const STATUS_META: Record<
  OrderVisualStatus,
  {
    label: string;
    bg: string;
    text: string;
    border: string;
    stepIndex: number;
    icon: React.FC<{ className?: string }>;
  }
> = {
  pendente: {
    label: 'Pendente',
    bg: 'bg-amber-50',
    text: 'text-amber-800',
    border: 'border-amber-200',
    stepIndex: 0,
    icon: Clock,
  },
  em_preparacao: {
    label: 'Em preparação',
    bg: 'bg-sky-50',
    text: 'text-sky-800',
    border: 'border-sky-200',
    stepIndex: 1,
    icon: Package,
  },
  em_rota: {
    label: 'Em rota',
    bg: 'bg-indigo-50',
    text: 'text-indigo-800',
    border: 'border-indigo-200',
    stepIndex: 2,
    icon: Truck,
  },
  entregue: {
    label: 'Entregue',
    bg: 'bg-emerald-50',
    text: 'text-emerald-800',
    border: 'border-emerald-200',
    stepIndex: 3,
    icon: CheckCircle2,
  },
  cancelado: {
    label: 'Cancelado',
    bg: 'bg-rose-50',
    text: 'text-rose-800',
    border: 'border-rose-200',
    stepIndex: -1,
    icon: XCircle,
  },
};

const PROGRESS_STEPS: Array<{ key: OrderVisualStatus; label: string }> = [
  { key: 'pendente', label: 'Pendente' },
  { key: 'em_preparacao', label: 'Em preparação' },
  { key: 'em_rota', label: 'Em rota' },
  { key: 'entregue', label: 'Entregue' },
];

function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return 'Não informada';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return formatarDataBR(iso);
    return d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return formatarDataBR(iso);
  }
}

export const OrderLookupModal: React.FC<OrderLookupModalProps> = ({
  open,
  onClose,
  empresaId,
  empresaSlug,
  empresaNome,
  primaryColor = '#166534',
  initialPhone = '',
  initialOrderCode = '',
}) => {
  useBodyScrollLock(open);
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const pwaDismissScope = String(empresaId || empresaSlug || '').trim();
  const pwaDismissKey = pwaDismissScope ? `pwa_install_dismissed_${pwaDismissScope}` : '';

  const [step, setStep] = useState<Step>('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [orderCodeInput, setOrderCodeInput] = useState('');
  const [multiplosCadastros, setMultiplosCadastros] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [orderResult, setOrderResult] = useState<PublicOrderLookupResult | null>(null);
  const [installingPwa, setInstallingPwa] = useState(false);
  const [pwaFeedback, setPwaFeedback] = useState<string | null>(null);
  const [standalone, setStandalone] = useState<boolean>(() => isRunningStandalone());
  const [pwaDismissed, setPwaDismissed] = useState<boolean>(() => readPwaDismissed(pwaDismissKey));

  useEffect(() => {
    setPwaDismissed(readPwaDismissed(pwaDismissKey));
  }, [pwaDismissKey]);

  useEffect(() => {
    setStandalone(isRunningStandalone());
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = () => setStandalone(isRunningStandalone());
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const handleDismissPwa = () => {
    setPwaDismissed(true);
    if (pwaDismissKey && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(pwaDismissKey, '1');
      } catch {
        // Ignora erro de quota/privacidade do navegador
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    const cleanPhone = normalizeBrazilPhoneInput(initialPhone);
    const cleanCode = normalizeOrderCodeInput(initialOrderCode).slice(0, 8);
    setErrorMsg(null);
    setInfoMsg(null);
    setPwaFeedback(null);
    setOrderResult(null);
    setMultiplosCadastros(false);

    if (cleanPhone) {
      setPhoneInput(formatBrazilianWhatsAppMask(cleanPhone));
    }
    if (cleanCode) {
      setOrderCodeInput(cleanCode);
    }

    if (cleanPhone.length >= 10 && cleanCode.length >= 8) {
      // Veio direto da confirmação do pedido: consulta imediatamente usando validação quádrupla no servidor
      setStep('order_code');
      setSubmitting(true);
      void lookupCustomerOrder({
        empresaSlug,
        telefone: cleanPhone,
        numeroPedido: cleanCode,
      })
        .then((res) => {
          if (res.ok && res.encontrado && res.pedido) {
            setOrderResult(res.pedido);
            setStep('result');
          } else {
            setErrorMsg(
              res.error ||
                'Não encontramos um pedido com essa combinação de telefone e número do pedido nesta loja.'
            );
          }
        })
        .finally(() => setSubmitting(false));
    } else {
      setStep('phone');
    }
  }, [open, empresaSlug, initialPhone, initialOrderCode]);

  if (!open) return null;

  const handleIdentifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    const cleanPhone = normalizeBrazilPhoneInput(phoneInput);
    if (cleanPhone.length < 10) {
      setErrorMsg('Informe seu telefone ou WhatsApp completo com DDD.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await identifyCustomerOrderByPhone(empresaSlug, cleanPhone);
      if (!res.ok) {
        setErrorMsg(res.error || 'Não foi possível verificar seu telefone agora.');
        return;
      }

      if (res.status === 'nao_encontrado') {
        setInfoMsg(
          'Não encontramos nenhum cadastro com esse telefone nesta loja. Confira o DDD e o número digitado ou informe o número do seu pedido se ele foi feito com outro contato.'
        );
        return;
      }

      setMultiplosCadastros(Boolean(res.multiplosCadastros));
      setStep('order_code');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanPhone = normalizeBrazilPhoneInput(phoneInput);
    const cleanCode = normalizeOrderCodeInput(orderCodeInput);

    if (cleanPhone.length < 10) {
      setStep('phone');
      setErrorMsg('Informe seu telefone ou WhatsApp completo com DDD.');
      return;
    }
    if (!/^[0-9A-F-]{8,36}$/.test(cleanCode)) {
      setErrorMsg(
        'Informe o número do pedido com 8 caracteres (ex.: #A1B2C3D4) recebido na confirmação da compra.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await lookupCustomerOrder({
        empresaSlug,
        telefone: cleanPhone,
        numeroPedido: cleanCode,
      });
      if (!res.ok || !res.encontrado || !res.pedido) {
        setErrorMsg(
          res.error ||
            'Não encontramos um pedido com essa combinação de telefone e número do pedido nesta loja.'
        );
        return;
      }
      setOrderResult(res.pedido);
      setStep('result');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInstallPwa = async () => {
    setPwaFeedback(null);
    setInstallingPwa(true);
    try {
      const accepted = await install();
      if (accepted) {
        setPwaFeedback('Instalação confirmada pelo navegador.');
      } else {
        setPwaFeedback('Instalação cancelada. Você pode adicionar quando quiser.');
      }
    } catch {
      setPwaFeedback('Não foi possível abrir o instalador neste navegador.');
    } finally {
      setInstallingPwa(false);
    }
  };

  const handleConsultAnother = () => {
    setOrderResult(null);
    setOrderCodeInput('');
    setErrorMsg(null);
    setInfoMsg(null);
    setPwaFeedback(null);
    setStep('phone');
  };

  const statusMeta = orderResult ? STATUS_META[orderResult.status_visual] : STATUS_META.pendente;
  const StatusIcon = statusMeta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Acompanhar meus pedidos"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto bg-[#FAF8F5] rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="sticky top-0 z-10 px-5 py-4 text-white flex items-center justify-between gap-3"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-extrabold leading-tight truncate">
              Acompanhar meus pedidos
            </h2>
            <p className="text-[11px] text-white/85 truncate">
              {empresaNome} · Sem precisar criar conta ou senha
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* ETAPA 1: TELEFONE */}
          {step === 'phone' && (
            <form onSubmit={(e) => void handleIdentifySubmit(e)} className="space-y-4">
              <div className="rounded-2xl bg-white border border-[#EAE5DC] p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Phone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[#1F2421]">
                      Informe seu WhatsApp / Telefone
                    </p>
                    <p className="text-xs text-[#5C645E] mt-0.5 leading-relaxed">
                      Localizamos seu cadastro diretamente na loja, sem SMS, sem senha e sem precisar criar uma conta nova.
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="lookup-phone-input"
                    className="block text-xs font-bold text-[#1F2421] mb-1.5"
                  >
                    Telefone / WhatsApp com DDD
                  </label>
                  <input
                    id="lookup-phone-input"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    autoFocus
                    value={phoneInput}
                    onChange={(e) => {
                      const digits = normalizeBrazilPhoneInput(e.target.value);
                      setPhoneInput(formatBrazilianWhatsAppMask(digits));
                      setErrorMsg(null);
                      setInfoMsg(null);
                    }}
                    placeholder="(44) 99999-9999"
                    className="w-full h-12 px-4 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-base font-semibold text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#166534]/30"
                  />
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {infoMsg && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 disabled:opacity-60 cursor-pointer transition-opacity"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Search className="w-4 h-4" />
                  <span>{submitting ? 'Verificando...' : 'Acompanhar meus pedidos'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#5C645E] px-1">
                <ShieldCheck className="w-4 h-4 text-[#166534] shrink-0" />
                <span>
                  Por segurança, após localizar seu telefone pediremos o número do pedido para exibir os detalhes da compra.
                </span>
              </div>
            </form>
          )}

          {/* ETAPA 2: CONFIRMAÇÃO DO NÚMERO DO PEDIDO */}
          {step === 'order_code' && (
            <form onSubmit={(e) => void handleLookupSubmit(e)} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('phone');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5C645E] hover:text-[#1F2421] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Alterar telefone ({phoneInput})</span>
              </button>

              <div className="rounded-2xl bg-white border border-[#EAE5DC] p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Hash className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[#1F2421]">
                      Confirme o número do seu pedido
                    </p>
                    <p className="text-xs text-[#5C645E] mt-0.5 leading-relaxed">
                      {multiplosCadastros
                        ? 'Encontramos mais de um cadastro associado a esse telefone. Para proteger seus dados, confirme o número do pedido que deseja consultar.'
                        : 'Para proteger seu histórico de compras, informe o número do pedido (protocolo de 8 caracteres recebido após a compra).'}
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="lookup-order-code"
                    className="block text-xs font-bold text-[#1F2421] mb-1.5"
                  >
                    Número do pedido
                  </label>
                  <input
                    id="lookup-order-code"
                    type="text"
                    autoFocus
                    autoCapitalize="characters"
                    value={orderCodeInput}
                    onChange={(e) => {
                      setOrderCodeInput(e.target.value.toUpperCase());
                      setErrorMsg(null);
                    }}
                    placeholder="Ex.: #A1B2C3D4"
                    className="w-full h-12 px-4 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-base font-mono font-bold text-[#1F2421] focus:outline-none focus:ring-2 focus:ring-[#166534]/30"
                  />
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs text-rose-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 disabled:opacity-60 cursor-pointer transition-opacity"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Package className="w-4 h-4" />
                  <span>{submitting ? 'Consultando...' : 'Ver detalhes do pedido'}</span>
                </button>
              </div>
            </form>
          )}

          {/* ETAPA 3: RESULTADO DA CONSULTA + CONVITE PWA */}
          {step === 'result' && orderResult && (
            <div className="space-y-4">
              {/* Cartão do pedido */}
              <div className="rounded-2xl bg-white border border-[#EAE5DC] p-4 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                      Pedido
                    </p>
                    <p className="text-xl font-mono font-extrabold text-[#1F2421]">
                      #{orderResult.numero_pedido}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold border ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}
                  >
                    <StatusIcon className="w-3.5 h-3.5" />
                    <span>{statusMeta.label}</span>
                  </span>
                </div>

                {/* Linha de progresso visual (quando não cancelado) */}
                {orderResult.status_visual !== 'cancelado' && (
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {PROGRESS_STEPS.map((st, idx) => {
                      const done = idx <= statusMeta.stepIndex;
                      return (
                        <div key={st.key} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done ? 'bg-[#166534]' : 'bg-[#EAE5DC]'
                            }`}
                          />
                          <p
                            className={`text-[10px] leading-tight font-bold text-center ${
                              done ? 'text-[#166534]' : 'text-[#8B928D]'
                            }`}
                          >
                            {st.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Datas */}
                <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#F0ECE4]">
                  <div className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] px-3 py-2">
                    <p className="text-[10px] font-bold text-[#5C645E] flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Data da compra
                    </p>
                    <p className="text-xs font-extrabold text-[#1F2421] mt-0.5">
                      {formatDateTimeBR(orderResult.data_compra)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] px-3 py-2">
                    <p className="text-[10px] font-bold text-[#5C645E] flex items-center gap-1">
                      <Truck className="w-3 h-3" />
                      Previsão de entrega
                    </p>
                    <p className="text-xs font-extrabold text-[#1F2421] mt-0.5">
                      {orderResult.data_prevista_entrega
                        ? formatarDataBR(orderResult.data_prevista_entrega)
                        : 'A confirmar'}
                    </p>
                  </div>
                </div>

                {/* Produtos e quantidades */}
                <div className="space-y-2 pt-2 border-t border-[#F0ECE4]">
                  <p className="text-xs font-extrabold text-[#1F2421]">
                    Produtos do pedido
                  </p>
                  {orderResult.itens.length > 0 ? (
                    <ul className="space-y-1.5">
                      {orderResult.itens.map((item, idx) => (
                        <li
                          key={`${item.nome}-${idx}`}
                          className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-lg bg-[#FAF8F5]"
                        >
                          <span className="text-[#1F2421] font-medium truncate">
                            {item.nome}
                          </span>
                          <span className="font-mono font-bold text-[#166534] shrink-0">
                            {item.quantidade}x
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-[#5C645E]">
                      Os itens deste pedido estão sendo confirmados pela loja.
                    </p>
                  )}
                </div>

                {/* Total */}
                <div className="pt-2 border-t border-[#F0ECE4] space-y-1 text-xs">
                  {orderResult.taxa_entrega > 0 && (
                    <>
                      <div className="flex items-center justify-between text-[#5C645E]">
                        <span>Subtotal</span>
                        <span className="font-mono font-semibold">
                          {formatBRL(orderResult.valor_produtos)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#5C645E]">
                        <span>Taxa de entrega</span>
                        <span className="font-mono font-semibold">
                          {formatBRL(orderResult.taxa_entrega)}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex items-center justify-between text-sm font-extrabold text-[#1F2421] pt-1">
                    <span>Valor total</span>
                    <span className="font-mono text-base text-[#15803D]">
                      {formatBRL(orderResult.valor_total)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Convite de Instalação PWA (oculto se já instalado ou dispensado) */}
              {!isInstalled && !standalone && !pwaDismissed && (
                <div className="relative rounded-2xl bg-white border border-[#EAE5DC] p-4 space-y-3">
                  <button
                    type="button"
                    aria-label="Dispensar aviso de instalação"
                    onClick={handleDismissPwa}
                    className="absolute top-3 right-3 w-7 h-7 rounded-full text-[#71717A] hover:bg-[#F5F1EA] inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-start gap-2.5 pr-7">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-[#1F2421]">
                        Adicione à tela inicial
                      </p>
                      <p className="text-xs text-[#5C645E] mt-0.5 leading-relaxed">
                        Tenha nossa loja sempre à mão! Adicione o aplicativo à tela inicial do seu celular e acompanhe seus pedidos com mais facilidade.
                      </p>
                    </div>
                  </div>

                  {isInstallable ? (
                    <button
                      type="button"
                      onClick={() => void handleInstallPwa()}
                      disabled={installingPwa}
                      className="w-full h-11 rounded-xl text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer hover:opacity-95 disabled:opacity-60"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {installingPwa
                          ? 'Abrindo instalador...'
                          : isAndroid
                            ? 'Instalar aplicativo no celular'
                            : 'Instalar aplicativo'}
                      </span>
                    </button>
                  ) : isIOS ? (
                    <div className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] p-3 text-xs text-[#1F2421] space-y-1.5">
                      <p className="font-extrabold inline-flex items-center gap-1.5">
                        <Share className="w-3.5 h-3.5 text-[#166534]" />
                        Como instalar no iPhone ou iPad:
                      </p>
                      <ol className="list-decimal list-inside space-y-1 text-[#5C645E]">
                        <li>
                          Toque no botão <strong className="text-[#1F2421]">Compartilhar</strong> na barra do Safari.
                        </li>
                        <li>
                          Role e escolha <strong className="text-[#1F2421]">Adicionar à Tela de Início</strong>.
                        </li>
                        <li>
                          Confirme tocando em <strong className="text-[#1F2421]">Adicionar</strong>.
                        </li>
                      </ol>
                    </div>
                  ) : (
                    <p className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] px-3 py-2 text-[11px] text-[#5C645E]">
                      A instalação automática não está disponível neste navegador agora. Se quiser criar um atalho, use a opção <strong className="text-[#1F2421]">Instalar aplicativo</strong> ou <strong className="text-[#1F2421]">Adicionar à tela inicial</strong> no menu do navegador.
                    </p>
                  )}

                  {pwaFeedback && (
                    <p className="text-[11px] font-semibold text-[#5C645E]">{pwaFeedback}</p>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleConsultAnother}
                  className="flex-1 h-11 rounded-xl border border-[#DDD6C9] bg-white hover:bg-[#F5F1EA] text-[#1F2421] text-xs font-extrabold cursor-pointer"
                >
                  Consultar outro pedido
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 h-11 rounded-xl text-white text-xs font-extrabold cursor-pointer hover:opacity-95"
                  style={{ backgroundColor: primaryColor }}
                >
                  Voltar para a loja
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
