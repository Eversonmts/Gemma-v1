import React from 'react';
import { Info, MessageCircle, ShieldAlert, Truck } from 'lucide-react';

interface StorefrontNationalNoticeProps {
  mode: 'banner' | 'checkout';
  storeName: string;
  provider?: string | null;
  whatsappHref?: string | null;
  shippingPending?: boolean;
  paymentPending?: boolean;
}

const PROVIDER_LABELS: Record<string, string> = {
  mercado_pago: 'Mercado Pago',
  asaas: 'Asaas',
  pagarme: 'Pagar.me',
  stripe: 'Stripe',
  outro: 'Gateway externo',
};

export const StorefrontNationalNotice: React.FC<StorefrontNationalNoticeProps> = ({
  mode,
  storeName,
  provider,
  whatsappHref,
  shippingPending = true,
  paymentPending = true,
}) => {
  const providerLabel =
    provider && PROVIDER_LABELS[provider] ? PROVIDER_LABELS[provider] : null;

  if (!shippingPending && !paymentPending) return null;

  if (mode === 'banner') {
    return (
      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1.5">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1 text-xs leading-relaxed">
            <p className="font-bold">
              Envio nacional e pagamento online em fase de integração
            </p>
            <p className="text-amber-800/90">
              {shippingPending && paymentPending
                ? 'O cálculo automático de frete por CEP e o pagamento online ainda não foram ativados nesta loja. Você pode enviar seu pedido normalmente para confirmação direta com a equipe.'
                : shippingPending
                  ? 'A cotação automática de transportadoras por CEP está pendente de ativação. Nossa equipe confirma o valor do frete antes do envio.'
                  : `O checkout online${providerLabel ? ` (${providerLabel})` : ''} está pendente de ativação. Nenhuma cobrança automática será feita agora.`}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5 text-xs text-amber-950">
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-1 leading-relaxed">
          <p className="font-bold">Confirmação de frete e pagamento pela equipe</p>
          <p className="text-amber-900/90">
            Esta loja está configurada para operação nacional, porém a integração
            {shippingPending ? ' de transportadoras (CEP)' : ''}
            {shippingPending && paymentPending ? ' e' : ''}
            {paymentPending
              ? ` do gateway de pagamento${providerLabel ? ` (${providerLabel})` : ''}`
              : ''}{' '}
            ainda está pendente. Nenhum pagamento é aprovado automaticamente aqui:
            seu pedido será registrado para validação e retorno da equipe de{' '}
            <strong>{storeName}</strong>.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {shippingPending && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
            <Truck className="w-3.5 h-3.5" />
            <span>Frete a confirmar</span>
          </span>
        )}
        {whatsappHref && (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25D366] text-white font-bold text-[11px] hover:opacity-95 transition-opacity"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Tirar dúvida no WhatsApp</span>
          </a>
        )}
      </div>
    </div>
  );
};
