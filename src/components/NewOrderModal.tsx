import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, Search, ShoppingBag, Trash2, UserCheck, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { cleanPhoneDigits, formatBRL, phonesMatch, resolveRootProductSpec, todayISO } from '../lib/format';
import { createOrderWithInventoryAndFiado } from '../lib/orderMutations';
import {
  concluirPedidoNoFinanceiro,
  estornarLancamentoFinanceiro,
  estornarPedidoNoFinanceiro,
  fetchPedidoFinanceiroInfo,
  lancarMovimentacaoManual,
} from '../lib/financeApi';
import { diffOrderChanges, recordAuditLog } from '../lib/auditLog';
import {
  Cliente,
  CreatedOrderSummary,
  FinanceiroExtratoItem,
  FinanceiroResultadoEntrega,
  PaymentMethod,
  PaymentStatus,
  Pedido,
  PedidoItem,
  Produto,
  UsuarioEquipe,
} from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface NewOrderModalProps {
  isOpen: boolean;
  preselectedClient: Cliente | null;
  editingOrder?: Pedido | null;
  currentUser?: UsuarioEquipe | null;
  onClose: () => void;
  onOrderCreated: (summary?: CreatedOrderSummary) => void;
}

interface CartLine {
  lineKey: string;
  produto: Produto | null;
  produtoId: string | null;
  produtoNome: string;
  quantidade: number;
  precoUnitario: string;
  precoCusto: number;
}

