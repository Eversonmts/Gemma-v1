import React, { useMemo, useState } from 'react';
import {
  Coffee,
  Eye,
  Headphones,
  MessageCircle,
  Minus,
  Package,
  Plus,
  Search,
  Shirt,
  ShoppingBag,
  Sparkles,
  Watch,
  X,
} from 'lucide-react';
import { formatBRL } from '../../lib/format';
import {
  DemoPreviewProduct,
  DEFAULT_STORE_PRIMARY,
  DEFAULT_STORE_SECONDARY,
  getStoreMonogram,
  normalizeHexColor,
  STOREFRONT_DEMO_PREVIEW_DATA,
} from '../../lib/storefrontConfig';

interface StorefrontDemoPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /** Permite visualizar a cor e nome desejados, mantendo produtos fictícios isolados */
  storeName?: string;
  primaryColor?: string;
  secondaryColor?: string;
  logoUrl?: string;
  bannerUrl?: string;
  slogan?: string;
}

const renderDemoIcon = (key: DemoPreviewProduct['iconKey'], className = 'w-11 h-11') => {
  switch (key) {
    case 'shirt':
      return <Shirt className={className} />;
    case 'headphones':
      return <Headphones className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'cup':
      return <Coffee className={className} />;
    case 'watch':
      return <Watch className={className} />;
    default:
      return <Package className={className} />;
  }
};

