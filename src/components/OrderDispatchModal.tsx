import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  MapPin,
  Package,
  Truck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  compareOrdersByCityAndBairro,
  extractLocalISODate,
  formatBRL,
  formatFullAddressForMaps,
  formatScheduleLabel,
  formatShortDate,
  getHojeLocalISO,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
  NO_BAIRRO_LABEL,
  NO_CITY_LABEL,
  shiftISO,
} from '../lib/format';
import { OrderStatus, Pedido, Produto } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

export type DispatchDateMode = 'hoje' | 'amanha' | 'todos' | 'data';

export type ProductDispatchSpec = Pick<
  Produto,
  'id' | 'nome' | 'tipo_produto' | 'produto_raiz_id' | 'quantidade_por_kit'
>;

interface OrderDispatchModalProps {
  open: boolean;
  onClose: () => void;
  orders: Pedido[];
  products: ProductDispatchSpec[];
}

interface AggregatedDispatchItem {
  key: string;
  produtoId: string | null;
  produtoNome: string;
  isKit: boolean;
  unitsPerItem: number;
  totalPackages: number;
  totalPhysicalUnits: number;
  orderIds: Set<string>;
}

interface BairroGroupSummary {
  label: string;
  orderCount: number;
  physicalUnits: number;
}

interface CityRegionSummary {
  city: string;
  hasCity: boolean;
  orderCount: number;
  physicalUnits: number;
  bairros: BairroGroupSummary[];
}

const STATUS_FILTER_OPTIONS: { key: OrderStatus; label: string }[] = [
  { key: 'pendente', label: 'Pendentes' },
  { key: 'em_rota', label: 'Em Rota' },
  { key: 'proxima', label: 'Próxima' },
  { key: 'entregue', label: 'Finalizados' },
  { key: 'cancelado', label: 'Cancelados' },
];

export function matchesDispatchDate(
  order: Pedido,
  dateMode: DispatchDateMode,
  customDate: string,
  today: string
): boolean {
  if (dateMode === 'todos') {
    return true;
  }

  const targetDate =
    dateMode === 'hoje'
      ? today
      : dateMode === 'amanha'
        ? shiftISO(today, 1)
        : customDate || today;

  const isTargetToday = targetDate === today;

  if (order.status === 'entregue') {
    return getOrderEffectiveDateISO(order) === targetDate;
  }

  // Pedidos ativos sem data_entrega agendada ou com data atrasada pertencem à fila imediata de Hoje
  const iso = extractLocalISODate(order.data_entrega);
  if (!iso) {
    return isTargetToday;
  }
  if (isTargetToday && order.status !== 'cancelado' && iso < today) {
    return true;
  }

  return iso === targetDate;
}

function resolveCityAndBairro(order: Pedido): {
  city: string;
  hasCity: boolean;
  bairro: string;
} {
  const parts = getOrderAddressParts(order);
  const city = parts.cidade || NO_CITY_LABEL;
  const bairro = parts.bairro || NO_BAIRRO_LABEL;
  return {
    city,
    hasCity: Boolean(parts.cidade),
    bairro,
  };
}

