import React, { useRef } from 'react';
import {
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
  icon: React.ComponentType<{ className?: string }>;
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
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  badge?: number;
  badgeTone?: 'rose' | 'amber';
  onClick?: () => void;
  subItems?: AccordionSubItem[];
}

export interface AccordionNavSection {
  title: string;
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
      className="min-h-0 flex-1 overflow-y-auto px-3 py-4 space-y-5 overscroll-contain"
    >
      {sections.map((section) => {
        if (section.items.length === 0) return null;
        return (
          <div key={section.title} className="space-y-1">
            {!collapsed && (
              <p className="px-3 pb-0.5 text-[10px] font-bold uppercase tracking-widest text-white/55">
                {section.title}
              </p>
            )}

            {section.items.map((item) => {
              const Icon = item.icon;
              const hasSubs = Boolean(item.subItems && item.subItems.length > 0 && item.accordionKey);

              if (!hasSubs) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.onClick?.();
                      onLeafClick?.();
                    }}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
                    } py-2.5 rounded-2xl text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      item.active
                        ? 'bg-white text-[#4B0BDB] font-bold shadow-md shadow-black/15'
                        : 'text-white/85 hover:text-white hover:bg-white/12'
                    }`}
                  >
                    <span className="inline-flex items-center gap-3 min-w-0">
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && item.badge && item.badge > 0 ? (
                      <span
                        className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center shrink-0 ${
                          item.badgeTone === 'amber'
                            ? 'bg-amber-400 text-amber-950'
                            : 'bg-rose-500 text-white'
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
                  className="space-y-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleAccordionToggle(key)}
                    aria-expanded={isOpen}
                    title={collapsed ? item.label : undefined}
                    className={`relative w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
                    } py-2.5 rounded-2xl text-sm transition-all cursor-pointer whitespace-nowrap ${
                      item.active
                        ? 'bg-white/20 text-white font-bold shadow-sm'
                        : 'text-white/85 font-semibold hover:text-white hover:bg-white/12'
                    }`}
                  >
                    <span className="inline-flex items-center gap-3 min-w-0">
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && (
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {item.badge && item.badge > 0 ? (
                          <span
                            className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center ${
                              item.badgeTone === 'amber'
                                ? 'bg-amber-400 text-amber-950'
                                : 'bg-rose-500 text-white'
                            }`}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    )}

                    {collapsed && item.badge && item.badge > 0 ? (
                      <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-[#4B0BDB]" />
                    ) : null}
                  </button>

                  {/* Smooth CSS Grid Accordion Panel */}
                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                      isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                    aria-hidden={!isOpen}
                  >
                    <div className="overflow-hidden">
                      <div className="relative ml-5 pl-4 py-1 space-y-0.5 border-l border-white/25">
                        {item.subItems!.map((sub) => {
                          const SubIcon = sub.icon;
                          const commonClass = `w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-all cursor-pointer whitespace-nowrap ${
                            sub.active
                              ? 'bg-white text-[#4B0BDB] font-bold shadow-md shadow-black/15'
                              : 'text-white/80 font-semibold hover:text-white hover:bg-white/12'
                          }`;

                          const inner = (
                            <>
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <SubIcon className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{sub.label}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 shrink-0">
                                {sub.badge && sub.badge > 0 ? (
                                  <span
                                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center ${
                                      sub.badgeTone === 'amber'
                                        ? 'bg-amber-400 text-amber-950'
                                        : 'bg-rose-500 text-white'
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
                                <div className="my-1 border-t border-white/15" />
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
