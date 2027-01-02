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
  Pencil,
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
  formatCompactAddressSummary,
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

type CheckoutTurn =
  | 'telefone'
  | 'nome'
  | 'cidade_rua_numero'
  | 'complemento'
  | 'bairro_pagamento'
  | 'revisao';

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

  // Endereço salvo e busca por telefone (isolado por empresa_id)
  savedAddress: CheckoutSavedAddress | null;
  onApplySavedAddress: (addr: CheckoutSavedAddress) => void;
  onLookupClientByPhone?: (phoneDigits: string) => Promise<CheckoutSavedAddress | null>;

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
  onLookupClientByPhone,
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
  const [turn, setTurn] = useState<CheckoutTurn>('telefone');
  const [turnError, setTurnError] = useState<string | null>(null);
  const [lookingUpPhone, setLookingUpPhone] = useState(false);
  const [matchedGreetingAddr, setMatchedGreetingAddr] =
    useState<CheckoutSavedAddress | null>(null);
  const [showCorrectMenu, setShowCorrectMenu] = useState(false);
  const lastLookedUpPhoneRef = useRef<string>('');

  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const streetInputRef = useRef<HTMLInputElement | null>(null);
  const numberInputRef = useRef<HTMLInputElement | null>(null);
  const complementoInputRef = useRef<HTMLInputElement | null>(null);
  const bairroInputRef = useRef<HTMLInputElement | null>(null);

  const primaryBtnTextColor = useMemo(
    () => getReadableTextColor(storePrimary),
    [storePrimary]
  );

  const currentSnapshot = useMemo<CheckoutSavedAddress>(
    () => ({
      nome: nome.trim(),
      telefone: normalizeBrazilianWhatsApp(telefone),
      cidade: cidade.trim(),
      rua: endereco.trim(),
      numero: semNumero ? '' : numero.trim(),
      complemento: complemento.trim(),
      bairro: bairro.trim(),
      referencia: pontoReferencia.trim(),
      sem_numero: semNumero,
      cep: cep.trim() || undefined,
      estado: estado.trim() || undefined,
      observacoes: observacaoCliente.trim() || undefined,
      atualizado_em: new Date().toISOString(),
    }),
    [
      nome,
      telefone,
      cidade,
      endereco,
      numero,
      semNumero,
      complemento,
      bairro,
      pontoReferencia,
      cep,
      estado,
      observacaoCliente,
    ]
  );

  // Ao abrir: se já existe endereço completo salvo (ou preenchido), abre DIRETO no Resumo Final (fluxo de 3 cliques!)
  useEffect(() => {
    if (!open) {
      setShowCorrectMenu(false);
      setTurnError(null);
      setLookingUpPhone(false);
      lastLookedUpPhoneRef.current = '';
      return;
    }

    if (!formaPagamento) {
      onSelectFormaPagamento('pix');
    }

    const activeSaved = isAddressComplete(savedAddress)
      ? savedAddress
      : isAddressComplete(currentSnapshot)
        ? currentSnapshot
        : null;

    if (activeSaved) {
      if (savedAddress && isAddressComplete(savedAddress)) {
        onApplySavedAddress(savedAddress);
      }
      setMatchedGreetingAddr(activeSaved);
      setTurn('revisao');
      setTurnError(null);
      setShowCorrectMenu(false);
      return;
    }

    setMatchedGreetingAddr(null);
    setTurn('telefone');
    setTurnError(null);
    setShowCorrectMenu(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Auto-foco suave no campo principal de cada turno
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (turn === 'telefone') {
        phoneInputRef.current?.focus({ preventScroll: true });
      } else if (turn === 'nome') {
        nameInputRef.current?.focus({ preventScroll: true });
      } else if (turn === 'cidade_rua_numero') {
        if (cidade.trim() && !endereco.trim()) {
          streetInputRef.current?.focus({ preventScroll: true });
        } else if (cidade.trim() && !semNumero && !numero.trim()) {
          numberInputRef.current?.focus({ preventScroll: true });
        }
      } else if (turn === 'complemento') {
        complementoInputRef.current?.focus({ preventScroll: true });
      } else if (turn === 'bairro_pagamento') {
        if (!bairro.trim()) {
          bairroInputRef.current?.focus({ preventScroll: true });
        }
      }
    }, 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, turn]);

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
    return list.slice(0, 10);
  }, [deliveryFees, cidade]);

  const hasComplementoContent = Boolean(
    complemento.trim() || pontoReferencia.trim() || observacaoCliente.trim()
  );

  const persistSnapshot = (
    overrides?: Partial<{
      nome: string;
      telefone: string;
      cidade: string;
      rua: string;
      numero: string;
      sem_numero: boolean;
      complemento: string;
      bairro: string;
      referencia: string;
      cep: string;
      estado: string;
      observacoes: string;
    }>
  ) => {
    onPersistPartialAddress?.({
      nome: overrides?.nome ?? nome.trim(),
      telefone: overrides?.telefone ?? normalizeBrazilianWhatsApp(telefone),
      cidade: overrides?.cidade ?? cidade.trim(),
      rua: overrides?.rua ?? endereco.trim(),
      numero:
        overrides?.sem_numero ?? semNumero
          ? ''
          : overrides?.numero ?? numero.trim(),
      sem_numero: overrides?.sem_numero ?? semNumero,
      complemento: overrides?.complemento ?? complemento.trim(),
      bairro: overrides?.bairro ?? bairro.trim(),
      referencia: overrides?.referencia ?? pontoReferencia.trim(),
      cep: (overrides?.cep ?? cep.trim()) || undefined,
      estado: (overrides?.estado ?? estado.trim()) || undefined,
      observacoes:
        (overrides?.observacoes ?? observacaoCliente.trim()) || undefined,
    });
  };

  const clearIdentityAndAddressExceptPhone = (keepPhoneMasked: string) => {
    onChangeTelefone(keepPhoneMasked);
    onChangeNome('');
    onChangeEndereco('');
    onChangeNumero('');
    onChangeSemNumero(false);
    onChangeComplemento('');
    onChangePontoReferencia('');
    onChangeObservacaoCliente('');
    onChangeBairro('');
    onChangeCep('');
    setMatchedGreetingAddr(null);
  };

  const runPhoneLookup = async (rawPhone: string): Promise<boolean> => {
    const digits = normalizeBrazilianWhatsApp(rawPhone);
    if (digits.length < 10) return false;
    if (!onLookupClientByPhone) return false;
    if (lastLookedUpPhoneRef.current === digits) return false;
    lastLookedUpPhoneRef.current = digits;

    setLookingUpPhone(true);
    try {
      const matched = await onLookupClientByPhone(digits);
      if (matched && isAddressComplete(matched)) {
        onApplySavedAddress(matched);
        setMatchedGreetingAddr(matched);
        if (!formaPagamento) onSelectFormaPagamento('pix');
        setTurnError(null);
        setTurn('revisao');
        return true;
      }
      // Telefone novo ou sem endereço completo: garante que não mistura dados antigos!
      const currentPhoneDigits = normalizeBrazilianWhatsApp(telefone);
      if (matched && matched.nome && normalizeBrazilianWhatsApp(matched.telefone) === digits) {
        onChangeNome(matched.nome);
        onChangeTelefone(formatBrazilianWhatsAppMask(digits));
        if (matched.rua) onChangeEndereco(matched.rua);
        if (matched.sem_numero) {
          onChangeSemNumero(true);
          onChangeNumero('');
        } else if (matched.numero) {
          onChangeSemNumero(false);
          onChangeNumero(matched.numero);
        }
        if (matched.complemento) onChangeComplemento(matched.complemento);
        if (matched.bairro) onChangeBairro(matched.bairro);
        if (matched.cidade) onSelectServedCity(matched.cidade);
        setMatchedGreetingAddr(null);
      } else if (
        matchedGreetingAddr &&
        normalizeBrazilianWhatsApp(matchedGreetingAddr.telefone) !== currentPhoneDigits
      ) {
        clearIdentityAndAddressExceptPhone(formatBrazilianWhatsAppMask(digits));
      }
      return false;
    } finally {
      setLookingUpPhone(false);
    }
  };

  const handleConfirmPhone = async () => {
    setTurnError(null);
    const digits = normalizeBrazilianWhatsApp(telefone);
    if (!isValidCheckoutPhoneDigits(digits)) {
      setTurnError('Informe um WhatsApp válido com DDD (10 ou 11 dígitos).');
      phoneInputRef.current?.focus();
      return;
    }
    const masked = formatBrazilianWhatsAppMask(digits);
    onChangeTelefone(masked);

    // Se havia nome/endereço de OUTRO telefone, limpa antes de continuar
    if (
      matchedGreetingAddr &&
      normalizeBrazilianWhatsApp(matchedGreetingAddr.telefone) !== digits
    ) {
      clearIdentityAndAddressExceptPhone(masked);
    }

    const jumpedToSummary = await runPhoneLookup(digits);
    if (jumpedToSummary) return;

    setTurn('nome');
  };

  const handleConfirmName = () => {
    setTurnError(null);
    if (!nome.trim()) {
      setTurnError('Informe seu nome para continuar.');
      nameInputRef.current?.focus();
      return;
    }
    persistSnapshot();
    setTurn('cidade_rua_numero');
  };

  const handleCitySelect = (city: string) => {
    setTurnError(null);
    onSelectServedCity(city);
    persistSnapshot({ cidade: city });
    window.setTimeout(() => {
      if (!endereco.trim()) {
        streetInputRef.current?.focus({ preventScroll: true });
      } else if (!semNumero && !numero.trim()) {
        numberInputRef.current?.focus({ preventScroll: true });
      }
    }, 60);
  };

  const handleConfirmCityStreetNumber = () => {
    setTurnError(null);
    if (isOtherCity) {
      setTurnError('Entrega automática indisponível para esta cidade.');
      return;
    }
    if (!cidade.trim()) {
      setTurnError('Toque na sua cidade para continuar.');
      return;
    }
    if (!endereco.trim()) {
      setTurnError('Informe a rua ou avenida.');
      streetInputRef.current?.focus();
      return;
    }
    if (!semNumero && !numero.trim()) {
      setTurnError('Informe o número da casa/imóvel ou marque "Não tenho número".');
      numberInputRef.current?.focus();
      return;
    }
    if (requiresCep && cep.replace(/\D/g, '').length < 8) {
      setTurnError('Informe um CEP válido com 8 dígitos.');
      return;
    }
    persistSnapshot();
    setTurn('complemento');
  };

  const handleConfirmComplemento = () => {
    setTurnError(null);
    if (hasComplementoContent) {
      persistSnapshot();
    }
    setTurn('bairro_pagamento');
  };

  const handleConfirmBairroPagamento = () => {
    setTurnError(null);
    if (!bairro.trim()) {
      setTurnError('Informe ou toque no seu bairro para calcular a entrega.');
      bairroInputRef.current?.focus();
      return;
    }
    if (!formaPagamento) {
      onSelectFormaPagamento('pix');
    }
    persistSnapshot();
    setTurn('revisao');
  };

  const handleSwitchAddress = () => {
    const keepPhone = formatBrazilianWhatsAppMask(normalizeBrazilianWhatsApp(telefone));
    lastLookedUpPhoneRef.current = normalizeBrazilianWhatsApp(telefone);
    setShowCorrectMenu(false);
    setTurnError(null);
    setMatchedGreetingAddr(null);
    onChangeTelefone(keepPhone);
    onChangeEndereco('');
    onChangeNumero('');
    onChangeSemNumero(false);
    onChangeComplemento('');
    onChangePontoReferencia('');
    onChangeObservacaoCliente('');
    onChangeBairro('');
    onChangeCep('');
    setTurn('cidade_rua_numero');
  };

  const handleFinalSubmit = async () => {
    onDismissSubmitError();
    if (submitting || selectedItems.length === 0) return;
    if (!formaPagamento) {
      onSelectFormaPagamento('pix');
    }
    await onSubmitOrder();
  };

  if (!open) return null;

  const formattedNumberDisplay = semNumero ? 'S/N' : numero.trim();
  const formattedPhoneDisplay = formatBrazilianWhatsAppMask(
    normalizeBrazilianWhatsApp(telefone)
  );
  const greetingAddr = matchedGreetingAddr;
  const greetingSummary = greetingAddr
    ? formatCompactAddressSummary(greetingAddr)
    : '';
  const greetingFirstName = (
    greetingAddr?.nome ||
    nome.trim() ||
    'Cliente'
  )
    .trim()
    .split(/\s+/)[0];

  const paymentOptions: Array<{
    id: WizardPaymentMethod;
    label: string;
    badge?: string;
    icon: typeof QrCode;
  }> = [
    { id: 'pix', label: 'Pix', badge: 'Mais rápido', icon: QrCode },
    { id: 'cartao', label: 'Cartão', icon: CreditCard },
    { id: 'dinheiro', label: 'Dinheiro', icon: Banknote },
  ];

  const renderChatBubble = (text: string) => (
    <div className="flex justify-start">
      <div className="max-w-[92%] rounded-2xl rounded-tl-sm bg-white border border-[#E6E2DA] px-3.5 py-2.5 text-[13px] leading-snug text-[#1C211E]">
        {text}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Finalizar pedido"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-[#F4F3EF] rounded-t-3xl sm:rounded-3xl border border-[#E5E0D7] overflow-hidden max-h-[94dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho limpo sem barra de 7/8 bolinhas */}
        <header className="px-4 py-3 bg-white border-b border-[#E7E3DA] shrink-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-[#1C211E] truncate leading-tight">
              {turn === 'revisao' ? 'Confirmar pedido' : storeName}
            </h2>
            <p className="text-[11px] text-[#5C645E] truncate leading-tight mt-0.5">
              {turn === 'revisao'
                ? 'Revise e toque para concluir'
                : 'Atendimento rápido · leva menos de 1 minuto'}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fechar checkout"
            className="w-8 h-8 rounded-full bg-[#F6F5F2] border border-[#E5E0D7] hover:bg-[#ECE8E0] text-[#3F4741] flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Corpo leve estilo conversa */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-3">
          {/* TURNO 1: WHATSAPP PRIMEIRO (reconhecimento imediato de cliente recorrente) */}
          {turn === 'telefone' && (
            <div className="space-y-3">
              {renderChatBubble(
                'Olá! Para começar rapidinho, qual é o seu WhatsApp com DDD? Se você já comprou aqui, eu puxo seu endereço automaticamente.'
              )}

              <div className="bg-white rounded-2xl border border-[#E6E2DA] p-3.5 space-y-2.5">
                <label
                  htmlFor="sf-chat-whatsapp"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  WhatsApp com DDD
                </label>
                <input
                  ref={phoneInputRef}
                  id="sf-chat-whatsapp"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={telefone}
                  onChange={(e) => {
                    const masked = formatBrazilianWhatsAppMask(e.target.value);
                    onChangeTelefone(masked);
                    if (turnError) setTurnError(null);
                    const digits = normalizeBrazilianWhatsApp(masked);
                    if (digits !== lastLookedUpPhoneRef.current) {
                      lastLookedUpPhoneRef.current = '';
                    }
                    if (digits.length === 11 && onLookupClientByPhone) {
                      void runPhoneLookup(digits);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleConfirmPhone();
                    }
                  }}
                  placeholder="(41) 99999-9999"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm font-mono text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                />

                {lookingUpPhone && (
                  <p className="text-[11px] font-semibold text-[#5C645E] flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Verificando cadastro na loja...
                  </p>
                )}

                {turnError && (
                  <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {turnError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={lookingUpPhone}
                  onClick={() => void handleConfirmPhone()}
                  className="w-full h-11 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                >
                  <span>{lookingUpPhone ? 'Verificando...' : 'Continuar'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* TURNO 2: NOME (só se o telefone não foi encontrado) */}
          {turn === 'nome' && (
            <div className="space-y-3">
              {renderChatBubble('Não encontrei esse número ainda. Qual é o seu nome?')}

              <div className="bg-white rounded-2xl border border-[#E6E2DA] p-3.5 space-y-2.5">
                <label
                  htmlFor="sf-chat-nome"
                  className="block text-xs font-bold text-[#2F3731]"
                >
                  Seu nome
                </label>
                <input
                  ref={nameInputRef}
                  id="sf-chat-nome"
                  type="text"
                  autoComplete="name"
                  value={nome}
                  onChange={(e) => {
                    onChangeNome(e.target.value);
                    if (turnError) setTurnError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirmName();
                    }
                  }}
                  placeholder="Ex.: Maria Oliveira"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                />

                {turnError && (
                  <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {turnError}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTurnError(null);
                      setTurn('telefone');
                    }}
                    className="h-11 px-3.5 rounded-xl border border-[#D4CFC4] bg-white text-xs font-bold text-[#3F4741] cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmName}
                    className="flex-1 h-11 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                  >
                    <span>Continuar</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TURNO 3: CIDADE + RUA E NÚMERO NA MESMA LINHA */}
          {turn === 'cidade_rua_numero' && (
            <div className="space-y-2.5">
              {renderChatBubble(
                `Perfeito${nome.trim() ? `, ${nome.trim().split(/\s+/)[0]}` : ''}! Escolha a cidade e informe sua rua e número.`
              )}

              <div className="bg-white rounded-2xl border border-[#E6E2DA] p-3.5 space-y-3">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-[#3F4741]">Cidade</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {servedCities.map((city) => {
                      const active =
                        !isOtherCity &&
                        normalizeCityComparisonKey(cidade) ===
                          normalizeCityComparisonKey(city);
                      return (
                        <button
                          key={city}
                          type="button"
                          onClick={() => handleCitySelect(city)}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold truncate cursor-pointer transition-colors ${
                            active
                              ? 'border-transparent'
                              : 'bg-[#FAF9F7] border-[#DDD6C9] text-[#1C211E] hover:border-[#9CA3AF]'
                          }`}
                          style={
                            active
                              ? { backgroundColor: storePrimary, color: primaryBtnTextColor }
                              : undefined
                          }
                        >
                          {city}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setTurnError(null);
                        onSelectOtherCity();
                      }}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        isOtherCity
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}
                    >
                      Outra cidade
                    </button>
                  </div>
                </div>

                {isOtherCity ? (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                    <p className="text-xs font-semibold text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                      <span>Essa cidade não está na área de entrega automática. Consulte pelo WhatsApp.</span>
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
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-12 gap-2 items-start">
                      <div className="col-span-8 space-y-1">
                        <label
                          htmlFor="sf-chat-rua"
                          className="block text-[11px] font-bold text-[#2F3731]"
                        >
                          Rua / Avenida *
                        </label>
                        <input
                          ref={streetInputRef}
                          id="sf-chat-rua"
                          type="text"
                          autoComplete="address-line1"
                          value={endereco}
                          onChange={(e) => {
                            onChangeEndereco(e.target.value);
                            if (turnError) setTurnError(null);
                          }}
                          placeholder="Ex.: Rua das Flores"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                        />
                      </div>

                      <div className="col-span-4 space-y-1">
                        <label
                          htmlFor="sf-chat-numero"
                          className="block text-[11px] font-bold text-[#2F3731]"
                        >
                          Número *
                        </label>
                        <input
                          ref={numberInputRef}
                          id="sf-chat-numero"
                          type="text"
                          inputMode="text"
                          disabled={semNumero}
                          value={semNumero ? 'S/N' : numero}
                          onChange={(e) => {
                            onChangeNumero(e.target.value);
                            if (turnError) setTurnError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleConfirmCityStreetNumber();
                            }
                          }}
                          placeholder="120"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A] disabled:bg-[#EFECE6] disabled:text-[#6B7280]"
                        />
                      </div>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#3F4741] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={semNumero}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onChangeSemNumero(checked);
                          if (checked) {
                            onChangeNumero('');
                            setTurnError(null);
                          }
                        }}
                        className="w-4 h-4 rounded cursor-pointer"
                        style={{ accentColor: storePrimary }}
                      />
                      <span>Não tenho número (S/N)</span>
                    </label>

                    {requiresCep && (
                      <div className="space-y-1">
                        <label
                          htmlFor="sf-chat-cep"
                          className="block text-[11px] font-bold text-[#2F3731]"
                        >
                          CEP *
                        </label>
                        <input
                          id="sf-chat-cep"
                          type="text"
                          inputMode="numeric"
                          value={cep}
                          onChange={(e) => {
                            onChangeCep(formatCepMask(e.target.value));
                            if (turnError) setTurnError(null);
                          }}
                          placeholder="00000-000"
                          className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm font-mono text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                        />
                      </div>
                    )}
                  </div>
                )}

                {turnError && (
                  <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {turnError}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTurnError(null);
                      setTurn(nome.trim() ? 'telefone' : 'nome');
                    }}
                    className="h-10 px-3.5 rounded-xl border border-[#D4CFC4] bg-white text-xs font-bold text-[#3F4741] cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Voltar
                  </button>
                  <button
                    type="button"
                    disabled={isOtherCity}
                    onClick={handleConfirmCityStreetNumber}
                    className="flex-1 h-10 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                  >
                    <span>Continuar</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TURNO 4: COMPLEMENTO/REFERÊNCIA ("Pular" no mesmo lugar de "Continuar") */}
          {turn === 'complemento' && (
            <div className="space-y-2.5">
              {renderChatBubble(
                'Algum complemento ou ponto de referência? (Bloco, Apto, portão...)'
              )}

              <div className="bg-white rounded-2xl border border-[#E6E2DA] p-3.5 space-y-2.5">
                <input
                  ref={complementoInputRef}
                  type="text"
                  value={complemento}
                  onChange={(e) => onChangeComplemento(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirmComplemento();
                    }
                  }}
                  placeholder="Ex.: Bloco B, Apto 32 (opcional)"
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                />
                <input
                  type="text"
                  value={pontoReferencia}
                  onChange={(e) => onChangePontoReferencia(e.target.value)}
                  placeholder="Ponto de referência (opcional)"
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                />
                <input
                  type="text"
                  value={observacaoCliente}
                  onChange={(e) => onChangeObservacaoCliente(e.target.value)}
                  placeholder="Observação: troco, melhor horário (opcional)"
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setTurn('cidade_rua_numero')}
                    className="h-11 px-3.5 rounded-xl border border-[#D4CFC4] bg-white text-xs font-bold text-[#3F4741] cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmComplemento}
                    className="flex-1 h-11 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={
                      hasComplementoContent
                        ? { backgroundColor: storePrimary, color: primaryBtnTextColor }
                        : {
                            backgroundColor: '#F3F1EC',
                            color: '#1C211E',
                            border: '1px solid #D4CFC4',
                          }
                    }
                  >
                    <span>{hasComplementoContent ? 'Continuar' : 'Pular'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TURNO 5: BAIRRO + PAGAMENTO (tudo em uma única viewport) */}
          {turn === 'bairro_pagamento' && (
            <div className="space-y-2.5">
              {renderChatBubble(
                `Último passo: qual o bairro em ${cidade || 'sua cidade'} e como prefere pagar na entrega?`
              )}

              <div className="bg-white rounded-2xl border border-[#E6E2DA] p-3 space-y-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="sf-chat-bairro"
                      className="text-[11px] font-bold text-[#2F3731]"
                    >
                      Bairro *
                    </label>
                    <span className="text-[11px] font-bold text-[#15803D] tabular-nums">
                      Entrega:{' '}
                      {calculatingFee
                        ? '...'
                        : taxaEntrega === 0
                          ? 'Grátis'
                          : formatBRL(taxaEntrega)}
                    </span>
                  </div>
                  <input
                    ref={bairroInputRef}
                    id="sf-chat-bairro"
                    type="text"
                    value={bairro}
                    onChange={(e) => {
                      onChangeBairro(e.target.value);
                      if (turnError) setTurnError(null);
                    }}
                    placeholder="Ex.: Centro"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF9F7] border border-[#CFCAC0] text-sm text-[#1C211E] outline-none focus:bg-white focus:border-[#16A34A]"
                  />
                  {suggestedBairros.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-h-[82px] overflow-y-auto">
                      {suggestedBairros.map((item) => {
                        const active =
                          bairro.trim().toLowerCase() === item.nome.toLowerCase();
                        return (
                          <button
                            key={item.nome}
                            type="button"
                            onClick={() => {
                              onChangeBairro(item.nome);
                              setTurnError(null);
                            }}
                            className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              active
                                ? 'border-transparent'
                                : 'bg-[#F6F5F2] border-[#E0DAD0] text-[#1C211E]'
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
                            {item.nome} · {item.valor === 0 ? 'Grátis' : formatBRL(item.valor)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 pt-1 border-t border-[#EFECE6]">
                  <p className="text-[11px] font-bold text-[#2F3731]">
                    Pagamento na entrega
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {paymentOptions.map((opt) => {
                      const Icon = opt.icon;
                      const active = (formaPagamento || 'pix') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onSelectFormaPagamento(opt.id)}
                          className={`p-2 rounded-xl border text-center cursor-pointer transition-colors flex flex-col items-center justify-center gap-0.5 ${
                            active
                              ? 'border-transparent'
                              : 'bg-[#FAF9F7] border-[#DDD6C9] text-[#1C211E]'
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
                          <div className="flex items-center gap-1">
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="text-xs font-extrabold">{opt.label}</span>
                          </div>
                          {opt.badge && (
                            <span
                              className={`text-[9px] font-bold uppercase leading-none ${
                                active ? 'opacity-90' : 'text-[#15803D]'
                              }`}
                            >
                              {opt.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {turnError && (
                  <p role="alert" className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {turnError}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setTurn('complemento')}
                    className="h-10 px-3.5 rounded-xl border border-[#D4CFC4] bg-white text-xs font-bold text-[#3F4741] cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Voltar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmBairroPagamento}
                    className="flex-1 h-10 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: storePrimary, color: primaryBtnTextColor }}
                  >
                    <span>Ver resumo</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TURNO FINAL: RESUMO ÚNICO (Clique 2 -> Clique 3!) */}
          {turn === 'revisao' && (
            <div className="space-y-2.5">
              {greetingAddr &&
                greetingSummary &&
                renderChatBubble(
                  `Olá, ${greetingFirstName}, que bom ter você por aqui! Já tenho seu endereço salvo (${greetingSummary}).`
                )}

              <section className="bg-white rounded-2xl border border-[#D8E5DC] p-3.5 space-y-3">
                {/* Cliente + endereço consolidados */}
                <div className="rounded-xl bg-[#F4F8F5] border border-[#DCE8E0] p-3 space-y-1 text-xs text-[#3F4741]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-extrabold text-[#1C211E] truncate">
                        {nome.trim() || 'Cliente'}
                        {formattedPhoneDisplay ? (
                          <span className="font-mono font-semibold text-[#5C645E] ml-1.5">
                            · {formattedPhoneDisplay}
                          </span>
                        ) : null}
                      </p>
                      <p className="flex items-start gap-1 text-[#2F3731]">
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#15803D]" />
                        <span>
                          {endereco}, {formattedNumberDisplay}
                          {complemento.trim() ? ` — ${complemento.trim()}` : ''}
                          {bairro ? ` · ${bairro}` : ''}
                          {cidade ? `, ${cidade}` : ''}
                          {estado ? `/${estado}` : ''}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSwitchAddress}
                      className="text-[11px] font-bold underline cursor-pointer shrink-0"
                      style={{ color: storePrimary }}
                    >
                      Trocar endereço
                    </button>
                  </div>
                </div>

                {/* Itens com - 1 + */}
                <div className="divide-y divide-[#ECE8E0]">
                  {selectedItems.map(({ produto, quantidade }) => {
                    const unitPrice = Number(produto.preco_venda) || 0;
                    const maxStock = getProductAvailableStock(produto, allProducts);
                    return (
                      <div
                        key={produto.id}
                        className="py-2 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-bold text-[#1C211E] leading-snug">
                            {produto.nome}
                          </p>
                          <p className="text-[11px] text-[#5C645E] tabular-nums">
                            {formatBRL(unitPrice * quantidade)}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <div className="inline-flex items-center bg-[#F6F5F2] border border-[#DFD8CC] rounded-full p-0.5 gap-0.5">
                            <button
                              type="button"
                              onClick={() => onUpdateQty(produto, -1)}
                              disabled={quantidade <= 1}
                              aria-label={`Diminuir ${produto.nome}`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-[#1C211E] hover:bg-white disabled:opacity-35 cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center tabular-nums text-xs font-extrabold text-[#1C211E]">
                              {quantidade}
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdateQty(produto, 1)}
                              disabled={quantidade >= maxStock}
                              aria-label={`Aumentar ${produto.nome}`}
                              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-white disabled:opacity-35 cursor-pointer"
                              style={{ color: storePrimary }}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          {selectedItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onRemoveProduct(produto.id)}
                              aria-label={`Remover ${produto.nome}`}
                              className="w-7 h-7 rounded-full text-[#71717A] hover:text-rose-600 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagamento inline: Pix "Mais rápido", Cartão, Dinheiro */}
                <div className="space-y-1.5 pt-2 border-t border-[#ECE8E0]">
                  <p className="text-[11px] font-bold text-[#3F4741]">
                    Pagamento na entrega
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {paymentOptions.map((opt) => {
                      const Icon = opt.icon;
                      const active = (formaPagamento || 'pix') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onSelectFormaPagamento(opt.id)}
                          className={`py-2 px-1.5 rounded-xl border cursor-pointer transition-colors flex flex-col items-center justify-center gap-0.5 ${
                            active
                              ? 'border-transparent'
                              : 'bg-[#FAF9F7] border-[#DDD6C9] text-[#1C211E] hover:border-[#9CA3AF]'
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
                          <div className="flex items-center gap-1">
                            {active ? (
                              <Check className="w-3 h-3 shrink-0" />
                            ) : (
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="text-xs font-extrabold">{opt.label}</span>
                          </div>
                          {opt.badge && (
                            <span
                              className={`inline-flex items-center gap-0.5 text-[9px] font-bold uppercase leading-none ${
                                active ? 'opacity-90' : 'text-[#15803D]'
                              }`}
                            >
                              <Zap className="w-2.5 h-2.5" />
                              {opt.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {(formaPagamento || 'pix') === 'pix' && chavePix && (
                    <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-[#F6F5F2] border border-[#E5E0D7] flex items-center justify-between gap-2">
                      <p className="text-[11px] font-mono font-semibold text-[#1C211E] truncate">
                        Pix: {chavePix}
                      </p>
                      <button
                        type="button"
                        onClick={onCopyPix}
                        className="h-6 px-2 rounded-md text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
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

                {/* Totais */}
                <div className="pt-2 border-t border-[#ECE8E0] space-y-1 text-xs">
                  <div className="flex justify-between text-[#5C645E]">
                    <span>Produtos</span>
                    <span className="font-semibold tabular-nums text-[#1C211E]">
                      {formatBRL(subtotal)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#5C645E]">
                    <span>Entrega ({calculatingFee ? 'calculando...' : taxaLabel})</span>
                    <span className="font-semibold tabular-nums text-[#1C211E]">
                      {taxaEntrega === 0 ? 'Grátis' : formatBRL(taxaEntrega)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-[#ECE8E0] text-sm">
                    <span className="font-extrabold text-[#1C211E]">Total</span>
                    <span className="font-extrabold tabular-nums text-[#15803D]">
                      {formatBRL(totalComEntrega)}
                    </span>
                  </div>
                </div>

                {showCorrectMenu && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#ECE8E0]">
                    {[
                      { label: 'WhatsApp', target: 'telefone' as CheckoutTurn },
                      { label: 'Nome', target: 'nome' as CheckoutTurn },
                      { label: 'Cidade/Rua/Nº', target: 'cidade_rua_numero' as CheckoutTurn },
                      { label: 'Complemento', target: 'complemento' as CheckoutTurn },
                      { label: 'Bairro', target: 'bairro_pagamento' as CheckoutTurn },
                    ].map((opt) => (
                      <button
                        key={opt.target}
                        type="button"
                        onClick={() => {
                          setShowCorrectMenu(false);
                          setTurnError(null);
                          setTurn(opt.target);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#FAF9F7] border border-[#D4CFC4] text-[11px] font-bold text-[#1C211E] cursor-pointer"
                      >
                        Editar {opt.label}
                      </button>
                    ))}
                  </div>
                )}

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

                {/* Botões finais: Corrigir + Sim, confirmar pedido */}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setShowCorrectMenu((v) => !v)}
                    className="h-12 px-3.5 rounded-xl bg-white border border-[#D4CFC4] hover:bg-[#F3F1EC] text-xs font-bold text-[#1C211E] inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 disabled:opacity-45"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Corrigir</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting || selectedItems.length === 0}
                    onClick={() => void handleFinalSubmit()}
                    className="flex-1 h-12 px-4 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55 transition-opacity hover:opacity-95"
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
                    <span>
                      {submitting ? 'Confirmando...' : 'Sim, confirmar pedido'}
                    </span>
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
