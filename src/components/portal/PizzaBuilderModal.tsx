import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Flame,
  Plus,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import {
  calculatePizzaPriceByHighestCategory,
  DEFAULT_PIZZA_CATEGORIAS,
  EXCLUSION_CHIPS,
  getPizzaPriceForCategory,
  getSegmentPlaceholders,
  normalizePizzaCategoryName,
  readPartnerWorkspace,
  savePizzaSabor,
  type PizzaBorda,
  type PizzaBuildSelection,
  type PizzaSabor,
  type PizzaTamanho,
} from '../../lib/partnerConfigApi';

export interface ExternalPizzaFlavorInput {
  id: string;
  nome: string;
  descricao?: string | null;
  categoria?: string | null;
}

interface PizzaBuilderModalProps {
  open: boolean;
  parceiroId: string;
  parceiroNome: string;
  allowAdminCreate?: boolean;
  confirmLabel?: string;
  initialFlavorId?: string | null;
  initialFlavorName?: string | null;
  externalFlavors?: ExternalPizzaFlavorInput[];
  onClose: () => void;
  onConfirm: (selection: PizzaBuildSelection) => void;
}

export const PizzaBuilderModal: React.FC<PizzaBuilderModalProps> = ({
  open,
  parceiroId,
  parceiroNome,
  allowAdminCreate = false,
  confirmLabel = 'Adicionar ao carrinho',
  initialFlavorId = null,
  initialFlavorName = null,
  externalFlavors,
  onClose,
  onConfirm,
}) => {
  const placeholders = useMemo(() => getSegmentPlaceholders('pizzaria'), []);
  // Ordem guiada solicitada: 1. Tamanho -> 2. Quantos sabores -> 3. Borda -> 4. Sabores
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [categorias, setCategorias] = useState<string[]>([...DEFAULT_PIZZA_CATEGORIAS]);
  const [tamanhos, setTamanhos] = useState<PizzaTamanho[]>([]);
  const [sabores, setSabores] = useState<PizzaSabor[]>([]);
  const [bordas, setBordas] = useState<PizzaBorda[]>([]);

  const [selectedTamanhoId, setSelectedTamanhoId] = useState<string>('');
  const [qtdSabores, setQtdSabores] = useState<number>(1);
  const [selectedBordaId, setSelectedBordaId] = useState<string>('');
  const [selectedSaborIds, setSelectedSaborIds] = useState<string[]>([]);
  const [selectedExclusoes, setSelectedExclusoes] = useState<string[]>([]);
  const [observacoes, setObservacoes] = useState('');

  // Cadastro rápido de novo sabor (admin)
  const [showNewFlavor, setShowNewFlavor] = useState(false);
  const [newFlavorName, setNewFlavorName] = useState('');
  const [newFlavorDesc, setNewFlavorDesc] = useState('');
  const [newFlavorCategoria, setNewFlavorCategoria] = useState<string>('Tradicional');

  useEffect(() => {
    if (!open) return;
    const ws = readPartnerWorkspace(parceiroId, { nome: parceiroNome, tipo: 'pizzaria' });
    const activeTamanhos = ws.pizza_tamanhos.filter((t) => t.ativo);
    const activeBordas = ws.pizza_bordas.filter((b) => b.ativo);
    const wsCats =
      Array.isArray(ws.pizza_categorias) && ws.pizza_categorias.length > 0
        ? ws.pizza_categorias
        : [...DEFAULT_PIZZA_CATEGORIAS];

    // Mescla sabores cadastrados no workspace com sabores vindos do catálogo real (portal_listar_produtos_parceiro)
    const wsSabores = ws.pizza_sabores.filter((s) => s.ativo);
    const mergedSabores: PizzaSabor[] = [...wsSabores];
    if (Array.isArray(externalFlavors) && externalFlavors.length > 0) {
      externalFlavors.forEach((ext) => {
        const extName = String(ext.nome || '').trim();
        if (!extName) return;
        const already = mergedSabores.some(
          (s) =>
            s.id === ext.id ||
            s.nome.trim().toLowerCase() === extName.toLowerCase()
        );
        if (!already) {
          mergedSabores.push({
            id: ext.id,
            parceiro_id: parceiroId,
            nome: extName,
            descricao: String(ext.descricao || '').trim(),
            categoria: normalizePizzaCategoryName(ext.categoria),
            preco_adicional: 0,
            ativo: true,
          });
        }
      });
    }

    const defaultTamanho =
      activeTamanhos.find((t) => t.nome.toLowerCase().includes('grande')) ||
      activeTamanhos[2] ||
      activeTamanhos[0] ||
      null;
    const semBorda = activeBordas.find(
      (b) => b.nome.trim().toLowerCase() === 'sem borda'
    );

    // Pré-seleciona o sabor clicado na vitrine (se houver)
    let initialIds: string[] = [];
    if (initialFlavorId) {
      const byId = mergedSabores.find((s) => s.id === initialFlavorId);
      if (byId) initialIds = [byId.id];
    }
    if (initialIds.length === 0 && initialFlavorName) {
      const target = initialFlavorName.trim().toLowerCase();
      const byName = mergedSabores.find(
        (s) =>
          s.nome.trim().toLowerCase() === target ||
          s.nome.trim().toLowerCase().includes(target) ||
          target.includes(s.nome.trim().toLowerCase())
      );
      if (byName) initialIds = [byName.id];
    }

    setCategorias(wsCats);
    setNewFlavorCategoria(wsCats[0] || 'Tradicional');
    setTamanhos(activeTamanhos);
    setSabores(mergedSabores);
    setBordas(activeBordas);
    setStep(1);
    setSelectedTamanhoId(defaultTamanho?.id || '');
    setQtdSabores(Math.max(1, Math.min(defaultTamanho?.max_sabores ?? 1, initialIds.length > 0 ? 1 : 1)));
    setSelectedBordaId(semBorda?.id || activeBordas[0]?.id || '');
    setSelectedSaborIds(initialIds);
    setSelectedExclusoes([]);
    setObservacoes('');
    setShowNewFlavor(false);
  }, [open, parceiroId, parceiroNome, initialFlavorId, initialFlavorName, externalFlavors]);

  const selectedTamanho = useMemo(
    () => tamanhos.find((t) => t.id === selectedTamanhoId) || tamanhos[0] || null,
    [tamanhos, selectedTamanhoId]
  );

  const selectedSabores = useMemo(
    () =>
      selectedSaborIds
        .map((id) => sabores.find((s) => s.id === id))
        .filter((s): s is PizzaSabor => Boolean(s)),
    [selectedSaborIds, sabores]
  );

  const selectedBorda = useMemo(
    () => bordas.find((b) => b.id === selectedBordaId) || bordas[0] || null,
    [bordas, selectedBordaId]
  );

  const maxSaboresTamanho = selectedTamanho?.max_sabores ?? 1;

  // Ao trocar tamanho, limita qtdSabores e sabores selecionados
  useEffect(() => {
    if (qtdSabores > maxSaboresTamanho) {
      setQtdSabores(maxSaboresTamanho);
    }
  }, [maxSaboresTamanho, qtdSabores]);

  useEffect(() => {
    if (selectedSaborIds.length > qtdSabores) {
      setSelectedSaborIds((prev) => prev.slice(0, qtdSabores));
    }
  }, [qtdSabores, selectedSaborIds.length]);

  // Cálculo em tempo real pela REGRA DO SABOR MAIS CARO (Categoria × Tamanho) + Borda
  const priceCalc = useMemo(
    () =>
      calculatePizzaPriceByHighestCategory(
        selectedTamanho,
        selectedSabores,
        selectedBorda
      ),
    [selectedTamanho, selectedSabores, selectedBorda]
  );

  const hasMixedCategories = useMemo(() => {
    if (selectedSabores.length < 2) return false;
    const uniqueCats = new Set(
      selectedSabores.map((s) => normalizePizzaCategoryName(s.categoria))
    );
    return uniqueCats.size > 1;
  }, [selectedSabores]);

  if (!open) return null;

  const toggleSabor = (saborId: string) => {
    setSelectedSaborIds((prev) => {
      if (prev.includes(saborId)) return prev.filter((id) => id !== saborId);
      if (prev.length >= qtdSabores) {
        if (qtdSabores === 1) {
          return [saborId];
        }
        toast.error(
          `Você escolheu ${qtdSabores} sabor(es). Remova um sabor ou volte para aumentar a quantidade.`
        );
        return prev;
      }
      return [...prev, saborId];
    });
  };

  const toggleExclusao = (chip: string) => {
    setSelectedExclusoes((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip]
    );
  };

  const handleQuickAddFlavor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFlavorName.trim()) {
      toast.error('Informe o nome do novo sabor.');
      return;
    }
    const created = savePizzaSabor(parceiroId, {
      nome: newFlavorName.trim(),
      descricao: newFlavorDesc.trim() || 'Sabor cadastrado pelo lojista.',
      categoria: newFlavorCategoria || categorias[0] || 'Tradicional',
      preco_adicional: 0,
      ativo: true,
    });
    setSabores((prev) => [...prev, created]);
    if (selectedSaborIds.length < qtdSabores) {
      setSelectedSaborIds((prev) => [...prev, created.id]);
    }
    setNewFlavorName('');
    setNewFlavorDesc('');
    setShowNewFlavor(false);
    toast.success(`Sabor "${created.nome}" adicionado!`);
  };

  const canGoNext = () => {
    if (step === 1) return Boolean(selectedTamanho);
    if (step === 2) return qtdSabores >= 1 && qtdSabores <= maxSaboresTamanho;
    if (step === 3) return Boolean(selectedBorda);
    return selectedSabores.length > 0;
  };

  const handleFinish = () => {
    if (!selectedTamanho || !selectedBorda || selectedSabores.length === 0) {
      toast.error('Selecione pelo menos 1 sabor para confirmar.');
      return;
    }
    const frac =
      selectedSabores.length > 1 ? `1/${selectedSabores.length} ` : '';
    const saboresResumo = selectedSabores
      .map((s) => `${frac}${s.nome}`)
      .join(', ');
    const bordaLabel =
      selectedBorda.nome.toLowerCase() === 'sem borda'
        ? 'Sem borda'
        : `Borda ${selectedBorda.nome}`;
    const resumo = `${selectedTamanho.nome} · ${selectedTamanho.fatias} fatias · ${saboresResumo} · ${bordaLabel}`;

    onConfirm({
      tamanho: selectedTamanho,
      sabores: selectedSabores,
      borda: selectedBorda,
      exclusoes: selectedExclusoes,
      observacoes: observacoes.trim(),
      preco_total: priceCalc.total,
      resumo_cozinha: resumo,
    });
    onClose();
  };

  const stepsMeta = [
    { num: 1, title: 'Tamanho' },
    { num: 2, title: 'Quantos' },
    { num: 3, title: 'Borda' },
    { num: 4, title: 'Sabores' },
  ] as const;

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

  const flavorCountOptions = Array.from(
    { length: Math.max(1, maxSaboresTamanho) },
    (_, i) => i + 1
  );

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Montador guiado de pizza"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-[#E6E9EF] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Topo */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#C2410C] to-[#9A3412] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-orange-100 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              <span>Montador de Pizza · {parceiroNome}</span>
            </p>
            <h2 className="text-lg font-extrabold truncate">
              {step === 1 && '1. Escolha o tamanho'}
              {step === 2 && '2. Quantos sabores?'}
              {step === 3 && '3. Escolha a borda'}
              {step === 4 && '4. Escolha os sabores'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white inline-flex items-center justify-center cursor-pointer"
            aria-label="Fechar montador"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de passos */}
        <div className="px-5 py-2.5 bg-[#FFF7ED] border-b border-orange-100 grid grid-cols-4 gap-2 shrink-0">
          {stepsMeta.map((st) => {
            const active = step === st.num;
            const done = step > st.num;
            return (
              <button
                key={st.num}
                type="button"
                onClick={() => {
                  if (st.num <= step || selectedTamanho) {
                    setStep(st.num);
                  }
                }}
                className={`h-8 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  active
                    ? 'bg-orange-600 text-white'
                    : done
                      ? 'bg-orange-200/80 text-orange-950'
                      : 'bg-white text-[#64748B] border border-orange-200/60'
                }`}
              >
                {done ? <Check className="w-3 h-3" /> : <span>{st.num}.</span>}
                <span className="truncate">{st.title}</span>
              </button>
            );
          })}
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#FAFBFD]">
          {/* PASSO 1: TAMANHO */}
          {step === 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {tamanhos.map((tam) => {
                const selected = tam.id === selectedTamanho?.id;
                const prices = categorias.map((c) => getPizzaPriceForCategory(tam, c));
                const minPrice = prices.length > 0 ? Math.min(...prices) : tam.preco_base;
                return (
                  <button
                    key={tam.id}
                    type="button"
                    onClick={() => {
                      setSelectedTamanhoId(tam.id);
                      if (qtdSabores > tam.max_sabores) {
                        setQtdSabores(tam.max_sabores);
                      }
                    }}
                    className={`p-4 rounded-2xl border text-left cursor-pointer transition-all space-y-2 ${
                      selected
                        ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                        : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-extrabold text-[#0F172A]">
                        {tam.nome}
                      </span>
                      <span className="text-xs font-extrabold text-[#15803D] tabular-nums">
                        a partir de {formatBRL(minPrice)}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B] tabular-nums">
                      {tam.fatias} fatias · até{' '}
                      <strong className="text-[#0F172A]">
                        {tam.max_sabores} {tam.max_sabores === 1 ? 'sabor' : 'sabores'}
                      </strong>
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {categorias.map((cat) => (
                        <span
                          key={cat}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold tabular-nums ${categoryBadgeClass(cat)}`}
                        >
                          {cat}: {formatBRL(getPizzaPriceForCategory(tam, cat))}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* PASSO 2: QUANTOS SABORES */}
          {step === 2 && (
            <div className="space-y-4">
              <p className="text-xs text-[#475569]">
                Tamanho <strong>{selectedTamanho?.nome}</strong> ({selectedTamanho?.fatias} fatias) permite até{' '}
                <strong className="text-orange-700">
                  {maxSaboresTamanho} {maxSaboresTamanho === 1 ? 'sabor' : 'sabores'}
                </strong>
                . Se combinar categorias diferentes, prevalece o valor da categoria mais cara.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {flavorCountOptions.map((n) => {
                  const selected = qtdSabores === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setQtdSabores(n)}
                      className={`p-5 rounded-2xl border text-center cursor-pointer transition-all space-y-1 ${
                        selected
                          ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                          : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                      }`}
                    >
                      <span className="text-2xl font-extrabold text-[#0F172A] tabular-nums block">
                        {n}
                      </span>
                      <span className="text-xs font-bold text-[#475569] block">
                        {n === 1 ? '1 sabor (inteira)' : n === 2 ? '2 sabores (meio a meio)' : `${n} sabores (1/${n} cada)`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* PASSO 3: BORDA */}
          {step === 3 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {bordas.map((borda) => {
                const selected = borda.id === selectedBorda?.id;
                return (
                  <button
                    key={borda.id}
                    type="button"
                    onClick={() => setSelectedBordaId(borda.id)}
                    className={`p-4 rounded-2xl border text-left cursor-pointer transition-all flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                        : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                    }`}
                  >
                    <span className="text-sm font-extrabold text-[#0F172A]">
                      {borda.nome}
                    </span>
                    <span className="text-sm font-extrabold text-[#15803D] tabular-nums">
                      {borda.preco === 0 ? 'Grátis' : `+ ${formatBRL(borda.preco)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* PASSO 4: SABORES + OBSERVAÇÕES */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-bold text-[#334155]">
                  Selecione{' '}
                  <strong className="text-orange-700">
                    {qtdSabores} {qtdSabores === 1 ? 'sabor' : 'sabores'}
                  </strong>{' '}
                  ({selectedSaborIds.length}/{qtdSabores})
                </p>

                {allowAdminCreate && (
                  <button
                    type="button"
                    onClick={() => setShowNewFlavor((v) => !v)}
                    className="h-8 px-3 rounded-lg bg-[#0F172A] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Cadastrar novo sabor</span>
                  </button>
                )}
              </div>

              {showNewFlavor && allowAdminCreate && (
                <form
                  onSubmit={handleQuickAddFlavor}
                  className="p-3.5 rounded-2xl bg-white border border-orange-200 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newFlavorName}
                      onChange={(e) => setNewFlavorName(e.target.value)}
                      placeholder={placeholders.nome}
                      className="h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs"
                    />
                    <select
                      value={newFlavorCategoria}
                      onChange={(e) => setNewFlavorCategoria(e.target.value)}
                      className="h-9 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold"
                    >
                      {categorias.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={newFlavorDesc}
                    onChange={(e) => setNewFlavorDesc(e.target.value)}
                    placeholder={placeholders.descricao}
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewFlavor(false)}
                      className="h-8 px-3 rounded-lg border border-[#DCE2EC] text-xs font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="h-8 px-3 rounded-lg bg-orange-600 text-white text-xs font-bold cursor-pointer"
                    >
                      Salvar sabor
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {sabores.map((sabor) => {
                  const selected = selectedSaborIds.includes(sabor.id);
                  const cat = normalizePizzaCategoryName(sabor.categoria);
                  const catPrice = getPizzaPriceForCategory(selectedTamanho, cat);
                  const fracLabel =
                    selected && qtdSabores > 1
                      ? `1/${qtdSabores}`
                      : selected
                        ? 'Inteira'
                        : null;
                  return (
                    <button
                      key={sabor.id}
                      type="button"
                      onClick={() => toggleSabor(sabor.id)}
                      className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all space-y-1.5 ${
                        selected
                          ? 'bg-orange-50 border-orange-500 ring-1 ring-orange-200'
                          : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-extrabold text-[#0F172A]">
                          {sabor.nome}
                        </span>
                        {fracLabel ? (
                          <span className="px-2 py-0.5 rounded-md bg-orange-600 text-white text-[10px] font-extrabold shrink-0">
                            {fracLabel}
                          </span>
                        ) : (
                          <span className="text-[11px] font-extrabold text-[#15803D] tabular-nums shrink-0">
                            {formatBRL(catPrice)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${categoryBadgeClass(cat)}`}
                        >
                          {cat} · {formatBRL(catPrice)}
                        </span>
                      </div>
                      {sabor.descricao && (
                        <p className="text-[11px] text-[#64748B] line-clamp-2">
                          {sabor.descricao}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Exclusões rápidas e observação */}
              <div className="space-y-2 pt-2 border-t border-[#E6E9EF]">
                <p className="text-[11px] font-bold text-[#475569]">
                  Observações rápidas (opcional)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {EXCLUSION_CHIPS.map((chip) => {
                    const active = selectedExclusoes.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleExclusao(chip)}
                        className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white text-[#475569] border-[#DCE2EC] hover:bg-rose-50'
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  rows={2}
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  placeholder="Ex: Cortar em quadradinhos, metade sem cebola..."
                  className="w-full p-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs focus:outline-none focus:border-orange-500 resize-none"
                />
              </div>

              {/* Resumo em tempo real */}
              <div className="p-3.5 rounded-2xl bg-white border border-orange-200 space-y-1 text-xs">
                <p className="font-extrabold text-orange-950 uppercase tracking-wider text-[10px]">
                  Resumo da sua pizza
                </p>
                <p className="font-bold text-[#0F172A]">
                  {selectedTamanho?.nome} · {selectedTamanho?.fatias} fatias
                  {selectedSabores.length > 0
                    ? ` · ${selectedSabores
                        .map((s) =>
                          selectedSabores.length > 1
                            ? `1/${selectedSabores.length} ${s.nome}`
                            : s.nome
                        )
                        .join(', ')}`
                    : ''}
                  {selectedBorda
                    ? ` · ${
                        selectedBorda.nome.toLowerCase() === 'sem borda'
                          ? 'Sem borda'
                          : `Borda ${selectedBorda.nome}`
                      }`
                    : ''}
                </p>
                {hasMixedCategories && (
                  <p className="text-[11px] text-amber-800 font-semibold">
                    Regra do sabor mais caro aplicada: categoria <strong>{priceCalc.winningCategory}</strong> ({formatBRL(priceCalc.basePrice)})
                    {priceCalc.bordaPrice > 0 ? ` + borda ${formatBRL(priceCalc.bordaPrice)}` : ''}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-white flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="text-[10.5px] font-bold uppercase text-[#64748B]">
              Total{selectedSabores.length > 0 ? ` (${priceCalc.winningCategory})` : ''}
            </p>
            <p className="text-lg font-extrabold text-[#15803D] tabular-nums">
              {formatBRL(priceCalc.total)}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4)}
                className="h-10 px-3.5 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold text-[#0F172A] inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar</span>
              </button>
            )}
            {step < 4 ? (
              <button
                type="button"
                disabled={!canGoNext()}
                onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
                className="h-10 px-5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span>Próximo</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={selectedSabores.length === 0}
                onClick={handleFinish}
                className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>{confirmLabel}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