export const NewOrderModal: React.FC<NewOrderModalProps> = ({
  isOpen,
  preselectedClient,
  editingOrder = null,
  currentUser = null,
  onClose,
  onOrderCreated,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [allProducts, setAllProducts] = useState<Produto[]>([]);
  const [drivers, setDrivers] = useState<Array<{ id: string; nome: string }>>([]);
  const [originalItems, setOriginalItems] = useState<PedidoItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [clientMode, setClientMode] = useState<'cadastrado' | 'novo' | 'avulso'>('cadastrado');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [avulsoNome, setAvulsoNome] = useState('');

  // Inline "Novo Cliente" inside NewOrderModal
  const [newCliTelefone, setNewCliTelefone] = useState('');
  const [newCliNome, setNewCliNome] = useState('');
  const [newCliTipo, setNewCliTipo] = useState<'final' | 'revenda'>('final');
  const [newCliTaxaEntrega, setNewCliTaxaEntrega] = useState('0');
  const [newCliPrecoRevenda, setNewCliPrecoRevenda] = useState('');
  const [newCliEndereco, setNewCliEndereco] = useState('');
  const [newCliBairro, setNewCliBairro] = useState('');
  const [newCliObs, setNewCliObs] = useState('');
  const [newCliSaving, setNewCliSaving] = useState(false);
  const [newCliDuplicate, setNewCliDuplicate] = useState<Cliente | null>(null);
  const [newCliDuplicateBlockedRevenda, setNewCliDuplicateBlockedRevenda] = useState(false);
  const [justSavedClientName, setJustSavedClientName] = useState<string | null>(null);

  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [custoEntregaReal, setCustoEntregaReal] = useState('0');
  const [custoEntregaCategoria, setCustoEntregaCategoria] = useState('Uber / Frete');
  const [existingDeliveryResult, setExistingDeliveryResult] =
    useState<FinanceiroResultadoEntrega | null>(null);
  const [orderCostMovements, setOrderCostMovements] = useState<FinanceiroExtratoItem[]>([]);
  const [reversingCostId, setReversingCostId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversingCost, setReversingCost] = useState(false);

  const [formaPagamento, setFormaPagamento] = useState<PaymentMethod>('pix');
  const [statusPagamento, setStatusPagamento] = useState<PaymentStatus>('pago');
  const [dataEntrega, setDataEntrega] = useState('');
  const [entregadorId, setEntregadorId] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);
  const costAppliedRef = useRef(false);

  const isAdmin = currentUser?.perfil === 'admin';
  const isSeller = currentUser?.perfil === 'vendedor';
  const canManageOrderFinance =
    isAdmin ||
    (Boolean(currentUser?.lancar_despesas) &&
      currentUser?.perfil !== 'vendedor' &&
      currentUser?.perfil !== 'entregador');
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes);
  const isEditing = Boolean(editingOrder);

  useEffect(() => {
    if (!isOpen) return;

    const load = async () => {
      setLoadingData(true);
      setModalError(null);
      try {
        let clientQuery = supabase
          .from('clientes')
          .select(
            'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
          )
          .order('nome', { ascending: true });
        if (restrictBySeller && currentUser?.id) {
          clientQuery = clientQuery.eq('vendedor_id', currentUser.id);
        }
        if (isSeller) {
          clientQuery = clientQuery.or('tipo_cliente.eq.final,tipo_cliente.is.null');
        }

        const productCols = isAdmin
          ? '*'
          : 'id, created_at, nome, variacao, preco_venda, estoque_atual, ativo, tipo_produto, produto_raiz_id, quantidade_por_kit';

        const [cRes, pRes, iRes, finInfoRes, driversRes] = await Promise.all([
          clientQuery,
          supabase.from('produtos').select(productCols).order('nome', { ascending: true }),
          editingOrder
            ? supabase.from('pedido_itens').select('*').eq('pedido_id', editingOrder.id)
            : Promise.resolve({ data: null, error: null }),
          editingOrder && canManageOrderFinance
            ? fetchPedidoFinanceiroInfo(editingOrder.id)
            : Promise.resolve(null),
          isAdmin
            ? supabase
                .from('usuarios_equipe')
                .select('id, nome')
                .eq('perfil', 'entregador')
                .eq('ativo', true)
                .order('nome', { ascending: true })
            : Promise.resolve({ data: [], error: null }),
        ]);

        if (cRes.error) {
          setModalError(extractSupabaseError(cRes.error));
          return;
        }
        if (pRes.error) {
          setModalError(extractSupabaseError(pRes.error));
          return;
        }
        if (iRes && iRes.error) {
          setModalError(extractSupabaseError(iRes.error));
          return;
        }

        let loadedClients = [...((cRes.data || []) as unknown as Cliente[])];
        if (isSeller) {
          loadedClients = loadedClients.filter((c) => c.tipo_cliente !== 'revenda');
        }
        if (
          preselectedClient &&
          !(isSeller && preselectedClient.tipo_cliente === 'revenda') &&
          !loadedClients.some((c) => c.id === preselectedClient.id)
        ) {
          loadedClients.unshift(preselectedClient);
        }
        const loadedProducts = (pRes.data || []) as unknown as Produto[];
        setClients(loadedClients);
        setAllProducts(loadedProducts);
        setDrivers(
          !driversRes.error && driversRes.data
            ? (driversRes.data as Array<{ id: string; nome: string }>)
            : []
        );

        if (editingOrder) {
          const loadedItems = (iRes?.data || editingOrder.pedido_itens || []) as PedidoItem[];
          setOriginalItems(loadedItems);

          if (editingOrder.cliente_id) {
            setClientMode('cadastrado');
            setSelectedClientId(editingOrder.cliente_id);
            setAvulsoNome('');
          } else {
            setClientMode('avulso');
            setSelectedClientId('');
            setAvulsoNome(editingOrder.cliente_nome || '');
          }

          setTaxaEntrega(String(editingOrder.taxa_entrega ?? 0));
          setCustoEntregaReal('0');
          setCustoEntregaCategoria('Uber / Frete');
          if (finInfoRes?.ok && finInfoRes.data) {
            setExistingDeliveryResult(finInfoRes.data.resultado);
            setOrderCostMovements(
              finInfoRes.data.lancamentos.filter(
                (m) => m.conta_financeira === 'entregas' && m.tipo === 'saida'
              )
            );
          } else {
            setExistingDeliveryResult(null);
            setOrderCostMovements([]);
          }

          setFormaPagamento(editingOrder.forma_pagamento || 'pix');
          const resolvedPayStatus: PaymentStatus =
            editingOrder.status_pagamento === 'fiado' ||
            editingOrder.forma_pagamento === 'fiado'
              ? 'fiado'
              : 'pago';
          setStatusPagamento(resolvedPayStatus);
          setDataEntrega((editingOrder.data_entrega || '').slice(0, 10));
          setEntregadorId(editingOrder.entregador_id || '');
          setObservacoes(editingOrder.observacoes || '');

          const mappedLines: CartLine[] = loadedItems.map((it, idx) => {
            const matchedProd =
              loadedProducts.find((p) => p.id === it.produto_id) || null;
            return {
              lineKey: matchedProd?.id || it.id || `legacy-${idx}`,
              produto: matchedProd,
              produtoId: it.produto_id,
              produtoNome: it.produto_nome,
              quantidade: Number(it.quantidade) || 1,
              precoUnitario: String(Number(it.preco_unitario_venda) || 0),
              precoCusto: Number(it.preco_unitario_custo) || 0,
            };
          });
          setCart(mappedLines);
        } else {
          setOriginalItems([]);
          setExistingDeliveryResult(null);
          setOrderCostMovements([]);
          setCustoEntregaReal('0');
          setCustoEntregaCategoria('Uber / Frete');
          if (
            preselectedClient &&
            !(isSeller && preselectedClient.tipo_cliente === 'revenda')
          ) {
            const isRev = !isSeller && preselectedClient.tipo_cliente === 'revenda';
            setClientMode('cadastrado');
            setSelectedClientId(preselectedClient.id);
            setTaxaEntrega(String(preselectedClient.taxa_entrega_padrao ?? 0));
            setFormaPagamento(isRev ? 'fiado' : 'pix');
            setStatusPagamento(isRev ? 'fiado' : 'pago');
          } else {
            setClientMode('cadastrado');
            setSelectedClientId('');
            setTaxaEntrega('0');
            setFormaPagamento('pix');
            setStatusPagamento('pago');
          }
          setAvulsoNome('');
          setDataEntrega('');
          setEntregadorId('');
          setObservacoes('');
          setCart([]);
        }
      } catch (err: any) {
        setModalError(extractSupabaseError(err, 'Erro ao carregar dados do pedido'));
      } finally {
        setLoadingData(false);
      }
    };

    setModalError(null);
    setProductSearch('');
    setReversingCostId(null);
    setReverseReason('');
    setNewCliTelefone('');
    setNewCliNome('');
    setNewCliTipo('final');
    setNewCliTaxaEntrega('0');
    setNewCliPrecoRevenda('');
    setNewCliEndereco('');
    setNewCliBairro('');
    setNewCliObs('');
    setNewCliDuplicate(null);
    setNewCliDuplicateBlockedRevenda(false);
    setJustSavedClientName(null);
    costAppliedRef.current = false;
    load();
  }, [isOpen, preselectedClient, editingOrder, canManageOrderFinance, isSeller]);

  // Global silent phone anti-duplicate check when creating a new client inside NewOrderModal (NO vendedor_id filter)
  useEffect(() => {
    if (!isOpen || isEditing || clientMode !== 'novo') return;
    const digits = cleanPhoneDigits(newCliTelefone);
    if (digits.length < 8) {
      setNewCliDuplicate(null);
      setNewCliDuplicateBlockedRevenda(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select(
          'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
        );
      if (cancelled || error || !data) return;
      const found =
        ((data || []) as unknown as Cliente[]).find((c) =>
          phonesMatch(newCliTelefone, c.telefone)
        ) || null;
      if (found && isSeller && found.tipo_cliente === 'revenda') {
        setNewCliDuplicate(null);
        setNewCliDuplicateBlockedRevenda(true);
        return;
      }
      setNewCliDuplicateBlockedRevenda(false);
      setNewCliDuplicate(found);
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, isEditing, clientMode, newCliTelefone, isSeller]);

  const selectedClient = useMemo(() => {
    if (clientMode !== 'cadastrado') return null;
    return clients.find((c) => c.id === selectedClientId) || null;
  }, [clientMode, clients, selectedClientId]);

  const isReseller = !isSeller && selectedClient?.tipo_cliente === 'revenda';

  const getDefaultSalePriceForClient = (
    p: Produto,
    clientObj: Cliente | null
  ): number => {
    if (
      !isSeller &&
      clientObj?.tipo_cliente === 'revenda' &&
      Number(clientObj.preco_padrao_revenda) > 0
    ) {
      const multiplier =
        p.tipo_produto === 'kit' ? Math.max(1, Number(p.quantidade_por_kit) || 1) : 1;
      return Number(((Number(clientObj.preco_padrao_revenda) || 0) * multiplier).toFixed(2));
    }
    return Number(p.preco_venda) || 0;
  };

  const getItemUnitCostPrice = (p: Produto): number => {
    const explicitCost = Number(p.preco_custo) || 0;
    if (explicitCost > 0) return explicitCost;
    const spec = resolveRootProductSpec(p, allProducts);
    if (spec && p.tipo_produto === 'kit') {
      return (Number(spec.rootProduct.preco_custo) || 0) * spec.multiplier;
    }
    return 0;
  };

  const applySelectedClientToOrder = (found: Cliente) => {
    if (isSeller && found.tipo_cliente === 'revenda') {
      toast.error('Clientes de revenda são exclusivos do Administrador.');
      return;
    }
    setClients((prev) => (prev.some((c) => c.id === found.id) ? prev : [found, ...prev]));
    setClientMode('cadastrado');
    setSelectedClientId(found.id);
    const isRev = !isSeller && found.tipo_cliente === 'revenda';
    setTaxaEntrega(String(found.taxa_entrega_padrao ?? 0));
    if (isRev) {
      setFormaPagamento('fiado');
      setStatusPagamento('fiado');
    } else {
      if (formaPagamento === 'fiado') setFormaPagamento('pix');
      setStatusPagamento('pago');
    }
    setCart((prev) =>
      prev.map((line) =>
        line.produto
          ? {
              ...line,
              precoUnitario: String(getDefaultSalePriceForClient(line.produto, found)),
            }
          : line
      )
    );
  };

  const handleSaveInlineClient = async () => {
    if (newCliDuplicateBlockedRevenda) {
      toast.error('Este telefone já está cadastrado em uma conta exclusiva do Administrador.');
      return;
    }
    if (newCliDuplicate) {
      if (isSeller && newCliDuplicate.tipo_cliente === 'revenda') {
        toast.error('Clientes de revenda são exclusivos do Administrador.');
        return;
      }
      applySelectedClientToOrder(newCliDuplicate);
      setJustSavedClientName(newCliDuplicate.nome);
      toast.success(`Cliente "${newCliDuplicate.nome}" carregado no pedido sem duplicar!`);
      return;
    }

    if (!newCliNome.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    const effectiveNewCliTipo: 'final' | 'revenda' = isSeller ? 'final' : newCliTipo;
    const numericRevendaPrice = Number(String(newCliPrecoRevenda).replace(',', '.'));
    if (
      effectiveNewCliTipo === 'revenda' &&
      (!numericRevendaPrice || numericRevendaPrice <= 0)
    ) {
      toast.error('Informe o preço padrão de revenda maior que zero');
      return;
    }

    setNewCliSaving(true);
    setModalError(null);
    try {
      // Immediate global check by phone before insert (NO vendedor_id filter)
      if (cleanPhoneDigits(newCliTelefone).length >= 8) {
        const { data: globalClients, error: globalErr } = await supabase
          .from('clientes')
          .select(
            'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
          );

        if (globalErr) {
          setModalError(extractSupabaseError(globalErr));
          return;
        }

        const existingByPhone =
          ((globalClients || []) as unknown as Cliente[]).find((c) =>
            phonesMatch(newCliTelefone, c.telefone)
          ) || null;

        if (existingByPhone) {
          if (isSeller && existingByPhone.tipo_cliente === 'revenda') {
            setNewCliDuplicateBlockedRevenda(true);
            toast.error('Este telefone já pertence a uma conta exclusiva do Administrador.');
            return;
          }
          setNewCliDuplicate(existingByPhone);
          applySelectedClientToOrder(existingByPhone);
          setJustSavedClientName(existingByPhone.nome);
          toast.success(
            `Telefone já cadastrado: "${existingByPhone.nome}" carregado no pedido!`
          );
          return;
        }
      }

      const payload = {
        nome: newCliNome.trim(),
        telefone: newCliTelefone.trim() || null,
        endereco: newCliEndereco.trim() || null,
        bairro: newCliBairro.trim() || null,
        taxa_entrega_padrao:
          effectiveNewCliTipo === 'revenda'
            ? 0
            : Number(String(newCliTaxaEntrega).replace(',', '.')) || 0,
        observacoes: newCliObs.trim() || null,
        tipo_cliente: effectiveNewCliTipo,
        preco_padrao_revenda:
          effectiveNewCliTipo === 'revenda' ? numericRevendaPrice : null,
        saldo_devedor: 0,
        vendedor_id: currentUser?.id || null,
      };

      const { data: createdClient, error } = await supabase
        .from('clientes')
        .insert([payload])
        .select()
        .single();

      if (error) {
        setModalError(extractSupabaseError(error));
        return;
      }

      if (createdClient) {
        const saved = createdClient as Cliente;
        applySelectedClientToOrder(saved);
        setJustSavedClientName(saved.nome);
        toast.success('Cliente salvo! Escolha os produtos abaixo para concluir o pedido.');
      }
    } catch (err: any) {
      setModalError(extractSupabaseError(err, 'Erro ao salvar cliente'));
    } finally {
      setNewCliSaving(false);
    }
  };

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    setJustSavedClientName(null);
    const found = clients.find((c) => c.id === clientId) || null;
    if (found) {
      const isRev = found.tipo_cliente === 'revenda';
      setTaxaEntrega(String(found.taxa_entrega_padrao ?? 0));
      if (!isRev) {
        if (formaPagamento === 'fiado') setFormaPagamento('pix');
        setStatusPagamento('pago');
      }
      // Update existing cart line default prices if switching client
      setCart((prev) =>
        prev.map((line) =>
          line.produto
            ? {
                ...line,
                precoUnitario: String(getDefaultSalePriceForClient(line.produto, found)),
              }
            : line
        )
      );
    }
  };

  const handleSwitchClientMode = (mode: 'cadastrado' | 'novo' | 'avulso') => {
    setClientMode(mode);
    setJustSavedClientName(null);
    if (mode === 'avulso' || mode === 'novo') {
      if (formaPagamento === 'fiado') setFormaPagamento('pix');
      setStatusPagamento('pago');
      setCart((prev) =>
        prev.map((line) =>
          line.produto
            ? { ...line, precoUnitario: String(Number(line.produto.preco_venda) || 0) }
            : line
        )
      );
    } else if (selectedClient) {
      setTaxaEntrega(String(selectedClient.taxa_entrega_padrao ?? 0));
      setCart((prev) =>
        prev.map((line) =>
          line.produto
            ? {
                ...line,
                precoUnitario: String(
                  getDefaultSalePriceForClient(line.produto, selectedClient)
                ),
              }
            : line
        )
      );
    }
  };

  const activeProducts = useMemo(
    () => allProducts.filter((p) => p.ativo !== false),
    [allProducts]
  );

  // Original order root consumption (returned before deducting new stock during Edit)
  const oldRootUnitsMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!editingOrder || editingOrder.status === 'cancelado') return map;
    for (const item of originalItems) {
      if (!item.produto_id) continue;
      const prod = allProducts.find((p) => p.id === item.produto_id);
      const spec = resolveRootProductSpec(prod, allProducts);
      if (!spec) continue;
      map.set(
        spec.rootId,
        (map.get(spec.rootId) || 0) + (Number(item.quantidade) || 0) * spec.multiplier
      );
    }
    return map;
  }, [editingOrder, originalItems, allProducts]);

  // Current cart root consumption
  const rootConsumptionMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      if (!line.produto) continue;
      const spec = resolveRootProductSpec(line.produto, allProducts);
      if (!spec) continue;
      map.set(
        spec.rootId,
        (map.get(spec.rootId) || 0) + line.quantidade * spec.multiplier
      );
    }
    return map;
  }, [cart, allProducts]);

  const getRemainingAvailableForProduct = (p: Produto): number => {
    const spec = resolveRootProductSpec(p, allProducts);
    if (!spec) return 0;
    const dbRootStock = Math.max(0, Number(spec.rootProduct.estoque_atual) || 0);
    const oldConsumed = oldRootUnitsMap.get(spec.rootId) || 0;
    const effectiveRootStock = dbRootStock + oldConsumed;
    const alreadyConsumed = rootConsumptionMap.get(spec.rootId) || 0;
    const remainingRootUnits = Math.max(0, effectiveRootStock - alreadyConsumed);
    return Math.floor(remainingRootUnits / spec.multiplier);
  };

  const addProduct = (p: Produto) => {
    const remaining = getRemainingAvailableForProduct(p);
    if (remaining <= 0) {
      const spec = resolveRootProductSpec(p, allProducts);
      const rootName = spec?.rootProduct.nome || p.nome;
      toast.error(`Estoque insuficiente em "${rootName}" para adicionar mais unidades.`);
      return;
    }

    setCart((prev) => {
      const existing = prev.find((line) => line.produtoId === p.id);
      if (existing) {
        return prev.map((line) =>
          line.produtoId === p.id
            ? { ...line, quantidade: line.quantidade + 1 }
            : line
        );
      }
      const salePrice = getDefaultSalePriceForClient(p, selectedClient);
      const costPrice = getItemUnitCostPrice(p);
      return [
        ...prev,
        {
          lineKey: p.id,
          produto: p,
          produtoId: p.id,
          produtoNome: p.variacao ? `${p.nome} (${p.variacao})` : p.nome,
          quantidade: 1,
          precoUnitario: String(salePrice),
          precoCusto: costPrice,
        },
      ];
    });
  };

  const updateQty = (lineKey: string, delta: number) => {
    const targetLine = cart.find((l) => l.lineKey === lineKey);
    if (!targetLine) return;

    if (delta > 0 && targetLine.produto) {
      const remaining = getRemainingAvailableForProduct(targetLine.produto);
      if (remaining < delta) {
        const spec = resolveRootProductSpec(targetLine.produto, allProducts);
        const rootName = spec?.rootProduct.nome || targetLine.produtoNome;
        toast.error(`Limite de estoque atingido para "${rootName}".`);
        return;
      }
    }

    setCart((prev) =>
      prev
        .map((line) =>
          line.lineKey === lineKey
            ? { ...line, quantidade: line.quantidade + delta }
            : line
        )
        .filter((line) => line.quantidade > 0)
    );
  };

  const updateLinePrice = (lineKey: string, nextVal: string) => {
    setCart((prev) =>
      prev.map((line) =>
        line.lineKey === lineKey ? { ...line, precoUnitario: nextVal } : line
      )
    );
  };

  const removeLine = (lineKey: string) => {
    setCart((prev) => prev.filter((line) => line.lineKey !== lineKey));
  };

  const totals = useMemo(() => {
    const valorProdutos = cart.reduce((sum, line) => {
      const price = Number(String(line.precoUnitario).replace(',', '.')) || 0;
      return sum + price * line.quantidade;
    }, 0);
    const lucroEstimado = cart.reduce((sum, line) => {
      const price = Number(String(line.precoUnitario).replace(',', '.')) || 0;
      return sum + (price - line.precoCusto) * line.quantidade;
    }, 0);
    const delivery = Math.max(0, Number(String(taxaEntrega).replace(',', '.')) || 0);
    const valorTotal = valorProdutos + delivery;
    const novoCustoEntrega = Math.max(
      0,
      Number(String(custoEntregaReal).replace(',', '.')) || 0
    );
    const custoRegistrado = Number(existingDeliveryResult?.custo_real_entrega) || 0;
    const custoTotalPreview = custoRegistrado + novoCustoEntrega;
    const resultadoEntregaPreview = delivery - custoTotalPreview;

    return {
      valorProdutos,
      delivery,
      valorTotal,
      lucroEstimado,
      novoCustoEntrega,
      custoRegistrado,
      custoTotalPreview,
      resultadoEntregaPreview,
    };
  }, [cart, taxaEntrega, custoEntregaReal, existingDeliveryResult]);

  const handleReverseOrderCost = async (mov: FinanceiroExtratoItem) => {
    if (!editingOrder) return;
    if (!reverseReason.trim()) {
      toast.error('Informe o motivo do estorno do custo de entrega');
      return;
    }
    setReversingCost(true);
    setModalError(null);
    const res = await estornarLancamentoFinanceiro(
      mov,
      reverseReason.trim(),
      currentUser
    );
    setReversingCost(false);
    if (!res.ok) {
      if (res.error) setModalError(res.error);
      return;
    }
    toast.success('Custo de entrega estornado no livro-razão');
    setReversingCostId(null);
    setReverseReason('');
    const refreshed = await fetchPedidoFinanceiroInfo(editingOrder.id);
    if (refreshed.ok && refreshed.data) {
      setExistingDeliveryResult(refreshed.data.resultado);
      setOrderCostMovements(
        refreshed.data.lancamentos.filter(
          (m) => m.conta_financeira === 'entregas' && m.tipo === 'saida'
        )
      );
    }
  };

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) =>
        p.nome.toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q)
    );
  }, [activeProducts, productSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    let clienteId: string | null = null;
    let clienteNome = '';

    if (clientMode === 'novo') {
      toast.error('Clique em "Salvar Cliente" antes de confirmar o pedido');
      return;
    }

    if (clientMode === 'cadastrado') {
      if (!selectedClient) {
        toast.error('Selecione um cliente cadastrado, cadastre em "Novo Cliente" ou use "Avulso"');
        return;
      }
      clienteId = selectedClient.id;
      clienteNome = selectedClient.nome;
    } else {
      if (!avulsoNome.trim()) {
        toast.error('Digite o nome do cliente');
        return;
      }
      clienteNome = avulsoNome.trim();
    }

    if (cart.length === 0) {
      toast.error('Adicione pelo menos um produto ao pedido');
      return;
    }

    const effectivePayStatus: PaymentStatus =
      formaPagamento === 'fiado' || statusPagamento === 'fiado' ? 'fiado' : 'pago';

    if (effectivePayStatus === 'fiado' && !isReseller) {
      toast.error('Pagamento em Fiado é exclusivo para clientes Revenda');
      return;
    }

    if (editingOrder && isSeller && editingOrder.vendedor_id !== currentUser?.id) {
      toast.error('Você só pode editar pedidos cadastrados por você.');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      // 0. Fetch latest products to validate Root Product stock accurately
      const { data: latestProdsData, error: latestProdsErr } = await supabase
        .from('produtos')
        .select('*');

      if (latestProdsErr) {
        setModalError(extractSupabaseError(latestProdsErr));
        return;
      }

      const latestProducts = (latestProdsData || []) as Produto[];
      const isOrderActive = !editingOrder || editingOrder.status !== 'cancelado';

      // Old root units (if editing an active order)
      const oldRootUnits = new Map<string, number>();
      if (editingOrder && editingOrder.status !== 'cancelado') {
        for (const oldItem of originalItems) {
          if (!oldItem.produto_id) continue;
          const oldProd = latestProducts.find((p) => p.id === oldItem.produto_id);
          const spec = resolveRootProductSpec(oldProd, latestProducts);
          if (!spec) continue;
          oldRootUnits.set(
            spec.rootId,
            (oldRootUnits.get(spec.rootId) || 0) +
              (Number(oldItem.quantidade) || 0) * spec.multiplier
          );
        }
      }

      // New root units required
      const newRootUnits = new Map<string, { root: Produto; units: number }>();
      for (const line of cart) {
        if (!line.produtoId) continue;
        const freshProd =
          latestProducts.find((p) => p.id === line.produtoId) || line.produto;
        const spec = resolveRootProductSpec(freshProd, latestProducts);
        if (!spec) {
          setModalError({
            message: `Produto raiz não encontrado para "${line.produtoNome}".`,
            details: 'Verifique o vínculo do kit no módulo de Produtos.',
          });
          return;
        }
        const needed = line.quantidade * spec.multiplier;
        const existing = newRootUnits.get(spec.rootId);
        newRootUnits.set(spec.rootId, {
          root: spec.rootProduct,
          units: (existing?.units || 0) + needed,
        });
      }

      if (isOrderActive) {
        for (const [rootId, { root, units }] of newRootUnits.entries()) {
          const currentDbStock = Math.max(0, Number(root.estoque_atual) || 0);
          const restoredFromOld = oldRootUnits.get(rootId) || 0;
          const available = currentDbStock + restoredFromOld;
          if (units > available) {
            setModalError({
              message: `Estoque insuficiente para "${root.nome}".`,
              details: `Solicitado: ${units} un · Disponível: ${available} un`,
            });
            return;
          }
        }
      }

      if (editingOrder) {
        // ------------------------------------------------------------------
        // EDIT ORDER WITH SAFE FINANCIAL RECONCILIATION (COMPENSATING ESTORNO)
        // ------------------------------------------------------------------
        if (editingOrder.status === 'entregue') {
          const estornoEditRes = await estornarPedidoNoFinanceiro(
            editingOrder.id,
            'Reconciliação automática após edição do pedido',
            currentUser,
            { onlyEntries: true }
          );
          if (!estornoEditRes.ok) {
            if (estornoEditRes.error) setModalError(estornoEditRes.error);
            return;
          }
        }

        const stockMap = new Map<string, number>();
        for (const p of latestProducts) {
          stockMap.set(p.id, Math.max(0, Number(p.estoque_atual) || 0));
        }

        // Step 1: Restore old stock back to Root Product (if old order wasn't canceled)
        if (editingOrder.status !== 'cancelado') {
          for (const [rootId, unitsToRestore] of oldRootUnits.entries()) {
            const restored = (stockMap.get(rootId) || 0) + unitsToRestore;
            const { error: restoreErr } = await supabase
              .from('produtos')
              .update({ estoque_atual: restored })
              .eq('id', rootId);
            if (restoreErr) {
              setModalError(extractSupabaseError(restoreErr));
              return;
            }
            stockMap.set(rootId, restored);
          }
        }

        // Step 2: If previous order was fiado, subtract old valor_total from old client's saldo_devedor and clean revenda_pagamentos
        const oldIsFiado =
          editingOrder.status_pagamento === 'fiado' ||
          editingOrder.forma_pagamento === 'fiado';
        if (oldIsFiado && editingOrder.cliente_id) {
          const [oldCliRes, oldLedRes] = await Promise.all([
            supabase
              .from('clientes')
              .select('*')
              .eq('id', editingOrder.cliente_id)
              .limit(1)
              .maybeSingle(),
            supabase
              .from('revenda_pagamentos')
              .select('*')
              .eq('pedido_id', editingOrder.id)
              .eq('tipo_lancamento', 'entrega_fiado'),
          ]);

          if (oldCliRes.error) {
            setModalError(extractSupabaseError(oldCliRes.error));
            return;
          }
          if (oldLedRes.error) {
            setModalError(extractSupabaseError(oldLedRes.error));
            return;
          }

          const oldLedRows = oldLedRes.data || [];
          if (oldLedRows.length > 0) {
            const { error: delOldLedErr } = await supabase
              .from('revenda_pagamentos')
              .delete()
              .eq('pedido_id', editingOrder.id)
              .eq('tipo_lancamento', 'entrega_fiado');

            if (delOldLedErr) {
              setModalError(extractSupabaseError(delOldLedErr));
              return;
            }
          }

          const amountToReverse =
            oldLedRows.length > 0
              ? oldLedRows.reduce(
                  (acc: number, row: any) => acc + (Number(row.valor) || 0),
                  0
                )
              : editingOrder.status !== 'cancelado'
              ? Number(editingOrder.valor_total) || 0
              : 0;

          if (amountToReverse > 0) {
            const currentOldDebt = Number(oldCliRes.data?.saldo_devedor) || 0;
            const nextOldDebt = Math.max(
              0,
              Number((currentOldDebt - amountToReverse).toFixed(2))
            );
            const { error: subDebtErr } = await supabase
              .from('clientes')
              .update({ saldo_devedor: nextOldDebt })
              .eq('id', editingOrder.cliente_id);

            if (subDebtErr) {
              setModalError(extractSupabaseError(subDebtErr));
              return;
            }
          }
        }

        // Step 3: Delete old pedido_itens and insert updated items
        const { error: delItemsErr } = await supabase
          .from('pedido_itens')
          .delete()
          .eq('pedido_id', editingOrder.id);

        if (delItemsErr) {
          setModalError(extractSupabaseError(delItemsErr));
          return;
        }

        const resolvePersistedUnitCost = (line: CartLine): number => {
          if (Number(line.precoCusto) > 0) return Number(line.precoCusto);
          if (!line.produtoId) return 0;
          const freshProd = latestProducts.find((p) => p.id === line.produtoId);
          if (!freshProd) return 0;
          const explicitCost = Number(freshProd.preco_custo) || 0;
          if (explicitCost > 0) return explicitCost;
          const spec = resolveRootProductSpec(freshProd, latestProducts);
          if (spec && freshProd.tipo_produto === 'kit') {
            return (Number(spec.rootProduct.preco_custo) || 0) * spec.multiplier;
          }
          return 0;
        };

        const updatedItemsPayload = cart.map((line) => ({
          pedido_id: editingOrder.id,
          produto_id: line.produtoId,
          produto_nome: line.produtoNome,
          quantidade: line.quantidade,
          preco_unitario_venda:
            Number(String(line.precoUnitario).replace(',', '.')) || 0,
          preco_unitario_custo: resolvePersistedUnitCost(line),
        }));

        const persistedCustoTotal = Number(
          updatedItemsPayload
            .reduce(
              (sum, item) => sum + item.preco_unitario_custo * item.quantidade,
              0
            )
            .toFixed(2)
        );

        const persistedLucro = Number(
          updatedItemsPayload
            .reduce(
              (sum, item) =>
                sum +
                (item.preco_unitario_venda - item.preco_unitario_custo) * item.quantidade,
              0
            )
            .toFixed(2)
        );

        const { error: insItemsErr } = await supabase
          .from('pedido_itens')
          .insert(updatedItemsPayload);

        if (insItemsErr) {
          setModalError(extractSupabaseError(insItemsErr));
          return;
        }

        // Step 4: Update pedido record with new totals and exact columns
        const cleanScheduleDate = dataEntrega.trim() ? dataEntrega.trim().slice(0, 10) : null;
        const { error: updOrderErr } = await supabase
          .from('pedidos')
          .update({
            cliente_id: clienteId,
            cliente_nome: clienteNome,
            forma_pagamento: formaPagamento,
            status_pagamento: effectivePayStatus,
            valor_produtos: totals.valorProdutos,
            taxa_entrega: totals.delivery,
            valor_total: totals.valorTotal,
            custo_total_produtos: persistedCustoTotal,
            lucro_estimado: persistedLucro,
            data_entrega: cleanScheduleDate,
            ...(isAdmin ? { entregador_id: entregadorId || null } : {}),
            observacoes: observacoes.trim() || null,
          })
          .eq('id', editingOrder.id);

        if (updOrderErr) {
          setModalError(extractSupabaseError(updOrderErr));
          return;
        }

        // Step 5: Deduct new Root Product stock (if order is active)
        if (editingOrder.status !== 'cancelado') {
          for (const [rootId, { units }] of newRootUnits.entries()) {
            const nextStock = Math.max(0, (stockMap.get(rootId) || 0) - units);
            const { error: deductErr } = await supabase
              .from('produtos')
              .update({ estoque_atual: nextStock })
              .eq('id', rootId);

            if (deductErr) {
              setModalError(extractSupabaseError(deductErr));
              return;
            }
          }
        }

        // Step 6: If updated order is active & fiado, add new valor_total to client saldo_devedor and record revenda_pagamentos
        if (
          editingOrder.status !== 'cancelado' &&
          effectivePayStatus === 'fiado' &&
          clienteId
        ) {
          const { data: targetCli, error: targetCliErr } = await supabase
            .from('clientes')
            .select('*')
            .eq('id', clienteId)
            .limit(1)
            .maybeSingle();

          if (targetCliErr) {
            setModalError(extractSupabaseError(targetCliErr));
            return;
          }

          const { error: ledAddErr } = await supabase
            .from('revenda_pagamentos')
            .insert([
              {
                cliente_id: clienteId,
                pedido_id: editingOrder.id,
                tipo_lancamento: 'entrega_fiado',
                valor: totals.valorTotal,
                data_pagamento: dataEntrega || todayISO(),
                observacoes: `Pedido #${editingOrder.id.slice(0, 8)} em fiado`,
              },
            ]);

          if (ledAddErr) {
            setModalError(extractSupabaseError(ledAddErr));
            return;
          }

          const currentDebt = Number(targetCli?.saldo_devedor) || 0;
          const nextDebt = Number((currentDebt + totals.valorTotal).toFixed(2));
          const { error: addDebtErr } = await supabase
            .from('clientes')
            .update({
              saldo_devedor: nextDebt,
              ...(editingOrder.status === 'entregue'
                ? { data_ultima_entrega: dataEntrega || todayISO() }
                : {}),
            })
            .eq('id', clienteId);

          if (addDebtErr) {
            setModalError(extractSupabaseError(addDebtErr));
            return;
          }
        }

        // Step 7: Re-reconcile in financeiro_extrato if order is currently 'entregue'
        if (editingOrder.status === 'entregue') {
          const regRes = await concluirPedidoNoFinanceiro(
            {
              pedidoId: editingOrder.id,
              modoPagamento: effectivePayStatus === 'fiado' ? 'fiado' : 'total',
              formaPagamento,
            },
            currentUser
          );
          if (!regRes.ok) {
            if (regRes.error) setModalError(regRes.error);
            return;
          }
        }

        // Step 8: If Admin entered a NEW delivery cost (> 0) during edit, record in financeiro_extrato
        if (
          canManageOrderFinance &&
          totals.novoCustoEntrega > 0 &&
          editingOrder.status !== 'cancelado' &&
          !costAppliedRef.current
        ) {
          costAppliedRef.current = true;
          const costRes = await lancarMovimentacaoManual(
            {
              tipo: 'saida',
              conta: 'entregas',
              categoria: custoEntregaCategoria || 'Uber / Frete',
              descricao: `Custo entrega Pedido #${editingOrder.id.slice(0, 8)} - ${clienteNome}`,
              valor: Number(totals.novoCustoEntrega.toFixed(2)),
              data: dataEntrega || todayISO(),
              pedidoId: editingOrder.id,
            },
            currentUser
          );
          if (!costRes.ok) {
            costAppliedRef.current = false;
            if (costRes.error) setModalError(costRes.error);
            return;
          }
        }

        const oldDriverName = editingOrder.entregador_id
          ? drivers.find((d) => d.id === editingOrder.entregador_id)?.nome || null
          : null;
        const newDriverName = entregadorId
          ? drivers.find((d) => d.id === entregadorId)?.nome || null
          : null;

        const auditChanges = diffOrderChanges(editingOrder, originalItems, {
          cliente_nome: clienteNome,
          forma_pagamento: formaPagamento,
          status_pagamento: effectivePayStatus,
          taxa_entrega: totals.delivery,
          valor_total: totals.valorTotal,
          data_entrega: cleanScheduleDate,
          observacoes: observacoes.trim() || null,
          ...(isAdmin
            ? {
                entregador_id: entregadorId || null,
                entregador_nome_old: oldDriverName,
                entregador_nome_new: newDriverName,
              }
            : {}),
          items: cart.map((line) => ({
            produtoNome: line.produtoNome,
            quantidade: line.quantidade,
            precoUnitario: Number(String(line.precoUnitario).replace(',', '.')) || 0,
          })),
        });

        if (auditChanges.length > 0) {
          const auditRes = await recordAuditLog({
            currentUser,
            entidade: 'pedido',
            registroId: editingOrder.id,
            registroReferencia: clienteNome,
            changes: auditChanges,
          });
          if (!auditRes.ok && auditRes.error) {
            setModalError(auditRes.error);
            return;
          }
        }

        toast.success('Pedido atualizado com reconciliação financeira');
        onOrderCreated();
        onClose();
        return;
      }

      // ------------------------------------------------------------------
      // CREATE NEW ORDER (using shared helper with WhatsApp summary)
      // ------------------------------------------------------------------
      const cleanNewScheduleDate = dataEntrega.trim() ? dataEntrega.trim().slice(0, 10) : null;
      const selectedDriverName =
        isAdmin && entregadorId
          ? drivers.find((d) => d.id === entregadorId)?.nome || null
          : null;

      const createRes = await createOrderWithInventoryAndFiado({
        client: clientMode === 'cadastrado' ? selectedClient : null,
        avulsoNome: clientMode === 'avulso' ? clienteNome : undefined,
        cartItems: cart.map((line) => ({
          produtoId: line.produtoId,
          produtoNome: line.produtoNome,
          quantidade: line.quantidade,
          precoUnitario: Number(String(line.precoUnitario).replace(',', '.')) || 0,
          precoCusto: line.precoCusto,
        })),
        taxaEntrega: totals.delivery,
        custoEntregaReal: canManageOrderFinance ? totals.novoCustoEntrega : 0,
        custoEntregaCategoria,
        formaPagamento,
        statusPagamento: effectivePayStatus,
        dataEntrega: cleanNewScheduleDate,
        entregadorId: isAdmin ? entregadorId || null : null,
        entregadorNome: selectedDriverName,
        observacoes,
        currentUser,
      });

      if (!createRes.ok) {
        if (createRes.error) setModalError(createRes.error);
        return;
      }

      if (createRes.financeWarning) {
        toast.error(createRes.financeWarning);
      } else {
        toast.success('Pedido criado com sucesso');
      }
      onOrderCreated(createRes.summary);
      onClose();
    } catch (err: any) {
      setModalError(extractSupabaseError(err, 'Erro ao salvar pedido'));
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      maxWidth="xl"
      headerTone="gradient"
      icon={<ShoppingBag className="w-5 h-5" />}
      title={isEditing ? 'Editar Pedido' : 'Novo Pedido de Entrega'}
      subtitle={
        isEditing
          ? 'Atualize cliente, itens ou custos da entrega'
          : 'Selecione o cliente, produtos e condições de entrega'
      }
      footer={
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              Produtos:{' '}
              <strong className="font-mono-num text-ink">
                {formatBRL(totals.valorProdutos)}
              </strong>
              {canManageOrderFinance && (
                <>
                  {' · '}
                  Lucro est.:{' '}
                  <strong className="font-mono-num text-primary">
                    {formatBRL(totals.lucroEstimado)}
                  </strong>
                </>
              )}
            </span>
            <span className="font-mono-num text-lg font-extrabold text-ink">
              {formatBRL(totals.valorTotal)}
            </span>
          </div>

          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={onClose}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="gradient"
              size="lg"
              loading={saving}
              disabled={cart.length === 0}
              onClick={handleSubmit}
              className="flex-[2]"
            >
              {saving
                ? 'Salvando...'
                : isEditing
                ? 'Salvar Alterações'
                : 'Confirmar Pedido'}
            </Button>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5 overflow-x-hidden min-w-0">
        <SupabaseErrorAlert
          error={modalError}
          onDismiss={() => setModalError(null)}
        />

        {/* Cliente */}
        <div className="space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-muted">Cliente</label>
            <div className="inline-flex flex-wrap p-1 bg-surface-2 rounded-xl border border-border max-w-full gap-0.5">
              <button
                type="button"
                onClick={() => handleSwitchClientMode('cadastrado')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  clientMode === 'cadastrado'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Cadastrado
              </button>
              {!isEditing && (
                <button
                  type="button"
                  onClick={() => handleSwitchClientMode('novo')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1 transition-colors ${
                    clientMode === 'novo'
                      ? 'bg-surface text-primary shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Novo Cliente
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSwitchClientMode('avulso')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  clientMode === 'avulso'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Avulso
              </button>
            </div>
          </div>

          {clientMode === 'cadastrado' ? (
            <div className="space-y-2">
              {(justSavedClientName || (!isEditing && preselectedClient && selectedClient?.id === preselectedClient.id)) && selectedClient && (
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 font-medium">
                  Cliente <strong>{justSavedClientName || selectedClient.nome}</strong> selecionado · o pedido iniciará como <strong>Pendente</strong> para rota de entrega.
                </div>
              )}
              <select
                value={selectedClientId}
                onChange={(e) => handleSelectClient(e.target.value)}
                disabled={loadingData}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              >
                <option value="">Selecione um cliente...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {!isSeller && c.tipo_cliente === 'revenda' ? ' [Revenda]' : ''}
                    {c.bairro ? ` (${c.bairro})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : clientMode === 'novo' ? (
            <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-muted">
                  Telefone / WhatsApp *
                </label>
                <input
                  type="tel"
                  placeholder="(41) 99999-9999"
                  value={newCliTelefone}
                  onChange={(e) => setNewCliTelefone(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              {newCliDuplicateBlockedRevenda && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200">
                  <p className="font-bold">Telefone já cadastrado no sistema</p>
                  <p className="mt-0.5">
                    Este número pertence a uma conta gerenciada exclusivamente pelo Administrador.
                  </p>
                </div>
              )}

              {newCliDuplicate && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200 min-w-0">
                    <UserCheck className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">
                        Cliente já cadastrado: {newCliDuplicate.nome}
                      </p>
                      <p className="text-amber-800 dark:text-amber-300">
                        Este telefone já existe no sistema. Carregue-o sem duplicar.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      applySelectedClientToOrder(newCliDuplicate);
                      setJustSavedClientName(newCliDuplicate.nome);
                    }}
                    className="min-h-[36px] px-3 rounded-xl bg-amber-800 text-white text-xs font-semibold hover:bg-amber-900 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Usar Cliente
                  </button>
                </div>
              )}

              {!isSeller && (
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-surface rounded-xl border border-border">
                  <button
                    type="button"
                    onClick={() => setNewCliTipo('final')}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      newCliTipo === 'final' ? 'bg-primary text-white shadow-xs' : 'text-muted hover:text-ink'
                    }`}
                  >
                    Cliente Final
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewCliTipo('revenda');
                      setNewCliTaxaEntrega('0');
                    }}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      newCliTipo === 'revenda' ? 'bg-primary text-white shadow-xs' : 'text-muted hover:text-ink'
                    }`}
                  >
                    Cliente Revenda
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1 min-w-0">
                  <label className="block text-xs font-semibold text-muted">Nome *</label>
                  <input
                    type="text"
                    placeholder="Nome completo..."
                    value={newCliNome}
                    onChange={(e) => setNewCliNome(e.target.value)}
                    className="w-full min-w-0 min-h-[42px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                {!isSeller && newCliTipo === 'revenda' ? (
                  <div className="space-y-1 min-w-0">
                    <label className="block text-xs font-semibold text-muted">
                      Preço Revenda (R$) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      inputMode="decimal"
                      placeholder="Ex: 24,00"
                      value={newCliPrecoRevenda}
                      onChange={(e) => setNewCliPrecoRevenda(e.target.value)}
                      className="w-full min-w-0 min-h-[42px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <div className="space-y-1 min-w-0">
                    <label className="block text-xs font-semibold text-muted">
                      Taxa Entrega Padrão (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={newCliTaxaEntrega}
                      onChange={(e) => setNewCliTaxaEntrega(e.target.value)}
                      className="w-full min-w-0 min-h-[42px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  placeholder="Endereço (rua, número...)"
                  value={newCliEndereco}
                  onChange={(e) => setNewCliEndereco(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 py-2 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                />
                <input
                  type="text"
                  placeholder="Bairro"
                  value={newCliBairro}
                  onChange={(e) => setNewCliBairro(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 py-2 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                />
              </div>

              <input
                type="text"
                placeholder="Observações do cliente (opcional)..."
                value={newCliObs}
                onChange={(e) => setNewCliObs(e.target.value)}
                className="w-full min-h-[40px] px-3.5 py-2 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
              />

              <Button
                type="button"
                variant="gradient"
                loading={newCliSaving}
                disabled={newCliDuplicateBlockedRevenda}
                onClick={handleSaveInlineClient}
                className="w-full"
              >
                {newCliSaving ? 'Salvando Cliente...' : 'Salvar Cliente'}
              </Button>
            </div>
          ) : (
            <input
              type="text"
              placeholder="Nome do cliente avulso..."
              value={avulsoNome}
              onChange={(e) => setAvulsoNome(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          )}

          {isReseller && selectedClient && (
            <p className="text-xs text-primary font-semibold">
              Cliente Revenda: preço padrão de{' '}
              <strong className="font-mono-num">
                {formatBRL(selectedClient.preco_padrao_revenda)}/un
              </strong>{' '}
              aplicado aos itens.
            </p>
          )}
        </div>

        {/* Produtos */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-muted">Adicionar Produtos</label>
            <span className="text-xs text-muted tabular-nums">
              {cart.reduce((s, l) => s + l.quantidade, 0)} item(ns)
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Filtrar produtos e kits ativos..."
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
            {filteredProducts.map((p) => {
              const inCart = cart.find((l) => l.produtoId === p.id);
              const remaining = getRemainingAvailableForProduct(p);
              const isKit = p.tipo_produto === 'kit';
              const qtyPerKit = Math.max(1, Number(p.quantidade_por_kit) || 1);
              const unitPrice = getDefaultSalePriceForClient(p, selectedClient);
              const outOfStock = remaining <= 0;

              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProduct(p)}
                  className={`min-h-[58px] p-3 rounded-2xl border text-left transition-colors flex items-center justify-between gap-2 ${
                    outOfStock
                      ? 'border-border bg-surface-2 opacity-50 cursor-not-allowed'
                      : inCart
                      ? 'border-primary bg-primary-soft cursor-pointer'
                      : 'border-border bg-surface hover:bg-surface-2 cursor-pointer'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">{p.nome}</p>
                    <p className="text-xs text-muted truncate tabular-nums">
                      {isKit ? `Kit ${qtyPerKit} un` : p.variacao || 'Raiz'} · Restam {remaining}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono-num text-sm font-bold text-primary">
                      {formatBRL(unitPrice)}
                    </p>
                    {inCart && (
                      <p className="text-[11px] font-bold text-ink tabular-nums">
                        {inCart.quantidade}x
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
            {!loadingData && filteredProducts.length === 0 && (
              <p className="col-span-full text-xs text-muted py-4 text-center">
                Nenhum produto ativo disponível.
              </p>
            )}
          </div>

          {/* Selected Cart Lines (with editable unit price and quantity) */}
          {cart.length > 0 && (
            <div className="border border-border rounded-2xl divide-y divide-border bg-surface-2/60 overflow-hidden">
              {cart.map((line) => {
                const unitPrice =
                  Number(String(line.precoUnitario).replace(',', '.')) || 0;
                const canAddMore = line.produto
                  ? getRemainingAvailableForProduct(line.produto) > 0
                  : true;

                return (
                  <div
                    key={line.lineKey}
                    className="px-3.5 py-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-ink truncate">
                        {line.produtoNome}
                      </p>
                      <button
                        type="button"
                        onClick={() => removeLine(line.lineKey)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                        aria-label={`Remover ${line.produtoNome}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted">Preço un:</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          value={line.precoUnitario}
                          onChange={(e) =>
                            updateLinePrice(line.lineKey, e.target.value)
                          }
                          aria-label={`Preço unitário de ${line.produtoNome}`}
                          className="w-24 min-h-[38px] px-2.5 py-1 bg-surface border border-border rounded-xl text-xs font-mono-num text-ink outline-none focus:border-primary"
                        />
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateQty(line.lineKey, -1)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-surface border border-border text-ink hover:bg-surface-2 cursor-pointer"
                          aria-label="Diminuir quantidade"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono-num min-w-[26px] text-center text-sm font-bold">
                          {line.quantidade}
                        </span>
                        <button
                          type="button"
                          disabled={!canAddMore}
                          onClick={() => updateQty(line.lineKey, 1)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-surface border border-border text-ink hover:bg-surface-2 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          aria-label="Aumentar quantidade"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono-num text-xs font-bold text-ink min-w-[72px] text-right">
                          {formatBRL(unitPrice * line.quantidade)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Delivery fee & optional scheduling */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 min-w-0">
            <label className="block text-xs font-semibold text-muted">
              Taxa de Entrega (R$)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              value={taxaEntrega}
              onChange={(e) => setTaxaEntrega(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-muted leading-snug">
                Data de agendamento (opcional — deixe em branco para entrar na fila imediata do dia)
              </label>
              {dataEntrega && (
                <button
                  type="button"
                  onClick={() => setDataEntrega('')}
                  className="text-[11px] font-semibold text-primary hover:underline shrink-0 cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>
            <input
              type="date"
              value={dataEntrega}
              onChange={(e) => setDataEntrega(e.target.value)}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        {/* Driver Assignment (Admin only) */}
        {isAdmin && (
          <div className="space-y-1.5 min-w-0">
            <label className="block text-xs font-semibold text-muted">
              Entregador Responsável
            </label>
            <select
              value={entregadorId}
              onChange={(e) => setEntregadorId(e.target.value)}
              className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-medium text-ink outline-none focus:border-primary cursor-pointer"
            >
              <option value="">Todos / Eu mesmo</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Custo real da entrega — EXCLUSIVO para Administrador / Financeiro autorizado */}
        {canManageOrderFinance && (
          <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink">
                  Custo Real da Entrega (Conta Entregas)
                </p>
                <p className="text-[11px] text-muted">
                  Visível apenas para gestão financeira. Nunca exposto ao vendedor ou entregador.
                </p>
              </div>
              <span
                className={`font-mono-num text-xs font-bold px-2.5 py-1 rounded-xl border shrink-0 ${
                  totals.resultadoEntregaPreview >= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                }`}
              >
                Resultado: {formatBRL(totals.resultadoEntregaPreview)}
              </span>
            </div>

            {isEditing && totals.custoRegistrado > 0 && (
              <div className="p-3 rounded-xl bg-surface border border-border space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted">Custo já registrado neste pedido:</span>
                  <strong className="font-mono-num text-rose-600 dark:text-rose-400">
                    {formatBRL(totals.custoRegistrado)}
                  </strong>
                </div>

                {orderCostMovements.filter((m) => !m.eh_estorno).length > 0 && (
                  <ul className="space-y-1.5 pt-1 border-t border-border">
                    {orderCostMovements
                      .filter((m) => !m.eh_estorno)
                      .map((mov) => (
                        <li key={mov.id} className="text-[11px] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-ink">
                              {mov.categoria || 'Entrega'} · {mov.descricao}
                              {mov.ja_estornado && (
                                <span className="ml-1.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                  [ESTORNADO]
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono-num font-semibold text-ink">
                                {formatBRL(mov.valor)}
                              </span>
                              {!mov.ja_estornado && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReversingCostId(mov.id);
                                    setReverseReason('');
                                  }}
                                  className="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-semibold inline-flex items-center gap-1 hover:brightness-95 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Estornar
                                </button>
                              )}
                            </div>
                          </div>

                          {reversingCostId === mov.id && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <input
                                type="text"
                                placeholder="Motivo do estorno..."
                                value={reverseReason}
                                onChange={(e) => setReverseReason(e.target.value)}
                                className="flex-1 min-w-[140px] min-h-[34px] px-2.5 bg-surface-2 border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                              />
                              <button
                                type="button"
                                disabled={reversingCost}
                                onClick={() => handleReverseOrderCost(mov)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-danger text-white font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {reversingCost ? '...' : 'Confirmar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setReversingCostId(null)}
                                className="min-h-[34px] px-2 rounded-lg border border-border text-muted cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
                  {isEditing && totals.custoRegistrado > 0
                    ? 'Adicionar custo extra (R$)'
                    : 'Custo real da entrega (R$)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={custoEntregaReal}
                  onChange={(e) => setCustoEntregaReal(e.target.value)}
                  className="w-full min-w-0 min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
                  Categoria do custo
                </label>
                <select
                  value={custoEntregaCategoria}
                  onChange={(e) => setCustoEntregaCategoria(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-xs font-medium text-ink outline-none focus:border-primary"
                >
                  <option value="Uber / Frete">Uber / Frete</option>
                  <option value="Motoboy">Motoboy</option>
                  <option value="Combustível">Combustível</option>
                  <option value="Manutenção">Manutenção</option>
                  <option value="Outros">Outros</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Forma de Pagamento */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-muted">Forma de Pagamento</label>
          <div className={`grid gap-2 ${isSeller ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}>
            {(
              [
                { id: 'pix', label: 'PIX', resellerOnly: false },
                { id: 'dinheiro', label: 'Dinheiro', resellerOnly: false },
                { id: 'cartao', label: 'Cartão', resellerOnly: false },
                { id: 'fiado', label: 'Fiado (Revenda)', resellerOnly: true },
              ] as const
            )
              .filter((pm) => !(isSeller && pm.resellerOnly))
              .map((pm) => {
                const disabled = pm.resellerOnly && !isReseller;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setFormaPagamento(pm.id);
                      setStatusPagamento(pm.id === 'fiado' ? 'fiado' : 'pago');
                    }}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                      disabled
                        ? 'bg-surface-2 text-muted border-border opacity-45 cursor-not-allowed'
                        : formaPagamento === pm.id
                        ? 'bg-primary text-white border-primary shadow-sm cursor-pointer'
                        : 'bg-surface text-muted border-border hover:text-ink hover:bg-surface-2 cursor-pointer'
                    }`}
                  >
                    {pm.label}
                  </button>
                );
              })}
          </div>
        </div>

        {/* Status de Pagamento (Pago vs Fiado) */}
        {isReseller && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Status do Pagamento
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-surface-2 rounded-xl border border-border">
              <button
                type="button"
                onClick={() => {
                  setStatusPagamento('pago');
                  if (formaPagamento === 'fiado') setFormaPagamento('pix');
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  statusPagamento === 'pago' ? 'bg-surface text-ink shadow-xs' : 'text-muted'
                }`}
              >
                Pago
              </button>
              <button
                type="button"
                onClick={() => setStatusPagamento('fiado')}
                className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  statusPagamento === 'fiado' ? 'bg-surface text-ink shadow-xs' : 'text-muted'
                }`}
              >
                Fiado (A Prazo)
              </button>
            </div>
            {statusPagamento === 'fiado' && (
              <p className="text-xs text-muted">
                O valor total será somado ao Saldo Devedor deste revendedor na carteira.
              </p>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-muted">Observações</label>
          <input
            type="text"
            placeholder="Troco, horário de entrega..."
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
          />
        </div>
      </form>
    </ModalShell>
  );
};
