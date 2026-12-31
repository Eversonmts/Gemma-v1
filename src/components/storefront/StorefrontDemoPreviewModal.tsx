import React, { useState } from 'react';
import { Eye, MessageCircle, Package, ShoppingBag, X } from 'lucide-react';
import {
  DEFAULT_STORE_PRIMARY,
  DEFAULT_STORE_SECONDARY,
  getStoreMonogram,
  normalizeHexColor,
} from '../../lib/storefrontConfig';

interface StorefrontDemoPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /** Pré-visualização visual usando apenas identidade da empresa ativa (zero produtos fictícios). */
  storeName?: string;
  primaryColor?: string;
  secondaryColor?: string;
  logoUrl?: string;
  bannerUrl?: string;
  slogan?: string;
}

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
  const [logoFailed, setLogoFailed] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  if (!open) return null;

  const brandName = (storeName || '').trim() || 'Sua Loja';
  const brandSlogan = (slogan || '').trim();
  const primary = normalizeHexColor(primaryColor || DEFAULT_STORE_PRIMARY, DEFAULT_STORE_PRIMARY);
  const secondary = normalizeHexColor(
    secondaryColor || DEFAULT_STORE_SECONDARY,
    DEFAULT_STORE_SECONDARY
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Pré-visualização visual da loja virtual"
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-[#F7F7F5] text-[#18181B] rounded-3xl shadow-2xl overflow-hidden flex flex-col border border-black/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-2.5 bg-[#18181B] text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Eye className="w-4 h-4 text-emerald-300 shrink-0" />
            <p className="text-xs font-semibold truncate">
              Pré-visualização da identidade visual — nenhum produto fictício é exibido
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

        <div className="flex-1 overflow-y-auto">
          <header className="bg-white border-b border-black/8">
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

              <div
                className="h-9 px-3 rounded-xl text-white text-xs font-bold inline-flex items-center gap-2 shrink-0"
                style={{ backgroundColor: primary }}
              >
                <ShoppingBag className="w-4 h-4" />
                <span className="tabular-nums">0</span>
              </div>
            </div>
          </header>

          <section className="bg-white border-b border-black/8">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-3">
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: primary }}
                >
                  Loja Virtual Oficial
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#18181B] leading-[1.08]">
                  {brandName}
                </h2>
                {brandSlogan && (
                  <p className="text-sm sm:text-base text-[#52525B] leading-relaxed max-w-lg">
                    {brandSlogan}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <span
                    className="h-10 px-5 rounded-xl text-white text-xs font-bold inline-flex items-center"
                    style={{ backgroundColor: primary }}
                  >
                    Ver produtos reais
                  </span>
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

          <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
            <div className="rounded-2xl border border-dashed border-black/15 bg-white p-8 text-center space-y-2">
              <Package className="w-8 h-8 text-[#71717A] mx-auto" />
              <p className="text-sm font-semibold text-[#18181B]">
                Catálogo real carregado direto do Supabase
              </p>
              <p className="text-xs text-[#52525B] max-w-md mx-auto">
                Os produtos e preços exibidos aos clientes vêm exclusivamente do cadastro ativo desta empresa no banco de dados.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
