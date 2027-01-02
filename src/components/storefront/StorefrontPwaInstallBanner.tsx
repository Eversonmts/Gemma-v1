import React, { useEffect, useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import {
  hasCapturedInstallPrompt,
  triggerInstallPrompt,
  usePWAInstall,
} from '../../hooks/usePWAInstall';
import { revalidateServiceWorker } from '../../lib/notifications';
import { ensureStoreManifestLink } from '../../lib/pwaTenant';

interface StorefrontPwaInstallBannerProps {
  storeName: string;
  empresaId?: string | null;
  storeKey?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  className?: string;
  compact?: boolean;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    return Boolean((window.navigator as { standalone?: boolean }).standalone);
  } catch {
    return false;
  }
}

function readPwaDismissed(storageKey: string): boolean {
  if (!storageKey || typeof window === 'undefined') return false;
  try {
    const val = window.localStorage.getItem(storageKey);
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

export const StorefrontPwaInstallBanner: React.FC<
  StorefrontPwaInstallBannerProps
> = ({
  storeName,
  empresaId,
  storeKey,
  logoUrl,
  primaryColor,
  className = '',
  compact = true,
}) => {
  const { isInstalled, isIosSafari, triggerInstallPrompt: runPrompt } = usePWAInstall();
  const dismissScope = String(empresaId || storeKey || '').trim();
  const dismissStorageKey = dismissScope ? `pwa_install_dismissed_${dismissScope}` : '';

  const [showGuideModal, setShowGuideModal] = useState<'ios' | 'manual' | null>(null);
  const [checking, setChecking] = useState(false);
  const [standalone, setStandalone] = useState<boolean>(() => isRunningStandalone());
  const [dismissed, setDismissed] = useState<boolean>(() => readPwaDismissed(dismissStorageKey));
  const [logoFailed, setLogoFailed] = useState(false);

  const safeColor =
    primaryColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(primaryColor.trim())
      ? primaryColor.trim()
      : '#166534';
  const cleanName = String(storeName || '').trim() || 'nossa loja';
  const safeLogo =
    logoUrl && !logoFailed && (/^https?:\/\//i.test(logoUrl) || logoUrl.startsWith('/'))
      ? logoUrl
      : '';

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  useEffect(() => {
    setDismissed(readPwaDismissed(dismissStorageKey));
  }, [dismissStorageKey]);

  useEffect(() => {
    setStandalone(isRunningStandalone());
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = () => setStandalone(isRunningStandalone());
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    if (dismissStorageKey && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(dismissStorageKey, '1');
      } catch {
        // Ignora erro de quota/privacidade do navegador
      }
    }
  };

  if (isInstalled || standalone || dismissed) return null;

  const handleInstallClick = async () => {
    if (hasCapturedInstallPrompt()) {
      await runPrompt();
      return;
    }

    if (isIosSafari) {
      setShowGuideModal('ios');
      return;
    }

    setChecking(true);
    try {
      if (storeKey) {
        ensureStoreManifestLink(storeKey, {
          slug: storeKey,
          name: cleanName,
          logoUrl: safeLogo || null,
          themeColor: safeColor,
        });
      }
      await revalidateServiceWorker();
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (hasCapturedInstallPrompt()) {
        await triggerInstallPrompt();
        return;
      }
      setShowGuideModal('manual');
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      {compact ? (
        <div
          className={`relative rounded-xl border border-[#E3DDD2] bg-white/95 px-2.5 py-1.5 ${className}`}
        >
          <div className="flex items-center gap-2">
            <div
              className="w-6 h-6 rounded-md shrink-0 overflow-hidden flex items-center justify-center text-white"
              style={{ backgroundColor: safeLogo ? '#FFFFFF' : safeColor }}
            >
              {safeLogo ? (
                <img
                  src={safeLogo}
                  alt={cleanName}
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Smartphone className="w-3.5 h-3.5" />
              )}
            </div>

            <p className="text-[11px] font-semibold text-[#3F4741] truncate flex-1 min-w-0">
              Instalar app <span className="font-bold text-[#1F2421]">{cleanName}</span>
            </p>

            <button
              type="button"
              disabled={checking}
              onClick={() => void handleInstallClick()}
              className="h-6 px-2.5 rounded-lg text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-95 transition-opacity disabled:opacity-65"
              style={{ backgroundColor: safeColor }}
            >
              <Download className="w-3 h-3" />
              <span>{checking ? '...' : 'Instalar'}</span>
            </button>

            <button
              type="button"
              aria-label="Fechar aviso de instalação"
              onClick={handleDismiss}
              className="w-5 h-5 rounded-full text-[#71717A] hover:bg-[#F5F1EA] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`relative rounded-2xl border border-[#E3DDD2] bg-white px-3.5 py-3 shadow-xs ${className}`}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl shrink-0 overflow-hidden flex items-center justify-center text-white border border-black/5"
              style={{ backgroundColor: safeLogo ? '#FFFFFF' : safeColor }}
            >
              {safeLogo ? (
                <img
                  src={safeLogo}
                  alt={cleanName}
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-[#1F2421] leading-tight truncate">
                Instalar aplicativo {cleanName}
              </p>
              <p className="text-[11px] text-[#5C645E] leading-snug mt-0.5">
                Acesse direto da tela inicial e acompanhe seus pedidos.
              </p>
            </div>

            <button
              type="button"
              disabled={checking}
              onClick={() => void handleInstallClick()}
              className="h-9 px-3 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-95 transition-opacity disabled:opacity-65"
              style={{ backgroundColor: safeColor }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{checking ? 'Verificando...' : 'Instalar'}</span>
            </button>

            <button
              type="button"
              aria-label="Fechar aviso de instalação"
              onClick={handleDismiss}
              className="w-6 h-6 -mr-1 rounded-full text-[#71717A] hover:bg-[#F5F1EA] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Modal conciso para instalação manual (iOS / navegador sem prompt automático) */}
      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-label={`Instalar ${cleanName}`}
          onClick={() => setShowGuideModal(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl p-5 space-y-4 shadow-xl border border-[#EAE5DC]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div
                className="w-12 h-12 rounded-2xl shrink-0 overflow-hidden flex items-center justify-center text-white border border-black/5"
                style={{ backgroundColor: safeLogo ? '#FFFFFF' : safeColor }}
              >
                {safeLogo ? (
                  <img
                    src={safeLogo}
                    alt={cleanName}
                    onError={() => setLogoFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Smartphone className="w-6 h-6" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-extrabold text-[#1F2421] leading-tight">
                  Instalar {cleanName}
                </h3>
                <p className="text-xs text-[#5C645E] mt-0.5">
                  {showGuideModal === 'ios'
                    ? 'No Safari, adicione à Tela de Início para abrir direto na loja.'
                    : 'Seu navegador não liberou a instalação automática agora. Siga os passos abaixo:'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setShowGuideModal(null)}
                className="w-8 h-8 rounded-full hover:bg-[#F5F1EA] text-[#5C645E] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {showGuideModal === 'ios' ? (
              <div className="space-y-2 text-xs text-[#1F2421]">
                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                  <Share className="w-4 h-4 shrink-0" style={{ color: safeColor }} />
                  <span>
                    1. Toque em <strong>Compartilhar</strong> na barra do Safari.
                  </span>
                </div>
                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                  <PlusSquare className="w-4 h-4 shrink-0" style={{ color: safeColor }} />
                  <span>
                    2. Escolha <strong>Adicionar à Tela de Início</strong>.
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-xs text-[#1F2421]">
                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                  <Download className="w-4 h-4 shrink-0" style={{ color: safeColor }} />
                  <span>
                    1. Abra o menu do navegador (<strong>⋮</strong> ou ícone na barra de endereço).
                  </span>
                </div>
                <div className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                  <PlusSquare className="w-4 h-4 shrink-0" style={{ color: safeColor }} />
                  <span>
                    2. Toque em <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.
                  </span>
                </div>
              </div>
            )}

            <p className="text-[11px] text-[#5C645E] leading-snug bg-[#F6F5F2] border border-[#EAE5DC] rounded-xl px-3 py-2">
              Instalação via <strong>aplicativo web (PWA)</strong> direto do navegador — não é necessário nem há download de APK/AAB nativo.
            </p>

            <button
              type="button"
              onClick={() => setShowGuideModal(null)}
              className="w-full h-11 rounded-xl text-white text-sm font-bold cursor-pointer"
              style={{ backgroundColor: safeColor }}
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
};
