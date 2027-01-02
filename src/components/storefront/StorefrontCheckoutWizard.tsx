import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  Copy,
  CreditCard,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { formatBRL, getProductAvailableStock } from '../../lib/format';
import { TaxaEntregaBairro } from '../../lib/publicChatApi';
import {
  CheckoutSavedAddress,
  isAddressComplete,
  isValidCheckoutPhoneDigits,
} from '../../lib/checkoutAddressStorage';
import {
  formatBrazilianWhatsAppMask,
  normalizeBrazilianWhatsApp,
} from '../../lib/storefrontTracking';
import { normalizeCityComparisonKey } from '../../lib/customerAccountApi';
import { formatCepMask } from '../../lib/storefrontConfig';
import { SupabaseErrorAlert, SupabaseErrorState } from '../SupabaseErrorAlert';
import { StorefrontNationalNotice } from './StorefrontNationalNotice';
import { Produto } from '../../types/gema';

export type WizardPaymentMethod = 'pix' | 'cartao' | 'dinheiro';

const TOTAL_STEPS = 8;
const AUTO_ADVANCE_MS = 220;

interface StorefrontCheckoutWizardProps {
  open: boolean;
  onClose: () => void;
  storeName: string;
  storePrimary: string;
  whatsappHref: string | null;
  chavePix?: string | null;
  onCopyPix: () => void;

  // Dados do cliente e endereço (estado compartilhado com a vitrine)
  nome: string;
  onChangeNome: (val: string) => void;
  telefone: string;
  onChangeTelefone: (val: string) => void;
  cidade: string;
  estado: string;
  isOtherCity: boolean;
  servedCities: string[];
  onSelectServedCity: (city: string) => void;
  onSelectOtherCity: () => void;
  endereco: string;
  onChangeEndereco: (val: string) => void;
  numero: string;
  onChangeNumero: (val: string) => void;
  semNumero: boolean;
  onChangeSemNumero: (val: boolean) => void;
  complemento: string;
  onChangeComplemento: (val: string) => void;
  pontoReferencia: string;
  onChangePontoReferencia: (val: string) => void;
  observacaoCliente: string;
  onChangeObservacaoCliente: (val: string) => void;
  bairro: string;
  onChangeBairro: (val: string) => void;
  cep: string;
  onChangeCep: (val: string) => void;
  requiresCep: boolean;

  // Endereço salvo (P2)
  savedAddress: CheckoutSavedAddress | null;
  onApplySavedAddress: (addr: CheckoutSavedAddress) => void;

  // Carrinho e taxas
  selectedItems: Array<{ produto: Produto; quantidade: number }>;
  allProducts: Produto[];
  onUpdateQty: (product: Produto, delta: number) => void;
  onRemoveProduct: (productId: string) => void;
  deliveryFees: TaxaEntregaBairro[];
  subtotal: number;
  taxaEntrega: number;
  taxaLabel: string;
  calculatingFee: boolean;
  totalComEntrega: number;

  // Pagamento
  formaPagamento: WizardPaymentMethod | '';
  onSelectFormaPagamento: (method: WizardPaymentMethod) => void;

  // Modo nacional (aviso de integração pendente)
  isNationalMode: boolean;
  isShippingIntegrationPending: boolean;
  isPaymentIntegrationPending: boolean;
  checkoutProvider: string;

  // Envio
  submitting: boolean;
  submitError: SupabaseErrorState | null;
  onDismissSubmitError: () => void;
  onSubmitOrder: () => Promise<void> | void;
  onPersistPartialAddress?: (partial: {
    nome: string;
    telefone: string;
    cidade: string;
    rua: string;
    numero: string;
    sem_numero: boolean;
    complemento: string;
    bairro: string;
    referencia: string;
    cep?: string;
    estado?: string;
    observacoes?: string;
  }) => void;
}

const STEP_LABELS: Record<number, string> = {
  1: 'Seus dados',
  2: 'Produto / Kit',
  3: 'Cidade',
  4: 'Rua e número',
  5: 'Complemento',
  6: 'Bairro',
  7: 'Pagamento',
  8: 'Revisão final',
};

function getReadableTextColor(hex: string): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#FFFFFF';
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.72 ? '#111827' : '#FFFFFF';
}

