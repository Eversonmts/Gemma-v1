import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit2,
  ImagePlus,
  Package,
  PackagePlus,
  Percent,
  Plus,
  Power,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { emitSessionExpired, isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';
import { formatBRL, getProductAvailableStock } from '../lib/format';
import {
  ProductSaleAudience,
  ProductType,
  Produto,
  ProdutoVariacao,
  UsuarioEquipe,
} from '../types/gema';
import { normalizeProductAudience, uploadStoreImage } from '../lib/storefrontApi';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  fetchTodasVariacoes,
  fetchVariacoesByProduto,
  gerarProximoCodigoSku,
  QUICK_SIZE_CHIPS,
  salvarVariacoesProduto,
  validateVariacoesDraft,
  VariacaoDraftInput,
} from '../lib/variacoesApi';
import {
  buildVariacoesForLabels,
  EtiquetasPrintModal,
} from '../components/EtiquetasPrintModal';
import {
  DiscountRuleType,
  getProductPromoBadgeLabel,
  normalizeRegrasDesconto,
  QuantityDiscountMode,
  RegraDesconto,
} from '../lib/promoDiscounts';
import {
  canViewProductCost,
  canViewProfit,
} from '../lib/permissions';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { Button } from '../components/ui/Button';
import { FullScreenDetailOverlay } from '../components/ui/FullScreenDetailOverlay';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

export type ProductTabFilter = 'todos' | 'unitarios' | 'kits' | 'estoque';