export const StorefrontDemoPreviewModal: React.FC<StorefrontDemoPreviewModalProps> = ({
  open,
  onClose,
  storeName,
  primaryColor,
  secondaryColor,
  logoUrl,
  bannerUrl,
  slogan,
}) => {
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [logoFailed, setLogoFailed] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  const brandName = (storeName || '').trim() || STOREFRONT_DEMO_PREVIEW_DATA.nome;
  const brandSlogan = (slogan || '').trim() || STOREFRONT_DEMO_PREVIEW_DATA.slogan;
  const primary = normalizeHexColor(
    primaryColor || STOREFRONT_DEMO_PREVIEW_DATA.primaryColor,
    DEFAULT_STORE_PRIMARY
  );
  const secondary = normalizeHexColor(
    secondaryColor || STOREFRONT_DEMO_PREVIEW_DATA.secondaryColor,
    DEFAULT_STORE_SECONDARY
  );

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return STOREFRONT_DEMO_PREVIEW_DATA.products.filter((p) => {
      const catOk = selectedCategory === 'Todos' || p.categoria === selectedCategory;
      const searchOk =
        !q ||
        p.nome.toLowerCase().includes(q) ||
        p.categoria.toLowerCase().includes(q) ||
        p.descricao.toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [selectedCategory, searchTerm]);

  const cartSummary = useMemo(() => {
    let count = 0;
    let total = 0;
    for (const p of STOREFRONT_DEMO_PREVIEW_DATA.products) {
      const q = cart[p.id] || 0;
      if (q > 0) {
        count += q;
        total += p.preco * q;
      }
    }
    return { count, total };
  }, [cart]);

  if (!open) return null;

  const updateCart = (id: string, delta: number) => {
    setCart((prev) => {
      const nextVal = Math.max(0, (prev[id] || 0) + delta);
      if (nextVal === 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: nextVal };
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Pré-visualização demonstrativa da loja virtual"
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-[#F7F7F5] text-[#18181B] rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-black/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Faixa exclusiva do modo demonstração */}
        <div className="px-4 sm:px-6 py-2.5 bg-[#18181B] text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Eye className="w-4 h-4 text-amber-300 shrink-0" />
            <p className="text-xs font-semibold truncate">
              <strong className="text-amber-300">Pré-visualização demonstrativa</strong>{' '}
              — dados fictícios exclusivos do painel admin (não salvos no banco nem visíveis aos clientes)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar pré-visualização"
            className="h-8 px-3 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Fechar</span>
          </button>
        </div>

        {/* Corpo rolável com template moderno de e-commerce */}
        <div className="flex-1 overflow-y-auto">
          {/* Topo / Navegação */}
          <header className="bg-white border-b border-black/8 sticky top-0 z-10">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center shrink-0 text-white font-bold text-xs"
                  style={{ backgroundColor: primary }}
                >
                  {logoUrl && !logoFailed ? (
                    <img
                      src={logoUrl}
                      alt={brandName}
                      onError={() => setLogoFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{getStoreMonogram(brandName)}</span>
                  )}
                </div>
                <span className="font-display font-bold text-base tracking-tight text-[#18181B] truncate">
                  {brandName}
                </span>
              </div>

              <div className="hidden sm:flex items-center flex-1 max-w-xs relative">
                <Search className="w-4 h-4 text-[#71717A] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar produtos..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F4F4F5] text-sm text-[#18181B] placeholder:text-[#71717A] outline-none focus:ring-2 focus:ring-black/15"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  className="h-9 px-3 rounded-xl text-white text-xs font-bold inline-flex items-center gap-2 cursor-default"
                  style={{ backgroundColor: primary }}
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span className="tabular-nums">{cartSummary.count}</span>
                </button>
              </div>
            </div>
          </header>

          {/* Hero editorial */}
          <section className="bg-white border-b border-black/8">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-3">
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: primary }}
                >
                  Catálogo Online • Exemplo Visual
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#18181B] leading-[1.08]">
                  {brandName}
                </h2>
                <p className="text-sm sm:text-base text-[#52525B] leading-relaxed max-w-lg">
                  {brandSlogan}
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('Todos')}
                    className="h-10 px-5 rounded-xl text-white text-xs font-bold cursor-pointer hover:opacity-92 transition-opacity"
                    style={{ backgroundColor: primary }}
                  >
                    Ver produtos
                  </button>
                  <span className="h-10 px-4 rounded-xl border border-black/12 bg-[#FAFAFA] text-[#3F3F46] text-xs font-semibold inline-flex items-center gap-1.5">
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Atendimento direto</span>
                  </span>
                </div>
              </div>

              <div className="md:col-span-5">
                <div
                  className="aspect-[4/3] rounded-2xl overflow-hidden border border-black/8 flex items-center justify-center relative"
                  style={{
                    background: `linear-gradient(135deg, ${primary} 0%, ${secondary} 100%)`,
                  }}
                >
                  {bannerUrl && !bannerFailed ? (
                    <img
                      src={bannerUrl}
                      alt={brandName}
                      onError={() => setBannerFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-white/90 px-6 space-y-2">
                      <div className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center mx-auto font-display text-xl font-extrabold">
                        {getStoreMonogram(brandName)}
                      </div>
                      <p className="text-xs font-medium text-white/80">
                        Área da imagem de capa da sua marca
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Categorias + Grid de Produtos */}
          <section className="max-w-4xl mx-auto px-4 sm:px-6 py-7 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {STOREFRONT_DEMO_PREVIEW_DATA.categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`h-8 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors border ${
                        active
                          ? 'text-white border-transparent'
                          : 'bg-white text-[#3F3F46] border-black/10 hover:border-black/25'
                      }`}
                      style={active ? { backgroundColor: primary } : undefined}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <div className="sm:hidden relative">
                <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar produtos..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-white border border-black/10 text-sm text-[#18181B] outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredProducts.map((product) => {
                const qty = cart[product.id] || 0;
                return (
                  <article
                    key={product.id}
                    className="group bg-white rounded-2xl border border-black/8 overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
                  >
                    {/* Área visual uniforme 4:3 */}
                    <div
                      className="aspect-[4/3] w-full flex items-center justify-center relative"
                      style={{
                        background: `linear-gradient(145deg, ${product.palette[0]} 0%, ${product.palette[1]} 100%)`,
                      }}
                    >
                      <div className="text-[#18181B]/65 group-hover:scale-105 transition-transform duration-200">
                        {renderDemoIcon(product.iconKey)}
                      </div>
                      {product.tag && (
                        <span className="absolute top-3 left-3 text-[10px] font-bold uppercase tracking-wider text-[#18181B]/75 bg-white/85 px-2 py-0.5 rounded-md">
                          {product.tag}
                        </span>
                      )}
                    </div>

                    {/* Metadados alinhados */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                          {product.categoria}
                        </p>
                        <h3 className="text-[15px] font-semibold text-[#18181B] leading-snug line-clamp-2">
                          {product.nome}
                        </h3>
                        <p className="text-xs text-[#52525B] line-clamp-2 leading-relaxed">
                          {product.descricao}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-black/6">
                        <span className="text-[15px] font-bold font-mono-num text-[#18181B]">
                          {formatBRL(product.preco)}
                        </span>

                        {qty > 0 ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-black/12 bg-[#FAFAFA] p-0.5">
                            <button
                              type="button"
                              onClick={() => updateCart(product.id, -1)}
                              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-5 text-center text-xs font-bold font-mono-num">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCart(product.id, 1)}
                              className="w-7 h-7 rounded-md flex items-center justify-center text-white cursor-pointer"
                              style={{ backgroundColor: primary }}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateCart(product.id, 1)}
                            className="h-8 px-3 rounded-lg text-white text-xs font-bold cursor-pointer hover:opacity-92 transition-opacity"
                            style={{ backgroundColor: primary }}
                          >
                            Adicionar
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Rodapé institucional neutro */}
          <footer className="border-t border-black/8 bg-white mt-4">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#71717A]">
              <p className="font-semibold text-[#18181B]">{brandName}</p>
              <p>Modelo visual demonstrativo — produtos e preços acima são fictícios.</p>
            </div>
          </footer>
        </div>

        {/* Barra inferior do carrinho simulado */}
        {cartSummary.count > 0 && (
          <div className="px-4 sm:px-6 py-3 bg-white border-t border-black/10 flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs sm:text-sm">
              <span className="text-[#52525B]">Carrinho de demonstração: </span>
              <strong className="font-mono-num text-[#18181B]">
                {cartSummary.count} {cartSummary.count === 1 ? 'item' : 'itens'} ·{' '}
                {formatBRL(cartSummary.total)}
              </strong>
            </div>
            <button
              type="button"
              onClick={() => setCart({})}
              className="h-9 px-4 rounded-xl border border-black/12 text-xs font-bold text-[#18181B] hover:bg-[#F4F4F5] cursor-pointer"
            >
              Limpar simulação
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
