import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstallPromptResult = 'accepted' | 'dismissed' | 'unavailable';

let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalIsInstalled = false;
let listenerInitialized = false;
const stateListeners = new Set<() => void>();

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const displayStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = Boolean(
    (window.navigator as unknown as { standalone?: boolean }).standalone
  );
  return displayStandalone || iosStandalone;
}

function detectPlatform() {
  if (typeof window === 'undefined') {
    return { isIOS: false, isIosSafari: false, isAndroid: false };
  }
  const ua = window.navigator.userAgent || '';
  const isIOS =
    /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isWebkit = /webkit/i.test(ua);
  const isOtherIosBrowser = /crios|fxios|edgios|opios/i.test(ua);
  const isIosSafari = isIOS && isWebkit && !isOtherIosBrowser;
  const isAndroid = /android/i.test(ua);
  return { isIOS, isIosSafari, isAndroid };
}

function notifySubscribers() {
  stateListeners.forEach((cb) => cb());
}

export function initGlobalPWAInstallListener(): void {
  if (typeof window === 'undefined' || listenerInitialized) return;
  listenerInitialized = true;
  globalIsInstalled = detectStandalone();

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  };

  const handleAppInstalled = () => {
    globalDeferredPrompt = null;
    globalIsInstalled = true;
    notifySubscribers();
  };

  const mql = window.matchMedia?.('(display-mode: standalone)');
  const handleDisplayChange = () => {
    globalIsInstalled = detectStandalone();
    if (globalIsInstalled) globalDeferredPrompt = null;
    notifySubscribers();
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);
  mql?.addEventListener?.('change', handleDisplayChange);
}

export async function triggerGlobalPWAInstall(): Promise<InstallPromptResult> {
  const promptEvent = globalDeferredPrompt;
  if (!promptEvent) return 'unavailable';

  globalDeferredPrompt = null;
  notifySubscribers();

  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      globalIsInstalled = true;
      notifySubscribers();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'dismissed';
  }
}

export async function triggerInstallPrompt(): Promise<InstallPromptResult> {
  return triggerGlobalPWAInstall();
}

export function hasCapturedInstallPrompt(): boolean {
  return Boolean(globalDeferredPrompt);
}

if (typeof window !== 'undefined') {
  initGlobalPWAInstallListener();
}

export function usePWAInstall() {
  const [{ isIOS, isIosSafari, isAndroid }] = useState(() => detectPlatform());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => globalDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' ? detectStandalone() || globalIsInstalled : false
  );

  useEffect(() => {
    initGlobalPWAInstallListener();
    const sync = () => {
      setDeferredPrompt(globalDeferredPrompt);
      setIsInstalled(detectStandalone() || globalIsInstalled);
    };
    sync();
    stateListeners.add(sync);
    return () => {
      stateListeners.delete(sync);
    };
  }, []);

  const triggerInstall = async (): Promise<InstallPromptResult> => {
    return triggerInstallPrompt();
  };

  const install = async (): Promise<boolean> => {
    const result = await triggerInstallPrompt();
    return result === 'accepted';
  };

  return {
    deferredPrompt,
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isIosSafari,
    isAndroid,
    isDesktop: !isIOS && !isAndroid,
    install,
    triggerInstall,
    triggerInstallPrompt: triggerInstall,
  };
}
