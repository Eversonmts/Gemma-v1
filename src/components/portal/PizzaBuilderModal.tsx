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
  permiteBorda?: boolean;
  permiteMeioAMeio?: boolean;
  confirmLabel?: string;
  initialFlavorId?: string | null;
  initialFlavorName?: string | null;
  externalFlavors?: ExternalPizzaFlavorInput[];
  onClose: () => void;
  onConfirm: (selection: PizzaBuildSelection) => void;
}

interface FlavorVisualStyle {
  baseFill: string;
  kind:
    | 'calabresa'
    | 'marguerita'
    | 'quatro_queijos'
    | 'frango'
    | 'portuguesa'
    | 'lombo'
    | 'chocolate'
    | 'generic';
}

function getFlavorVisualStyle(sabor?: PizzaSabor | null): FlavorVisualStyle {
  if (!sabor) {
    return { baseFill: '#F1F5F9', kind: 'generic' };
  }
  const text = `${sabor.nome} ${sabor.descricao}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (text.includes('chocolate') || text.includes('nutella') || text.includes('brigadeiro') || text.includes('doce')) {
    return { baseFill: '#6B3410', kind: 'chocolate' };
  }
  if (text.includes('marguerita') || text.includes('margherita') || text.includes('manjericao')) {
    return { baseFill: '#E5533D', kind: 'marguerita' };
  }
  if (text.includes('calabresa') || text.includes('pepperoni')) {
    return { baseFill: '#F59E0B', kind: 'calabresa' };
  }
  if (text.includes('quatro queijos') || text.includes('4 queijos') || text.includes('gorgonzola') || text.includes('parmesao')) {
    return { baseFill: '#FCD34D', kind: 'quatro_queijos' };
  }
  if (text.includes('frango') || text.includes('catupiry')) {
    return { baseFill: '#FBBF24', kind: 'frango' };
  }
  if (text.includes('portuguesa') || text.includes('presunto')) {
    return { baseFill: '#F6AD55', kind: 'portuguesa' };
  }
  if (text.includes('lombo') || text.includes('bacon')) {
    return { baseFill: '#EA8C55', kind: 'lombo' };
  }
  const cat = normalizePizzaCategoryName(sabor.categoria).toLowerCase();
  if (cat.includes('premium')) return { baseFill: '#F5B700', kind: 'quatro_queijos' };
  if (cat.includes('especial')) return { baseFill: '#F4A261', kind: 'frango' };
  return { baseFill: '#E9B949', kind: 'generic' };
}

function getWedgePath(cx: number, cy: number, r: number, startAngleDeg: number, endAngleDeg: number): string {
  const startRad = ((startAngleDeg - 90) * Math.PI) / 180;
  const endRad = ((endAngleDeg - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = endAngleDeg - startAngleDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

const MiniPizzaCountSvg: React.FC<{ parts: number; selected: boolean }> = ({
  parts,
  selected,
}) => {
  const cx = 44;
  const cy = 44;
  const crustR = 38;
  const cheeseR = 31;
  const crustColor = selected ? '#C2410C' : '#D99B52';
  const lineColor = selected ? '#FFF7ED' : '#FFFFFF';
  const fills = selected
    ? ['#FBBF24', '#F59E0B', '#FB923C']
    : ['#FDE68A', '#FCD34D', '#FDBA74'];

  return (
    <svg
      viewBox="0 0 88 88"
      className="w-20 h-20 mx-auto drop-shadow-xs"
      aria-hidden="true"
    >
      <circle cx={cx} cy={cy} r={crustR} fill={crustColor} />
      {parts === 1 ? (
        <circle cx={cx} cy={cy} r={cheeseR} fill={fills[0]} />
      ) : (
        Array.from({ length: parts }).map((_, idx) => {
          const stepDeg = 360 / parts;
          const start = idx * stepDeg;
          const end = (idx + 1) * stepDeg;
          return (
            <path
              key={idx}
              d={getWedgePath(cx, cy, cheeseR, start, end)}
              fill={fills[idx % fills.length]}
              stroke={lineColor}
              strokeWidth="2.5"
            />
          );
        })
      )}
      {parts === 1 && (
        <>
          <circle cx="34" cy="34" r="4" fill="#DC2626" opacity="0.85" />
          <circle cx="53" cy="38" r="3.8" fill="#DC2626" opacity="0.85" />
          <circle cx="43" cy="54" r="4" fill="#DC2626" opacity="0.85" />
        </>
      )}
      {parts === 2 && (
        <>
          <circle cx="32" cy="36" r="3.2" fill="#DC2626" opacity="0.85" />
          <circle cx="31" cy="52" r="3.2" fill="#DC2626" opacity="0.85" />
          <circle cx="56" cy="36" r="3" fill="#16A34A" opacity="0.85" />
          <circle cx="56" cy="52" r="3" fill="#FFFFFF" opacity="0.9" />
        </>
      )}
      {parts === 3 && (
        <>
          <circle cx="56" cy="35" r="2.7" fill="#DC2626" opacity="0.85" />
          <circle cx="44" cy="60" r="2.7" fill="#16A34A" opacity="0.85" />
          <circle cx="32" cy="35" r="2.7" fill="#7C2D12" opacity="0.7" />
        </>
      )}
    </svg>
  );
};

const InteractivePizzaPreviewSvg: React.FC<{
  slots: number;
  selectedSabores: PizzaSabor[];
  hasBordaRecheada: boolean;
}> = ({ slots, selectedSabores, hasBordaRecheada }) => {
  const cx = 56;
  const cy = 56;
  const crustR = 50;
  const innerR = 40;
  const totalSlots = Math.max(1, Math.min(3, slots));

  const renderToppingsForSlot = (
    slotIdx: number,
    style: FlavorVisualStyle,
    clipId: string
  ) => {
    const midAngleDeg =
      totalSlots === 1 ? 0 : (slotIdx + 0.5) * (360 / totalSlots);
    const rad = ((midAngleDeg - 90) * Math.PI) / 180;
    const dist = totalSlots === 1 ? 0 : 21;
    const ox = cx + dist * Math.cos(rad);
    const oy = cy + dist * Math.sin(rad);

    const points =
      totalSlots === 1
        ? [
            [cx - 16, cy - 12],
            [cx + 15, cy - 14],
            [cx, cy + 2],
            [cx - 14, cy + 18],
            [cx + 16, cy + 15],
          ]
        : [
            [ox - 8, oy - 7],
            [ox + 9, oy - 5],
            [ox - 1, oy + 9],
            [ox + 8, oy + 10],
          ];

    return (
      <g clipPath={`url(#${clipId})`}>
        {style.kind === 'calabresa' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="4.8" fill="#B91C1C" stroke="#7F1D1D" strokeWidth="0.7" />
              <circle cx={px - 1} cy={py - 1} r="1" fill="#FCA5A5" opacity="0.65" />
              {i % 2 === 0 && (
                <circle cx={px + 6} cy={py + 3} r="2.8" fill="none" stroke="#FFFBEB" strokeWidth="1.2" opacity="0.9" />
              )}
            </g>
          ))}
        {style.kind === 'marguerita' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="5.2" fill="#FEF3C7" opacity="0.92" />
              <circle cx={px + 3} cy={py - 2} r="3.2" fill="#DC2626" opacity="0.92" />
              <ellipse
                cx={px - 2}
                cy={py + 3}
                rx="3.4"
                ry="1.8"
                fill="#15803D"
                transform={`rotate(${i * 35} ${px - 2} ${py + 3})`}
              />
            </g>
          ))}
        {style.kind === 'quatro_queijos' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="4.5" fill={i % 2 === 0 ? '#FEF08A' : '#FFFBEB'} opacity="0.95" />
              <circle cx={px + 4} cy={py + 2} r="2.1" fill="#D97706" opacity="0.7" />
              <circle cx={px - 3} cy={py - 3} r="1.4" fill="#0F766E" opacity="0.45" />
            </g>
          ))}
        {style.kind === 'frango' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <rect x={px - 4} y={py - 1.5} width="8" height="3" rx="1.5" fill="#B45309" opacity="0.82" transform={`rotate(${i * 40} ${px} ${py})`} />
              <circle cx={px + 2} cy={py + 4} r="3.1" fill="#FFFFFF" opacity="0.95" />
            </g>
          ))}
        {style.kind === 'portuguesa' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <rect x={px - 3.5} y={py - 2.5} width="6.5" height="4.5" rx="1" fill="#F472B6" opacity="0.85" />
              <circle cx={px + 4} cy={py - 3} r="2.8" fill="#FFFFFF" />
              <circle cx={px + 4} cy={py - 3} r="1.4" fill="#EAB308" />
              <circle cx={px - 2} cy={py + 4} r="1.6" fill="#15803D" />
              <circle cx={px + 1} cy={py + 5} r="1.5" fill="#1E293B" />
            </g>
          ))}
        {style.kind === 'lombo' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="4.6" fill="#BE123C" opacity="0.72" />
              <circle cx={px + 4} cy={py + 2} r="2.6" fill="#FFFBEB" opacity="0.95" />
            </g>
          ))}
        {style.kind === 'chocolate' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="3" fill="#3B1A08" opacity="0.9" />
              <circle cx={px + 4} cy={py - 2} r="2.3" fill={i % 2 === 0 ? '#E11D48' : '#FEF3C7'} opacity="0.9" />
            </g>
          ))}
        {style.kind === 'generic' &&
          points.map(([px, py], i) => (
            <g key={i}>
              <circle cx={px} cy={py} r="3.4" fill="#FFFFFF" opacity="0.55" />
              <circle cx={px + 3} cy={py + 2} r="1.6" fill="#15803D" opacity="0.65" />
            </g>
          ))}
      </g>
    );
  };

  return (
    <svg
      viewBox="0 0 112 112"
      className="w-20 h-20 sm:w-24 sm:h-24 shrink-0 drop-shadow-sm"
      role="img"
      aria-label="Prévia visual da pizza"
    >
      <defs>
        {Array.from({ length: totalSlots }).map((_, idx) => {
          const stepDeg = 360 / totalSlots;
          const clipId = `pz-clip-${totalSlots}-${idx}`;
          return (
            <clipPath key={clipId} id={clipId}>
              {totalSlots === 1 ? (
                <circle cx={cx} cy={cy} r={innerR} />
              ) : (
                <path d={getWedgePath(cx, cy, innerR, idx * stepDeg, (idx + 1) * stepDeg)} />
              )}
            </clipPath>
          );
        })}
      </defs>

      {/* Borda / Massa */}
      <circle
        cx={cx}
        cy={cy}
        r={crustR}
        fill={hasBordaRecheada ? '#B45309' : '#D99B52'}
        stroke={hasBordaRecheada ? '#FEF3C7' : '#B77935'}
        strokeWidth={hasBordaRecheada ? 3 : 1.5}
      />
      <circle cx={cx} cy={cy} r={innerR + 1.5} fill="#FFF7ED" />

      {/* Fatias / Sabores */}
      {Array.from({ length: totalSlots }).map((_, idx) => {
        const sabor = selectedSabores[idx] || null;
        const style = getFlavorVisualStyle(sabor);
        const stepDeg = 360 / totalSlots;
        const clipId = `pz-clip-${totalSlots}-${idx}`;
        const fillColor = sabor ? style.baseFill : '#E2E8F0';
        return (
          <g key={idx}>
            {totalSlots === 1 ? (
              <circle cx={cx} cy={cy} r={innerR} fill={fillColor} />
            ) : (
              <path
                d={getWedgePath(cx, cy, innerR, idx * stepDeg, (idx + 1) * stepDeg)}
                fill={fillColor}
                stroke="#FFFFFF"
                strokeWidth="2.2"
              />
            )}
            {sabor ? (
              renderToppingsForSlot(idx, style, clipId)
            ) : (
              <text
                x={
                  totalSlots === 1
                    ? cx
                    : cx + 20 * Math.cos((((idx + 0.5) * stepDeg - 90) * Math.PI) / 180)
                }
                y={
                  totalSlots === 1
                    ? cy + 4
                    : cy + 4 + 20 * Math.sin((((idx + 0.5) * stepDeg - 90) * Math.PI) / 180)
                }
                textAnchor="middle"
                fill="#64748B"
                fontSize="11"
                fontWeight="800"
              >
                {idx + 1}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export const PizzaBuilderModal: React.FC<PizzaBuilderModalProps> = ({
  open,
  parceiroId,
  parceiroNome,
  allowAdminCreate = false,
  permiteBorda = true,
  permiteMeioAMeio = true,
  confirmLabel = 'Adicionar ao carrinho',
  initialFlavorId = null,
  initialFlavorName = null,
  externalFlavors,
  onClose,
  onConfirm,
}) => {
  const placeholders = useMemo(() => getSegmentPlaceholders('pizzaria'), []);
  // Ordem guiada: 1. Tamanho -> 2. Quantos sabores -> 3. Borda -> 4. Sabores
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

    // Mescla sabores do template/workspace com sabores extras vindos do catálogo real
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
    setQtdSabores(1);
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

  const maxSaboresTamanho = permiteMeioAMeio ? selectedTamanho?.max_sabores ?? 1 : 1;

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
        permiteBorda ? selectedBorda : null
      ),
    [selectedTamanho, selectedSabores, selectedBorda, permiteBorda]
  );

  const hasMixedCategories = useMemo(() => {
    if (selectedSabores.length < 2) return false;
    const uniqueCats = new Set(
      selectedSabores.map((s) => normalizePizzaCategoryName(s.categoria))
    );
    return uniqueCats.size > 1;
  }, [selectedSabores]);

  // Agrupa sabores ordenados: Tradicional -> Especial -> Premium -> demais
  const groupedSabores = useMemo(() => {
    const order = ['Tradicional', 'Especial', 'Premium'];
    const map = new Map<string, PizzaSabor[]>();
    order.forEach((c) => map.set(c, []));
    categorias.forEach((c) => {
      const norm = normalizePizzaCategoryName(c);
      if (!map.has(norm)) map.set(norm, []);
    });
    sabores.forEach((s) => {
      const cat = normalizePizzaCategoryName(s.categoria);
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(s);
    });
    return Array.from(map.entries())
      .filter(([, list]) => list.length > 0)
      .map(([categoria, items]) => ({ categoria, items }));
  }, [sabores, categorias]);

  if (!open) return null;

  const toggleSabor = (saborId: string) => {
    setSelectedSaborIds((prev) => {
      if (prev.includes(saborId)) return prev.filter((id) => id !== saborId);
      if (prev.length >= qtdSabores) {
        if (qtdSabores === 1) {
          return [saborId];
        }
        toast.error(
          `Você escolheu ${qtdSabores} sabores. Toque em um selecionado para trocar ou volte.`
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

  const handleBack = () => {
    if (step === 4 && !permiteBorda) {
      setStep(2);
      return;
    }
    if (step > 1) {
      setStep((s) => (s - 1) as 1 | 2 | 3 | 4);
    }
  };

  const handleNext = () => {
    if (step === 2 && !permiteBorda) {
      setStep(4);
      return;
    }
    if (step < 4) {
      setStep((s) => (s + 1) as 1 | 2 | 3 | 4);
    }
  };

  const canGoNext = () => {
    if (step === 1) return Boolean(selectedTamanho);
    if (step === 2) return qtdSabores >= 1 && qtdSabores <= maxSaboresTamanho;
    if (step === 3) return Boolean(selectedBorda);
    return selectedSabores.length > 0;
  };

  const handleFinish = () => {
    if (!selectedTamanho || selectedSabores.length === 0) {
      toast.error('Selecione pelo menos 1 sabor para confirmar.');
      return;
    }
    const activeBorda = permiteBorda
      ? selectedBorda || {
          id: `${parceiroId}-borda-sem`,
          parceiro_id: parceiroId,
          nome: 'Sem borda',
          preco: 0,
          ativo: true,
        }
      : {
          id: `${parceiroId}-borda-sem`,
          parceiro_id: parceiroId,
          nome: 'Sem borda',
          preco: 0,
          ativo: true,
        };
    const frac =
      selectedSabores.length > 1 ? `1/${selectedSabores.length} ` : '';
    const saboresResumo = selectedSabores
      .map((s) => `${frac}${s.nome}`)
      .join(', ');
    const bordaLabel =
      activeBorda.nome.toLowerCase() === 'sem borda'
        ? 'Sem borda'
        : `Borda ${activeBorda.nome}`;
    const resumo = `${selectedTamanho.nome} · ${selectedTamanho.fatias} fatias · ${saboresResumo} · ${bordaLabel}`;

    onConfirm({
      tamanho: selectedTamanho,
      sabores: selectedSabores,
      borda: activeBorda,
      exclusoes: selectedExclusoes,
      observacoes: observacoes.trim(),
      preco_total: priceCalc.total,
      resumo_cozinha: resumo,
    });
    onClose();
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

  const categoryHeadingLabel = (cat: string) => {
    const norm = normalizePizzaCategoryName(cat);
    if (norm === 'Tradicional') return 'Pizzas Tradicionais';
    if (norm === 'Especial') return 'Pizzas Especiais';
    if (norm === 'Premium') return 'Pizzas Premium';
    return `Pizzas ${norm}`;
  };

  const flavorCountOptions = Array.from(
    { length: Math.max(1, Math.min(3, maxSaboresTamanho)) },
    (_, i) => i + 1
  );

  const hasBordaRecheada =
    permiteBorda &&
    Boolean(selectedBorda) &&
    selectedBorda!.nome.trim().toLowerCase() !== 'sem borda';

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
        {/* Topo limpo: apenas voltar, título da etapa atual e fechar (sem barra de 4 botões) */}
        <div className="px-4 sm:px-5 py-4 bg-gradient-to-r from-[#C2410C] to-[#9A3412] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {step > 1 && (
              <button
                type="button"
                onClick={handleBack}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Voltar etapa"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-orange-100 flex items-center gap-1 truncate">
                <Flame className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{parceiroNome}</span>
              </p>
              <h2 className="text-lg font-extrabold truncate">
                {step === 1 && 'Escolha o tamanho'}
                {step === 2 && 'Quantos sabores?'}
                {step === 3 && 'Escolha a borda'}
                {step === 4 && 'Escolha os sabores'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Fechar montador"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Conteúdo */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-[#FAFBFD]">
          {/* PASSO 1: TAMANHO (sem preços dentro dos cards + faixa horizontal compacta abaixo) */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {tamanhos.map((tam) => {
                  const selected = tam.id === selectedTamanho?.id;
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
                      className={`p-4 rounded-2xl border text-left cursor-pointer transition-all space-y-1 min-h-[82px] flex flex-col justify-center ${
                        selected
                          ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                          : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-extrabold text-[#0F172A]">
                          {tam.nome}
                        </span>
                        {selected && (
                          <span className="w-5 h-5 rounded-full bg-orange-600 text-white inline-flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-[#64748B] tabular-nums">
                        {tam.fatias} fatias
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Faixa horizontal compacta com os preços do tamanho selecionado */}
              {selectedTamanho && (
                <div className="rounded-xl bg-white border border-orange-200 px-3.5 py-2.5 flex items-center justify-center flex-wrap gap-x-3 gap-y-1 text-xs shadow-xs">
                  {categorias.map((cat, idx) => (
                    <React.Fragment key={cat}>
                      {idx > 0 && (
                        <span className="text-[#CBD5E1] font-bold" aria-hidden="true">
                          |
                        </span>
                      )}
                      <span className="tabular-nums whitespace-nowrap">
                        <strong className="text-[#334155]">{cat}:</strong>{' '}
                        <span className="font-extrabold text-[#15803D]">
                          {formatBRL(getPizzaPriceForCategory(selectedTamanho, cat))}
                        </span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}

              {selectedTamanho && (
                <p className="text-[11px] text-center text-[#64748B]">
                  <strong>{selectedTamanho.nome}</strong> permite até{' '}
                  <strong className="text-orange-700">
                    {Math.min(3, maxSaboresTamanho)}{' '}
                    {Math.min(3, maxSaboresTamanho) === 1 ? 'sabor' : 'sabores'}
                  </strong>
                  . Preços exibidos acima para cada categoria.
                </p>
              )}
            </div>
          )}

          {/* PASSO 2: QUANTOS SABORES (SVGs interativos de pizza dividida) */}
          {step === 2 && (
            <div className="space-y-4">
              <p className="text-xs text-[#475569] text-center">
                Tamanho <strong>{selectedTamanho?.nome}</strong> ({selectedTamanho?.fatias} fatias). Ao misturar categorias, vale o valor da categoria mais cara.
              </p>

              <div
                className={`grid gap-3 ${
                  flavorCountOptions.length === 1
                    ? 'grid-cols-1 max-w-xs mx-auto'
                    : flavorCountOptions.length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-3'
                }`}
              >
                {flavorCountOptions.map((n) => {
                  const selected = qtdSabores === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setQtdSabores(n)}
                      className={`p-4 rounded-2xl border text-center cursor-pointer transition-all space-y-2 ${
                        selected
                          ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                          : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                      }`}
                    >
                      <MiniPizzaCountSvg parts={n} selected={selected} />
                      <div>
                        <span className="text-sm font-extrabold text-[#0F172A] block">
                          {n === 1 ? '1 sabor' : n === 2 ? '2 sabores' : '3 sabores'}
                        </span>
                        <span className="text-[11px] text-[#64748B] block">
                          {n === 1 ? 'Inteira' : n === 2 ? 'Meio a meio' : 'Em 3 partes'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* PASSO 3: BORDA (lista vertical mobile-first) */}
          {step === 3 && (
            <div className="flex flex-col gap-2.5">
              {bordas.map((borda) => {
                const selected = borda.id === selectedBorda?.id;
                return (
                  <button
                    key={borda.id}
                    type="button"
                    onClick={() => setSelectedBordaId(borda.id)}
                    className={`w-full min-h-[54px] px-4 py-3.5 rounded-2xl border text-left cursor-pointer transition-all flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-200'
                        : 'bg-white border-[#E6E9EF] hover:border-orange-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-orange-600 border-orange-600 text-white'
                            : 'border-[#CBD5E1] bg-white'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                      </span>
                      <span className="text-sm font-extrabold text-[#0F172A] truncate">
                        {borda.nome}
                      </span>
                    </div>
                    <span className="text-sm font-extrabold text-[#15803D] tabular-nums shrink-0">
                      {borda.preco === 0 ? 'Grátis' : `+ ${formatBRL(borda.preco)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* PASSO 4: SABORES AGRUPADOS + MINI-PIZZA SVG INTERATIVA NO CANTO */}
          {step === 4 && (
            <div className="space-y-4">
              {/* Cabeçalho fixo com mini-pizza SVG em tempo real */}
              <div className="sticky top-0 z-10 -mx-4 sm:-mx-5 px-4 sm:px-5 py-3 bg-[#FAFBFD]/95 backdrop-blur-xs border-b border-orange-100 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-extrabold text-[#0F172A]">
                    Selecione{' '}
                    <span className="text-orange-700">
                      {qtdSabores} {qtdSabores === 1 ? 'sabor' : 'sabores'}
                    </span>{' '}
                    ({selectedSaborIds.length}/{qtdSabores})
                  </p>
                  <div className="space-y-0.5">
                    {Array.from({ length: qtdSabores }).map((_, idx) => {
                      const s = selectedSabores[idx];
                      const prefix = qtdSabores > 1 ? `1/${qtdSabores} ` : '';
                      return (
                        <p
                          key={idx}
                          className={`text-[11px] truncate ${
                            s ? 'font-bold text-[#334155]' : 'text-[#94A3B8] italic'
                          }`}
                        >
                          {s ? `${prefix}${s.nome}` : `${prefix}Toque para escolher`}
                        </p>
                      );
                    })}
                  </div>
                  {allowAdminCreate && (
                    <button
                      type="button"
                      onClick={() => setShowNewFlavor((v) => !v)}
                      className="mt-1 h-7 px-2.5 rounded-lg bg-[#0F172A] text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Novo sabor</span>
                    </button>
                  )}
                </div>

                <InteractivePizzaPreviewSvg
                  slots={qtdSabores}
                  selectedSabores={selectedSabores}
                  hasBordaRecheada={hasBordaRecheada}
                />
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

              {/* Seções agrupadas: Tradicional -> Especial -> Premium */}
              <div className="space-y-4">
                {groupedSabores.map(({ categoria, items }) => {
                  const catPrice = getPizzaPriceForCategory(selectedTamanho, categoria);
                  return (
                    <section key={categoria} className="space-y-2">
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#E6E9EF]">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#334155]">
                          {categoryHeadingLabel(categoria)}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10.5px] font-extrabold tabular-nums ${categoryBadgeClass(categoria)}`}
                        >
                          {formatBRL(catPrice)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {items.map((sabor) => {
                          const selectedIdx = selectedSaborIds.indexOf(sabor.id);
                          const selected = selectedIdx !== -1;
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
                                  <span className="text-[11px] font-extrabold text-[#15803D] tabular-nums shrink-0">
                                    {formatBRL(catPrice)}
                                  </span>
                                )}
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
                    </section>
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
                  {permiteBorda && selectedBorda
                    ? ` · ${
                        selectedBorda.nome.toLowerCase() === 'sem borda'
                          ? 'Sem borda'
                          : `Borda ${selectedBorda.nome}`
                      }`
                    : ''}
                </p>
                {hasMixedCategories && (
                  <p className="text-[11px] text-amber-800 font-semibold">
                    Regra do sabor mais caro aplicada: categoria{' '}
                    <strong>{priceCalc.winningCategory}</strong> ({formatBRL(priceCalc.basePrice)})
                    {priceCalc.bordaPrice > 0 ? ` + borda ${formatBRL(priceCalc.bordaPrice)}` : ''}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-[#E6E9EF] bg-white flex items-center justify-between gap-3 shrink-0">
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
                onClick={handleBack}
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
                onClick={handleNext}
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
