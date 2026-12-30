import React, { useRef } from 'react';
import {
  ArrowUpCircle,
  ChevronDown,
  ExternalLink,
} from 'lucide-react';

export type AccordionMenuKey =
  | 'pedidos'
  | 'financeiro'
  | 'clientes'
  | 'produtos'
  | 'loja_virtual'
  | 'configuracoes';

export interface AccordionSubItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  active?: boolean;
  badge?: number;
  badgeTone?: 'rose' | 'amber';
  href?: string;
  external?: boolean;
  dividerBefore?: boolean;
  onClick?: () => void;
}

export interface AccordionNavEntry {
  id: string;
  accordionKey?: AccordionMenuKey;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  active?: boolean;
  locked?: boolean;
  badge?: number;
  badgeTone?: 'rose' | 'amber';
  onClick?: () => void;
  subItems?: AccordionSubItem[];
}

export interface AccordionNavSection {
  title?: string;
  items: AccordionNavEntry[];
}

interface SidebarAccordionNavProps {
  sections: AccordionNavSection[];
  openKey: AccordionMenuKey | null;
  collapsed?: boolean;
  onToggleKey: (key: AccordionMenuKey) => void;
  onRequestExpandSidebar?: () => void;
  onLeafClick?: () => void;
}

export const SidebarAccordionNav: React.FC<SidebarAccordionNavProps> = ({
  sections,
  openKey,
  collapsed = false,
  onToggleKey,
  onRequestExpandSidebar,
  onLeafClick,
}) => {
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const handleAccordionToggle = (key: AccordionMenuKey) => {
    if (collapsed) {
      onRequestExpandSidebar?.();
      if (openKey !== key) {
        onToggleKey(key);
      }
      window.setTimeout(() => {
        itemRefs.current[key]?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }, 120);
      return;
    }

    const willOpen = openKey !== key;
    onToggleKey(key);
    if (willOpen) {
      window.setTimeout(() => {
        itemRefs.current[key]?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }, 110);
    }
  };

  return (
    <nav
      aria-label="Navegação principal"
      className="min-h-0 flex-1 overflow-y-auto px-3 py-2 space-y-4 overscroll-contain"
    >
      {sections.map((section, sIdx) => {
        if (section.items.length === 0) return null;
        return (
          <div key={section.title || `section-${sIdx}`} className="flex flex-col gap-1">
            {!collapsed && section.title && (
              <p className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
                {section.title}
              </p>
            )}

            {section.items.map((item) => {
              const Icon = item.locked ? ArrowUpCircle : item.icon;
              const hasSubs = Boolean(
                !item.locked && item.subItems && item.subItems.length > 0 && item.accordionKey
              );

              if (!hasSubs) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.onClick?.();
                      onLeafClick?.();
                    }}
                    title={collapsed ? item.label : item.locked ? `${item.label} (disponível em upgrade)` : undefined}
                    className={`w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3'
                    } py-2 rounded-lg text-[14px] transition-colors cursor-pointer whitespace-nowrap ${
                      item.locked
                        ? 'text-[#9CA3AF] dark:text-slate-500 hover:bg-white/50 dark:hover:bg-slate-800/40 font-normal'
                        : item.active
                          ? 'bg-white dark:bg-slate-800 text-[#111827] dark:text-white font-medium shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
                          : 'text-[#374151] dark:text-slate-300 font-normal hover:bg-white/60 dark:hover:bg-slate-800/60 hover:text-[#111827] dark:hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-[18px] h-[18px] shrink-0 ${
                          item.locked
                            ? 'text-[#9CA3AF] dark:text-slate-500'
                            : item.active
                              ? 'text-[#111827] dark:text-white'
                              : 'text-[#4B5563] dark:text-slate-400'
                        }`}
                        strokeWidth={1.75}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && !item.locked && item.badge && item.badge > 0 ? (
                      <span
                        className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-medium tabular-nums inline-flex items-center justify-center shrink-0 ${
                          item.badgeTone === 'amber'
                            ? 'bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              }

              const key = item.accordionKey!;
              const isOpen = !collapsed && openKey === key;

              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[key] = el;
                  }}
                  className="flex flex-col gap-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleAccordionToggle(key)}
                    aria-expanded={isOpen}
                    title={collapsed ? item.label : undefined}
                    className={`relative w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3'
                    } py-2 rounded-lg text-[14px] transition-colors cursor-pointer whitespace-nowrap ${
                      item.active
                        ? 'bg-white/80 dark:bg-slate-800/80 text-[#111827] dark:text-white font-medium'
                        : 'text-[#374151] dark:text-slate-300 font-normal hover:bg-white/60 dark:hover:bg-slate-800/60 hover:text-[#111827] dark:hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-[18px] h-[18px] shrink-0 ${
                          item.active
                            ? 'text-[#111827] dark:text-white'
                            : 'text-[#4B5563] dark:text-slate-400'
                        }`}
                        strokeWidth={1.75}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && (
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {item.badge && item.badge > 0 ? (
                          <span
                            className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-medium tabular-nums inline-flex items-center justify-center ${
                              item.badgeTone === 'amber'
                                ? 'bg-[#FEF3C7] text-[#B45309]'
                                : 'bg-[#FEE2E2] text-[#B91C1C]'
                            }`}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                        <ChevronDown
                          strokeWidth={1.75}
                          className={`w-4 h-4 text-[#6B7280] shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    )}

                    {collapsed && item.badge && item.badge > 0 ? (
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#DC2626]" />
                    ) : null}
                  </button>

                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                      isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                    aria-hidden={!isOpen}
                  >
                    <div className="overflow-hidden">
                      <div className="ml-5 pl-3 py-1 flex flex-col gap-0.5 border-l border-[#D1D5DB] dark:border-slate-700">
                        {item.subItems!.map((sub) => {
                          const SubIcon = sub.icon;
                          const commonClass = `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                            sub.active
                              ? 'bg-white dark:bg-slate-800 text-[#111827] dark:text-white font-medium shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
                              : 'text-[#4B5563] dark:text-slate-400 font-normal hover:text-[#111827] dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-800/60'
                          }`;

                          const inner = (
                            <>
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <SubIcon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                                <span className="truncate">{sub.label}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 shrink-0">
                                {sub.badge && sub.badge > 0 ? (
                                  <span
                                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-medium tabular-nums inline-flex items-center justify-center ${
                                      sub.badgeTone === 'amber'
                                        ? 'bg-[#FEF3C7] text-[#B45309]'
                                        : 'bg-[#FEE2E2] text-[#B91C1C]'
                                    }`}
                                  >
                                    {sub.badge}
                                  </span>
                                ) : null}
                                {sub.external && (
                                  <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
                                )}
                              </span>
                            </>
                          );

                          return (
                            <React.Fragment key={sub.id}>
                              {sub.dividerBefore && (
                                <div className="my-1 border-t border-[#D1D5DB] dark:border-slate-700" />
                              )}
                              {sub.href ? (
                                <a
                                  href={sub.href}
                                  target={sub.external ? '_blank' : undefined}
                                  rel={sub.external ? 'noopener noreferrer' : undefined}
                                  onClick={() => onLeafClick?.()}
                                  tabIndex={isOpen ? 0 : -1}
                                  className={commonClass}
                                >
                                  {inner}
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    sub.onClick?.();
                                    onLeafClick?.();
                                  }}
                                  tabIndex={isOpen ? 0 : -1}
                                  className={commonClass}
                                >
                                  {inner}
                                </button>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
};
