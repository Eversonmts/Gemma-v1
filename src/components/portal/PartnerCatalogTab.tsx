import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Edit3,
  Flame,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import {
  addOrUpdateCombo,
  CATEGORY_FLOW_OPTIONS,
  createInlinePartnerCategory,
  DEFAULT_PIZZA_CATEGORIAS,
  deleteCombo,
  deletePizzaBorda,
  deletePizzaSabor,
  deletePizzaTamanho,
  getCategoryFlowLabel,
  getPizzaPriceForCategory,
  getPrintDestinationLabel,
  getSegmentPlaceholders,
  normalizePizzaCategoryName,
  PRINT_DESTINATION_OPTIONS,
  savePizzaBorda,
  savePizzaCategoria,
  savePizzaSabor,
  savePizzaTamanho,
  type CategoryFlowType,
  type PartnerCombo,
  type PartnerComboItem,
  type PartnerWorkspaceState,
  type PizzaBorda,
  type PizzaSabor,
  type PizzaTamanho,
  type PrintDestination,
} from '../../lib/partnerConfigApi';
import {
  portalAtualizarProdutoParceiro,
  portalCriarProdutoParceiro,
  portalExcluirProdutoParceiro,
  portalListarProdutosParceiro,
  type PortalProduto,
  type PortalTipoPreview,
} from '../../lib/portalApi';
import { AutoCropImageUploader } from './AutoCropImageUploader';
import {
  getDefaultCategoryImage,
  resolveItemPhotos,
  savePartnerItemPhotos,
} from '../../lib/defaultProductImages';

interface PartnerCatalogTabProps {
  parceiroId: string;
  workspace: PartnerWorkspaceState;
  isPizzaria: boolean;
  tipoPreview?: PortalTipoPreview;
  onChanged: () => void;
}