interface ProductsViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  requestedTab?: { tab: ProductTabFilter; key: number } | null;
  openCreateRequest?: number;
  onCreateRequestHandled?: () => void;
  onProductsChanged: () => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  refreshTrigger,
  currentUser = null,
  requestedTab = null,
  openCreateRequest = 0,
  onCreateRequestHandled,
  onProductsChanged,
}) => {
  const { empresaId } = useEmpresaAtiva();
  const isAdmin = currentUser?.perfil === 'admin';
  const canSeeCost = canViewProductCost(currentUser);
  const canSeeProfit = canViewProfit(currentUser);
  const canEditProducts =
    isAdmin || Boolean(currentUser?.editar_produtos_estoque || currentUser?.gerenciar_produtos);
  const [products, setProducts] = useState<Produto[]>([]);
  const [variacoesByProduct, setVariacoesByProduct] = useState<Record<string, ProdutoVariacao[]>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<ProductTabFilter>('todos');
  const [quickStockId, setQuickStockId] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Etiquetas modal
  const [labelTarget, setLabelTarget] = useState<{
    productName: string;
    basePrice: number;
    variations: ProdutoVariacao[];
  } | null>(null);

  // Modal / full-screen detail state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [detailProduct, setDetailProduct] = useState<Produto | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Produto | null>(null);
  const [tipoProduto, setTipoProduto] = useState<ProductType>('raiz');
  const [produtoRaizId, setProdutoRaizId] = useState('');
  const [quantidadePorKit, setQuantidadePorKit] = useState('1');
  const [nome, setNome] = useState('');
  const [codigoCurto, setCodigoCurto] = useState('');
  const [variacao, setVariacao] = useState('');
  const [precoCusto, setPrecoCusto] = useState('');
  const [precoVenda, setPrecoVenda] = useState('');
  const [estoqueAtual, setEstoqueAtual] = useState('0');
  const [ativo, setAtivo] = useState(true);
  const [exibirLojaVirtual, setExibirLojaVirtual] = useState(true);
  const [tipoVenda, setTipoVenda] = useState<ProductSaleAudience>('ambos');
  const [imagemUrl, setImagemUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [previewImgError, setPreviewImgError] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  // Grade de Variações state (desligado por padrão)
  const [usaGrade, setUsaGrade] = useState(false);
  const [draftVariacoes, setDraftVariacoes] = useState<Array<VariacaoDraftInput & { localKey: string }>>([]);
  const [removedVariacaoIds, setRemovedVariacaoIds] = useState<string[]>([]);
  const [loadingVariacoes, setLoadingVariacoes] = useState(false);
  const [generatingSkuKey, setGeneratingSkuKey] = useState<string | null>(null);
  const [activeSizeChipKey, setActiveSizeChipKey] = useState<string | null>(null);

  // Promoções e Descontos Automáticos
  const [precoPromocional, setPrecoPromocional] = useState('');
  const [descontoPercentual, setDescontoPercentual] = useState('');
  const [regrasDesconto, setRegrasDesconto] = useState<RegraDesconto[]>([]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const selectCols = canSeeCost || canSeeProfit
        ? '*'
        : 'id, created_at, nome, codigo_curto, variacao, preco_venda, estoque_atual, ativo, tipo_produto, produto_raiz_id, quantidade_por_kit, exibir_loja_virtual, tipo_venda, imagem_url, usa_grade, empresa_id, preco_promocional, desconto_percentual, regras_desconto';
      let query = supabase
        .from('produtos')
        .select(selectCols)
        .order('nome', { ascending: true });
      if (empresaId) {
        query = query.eq('empresa_id', empresaId);
      }
      const res = await query;
      let data: unknown = res.data;
      let error: any = res.error;

      if (
        error &&
        selectCols !== '*' &&
        (String(error.code) === '42703' || String(error.message || '').toLowerCase().includes('column'))
      ) {
        let retryQuery = supabase
          .from('produtos')
          .select('id, created_at, nome, variacao, preco_venda, estoque_atual, ativo, tipo_produto, produto_raiz_id, quantidade_por_kit')
          .order('nome', { ascending: true });
        if (empresaId) {
          retryQuery = retryQuery.eq('empresa_id', empresaId);
        }
        const retry = await retryQuery;
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        if (isJwtExpiredError(error)) {
          emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        }
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      setProducts((data || []) as unknown as Produto[]);

      // Carrega variações para busca por SKU/código e impressão rápida de etiquetas
      const vRes = await fetchTodasVariacoes(empresaId);
      if (!vRes.error && vRes.data) {
        const map: Record<string, ProdutoVariacao[]> = {};
        for (const v of vRes.data) {
          if (!v.produto_id) continue;
          if (!map[v.produto_id]) map[v.produto_id] = [];
          map[v.produto_id].push(v);
        }
        setVariacoesByProduct(map);
      }
    } catch (err: any) {
      if (isJwtExpiredError(err)) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
      }
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar produtos'));
    } finally {
      setLoading(false);
    }
  }, [canSeeCost, canSeeProfit, empresaId]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts, refreshTrigger]);

  const rootProducts = useMemo(
    () => products.filter((p) => (p.tipo_produto || 'raiz') === 'raiz'),
    [products]
  );

  useEffect(() => {
    if (!requestedTab) return;
    if (requestedTab.tab === 'estoque' && !canEditProducts) {
      setFilterMode('todos');
      return;
    }
    setFilterMode(requestedTab.tab);
  }, [requestedTab?.key, requestedTab?.tab, canEditProducts]);

  const openCreate = useCallback(() => {
    setEditing(null);
    setTipoProduto('raiz');
    setProdutoRaizId(rootProducts[0]?.id || '');
    setQuantidadePorKit('1');
    setNome('');
    setCodigoCurto('');
    setVariacao('');
    setPrecoCusto('');
    setPrecoVenda('');
    setEstoqueAtual('0');
    setAtivo(true);
    setExibirLojaVirtual(true);
    setTipoVenda('ambos');
    setImagemUrl('');
    setPreviewImgError(false);
    setUsaGrade(false);
    setDraftVariacoes([]);
    setRemovedVariacaoIds([]);
    setActiveSizeChipKey(null);
    setPrecoPromocional('');
    setDescontoPercentual('');
    setRegrasDesconto([]);
    setModalError(null);
    setIsModalOpen(true);
  }, [rootProducts]);

  useEffect(() => {
    if (!openCreateRequest || !canEditProducts) return;
    openCreate();
    onCreateRequestHandled?.();
  }, [openCreateRequest, canEditProducts, openCreate, onCreateRequestHandled]);

  const openEdit = (p: Produto) => {
    const isKit = p.tipo_produto === 'kit';
    setEditing(p);
    setTipoProduto(isKit ? 'kit' : 'raiz');
    setProdutoRaizId(p.produto_raiz_id || rootProducts.find((r) => r.id !== p.id)?.id || '');
    setQuantidadePorKit(String(p.quantidade_por_kit ?? 1));
    setNome(p.nome);
    setCodigoCurto(p.codigo_curto || '');
    setVariacao(p.variacao || '');
    setPrecoCusto(String(p.preco_custo ?? 0));
    setPrecoVenda(String(p.preco_venda ?? 0));
    setEstoqueAtual(String(p.estoque_atual ?? 0));
    setAtivo(p.ativo !== false);
    setExibirLojaVirtual(p.exibir_loja_virtual !== false);
    setTipoVenda(normalizeProductAudience(p.tipo_venda));
    setImagemUrl(p.imagem_url || '');
    setPreviewImgError(false);
    setUsaGrade(Boolean(p.usa_grade));
    setRemovedVariacaoIds([]);
    setActiveSizeChipKey(null);
    setPrecoPromocional(
      p.preco_promocional != null && Number(p.preco_promocional) > 0
        ? String(p.preco_promocional)
        : ''
    );
    setDescontoPercentual(
      p.desconto_percentual != null && Number(p.desconto_percentual) > 0
        ? String(p.desconto_percentual)
        : ''
    );
    setRegrasDesconto(normalizeRegrasDesconto(p.regras_desconto));
    setModalError(null);

    const cached = variacoesByProduct[p.id] || [];
    setDraftVariacoes(
      cached.map((v, idx) => ({
        localKey: v.id || `var-${idx}-${Date.now()}`,
        id: v.id,
        codigo_sku: v.codigo_sku || '',
        codigo_barras: v.codigo_barras || '',
        tamanho: v.tamanho || '',
        cor: v.cor || '',
        estoque_qtd: Math.max(0, Number(v.estoque_qtd) || 0),
        preco_override:
          v.preco_override !== null && v.preco_override !== undefined
            ? Number(v.preco_override)
            : null,
        foto_url: v.foto_url || '',
      }))
    );

    if (p.usa_grade || cached.length > 0) {
      setLoadingVariacoes(true);
      void fetchVariacoesByProduto(p.id).then((res) => {
        if (!res.error && res.data.length > 0) {
          setUsaGrade(true);
          setDraftVariacoes(
            res.data.map((v, idx) => ({
              localKey: v.id || `var-${idx}-${Date.now()}`,
              id: v.id,
              codigo_sku: v.codigo_sku || '',
              codigo_barras: v.codigo_barras || '',
              tamanho: v.tamanho || '',
              cor: v.cor || '',
              estoque_qtd: Math.max(0, Number(v.estoque_qtd) || 0),
              preco_override:
                v.preco_override !== null && v.preco_override !== undefined
                  ? Number(v.preco_override)
                  : null,
              foto_url: v.foto_url || '',
            }))
          );
        }
        setLoadingVariacoes(false);
      });
    }

    setIsModalOpen(true);
  };

  const addDraftVariacao = async (autoSku = false) => {
    const localKey = `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let codigoSku = '';
    if (autoSku) {
      setGeneratingSkuKey('new');
      const res = await gerarProximoCodigoSku(
        empresaId,
        'V',
        draftVariacoes.map((d) => d.codigo_sku)
      );
      codigoSku = res.codigo;
      setGeneratingSkuKey(null);
    }
    setDraftVariacoes((prev) => [
      ...prev,
      {
        localKey,
        codigo_sku: codigoSku,
        codigo_barras: '',
        tamanho: '',
        cor: '',
        estoque_qtd: 0,
        preco_override: null,
        foto_url: '',
      },
    ]);
    setActiveSizeChipKey(localKey);
  };

  const handleGenerateSkuForRow = async (localKey: string) => {
    setGeneratingSkuKey(localKey);
    try {
      const otherSkus = draftVariacoes
        .filter((d) => d.localKey !== localKey)
        .map((d) => d.codigo_sku);
      const res = await gerarProximoCodigoSku(empresaId, 'V', otherSkus);
      setDraftVariacoes((prev) =>
        prev.map((d) =>
          d.localKey === localKey ? { ...d, codigo_sku: res.codigo } : d
        )
      );
      toast.success(`Código ${res.codigo} gerado!`);
    } finally {
      setGeneratingSkuKey(null);
    }
  };

  const updateDraftVariacao = (
    localKey: string,
    patch: Partial<VariacaoDraftInput>
  ) => {
    setDraftVariacoes((prev) =>
      prev.map((d) => (d.localKey === localKey ? { ...d, ...patch } : d))
    );
  };

  const removeDraftVariacao = (localKey: string) => {
    const target = draftVariacoes.find((d) => d.localKey === localKey);
    if (target?.id) {
      setRemovedVariacaoIds((prev) => [...prev, target.id!]);
    }
    setDraftVariacoes((prev) => prev.filter((d) => d.localKey !== localKey));
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingImage(true);
    try {
      const res = await uploadStoreImage(file, 'produtos', {
        maxWidth: 800,
        quality: 0.84,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error?.message || 'Não foi possível enviar a foto do produto.');
        return;
      }
      setImagemUrl(res.data.url);
      setPreviewImgError(false);
      toast.success(
        res.data.storageUsed
          ? 'Foto enviada! Clique em Salvar Produto.'
          : 'Foto carregada! Clique em Salvar Produto.'
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sale = Number(String(precoVenda).replace(',', '.'));
    const cost = Number(String(precoCusto).replace(',', '.')) || 0;
    const stock = parseInt(estoqueAtual, 10) || 0;
    const kitQty = parseInt(quantidadePorKit, 10) || 0;

    if (!nome.trim()) {
      toast.error('Informe o nome do produto');
      return;
    }
    if (Number.isNaN(sale) || sale < 0) {
      toast.error('Informe um preço de venda válido');
      return;
    }
    if (tipoProduto === 'kit') {
      if (!produtoRaizId) {
        toast.error('Selecione o Produto Raiz vinculado a este kit');
        return;
      }
      if (kitQty <= 0) {
        toast.error('A quantidade por kit deve ser maior que zero');
        return;
      }
    }

    if (usaGrade && tipoProduto === 'raiz') {
      if (draftVariacoes.length === 0) {
        toast.error('Adicione pelo menos uma variação ou desligue o modo Grade.');
        return;
      }
      const varError = validateVariacoesDraft(draftVariacoes);
      if (varError) {
        toast.error(varError);
        return;
      }
    }

    setSaving(true);
    setModalError(null);
    try {
      const gradeTotalStock = usaGrade && tipoProduto === 'raiz'
        ? draftVariacoes.reduce((sum, v) => sum + Math.max(0, Math.floor(Number(v.estoque_qtd) || 0)), 0)
        : Math.max(0, stock);

      const cleanPromoPrice = precoPromocional.trim()
        ? Math.max(0, Number(precoPromocional.replace(',', '.')) || 0)
        : null;
      const cleanDiscountPct = descontoPercentual.trim()
        ? Math.min(100, Math.max(0, Number(descontoPercentual.replace(',', '.')) || 0))
        : null;
      const cleanRegras = regrasDesconto
        .filter((r) => Number(r.valor) > 0)
        .map((r) => ({
          id: r.id,
          tipo: r.tipo,
          qtd_minima: r.tipo === 'segunda_peca' ? 2 : Math.max(2, Math.floor(Number(r.qtd_minima) || 2)),
          modo_desconto: r.tipo === 'segunda_peca' ? 'percentual' : r.modo_desconto,
          valor: Math.max(0, Number(r.valor) || 0),
          ativo: r.ativo !== false,
        }));

      const payload: Record<string, any> = {
        nome: nome.trim(),
        codigo_curto: codigoCurto.trim().toUpperCase() || null,
        variacao: variacao.trim() || null,
        preco_venda: sale,
        estoque_atual: tipoProduto === 'raiz' ? gradeTotalStock : 0,
        ativo,
        tipo_produto: tipoProduto,
        produto_raiz_id: tipoProduto === 'kit' ? produtoRaizId : null,
        quantidade_por_kit: tipoProduto === 'kit' ? kitQty : 1,
        usa_grade: tipoProduto === 'raiz' ? usaGrade : false,
        preco_promocional: cleanPromoPrice && cleanPromoPrice > 0 ? cleanPromoPrice : null,
        desconto_percentual: cleanDiscountPct && cleanDiscountPct > 0 ? cleanDiscountPct : null,
        regras_desconto: cleanRegras.length > 0 ? cleanRegras : [],
        ...(empresaId ? { empresa_id: empresaId } : {}),
        ...(isAdmin
          ? {
              exibir_loja_virtual: exibirLojaVirtual,
              tipo_venda: tipoVenda,
            }
          : {}),
        imagem_url: imagemUrl.trim() || null,
      };
      if (canSeeCost) {
        payload.preco_custo = cost;
      } else if (!editing) {
        payload.preco_custo = 0;
      }

      const isMissingStoreCols = (err: any) => {
        const msg = String(err?.message || '').toLowerCase();
        return (
          String(err?.code) === '42703' ||
          String(err?.code) === 'PGRST204' ||
          msg.includes('exibir_loja_virtual') ||
          msg.includes('tipo_venda') ||
          msg.includes('imagem_url') ||
          msg.includes('usa_grade') ||
          msg.includes('codigo_curto') ||
          msg.includes('empresa_id') ||
          msg.includes('preco_promocional') ||
          msg.includes('desconto_percentual') ||
          msg.includes('regras_desconto')
        );
      };

      const stripMissingCols = (err: any) => {
        const msg = String(err?.message || '').toLowerCase();
        const optionalCols = [
          'imagem_url',
          'exibir_loja_virtual',
          'tipo_venda',
          'usa_grade',
          'codigo_curto',
          'empresa_id',
          'preco_promocional',
          'desconto_percentual',
          'regras_desconto',
        ];
        let matchedAny = false;
        for (const col of optionalCols) {
          if (msg.includes(col)) {
            delete payload[col];
            matchedAny = true;
          }
        }
        if (!matchedAny) {
          for (const col of optionalCols) {
            delete payload[col];
          }
        }
      };

      let savedProdutoId = editing?.id || '';

      if (editing) {
        let { error } = await supabase.from('produtos').update(payload).eq('id', editing.id);
        if (error && isMissingStoreCols(error)) {
          stripMissingCols(error);
          const retry = await supabase.from('produtos').update(payload).eq('id', editing.id);
          error = retry.error;
        }
        if (error && isMissingStoreCols(error)) {
          delete payload.exibir_loja_virtual;
          delete payload.tipo_venda;
          delete payload.imagem_url;
          delete payload.usa_grade;
          delete payload.empresa_id;
          const retry2 = await supabase.from('produtos').update(payload).eq('id', editing.id);
          error = retry2.error;
        }
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        savedProdutoId = editing.id;
      } else {
        let { data: createdRow, error } = await supabase
          .from('produtos')
          .insert([payload])
          .select('id')
          .single();
        if (error && isMissingStoreCols(error)) {
          stripMissingCols(error);
          const retry = await supabase.from('produtos').insert([payload]).select('id').single();
          createdRow = retry.data;
          error = retry.error;
        }
        if (error && isMissingStoreCols(error)) {
          delete payload.exibir_loja_virtual;
          delete payload.tipo_venda;
          delete payload.imagem_url;
          delete payload.usa_grade;
          delete payload.empresa_id;
          const retry2 = await supabase.from('produtos').insert([payload]).select('id').single();
          createdRow = retry2.data;
          error = retry2.error;
        }
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        savedProdutoId = createdRow?.id || '';
      }

      if (usaGrade && tipoProduto === 'raiz' && savedProdutoId) {
        const varSave = await salvarVariacoesProduto({
          produtoId: savedProdutoId,
          empresaId,
          rows: draftVariacoes,
          removedIds: removedVariacaoIds,
        });
        if (!varSave.ok) {
          const parsed = extractSupabaseError(
            varSave.error,
            'Produto salvo, mas houve erro ao salvar variações.'
          );
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
      }

      toast.success(editing ? 'Produto atualizado' : 'Produto cadastrado');
      setIsModalOpen(false);
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar produto');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const adjustStock = async (p: Produto, delta: number) => {
    const target =
      p.tipo_produto === 'kit' && p.produto_raiz_id
        ? products.find((r) => r.id === p.produto_raiz_id)
        : p;
    if (!target) return;

    const nextStock = Math.max(0, (Number(target.estoque_atual) || 0) + delta);
    try {
      const { error } = await supabase
        .from('produtos')
        .update({ estoque_atual: nextStock })
        .eq('id', target.id);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao ajustar estoque'));
    }
  };

  const toggleProductActive = async (p: Produto) => {
    const nextActive = p.ativo === false;
    try {
      const { error } = await supabase
        .from('produtos')
        .update({ ativo: nextActive })
        .eq('id', p.id);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      toast.success(nextActive ? `${p.nome} ativado` : `${p.nome} desativado`);
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao atualizar status do produto'));
    }
  };

  const handleDelete = async (p: Produto) => {
    const linkedKits = products.filter(
      (item) => item.tipo_produto === 'kit' && item.produto_raiz_id === p.id
    );
    if (linkedKits.length > 0) {
      toast.error('Remova ou desvincule os kits deste Produto Raiz antes de excluí-lo');
      return;
    }

    try {
      const { error } = await supabase.from('produtos').delete().eq('id', p.id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }
      toast.success('Produto removido');
      setIsModalOpen(false);
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir produto'));
    }
  };

  const counts = useMemo(() => {
    let unitarios = 0;
    let kits = 0;
    for (const p of products) {
      if (!isAdmin && (p.ativo === false || p.tipo_venda === 'revenda')) continue;
      if (p.tipo_produto === 'kit') kits += 1;
      else unitarios += 1;
    }
    return { todos: unitarios + kits, unitarios, kits };
  }, [products, isAdmin]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!isAdmin && (p.ativo === false || p.tipo_venda === 'revenda')) return false;
      const isKit = p.tipo_produto === 'kit';
      if (filterMode === 'unitarios' && isKit) return false;
      if (filterMode === 'kits' && !isKit) return false;
      if (!q) return true;
      const prodVars = variacoesByProduct[p.id] || [];
      const matchesVar = prodVars.some(
        (v) =>
          (v.codigo_sku || '').toLowerCase().includes(q) ||
          (v.codigo_barras || '').toLowerCase().includes(q) ||
          (v.tamanho || '').toLowerCase().includes(q) ||
          (v.cor || '').toLowerCase().includes(q)
      );
      return (
        p.nome.toLowerCase().includes(q) ||
        (p.codigo_curto || '').toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q) ||
        matchesVar
      );
    });
    if (filterMode === 'estoque') {
      return [...list].sort((a, b) => {
        const aStock = getProductAvailableStock(a, products);
        const bStock = getProductAvailableStock(b, products);
        if (aStock !== bStock) return aStock - bStock;
        return a.nome.localeCompare(b.nome);
      });
    }
    return list;
  }, [products, search, filterMode, isAdmin, variacoesByProduct]);

  const previewVirtualStock = useMemo(() => {
    if (tipoProduto !== 'kit' || !produtoRaizId) return null;
    const root = products.find((p) => p.id === produtoRaizId);
    if (!root) return null;
    const qty = Math.max(1, parseInt(quantidadePorKit, 10) || 1);
    return {
      rootName: root.nome,
      rootStock: Math.max(0, Number(root.estoque_atual) || 0),
      availableKits: Math.floor(Math.max(0, Number(root.estoque_atual) || 0) / qty),
    };
  }, [tipoProduto, produtoRaizId, quantidadePorKit, products]);

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-2.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
            {isAdmin ? 'Produtos' : 'Catálogo'}
          </h1>
          <span className="text-xs font-mono-num font-semibold text-muted shrink-0">
            {filtered.length}
          </span>
        </div>
      </div>

      {/* Submenus superiores diretos de Produtos */}
      <nav
        aria-label="Submenus de Produtos"
        className="flex items-center gap-1 border-b border-border overflow-x-auto no-scrollbar"
      >
        <button
          type="button"
          onClick={() => setFilterMode('todos')}
          className={`px-3 py-2 border-b-2 -mb-px text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
            filterMode !== 'estoque'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          Lista de produtos ({counts.todos})
        </button>

        {canEditProducts && (
          <button
            type="button"
            onClick={() => setFilterMode('estoque')}
            className={`px-3 py-2 border-b-2 -mb-px text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
              filterMode === 'estoque'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Controle de estoque
          </button>
        )}

        {canEditProducts && (
          <button
            type="button"
            onClick={openCreate}
            className="ml-auto my-1 h-7 px-3 rounded-lg bg-primary text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Criar produto</span>
          </button>
        )}
      </nav>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Busca + Filtros de tipo */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0">
        {filterMode !== 'estoque' && (
          <div className="flex items-center gap-1 overflow-x-auto shrink-0">
            {(
              [
                { id: 'todos', label: `Todos (${counts.todos})` },
                { id: 'unitarios', label: `Unitários (${counts.unitarios})` },
                { id: 'kits', label: `Kits (${counts.kits})` },
              ] as ReadonlyArray<{ id: ProductTabFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`h-8 px-2.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                  filterMode === tab.id
                    ? 'bg-primary-soft text-primary border-primary/40'
                    : 'bg-surface text-muted border-border hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto, kit, SKU ou variação..."
            className="w-full min-w-0 h-9 pl-8 pr-3 bg-surface border border-border rounded-lg text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Ultra-Compact Product Rows (~64px per item) */}
      {loading ? (
        <div className="space-y-1.5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <SkeletonBlock key={i} className="h-[62px] w-full rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Package className="w-5 h-5" />}
          title="Nenhum produto encontrado"
          description={
            canEditProducts
              ? 'Toque em "Novo Produto" para cadastrar.'
              : 'Nenhum produto correspondente.'
          }
        />
      ) : (
        <div className="pb-16">
          {filtered.map((p) => {
            const isKit = p.tipo_produto === 'kit' && Boolean(p.produto_raiz_id);
            const rootProduct = isKit
              ? products.find((r) => r.id === p.produto_raiz_id)
              : null;
            const availableStock = getProductAvailableStock(p, products);
            const margin = canSeeProfit
              ? (Number(p.preco_venda) || 0) - (Number(p.preco_custo) || 0)
              : 0;
            const qtyPerKit = Math.max(1, Number(p.quantidade_por_kit) || 1);
            const isInactive = p.ativo === false;
            const stockColorClass =
              availableStock === 0
                ? 'text-rose-600 dark:text-rose-400'
                : availableStock <= 5
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400';

            const isQuickAdjustOpen =
              filterMode === 'estoque' || quickStockId === p.id;

            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (canEditProducts) {
                    openEdit(p);
                  } else {
                    setDetailProduct(p);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (canEditProducts) {
                      openEdit(p);
                    } else {
                      setDetailProduct(p);
                    }
                  }
                }}
                className={`py-2 px-2.5 mb-1.5 rounded-lg border border-border bg-surface hover:border-primary/40 transition-colors space-y-1 cursor-pointer ${
                  isInactive ? 'opacity-60' : ''
                }`}
              >
                {/* Line 1: Optional thumbnail + Name + minimal badge | Sale Price (+ Admin Cost/Margin) */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {p.imagem_url && (
                      <img
                        src={p.imagem_url}
                        alt={p.nome}
                        className="w-9 h-9 rounded-lg object-cover border border-border shrink-0 bg-surface-2"
                        loading="lazy"
                      />
                    )}
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
                      {p.codigo_curto && (
                        <span className="text-[10px] font-mono-num font-bold px-1.5 py-0 rounded bg-primary-soft text-primary shrink-0">
                          {p.codigo_curto}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-ink truncate leading-tight">
                        {p.nome}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0 rounded shrink-0 ${
                          isKit
                            ? 'bg-primary-soft text-primary'
                            : 'bg-surface-2 text-muted'
                        }`}
                      >
                      {isKit ? `Kit ${qtyPerKit}un` : 'Unitário'}
                    </span>
                    {isAdmin && p.tipo_venda === 'revenda' && (
                      <span className="text-[10px] font-bold px-1.5 py-0 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                        Revenda
                      </span>
                    )}
                    {isAdmin && p.exibir_loja_virtual === false && (
                      <span className="text-[10px] font-semibold px-1.5 py-0 rounded bg-surface-2 text-muted shrink-0 hidden sm:inline">
                        Oculto na Loja
                      </span>
                    )}
                      {isInactive && (
                        <span className="text-[10px] font-bold px-1 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 shrink-0">
                          Inativo
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-baseline gap-1.5 shrink-0">
                    {(canSeeCost || canSeeProfit) && (
                      <span className="text-[10px] font-mono-num text-muted hidden sm:inline">
                        {[
                          canSeeCost ? `C:${formatBRL(p.preco_custo)}` : null,
                          canSeeProfit ? `L:${formatBRL(margin)}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                    <span className="text-sm font-bold font-mono-num text-emerald-600 dark:text-emerald-400 leading-tight">
                      {formatBRL(p.preco_venda)}
                    </span>
                  </div>
                </div>

                {/* Line 2: Compact Stock Indicator | w-7 h-7 Icon Buttons */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span
                      className={`text-[11px] font-mono-num font-bold shrink-0 ${stockColorClass}`}
                    >
                      Est: {availableStock} un
                    </span>
                    {p.variacao && (
                      <span className="text-[11px] text-muted truncate">
                        · {p.variacao}
                      </span>
                    )}
                    {(() => {
                      const promoBadge = getProductPromoBadgeLabel(p);
                      if (!promoBadge) return null;
                      return (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                          {promoBadge}
                        </span>
                      );
                    })()}
                    {isAdmin && isKit && rootProduct && (
                      <span className="text-[10px] text-muted truncate hidden sm:inline">
                        ({rootProduct.nome}: {rootProduct.estoque_atual})
                      </span>
                    )}
                  </div>

                  {canEditProducts && (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(p.usa_grade || (variacoesByProduct[p.id]?.length || 0) > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            const list = buildVariacoesForLabels(p, variacoesByProduct[p.id] || []);
                            setLabelTarget({
                              productName: p.nome,
                              basePrice: Number(p.preco_venda) || 0,
                              variations: list,
                            });
                          }}
                          title="Imprimir Etiquetas"
                          aria-label={`Imprimir etiquetas de ${p.nome}`}
                          className="w-7 h-7 rounded-md bg-surface-2 text-primary hover:bg-primary hover:text-white border border-border inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Tag className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setQuickStockId((prev) => (prev === p.id ? null : p.id))
                        }
                        title="Ajuste rápido de estoque (+ / -)"
                        aria-label={`Ajustar estoque de ${p.nome}`}
                        className={`w-7 h-7 rounded-md border inline-flex items-center justify-center transition-colors cursor-pointer ${
                          isQuickAdjustOpen
                            ? 'bg-primary text-white border-primary'
                            : 'bg-primary-soft text-primary border-primary/25 hover:bg-primary hover:text-white'
                        }`}
                      >
                        <PackagePlus className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        title="Editar produto"
                        aria-label={`Editar ${p.nome}`}
                        className="w-7 h-7 rounded-md bg-surface-2 text-ink/80 hover:text-primary border border-border inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleProductActive(p)}
                        title={isInactive ? 'Reativar produto' : 'Desativar produto'}
                        aria-label={isInactive ? `Ativar ${p.nome}` : `Desativar ${p.nome}`}
                        className={`w-7 h-7 rounded-md border inline-flex items-center justify-center transition-colors cursor-pointer ${
                          isInactive
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 border-emerald-200 dark:border-emerald-800/50'
                            : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800/50 hover:bg-rose-600 hover:text-white'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Expandable 1-line Quick Stock Adjust Bar */}
                {canEditProducts && isQuickAdjustOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-1.5 mt-1 border-t border-border flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-[11px] font-semibold text-muted truncate">
                      {isKit && rootProduct
                        ? `Raiz (${rootProduct.nome}): ${rootProduct.estoque_atual} un`
                        : `Estoque físico: ${p.estoque_atual} un`}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {[-5, -1, 1, 5].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => adjustStock(p, delta)}
                          className={`h-7 px-2 rounded-md font-mono-num text-[11px] font-bold border cursor-pointer transition-colors ${
                            delta > 0
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-600 hover:text-white'
                              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60 hover:bg-rose-600 hover:text-white'
                          }`}
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Read-only Full-Screen Product Detail (non-editors) */}
      <FullScreenDetailOverlay
        open={Boolean(detailProduct)}
        onClose={() => setDetailProduct(null)}
        backLabel="Voltar"
        maxWidthClass="max-w-2xl"
        headerTone="gradient"
        icon={<Package className="w-4 h-4" />}
        title={detailProduct?.nome || 'Produto'}
        subtitle={
          detailProduct
            ? `${detailProduct.tipo_produto === 'kit' ? `Kit ${Math.max(1, Number(detailProduct.quantidade_por_kit) || 1)}un` : 'Unitário'} · ${formatBRL(detailProduct.preco_venda)}`
            : undefined
        }
      >
        {detailProduct && (() => {
          const dStock = getProductAvailableStock(detailProduct, products);
          const dIsKit = detailProduct.tipo_produto === 'kit' && Boolean(detailProduct.produto_raiz_id);
          const dRoot = dIsKit ? products.find((r) => r.id === detailProduct.produto_raiz_id) : null;
          return (
            <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-4">
              {detailProduct.imagem_url && (
                <img
                  src={detailProduct.imagem_url}
                  alt={detailProduct.nome}
                  className="w-full max-h-72 object-contain rounded-xl bg-surface-2 border border-border"
                />
              )}
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="p-3 rounded-xl bg-surface-2 border border-border">
                  <p className="text-[11px] font-semibold text-muted">Preço de Venda</p>
                  <p className="text-lg font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
                    {formatBRL(detailProduct.preco_venda)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-surface-2 border border-border">
                  <p className="text-[11px] font-semibold text-muted">Estoque Disponível</p>
                  <p className={`text-lg font-bold font-mono-num ${dStock === 0 ? 'text-rose-600 dark:text-rose-400' : dStock <= 5 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {dStock} un
                  </p>
                </div>
              </div>
              <div className="space-y-1.5 text-sm text-ink">
                {detailProduct.variacao && (
                  <p><span className="text-muted font-medium">Variação:</span> {detailProduct.variacao}</p>
                )}
                <p>
                  <span className="text-muted font-medium">Tipo:</span>{' '}
                  {dIsKit ? `Kit (${Math.max(1, Number(detailProduct.quantidade_por_kit) || 1)} un)` : 'Unitário / Raiz'}
                </p>
                {dIsKit && dRoot && (
                  <p>
                    <span className="text-muted font-medium">Produto Raiz:</span> {dRoot.nome} ({dRoot.estoque_atual} un)
                  </p>
                )}
                <p>
                  <span className="text-muted font-medium">Status:</span>{' '}
                  {detailProduct.ativo === false ? 'Inativo' : 'Ativo'}
                </p>
              </div>
            </div>
          );
        })()}
      </FullScreenDetailOverlay>

      {/* Create/Edit Full-Screen View (Admin / editors) */}
      <FullScreenDetailOverlay
        open={canEditProducts && isModalOpen}
        onClose={() => setIsModalOpen(false)}
        backLabel="Voltar"
        maxWidthClass="max-w-2xl"
        title={editing ? 'Editar Produto' : 'Novo Produto'}
        subtitle={
          tipoProduto === 'kit'
            ? 'Kit vinculado ao estoque físico de um Produto Raiz'
            : 'Produto Raiz com controle direto de estoque'
        }
        icon={<Package className="w-4 h-4" />}
        headerTone="gradient"
      >
        <form onSubmit={handleSave} className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-3">
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">Tipo de Produto</label>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-surface-2 rounded-xl border border-border">
              <button
                type="button"
                onClick={() => setTipoProduto('raiz')}
                className={`h-8 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                  tipoProduto === 'raiz'
                    ? 'bg-surface text-ink shadow-xs border border-border'
                    : 'text-muted border border-transparent'
                }`}
              >
                Unitário / Raiz
              </button>
              <button
                type="button"
                onClick={() => {
                  setTipoProduto('kit');
                  if (!produtoRaizId) {
                    const firstRoot = rootProducts.find((r) => r.id !== editing?.id);
                    if (firstRoot) setProdutoRaizId(firstRoot.id);
                  }
                }}
                className={`h-8 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                  tipoProduto === 'kit'
                    ? 'bg-surface text-ink shadow-xs border border-border'
                    : 'text-muted border border-transparent'
                }`}
              >
                Kit / Combo
              </button>
            </div>
          </div>

          {tipoProduto === 'kit' && (
            <div className="p-3 rounded-xl bg-surface-2 border border-border space-y-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Produto Raiz Vinculado *
                </label>
                <select
                  required
                  value={produtoRaizId}
                  onChange={(e) => setProdutoRaizId(e.target.value)}
                  className="w-full h-9 px-3 bg-surface border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="">Selecione o Produto Raiz...</option>
                  {rootProducts
                    .filter((r) => r.id !== editing?.id)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nome} ({r.estoque_atual} un)
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Unidades do Raiz por Kit *
                </label>
                <input
                  required
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  value={quantidadePorKit}
                  onChange={(e) => setQuantidadePorKit(e.target.value)}
                  className="w-full h-9 px-3 bg-surface border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

              {previewVirtualStock && (
                <p className="text-[11px] text-muted tabular-nums">
                  Estoque virtual:{' '}
                  <strong className="text-primary">
                    {previewVirtualStock.availableKits} disponível(is)
                  </strong>{' '}
                  ({previewVirtualStock.rootStock} un em {previewVirtualStock.rootName})
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-[11px] font-semibold text-muted">Nome *</label>
              <input
                required
                type="text"
                placeholder={
                  tipoProduto === 'kit'
                    ? 'Ex: Kit Promocional'
                    : 'Ex: Produto Principal'
                }
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Código Curto
              </label>
              <input
                type="text"
                placeholder="Ex: V152"
                value={codigoCurto}
                onChange={(e) => setCodigoCurto(e.target.value.toUpperCase())}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num font-bold text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Descrição / Variação (exibida na Loja Virtual)
            </label>
            <input
              type="text"
              placeholder="Kit com 04 Galinhas Caipiras abatidas e limpas, prontas para o preparo."
              value={variacao}
              onChange={(e) => setVariacao(e.target.value)}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          {/* Imagem do Produto */}
          <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-muted">
                Foto do Produto (Loja Virtual)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleProductImageUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => imageInputRef.current?.click()}
                  className="h-7 px-2.5 rounded-lg border border-primary/40 bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-60"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>
                    {uploadingImage
                      ? 'Enviando...'
                      : imagemUrl
                      ? 'Trocar Foto'
                      : 'Enviar Foto'}
                  </span>
                </button>
                {imagemUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setImagemUrl('');
                      setPreviewImgError(false);
                    }}
                    className="h-7 px-2 rounded-lg border border-border bg-surface text-muted hover:text-rose-500 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Remover</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {imagemUrl && !previewImgError ? (
                <img
                  src={imagemUrl}
                  alt={nome || 'Prévia do produto'}
                  onError={() => setPreviewImgError(true)}
                  className="w-16 h-16 rounded-xl object-cover border border-border bg-surface shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-xl border border-dashed border-border bg-surface flex items-center justify-center text-muted shrink-0">
                  <Package className="w-5 h-5 opacity-60" />
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <input
                  type="text"
                  value={imagemUrl}
                  onChange={(e) => {
                    setImagemUrl(e.target.value);
                    setPreviewImgError(false);
                  }}
                  placeholder="Ou cole a URL da imagem (https://...)"
                  className="w-full h-9 px-2.5 bg-surface border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                />
                <p className="text-[10px] text-muted leading-tight">
                  Aceita foto do celular ou PC (JPG, PNG, WebP).
                </p>
              </div>
            </div>
          </div>

          <div className={canSeeCost ? 'grid grid-cols-2 gap-2.5' : 'space-y-1'}>
            {canSeeCost && (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">Custo (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={precoCusto}
                  onChange={(e) => setPrecoCusto(e.target.value)}
                  className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">Venda (R$) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                placeholder="0,00"
                value={precoVenda}
                onChange={(e) => setPrecoVenda(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          {tipoProduto === 'raiz' && (
            <div className="space-y-3">
              {/* Toggle usa_grade (desligado por padrão) */}
              <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-surface-2/70 border border-border">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink">
                    Usar Grade de Variações (Tamanho, Cor, Estoque e Código)
                  </p>
                  <p className="text-[10px] text-muted">
                    Ative para controlar SKUs curtos (V152/V153), tamanhos, cores e impressão de etiquetas.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={usaGrade}
                  onClick={() => setUsaGrade((prev) => !prev)}
                  className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                    usaGrade ? 'bg-primary' : 'bg-border'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      usaGrade ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {!usaGrade ? (
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-muted">
                    Estoque Físico Atual
                  </label>
                  <input
                    type="number"
                    min="0"
                    inputMode="numeric"
                    value={estoqueAtual}
                    onChange={(e) => setEstoqueAtual(e.target.value)}
                    className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-surface-2/50 border border-border space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-ink">
                        Grade de Variações ({draftVariacoes.length})
                      </p>
                      <p className="text-[10px] text-muted font-mono-num">
                        Estoque total somado:{' '}
                        <strong className="text-ink">
                          {draftVariacoes.reduce(
                            (sum, v) => sum + Math.max(0, Math.floor(Number(v.estoque_qtd) || 0)),
                            0
                          )}{' '}
                          un
                        </strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {draftVariacoes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const list: ProdutoVariacao[] = draftVariacoes.map((d, idx) => ({
                              id: d.id || `draft-${idx}`,
                              produto_id: editing?.id || 'draft',
                              codigo_sku: d.codigo_sku || `V${idx + 1}`,
                              codigo_barras: d.codigo_barras || null,
                              tamanho: d.tamanho || null,
                              cor: d.cor || null,
                              estoque_qtd: Math.max(0, Math.floor(Number(d.estoque_qtd) || 0)),
                              preco_override: d.preco_override ?? null,
                              foto_url: d.foto_url || imagemUrl || null,
                            }));
                            setLabelTarget({
                              productName: nome || 'Produto',
                              basePrice: Number(String(precoVenda).replace(',', '.')) || 0,
                              variations: list,
                            });
                          }}
                          className="h-7 px-2.5 rounded-lg border border-border bg-surface text-ink hover:border-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Tag className="w-3.5 h-3.5 text-primary" />
                          Imprimir Etiquetas
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={generatingSkuKey === 'new'}
                        onClick={() => void addDraftVariacao(true)}
                        className="h-7 px-2.5 rounded-lg bg-primary text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-60"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {generatingSkuKey === 'new' ? 'Gerando...' : 'Gerar Próximo Código'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void addDraftVariacao(false)}
                        className="h-7 px-2.5 rounded-lg border border-border bg-surface text-ink hover:border-primary text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Nova Linha
                      </button>
                    </div>
                  </div>

                  {loadingVariacoes ? (
                    <SkeletonBlock className="h-20 w-full rounded-lg" />
                  ) : draftVariacoes.length === 0 ? (
                    <p className="text-xs text-muted text-center py-3 border border-dashed border-border rounded-lg">
                      Toque em <strong>&ldquo;Gerar Próximo Código&rdquo;</strong> para adicionar a primeira variação.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {draftVariacoes.map((v, idx) => (
                        <div
                          key={v.localKey}
                          className="p-2.5 rounded-xl bg-surface border border-border space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase text-muted">
                              Variação #{idx + 1}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={generatingSkuKey === v.localKey}
                                onClick={() => void handleGenerateSkuForRow(v.localKey)}
                                className="h-6 px-2 rounded-md bg-primary-soft text-primary text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer hover:opacity-90"
                              >
                                <Sparkles className="w-3 h-3" />
                                {generatingSkuKey === v.localKey ? '...' : 'Gerar SKU'}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeDraftVariacao(v.localKey)}
                                aria-label="Remover variação"
                                className="w-6 h-6 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Código SKU *
                              </label>
                              <input
                                type="text"
                                placeholder="Ex: V152"
                                value={v.codigo_sku}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, {
                                    codigo_sku: e.target.value.toUpperCase(),
                                  })
                                }
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs font-mono-num font-bold text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Cód. Barras
                              </label>
                              <input
                                type="text"
                                placeholder="Opcional"
                                value={v.codigo_barras || ''}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, { codigo_barras: e.target.value })
                                }
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs font-mono-num text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Tamanho
                              </label>
                              <input
                                type="text"
                                placeholder="M, 38, Único"
                                value={v.tamanho || ''}
                                onFocus={() => setActiveSizeChipKey(v.localKey)}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, { tamanho: e.target.value })
                                }
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Cor
                              </label>
                              <input
                                type="text"
                                placeholder="Ex: Preto"
                                value={v.cor || ''}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, { cor: e.target.value })
                                }
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs text-ink outline-none focus:border-primary"
                              />
                            </div>
                          </div>

                          {/* Chips rápidos de tamanho */}
                          {activeSizeChipKey === v.localKey && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {QUICK_SIZE_CHIPS.map((chip) => (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => updateDraftVariacao(v.localKey, { tamanho: chip })}
                                  className={`h-6 px-2 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                                    (v.tamanho || '').toUpperCase() === chip.toUpperCase()
                                      ? 'bg-primary text-white border-primary'
                                      : 'bg-surface-2 text-ink border-border hover:border-primary'
                                  }`}
                                >
                                  {chip}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 items-end">
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Estoque *
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                inputMode="numeric"
                                value={v.estoque_qtd}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, {
                                    estoque_qtd: Math.max(0, parseInt(e.target.value, 10) || 0),
                                  })
                                }
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs font-mono-num font-bold text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className="text-[10px] font-semibold text-muted">
                                Preço Diferenciado (R$)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                inputMode="decimal"
                                placeholder="Usar padrão"
                                value={
                                  v.preco_override !== null && v.preco_override !== undefined
                                    ? v.preco_override
                                    : ''
                                }
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateDraftVariacao(v.localKey, {
                                    preco_override: raw === '' ? null : Number(raw.replace(',', '.')),
                                  });
                                }}
                                className="w-full h-8 px-2 bg-surface-2 border border-border rounded-lg text-xs font-mono-num text-ink outline-none focus:border-primary"
                              />
                            </div>
                            <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5">
                              {(v.foto_url || imagemUrl) ? (
                                <img
                                  src={v.foto_url || imagemUrl}
                                  alt={v.codigo_sku || 'Variação'}
                                  className="w-8 h-8 rounded-md object-cover border border-border shrink-0 bg-surface-2"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-md border border-dashed border-border bg-surface-2 shrink-0 flex items-center justify-center text-muted">
                                  <Package className="w-3.5 h-3.5 opacity-60" />
                                </div>
                              )}
                              <input
                                type="text"
                                placeholder="Foto URL (opcional)"
                                value={v.foto_url || ''}
                                onChange={(e) =>
                                  updateDraftVariacao(v.localKey, { foto_url: e.target.value })
                                }
                                className="flex-1 min-w-0 h-8 px-2 bg-surface-2 border border-border rounded-lg text-[11px] text-ink outline-none focus:border-primary"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <label className="flex items-center gap-2.5 h-9 cursor-pointer">
            <input
              type="checkbox"
              checked={ativo}
              onChange={(e) => setAtivo(e.target.checked)}
              className="w-4 h-4 accent-primary rounded"
            />
            <span className="text-xs font-medium text-ink">Produto ativo para vendas</span>
          </label>

          {isAdmin && (
            <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink">Exibir na Loja Virtual</p>
                  <p className="text-[10px] text-muted">
                    Define se aparece no catálogo público /lojavirtual
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={exibirLojaVirtual}
                  onClick={() => setExibirLojaVirtual((prev) => !prev)}
                  className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                    exibirLojaVirtual ? 'bg-primary' : 'bg-border'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                      exibirLojaVirtual ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Público do Produto
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-surface rounded-lg border border-border">
                  {(
                    [
                      { id: 'final', label: 'Consumidor Final' },
                      { id: 'revenda', label: 'Apenas Revenda' },
                      { id: 'ambos', label: 'Ambos' },
                    ] as Array<{ id: ProductSaleAudience; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTipoVenda(opt.id)}
                      className={`h-8 px-1 rounded-md text-[10px] sm:text-[11px] font-semibold cursor-pointer transition-all truncate ${
                        tipoVenda === opt.id
                          ? 'gema-gradient text-white shadow-xs'
                          : 'text-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-muted leading-snug">
                  Produtos &ldquo;Apenas Revenda&rdquo; ficam ocultos para vendedores e na loja final; aparecem somente em <code>?tipo=revenda</code> ou em pedidos de revenda.
                </p>
              </div>
            </div>
          )}

          {/* Promoções e Descontos Automáticos */}
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-xs font-bold text-ink">
                  Promoções e Descontos Automáticos
                </h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  setRegrasDesconto((prev) => [
                    ...prev,
                    {
                      id: `regra-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      tipo: 'quantidade',
                      qtd_minima: 2,
                      modo_desconto: 'percentual',
                      valor: 10,
                      ativo: true,
                    },
                  ])
                }
                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <Plus className="w-3 h-3" />
                Adicionar regra
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Preço promocional (R$)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={precoPromocional}
                  onChange={(e) => setPrecoPromocional(e.target.value)}
                  placeholder="Opcional"
                  className="w-full h-9 px-2.5 rounded-lg bg-surface border border-border text-xs font-mono-num text-ink outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  % de desconto simples
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={descontoPercentual}
                  onChange={(e) => setDescontoPercentual(e.target.value)}
                  placeholder="Ex.: 10"
                  className="w-full h-9 px-2.5 rounded-lg bg-surface border border-border text-xs font-mono-num text-ink outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {regrasDesconto.length > 0 ? (
              <div className="space-y-2">
                {regrasDesconto.map((regra) => (
                  <div
                    key={regra.id}
                    className="rounded-lg bg-surface border border-border p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={regra.tipo}
                        onChange={(e) => {
                          const nextTipo = e.target.value as DiscountRuleType;
                          setRegrasDesconto((prev) =>
                            prev.map((r) =>
                              r.id === regra.id
                                ? {
                                    ...r,
                                    tipo: nextTipo,
                                    qtd_minima: 2,
                                    modo_desconto:
                                      nextTipo === 'segunda_peca'
                                        ? 'percentual'
                                        : r.modo_desconto,
                                  }
                                : r
                            )
                          );
                        }}
                        className="flex-1 h-8 px-2 rounded-md bg-surface-2 border border-border text-[11px] font-semibold text-ink outline-none focus:border-emerald-500"
                      >
                        <option value="quantidade">A partir de X unidades</option>
                        <option value="segunda_peca">Desconto na 2ª peça</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setRegrasDesconto((prev) =>
                            prev.filter((r) => r.id !== regra.id)
                          )
                        }
                        title="Remover regra"
                        className="w-7 h-7 rounded-md bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 inline-flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {regra.tipo === 'segunda_peca' ? (
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="text-muted shrink-0">Desconto na 2ª unidade (%):</span>
                        <input
                          type="number"
                          min="1"
                          max="100"
                          step="1"
                          value={regra.valor}
                          onChange={(e) =>
                            setRegrasDesconto((prev) =>
                              prev.map((r) =>
                                r.id === regra.id
                                  ? { ...r, valor: Number(e.target.value) || 0 }
                                  : r
                              )
                            )
                          }
                          className="w-20 h-8 px-2 rounded-md bg-surface-2 border border-border font-mono-num text-ink outline-none focus:border-emerald-500"
                        />
                        <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                          A cada par adicionado
                        </span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5">
                        <div className="space-y-0.5">
                          <label className="block text-[10px] text-muted">Qtd mín.</label>
                          <input
                            type="number"
                            min="2"
                            step="1"
                            value={regra.qtd_minima ?? 2}
                            onChange={(e) =>
                              setRegrasDesconto((prev) =>
                                prev.map((r) =>
                                  r.id === regra.id
                                    ? {
                                        ...r,
                                        qtd_minima: Math.max(
                                          2,
                                          Math.floor(Number(e.target.value) || 2)
                                        ),
                                      }
                                    : r
                                )
                              )
                            }
                            className="w-full h-8 px-2 rounded-md bg-surface-2 border border-border text-xs font-mono-num text-ink outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="space-y-0.5">
                          <label className="block text-[10px] text-muted">Tipo</label>
                          <select
                            value={regra.modo_desconto}
                            onChange={(e) =>
                              setRegrasDesconto((prev) =>
                                prev.map((r) =>
                                  r.id === regra.id
                                    ? {
                                        ...r,
                                        modo_desconto: e.target
                                          .value as QuantityDiscountMode,
                                      }
                                    : r
                                )
                              )
                            }
                            className="w-full h-8 px-1.5 rounded-md bg-surface-2 border border-border text-[11px] font-semibold text-ink outline-none focus:border-emerald-500"
                          >
                            <option value="percentual">% off</option>
                            <option value="valor_unidade">R$/un</option>
                            <option value="valor_total">R$ total</option>
                          </select>
                        </div>
                        <div className="space-y-0.5">
                          <label className="block text-[10px] text-muted">Valor</label>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={regra.valor}
                            onChange={(e) =>
                              setRegrasDesconto((prev) =>
                                prev.map((r) =>
                                  r.id === regra.id
                                    ? { ...r, valor: Number(e.target.value) || 0 }
                                    : r
                                )
                              )
                            }
                            className="w-full h-8 px-2 rounded-md bg-surface-2 border border-border text-xs font-mono-num text-ink outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[10px] text-muted leading-snug">
                Nenhuma regra por quantidade adicionada. Ex.: &ldquo;Levando 2 sai com 10% off; levando 3 sai com 15% off&rdquo; ou &ldquo;50% na 2ª peça&rdquo;.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {editing && (
              <button
                type="button"
                onClick={() => handleDelete(editing)}
                className="h-9 px-3 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Excluir
              </button>
            )}
            <Button
              variant="outline"
              onClick={() => setIsModalOpen(false)}
              className="flex-1 h-9"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={saving}
              className="flex-[2] h-9"
            >
              Salvar Produto
            </Button>
          </div>
        </form>
      </FullScreenDetailOverlay>

      {/* Modal de Impressão de Etiquetas */}
      <EtiquetasPrintModal
        open={Boolean(labelTarget)}
        onClose={() => setLabelTarget(null)}
        productName={labelTarget?.productName || ''}
        basePrice={labelTarget?.basePrice || 0}
        variations={labelTarget?.variations || []}
      />
    </div>
  );
};
