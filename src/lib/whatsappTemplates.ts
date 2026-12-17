import { supabase } from './supabase';
import { formatBRL } from './format';
import { PAYMENT_METHOD_DISPLAY } from './orderMutations';
import { Pedido } from '../types/gema';
import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';

export interface WhatsAppTemplatesConfig {
  msg_whatsapp_criado: string;
  msg_whatsapp_em_rota: string;
  msg_whatsapp_proxima: string;
  msg_whatsapp_entregue: string;
}

export const WHATSAPP_TEMPLATE_VARIABLES = [
  '{nome}',
  '{itens}',
  '{total}',
  '{taxa}',
  '{endereco}',
  '{pagamento}',
  '{observacoes}',
] as const;

export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplatesConfig = {
  msg_whatsapp_criado:
    'Olá {nome}! Seu pedido foi confirmado ✅\n*Itens:* {itens}\n*Endereço:* {endereco}\n*Total:* {total} ({pagamento})',
  msg_whatsapp_em_rota:
    'Olá {nome}! Seu pedido acabou de sair para entrega 🚚💨\n*Endereço:* {endereco}\n*Valor:* {total} ({pagamento})',
  msg_whatsapp_proxima:
    'Olá {nome}! Atenção: a *sua entrega é a próxima* da rota! 🔔🚚\n*Itens:* {itens}\n*Endereço:* {endereco}\n*Valor:* {total} ({pagamento})',
  msg_whatsapp_entregue:
    'Olá {nome}! Seu pedido ({itens}) no valor de {total} foi entregue com sucesso. Obrigado pela preferência! 💜',
};

export async function fetchWhatsAppTemplates(): Promise<{
  ok: boolean;
  data: WhatsAppTemplatesConfig;
  error?: SupabaseErrorState;
}> {
  try {
    const { data, error } = await supabase
      .from('configuracao_atendimento_ia')
      .select('id, msg_whatsapp_criado, msg_whatsapp_em_rota, msg_whatsapp_proxima, msg_whatsapp_entregue')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      return {
        ok: false,
        data: { ...DEFAULT_WHATSAPP_TEMPLATES },
        error: extractSupabaseError(error),
      };
    }

    const row = (data || {}) as Partial<WhatsAppTemplatesConfig>;
    return {
      ok: true,
      data: {
        msg_whatsapp_criado:
          row.msg_whatsapp_criado?.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_criado,
        msg_whatsapp_em_rota:
          row.msg_whatsapp_em_rota?.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_em_rota,
        msg_whatsapp_proxima:
          row.msg_whatsapp_proxima?.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_proxima,
        msg_whatsapp_entregue:
          row.msg_whatsapp_entregue?.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_entregue,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      data: { ...DEFAULT_WHATSAPP_TEMPLATES },
      error: extractSupabaseError(err, 'Erro ao carregar mensagens automáticas do WhatsApp'),
    };
  }
}

export async function saveWhatsAppTemplates(
  templates: WhatsAppTemplatesConfig
): Promise<{
  ok: boolean;
  error?: SupabaseErrorState;
}> {
  try {
    const payload = {
      id: 1,
      msg_whatsapp_criado:
        templates.msg_whatsapp_criado.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_criado,
      msg_whatsapp_em_rota:
        templates.msg_whatsapp_em_rota.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_em_rota,
      msg_whatsapp_proxima:
        templates.msg_whatsapp_proxima.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_proxima,
      msg_whatsapp_entregue:
        templates.msg_whatsapp_entregue.trim() || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_entregue,
    };

    const { error } = await supabase
      .from('configuracao_atendimento_ia')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      return { ok: false, error: extractSupabaseError(error) };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao salvar mensagens automáticas do WhatsApp'),
    };
  }
}

export function renderWhatsAppTemplate(template: string, order: Pedido): string {
  const itens =
    order.pedido_itens && order.pedido_itens.length > 0
      ? order.pedido_itens
          .map((it) => `${it.quantidade}x ${it.produto_nome}`)
          .join(', ')
      : 'Itens do pedido';

  const endereco =
    [order.clientes?.endereco, order.clientes?.bairro]
      .filter(Boolean)
      .join(', ') || 'A combinar';

  const isFiado =
    order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';
  const pagamento = isFiado
    ? 'Fiado (Revenda)'
    : PAYMENT_METHOD_DISPLAY[order.forma_pagamento] || 'Pgto a definir';

  const observacoes = order.observacoes?.trim() || 'Nenhuma';

  const replacements: Record<string, string> = {
    '{nome}': order.cliente_nome || 'Cliente',
    '{itens}': itens,
    '{total}': formatBRL(order.valor_total),
    '{taxa}': formatBRL(order.taxa_entrega),
    '{endereco}': endereco,
    '{pagamento}': pagamento,
    '{observacoes}': observacoes,
  };

  let out = template || DEFAULT_WHATSAPP_TEMPLATES.msg_whatsapp_proxima;
  for (const [token, value] of Object.entries(replacements)) {
    out = out.split(token).join(value);
  }
  return out;
}