export const OrderDispatchModal: React.FC<OrderDispatchModalProps> = ({
  open,
  onClose,
  orders,
  products,
}) => {
  const today = getHojeLocalISO();
  const tomorrow = shiftISO(today, 1);

  const [dateMode, setDateMode] = useState<DispatchDateMode>('hoje');
  const [customDate, setCustomDate] = useState<string>(today);
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [selectedStatuses, setSelectedStatuses] = useState<OrderStatus[]>([
    'pendente',
    'em_rota',
    'proxima',
  ]);
  const [showNeighborhoods, setShowNeighborhoods] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const productById = useMemo(() => {
    const map = new Map<string, ProductDispatchSpec>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const productByName = useMemo(() => {
    const map = new Map<string, ProductDispatchSpec>();
    for (const p of products) {
      if (p.nome) {
        map.set(p.nome.trim().toLowerCase(), p);
      }
    }
    return map;
  }, [products]);

  const resolveUnitsPerItem = (
    produtoId: string | null,
    produtoNome: string
  ): { isKit: boolean; unitsPerItem: number } => {
    const prod =
      (produtoId ? productById.get(produtoId) : undefined) ||
      productByName.get((produtoNome || '').trim().toLowerCase());

    if (!prod) {
      return { isKit: false, unitsPerItem: 1 };
    }

    const qtyPerKit = Number(prod.quantidade_por_kit) || 1;
    const isKit = prod.tipo_produto === 'kit' || qtyPerKit > 1;
    return {
      isKit,
      unitsPerItem: isKit ? Math.max(1, qtyPerKit) : 1,
    };
  };

  const toggleStatus = (status: OrderStatus) => {
    setSelectedStatuses((prev) => {
      if (prev.includes(status)) {
        if (prev.length === 1) return prev;
        return prev.filter((s) => s !== status);
      }
      return [...prev, status];
    });
  };

  const baseDateStatusOrders = useMemo(() => {
    const statusSet = new Set<OrderStatus>(selectedStatuses);
    return orders.filter(
      (o) =>
        statusSet.has(o.status) &&
        matchesDispatchDate(o, dateMode, customDate, today)
    );
  }, [orders, selectedStatuses, dateMode, customDate, today]);

  const cityOptions = useMemo(() => {
    const map = new Map<string, { label: string; count: number; hasCity: boolean }>();
    for (const o of baseDateStatusOrders) {
      const { city, hasCity } = resolveCityAndBairro(o);
      const key = hasCity ? city.toLowerCase() : '__sem_cidade__';
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { label: city, count: 1, hasCity });
    }
    return Array.from(map.entries())
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => {
        if (a.hasCity !== b.hasCity) return a.hasCity ? -1 : 1;
        return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
      });
  }, [baseDateStatusOrders]);

  const filteredOrders = useMemo(() => {
    const list = !selectedCity
      ? baseDateStatusOrders
      : baseDateStatusOrders.filter((o) => {
          const { city, hasCity } = resolveCityAndBairro(o);
          if (selectedCity === '__sem_cidade__') return !hasCity;
          return hasCity && city.toLowerCase() === selectedCity.toLowerCase();
        });
    return [...list].sort(compareOrdersByCityAndBairro);
  }, [baseDateStatusOrders, selectedCity]);

  const { itemsList, totalPedidos, totalVolumes, totalPhysicalUnits, cityGroups } =
    useMemo(() => {
      const grouped = new Map<string, AggregatedDispatchItem>();
      const cityMap = new Map<
        string,
        {
          city: string;
          hasCity: boolean;
          orderCount: number;
          physicalUnits: number;
          bairroMap: Map<string, BairroGroupSummary>;
        }
      >();
      let volumes = 0;
      let physical = 0;

      for (const order of filteredOrders) {
        let orderPhysicalUnits = 0;
        const itens = order.pedido_itens || [];

        for (const item of itens) {
          const qty = Math.max(0, Number(item.quantidade) || 0);
          if (qty <= 0) continue;

          const spec = resolveUnitsPerItem(item.produto_id, item.produto_nome);
          const itemPhysical = qty * spec.unitsPerItem;

          volumes += qty;
          physical += itemPhysical;
          orderPhysicalUnits += itemPhysical;

          const key = item.produto_id
            ? `id:${item.produto_id}`
            : `name:${(item.produto_nome || 'Item').trim().toLowerCase()}`;

          const existing = grouped.get(key);
          if (existing) {
            existing.totalPackages += qty;
            existing.totalPhysicalUnits += itemPhysical;
            existing.orderIds.add(order.id);
          } else {
            grouped.set(key, {
              key,
              produtoId: item.produto_id,
              produtoNome: item.produto_nome || 'Produto sem nome',
              isKit: spec.isKit,
              unitsPerItem: spec.unitsPerItem,
              totalPackages: qty,
              totalPhysicalUnits: itemPhysical,
              orderIds: new Set([order.id]),
            });
          }
        }

        const { city, hasCity, bairro } = resolveCityAndBairro(order);
        const cityKey = hasCity ? city.toLowerCase() : '__sem_cidade__';
        let cityEntry = cityMap.get(cityKey);
        if (!cityEntry) {
          cityEntry = {
            city,
            hasCity,
            orderCount: 0,
            physicalUnits: 0,
            bairroMap: new Map(),
          };
          cityMap.set(cityKey, cityEntry);
        }
        cityEntry.orderCount += 1;
        cityEntry.physicalUnits += orderPhysicalUnits;

        const bairroKey = bairro.toLowerCase();
        const prevBairro = cityEntry.bairroMap.get(bairroKey);
        if (prevBairro) {
          prevBairro.orderCount += 1;
          prevBairro.physicalUnits += orderPhysicalUnits;
        } else {
          cityEntry.bairroMap.set(bairroKey, {
            label: bairro,
            orderCount: 1,
            physicalUnits: orderPhysicalUnits,
          });
        }
      }

      const sortedItems = Array.from(grouped.values()).sort((a, b) => {
        if (b.totalPhysicalUnits !== a.totalPhysicalUnits) {
          return b.totalPhysicalUnits - a.totalPhysicalUnits;
        }
        return a.produtoNome.localeCompare(b.produtoNome, 'pt-BR');
      });

      const sortedCities: CityRegionSummary[] = Array.from(cityMap.values())
        .sort((a, b) => {
          if (a.hasCity !== b.hasCity) return a.hasCity ? -1 : 1; // Sem Cidade always last
          return a.city.localeCompare(b.city, 'pt-BR', { sensitivity: 'base' });
        })
        .map((c) => ({
          city: c.city,
          hasCity: c.hasCity,
          orderCount: c.orderCount,
          physicalUnits: c.physicalUnits,
          bairros: Array.from(c.bairroMap.values()).sort((a, b) => {
            const aEmpty = a.label === NO_BAIRRO_LABEL;
            const bEmpty = b.label === NO_BAIRRO_LABEL;
            if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
            return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
          }),
        }));

      return {
        itemsList: sortedItems,
        totalPedidos: filteredOrders.length,
        totalVolumes: volumes,
        totalPhysicalUnits: physical,
        cityGroups: sortedCities,
      };
    }, [filteredOrders, productById, productByName]);

  const datePeriodLabel = useMemo(() => {
    if (dateMode === 'hoje') return `Hoje (${formatShortDate(today)})`;
    if (dateMode === 'amanha') return `Amanhã (${formatShortDate(tomorrow)})`;
    if (dateMode === 'todos') return 'Todos Pendentes (Sem Data)';
    return formatShortDate(customDate || today);
  }, [dateMode, customDate, today, tomorrow]);

  const handleCopyWhatsApp = async () => {
    if (filteredOrders.length === 0) {
      toast.error('Nenhum pedido para copiar neste filtro.');
      return;
    }

    const statusNames = STATUS_FILTER_OPTIONS.filter((s) =>
      selectedStatuses.includes(s.key)
    )
      .map((s) => s.label)
      .join(' + ');

    const cityFilterLabel = selectedCity
      ? cityOptions.find((c) => c.key === selectedCity)?.label || selectedCity
      : 'Todas as Cidades';

    const lines: string[] = [
      `📦 *ORDEM DE SAÍDA — ${datePeriodLabel}*`,
      `📋 Status: ${statusNames} | Cidade: ${cityFilterLabel}`,
      `📊 Resumo: *${totalPedidos}* ${totalPedidos === 1 ? 'pedido' : 'pedidos'} | *${totalVolumes}* ${totalVolumes === 1 ? 'volume' : 'volumes'} | *${totalPhysicalUnits} un. físicas*`,
      '',
      '🐔 *SEPARAÇÃO DE CARGA:*',
    ];

    if (itemsList.length === 0) {
      lines.push('• Sem itens vinculados nos pedidos');
    } else {
      for (const item of itemsList) {
        if (item.isKit && item.unitsPerItem > 1) {
          lines.push(
            `• *${item.totalPackages}x ${item.produtoNome}* (${item.unitsPerItem} un/kit) → *${item.totalPhysicalUnits} un. reais*`
          );
        } else {
          lines.push(
            `• *${item.totalPackages}x ${item.produtoNome}* → *${item.totalPhysicalUnits} un. reais*`
          );
        }
      }
    }

    lines.push(`*TOTAL GERAL PARA SEPARAR: ${totalPhysicalUnits} un. físicas*`);

    if (cityGroups.length > 0) {
      lines.push('');
      lines.push('📍 *CIDADES & BAIRROS:*');
      for (const cg of cityGroups) {
        lines.push(
          `• *${cg.city}* (${cg.orderCount} ${cg.orderCount === 1 ? 'pedido' : 'pedidos'} | ${cg.physicalUnits} un.)`
        );
        for (const b of cg.bairros) {
          lines.push(
            `   - ${b.label}: ${b.orderCount} ${b.orderCount === 1 ? 'ped.' : 'peds.'} (${b.physicalUnits} un.)`
          );
        }
      }
    }

    lines.push('');
    lines.push('🚚 *LISTA DE ENTREGAS (ORDENADA POR CIDADE → BAIRRO):*');
    let lastCityKey = '';
    filteredOrders.forEach((order, index) => {
      const { city, hasCity, bairro } = resolveCityAndBairro(order);
      const cityKey = hasCity ? city.toLowerCase() : '__sem_cidade__';
      if (cityKey !== lastCityKey) {
        lastCityKey = cityKey;
        lines.push(`\n*📍 ${city.toUpperCase()}*`);
      }
      const addr = formatFullAddressForMaps(getOrderAddressParts(order));
      const itensResumo = (order.pedido_itens || [])
        .map((it) => `${it.quantidade}x ${it.produto_nome}`)
        .join(', ');
      const scheduleSuffix =
        dateMode === 'todos' ? ` [${formatScheduleLabel(order.data_entrega)}]` : '';
      lines.push(
        `${index + 1}. *${order.cliente_nome}* (${bairro})${scheduleSuffix} — ${addr || 'Endereço não informado'} | ${itensResumo || 'Sem itens'} (${formatBRL(order.valor_total)})`
      );
    });

    const text = lines.join('\n');

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }

    setCopied(true);
    toast.success('Ordem de saída copiada para o WhatsApp!');
    setTimeout(() => setCopied(false), 2200);
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Ordem de Saída & Separação"
      subtitle={`Carga consolidada · ${datePeriodLabel}`}
      maxWidth="xl"
      headerTone="gradient"
      icon={<Package className="w-5 h-5" />}
      footer={
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            className="h-10 px-3"
          >
            Fechar
          </Button>
          <Button
            type="button"
            variant="gradient"
            size="sm"
            onClick={handleCopyWhatsApp}
            disabled={filteredOrders.length === 0}
            leftIcon={
              copied ? (
                <Check className="w-4 h-4" />
              ) : (
                <ClipboardCopy className="w-4 h-4" />
              )
            }
            className="flex-1 h-10 text-xs font-bold"
          >
            {copied ? 'Copiado para o WhatsApp!' : '📋 Copiar Ordem de Saída (WhatsApp)'}
          </Button>
        </div>
      }
    >
      <div className="p-3 sm:p-4 space-y-3">
        {/* Seletor Rápido de Data + Input Date */}
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDateMode('hoje');
                setCustomDate(today);
              }}
              className={`h-8 px-2 rounded-lg border text-xs font-bold cursor-pointer transition-all truncate ${
                dateMode === 'hoje'
                  ? 'gema-gradient text-white border-transparent shadow-xs'
                  : 'bg-surface-2 border-border text-ink hover:border-primary/40'
              }`}
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode('amanha');
                setCustomDate(tomorrow);
              }}
              className={`h-8 px-2 rounded-lg border text-xs font-bold cursor-pointer transition-all truncate ${
                dateMode === 'amanha'
                  ? 'gema-gradient text-white border-transparent shadow-xs'
                  : 'bg-surface-2 border-border text-ink hover:border-primary/40'
              }`}
            >
              Amanhã
            </button>
            <button
              type="button"
              onClick={() => setDateMode('todos')}
              className={`h-8 px-1.5 rounded-lg border text-[11px] sm:text-xs font-bold cursor-pointer transition-all truncate ${
                dateMode === 'todos'
                  ? 'gema-gradient text-white border-transparent shadow-xs'
                  : 'bg-surface-2 border-border text-ink hover:border-primary/40'
              }`}
            >
              Todos Pendentes
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label="Selecionar data da ordem de saída"
              value={dateMode === 'amanha' ? tomorrow : dateMode === 'hoje' ? today : customDate}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                setCustomDate(val);
                if (val === today) setDateMode('hoje');
                else if (val === tomorrow) setDateMode('amanha');
                else setDateMode('data');
              }}
              className="w-full sm:w-44 h-9 px-2.5 rounded-lg border border-border bg-surface-2/70 text-base sm:text-xs font-semibold text-ink outline-none focus:border-primary"
            />

            <div className="flex items-center gap-1 flex-wrap flex-1">
              {STATUS_FILTER_OPTIONS.map((opt) => {
                const active = selectedStatuses.includes(opt.key);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleStatus(opt.key)}
                    className={`h-7 px-2 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-primary-soft border-primary/40 text-primary'
                        : 'bg-surface border-border text-muted hover:text-ink'
                    }`}
                  >
                    {active ? '✓ ' : ''}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {cityOptions.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
              <button
                type="button"
                onClick={() => setSelectedCity('')}
                className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  !selectedCity
                    ? 'gema-gradient text-white border-transparent'
                    : 'bg-surface border-border text-muted hover:text-ink'
                }`}
              >
                Todas Cidades ({baseDateStatusOrders.length})
              </button>
              {cityOptions.map((c) => {
                const active = selectedCity === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setSelectedCity(active ? '' : c.key)}
                    className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                    }`}
                  >
                    {c.label} ({c.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Grade 3 Colunas Compacta: Pedidos | Volumes/Kits | Total de Unidades Físicas */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="p-2 rounded-lg bg-surface-2/80 border border-border min-w-0">
            <span className="block text-[10px] font-semibold text-muted uppercase tracking-wide truncate">
              Pedidos
            </span>
            <strong className="block font-mono-num text-sm sm:text-base font-bold text-ink truncate mt-0.5">
              {totalPedidos} {totalPedidos === 1 ? 'pedido' : 'pedidos'}
            </strong>
          </div>

          <div className="p-2 rounded-lg bg-surface-2/80 border border-border min-w-0">
            <span className="block text-[10px] font-semibold text-muted uppercase tracking-wide truncate">
              Volumes / Kits
            </span>
            <strong className="block font-mono-num text-sm sm:text-base font-bold text-ink truncate mt-0.5">
              {totalVolumes} {totalVolumes === 1 ? 'pacote' : 'pacotes'}
            </strong>
          </div>

          <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200 dark:border-emerald-800/70 min-w-0">
            <span className="block text-[10px] font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-wide truncate">
              Unid. Físicas
            </span>
            <strong className="block font-mono-num text-sm sm:text-base font-extrabold text-emerald-700 dark:text-emerald-300 truncate mt-0.5">
              {totalPhysicalUnits} un.
            </strong>
          </div>
        </div>

        {/* Tabela / Lista Detalhada de Separação por Produto & Kit */}
        <div className="rounded-xl border border-border bg-surface overflow-hidden">
          <div className="px-3 py-2 border-b border-border bg-surface-2/60 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">
              Separação por Produto &amp; Kit
            </span>
            <span className="text-[11px] font-semibold text-muted font-mono-num">
              {itemsList.length} {itemsList.length === 1 ? 'item' : 'itens'}
            </span>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="px-3 py-6 text-center space-y-1">
              <Truck className="w-5 h-5 text-muted mx-auto" />
              <p className="text-xs font-semibold text-ink">
                Nenhum pedido encontrado para {datePeriodLabel}
              </p>
              <p className="text-[11px] text-muted">
                Altere a data ou inclua outros status acima para montar a separação.
              </p>
            </div>
          ) : itemsList.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-muted">
              Os {totalPedidos} pedidos selecionados não possuem itens vinculados.
            </div>
          ) : (
            <>
              <ul className="divide-y divide-border">
                {itemsList.map((item) => {
                  const orderCount = item.orderIds.size;
                  const qtyLabel =
                    item.isKit && item.unitsPerItem > 1
                      ? `${item.totalPackages} ${item.totalPackages === 1 ? 'kit' : 'kits'}`
                      : `${item.totalPackages} un.`;

                  return (
                    <li
                      key={item.key}
                      className="py-2 px-2.5 flex items-center justify-between gap-2 hover:bg-surface-2/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-ink truncate">
                          {item.produtoNome}
                        </p>
                        <p className="text-[11px] text-muted truncate">
                          {orderCount} {orderCount === 1 ? 'pedido' : 'pedidos'}
                          {item.isKit && item.unitsPerItem > 1
                            ? ` • ${item.unitsPerItem} un/kit`
                            : ' • Unitário'}
                        </p>
                      </div>

                      <div className="text-right shrink-0 font-mono-num text-xs whitespace-nowrap">
                        <span className="text-muted font-semibold">{qtyLabel}</span>
                        <span className="text-muted mx-1">→</span>
                        <strong className="font-extrabold text-emerald-700 dark:text-emerald-300">
                          {item.totalPhysicalUnits} un. reais
                        </strong>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="px-3 py-2 border-t border-border bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-ink">
                  Total Geral de Unidades Físicas
                </span>
                <strong className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                  {totalPhysicalUnits} un. reais
                </strong>
              </div>
            </>
          )}
        </div>

        {/* Resumo Hierárquico por Cidade -> Bairro (Recolhível) */}
        {cityGroups.length > 0 && (
          <div className="rounded-xl border border-border bg-surface overflow-hidden">
            <button
              type="button"
              onClick={() => setShowNeighborhoods((prev) => !prev)}
              className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-surface-2/50 hover:bg-surface-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
                <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
                Resumo por Cidade &amp; Bairro ({cityGroups.length})
              </span>
              {showNeighborhoods ? (
                <ChevronUp className="w-4 h-4 text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-muted shrink-0" />
              )}
            </button>

            {showNeighborhoods && (
              <div className="p-2.5 space-y-2 border-t border-border">
                {cityGroups.map((cg) => (
                  <div
                    key={cg.city}
                    className="rounded-lg bg-surface-2/60 border border-border/80 p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-bold truncate ${
                          cg.hasCity ? 'text-ink' : 'text-muted italic'
                        }`}
                      >
                        📍 {cg.city}
                      </span>
                      <span className="font-mono-num text-[11px] shrink-0 text-muted">
                        {cg.orderCount} {cg.orderCount === 1 ? 'pedido' : 'pedidos'} ·{' '}
                        <strong className="text-emerald-700 dark:text-emerald-300">
                          {cg.physicalUnits} un.
                        </strong>
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {cg.bairros.map((b) => (
                        <div
                          key={`${cg.city}-${b.label}`}
                          className="px-2 py-0.5 rounded-md bg-surface border border-border text-[11px] flex items-center gap-1"
                        >
                          <span className="font-semibold text-ink">{b.label}:</span>
                          <span className="font-mono-num text-muted">
                            {b.orderCount}
                          </span>
                          <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300">
                            ({b.physicalUnits} un.)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
};
