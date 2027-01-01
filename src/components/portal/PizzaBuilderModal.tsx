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
  EXCLUSION_CHIPS,
  readPartnerWorkspace,
  savePizzaSabor,
  type PizzaBorda,
  type PizzaBuildSelection,
  type PizzaSabor,
  type PizzaTamanho,
} from '../../lib/partnerConfigApi';

interface PizzaBuilderModalProps {
  open: boolean;
  parceiroId: string;
  parceiroNome: string;
  allowAdminCreate?: boolean;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (selection: PizzaBuildSelection) => void;
}

export const PizzaBuilderModal: React.FC<PizzaBuilderModalProps> = ({
  open,
  parceiroId,
  parceiroNome,
  allowAdminCreate = false,
  confirmLabel = 'Confirmar pizza',
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [tamanhos, setTamanhos] = useState<PizzaTamanho[]>([]);
  const [sabores, setSabores] = useState<PizzaSabor[]>([]);
  const [bordas, setBordas] = useState<PizzaBorda[]>([]);

  const [selectedTamanhoId, setSelectedTamanhoId] = useState<string>('');
  const [selectedSaborIds, setSelectedSaborIds] = useState<string[]>([]);
  const [selectedBordaId, setSelectedBordaId] = useState<string>('');
  const [selectedExclusoes, setSelectedExclusoes] = useState<string[]>([]);
  const [observacoes, setObservacoes] = useState('');

  // Cadastro rápido de novo sabor (admin)
  const [showNewFlavor, setShowNewFlavor] = useState(false);
  const [newFlavorName, setNewFlavorName] = useState('');
  const [newFlavorDesc, setNewFlavorDesc] = useState('');
  const [newFlavorPrice, setNewFlavorPrice] = useState('0');

  useEffect(() => {
    if (!open) return;
    const ws = readPartnerWorkspace(parceiroId, { nome: parceiroNome, tipo: 'pizzaria' });
    const activeTamanhos = ws.pizza_tamanhos.filter((t) => t.ativo);
    const activeSabores = ws.pizza_sabores.filter((s) => s.ativo);
    const activeBordas = ws.pizza_bordas.filter((b) => b.ativo);

    setTamanhos(activeTamanhos);
    setSabores(activeSabores);
    setBordas(activeBordas);
    setStep(1);
    setSelectedTamanhoId(activeTamanhos[2]?.id || activeTamanhos[0]?.id || '');
    setSelectedSaborIds([]);
    const semBorda = activeBordas.find(
      (b) => b.nome.trim().toLowerCase() === 'sem borda'
    );
    setSelectedBordaId(semBorda?.id || activeBordas[0]?.id || '');
    setSelectedExclusoes([]);
    setObservacoes('');
    setShowNewFlavor(false);
  }, [open, parceiroId, parceiroNome]);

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

  const maxSabores = selectedTamanho?.max_sabores ?? 1;

  // Ao trocar tamanho, corta sabores excedentes
  useEffect(() => {
    if (selectedSaborIds.length > maxSabores) {
      setSelectedSaborIds((prev) => prev.slice(0, maxSabores));
    }
  }, [maxSabores, selectedSaborIds.length]);

  const totalPrice = useMemo(() => {
    const base = selectedTamanho?.preco_base ?? 0;
    const adicionalMax =
      selectedSabores.length > 0
        ? Math.max(...selectedSabores.map((s) => s.preco_adicional || 0))
        : 0;
    const bordaPreco = selectedBorda?.preco ?? 0;
    return Number((base + adicionalMax + bordaPreco).toFixed(2));
  }, [selectedTamanho, selectedSabores, selectedBorda]);

  if (!open) return null;

  const toggleSabor = (saborId: string) => {
    setSelectedSaborIds((prev) => {
      if (prev.includes(saborId)) return prev.filter((id) => id !== saborId);
      if (prev.length >= maxSabores) {
        toast.error(`O tamanho ${selectedTamanho?.nome} permite até ${maxSabores} sabor(es).`);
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
      categoria: 'Cardápio',
      preco_adicional: Math.max(0, Number(newFlavorPrice.replace(',', '.')) || 0),
      ativo: true,
    });
    setSabores((prev) => [...prev, created]);
    if (selectedSaborIds.length < maxSabores) {
      setSelectedSaborIds((prev) => [...prev, created.id]);
    }
    setNewFlavorName('');
    setNewFlavorDesc('');
    setNewFlavorPrice('0');
    setShowNewFlavor(false);
    toast.success(`Sabor "${created.nome}" adicionado!`);
  };

  const canGoNext = () => {
    if (step === 1) return Boolean(selectedTamanho);
    if (step === 2) return selectedSabores.length > 0;
    if (step === 3) return Boolean(selectedBorda);
    return true;
  };

  const handleFinish = () => {
    if (!selectedTamanho || !selectedBorda || selectedSabores.length === 0) {
      toast.error('Complete o tamanho e ao menos 1 sabor.');
      return;
    }
    const frac =
      selectedSabores.length > 1 ? `1/${selectedSabores.length} ` : '';
    const saboresResumo = selectedSabores
      .map((s) => `${frac}${s.nome}`)
      .join(' + ');
    const resumo = `Pizza ${selectedTamanho.nome} (${saboresResumo}) · Borda: ${selectedBorda.nome}`;

    onConfirm({
      tamanho: selectedTamanho,
      sabores: selectedSabores,
      borda: selectedBorda,
      exclusoes: selectedExclusoes,
      observacoes: observacoes.trim(),
      preco_total: totalPrice,
      resumo_cozinha: resumo,
    });
    onClose();
  };

  const stepsMeta = [
    { num: 1, title: 'Tamanho' },
    { num: 2, title: 'Sabores' },
    { num: 3, title: 'Borda' },
    { num: 4, title: 'Observações' },
  ] as const;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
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
              <span>Montador Guiado · {parceiroNome}</span>
            </p>
            <h2 className="text-lg font-extrabold truncate">
              Passo {step} de 4 — {stepsMeta[step - 1].title}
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
        <div className="px-5 py-3 bg-[#FFF7ED] border-b border-orange-100 grid grid-cols-4 gap-2 shrink-0">
          {stepsMeta.map((st) => {
            const active = step === st.num;
            const done = step > st.num;
            return (
              <button
                key={st.num}
                type="button"
                onClick={() => {
                  if (st.num <= step || (st.num === 2 && selectedTamanho) || (st.num >= 3 && selectedSabores.length > 0)) {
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
                <span className="hidden sm:inline">{st.title}</span>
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
                return (
                  <button
                    key={tam.id}
                    type="button"
                    onClick={() => setSelectedTamanhoId(tam.id)}
                    className={`p-4 rounded-2xl border text-left cursor-pointer transition-all space-y-1.5 ${
                      selected
                        ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                        : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-extrabold text-[#0F172A]">
                        {tam.nome}
                      </span>
                      <span className="text-sm font-extrabold text-[#15803D] tabular-nums">
                        {formatBRL(tam.preco_base)}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B] tabular-nums">
                      {tam.fatias} fatias · até{' '}
                      <strong className="text-[#0F172A]">
                        {tam.max_sabores} {tam.max_sabores === 1 ? 'sabor' : 'sabores'}
                      </strong>
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {/* PASSO 2: SABORES */}
          {step === 2 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-bold text-[#334155]">
                  Escolha de 1 até{' '}
                  <strong className="text-orange-700">
                    {maxSabores} {maxSabores === 1 ? 'sabor' : 'sabores'}
                  </strong>{' '}
                  ({selectedSaborIds.length}/{maxSabores} selecionado
                  {selectedSaborIds.length === 1 ? '' : 's'})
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
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      value={newFlavorName}
                      onChange={(e) => setNewFlavorName(e.target.value)}
                      placeholder="Nome do sabor"
                      className="sm:col-span-2 h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs"
                    />
                    <input
                      type="number"
                      step="0.50"
                      min="0"
                      value={newFlavorPrice}
                      onChange={(e) => setNewFlavorPrice(e.target.value)}
                      placeholder="Adicional R$"
                      className="h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs tabular-nums"
                    />
                  </div>
                  <input
                    type="text"
                    value={newFlavorDesc}
                    onChange={(e) => setNewFlavorDesc(e.target.value)}
                    placeholder="Ingredientes (ex: mussarela, bacon, milho)"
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
                  const fracLabel =
                    selected && selectedSaborIds.length > 1
                      ? `1/${selectedSaborIds.length}`
                      : selected
                        ? 'Inteira'
                        : null;
                  return (
                    <button
                      key={sabor.id}
                      type="button"
                      onClick={() => toggleSabor(sabor.id)}
                      className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all space-y-1 ${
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
                          sabor.preco_adicional > 0 && (
                            <span className="text-[11px] font-bold text-[#15803D] tabular-nums shrink-0">
                              + {formatBRL(sabor.preco_adicional)}
                            </span>
                          )
                        )}
                      </div>
                      <p className="text-[11.5px] text-[#64748B] line-clamp-2">
                        {sabor.descricao}
                      </p>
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
                      {borda.preco === 0 ? 'R$ 0,00' : `+ ${formatBRL(borda.preco)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* PASSO 4: OBSERVAÇÕES & EXCLUSÕES */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#334155]">
                  Exclusões e ponto da massa (toque para marcar)
                </p>
                <div className="flex flex-wrap gap-2">
                  {EXCLUSION_CHIPS.map((chip) => {
                    const active = selectedExclusoes.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleExclusao(chip)}
                        className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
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
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#334155]">
                  Observações adicionais para a cozinha
                </label>
                <textarea
                  rows={3}
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  placeholder="Ex: Cortar em quadradinhos, metade sem cebola, caprichar no orégano..."
                  className="w-full p-3 rounded-xl border border-[#CBD5E1] bg-white text-sm focus:outline-none focus:border-orange-500 resize-none"
                />
              </div>

              {/* Resumo */}
              <div className="p-4 rounded-2xl bg-white border border-orange-200 space-y-1.5 text-xs">
                <p className="font-extrabold text-orange-950 uppercase tracking-wider text-[10.5px]">
                  Resumo do pedido
                </p>
                <p>
                  <strong>Tamanho:</strong> {selectedTamanho?.nome} ({selectedTamanho?.fatias} fatias)
                </p>
                <p>
                  <strong>Sabores:</strong>{' '}
                  {selectedSabores
                    .map((s) =>
                      selectedSabores.length > 1
                        ? `1/${selectedSabores.length} ${s.nome}`
                        : s.nome
                    )
                    .join(' + ')}
                </p>
                <p>
                  <strong>Borda:</strong> {selectedBorda?.nome} (
                  {selectedBorda?.preco === 0
                    ? 'R$ 0,00'
                    : formatBRL(selectedBorda?.preco || 0)}
                  )
                </p>
                {selectedExclusoes.length > 0 && (
                  <p>
                    <strong>Exclusões:</strong> {selectedExclusoes.join(', ')}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-5 py-3.5 border-t border-[#E6E9EF] bg-white flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="text-[10.5px] font-bold uppercase text-[#64748B]">Total estimado</p>
            <p className="text-lg font-extrabold text-[#15803D] tabular-nums">
              {formatBRL(totalPrice)}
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
                onClick={handleFinish}
                className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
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