export const StorefrontCheckoutWizard: React.FC<StorefrontCheckoutWizardProps> = ({
  open,
  onClose,
  storeName,
  storePrimary,
  whatsappHref,
  chavePix,
  onCopyPix,
  nome,
  onChangeNome,
  telefone,
  onChangeTelefone,
  cidade,
  estado,
  isOtherCity,
  servedCities,
  onSelectServedCity,
  onSelectOtherCity,
  endereco,
  onChangeEndereco,
  numero,
  onChangeNumero,
  semNumero,
  onChangeSemNumero,
  complemento,
  onChangeComplemento,
  pontoReferencia,
  onChangePontoReferencia,
  observacaoCliente,
  onChangeObservacaoCliente,
  bairro,
  onChangeBairro,
  cep,
  onChangeCep,
  requiresCep,
  savedAddress,
  onApplySavedAddress,
  selectedItems,
  allProducts,
  onUpdateQty,
  onRemoveProduct,
  deliveryFees,
  subtotal,
  taxaEntrega,
  taxaLabel,
  calculatingFee,
  totalComEntrega,
  formaPagamento,
  onSelectFormaPagamento,
  isNationalMode,
  isShippingIntegrationPending,
  isPaymentIntegrationPending,
  checkoutProvider,
  submitting,
  submitError,
  onDismissSubmitError,
  onSubmitOrder,
  onPersistPartialAddress,
}) => {
  const [step, setStep] = useState<number>(1);
  const [stepError, setStepError] = useState<string | null>(null);
  const [showSavedChoice, setShowSavedChoice] = useState<boolean>(false);
  const [justSelectedCity, setJustSelectedCity] = useState<string | null>(null);
  const [justSelectedPayment, setJustSelectedPayment] =
    useState<WizardPaymentMethod | null>(null);

  const autoAdvanceTimerRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const streetInputRef = useRef<HTMLInputElement | null>(null);
  const numberInputRef = useRef<HTMLInputElement | null>(null);
  const complementoInputRef = useRef<HTMLInputElement | null>(null);
  const bairroInputRef = useRef<HTMLInputElement | null>(null);

  const primaryBtnTextColor = useMemo(
    () => getReadableTextColor(storePrimary),
    [storePrimary]
  );

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  // Inicializa o stepper toda vez que o modal abre
  useEffect(() => {
    if (!open) {
      clearAutoAdvance();
      setJustSelectedCity(null);
      setJustSelectedPayment(null);
      return;
    }
    setStep(1);
    setStepError(null);
    setJustSelectedCity(null);
    setJustSelectedPayment(null);
    setShowSavedChoice(isAddressComplete(savedAddress));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Limpa timer de auto-avanço ao desmontar
  useEffect(() => {
    return () => clearAutoAdvance();
  }, []);

  // Auto-foco nativo no campo principal da etapa ativa
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (step === 1) {
        if (!nome.trim()) nameInputRef.current?.focus({ preventScroll: true });
        else if (!isValidCheckoutPhoneDigits(telefone)) {
          phoneInputRef.current?.focus({ preventScroll: true });
        }
      } else if (step === 4) {
        if (!endereco.trim()) streetInputRef.current?.focus({ preventScroll: true });
        else if (!semNumero && !numero.trim()) {
          numberInputRef.current?.focus({ preventScroll: true });
        }
      } else if (step === 5) {
        complementoInputRef.current?.focus({ preventScroll: true });
      } else if (step === 6) {
        bairroInputRef.current?.focus({ preventScroll: true });
      }
    }, 90);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step]);

  // Sugestões de bairro cadastradas na tabela de taxas para a cidade selecionada
  const suggestedBairros = useMemo(() => {
    const cityKey = normalizeCityComparisonKey(cidade);
    const seen = new Set<string>();
    const list: Array<{ nome: string; valor: number }> = [];
    for (const fee of deliveryFees) {
      if (fee.ativo === false) continue;
      const feeCityKey = normalizeCityComparisonKey(fee.cidade || '');
      if (cityKey && feeCityKey && feeCityKey !== cityKey) continue;
      const rawBairro = String(fee.bairro || '').trim();
      if (!rawBairro) continue;
      const bKey = rawBairro.toLowerCase();
      if (seen.has(bKey)) continue;
      seen.add(bKey);
      list.push({ nome: rawBairro, valor: Math.max(0, Number(fee.valor) || 0) });
    }
    return list.slice(0, 12);
  }, [deliveryFees, cidade]);

  const hasE5Content = Boolean(
    complemento.trim() || pontoReferencia.trim() || observacaoCliente.trim()
  );

  const persistSnapshot = (overrides?: Partial<{
    cidade: string;
    complemento: string;
    referencia: string;
    observacoes: string;
  }>) => {
    onPersistPartialAddress?.({
      nome: nome.trim(),
      telefone: normalizeBrazilianWhatsApp(telefone),
      cidade: overrides?.cidade ?? cidade.trim(),
      rua: endereco.trim(),
      numero: semNumero ? '' : numero.trim(),
      sem_numero: semNumero,
      complemento: overrides?.complemento ?? complemento.trim(),
      bairro: bairro.trim(),
      referencia: overrides?.referencia ?? pontoReferencia.trim(),
      cep: cep.trim() || undefined,
      estado: estado.trim() || undefined,
      observacoes: overrides?.observacoes ?? (observacaoCliente.trim() || undefined),
    });
  };

  const goToStep = (nextStep: number) => {
    clearAutoAdvance();
    setStepError(null);
    setJustSelectedCity(null);
    setJustSelectedPayment(null);
    const clamped = Math.max(1, Math.min(TOTAL_STEPS, nextStep));
    setStep(clamped);
  };

  const validateCurrentStep = (): { valid: boolean; reason?: string } => {
    if (step === 1) {
      if (!nome.trim()) {
        return { valid: false, reason: 'Informe seu nome para continuar.' };
      }
      if (!isValidCheckoutPhoneDigits(telefone)) {
        return {
          valid: false,
          reason: 'Informe um WhatsApp válido com DDD (10 ou 11 dígitos).',
        };
      }
      return { valid: true };
    }
    if (step === 2) {
      if (selectedItems.length === 0) {
        return { valid: false, reason: 'Adicione pelo menos 1 produto ao pedido.' };
      }
      return { valid: true };
    }
    if (step === 3) {
      if (isOtherCity) {
        return { valid: false, reason: 'Entrega indisponível para esta cidade.' };
      }
      if (!cidade.trim()) {
        return { valid: false, reason: 'Selecione uma cidade atendida.' };
      }
      return { valid: true };
    }
    if (step === 4) {
      if (!endereco.trim()) {
        return { valid: false, reason: 'Informe a rua ou logradouro.' };
      }
      if (!semNumero && !numero.trim()) {
        return { valid: false, reason: 'Informe o número do endereço' };
      }
      if (requiresCep && cep.replace(/\D/g, '').length < 8) {
        return { valid: false, reason: 'Informe um CEP válido com 8 dígitos.' };
      }
      return { valid: true };
    }
    if (step === 5) {
      return { valid: true };
    }
    if (step === 6) {
      if (!bairro.trim()) {
        return { valid: false, reason: 'Informe o bairro da entrega.' };
      }
      return { valid: true };
    }
    if (step === 7) {
      if (!formaPagamento) {
        return { valid: false, reason: 'Escolha uma forma de pagamento.' };
      }
      return { valid: true };
    }
    return { valid: true };
  };

  const handleNext = () => {
    setStepError(null);
    const check = validateCurrentStep();
    if (!check.valid) {
      setStepError(check.reason || 'Revise os campos desta etapa.');
      if (step === 1 && !nome.trim()) nameInputRef.current?.focus();
      else if (step === 1 && !isValidCheckoutPhoneDigits(telefone)) phoneInputRef.current?.focus();
      else if (step === 4 && !endereco.trim()) streetInputRef.current?.focus();
      else if (step === 4 && !semNumero && !numero.trim()) numberInputRef.current?.focus();
      else if (step === 6 && !bairro.trim()) bairroInputRef.current?.focus();
      return;
    }

    if (step === 5 && !hasE5Content) {
      // Botão "Pular": avança sem gravar novos dados opcionais
      goToStep(6);
      return;
    }

    if (step === 1 || step === 4 || step === 5 || step === 6) {
      persistSnapshot();
    }

    if (step < TOTAL_STEPS) {
      goToStep(step + 1);
    }
  };

  const handleCityClick = (city: string) => {
    clearAutoAdvance();
    setStepError(null);
    onSelectServedCity(city);
    setJustSelectedCity(city);
    persistSnapshot({ cidade: city });
    // P1/E3: salva imediatamente e auto-avança para E4 em <= 300ms (220ms)
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      setJustSelectedCity(null);
      setStep(4);
    }, AUTO_ADVANCE_MS);
  };

  const handlePaymentClick = (method: WizardPaymentMethod) => {
    clearAutoAdvance();
    setStepError(null);
    onSelectFormaPagamento(method);
    setJustSelectedPayment(method);
    // P1/E7: consistente com E3, auto-avança para E8 (revisão final) em 220ms
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      setJustSelectedPayment(null);
      setStep(8);
    }, AUTO_ADVANCE_MS);
  };

  const handleUseSavedAddress = () => {
    if (!savedAddress) return;
    onApplySavedAddress(savedAddress);
    setShowSavedChoice(false);
    setStepError(null);
    // P2: pula E1 e E3–E6 e vai direto para E7 (Pagamento)
    setStep(7);
  };

  const handleSwitchAddress = () => {
    setShowSavedChoice(false);
    setStepError(null);
    setStep(1);
  };

  const handleFinalSubmit = async () => {
    onDismissSubmitError();
    if (submitting) return;
    await onSubmitOrder();
  };

  const footerCheck = validateCurrentStep();
  const isFooterButtonDisabled =
    submitting ||
    selectedItems.length === 0 ||
    (step === 3 && (isOtherCity || !cidade.trim())) ||
    (step === 7 && !formaPagamento);

  const primaryCtaLabel = useMemo(() => {
    if (step === 5) return hasE5Content ? 'Próximo' : 'Pular';
    if (step === 7) return 'Revisar pedido';
    if (step === 8) {
      return submitting
        ? 'Enviando...'
        : `Concluir Pedido • ${formatBRL(totalComEntrega)}`;
    }
    return 'Próximo';
  }, [step, hasE5Content, submitting, totalComEntrega]);

  if (!open) return null;

  const progressPct = Math.round((step / TOTAL_STEPS) * 100);
  const formattedNumberDisplay = semNumero ? 'S/N' : numero.trim();
  const paymentLabelMap: Record<WizardPaymentMethod, string> = {
    pix: 'Pix',
    cartao: 'Cartão na entrega',
    dinheiro: 'Dinheiro na entrega',
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Checkout guiado"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* CABEÇALHO FIXO */}
        <header className="px-4 pt-3.5 pb-3 bg-white border-b border-[#EAE5DC] shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-[#1C211E] leading-tight">
                Checkout
              </h2>
              <p className="text-xs font-semibold text-[#3F4741] leading-snug mt-0.5">
                <span className="font-extrabold" style={{ color: storePrimary }}>
                  Etapa {step} de {TOTAL_STEPS}
                </span>
                <span className="mx-1.5 text-[#9CA3AF]">•</span>
                <span>{STEP_LABELS[step]}</span>
              </p>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label="Fechar checkout"
              className="w-9 h-9 rounded-full bg-[#F6F5F2] border border-[#E5E0D7] hover:bg-[#ECE8E0] text-[#3F4741] flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            className="w-full h-1.5 rounded-full bg-[#ECE8E0] overflow-hidden"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${progressPct}%`,
                backgroundColor: storePrimary,
              }}
            />
          </div>
        </header>

        {/* CORPO ROLÁVEL APENAS ENTRE HEADER E FOOTER */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4 bg-[#FAF9F7]">
          {/* Banner de endereço salvo (P2) */}
          {showSavedChoice && savedAddress && isAddressComplete(savedAddress) && step === 1 && (
            <section className="rounded-2xl border-2 bg-white p-3.5 space-y-3 shadow-xs" style={{ borderColor: storePrimary }}>
              <div className="flex items-start gap-2.5">
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                >
                  <MapPin className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[#3F4741]">
                    Endereço salvo encontrado
                  </p>
                  <p className="text-sm font-bold text-[#1C211E] leading-snug mt-0.5">
                    {savedAddress.rua},{' '}
                    {savedAddress.sem_numero ? 'S/N' : savedAddress.numero}
                    {savedAddress.complemento ? ` — ${savedAddress.complemento}` : ''}
                  </p>
                  <p className="text-xs text-[#5C645E] leading-snug">
                    {savedAddress.bairro} · {savedAddress.cidade}
                    {savedAddress.nome ? ` · ${savedAddress.nome}` : ''}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleUseSavedAddress}
                  className="h-10 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-transform active:scale-[0.99]"
                  style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Usar endereço salvo</span>
                </button>
                <button
                  type="button"
                  onClick={handleSwitchAddress}
                  className="h-10 px-3 rounded-xl bg-white border border-[#D4CFC4] hover:bg-[#F3F1EC] text-xs font-bold text-[#1C211E] cursor-pointer"
                >
                  Trocar endereço
                </button>
              </div>
            </section>
          )}

          {/* E1: Nome e WhatsApp */}
          {step === 1 && (
            <section className="space-y-3.5 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Quem vai receber o pedido?
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Usaremos seu WhatsApp apenas para confirmar e acompanhar a entrega.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-nome"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Nome completo *
                </label>
                <input
                  ref={nameInputRef}
                  id="checkout-nome"
                  type="text"
                  autoComplete="name"
                  value={nome}
                  onChange={(e) => {
                    onChangeNome(e.target.value);
                    if (stepError) setStepError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleNext();
                    }
                  }}
                  placeholder="Ex.: Maria Oliveira"
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-whatsapp"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  WhatsApp com DDD *
                </label>
                <input
                  ref={phoneInputRef}
                  id="checkout-whatsapp"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  value={telefone}
                  onChange={(e) => {
                    onChangeTelefone(formatBrazilianWhatsAppMask(e.target.value));
                    if (stepError) setStepError(null);
                  }}
                  onBlur={() => {
                    const norm = normalizeBrazilianWhatsApp(telefone);
                    if (norm.length >= 10) {
                      onChangeTelefone(formatBrazilianWhatsAppMask(norm));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleNext();
                    }
                  }}
                  placeholder="(41) 99999-9999"
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm font-mono text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>
            </section>
          )}

          {/* E2: Produto / Kit */}
          {step === 2 && (
            <section className="space-y-3 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Confira seu Produto / Kit
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Ajuste a quantidade desejada antes de escolher o endereço.
                </p>
              </div>

              <div className="divide-y divide-[#ECE8E0] border border-[#E7E2D8] rounded-xl overflow-hidden">
                {selectedItems.map(({ produto, quantidade }) => {
                  const unitPrice = Number(produto.preco_venda) || 0;
                  const maxStock = getProductAvailableStock(produto, allProducts);
                  const canDecrement = quantidade > 1;
                  const canRemove = selectedItems.length > 1;
                  return (
                    <div
                      key={produto.id}
                      className="p-3 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[#1C211E] leading-snug">
                          {produto.nome}
                        </p>
                        <p className="text-xs text-[#5C645E] tabular-nums mt-0.5">
                          {formatBRL(unitPrice)} un. • Subtotal:{' '}
                          <strong className="text-[#15803D]">
                            {formatBRL(unitPrice * quantidade)}
                          </strong>
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="inline-flex items-center bg-[#F6F5F2] border border-[#DFD8CC] rounded-full p-0.5 gap-0.5">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(produto, -1)}
                            disabled={!canDecrement}
                            aria-label={`Diminuir quantidade de ${produto.nome}`}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center tabular-nums text-sm font-extrabold text-[#1C211E]">
                            {quantidade}
                          </span>
                          <button
                            type="button"
                            onClick={() => onUpdateQty(produto, 1)}
                            disabled={quantidade >= maxStock}
                            aria-label={`Aumentar quantidade de ${produto.nome}`}
                            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                            style={{ color: storePrimary }}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {canRemove && (
                          <button
                            type="button"
                            onClick={() => onRemoveProduct(produto.id)}
                            aria-label={`Remover ${produto.nome}`}
                            className="w-8 h-8 rounded-full text-[#71717A] hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-1 text-sm">
                <span className="font-semibold text-[#5C645E]">Subtotal dos itens</span>
                <span className="font-extrabold tabular-nums text-[#1C211E]">
                  {formatBRL(subtotal)}
                </span>
              </div>
            </section>
          )}

          {/* E3: Cidade (salva e auto-avança <= 300ms) */}
          {step === 3 && (
            <section className="space-y-3 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Em qual cidade vamos entregar?
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Toque na sua cidade para continuar automaticamente.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {servedCities.map((city) => {
                  const isCurrent =
                    !isOtherCity &&
                    normalizeCityComparisonKey(cidade) === normalizeCityComparisonKey(city);
                  const isFlash = justSelectedCity === city;
                  return (
                    <button
                      key={city}
                      type="button"
                      onClick={() => handleCityClick(city)}
                      className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border-2 text-sm font-bold flex items-center justify-between gap-2 text-left cursor-pointer transition-all active:scale-[0.99] ${
                        isCurrent || isFlash
                          ? 'shadow-xs'
                          : 'bg-white border-[#DDD6C9] text-[#1C211E] hover:border-[#9CA3AF]'
                      }`}
                      style={
                        isCurrent || isFlash
                          ? {
                              borderColor: storePrimary,
                              backgroundColor: `${storePrimary}14`,
                              color: '#1C211E',
                            }
                          : undefined
                      }
                    >
                      <span className="truncate">{city}</span>
                      {(isCurrent || isFlash) && (
                        <span
                          className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: storePrimary,
                            color: primaryBtnTextColor,
                          }}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => {
                    clearAutoAdvance();
                    setJustSelectedCity(null);
                    setStepError(null);
                    onSelectOtherCity();
                  }}
                  className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border-2 text-sm font-bold text-left cursor-pointer transition-colors ${
                    isOtherCity
                      ? 'bg-amber-100 border-amber-500 text-amber-950'
                      : 'bg-amber-50/70 border-amber-300 text-amber-900 hover:bg-amber-100/80'
                  }`}
                >
                  Outra cidade
                </button>
              </div>

              {servedCities.length === 0 && !isOtherCity && (
                <p className="text-xs text-[#5C645E] bg-[#F6F5F2] border border-[#E7E2D8] rounded-xl p-3">
                  Nenhuma cidade pré-cadastrada encontrada para esta loja. Fale pelo WhatsApp para confirmar entrega.
                </p>
              )}

              {isOtherCity && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                  <p className="text-xs font-semibold text-amber-900 flex items-start gap-2 leading-snug">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                    <span>
                      Essa cidade não está na área de entrega automática. Consulte disponibilidade pelo WhatsApp.
                    </span>
                  </p>
                  {whatsappHref && (
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full h-10 rounded-xl bg-[#25D366] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Falar no WhatsApp</span>
                    </a>
                  )}
                </div>
              )}
            </section>
          )}

          {/* E4: Rua e Número NA MESMA LINHA HORIZONTAL */}
          {step === 4 && (
            <section className="space-y-3.5 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Qual a rua e o número?
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Cidade selecionada: <strong className="text-[#1C211E]">{cidade}</strong>
                </p>
              </div>

              <div className="grid grid-cols-12 gap-2.5 items-start">
                <div className="col-span-8 space-y-1.5">
                  <label
                    htmlFor="checkout-rua"
                    className="block text-xs font-bold text-[#2F3731]"
                  >
                    Rua / Logradouro *
                  </label>
                  <input
                    ref={streetInputRef}
                    id="checkout-rua"
                    type="text"
                    autoComplete="address-line1"
                    value={endereco}
                    onChange={(e) => {
                      onChangeEndereco(e.target.value);
                      if (stepError) setStepError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (!semNumero && !numero.trim()) numberInputRef.current?.focus();
                        else handleNext();
                      }
                    }}
                    placeholder="Ex.: Rua das Flores"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                    style={{ ['--tw-ring-color' as string]: storePrimary }}
                  />
                </div>

                <div className="col-span-4 space-y-1.5">
                  <label
                    htmlFor="checkout-numero"
                    className="block text-xs font-bold text-[#2F3731]"
                  >
                    Número *
                  </label>
                  <input
                    ref={numberInputRef}
                    id="checkout-numero"
                    type="text"
                    inputMode="text"
                    disabled={semNumero}
                    value={semNumero ? 'S/N' : numero}
                    onChange={(e) => {
                      onChangeNumero(e.target.value);
                      if (stepError) setStepError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleNext();
                      }
                    }}
                    placeholder="120"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2 disabled:bg-[#F3F1EC] disabled:text-[#6B7280] disabled:cursor-not-allowed"
                    style={{ ['--tw-ring-color' as string]: storePrimary }}
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#3F4741] cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={semNumero}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    onChangeSemNumero(checked);
                    if (checked) {
                      onChangeNumero('');
                      setStepError(null);
                    }
                  }}
                  className="w-4 h-4 rounded accent-[#166534] cursor-pointer"
                  style={{ accentColor: storePrimary }}
                />
                <span>Não tenho número</span>
              </label>

              {requiresCep && (
                <div className="space-y-1.5 pt-1">
                  <label
                    htmlFor="checkout-cep"
                    className="block text-xs font-bold text-[#2F3731]"
                  >
                    CEP *
                  </label>
                  <input
                    id="checkout-cep"
                    type="text"
                    inputMode="numeric"
                    value={cep}
                    onChange={(e) => {
                      onChangeCep(formatCepMask(e.target.value));
                      if (stepError) setStepError(null);
                    }}
                    placeholder="00000-000"
                    className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm font-mono text-[#1C211E] outline-none focus:ring-2"
                    style={{ ['--tw-ring-color' as string]: storePrimary }}
                  />
                </div>
              )}
            </section>
          )}

          {/* E5: Bloco / Apartamento / Referência (opcional — botão Pular / Próximo) */}
          {step === 5 && (
            <section className="space-y-3.5 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Bloco, apartamento ou referência
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Opcional. Se for casa sem complemento, toque em <strong>Pular</strong>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-complemento"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Bloco / Apartamento <span className="font-normal text-[#6B7280]">(opcional)</span>
                </label>
                <input
                  ref={complementoInputRef}
                  id="checkout-complemento"
                  type="text"
                  value={complemento}
                  onChange={(e) => onChangeComplemento(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleNext();
                    }
                  }}
                  placeholder="Ex.: Bloco B, Apto 32"
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-referencia"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Ponto de referência <span className="font-normal text-[#6B7280]">(opcional)</span>
                </label>
                <input
                  id="checkout-referencia"
                  type="text"
                  value={pontoReferencia}
                  onChange={(e) => onChangePontoReferencia(e.target.value)}
                  placeholder="Ex.: Portão azul, perto da padaria"
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-observacao"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Observação do pedido <span className="font-normal text-[#6B7280]">(opcional)</span>
                </label>
                <input
                  id="checkout-observacao"
                  type="text"
                  value={observacaoCliente}
                  onChange={(e) => onChangeObservacaoCliente(e.target.value)}
                  placeholder="Ex.: Troco para R$ 100, melhor horário..."
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>
            </section>
          )}

          {/* E6: Bairro (sugerido pela cidade ou editável) */}
          {step === 6 && (
            <section className="space-y-3.5 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Qual o bairro?
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Usamos o bairro para calcular a taxa de entrega em{' '}
                  <strong className="text-[#1C211E]">{cidade}</strong>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="checkout-bairro"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Bairro *
                </label>
                <input
                  ref={bairroInputRef}
                  id="checkout-bairro"
                  type="text"
                  value={bairro}
                  onChange={(e) => {
                    onChangeBairro(e.target.value);
                    if (stepError) setStepError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleNext();
                    }
                  }}
                  placeholder="Ex.: Centro"
                  className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:ring-2"
                  style={{ ['--tw-ring-color' as string]: storePrimary }}
                />
              </div>

              {suggestedBairros.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                    Bairros sugeridos
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedBairros.map((item) => {
                      const active =
                        bairro.trim().toLowerCase() === item.nome.toLowerCase();
                      return (
                        <button
                          key={item.nome}
                          type="button"
                          onClick={() => {
                            onChangeBairro(item.nome);
                            setStepError(null);
                          }}
                          className={`h-8 px-3 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                            active
                              ? 'border-transparent shadow-xs'
                              : 'bg-[#F6F5F2] border-[#E0DAD0] text-[#1C211E] hover:bg-[#ECE8E0]'
                          }`}
                          style={
                            active
                              ? {
                                  backgroundColor: storePrimary,
                                  color: primaryBtnTextColor,
                                }
                              : undefined
                          }
                        >
                          {item.nome}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="px-3 py-2 rounded-xl bg-[#F6F5F2] border border-[#E7E2D8] flex items-center justify-between text-xs">
                <span className="text-[#5C645E]">
                  Entrega ({calculatingFee ? 'calculando...' : taxaLabel})
                </span>
                <span className="font-extrabold tabular-nums text-[#1C211E]">
                  {taxaEntrega === 0 ? 'Grátis' : formatBRL(taxaEntrega)}
                </span>
              </div>
            </section>
          )}

          {/* E7: Pagamento em 1 passo (Pix "Mais rápido", Cartão, Dinheiro) */}
          {step === 7 && (
            <section className="space-y-3 bg-white p-4 rounded-2xl border border-[#E7E2D8]">
              <div>
                <h3 className="text-base font-extrabold text-[#1C211E]">
                  Como prefere pagar na entrega?
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  Você não paga nada agora. Escolha uma opção para revisar o pedido.
                </p>
              </div>

              <div className="space-y-2.5">
                {(
                  [
                    {
                      id: 'pix' as WizardPaymentMethod,
                      label: 'Pix',
                      subtitle: 'Confirmação ágil direto na entrega',
                      badge: 'Mais rápido',
                      icon: QrCode,
                    },
                    {
                      id: 'cartao' as WizardPaymentMethod,
                      label: 'Cartão',
                      subtitle: 'Débito ou crédito na maquininha',
                      badge: null,
                      icon: CreditCard,
                    },
                    {
                      id: 'dinheiro' as WizardPaymentMethod,
                      label: 'Dinheiro',
                      subtitle: 'Pagamento em espécie ao receber',
                      badge: null,
                      icon: Banknote,
                    },
                  ]
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = formaPagamento === opt.id || justSelectedPayment === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handlePaymentClick(opt.id)}
                      className={`w-full p-3.5 rounded-xl border-2 text-left flex items-center gap-3 cursor-pointer transition-all active:scale-[0.99] ${
                        active ? 'shadow-xs' : 'bg-white border-[#DDD6C9] hover:border-[#9CA3AF]'
                      }`}
                      style={
                        active
                          ? {
                              borderColor: storePrimary,
                              backgroundColor: `${storePrimary}12`,
                            }
                          : undefined
                      }
                    >
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={
                          active
                            ? { backgroundColor: storePrimary, color: primaryBtnTextColor }
                            : { backgroundColor: '#F3F1EC', color: '#3F4741' }
                        }
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-extrabold text-[#1C211E]">
                            {opt.label}
                          </span>
                          {opt.badge && (
                            <span
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[10px] font-bold"
                              style={{
                                backgroundColor: `${storePrimary}1A`,
                                color: storePrimary,
                              }}
                            >
                              <Zap className="w-2.5 h-2.5" />
                              <span>{opt.badge}</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#5C645E] leading-snug mt-0.5">
                          {opt.subtitle}
                        </p>
                      </div>
                      {active && (
                        <span
                          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: storePrimary,
                            color: primaryBtnTextColor,
                          }}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* E8: Revisão Final */}
          {step === 8 && (
            <section className="space-y-3">
              {/* Cliente */}
              <div className="bg-white rounded-2xl border border-[#E7E2D8] p-3.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                    Cliente
                  </p>
                  <p className="text-sm font-extrabold text-[#1C211E] truncate mt-0.5">
                    {nome}
                  </p>
                  <p className="text-xs text-[#5C645E] font-mono">
                    {formatBrazilianWhatsAppMask(normalizeBrazilianWhatsApp(telefone))}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => goToStep(1)}
                  className="text-xs font-bold underline cursor-pointer shrink-0"
                  style={{ color: storePrimary }}
                >
                  Editar
                </button>
              </div>

              {/* Endereço */}
              <div className="bg-white rounded-2xl border border-[#E7E2D8] p-3.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                    Endereço de entrega
                  </p>
                  <p className="text-sm font-extrabold text-[#1C211E] mt-0.5">
                    {endereco}, {formattedNumberDisplay}
                  </p>
                  {complemento.trim() && (
                    <p className="text-xs text-[#3F4741]">{complemento.trim()}</p>
                  )}
                  <p className="text-xs text-[#5C645E]">
                    {bairro} · {cidade}
                    {estado ? `/${estado}` : ''}
                    {cep.trim() ? ` · CEP ${cep.trim()}` : ''}
                  </p>
                  {pontoReferencia.trim() && (
                    <p className="text-xs text-[#5C645E] mt-0.5">
                      Ref.: {pontoReferencia.trim()}
                    </p>
                  )}
                  {observacaoCliente.trim() && (
                    <p className="text-xs text-[#5C645E] mt-0.5">
                      Obs.: {observacaoCliente.trim()}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => goToStep(4)}
                  className="text-xs font-bold underline cursor-pointer shrink-0"
                  style={{ color: storePrimary }}
                >
                  Editar
                </button>
              </div>

              {/* Itens */}
              <div className="bg-white rounded-2xl border border-[#E7E2D8] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                    Itens do pedido
                  </p>
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="text-xs font-bold underline cursor-pointer"
                    style={{ color: storePrimary }}
                  >
                    Editar
                  </button>
                </div>
                <div className="divide-y divide-[#ECE8E0]">
                  {selectedItems.map(({ produto, quantidade }) => (
                    <div
                      key={produto.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-semibold text-[#1C211E] min-w-0 truncate">
                        {quantidade}x {produto.nome}
                      </span>
                      <span className="font-bold tabular-nums text-[#1C211E] shrink-0">
                        {formatBRL((Number(produto.preco_venda) || 0) * quantidade)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-[#ECE8E0] space-y-1 text-xs">
                  <div className="flex items-center justify-between text-[#5C645E]">
                    <span>Produtos</span>
                    <span className="font-semibold tabular-nums text-[#1C211E]">
                      {formatBRL(subtotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#5C645E]">
                    <span>Entrega ({calculatingFee ? 'calculando...' : taxaLabel})</span>
                    <span className="font-semibold tabular-nums text-[#1C211E]">
                      {taxaEntrega === 0 ? 'Grátis' : formatBRL(taxaEntrega)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1.5 border-t border-[#ECE8E0] text-sm">
                    <span className="font-extrabold text-[#1C211E]">Total</span>
                    <span className="font-extrabold tabular-nums text-[#15803D]">
                      {formatBRL(totalComEntrega)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Pagamento */}
              <div className="bg-white rounded-2xl border border-[#E7E2D8] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#5C645E]">
                      Pagamento na entrega
                    </p>
                    <p className="text-sm font-extrabold text-[#1C211E] mt-0.5">
                      {formaPagamento ? paymentLabelMap[formaPagamento] : 'Não selecionado'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => goToStep(7)}
                    className="text-xs font-bold underline cursor-pointer shrink-0"
                    style={{ color: storePrimary }}
                  >
                    Editar
                  </button>
                </div>

                {formaPagamento === 'pix' && chavePix && (
                  <div className="px-3 py-2 rounded-xl bg-[#F6F5F2] border border-[#E5E0D7] flex items-center justify-between gap-2">
                    <p className="text-xs font-mono font-semibold text-[#1C211E] truncate">
                      Chave Pix: {chavePix}
                    </p>
                    <button
                      type="button"
                      onClick={onCopyPix}
                      className="h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      style={{
                        backgroundColor: `${storePrimary}1A`,
                        color: storePrimary,
                      }}
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copiar</span>
                    </button>
                  </div>
                )}
              </div>

              {isNationalMode &&
                (isShippingIntegrationPending || isPaymentIntegrationPending) && (
                  <StorefrontNationalNotice
                    mode="checkout"
                    storeName={storeName}
                    provider={checkoutProvider}
                    whatsappHref={whatsappHref}
                    shippingPending={isShippingIntegrationPending}
                    paymentPending={isPaymentIntegrationPending}
                  />
                )}

              {submitError && (
                <SupabaseErrorAlert
                  error={submitError}
                  onDismiss={onDismissSubmitError}
                />
              )}
            </section>
          )}

          {/* Erro inline da etapa atual */}
          {stepError && step < 8 && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{stepError}</span>
            </div>
          )}
        </div>

        {/* RODAPÉ FIXO */}
        <footer className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white border-t border-[#EAE5DC] shrink-0 space-y-2">
          {isFooterButtonDisabled && !submitting && !footerCheck.valid && (
            <p className="text-[11px] font-semibold text-[#5C645E] text-center">
              {footerCheck.reason}
            </p>
          )}
          <div className="flex items-center gap-2.5">
            {step > 1 && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => goToStep(step - 1)}
                className="h-12 px-4 rounded-xl bg-white border border-[#D4CFC4] hover:bg-[#F3F1EC] text-sm font-bold text-[#1C211E] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>Voltar</span>
              </button>
            )}

            {step < 8 ? (
              <button
                type="button"
                disabled={isFooterButtonDisabled}
                onClick={handleNext}
                title={
                  isFooterButtonDisabled && !footerCheck.valid
                    ? footerCheck.reason
                    : undefined
                }
                className={`flex-1 h-12 px-4 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm transition-opacity ${
                  isFooterButtonDisabled
                    ? 'opacity-50 cursor-not-allowed'
                    : 'cursor-pointer hover:opacity-95 active:scale-[0.99]'
                }`}
                style={{
                  backgroundColor: storePrimary,
                  color: primaryBtnTextColor,
                }}
              >
                <span>{primaryCtaLabel}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                disabled={isFooterButtonDisabled}
                onClick={() => void handleFinalSubmit()}
                className={`flex-1 h-12 px-4 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-opacity ${
                  isFooterButtonDisabled
                    ? 'opacity-55 cursor-not-allowed'
                    : 'cursor-pointer hover:opacity-95 active:scale-[0.99]'
                }`}
                style={{
                  backgroundColor: storePrimary,
                  color: primaryBtnTextColor,
                }}
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                )}
                <span>{primaryCtaLabel}</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
