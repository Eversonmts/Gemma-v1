import React, { useEffect, useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface StorefrontPwaInstallBannerProps {
  storeName: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  className?: string;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const displayStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return displayStandalone || iosStandalone;
}

function isIosSafariDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isWebkit = /webkit/i.test(ua);
  const isOtherIosBrowser = /crios|fxios|edgios|opios/i.test(ua);
  return isIos && isWebkit && !isOtherIosBrowser;
}

export const StorefrontPwaInstallBanner: React.FC<
  StorefrontPwaInstallBannerProps
> = ({ storeName, logoUrl, primaryColor, className = '' }) => {
  const [standalone, setStandalone] = useState<boolean>(() => isRunningStandalone());
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIos, setIsIos] = useState<boolean>(() => isIosSafariDevice());
  const [showIosModal, setShowIosModal] = useState(false);
  const [showManualHint, setShowManualHint] = useState(false);
  const [dismissed, setDismissed] = useState(false);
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
    if (typeof window === 'undefined') return;
    setStandalone(isRunningStandalone());
    setIsIos(isIosSafariDevice());

    const mql = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayChange = () => setStandalone(isRunningStandalone());
    mql?.addEventListener?.('change', handleDisplayChange);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setDeferredPrompt(null);
      setStandalone(true);
      setShowIosModal(false);
      setShowManualHint(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      mql?.removeEventListener?.('change', handleDisplayChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (standalone || dismissed) return null;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setDeferredPrompt(null);
        }
      } catch {
        // Ignora cancelamento do prompt nativo
      }
      return;
    }

    if (isIos) {
      setShowIosModal(true);
      return;
    }

    setShowManualHint(true);
  };

  return (
    <>
      <div
        className={`relative rounded-2xl border border-[#E3DDD2] bg-white px-3.5 py-3 shadow-xs flex items-center gap-3 ${className}`}
      >
        <div
          className="w-11 h-11 rounded-xl shrink-0 overflow-hidden flex items-center justify-center text-white border border-black/5"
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
          onClick={() => void handleInstallClick()}
          className="h-9 px-3 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer hover:opacity-95 transition-opacity"
          style={{ backgroundColor: safeColor }}
        >
          <Download className="w-3.5 h-3.5" />
          <span>Instalar</span>
        </button>

        <button
          type="button"
          aria-label="Fechar aviso de instalação"
          onClick={() => setDismissed(true)}
          className="w-6 h-6 -mr-1 rounded-full text-[#71717A] hover:bg-[#F5F1EA] inline-flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Modal de 2 passos para iOS Safari */}
      {showIosModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-label={`Instalar ${cleanName}`}
          onClick={() => setShowIosModal(false)}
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
                  No Safari (iPhone/iPad), leve apenas 2 toques:
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setShowIosModal(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F5F1EA] text-[#5C645E] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-sm text-[#1F2421]">
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                <span
                  className="w-7 h-7 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: safeColor }}
                >
                  1
                </span>
                <p className="text-xs leading-snug flex items-center gap-1.5 flex-wrap">
                  <span>Toque em</span>
                  <strong className="inline-flex items-center gap-1">
                    <Share className="w-3.5 h-3.5" /> Compartilhar
                  </strong>
                  <span>na barra inferior.</span>
                </p>
              </div>
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                <span
                  className="w-7 h-7 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: safeColor }}
                >
                  2
                </span>
                <p className="text-xs leading-snug flex items-center gap-1.5 flex-wrap">
                  <span>Escolha</span>
                  <strong className="inline-flex items-center gap-1">
                    <PlusSquare className="w-3.5 h-3.5" /> Adicionar à Tela de Início
                  </strong>
                  <span>.</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowIosModal(false)}
              className="w-full h-11 rounded-xl text-white text-sm font-bold cursor-pointer"
              style={{ backgroundColor: safeColor }}
            >
              Entendi
            </button>
          </div>
        </div>
      )}

      {/* Aviso curto para navegadores sem beforeinstallprompt ativo */}
      {showManualHint && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-label={`Instalar ${cleanName}`}
          onClick={() => setShowManualHint(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl p-5 space-y-3 shadow-xl border border-[#EAE5DC]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#1F2421]">
                Adicionar {cleanName} à tela inicial
              </h3>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setShowManualHint(false)}
                className="w-7 h-7 rounded-full hover:bg-[#F5F1EA] text-[#5C645E] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#5C645E] leading-relaxed">
              Abra o menu do seu navegador (três pontinhos) e toque em{' '}
              <strong className="text-[#1F2421]">Instalar aplicativo</strong> ou{' '}
              <strong className="text-[#1F2421]">Adicionar à tela inicial</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowManualHint(false)}
              className="w-full h-10 rounded-xl text-white text-xs font-bold cursor-pointer"
              style={{ backgroundColor: safeColor }}
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </>
  );
};
