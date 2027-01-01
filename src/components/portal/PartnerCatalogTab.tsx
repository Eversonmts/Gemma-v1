import React, { useState } from 'react';
import {
  Flame,
  Layers,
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
  addOrUpdateCatalogItem,
  addOrUpdateCombo,
  CATEGORY_FLOW_OPTIONS,
  createInlinePartnerCategory,
  deleteCatalogItem,
  deleteCombo,
  getCategoryFlowLabel,
  getPrintDestinationLabel,
  PRINT_DESTINATION_OPTIONS,
  savePizzaBorda,
  savePizzaSabor,
  savePizzaTamanho,
  type CategoryFlowType,
  type PartnerCatalogItem,
  type PartnerCategory,
  type PartnerCombo,
  type PartnerComboItem,
  type PartnerWorkspaceState,
  type PrintDestination,
} from '../../lib/partnerConfigApi';

interface PartnerCatalogTabProps {
  parceiroId: string;
  workspace: PartnerWorkspaceState;
  isPizzaria: boolean;
  onChanged: () => void;
}

export const PartnerCatalogTab: React.FC<PartnerCatalogTabProps> = ({
  parceiroId,
  workspace,
  isPizzaria,
  onChanged,
}) => {
  const [subTab, setSubTab] = useState<'produtos' | 'combos' | 'categorias' | 'pizza'>('produtos');

  // Novo produto modal
  const [showProdModal, setShowProdModal] = useState(false);
  const [prodNome, setProdNome] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPreco, setProdPreco] = useState('');
  const [prodVariacao, setProdVariacao] = useState('');
  const [prodCatId, setProdCatId] = useState(workspace.categorias[0]?.id || '');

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

  // Criação inline de categoria (reutilizável em produto, combo e aba categorias)
  const [showInlineCat, setShowInlineCat] = useState(false);
  const [inlineCatNome, setInlineCatNome] = useState('');
  const [inlineCatFluxo, setInlineCatFluxo] = useState<CategoryFlowType>('padrao');
  const [inlineCatDest, setInlineCatDest] = useState<PrintDestination>('cozinha');

  // Pizza admin inputs
  const [tamNome, setTamNome] = useState('');
  const [tamFatias, setTamFatias] = useState('8');
  const [tamMaxSabores, setTamMaxSabores] = useState('2');
  const [tamPreco, setTamPreco] = useState('56');

  const [bordaNome, setBordaNome] = useState('');
  const [bordaPreco, setBordaPreco] = useState('8');

  const [saborNome, setSaborNome] = useState('');
  const [saborDesc, setSaborDesc] = useState('');
  const [saborAdicional, setSaborAdicional] = useState('0');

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
    if (target === 'produto') setProdCatId(created.id);
    if (target === 'combo') setComboCatId(created.id);
    setInlineCatNome('');
    setShowInlineCat(false);
    onChanged();
    toast.success(`Categoria "${created.nome}" criada na hora!`);
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!prodNome.trim()) {
      toast.error('Informe o nome do produto.');
      return;
    }
    const cat: PartnerCategory | undefined =
      workspace.categorias.find((c) => c.id === prodCatId) || workspace.categorias[0];
    addOrUpdateCatalogItem(parceiroId, {
      categoria_id: cat?.id || 'geral',
      categoria_nome: cat?.nome || 'Catálogo',
      nome: prodNome,
      descricao: prodDesc,
      preco: Number(prodPreco.replace(',', '.')) || 0,
      variacao: prodVariacao || 'Unidade',
      estoque_atual: null,
      ativo: true,
    });
    setProdNome('');
    setProdDesc('');
    setProdPreco('');
    setProdVariacao('');
    setShowProdModal(false);
    onChanged();
    toast.success('Produto salvo no catálogo!');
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

  const handleAddTamanho = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tamNome.trim()) return;
    savePizzaTamanho(parceiroId, {
      nome: tamNome,
      fatias: Number(tamFatias) || 8,
      max_sabores: Number(tamMaxSabores) || 2,
      preco_base: Number(tamPreco.replace(',', '.')) || 0,
      ativo: true,
    });
    setTamNome('');
    onChanged();
    toast.success('Tamanho adicionado!');
  };

  const handleAddBorda = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bordaNome.trim()) return;
    savePizzaBorda(parceiroId, {
      nome: bordaNome,
      preco: Number(bordaPreco.replace(',', '.')) || 0,
      ativo: true,
    });
    setBordaNome('');
    onChanged();
    toast.success('Borda adicionada!');
  };

  const handleAddSabor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saborNome.trim()) return;
    savePizzaSabor(parceiroId, {
      nome: saborNome,
      descricao: saborDesc,
      categoria: 'Cardápio',
      preco_adicional: Number(saborAdicional.replace(',', '.')) || 0,
      ativo: true,
    });
    setSaborNome('');
    setSaborDesc('');
    setSaborAdicional('0');
    onChanged();
    toast.success('Sabor adicionado!');
  };

  return (
    <div className="space-y-5">
      {/* Sub-abas */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'produtos', label: `Produtos (${workspace.produtos.length})`, icon: Package },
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
              onClick={() => {
                setProdCatId(workspace.categorias[0]?.id || '');
                setShowInlineCat(false);
                setShowProdModal(true);
              }}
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

      {/* PRODUTOS */}
      {subTab === 'produtos' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {workspace.produtos.map((p: PartnerCatalogItem) => (
            <div
              key={p.id}
              className="border border-[#E6E9EF] rounded-2xl p-4 space-y-2 bg-[#FAFBFD]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0052FF] text-[10px] font-bold">
                    {p.categoria_nome}
                  </span>
                  <h3 className="text-sm font-extrabold text-[#0F172A] mt-1">
                    {p.nome}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    deleteCatalogItem(parceiroId, p.id);
                    onChanged();
                    toast.success('Produto removido.');
                  }}
                  className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                  aria-label={`Remover ${p.nome}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {p.descricao && <p className="text-xs text-[#64748B]">{p.descricao}</p>}
              <div className="flex items-center justify-between pt-2 border-t border-[#E6E9EF]">
                <span className="text-xs text-[#64748B]">{p.variacao || 'Unidade'}</span>
                <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                  {formatBRL(p.preco)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* COMBOS PROMOCIONAIS */}
      {subTab === 'combos' && (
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
                placeholder="Ex: Pizzas Doces"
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

      {/* PIZZA ADMIN: TAMANHOS, SABORES E BORDAS */}
      {subTab === 'pizza' && isPizzaria && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Tamanhos */}
          <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
              Tamanhos (pizza_tamanhos)
            </h3>
            <div className="space-y-2">
              {workspace.pizza_tamanhos.map((t) => (
                <div
                  key={t.id}
                  className="p-2.5 rounded-xl bg-[#FFF7ED] border border-orange-200/70 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-extrabold text-[#0F172A]">{t.nome}</p>
                    <p className="text-[10.5px] text-[#64748B] tabular-nums">
                      {t.fatias} fatias · até {t.max_sabores} sabor(es)
                    </p>
                  </div>
                  <span className="font-extrabold text-[#15803D] tabular-nums">
                    {formatBRL(t.preco_base)}
                  </span>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddTamanho} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
              <input
                type="text"
                required
                value={tamNome}
                onChange={(e) => setTamNome(e.target.value)}
                placeholder="Nome (ex: Gigante)"
                className="w-full h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="number"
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
                  placeholder="Máx"
                  className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                />
                <input
                  type="number"
                  step="0.50"
                  value={tamPreco}
                  onChange={(e) => setTamPreco(e.target.value)}
                  placeholder="R$"
                  className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="w-full h-8 rounded-lg bg-orange-600 text-white text-xs font-bold cursor-pointer"
              >
                + Adicionar tamanho
              </button>
            </form>
          </div>

          {/* Sabores */}
          <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
              Sabores ({workspace.pizza_sabores.length})
            </h3>
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {workspace.pizza_sabores.map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded-xl bg-[#FAFBFD] border border-[#E6E9EF] flex items-center justify-between text-xs gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-extrabold text-[#0F172A] truncate">{s.nome}</p>
                    <p className="text-[10.5px] text-[#64748B] truncate">{s.descricao}</p>
                  </div>
                  <span className="font-bold text-[#15803D] tabular-nums shrink-0">
                    {s.preco_adicional > 0 ? `+${formatBRL(s.preco_adicional)}` : 'Base'}
                  </span>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddSabor} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
              <input
                type="text"
                required
                value={saborNome}
                onChange={(e) => setSaborNome(e.target.value)}
                placeholder="Nome do sabor"
                className="w-full h-8 px-2.5 rounded-lg border border-[#CBD5E1] text-xs"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={saborDesc}
                  onChange={(e) => setSaborDesc(e.target.value)}
                  placeholder="Ingredientes"
                  className="col-span-2 h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs"
                />
                <input
                  type="number"
                  step="0.50"
                  value={saborAdicional}
                  onChange={(e) => setSaborAdicional(e.target.value)}
                  placeholder="+R$"
                  className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="w-full h-8 rounded-lg bg-orange-600 text-white text-xs font-bold cursor-pointer"
              >
                + Adicionar sabor
              </button>
            </form>
          </div>

          {/* Bordas */}
          <div className="bg-white border border-[#E6E9EF] rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-orange-900">
              Bordas (pizza_bordas)
            </h3>
            <div className="space-y-2">
              {workspace.pizza_bordas.map((b) => (
                <div
                  key={b.id}
                  className="p-2.5 rounded-xl bg-[#FAFBFD] border border-[#E6E9EF] flex items-center justify-between text-xs"
                >
                  <span className="font-extrabold text-[#0F172A]">{b.nome}</span>
                  <span className="font-extrabold text-[#15803D] tabular-nums">
                    {b.preco === 0 ? 'R$ 0,00' : `+ ${formatBRL(b.preco)}`}
                  </span>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddBorda} className="space-y-2 pt-2 border-t border-[#E6E9EF]">
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  required
                  value={bordaNome}
                  onChange={(e) => setBordaNome(e.target.value)}
                  placeholder="Ex: Alho poró"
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
              <button
                type="submit"
                className="w-full h-8 rounded-lg bg-orange-600 text-white text-xs font-bold cursor-pointer"
              >
                + Adicionar borda
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal Novo Produto (com Categoria Inline) */}
      {showProdModal && (
        <div
          className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowProdModal(false);
          }}
        >
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-lg bg-white rounded-3xl border border-[#E6E9EF] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E6E9EF] flex items-center justify-between bg-[#F8FAFC]">
              <h3 className="text-sm font-extrabold text-[#0F172A]">
                Novo produto no catálogo
              </h3>
              <button
                type="button"
                onClick={() => setShowProdModal(false)}
                className="w-8 h-8 rounded-full border border-[#DCE2EC] bg-white inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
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
                  value={prodCatId}
                  onChange={(e) => setProdCatId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
                >
                  {workspace.categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome} ({getPrintDestinationLabel(c.destino_impressao)})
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
                    placeholder="Nome da nova categoria (ex: Porções)"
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

              <input
                type="text"
                required
                value={prodNome}
                onChange={(e) => setProdNome(e.target.value)}
                placeholder="Nome do produto"
                className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  required
                  value={prodPreco}
                  onChange={(e) => setProdPreco(e.target.value)}
                  placeholder="Preço R$"
                  className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm tabular-nums"
                />
                <input
                  type="text"
                  value={prodVariacao}
                  onChange={(e) => setProdVariacao(e.target.value)}
                  placeholder="Variação (ex: 2L / Grande)"
                  className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-sm"
                />
              </div>
              <textarea
                rows={2}
                value={prodDesc}
                onChange={(e) => setProdDesc(e.target.value)}
                placeholder="Descrição curta"
                className="w-full p-3 rounded-xl border border-[#CBD5E1] text-sm resize-none"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-[#F8FAFC] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProdModal(false)}
                className="h-9 px-4 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[#0052FF] text-white text-xs font-extrabold cursor-pointer"
              >
                Salvar produto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Novo Combo Promocional (com Categoria Inline) */}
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
                      placeholder="Ex: Pizza Grande"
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