export const PartnerCatalogTab: React.FC<PartnerCatalogTabProps> = ({
  parceiroId,
  workspace,
  isPizzaria,
  tipoPreview,
  onChanged,
}) => {
  const effectiveTipo: PortalTipoPreview =
    tipoPreview || (isPizzaria ? 'pizzaria' : 'padrao');
  const placeholders = useMemo(
    () => getSegmentPlaceholders(effectiveTipo),
    [effectiveTipo]
  );

  const pizzaCategorias = useMemo<string[]>(() => {
    const raw =
      Array.isArray(workspace.pizza_categorias) && workspace.pizza_categorias.length > 0
        ? workspace.pizza_categorias
        : [...DEFAULT_PIZZA_CATEGORIAS];
    return Array.from(new Set(raw.map((c) => normalizePizzaCategoryName(c)).filter(Boolean)));
  }, [workspace.pizza_categorias]);

  const [subTab, setSubTab] = useState<'produtos' | 'combos' | 'categorias' | 'pizza'>('produtos');

  // Produtos REAIS do banco via portal_listar_produtos_parceiro(parceiro_id)
  const [produtos, setProdutos] = useState<PortalProduto[]>([]);
  const [loadingProdutos, setLoadingProdutos] = useState(true);
  const [produtosError, setProdutosError] = useState<string | null>(null);

  // Modal Criar / Editar Produto
  const [showProdModal, setShowProdModal] = useState(false);
  const [editingProduto, setEditingProduto] = useState<PortalProduto | null>(null);
  const [savingProd, setSavingProd] = useState(false);
  const [prodError, setProdError] = useState<string | null>(null);

  const [prodNome, setProdNome] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPreco, setProdPreco] = useState('');
  const [prodUnidade, setProdUnidade] = useState('un');
  const [prodEstoque, setProdEstoque] = useState('0');
  const [prodCategoria, setProdCategoria] = useState('');
  const [prodImagemUrl, setProdImagemUrl] = useState('');
  const [prodImagemUrl2, setProdImagemUrl2] = useState('');
  const [prodImagemUrl3, setProdImagemUrl3] = useState('');

  // Deleting id
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Novo combo modal
  const [showComboModal, setShowComboModal] = useState(false);
  const [comboNome, setComboNome] = useState('');
  const [comboDesc, setComboDesc] = useState('');
  const [comboPrecoOrig, setComboPrecoOrig] = useState('');
  const [comboPrecoPromo, setComboPrecoPromo] = useState('');
  const [comboCatId, setComboCatId] = useState(
    workspace.categorias.find((c) => c.tipo_fluxo === 'combo')?.id ||
      workspace.categorias[0]?.id ||
      ''
  );
  const [comboItens, setComboItens] = useState<PartnerComboItem[]>([
    { nome: '', quantidade: 1 },
  ]);

  // Criação inline de categoria geral
  const [showInlineCat, setShowInlineCat] = useState(false);
  const [inlineCatNome, setInlineCatNome] = useState('');
  const [inlineCatFluxo, setInlineCatFluxo] = useState<CategoryFlowType>('padrao');
  const [inlineCatDest, setInlineCatDest] = useState<PrintDestination>('cozinha');

  // Nova categoria de preço (tabela pizza)
  const [newPizzaCatName, setNewPizzaCatName] = useState('');

  // Pizza admin: Tamanhos (criar / editar)
  const [editingTamanhoId, setEditingTamanhoId] = useState<string | null>(null);
  const [tamNome, setTamNome] = useState('');
  const [tamFatias, setTamFatias] = useState('8');
  const [tamMaxSabores, setTamMaxSabores] = useState('2');
  const [tamPrecos, setTamPrecos] = useState<Record<string, string>>({});

  // Pizza admin: Sabores (criar / editar — por categoria, sem preço avulso)
  const [editingSaborId, setEditingSaborId] = useState<string | null>(null);
  const [saborNome, setSaborNome] = useState('');
  const [saborDesc, setSaborDesc] = useState('');
  const [saborCategoria, setSaborCategoria] = useState<string>('Tradicional');

  // Pizza admin: Bordas (criar / editar)
  const [editingBordaId, setEditingBordaId] = useState<string | null>(null);
  const [bordaNome, setBordaNome] = useState('');
  const [bordaPreco, setBordaPreco] = useState('8');

  // Sincroniza inputs de preço por categoria quando novas categorias são adicionadas
  useEffect(() => {
    setTamPrecos((prev) => {
      let changed = false;
      const next = { ...prev };
      pizzaCategorias.forEach((cat) => {
        if (next[cat] === undefined) {
          next[cat] = '';
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    if (!pizzaCategorias.includes(saborCategoria) && pizzaCategorias[0]) {
      setSaborCategoria(pizzaCategorias[0]);
    }
  }, [pizzaCategorias, saborCategoria]);

  const loadRealProdutos = useCallback(async () => {
    setLoadingProdutos(true);
    setProdutosError(null);
    const res = await portalListarProdutosParceiro(parceiroId);
    if (!res.ok) {
      setProdutos([]);
      setProdutosError(res.error || 'Erro ao carregar produtos deste parceiro.');
      toast.error(res.error || 'Erro ao listar produtos.');
    } else {
      setProdutos(res.data || []);
    }
    setLoadingProdutos(false);
  }, [parceiroId]);

  useEffect(() => {
    void loadRealProdutos();
  }, [loadRealProdutos]);

  const openCreateProduto = () => {
    setEditingProduto(null);
    setProdNome('');
    setProdSku('');
    setProdDesc('');
    setProdPreco('');
    setProdUnidade('un');
    setProdEstoque('0');
    setProdCategoria(workspace.categorias[0]?.nome || 'Geral');
    setProdImagemUrl('');
    setProdImagemUrl2('');
    setProdImagemUrl3('');
    setProdError(null);
    setShowInlineCat(false);
    setShowProdModal(true);
  };

  const openEditProduto = (prod: PortalProduto) => {
    setEditingProduto(prod);
    setProdNome(prod.nome);
    setProdSku(prod.sku || '');
    setProdDesc(prod.descricao || '');
    setProdPreco(String(prod.preco));
    setProdUnidade(prod.unidade || 'un');
    setProdEstoque(
      prod.estoque_disponivel !== null ? String(prod.estoque_disponivel) : '0'
    );
    setProdCategoria(prod.categoria || workspace.categorias[0]?.nome || 'Geral');
    const photos = resolveItemPhotos({
      parceiroId,
      itemId: prod.id,
      primaryUrl: prod.imagem_url,
    });
    setProdImagemUrl(photos[0] || prod.imagem_url || '');
    setProdImagemUrl2(photos[1] || '');
    setProdImagemUrl3(photos[2] || '');
    setProdError(null);
    setShowInlineCat(false);
    setShowProdModal(true);
  };

  const handleCreateInlineCategory = (
    target?: 'produto' | 'combo' | 'standalone'
  ) => {
    if (!inlineCatNome.trim()) {
      toast.error('Informe o nome da nova categoria.');
      return;
    }
    const created = createInlinePartnerCategory(parceiroId, {
      nome: inlineCatNome.trim(),
      tipo_fluxo: inlineCatFluxo,
      destino_impressao: inlineCatDest,
    });
    if (target === 'produto') setProdCategoria(created.nome);
    if (target === 'combo') setComboCatId(created.id);
    setInlineCatNome('');
    setShowInlineCat(false);
    onChanged();
    toast.success(`Categoria "${created.nome}" criada na hora!`);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdError(null);
    if (!prodNome.trim()) {
      setProdError('Informe o nome do produto.');
      return;
    }
    const precoNum = Number(prodPreco.replace(',', '.'));
    if (!Number.isFinite(precoNum) || precoNum < 0) {
      setProdError('Informe um preço válido.');
      return;
    }
    const estoqueNum = Math.max(0, Number(prodEstoque.replace(',', '.')) || 0);

    setSavingProd(true);
    try {
      if (editingProduto) {
        const res = await portalAtualizarProdutoParceiro({
          parceiro_id: parceiroId,
          produto_id: editingProduto.id,
          nome: prodNome.trim(),
          sku: prodSku.trim() || null,
          preco: precoNum,
          unidade: prodUnidade.trim() || 'un',
          categoria: prodCategoria.trim() || 'Geral',
          estoque: estoqueNum,
          descricao: prodDesc.trim() || null,
          imagem_url: prodImagemUrl.trim() || null,
          ativo: true,
        });
        if (!res.ok) {
          setProdError(res.error || 'Erro ao atualizar produto.');
          toast.error(res.error || 'Erro ao atualizar produto.');
          return;
        }
        savePartnerItemPhotos(parceiroId, editingProduto.id, [
          prodImagemUrl,
          prodImagemUrl2,
          prodImagemUrl3,
        ]);
        toast.success(`Produto "${prodNome.trim()}" atualizado!`);
      } else {
        const res = await portalCriarProdutoParceiro({
          parceiro_id: parceiroId,
          nome: prodNome.trim(),
          sku: prodSku.trim() || null,
          preco: precoNum,
          unidade: prodUnidade.trim() || 'un',
          categoria: prodCategoria.trim() || 'Geral',
          estoque: estoqueNum,
          descricao: prodDesc.trim() || null,
          imagem_url: prodImagemUrl.trim() || null,
        });
        if (!res.ok) {
          setProdError(res.error || 'Erro ao criar produto.');
          toast.error(res.error || 'Erro ao criar produto.');
          return;
        }
        const newProdId = String((res.data as any)?.id || (res.data as any)?.produto_id || '');
        if (newProdId) {
          savePartnerItemPhotos(parceiroId, newProdId, [
            prodImagemUrl,
            prodImagemUrl2,
            prodImagemUrl3,
          ]);
        }
        toast.success(`Produto "${prodNome.trim()}" criado!`);
      }

      setShowProdModal(false);
      await loadRealProdutos();
      onChanged();
    } finally {
      setSavingProd(false);
    }
  };

  const handleDeleteProduto = async (prod: PortalProduto) => {
    setDeletingId(prod.id);
    try {
      const res = await portalExcluirProdutoParceiro(parceiroId, prod.id);
      if (!res.ok) {
        toast.error(res.error || 'Erro ao excluir produto.');
        return;
      }
      toast.success(`Produto "${prod.nome}" removido.`);
      await loadRealProdutos();
      onChanged();
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveCombo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!comboNome.trim()) {
      toast.error('Informe o nome do combo.');
      return;
    }
    const promo = Number(comboPrecoPromo.replace(',', '.')) || 0;
    const orig = Number(comboPrecoOrig.replace(',', '.')) || promo;
    const cat =
      workspace.categorias.find((c) => c.id === comboCatId) ||
      workspace.categorias.find((c) => c.tipo_fluxo === 'combo') ||
      workspace.categorias[0];

    addOrUpdateCombo(parceiroId, {
      categoria_id: cat?.id || 'combos',
      categoria_nome: cat?.nome || 'Combos',
      nome: comboNome,
      descricao: comboDesc,
      preco_original: orig,
      preco_promocional: promo,
      itens_incluidos: comboItens,
      ativo: true,
    });
    setComboNome('');
    setComboDesc('');
    setComboPrecoOrig('');
    setComboPrecoPromo('');
    setComboItens([{ nome: '', quantidade: 1 }]);
    setShowComboModal(false);
    onChanged();
    toast.success('Combo promocional salvo!');
  };

  // ==================== PIZZA CRUD ====================
  const handleAddPizzaCategoria = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPizzaCatName.trim();
    if (!clean) return;
    const created = savePizzaCategoria(parceiroId, clean);
    if (!created) return;
    setSaborCategoria(created);
    setNewPizzaCatName('');
    onChanged();
    toast.success(`Categoria de preço "${created}" pronta na tabela!`);
  };

  const resetTamanhoForm = () => {
    setEditingTamanhoId(null);
    setTamNome('');
    setTamFatias('8');
    setTamMaxSabores('2');
    const empty: Record<string, string> = {};
    pizzaCategorias.forEach((cat) => {
      empty[cat] = '';
    });
    setTamPrecos(empty);
  };

  const startEditTamanho = (t: PizzaTamanho) => {
    setEditingTamanhoId(t.id);
    setTamNome(t.nome);
    setTamFatias(String(t.fatias));
    setTamMaxSabores(String(t.max_sabores));
    const filled: Record<string, string> = {};
    pizzaCategorias.forEach((cat) => {
      filled[cat] = String(getPizzaPriceForCategory(t, cat));
    });
    setTamPrecos(filled);
  };

  const handleSaveTamanho = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tamNome.trim()) return;
    const precosNum: Record<string, number> = {};
    pizzaCategorias.forEach((cat) => {
      const parsed = Number(String(tamPrecos[cat] ?? '').replace(',', '.'));
      precosNum[cat] = Number.isFinite(parsed) && parsed >= 0 ? Number(parsed.toFixed(2)) : 0;
    });
    const base = precosNum[pizzaCategorias[0]] ?? 0;

    savePizzaTamanho(parceiroId, {
      id: editingTamanhoId || undefined,
      nome: tamNome.trim(),
      fatias: Math.max(1, Number(tamFatias) || 8),
      max_sabores: Math.max(1, Math.min(4, Number(tamMaxSabores) || 2)),
      preco_base: base,
      precos_por_categoria: precosNum,
      ativo: true,
    });
    const wasEdit = Boolean(editingTamanhoId);
    resetTamanhoForm();
    onChanged();
    toast.success(wasEdit ? 'Tamanho atualizado!' : 'Tamanho adicionado!');
  };

  const handleDeleteTamanho = (t: PizzaTamanho) => {
    deletePizzaTamanho(parceiroId, t.id);
    if (editingTamanhoId === t.id) resetTamanhoForm();
    onChanged();
    toast.success(`Tamanho "${t.nome}" excluído.`);
  };

  const resetSaborForm = () => {
    setEditingSaborId(null);
    setSaborNome('');
    setSaborDesc('');
    setSaborCategoria(pizzaCategorias[0] || 'Tradicional');
  };

  const startEditSabor = (s: PizzaSabor) => {
    setEditingSaborId(s.id);
    setSaborNome(s.nome);
    setSaborDesc(s.descricao || '');
    setSaborCategoria(normalizePizzaCategoryName(s.categoria));
  };

  const handleSaveSabor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saborNome.trim()) return;
    savePizzaSabor(parceiroId, {
      id: editingSaborId || undefined,
      nome: saborNome.trim(),
      descricao: saborDesc.trim(),
      categoria: saborCategoria || pizzaCategorias[0] || 'Tradicional',
      preco_adicional: 0,
      ativo: true,
    });
    const wasEdit = Boolean(editingSaborId);
    resetSaborForm();
    onChanged();
    toast.success(wasEdit ? 'Sabor atualizado!' : 'Sabor adicionado!');
  };

  const handleDeleteSabor = (s: PizzaSabor) => {
    deletePizzaSabor(parceiroId, s.id);
    if (editingSaborId === s.id) resetSaborForm();
    onChanged();
    toast.success(`Sabor "${s.nome}" excluído.`);
  };

  const resetBordaForm = () => {
    setEditingBordaId(null);
    setBordaNome('');
    setBordaPreco('8');
  };

  const startEditBorda = (b: PizzaBorda) => {
    setEditingBordaId(b.id);
    setBordaNome(b.nome);
    setBordaPreco(String(b.preco));
  };

  const handleSaveBorda = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bordaNome.trim()) return;
    const val = Number(bordaPreco.replace(',', '.'));
    savePizzaBorda(parceiroId, {
      id: editingBordaId || undefined,
      nome: bordaNome.trim(),
      preco: Number.isFinite(val) && val >= 0 ? Number(val.toFixed(2)) : 0,
      ativo: true,
    });
    const wasEdit = Boolean(editingBordaId);
    resetBordaForm();
    onChanged();
    toast.success(wasEdit ? 'Borda atualizada!' : 'Borda adicionada!');
  };

  const handleDeleteBorda = (b: PizzaBorda) => {
    deletePizzaBorda(parceiroId, b.id);
    if (editingBordaId === b.id) resetBordaForm();
    onChanged();
    toast.success(`Borda "${b.nome}" excluída.`);
  };

  const categoryBadgeClass = (cat: string) => {
    const low = cat.toLowerCase();
    if (low.includes('premium') || low.includes('gourmet')) {
      return 'bg-amber-100 text-amber-900 border-amber-300';
    }
    if (low.includes('especial')) {
      return 'bg-orange-100 text-orange-900 border-orange-300';
    }
    return 'bg-emerald-50 text-emerald-900 border-emerald-200';
  };

  return (
    <div className="space-y-5">
      {/* Sub-abas */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'produtos', label: `Produtos (${produtos.length})`, icon: Package },
              { id: 'combos', label: `Combos (${workspace.combos.length})`, icon: Sparkles },
              { id: 'categorias', label: `Categorias (${workspace.categorias.length})`, icon: Layers },
              ...(isPizzaria
                ? [{ id: 'pizza' as const, label: 'Tamanhos, Sabores & Bordas', icon: Flame }]
                : []),
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {subTab === 'produtos' && (
            <button
              type="button"
              onClick={openCreateProduto}
              className="h-9 px-3.5 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo produto</span>
            </button>
          )}
          {subTab === 'combos' && (
            <button
              type="button"
              onClick={() => {
                setComboCatId(
                  workspace.categorias.find((c) => c.tipo_fluxo === 'combo')?.id ||
                    workspace.categorias[0]?.id ||
                    ''
                );
                setShowInlineCat(false);
                setShowComboModal(true);
              }}
              className="h-9 px-3.5 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo combo</span>
            </button>
          )}
        </div>
      </div>

      {/* PRODUTOS (100% isolado via portal_listar_produtos_parceiro) */}
      {subTab === 'produtos' && (
        <div className="space-y-4">
          {produtosError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-extrabold">Erro real retornado pelo Supabase:</p>
                <p>{produtosError}</p>
              </div>
            </div>
          )}

          {loadingProdutos ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2">
              <Loader2 className="w-6 h-6 text-[#0052FF] animate-spin" />
              <span className="text-xs font-semibold text-[#64748B]">
                Carregando produtos exclusivos deste parceiro...
              </span>
            </div>
          ) : produtosError ? (
            <div className="py-8 px-6 text-center border border-rose-200 rounded-3xl bg-rose-50/40 space-y-3">
              <p className="text-xs font-semibold text-rose-800">{produtosError}</p>
              <button
                type="button"
                onClick={() => void loadRealProdutos()}
                className="h-9 px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-extrabold cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : produtos.length === 0 ? (
            <div className="py-14 px-6 text-center border border-dashed border-[#CBD5E1] rounded-3xl bg-[#FAFBFD] space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-white border border-[#E2E8F0] flex items-center justify-center mx-auto text-[#94A3B8]">
                <Package className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-extrabold text-[#0F172A]">
                Nenhum produto cadastrado ainda
              </h3>
              <p className="text-xs text-[#64748B] max-w-sm mx-auto">
                Este catálogo é isolado exclusivamente para este parceiro. Clique em{' '}
                <strong>+ Novo produto</strong> para adicionar o primeiro item.
              </p>
              <button
                type="button"
                onClick={openCreateProduto}
                className="h-9 px-4 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Cadastrar primeiro produto</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {produtos.map((p) => {
                const thumbSrc =
                  p.imagem_url ||
                  getDefaultCategoryImage({
                    nome: p.nome,
                    categoria: p.categoria,
                    segment: effectiveTipo,
                  });
                return (
                <div
                  key={p.id}
                  className="border border-[#E6E9EF] rounded-2xl overflow-hidden bg-white flex flex-col"
                >
                  <div className="h-36 w-full bg-[#F1F5F9] flex items-center justify-center overflow-hidden relative">
                    <img
                      src={thumbSrc}
                      alt={p.nome}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-white/95 text-[#0052FF] text-[10px] font-extrabold shadow-xs">
                      {p.categoria}
                    </span>
                  </div>

                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                          {p.nome}
                        </h3>
                        {p.sku && (
                          <p className="text-[10.5px] font-mono text-[#64748B]">
                            SKU: {p.sku}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditProduto(p)}
                          className="h-7 px-2 rounded-lg border border-[#DCE2EC] bg-[#F8FAFC] hover:bg-blue-50 hover:border-blue-300 text-[#0F172A] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="Editar produto"
                        >
                          <Edit3 className="w-3 h-3 text-[#0052FF]" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === p.id}
                          onClick={() => void handleDeleteProduto(p)}
                          className="h-7 w-7 rounded-lg text-[#94A3B8] hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          aria-label={`Excluir ${p.nome}`}
                        >
                          {deletingId === p.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {p.descricao && (
                      <p className="text-xs text-[#64748B] line-clamp-2 flex-1">
                        {p.descricao}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9] mt-auto">
                      <span className="text-[11px] text-[#64748B] tabular-nums">
                        {p.unidade} · Est:{' '}
                        <strong className="text-[#0F172A]">
                          {p.estoque_disponivel ?? '—'}
                        </strong>
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                        {formatBRL(p.preco)}
                      </span>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* COMBOS PROMOCIONAIS */}
      {subTab === 'combos' && (
        <div className="space-y-4">
          {workspace.combos.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-[#CBD5E1] rounded-3xl bg-[#FAFBFD] space-y-2">
              <Sparkles className="w-7 h-7 text-[#94A3B8] mx-auto" />
              <p className="text-sm font-extrabold text-[#0F172A]">
                Nenhum combo promocional cadastrado ainda
              </p>
              <p className="text-xs text-[#64748B]">
                Crie combos promocionais exclusivos para este parceiro.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {workspace.combos.map((combo: PartnerCombo) => (
                <div
                  key={combo.id}
                  className="border border-emerald-200 bg-emerald-50/30 rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-extrabold">
                        <Tag className="w-2.5 h-2.5" />
                        <span>COMBO PROMOCIONAL</span>
                      </span>
                      <h3 className="text-sm font-extrabold text-[#0F172A] mt-1">
                        {combo.nome}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        deleteCombo(parceiroId, combo.id);
                        onChanged();
                        toast.success('Combo removido.');
                      }}
                      className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      aria-label={`Remover ${combo.nome}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {combo.descricao && (
                    <p className="text-xs text-[#475569]">{combo.descricao}</p>
                  )}
                  <ul className="space-y-1 text-xs text-[#334155]">
                    {combo.itens_incluidos.map((it, idx) => (
                      <li key={idx} className="font-medium">
                        • {it.quantidade}x {it.nome}
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-baseline justify-between pt-2 border-t border-emerald-200/70">
                    <span className="text-xs text-[#64748B] line-through tabular-nums">
                      {combo.preco_original > combo.preco_promocional
                        ? formatBRL(combo.preco_original)
                        : ''}
                    </span>
                    <span className="text-lg font-extrabold text-[#15803D] tabular-nums">
                      {formatBRL(combo.preco_promocional)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CATEGORIAS */}
      {subTab === 'categorias' && (
        <div className="space-y-4">
          <div className="bg-[#FAFBFD] border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#475569]">
              Criar nova categoria
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={inlineCatNome}
                onChange={(e) => setInlineCatNome(e.target.value)}
                placeholder={placeholders.categoria}
                className="sm:col-span-2 h-9 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs"
              />
              <select
                value={inlineCatFluxo}
                onChange={(e) => setInlineCatFluxo(e.target.value as CategoryFlowType)}
                className="h-9 px-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs"
              >
                {CATEGORY_FLOW_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                value={inlineCatDest}
                onChange={(e) => setInlineCatDest(e.target.value as PrintDestination)}
                className="h-9 px-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs"
              >
                {PRINT_DESTINATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => handleCreateInlineCategory('standalone')}
              className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar categoria</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {workspace.categorias.map((cat) => (
              <div
                key={cat.id}
                className="p-4 rounded-2xl border border-[#E6E9EF] bg-white space-y-1"
              >
                <h4 className="text-sm font-extrabold text-[#0F172A]">{cat.nome}</h4>
                <p className="text-[11px] text-[#64748B]">
                  Fluxo: <strong>{getCategoryFlowLabel(cat.tipo_fluxo)}</strong>
                </p>
                <p className="text-[11px] text-[#64748B]">
                  Impressão: <strong>{getPrintDestinationLabel(cat.destino_impressao)}</strong>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PIZZA ADMIN: TABELA CATEGORIA × TAMANHO + EDITAR/EXCLUIR EM TUDO */}
      {subTab === 'pizza' && isPizzaria && (
        <div className="space-y-4">
          {/* Categorias de Preço (Tabela) */}
          <div className="bg-[#FFF7ED] border border-orange-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1.5">
              <p className="text-xs font-extrabold uppercase tracking-wider text-orange-950">
                Categorias de Preço (Tabela × Tamanho)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {pizzaCategorias.map((cat) => (
                  <span
                    key={cat}
                    className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${categoryBadgeClass(cat)}`}
                  >
                    {cat}
                  </span>
                ))}
              </div>
            </div>
            <form onSubmit={handleAddPizzaCategoria} className="flex items-center gap-1.5 shrink-0">
              <input
                type="text"
                value={newPizzaCatName}
                onChange={(e) => setNewPizzaCatName(e.target.value)}
                placeholder="Nova categoria (ex: Doce)"
                className="h-8 w-44 px-2.5 rounded-lg border border-orange-300 bg-white text-xs"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Criar</span>
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* TAMANHOS (PIZZA_TAMANHOS) */}
            <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
                  Tamanhos ({workspace.pizza_tamanhos.length})
                </h3>
                {editingTamanhoId && (
                  <button
                    type="button"
                    onClick={resetTamanhoForm}
                    className="text-[11px] font-bold text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {workspace.pizza_tamanhos.map((t) => (
                  <div
                    key={t.id}
                    className={`p-3 rounded-xl border text-xs space-y-2 ${
                      editingTamanhoId === t.id
                        ? 'bg-orange-100/70 border-orange-500'
                        : 'bg-[#FFF7ED] border-orange-200/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-extrabold text-[#0F172A]">{t.nome}</p>
                        <p className="text-[10.5px] text-[#64748B] tabular-nums">
                          {t.fatias} fatias · até {t.max_sabores}{' '}
                          {t.max_sabores === 1 ? 'sabor' : 'sabores'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditTamanho(t)}
                          title={`Editar ${t.nome}`}
                          aria-label={`Editar tamanho ${t.nome}`}
                          className="h-7 w-7 rounded-lg bg-white border border-orange-200 text-[#0F172A] hover:border-orange-500 hover:text-orange-700 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTamanho(t)}
                          title={`Excluir ${t.nome}`}
                          aria-label={`Excluir tamanho ${t.nome}`}
                          className="h-7 w-7 rounded-lg bg-white border border-orange-200 text-[#94A3B8] hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {pizzaCategorias.map((cat) => (
                        <span
                          key={cat}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold tabular-nums ${categoryBadgeClass(cat)}`}
                        >
                          {cat}: {formatBRL(getPizzaPriceForCategory(t, cat))}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleSaveTamanho} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
                <input
                  type="text"
                  required
                  value={tamNome}
                  onChange={(e) => setTamNome(e.target.value)}
                  placeholder="Nome (ex: Grande, Gigante)"
                  className="w-full h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min="1"
                    value={tamFatias}
                    onChange={(e) => setTamFatias(e.target.value)}
                    placeholder="Fatias"
                    className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    max="4"
                    value={tamMaxSabores}
                    onChange={(e) => setTamMaxSabores(e.target.value)}
                    placeholder="Máx sabores"
                    className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-bold uppercase text-[#64748B]">
                    Preços por categoria (R$)
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {pizzaCategorias.map((cat) => (
                      <label key={cat} className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-[#475569]">
                        <span className="truncate">{cat}</span>
                        <input
                          type="number"
                          step="0.50"
                          min="0"
                          value={tamPrecos[cat] ?? ''}
                          onChange={(e) =>
                            setTamPrecos((prev) => ({ ...prev, [cat]: e.target.value }))
                          }
                          placeholder="0,00"
                          className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums font-bold text-[#0F172A]"
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {editingTamanhoId && (
                    <button
                      type="button"
                      onClick={resetTamanhoForm}
                      className="h-8 px-3 rounded-lg border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 h-8 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {editingTamanhoId ? 'Salvar tamanho' : '+ Adicionar tamanho'}
                  </button>
                </div>
              </form>
            </div>

            {/* SABORES (POR CATEGORIA DE PREÇO — SEM PREÇO AVULSO) */}
            <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
                  Sabores ({workspace.pizza_sabores.length})
                </h3>
                {editingSaborId && (
                  <button
                    type="button"
                    onClick={resetSaborForm}
                    className="text-[11px] font-bold text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {workspace.pizza_sabores.map((s) => {
                  const cat = normalizePizzaCategoryName(s.categoria);
                  return (
                    <div
                      key={s.id}
                      className={`p-2.5 rounded-xl border flex items-start justify-between text-xs gap-2 ${
                        editingSaborId === s.id
                          ? 'bg-orange-100/70 border-orange-500'
                          : 'bg-[#FAFBFD] border-[#E6E9EF]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-extrabold text-[#0F172A] truncate">{s.nome}</p>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${categoryBadgeClass(cat)}`}
                          >
                            {cat}
                          </span>
                        </div>
                        {s.descricao && (
                          <p className="text-[10.5px] text-[#64748B] line-clamp-2">
                            {s.descricao}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditSabor(s)}
                          title={`Editar ${s.nome}`}
                          aria-label={`Editar sabor ${s.nome}`}
                          className="h-7 w-7 rounded-lg bg-white border border-[#DCE2EC] text-[#0F172A] hover:border-orange-500 hover:text-orange-700 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSabor(s)}
                          title={`Excluir ${s.nome}`}
                          aria-label={`Excluir sabor ${s.nome}`}
                          className="h-7 w-7 rounded-lg bg-white border border-[#DCE2EC] text-[#94A3B8] hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleSaveSabor} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
                <input
                  type="text"
                  required
                  value={saborNome}
                  onChange={(e) => setSaborNome(e.target.value)}
                  placeholder={placeholders.nome}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
                />
                <input
                  type="text"
                  value={saborDesc}
                  onChange={(e) => setSaborDesc(e.target.value)}
                  placeholder={placeholders.descricao}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
                />
                <select
                  value={saborCategoria}
                  onChange={(e) => setSaborCategoria(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold"
                >
                  {pizzaCategorias.map((cat) => (
                    <option key={cat} value={cat}>
                      Categoria de preço: {cat}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5">
                  {editingSaborId && (
                    <button
                      type="button"
                      onClick={resetSaborForm}
                      className="h-8 px-3 rounded-lg border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 h-8 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {editingSaborId ? 'Salvar sabor' : '+ Adicionar sabor'}
                  </button>
                </div>
              </form>
            </div>

            {/* BORDAS (PIZZA_BORDAS) */}
            <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
                  Bordas ({workspace.pizza_bordas.length})
                </h3>
                {editingBordaId && (
                  <button
                    type="button"
                    onClick={resetBordaForm}
                    className="text-[11px] font-bold text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {workspace.pizza_bordas.map((b) => (
                  <div
                    key={b.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between text-xs gap-2 ${
                      editingBordaId === b.id
                        ? 'bg-orange-100/70 border-orange-500'
                        : 'bg-[#FAFBFD] border-[#E6E9EF]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-extrabold text-[#0F172A] truncate">{b.nome}</p>
                      <p className="font-bold text-[#15803D] tabular-nums text-[11px]">
                        {b.preco === 0 ? 'R$ 0,00' : `+ ${formatBRL(b.preco)}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditBorda(b)}
                        title={`Editar ${b.nome}`}
                        aria-label={`Editar borda ${b.nome}`}
                        className="h-7 w-7 rounded-lg bg-white border border-[#DCE2EC] text-[#0F172A] hover:border-orange-500 hover:text-orange-700 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBorda(b)}
                        title={`Excluir ${b.nome}`}
                        aria-label={`Excluir borda ${b.nome}`}
                        className="h-7 w-7 rounded-lg bg-white border border-[#DCE2EC] text-[#94A3B8] hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleSaveBorda} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    type="text"
                    required
                    value={bordaNome}
                    onChange={(e) => setBordaNome(e.target.value)}
                    placeholder="Ex: Catupiry"
                    className="col-span-2 h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
                  />
                  <input
                    type="number"
                    step="0.50"
                    min="0"
                    value={bordaPreco}
                    onChange={(e) => setBordaPreco(e.target.value)}
                    placeholder="R$"
                    className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                  />
                </div>
                <div className="flex gap-1.5">
                  {editingBordaId && (
                    <button
                      type="button"
                      onClick={resetBordaForm}
                      className="h-8 px-3 rounded-lg border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 h-8 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {editingBordaId ? 'Salvar borda' : '+ Adicionar borda'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Produto (CRUD REAL + Auto-enquadramento 800x800) */}
      {showProdModal && (
        <div
          className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingProd) setShowProdModal(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSaveProduct(e)}
            className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between bg-[#F8FAFC]">
              <div>
                <h3 className="text-sm font-extrabold text-[#0F172A]">
                  {editingProduto ? `Editar produto: ${editingProduto.nome}` : 'Novo produto no catálogo'}
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Isolado exclusivamente em <code>parceiro_id: {parceiroId}</code>
                </p>
              </div>
              <button
                type="button"
                disabled={savingProd}
                onClick={() => setShowProdModal(false)}
                className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {prodError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{prodError}</span>
                </div>
              )}

              <div className="space-y-3 p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-[#0F172A]">
                      Fotos do item (até 3 fotos)
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      Sem foto, exibimos automaticamente uma imagem padrão da categoria na vitrine.
                    </p>
                  </div>
                  {!prodImagemUrl && (
                    <img
                      src={getDefaultCategoryImage({
                        nome: prodNome,
                        categoria: prodCategoria,
                        segment: effectiveTipo,
                      })}
                      alt="Imagem padrão"
                      className="w-11 h-11 rounded-lg object-cover border border-[#CBD5E1] shrink-0"
                    />
                  )}
                </div>

                <AutoCropImageUploader
                  parceiroId={parceiroId}
                  kind="produto"
                  label="Foto 1 (Principal)"
                  produtoId={editingProduto?.id || null}
                  value={prodImagemUrl}
                  onChangeUrl={setProdImagemUrl}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <AutoCropImageUploader
                    parceiroId={parceiroId}
                    kind="produto"
                    label="Foto 2 (Opcional)"
                    produtoId={editingProduto?.id ? `${editingProduto.id}-2` : null}
                    value={prodImagemUrl2}
                    onChangeUrl={setProdImagemUrl2}
                  />
                  <AutoCropImageUploader
                    parceiroId={parceiroId}
                    kind="produto"
                    label="Foto 3 (Opcional)"
                    produtoId={editingProduto?.id ? `${editingProduto.id}-3` : null}
                    value={prodImagemUrl3}
                    onChangeUrl={setProdImagemUrl3}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-bold text-[#334155]">Nome *</label>
                  <input
                    type="text"
                    required
                    value={prodNome}
                    onChange={(e) => setProdNome(e.target.value)}
                    placeholder={placeholders.nome}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0052FF]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#334155]">SKU</label>
                  <input
                    type="text"
                    value={prodSku}
                    onChange={(e) => setProdSku(e.target.value)}
                    placeholder={placeholders.sku}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm font-mono focus:outline-none focus:border-[#0052FF]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#334155]">Preço (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={prodPreco}
                    onChange={(e) => setProdPreco(e.target.value)}
                    placeholder="0,00"
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#334155]">Unidade *</label>
                  <input
                    type="text"
                    required
                    value={prodUnidade}
                    onChange={(e) => setProdUnidade(e.target.value)}
                    placeholder={placeholders.unidade}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#334155]">Estoque</label>
                  <input
                    type="number"
                    min="0"
                    value={prodEstoque}
                    onChange={(e) => setProdEstoque(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#334155]">Categoria</label>
                  <button
                    type="button"
                    onClick={() => setShowInlineCat((v) => !v)}
                    className="text-[11px] font-extrabold text-[#0052FF] hover:underline cursor-pointer"
                  >
                    + Nova categoria inline
                  </button>
                </div>
                <select
                  value={prodCategoria}
                  onChange={(e) => setProdCategoria(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
                >
                  {workspace.categorias.map((c) => (
                    <option key={c.id} value={c.nome}>
                      {c.nome} ({getPrintDestinationLabel(c.destino_impressao)})
                    </option>
                  ))}
                  {prodCategoria &&
                    !workspace.categorias.some((c) => c.nome === prodCategoria) && (
                      <option value={prodCategoria}>{prodCategoria}</option>
                    )}
                </select>
              </div>

              {showInlineCat && (
                <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2">
                  <input
                    type="text"
                    value={inlineCatNome}
                    onChange={(e) => setInlineCatNome(e.target.value)}
                    placeholder="Nome da nova categoria"
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={inlineCatFluxo}
                      onChange={(e) => setInlineCatFluxo(e.target.value as CategoryFlowType)}
                      className="h-9 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    >
                      {CATEGORY_FLOW_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={inlineCatDest}
                      onChange={(e) => setInlineCatDest(e.target.value as PrintDestination)}
                      className="h-9 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    >
                      {PRINT_DESTINATION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCreateInlineCategory('produto')}
                    className="h-8 px-3 rounded-lg bg-[#0052FF] text-white text-xs font-bold cursor-pointer"
                  >
                    Criar e selecionar
                  </button>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-bold text-[#334155]">Descrição</label>
                <textarea
                  rows={2}
                  value={prodDesc}
                  onChange={(e) => setProdDesc(e.target.value)}
                  placeholder={placeholders.descricao}
                  className="w-full p-3 rounded-xl border border-[#CBD5E1] text-sm resize-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-[#F8FAFC] flex justify-end gap-2">
              <button
                type="button"
                disabled={savingProd}
                onClick={() => setShowProdModal(false)}
                className="h-10 px-4 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingProd}
                className="h-10 px-5 rounded-xl bg-[#0052FF] hover:bg-[#0041CC] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {savingProd && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{editingProduto ? 'Salvar alterações' : 'Salvar produto'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Novo Combo Promocional */}
      {showComboModal && (
        <div
          className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowComboModal(false);
          }}
        >
          <form
            onSubmit={handleSaveCombo}
            className="w-full max-w-lg bg-white rounded-3xl border border-[#E6E9EF] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between bg-[#F8FAFC]">
              <h3 className="text-sm font-extrabold text-[#0F172A]">
                Novo Combo Promocional
              </h3>
              <button
                type="button"
                onClick={() => setShowComboModal(false)}
                className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#334155]">Categoria</label>
                  <button
                    type="button"
                    onClick={() => setShowInlineCat((v) => !v)}
                    className="text-[11px] font-extrabold text-[#0052FF] hover:underline cursor-pointer"
                  >
                    + Nova categoria inline
                  </button>
                </div>
                <select
                  value={comboCatId}
                  onChange={(e) => setComboCatId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
                >
                  {workspace.categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
              </div>

              {showInlineCat && (
                <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2">
                  <input
                    type="text"
                    value={inlineCatNome}
                    onChange={(e) => setInlineCatNome(e.target.value)}
                    placeholder="Nome da nova categoria"
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={inlineCatFluxo}
                      onChange={(e) => setInlineCatFluxo(e.target.value as CategoryFlowType)}
                      className="h-9 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    >
                      {CATEGORY_FLOW_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={inlineCatDest}
                      onChange={(e) => setInlineCatDest(e.target.value as PrintDestination)}
                      className="h-9 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    >
                      {PRINT_DESTINATION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCreateInlineCategory('combo')}
                    className="h-8 px-3 rounded-lg bg-[#0052FF] text-white text-xs font-bold cursor-pointer"
                  >
                    Criar e selecionar
                  </button>
                </div>
              )}

              <input
                type="text"
                required
                value={comboNome}
                onChange={(e) => setComboNome(e.target.value)}
                placeholder="Nome do combo"
                className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  value={comboPrecoOrig}
                  onChange={(e) => setComboPrecoOrig(e.target.value)}
                  placeholder="Preço original R$"
                  className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
                />
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  required
                  value={comboPrecoPromo}
                  onChange={(e) => setComboPrecoPromo(e.target.value)}
                  placeholder="Preço promocional R$"
                  className="h-10 px-3 rounded-xl border border-emerald-400 text-sm tabular-nums font-bold"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#334155]">Itens incluídos</label>
                  <button
                    type="button"
                    onClick={() =>
                      setComboItens((prev) => [...prev, { nome: '', quantidade: 1 }])
                    }
                    className="text-[11px] font-bold text-[#0052FF] cursor-pointer"
                  >
                    + Adicionar item
                  </button>
                </div>
                {comboItens.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      value={item.quantidade}
                      onChange={(e) =>
                        setComboItens((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? { ...it, quantidade: Math.max(1, Number(e.target.value) || 1) }
                              : it
                          )
                        )
                      }
                      className="w-16 h-9 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                    />
                    <input
                      type="text"
                      value={item.nome}
                      onChange={(e) =>
                        setComboItens((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, nome: e.target.value } : it
                          )
                        )
                      }
                      placeholder={placeholders.comboItem}
                      className="flex-1 h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs"
                    />
                  </div>
                ))}
              </div>

              <textarea
                rows={2}
                value={comboDesc}
                onChange={(e) => setComboDesc(e.target.value)}
                placeholder="Descrição da promoção"
                className="w-full p-3 rounded-xl border border-[#CBD5E1] text-sm resize-none"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-[#F8FAFC] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComboModal(false)}
                className="h-9 px-4 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
              >
                Salvar combo
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
