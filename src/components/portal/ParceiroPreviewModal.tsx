import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Box,
  CheckCircle2,
  Clock,
  Flame,
  Heart,
  MapPin,
  Package,
  RefreshCw,
  Scale,
  Scissors,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import {
  buildDemoProdutosForParceiro,
  FAVORITOS_MAX_POR_PARCEIRO,
  getTipoPreviewMeta,
  portalListarProdutosParceiro,
  portalSeedFavoritos,
  portalToggleFavorito,
  readLocalFavorites,
  saveLocalFavorites,
  type PortalParceiro,
  type PortalProduto,
} from '../../lib/portalApi';
import {
  getStoreOpenStatus,
  readPartnerWorkspace,
  type PizzaBuildSelection,
} from '../../lib/partnerConfigApi';
import { PizzaBuilderModal } from './PizzaBuilderModal';

interface ParceiroPreviewModalProps {
  parceiro: PortalParceiro | null;
  clienteId?: string | null;
  onClose: () => void;
  onFavoritesChange?: (parceiroId: string, favoriteIds: string[]) => void;
}

const PIZZA_BORDAS = ['Tradicional', 'Catupiry', 'Cheddar', 'Chocolate'];

export const ParceiroPreviewModal: React.FC<ParceiroPreviewModalProps> = ({
  parceiro,
  clienteId,
  onClose,
  onFavoritesChange,
}) => {
  const [produtos, setProdutos] = useState<PortalProduto[]>([]);
  const [loading, setLoading] = useState(false);
  const [dataSource, setDataSource] = useState<'rpc' | 'demo'>('rpc');
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [limitWarning, setLimitWarning] = useState<string | null>(null);
  const [selectedBorda, setSelectedBorda] = useState<string>('Tradicional');
  const [meioAMeioAtivo, setMeioAMeioAtivo] = useState(false);
  const [comTrocaVasilhame, setComTrocaVasilhame] = useState(true);
  const [isPizzaBuilderOpen, setIsPizzaBuilderOpen] = useState(false);
  const [lastBuiltPizza, setLastBuiltPizza] = useState<PizzaBuildSelection | null>(null);

  useEffect(() => {
    if (!parceiro) return;
    let active = true;
    setLimitWarning(null);
    setLoading(true);
    setSelectedBorda('Tradicional');
    setMeioAMeioAtivo(false);
    setComTrocaVasilhame(true);

    const loadPreview = async () => {
      try {
        let loadedProducts: PortalProduto[] = [];
        let source: 'rpc' | 'demo' = 'rpc';

        const isUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            parceiro.id
          );

        if (isUuid || !parceiro.id.startsWith('demo-')) {
          const res = await portalListarProdutosParceiro(parceiro.id);
          if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
            loadedProducts = res.data;
            source = 'rpc';
          }
        }

        if (loadedProducts.length === 0) {
          loadedProducts = buildDemoProdutosForParceiro(parceiro);
          source = 'demo';
        }

        // Favoritos: inicializa com o que veio do banco ou cache local
        const favFromProducts = loadedProducts
          .filter((p) => p.favorito)
          .map((p) => p.id);
        let initialFavs =
          favFromProducts.length > 0
            ? favFromProducts
            : clienteId
              ? readLocalFavorites(clienteId, parceiro.id)
              : [];

        // Se cliente está logado e ainda não tem favoritos neste parceiro,
        // dispara portal_seed_favoritos pelas últimas compras
        if (clienteId && initialFavs.length === 0) {
          const seedRes = await portalSeedFavoritos(clienteId, parceiro.id);
          if (seedRes.ok && Array.isArray(seedRes.data) && seedRes.data.length > 0) {
            initialFavs = seedRes.data;
            saveLocalFavorites(clienteId, parceiro.id, initialFavs);
          } else if (source === 'demo' && loadedProducts.length > 0) {
            // Seed leve em demo apenas para demonstrar o contador X/5
            const firstId = loadedProducts[0]?.id;
            if (firstId) {
              initialFavs = [firstId];
              saveLocalFavorites(clienteId, parceiro.id, initialFavs);
            }
          }
        }

        if (!active) return;
        const clampedFavs = Array.from(new Set(initialFavs)).slice(
          0,
          FAVORITOS_MAX_POR_PARCEIRO
        );
        setProdutos(loadedProducts);
        setDataSource(source);
        setFavoriteIds(clampedFavs);
        onFavoritesChange?.(parceiro.id, clampedFavs);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadPreview();
    return () => {
      active = false;
    };
  }, [parceiro?.id, clienteId]);

  const tipoMeta = useMemo(
    () => (parceiro ? getTipoPreviewMeta(parceiro.tipo_preview) : null),
    [parceiro]
  );

  if (!parceiro) return null;

  const isFavorite = (produtoId: string) => favoriteIds.includes(produtoId);

  const handleToggleFavorito = async (produto: PortalProduto) => {
    if (!clienteId) {
      toast.error('Entre na sua conta no portal para salvar favoritos.');
      return;
    }

    setLimitWarning(null);
    const currentlyFav = favoriteIds.includes(produto.id);

    // Otimismo controlado para evitar chamadas redundantes além do limite quando local
    if (
      !currentlyFav &&
      dataSource === 'demo' &&
      favoriteIds.length >= FAVORITOS_MAX_POR_PARCEIRO
    ) {
      const msg = `Limite atingido: máximo de ${FAVORITOS_MAX_POR_PARCEIRO} favoritos por parceiro. Remova um item para adicionar "${produto.nome}".`;
      setLimitWarning(msg);
      toast.error(msg);
      return;
    }

    setTogglingId(produto.id);
    try {
      const rpcRes = await portalToggleFavorito(
        clienteId,
        parceiro.id,
        produto.id
      );

      if (!rpcRes.ok) {
        if (rpcRes.limitReached) {
          const msg =
            rpcRes.error ||
            `Você já atingiu o limite máximo de ${FAVORITOS_MAX_POR_PARCEIRO} favoritos neste parceiro.`;
          setLimitWarning(msg);
          toast.error(msg);
          return;
        }

        // Fallback local apenas para lojas demo/preview sem registro correspondente no banco
        if (dataSource === 'demo' || parceiro.origem === 'demo') {
          const next = currentlyFav
            ? favoriteIds.filter((id) => id !== produto.id)
            : [...favoriteIds, produto.id].slice(0, FAVORITOS_MAX_POR_PARCEIRO);
          setFavoriteIds(next);
          saveLocalFavorites(clienteId, parceiro.id, next);
          onFavoritesChange?.(parceiro.id, next);
          toast.success(
            currentlyFav
              ? `${produto.nome} removido dos favoritos.`
              : `${produto.nome} salvo nos favoritos (${next.length}/${FAVORITOS_MAX_POR_PARCEIRO}).`
          );
          return;
        }

        toast.error(rpcRes.error || 'Não foi possível atualizar favorito.');
        return;
      }

      const nowFav = rpcRes.data?.favorito ?? !currentlyFav;
      const next = nowFav
        ? Array.from(new Set([...favoriteIds, produto.id]))
        : favoriteIds.filter((id) => id !== produto.id);

      setFavoriteIds(next);
      saveLocalFavorites(clienteId, parceiro.id, next);
      onFavoritesChange?.(parceiro.id, next);
      toast.success(
        nowFav
          ? `Favorito salvo (${next.length}/${FAVORITOS_MAX_POR_PARCEIRO}).`
          : 'Removido dos favoritos.'
      );
    } finally {
      setTogglingId(null);
    }
  };

  const ws = readPartnerWorkspace(parceiro.id, {
    nome: parceiro.nome,
    slug: parceiro.slug,
    descricao: parceiro.descricao_curta,
    tipo: parceiro.tipo_preview,
  });
  const openStatus = getStoreOpenStatus(ws.config);

  const coverStyle: React.CSSProperties = {
    backgroundImage: `radial-gradient(circle at 20% 25%, rgba(255,255,255,0.22) 0%, transparent 45%), linear-gradient(130deg, ${parceiro.cor_primaria} 0%, ${parceiro.cor_secundaria} 100%)`,
  };

  const storeHref = `/lojavirtual/${encodeURIComponent(parceiro.slug)}?origem=portal`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Prévia de ${parceiro.nome}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Capa / Header */}
        <div className="relative px-5 pt-5 pb-4 text-white shrink-0" style={coverStyle}>
          {parceiro.capa_url && (
            <img
              src={parceiro.capa_url}
              alt={parceiro.nome}
              className="absolute inset-0 w-full h-full object-cover opacity-35"
            />
          )}
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-md bg-white/20 backdrop-blur-xs text-[10px] font-extrabold uppercase tracking-wider">
                  {tipoMeta?.label || parceiro.categoria}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white/90 text-[#0F172A] text-[10px] font-bold">
                  {parceiro.cidade_base}
                </span>
                {dataSource === 'demo' && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-300 text-amber-950 text-[10px] font-extrabold">
                    Prévia DEMO
                  </span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight leading-snug">
                {parceiro.nome}
              </h2>
              <p className="text-xs text-white/90 line-clamp-2 max-w-lg">
                {parceiro.descricao_curta}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-xs text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="Fechar prévia"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="relative z-10 mt-3 flex items-center justify-between gap-3 flex-wrap text-[11px] font-semibold text-white/95">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Truck className="w-3.5 h-3.5" />
                <span>Taxa: {formatBRL(parceiro.taxa_entrega_padrao)}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>{parceiro.prazo_estimado}</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                <span>{parceiro.cidades_atendidas.join(', ')}</span>
              </span>
            </div>

            {clienteId && (
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold tabular-nums inline-flex items-center gap-1 ${
                  favoriteIds.length >= FAVORITOS_MAX_POR_PARCEIRO
                    ? 'bg-rose-500 text-white'
                    : 'bg-white text-[#0F172A]'
                }`}
              >
                <Heart className="w-3.5 h-3.5 fill-current text-rose-500" />
                <span>
                  {favoriteIds.length}/{FAVORITOS_MAX_POR_PARCEIRO} favoritos
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Conteúdo rolável */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#F8FAFC]">
          {/* Aviso de limite de favoritos */}
          {limitWarning && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{limitWarning}</span>
            </div>
          )}

          {/* Aviso de expediente fechado */}
          {!openStatus.aberto && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-extrabold">
                <Clock className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{openStatus.label}</span>
              </span>
              <span className="text-[11px]">{openStatus.detalhe}</span>
            </div>
          )}

          {/* Tempos de preparo configurados */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[#475569]">
            <span className="px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0]">
              Entrega: ~{ws.config.tempo_preparo_entrega_min} min
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0]">
              Retirada: ~{ws.config.tempo_preparo_retirada_min} min
            </span>
            {ws.config.formas_pagamento.pix && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                Aceita Pix
              </span>
            )}
          </div>

          {/* Barra específica do segmento */}
          {parceiro.tipo_preview === 'pizzaria' && (
            <div className="bg-white border border-orange-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold text-orange-950">
                  <Flame className="w-4 h-4 text-orange-600" />
                  <span>Personalização de Forno & Pizza</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-800 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-md">
                  <Clock className="w-3 h-3" />
                  <span>Tempo de forno: 12–15 min</span>
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsPizzaBuilderOpen(true)}
                className="w-full h-10 px-4 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Flame className="w-4 h-4" />
                <span>Montar pizza guiada (4 passos)</span>
              </button>

              {lastBuiltPizza && (
                <div className="p-3 rounded-xl bg-orange-50 border border-orange-200 text-xs space-y-0.5">
                  <p className="font-extrabold text-orange-950">
                    Última pizza montada: {formatBRL(lastBuiltPizza.preco_total)}
                  </p>
                  <p className="text-orange-900">{lastBuiltPizza.resumo_cozinha}</p>
                  {lastBuiltPizza.exclusoes.length > 0 && (
                    <p className="text-[11px] text-rose-700 font-semibold">
                      Exclusões: {lastBuiltPizza.exclusoes.join(', ')}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-[#475569] mr-1">
                  Borda recheada:
                </span>
                {PIZZA_BORDAS.map((borda) => (
                  <button
                    key={borda}
                    type="button"
                    onClick={() => setSelectedBorda(borda)}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                      selectedBorda === borda
                        ? 'bg-orange-600 text-white border-orange-600'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-orange-50'
                    }`}
                  >
                    {borda}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-[#334155]">
                <input
                  type="checkbox"
                  checked={meioAMeioAtivo}
                  onChange={(e) => setMeioAMeioAtivo(e.target.checked)}
                  className="w-4 h-4 accent-orange-600 cursor-pointer"
                />
                <span>Permitir montagem meio a meio (2 sabores na mesma pizza)</span>
              </label>
            </div>
          )}

          {parceiro.tipo_preview === 'distribuidora_gas' && (
            <div className="bg-white border border-sky-200 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold text-sky-950">
                  <ShieldCheck className="w-4 h-4 text-sky-600" />
                  <span>Botijões, Galões & Status da Rota</span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md">
                  <Truck className="w-3 h-3" />
                  <span>Previsão: 25–40 min</span>
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-[#334155]">
                  <input
                    type="checkbox"
                    checked={comTrocaVasilhame}
                    onChange={(e) => setComTrocaVasilhame(e.target.checked)}
                    className="w-4 h-4 accent-sky-600 cursor-pointer"
                  />
                  <span>Tenho vasilhame vazio para troca</span>
                </label>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Cilindros inspecionados e lacrados</span>
                </span>
              </div>
            </div>
          )}

          {parceiro.tipo_preview === 'aviario' && (
            <div className="bg-white border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-950">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span>Padrão de Kits & Rastreabilidade por Lote</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap text-[11px] font-bold text-emerald-900">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200">
                  <Scale className="w-3 h-3" />
                  <span>Peso médio conferido</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200">
                  <Scissors className="w-3 h-3" />
                  <span>Limpeza & preparo</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200">
                  <Box className="w-3 h-3" />
                  <span>Lote ativo</span>
                </span>
              </div>
            </div>
          )}

          {/* Lista de Produtos */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <Package className="w-4 h-4 text-[#0052FF]" />
                <span>
                  {parceiro.tipo_preview === 'pizzaria'
                    ? 'Cardápio'
                    : parceiro.tipo_preview === 'distribuidora_gas'
                      ? 'Botijões & Galões'
                      : parceiro.tipo_preview === 'aviario'
                        ? 'Kits & Aves'
                        : 'Itens do catálogo'}
                </span>
              </h3>
              <span className="text-[11px] font-semibold text-[#64748B] tabular-nums">
                {produtos.length} {produtos.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2">
                <div className="w-6 h-6 border-2 border-[#0052FF] border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-semibold text-[#64748B]">
                  Carregando catálogo do parceiro...
                </span>
              </div>
            ) : produtos.length === 0 ? (
              <div className="bg-white border border-[#E6E9EF] rounded-2xl p-8 text-center space-y-2">
                <Store className="w-8 h-8 text-[#94A3B8] mx-auto" />
                <p className="text-xs font-bold text-[#475569]">
                  Este parceiro ainda não possui itens cadastrados no portal.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {produtos.map((prod) => {
                  const fav = isFavorite(prod.id);
                  const isBusy = togglingId === prod.id;
                  return (
                    <div
                      key={prod.id}
                      className={`bg-white border rounded-2xl p-4 transition-colors ${
                        fav ? 'border-rose-300 bg-rose-50/20' : 'border-[#E6E9EF]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm font-extrabold text-[#0F172A]">
                              {prod.nome}
                            </h4>
                            <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#475569] text-[10px] font-bold">
                              {prod.categoria}
                            </span>
                            {fav && (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-extrabold">
                                Favorito
                              </span>
                            )}
                          </div>
                          {prod.descricao && (
                            <p className="text-xs text-[#64748B] leading-relaxed">
                              {prod.descricao}
                            </p>
                          )}

                          {/* Metadados específicos do segmento */}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {parceiro.tipo_preview === 'pizzaria' && (
                              <>
                                <span className="px-2 py-0.5 rounded-md bg-orange-50 text-orange-900 border border-orange-200 text-[10.5px] font-bold">
                                  Tamanho: {prod.tamanho || prod.variacao || 'Grande'}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-orange-50 text-orange-900 border border-orange-200 text-[10.5px] font-bold">
                                  Borda: {selectedBorda}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 text-[10.5px] font-bold">
                                  {meioAMeioAtivo ? 'Meio a meio ativo' : '1 sabor'}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                                  {prod.tempo_forno || '12–15 min'}
                                </span>
                              </>
                            )}

                            {parceiro.tipo_preview === 'distribuidora_gas' && (
                              <>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 border border-sky-200 text-[10.5px] font-bold">
                                  <RefreshCw className="w-2.5 h-2.5" />
                                  <span>
                                    {comTrocaVasilhame
                                      ? 'Com troca de vasilhame'
                                      : 'Sem vasilhame (casco incluso)'}
                                  </span>
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                                  {prod.status_cilindro || 'Cilindro lacrado'}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                                  {prod.previsao_rota || parceiro.prazo_estimado}
                                </span>
                              </>
                            )}

                            {parceiro.tipo_preview === 'aviario' && (
                              <>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10.5px] font-bold">
                                  Peso médio: {prod.peso_medio || '2,2 kg'}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10.5px] font-bold">
                                  {prod.limpeza_preparo || 'Limpo e pronto'}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10.5px] font-bold tabular-nums">
                                  Lote: {prod.lote || 'LT-ATIVO'}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold tabular-nums ${
                                    prod.disponivel
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {prod.disponivel
                                    ? prod.estoque_disponivel !== null
                                      ? `${prod.estoque_disponivel} em estoque`
                                      : 'Disponível'
                                    : 'Sem estoque'}
                                </span>
                              </>
                            )}

                            {parceiro.tipo_preview === 'padrao' && prod.variacao && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10.5px] font-semibold">
                                {prod.variacao}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <span className="text-sm sm:text-base font-extrabold text-[#15803D] tabular-nums">
                            {formatBRL(prod.preco)}
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleFavorito(prod)}
                            title={
                              clienteId
                                ? fav
                                  ? 'Remover dos favoritos'
                                  : `Favoritar (${favoriteIds.length}/${FAVORITOS_MAX_POR_PARCEIRO})`
                                : 'Entre na sua conta para favoritar'
                            }
                            className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 transition-colors ${
                              fav
                                ? 'bg-rose-500 border-rose-500 text-white hover:bg-rose-600'
                                : 'bg-white border-[#DCE2EC] text-[#475569] hover:border-rose-300 hover:text-rose-600'
                            }`}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${fav ? 'fill-current' : ''}`}
                            />
                            <span>{fav ? 'Favorito' : 'Favoritar'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-white flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
          >
            Fechar
          </button>
          <a
            href={storeHref}
            className="h-10 px-5 rounded-xl bg-[#0F172A] hover:bg-[#0052FF] text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
          >
            <span>Abrir loja completa</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      <PizzaBuilderModal
        open={isPizzaBuilderOpen}
        parceiroId={parceiro.id}
        parceiroNome={parceiro.nome}
        allowAdminCreate={false}
        confirmLabel="Confirmar montagem"
        onClose={() => setIsPizzaBuilderOpen(false)}
        onConfirm={(sel) => {
          setLastBuiltPizza(sel);
          toast.success(`Pizza montada: ${formatBRL(sel.preco_total)}`);
        }}
      />
    </div>
  );
};
