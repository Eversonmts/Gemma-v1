import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClipboardPaste,
  Edit2,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { emitSessionExpired, isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  cleanPhoneDigits,
  COMMON_CITIES,
  formatBrazilianPhoneMask,
  formatBRL,
  formatClientAddress,
  formatNormalizedBrazilianPhone,
  normalizeBrazilianPhone,
  phonesMatch,
} from '../lib/format';
import { parseEnderecoBrasileiro } from '../lib/addressParser';
import { diffClientChanges, recordAuditLog } from '../lib/auditLog';
import {
  Cliente,
  ClientType,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { ResellerWalletModal } from '../components/ResellerWalletModal';
import { ClientHistoryModal } from '../components/ClientHistoryModal';
import { Button } from '../components/ui/Button';
import { ModalShell } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { RemarketingCrmView } from './RemarketingCrmView';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  buscarClientesRpc,
  isClientSearchTermValid,
} from '../lib/clientSearchApi';

export type ClientFilterTab = 'todos' | 'final' | 'revenda' | 'remarketing';

interface ClientsViewProps {
  refreshTrigger: number;
  subTab: ClientType;
  currentUser?: UsuarioEquipe | null;
  filterRequest?: { tab: ClientFilterTab; key: number } | null;
  openCreateRequest?: number;
  onCreateRequestHandled?: () => void;
  onSubTabChange: (tab: ClientType) => void;
  onStartOrderForClient: (client: Cliente) => void;
  onClientsChanged: () => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  refreshTrigger,
  subTab,
  currentUser = null,
  filterRequest = null,
  openCreateRequest = 0,
  onCreateRequestHandled,
  onSubTabChange,
  onStartOrderForClient,
  onClientsChanged,
}) => {
  const { empresaId } = useEmpresaAtiva();
  const isAdmin = currentUser?.perfil === 'admin';
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes);
  const canCreateClients = !currentUser || isSeller || Boolean(currentUser.cadastrar_clientes);
  const canEditClients = !currentUser || isSeller || Boolean(currentUser.editar_clientes);
  const canDeleteClients = !currentUser || Boolean(currentUser.excluir_clientes);
  const canManageFiado = isAdmin || (Boolean(currentUser?.gerenciar_fiado_revenda) && !isSeller);
  const canCreateOrders = !currentUser || isSeller || Boolean(currentUser.criar_pedidos);

  const [clients, setClients] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [rpcSearchResults, setRpcSearchResults] = useState<Cliente[] | null>(null);
  const [rpcSearchError, setRpcSearchError] = useState<string | null>(null);
  const [rpcSearching, setRpcSearching] = useState(false);
  const [typeFilter, setTypeFilter] = useState<ClientFilterTab>(() =>
    !isSeller && subTab === 'revenda' ? 'revenda' : 'todos'
  );
  const [sellerFilter, setSellerFilter] = useState<string>('');
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Wallet & History modals
  const [walletClient, setWalletClient] = useState<Cliente | null>(null);
  const [historyClient, setHistoryClient] = useState<Cliente | null>(null);

  // Delete confirmation modal
  const [deletingClient, setDeletingClient] = useState<Cliente | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create/Edit modal + transition to standard Novo Pedido de Entrega
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Cliente | null>(null);
  const [tipoCliente, setTipoCliente] = useState<ClientType>('final');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [cidade, setCidade] = useState('');
  const [bairro, setBairro] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('');
  const [precoRevenda, setPrecoRevenda] = useState('');
  const [cpf, setCpf] = useState('');
  const [limiteCrediario, setLimiteCrediario] = useState('');
  const [diaVencimentoCrediario, setDiaVencimentoCrediario] = useState('10');
  const [observacoes, setObservacoes] = useState('');
  const [pasteClientText, setPasteClientText] = useState('');

  // Global anti-duplicate lookup by phone
  const [duplicateClient, setDuplicateClient] = useState<Cliente | null>(null);
  const [duplicateBlockedRevenda, setDuplicateBlockedRevenda] = useState(false);

  useEffect(() => {
    if (isSeller) {
      setTypeFilter((prev) => (prev === 'revenda' ? 'final' : prev));
    } else if (subTab === 'revenda') {
      setTypeFilter('revenda');
    }
  }, [subTab, isSeller]);

  useEffect(() => {
    if (!filterRequest) return;
    if (isSeller && filterRequest.tab === 'revenda') {
      setTypeFilter('todos');
      return;
    }
    setTypeFilter(filterRequest.tab);
  }, [filterRequest?.key, filterRequest?.tab, isSeller]);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      let query = supabase
        .from('clientes')
        .select('*')
        .order('nome', { ascending: true });

      if (empresaId) {
        query = query.eq('empresa_id', empresaId);
      }
      if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }
      if (isSeller) {
        query = query.or('tipo_cliente.eq.final,tipo_cliente.is.null');
      }

      const { data, error } = await query;

      if (error) {
        if (isJwtExpiredError(error)) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      const rows = (data || []) as Cliente[];
      const sellerIds = Array.from(
        new Set(
          rows
            .map((c) => c.vendedor_id)
            .filter((id): id is string => Boolean(id))
        )
      );

      const sellerNameMap = new Map<string, string>();
      if (currentUser?.id && currentUser?.nome) {
        sellerNameMap.set(currentUser.id, currentUser.nome);
      }

      if (sellerIds.length > 0) {
        let sellersQuery = supabase
          .from('usuarios_equipe')
          .select('id, nome')
          .in('id', sellerIds);
        if (empresaId) {
          sellersQuery = sellersQuery.eq('empresa_id', empresaId);
        }
        const { data: sellersData, error: sellersErr } = await sellersQuery;

        if (sellersErr) {
          console.error('[ClientsView] Erro ao carregar vendedores vinculados:', sellersErr);
        } else if (sellersData) {
          for (const seller of sellersData as Array<{ id: string; nome: string }>) {
            if (seller.id && seller.nome) {
              sellerNameMap.set(seller.id, seller.nome);
            }
          }
        }
      }

      setClients(
        rows.map((c) => ({
          ...c,
          vendedor:
            c.vendedor_id && sellerNameMap.has(c.vendedor_id)
              ? { id: c.vendedor_id, nome: sellerNameMap.get(c.vendedor_id)! }
              : null,
        }))
      );
    } catch (err: any) {
      if (isJwtExpiredError(err)) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
      }
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar clientes'));
    } finally {
      setLoading(false);
    }
  }, [restrictBySeller, isSeller, currentUser?.id, currentUser?.nome, empresaId]);

  useEffect(() => {
    loadClients();
  }, [loadClients, refreshTrigger]);

  // Real-time silent anti-duplicate lookup by exact phone
  useEffect(() => {
    if (!isModalOpen || editing) return;
    const digits = cleanPhoneDigits(telefone);
    if (digits.length < 8) {
      setDuplicateClient(null);
      setDuplicateBlockedRevenda(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      let dupQuery = supabase
        .from('clientes')
        .select(
          'id, nome, telefone, endereco, numero, cidade, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
        );
      if (empresaId) dupQuery = dupQuery.eq('empresa_id', empresaId);
      const { data, error } = await dupQuery;
      if (cancelled || error || !data) return;
      const allGlobalClients = data as unknown as Cliente[];
      const found = allGlobalClients.find((c) => phonesMatch(telefone, c.telefone)) || null;
      if (found) {
        const isRev = found.tipo_cliente === 'revenda';
        if (isSeller && isRev) {
          setDuplicateClient(null);
          setDuplicateBlockedRevenda(true);
          return;
        }
        setDuplicateBlockedRevenda(false);
        setDuplicateClient(found);
        setTipoCliente(!isSeller && isRev ? 'revenda' : 'final');
        setNome(found.nome);
        setEndereco(found.endereco || '');
        setNumero(found.numero || '');
        setCidade(found.cidade || '');
        setBairro(found.bairro || '');
        const fee = Number(found.taxa_entrega_padrao) || 0;
        setTaxaEntrega(fee > 0 ? String(fee) : '');
        setPrecoRevenda(
          !isSeller && found.preco_padrao_revenda !== null && found.preco_padrao_revenda !== undefined
            ? String(found.preco_padrao_revenda)
            : ''
        );
        setObservacoes(found.observacoes || '');
      } else {
        setDuplicateClient(null);
        setDuplicateBlockedRevenda(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [telefone, isModalOpen, editing, isSeller, empresaId]);

  const openCreate = useCallback(() => {
    setEditing(null);
    setDuplicateClient(null);
    setDuplicateBlockedRevenda(false);
    setTipoCliente(!isSeller && typeFilter === 'revenda' ? 'revenda' : 'final');
    setTelefone('');
    setNome('');
    setEndereco('');
    setNumero('');
    setCidade('');
    setBairro('');
    setTaxaEntrega('');
    setPrecoRevenda('');
    setCpf('');
    setLimiteCrediario('');
    setDiaVencimentoCrediario('10');
    setObservacoes('');
    setPasteClientText('');
    setModalError(null);
    setIsModalOpen(true);
  }, [isSeller, typeFilter]);

  useEffect(() => {
    if (!openCreateRequest || !canCreateClients) return;
    openCreate();
    onCreateRequestHandled?.();
  }, [openCreateRequest, canCreateClients, openCreate, onCreateRequestHandled]);

  const openEdit = (c: Cliente) => {
    if (!canEditClients || (isSeller && c.vendedor_id !== currentUser?.id)) {
      toast.error('Você só pode editar clientes cadastrados por você.');
      return;
    }
    if (isSeller && c.tipo_cliente === 'revenda') {
      toast.error('Clientes de revenda são gerenciados exclusivamente pelo Administrador.');
      return;
    }
    const isRevenda = !isSeller && (c.eh_revenda === true || c.tipo_cliente === 'revenda');
    setEditing(c);
    setDuplicateClient(null);
    setDuplicateBlockedRevenda(false);
    setTipoCliente(isRevenda ? 'revenda' : 'final');
    setTelefone(formatNormalizedBrazilianPhone(c.telefone || ''));
    setNome(c.nome);
    setEndereco(c.endereco || '');
    setNumero(c.numero || '');
    setCidade(c.cidade || '');
    setBairro(c.bairro || '');
    const editFee = Number(c.taxa_entrega_padrao) || 0;
    setTaxaEntrega(editFee > 0 ? String(editFee) : '');
    setPrecoRevenda(
      isRevenda && c.preco_padrao_revenda !== null && c.preco_padrao_revenda !== undefined
        ? String(c.preco_padrao_revenda)
        : ''
    );
    setCpf(c.cpf || '');
    setLimiteCrediario(
      c.limite_crediario !== null && c.limite_crediario !== undefined && Number(c.limite_crediario) > 0
        ? String(c.limite_crediario)
        : ''
    );
    setDiaVencimentoCrediario(
      c.dia_vencimento_crediario && Number(c.dia_vencimento_crediario) >= 1
        ? String(Math.min(28, Number(c.dia_vencimento_crediario)))
        : '10'
    );
    setObservacoes(c.observacoes || '');
    setPasteClientText('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const applyParsedClientText = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      toast.error('Cole o texto ou endereço do cliente antes de preencher.');
      return;
    }
    const parsed = parseEnderecoBrasileiro(trimmed);
    if (!parsed.hasAnyField) {
      toast.error('Não foi possível identificar campos neste texto.');
      return;
    }
    if (parsed.nome) setNome(parsed.nome);
    if (parsed.telefone) setTelefone(formatNormalizedBrazilianPhone(parsed.telefone));
    if (parsed.endereco) setEndereco(parsed.endereco);
    if (parsed.numero) setNumero(parsed.numero);
    if (parsed.cidade) setCidade(parsed.cidade);
    if (parsed.bairro) setBairro(parsed.bairro);

    if (parsed.hasAddressField) {
      toast(
        'Endereço separado! Confira Rua, Número, Bairro e Cidade antes de salvar.',
        { icon: '📍' }
      );
    } else {
      toast.success('Dados do cliente preenchidos! Confira antes de salvar.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (duplicateBlockedRevenda) {
      toast.error('Este telefone já está cadastrado em uma conta exclusiva do Administrador.');
      return;
    }
    if (duplicateClient) {
      if (isSeller && duplicateClient.tipo_cliente === 'revenda') {
        toast.error('Clientes de revenda são exclusivos do Administrador.');
        return;
      }
      setIsModalOpen(false);
      if (canCreateOrders) {
        toast.success(`Cliente "${duplicateClient.nome}" carregado para novo pedido de entrega.`);
        onStartOrderForClient(duplicateClient);
      } else {
        toast.success(`Cliente "${duplicateClient.nome}" já está cadastrado`);
      }
      return;
    }

    if (!nome.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    const effectiveTipoCliente: ClientType = isSeller ? 'final' : tipoCliente;
    const numericRevendaPrice = Number(String(precoRevenda).replace(',', '.'));
    if (effectiveTipoCliente === 'revenda' && (!numericRevendaPrice || numericRevendaPrice <= 0)) {
      toast.error('Informe o preço padrão de revenda maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      if (!editing && cleanPhoneDigits(telefone).length >= 8) {
        let gQuery = supabase
          .from('clientes')
          .select(
            'id, nome, telefone, endereco, numero, cidade, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
          );
        if (empresaId) gQuery = gQuery.eq('empresa_id', empresaId);
        const { data: globalClients, error: globalErr } = await gQuery;

        if (globalErr) {
          const parsed = extractSupabaseError(globalErr);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }

        const existingByPhone =
          ((globalClients || []) as unknown as Cliente[]).find((c) =>
            phonesMatch(telefone, c.telefone)
          ) || null;

        if (existingByPhone) {
          if (isSeller && existingByPhone.tipo_cliente === 'revenda') {
            setDuplicateBlockedRevenda(true);
            toast.error('Este telefone já pertence a uma conta exclusiva do Administrador.');
            return;
          }
          setDuplicateClient(existingByPhone);
          setIsModalOpen(false);
          if (canCreateOrders) {
            toast.success(
              `Telefone já cadastrado: "${existingByPhone.nome}" carregado para o pedido.`
            );
            onStartOrderForClient(existingByPhone);
          } else {
            toast.success(`Cliente "${existingByPhone.nome}" já está cadastrado.`);
          }
          return;
        }
      }

      const parsedLimite = Number(String(limiteCrediario).replace(',', '.'));
      const clampedDiaVenc = Math.max(
        1,
        Math.min(28, parseInt(diaVencimentoCrediario, 10) || 10)
      );

      const payload: Record<string, any> = {
        nome: nome.trim(),
        telefone: normalizeBrazilianPhone(telefone) || telefone.trim() || null,
        endereco: endereco.trim() || null,
        numero: numero.trim() || null,
        cidade: cidade.trim() || null,
        bairro: bairro.trim() || null,
        taxa_entrega_padrao: Number(String(taxaEntrega).replace(',', '.')) || 0,
        observacoes: observacoes.trim() || null,
        tipo_cliente: effectiveTipoCliente,
        eh_revenda: effectiveTipoCliente === 'revenda',
        preco_padrao_revenda: effectiveTipoCliente === 'revenda' ? numericRevendaPrice : null,
        cpf: cpf.trim() || null,
        limite_crediario: !Number.isNaN(parsedLimite) && parsedLimite > 0 ? Number(parsedLimite.toFixed(2)) : 0,
        dia_vencimento_crediario: clampedDiaVenc,
        ...(empresaId ? { empresa_id: empresaId } : {}),
        ...(editing
          ? {}
          : {
              saldo_devedor: 0,
              vendedor_id: currentUser?.id || null,
            }),
      };

      const isMissingOptionalClientCol = (err: any) => {
        const msg = String(err?.message || '').toLowerCase();
        return (
          String(err?.code) === '42703' ||
          String(err?.code) === 'PGRST204' ||
          msg.includes('eh_revenda') ||
          msg.includes('cpf') ||
          msg.includes('limite_crediario') ||
          msg.includes('dia_vencimento_crediario')
        );
      };

      const stripMissingClientCols = (target: Record<string, any>, err: any) => {
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('eh_revenda')) delete target.eh_revenda;
        if (msg.includes('cpf')) delete target.cpf;
        if (msg.includes('limite_crediario')) delete target.limite_crediario;
        if (msg.includes('dia_vencimento_crediario')) delete target.dia_vencimento_crediario;
        if (
          !msg.includes('eh_revenda') &&
          !msg.includes('cpf') &&
          !msg.includes('limite_crediario') &&
          !msg.includes('dia_vencimento_crediario')
        ) {
          delete target.eh_revenda;
          delete target.cpf;
          delete target.limite_crediario;
          delete target.dia_vencimento_crediario;
        }
      };

      if (editing) {
        if (!canEditClients || (isSeller && editing.vendedor_id !== currentUser?.id)) {
          toast.error('Você só pode editar clientes cadastrados por você.');
          return;
        }

        const changes = diffClientChanges(editing, {
          nome: payload.nome,
          telefone: payload.telefone,
          endereco: payload.endereco,
          numero: payload.numero,
          cidade: payload.cidade,
          bairro: payload.bairro,
          taxa_entrega_padrao: payload.taxa_entrega_padrao,
          tipo_cliente: payload.tipo_cliente,
          preco_padrao_revenda: payload.preco_padrao_revenda,
          observacoes: payload.observacoes,
        });

        let { error } = await supabase.from('clientes').update(payload).eq('id', editing.id);
        if (error && isMissingOptionalClientCol(error)) {
          const fallbackPayload: Record<string, any> = { ...payload };
          stripMissingClientCols(fallbackPayload, error);
          const retry = await supabase.from('clientes').update(fallbackPayload).eq('id', editing.id);
          error = retry.error;
        }
        if (error && isMissingOptionalClientCol(error)) {
          const fallbackPayload: Record<string, any> = { ...payload };
          delete fallbackPayload.eh_revenda;
          delete fallbackPayload.cpf;
          delete fallbackPayload.limite_crediario;
          delete fallbackPayload.dia_vencimento_crediario;
          const retry2 = await supabase.from('clientes').update(fallbackPayload).eq('id', editing.id);
          error = retry2.error;
        }
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }

        if (changes.length > 0) {
          const auditRes = await recordAuditLog({
            currentUser,
            entidade: 'cliente',
            registroId: editing.id,
            registroReferencia: payload.nome,
            changes,
          });
          if (!auditRes.ok && auditRes.error) {
            setModalError(auditRes.error);
            setSupabaseError(auditRes.error);
            return;
          }
        }

        toast.success('Cliente atualizado');
        setIsModalOpen(false);
        onSubTabChange(effectiveTipoCliente);
        await loadClients();
        onClientsChanged();
        return;
      }

      let { data: createdClient, error } = await supabase
        .from('clientes')
        .insert([payload])
        .select()
        .single();

      if (error && isMissingOptionalClientCol(error)) {
        const fallbackPayload: Record<string, any> = { ...payload };
        stripMissingClientCols(fallbackPayload, error);
        const retry = await supabase
          .from('clientes')
          .insert([fallbackPayload])
          .select()
          .single();
        createdClient = retry.data;
        error = retry.error;
      }
      if (error && isMissingOptionalClientCol(error)) {
        const fallbackPayload: Record<string, any> = { ...payload };
        delete fallbackPayload.eh_revenda;
        delete fallbackPayload.cpf;
        delete fallbackPayload.limite_crediario;
        delete fallbackPayload.dia_vencimento_crediario;
        const retry2 = await supabase
          .from('clientes')
          .insert([fallbackPayload])
          .select()
          .single();
        createdClient = retry2.data;
        error = retry2.error;
      }

      if (error) {
        const parsed = extractSupabaseError(error);
        setModalError(parsed);
        setSupabaseError(parsed);
        return;
      }

      onSubTabChange(effectiveTipoCliente);
      await loadClients();
      onClientsChanged();
      setIsModalOpen(false);

      if (createdClient && canCreateOrders) {
        toast.success('Cliente salvo! Preencha os itens e a entrega do pedido.');
        onStartOrderForClient(createdClient as Cliente);
      } else {
        toast.success('Cliente cadastrado!');
      }
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar cliente');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingClient) return;
    setDeleting(true);
    setSupabaseError(null);
    try {
      const { error } = await supabase.from('clientes').delete().eq('id', deletingClient.id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        setDeletingClient(null);
        return;
      }
      toast.success('Cliente excluído');
      setDeletingClient(null);
      await loadClients();
      onClientsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir cliente'));
      setDeletingClient(null);
    } finally {
      setDeleting(false);
    }
  };

  const roleScopedClients = useMemo(() => {
    let base = clients;
    if (restrictBySeller && currentUser) {
      base = base.filter((c) => c.vendedor_id === currentUser.id);
    }
    if (isSeller) {
      base = base.filter((c) => c.tipo_cliente !== 'revenda');
    }
    return base;
  }, [clients, restrictBySeller, isSeller, currentUser]);

  const sellerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of roleScopedClients) {
      if (c.vendedor_id && c.vendedor?.nome) {
        const clean = c.vendedor.nome
          .replace(/^(vende\s*[:=]\s*|vendedor[a]?\s*[:=-]?\s*|vend\.\s*[:=]?\s*)/i, '')
          .trim();
        if (clean) map.set(c.vendedor_id, clean);
      }
    }
    return Array.from(map.entries())
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [roleScopedClients]);

  const counts = useMemo(() => {
    let final = 0;
    let revenda = 0;
    for (const c of roleScopedClients) {
      if (c.tipo_cliente === 'revenda') revenda += 1;
      else final += 1;
    }
    return { total: final + revenda, final, revenda };
  }, [roleScopedClients]);

  // Busca inteligente diretamente via RPC rpc_buscar_clientes (debounce 250ms, >= 2 chars/dígitos)
  useEffect(() => {
    if (typeFilter === 'remarketing' || !isClientSearchTermValid(search)) {
      setRpcSearchResults(null);
      setRpcSearchError(null);
      setRpcSearching(false);
      return;
    }

    let cancelled = false;
    setRpcSearching(true);
    setRpcSearchError(null);
    const timer = window.setTimeout(async () => {
      const res = await buscarClientesRpc({ empresaId, termo: search.trim() });
      if (cancelled) return;
      if (!res.ok) {
        setRpcSearchResults([]);
        setRpcSearchError(res.errorMessage || 'Erro ao buscar clientes.');
      } else {
        setRpcSearchError(null);
        setRpcSearchResults(res.clients);
      }
      setRpcSearching(false);
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, empresaId, typeFilter]);

  const filtered = useMemo(() => {
    const useRpc = isClientSearchTermValid(search) && rpcSearchResults !== null;
    const baseList = useRpc ? rpcSearchResults : roleScopedClients;
    return baseList.filter((c) => {
      if (isSeller && c.tipo_cliente === 'revenda') return false;
      const isRevenda = c.tipo_cliente === 'revenda';
      if (typeFilter === 'revenda' && !isRevenda) return false;
      if (typeFilter === 'final' && isRevenda) return false;
      if (isAdmin && sellerFilter && c.vendedor_id !== sellerFilter) return false;
      return true;
    });
  }, [roleScopedClients, rpcSearchResults, typeFilter, isAdmin, isSeller, sellerFilter, search]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-2.5">
      {/* Header + Submenus superiores diretos */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
            Clientes
          </h1>
          <span className="text-xs font-mono-num font-semibold text-muted shrink-0">
            {filtered.length}
          </span>
        </div>
      </div>

      <nav
        aria-label="Submenus de Clientes"
        className="flex items-center gap-1 border-b border-border overflow-x-auto no-scrollbar"
      >
        {(isSeller
          ? ([{ id: 'final', label: `Clientes ativos (${counts.final})` }] as const)
          : ([
              { id: 'final', label: `Clientes ativos (${counts.final})` },
              { id: 'revenda', label: `Clientes de revenda (${counts.revenda})` },
            ] as const)
        ).map((tab) => {
          const active =
            tab.id === 'revenda' ? typeFilter === 'revenda' : typeFilter !== 'revenda';
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setTypeFilter(tab.id === 'revenda' ? 'revenda' : 'todos');
                onSubTabChange(tab.id);
              }}
              className={`px-3 py-2 border-b-2 -mb-px text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          );
        })}

        {canCreateClients && (
          <button
            type="button"
            onClick={openCreate}
            className="ml-auto my-1 h-7 px-3 rounded-lg bg-primary text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{!isSeller && typeFilter === 'revenda' ? 'Novo revendedor' : 'Novo cliente'}</span>
          </button>
        )}
      </nav>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Compact Filter Strip: Search (h-9) + Type Tabs + Seller Filter */}
      <div className="space-y-1.5">
        {typeFilter !== 'remarketing' && (
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome ou últimos dígitos do WhatsApp..."
                className="w-full min-w-0 h-9 pl-8 pr-16 bg-surface border border-border rounded-lg text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
              />
              {rpcSearching && (
                <span className="text-[10px] font-semibold text-muted absolute right-2.5 top-1/2 -translate-y-1/2">
                  Buscando...
                </span>
              )}
            </div>

            {isAdmin && sellerOptions.length > 0 && (
              <select
                value={sellerFilter}
                onChange={(e) => setSellerFilter(e.target.value)}
                aria-label="Filtrar por vendedor"
                className="h-9 max-w-[130px] sm:max-w-[170px] px-2 bg-surface border border-border rounded-lg text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary shrink-0"
              >
                <option value="">Vendedores</option>
                {sellerOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nome}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Search errors */}
        {rpcSearchError && (
          <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-300">
            Erro ao buscar clientes: {rpcSearchError}
          </div>
        )}
      </div>

      {true && (
        <>

      {/* Ultra-Compact Client List (~62px per row) */}
      {loading ? (
        <div className="space-y-1.5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <SkeletonBlock key={i} className="h-[60px] w-full rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="w-5 h-5" />}
          title="Nenhum cliente encontrado"
          description='Toque em "Novo Cliente" para cadastrar.'
        />
      ) : (
        <div className="pb-16">
          {filtered.map((c) => {
            const isRevenda = !isSeller && c.tipo_cliente === 'revenda';
            const waUrl = buildWhatsAppUrl(c.telefone);
            const mapsUrl = buildMapsUrl(c.endereco, c.bairro, c.numero, c.cidade);
            const saldoDevedor = Number(c.saldo_devedor) || 0;
            const hasDebt = saldoDevedor > 0;
            const cleanSellerName = c.vendedor?.nome
              ? c.vendedor.nome
                  .replace(/^(vende\s*[:=]\s*|vendedor[a]?\s*[:=-]?\s*|vend\.\s*[:=]?\s*)/i, '')
                  .trim()
                  .split(/\s+/)[0]
              : null;

            const addressLine =
              formatClientAddress({
                endereco: c.endereco,
                numero: c.numero,
                bairro: c.bairro,
                cidade: c.cidade,
              }) ||
              c.telefone ||
              'Sem endereço cadastrado';

            const canEditThis =
              canEditClients && (!isSeller || c.vendedor_id === currentUser?.id);

            return (
              <div
                key={c.id}
                onClick={() => setHistoryClient(c)}
                className="py-2 px-2.5 mb-1.5 rounded-lg border border-border bg-surface hover:border-primary/40 transition-colors cursor-pointer space-y-1"
              >
                {/* Line 1: Name + discreet badge (Final / Revenda / Seller) | Debt Badge */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <span className="text-sm font-semibold text-ink truncate leading-tight">
                      {c.nome}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0 rounded shrink-0 ${
                        isRevenda
                          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60'
                          : 'bg-surface-2 text-muted'
                      }`}
                    >
                      {isRevenda ? 'Revenda' : 'Final'}
                    </span>
                    {isAdmin && cleanSellerName && (
                      <span className="text-[10px] font-semibold text-primary truncate shrink-0 max-w-[72px]">
                        • {cleanSellerName}
                      </span>
                    )}
                  </div>

                  {hasDebt ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isRevenda && canManageFiado) setWalletClient(c);
                        else setHistoryClient(c);
                      }}
                      className="text-[11px] font-mono-num font-bold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 shrink-0 cursor-pointer"
                    >
                      Deve {formatBRL(saldoDevedor)}
                    </button>
                  ) : c.telefone ? (
                    <span className="text-[11px] font-mono-num text-muted shrink-0 hidden sm:inline">
                      {c.telefone}
                    </span>
                  ) : null}
                </div>

                {/* Line 2: 1-line truncated address/bairro + w-7 h-7 icon-only buttons */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <p className="flex-1 min-w-0 truncate text-[11px] text-muted leading-tight">
                    {addressLine}
                  </p>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {waUrl ? (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir WhatsApp"
                        aria-label={`WhatsApp de ${c.nome}`}
                        className="w-7 h-7 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white border border-emerald-200/70 dark:border-emerald-800/50 inline-flex items-center justify-center transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <span
                        title="Sem telefone"
                        className="w-7 h-7 rounded-md bg-surface-2 text-muted/40 border border-border/60 inline-flex items-center justify-center"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </span>
                    )}

                    {mapsUrl ? (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir GPS / Maps"
                        aria-label={`GPS de ${c.nome}`}
                        className="w-7 h-7 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white border border-blue-200/70 dark:border-blue-800/50 inline-flex items-center justify-center transition-colors"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <span
                        title="Sem endereço"
                        className="w-7 h-7 rounded-md bg-surface-2 text-muted/40 border border-border/60 inline-flex items-center justify-center"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                      </span>
                    )}

                    {canCreateOrders && (
                      <button
                        type="button"
                        onClick={() => onStartOrderForClient(c)}
                        title="Novo Pedido para este cliente"
                        aria-label={`Novo pedido para ${c.nome}`}
                        className="w-7 h-7 rounded-md bg-primary-soft text-primary hover:bg-primary hover:text-white border border-primary/25 inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => (canEditThis ? openEdit(c) : setHistoryClient(c))}
                      title={canEditThis ? 'Editar / Detalhes' : 'Ver Detalhes'}
                      aria-label={`Editar ${c.nome}`}
                      className="w-7 h-7 rounded-md bg-surface-2 text-ink/80 hover:text-primary border border-border inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Modal: Reseller Fiado Wallet */}
      <ResellerWalletModal
        client={walletClient}
        currentUser={currentUser}
        onClose={() => setWalletClient(null)}
        onWalletUpdated={async () => {
          await loadClients();
          onClientsChanged();
        }}
      />

      {/* Modal: Client Order History */}
      <ClientHistoryModal
        client={historyClient}
        currentUser={currentUser}
        canCreateOrder={canCreateOrders}
        canManageFiado={canManageFiado}
        onClose={() => setHistoryClient(null)}
        onNewOrder={(c) => onStartOrderForClient(c)}
        onOpenWallet={(c) => setWalletClient(c)}
      />

      {/* Modal: Confirm Delete Client */}
      <ModalShell
        open={Boolean(deletingClient)}
        onClose={() => !deleting && setDeletingClient(null)}
        title="Excluir Cliente"
        subtitle={deletingClient?.nome}
        icon={<Trash2 className="w-5 h-5" />}
        headerTone="danger"
        maxWidth="md"
      >
        <div className="p-4 space-y-3">
          <p className="text-sm text-ink">
            Tem certeza que deseja excluir este cliente?
          </p>
          <p className="text-xs font-semibold text-muted">
            Cliente: <strong className="text-ink">{deletingClient?.nome}</strong>
          </p>
          <div className="flex gap-2 pt-1">
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => setDeletingClient(null)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={confirmDelete}
              className="flex-1"
            >
              Sim, Excluir
            </Button>
          </div>
        </div>
      </ModalShell>

      {/* Modal: Create/Edit Client */}
      <ModalShell
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setDuplicateClient(null);
          setDuplicateBlockedRevenda(false);
        }}
        title={editing ? 'Editar Cliente' : 'Novo Cliente'}
        subtitle={
          !isSeller && tipoCliente === 'revenda'
            ? 'Cadastro para tabela e carteira de revenda'
            : 'Cadastro rápido para entrega'
        }
        icon={<UserPlus className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="lg"
      >
        <div className="p-4 space-y-3">
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          <form onSubmit={handleSave} className="space-y-3">
            {/* Leitor rápido: Colar dados do cliente / endereço do WhatsApp */}
            <div className="p-2.5 rounded-xl bg-primary-soft/45 border border-primary/25 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-ink">
                  <ClipboardPaste className="w-3.5 h-3.5 text-primary shrink-0" />
                  Colar dados do cliente
                </label>
                <span className="text-[10px] text-muted truncate">
                  Separa Rua, Nº, Bairro e Cidade
                </span>
              </div>
              <div className="flex items-start gap-1.5">
                <textarea
                  rows={2}
                  value={pasteClientText}
                  onChange={(e) => setPasteClientText(e.target.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text') || '';
                    if (pasted.trim()) {
                      e.preventDefault();
                      setPasteClientText(pasted);
                      applyParsedClientText(pasted);
                    }
                  }}
                  placeholder="Cole nome, telefone ou endereço (ex: Rua XV de Novembro, 120 - Centro - Pinhais)..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 bg-surface border border-border rounded-lg text-base sm:text-xs text-ink placeholder:text-muted/70 outline-none focus:border-primary resize-none leading-snug"
                />
                <Button
                  type="button"
                  variant="gradient"
                  size="sm"
                  onClick={() => applyParsedClientText(pasteClientText)}
                  leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                  className="h-9 px-2.5 text-xs shrink-0 self-end"
                >
                  Preencher
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Telefone / WhatsApp *
              </label>
              <input
                type="tel"
                inputMode="tel"
                placeholder="(41) 99999-9999"
                value={telefone}
                onChange={(e) => setTelefone(formatBrazilianPhoneMask(e.target.value))}
                onBlur={() => setTelefone((prev) => formatNormalizedBrazilianPhone(prev))}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            {duplicateBlockedRevenda && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
                <p className="font-bold">Telefone já cadastrado no sistema</p>
                <p className="mt-0.5">
                  Este número já pertence a um cadastro gerenciado exclusivamente pelo Administrador.
                </p>
              </div>
            )}

            {duplicateClient && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <UserCheck className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-950 dark:text-amber-100">
                    <p className="font-bold">
                      Cliente já cadastrado: {duplicateClient.nome}
                    </p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      Este telefone já existe. Inicie um pedido sem duplicar o cadastro.
                    </p>
                  </div>
                </div>
                {canCreateOrders && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false);
                      onStartOrderForClient(duplicateClient);
                    }}
                    className="h-8 px-3 rounded-lg bg-amber-800 dark:bg-amber-700 text-white text-xs font-semibold hover:brightness-110 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Iniciar Pedido
                  </button>
                )}
              </div>
            )}

            {!isSeller && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-surface-2/70 border border-border">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink">Cliente de Revenda</p>
                  <p className="text-[10px] text-muted truncate">
                    Libera preço de atacado, fiado e produtos exclusivos de revenda
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tipoCliente === 'revenda'}
                  onClick={() => {
                    const next = tipoCliente === 'revenda' ? 'final' : 'revenda';
                    setTipoCliente(next);
                    if (next === 'revenda') setTaxaEntrega('');
                  }}
                  className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                    tipoCliente === 'revenda' ? 'bg-primary' : 'bg-border'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      tipoCliente === 'revenda' ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">Nome *</label>
              <input
                required
                type="text"
                placeholder={
                  !isSeller && tipoCliente === 'revenda'
                    ? 'Ex: Padaria Pão Quente...'
                    : 'Nome completo'
                }
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            {!isSeller && tipoCliente === 'revenda' ? (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Preço Padrão Revenda (R$) *
                </label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  inputMode="decimal"
                  placeholder="Ex: 24,00"
                  value={precoRevenda}
                  onChange={(e) => setPrecoRevenda(e.target.value)}
                  className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Taxa Entrega Padrão (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="Ex: 10,00"
                  value={taxaEntrega}
                  onChange={(e) => setTaxaEntrega(e.target.value)}
                  className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            )}

            <div className="space-y-2.5">
              <div className="grid grid-cols-10 gap-2">
                <div className="col-span-7 space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Endereço (Rua / Av.)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Rua XV de Novembro"
                    value={endereco}
                    onChange={(e) => setEndereco(e.target.value)}
                    className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="col-span-3 space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Número
                  </label>
                  <input
                    type="text"
                    placeholder="120"
                    value={numero}
                    onChange={(e) => setNumero(e.target.value)}
                    className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Cidade
                  </label>
                  <input
                    type="text"
                    list="gema-common-cities-clients"
                    placeholder="Ex: Pinhais, Curitiba..."
                    value={cidade}
                    onChange={(e) => setCidade(e.target.value)}
                    className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                  <datalist id="gema-common-cities-clients">
                    {COMMON_CITIES.map((city) => (
                      <option key={city} value={city} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Bairro
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Centro, Batel..."
                    value={bairro}
                    onChange={(e) => setBairro(e.target.value)}
                    className="w-full min-w-0 h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>
            </div>

            {/* Campos de Crediário Próprio */}
            <div className="p-3 rounded-xl bg-surface-2/60 border border-border space-y-2.5">
              <p className="text-[11px] font-bold text-ink">
                Crediário Próprio (opcional)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-muted">
                    CPF
                  </label>
                  <input
                    type="text"
                    placeholder="000.000.000-00"
                    value={cpf}
                    onChange={(e) => setCpf(e.target.value)}
                    className="w-full h-9 px-3 bg-surface border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-muted">
                    Limite Crediário (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="Ex: 500,00"
                    value={limiteCrediario}
                    onChange={(e) => setLimiteCrediario(e.target.value)}
                    className="w-full h-9 px-3 bg-surface border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-muted">
                    Dia Vencimento (1–28)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="28"
                    step="1"
                    inputMode="numeric"
                    value={diaVencimentoCrediario}
                    onChange={(e) => setDiaVencimentoCrediario(e.target.value)}
                    className="w-full h-9 px-3 bg-surface border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Observações
              </label>
              <input
                type="text"
                placeholder="Ponto de referência, preferência..."
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {editing && canDeleteClients && (!isSeller || editing.vendedor_id === currentUser?.id) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = editing;
                    setIsModalOpen(false);
                    setDeletingClient(target);
                  }}
                  className="h-9 px-3 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Excluir
                </button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setIsModalOpen(false);
                  setDuplicateClient(null);
                  setDuplicateBlockedRevenda(false);
                }}
                className="flex-1 h-9"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={saving}
                disabled={duplicateBlockedRevenda}
                className="flex-[2] h-9"
              >
                {duplicateClient
                  ? 'Usar Cliente e Abrir Pedido'
                  : editing
                  ? 'Salvar Alterações'
                  : canCreateOrders
                  ? 'Salvar e Abrir Pedido'
                  : 'Salvar Cliente'}
              </Button>
            </div>
          </form>
        </div>
      </ModalShell>
    </div>
  );
};
