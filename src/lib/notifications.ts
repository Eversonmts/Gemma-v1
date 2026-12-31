import React from 'react';
import toast from 'react-hot-toast';

const SOUND_PREF_KEY = 'gema_notif_sound_enabled';

export function isIosDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return matchStandalone || iosStandalone;
}

export type NotificationPermissionState =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

export interface NotifyOrderEventParams {
  titulo: string;
  mensagem: string;
  tag?: string;
  tone?: 'info' | 'success' | 'warning';
  forceSound?: boolean;
}

let audioCtxInstance: AudioContext | null = null;
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  );
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!audioCtxInstance || audioCtxInstance.state === 'closed') {
    audioCtxInstance = new Ctor();
  }
  return audioCtxInstance;
}

export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SOUND_PREF_KEY);
    return raw !== '0';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function toggleSoundEnabled(): boolean {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  return next;
}

export function getNotificationPermissionState(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return Promise.resolve(null);
  }

  const isSecureContext =
    window.isSecureContext ||
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (!isSecureContext) {
    return Promise.resolve(null);
  }

  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => reg)
      .catch(() => {
        swRegistrationPromise = null;
        return null;
      });
  }

  return swRegistrationPromise;
}

export async function revalidateServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return null;
  }

  try {
    let reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) {
      swRegistrationPromise = null;
      reg = (await registerAppServiceWorker()) || undefined;
    }
    if (reg) {
      await reg.update().catch(() => undefined);
      return reg;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return null;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing && (existing.active || existing.waiting || existing.installing)) {
      return existing;
    }

    const registered = await registerAppServiceWorker();
    if (registered) return registered;

    const readyWithTimeout = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    return readyWithTimeout;
  } catch {
    return null;
  }
}

export async function unlockNotificationAudio(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export async function playNotificationSound(): Promise<void> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return;

    const now = ctx.currentTime;

    // Two-tone pleasant bell / SMS chime (C6 -> E6) with subtle harmonic warmth
    const notes: Array<{ freq: number; start: number; duration: number; gain: number }> = [
      { freq: 1046.5, start: 0, duration: 0.18, gain: 0.2 },
      { freq: 1318.5, start: 0.13, duration: 0.28, gain: 0.24 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gainNode = ctx.createGain();
      const harmonicGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(note.freq * 2, now + note.start);

      gainNode.gain.setValueAtTime(0.0001, now + note.start);
      gainNode.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.018);
      gainNode.gain.exponentialRampToValueAtTime(
        0.0001,
        now + note.start + note.duration
      );

      harmonicGain.gain.setValueAtTime(0.0001, now + note.start);
      harmonicGain.gain.exponentialRampToValueAtTime(
        note.gain * 0.18,
        now + note.start + 0.015
      );
      harmonicGain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + note.start + note.duration * 0.7
      );

      osc.connect(gainNode);
      harmonic.connect(harmonicGain);
      gainNode.connect(ctx.destination);
      harmonicGain.connect(ctx.destination);

      osc.start(now + note.start);
      harmonic.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
      harmonic.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Browser blocked audio before first user gesture; silent fallback
  }
}

function showInAppAlertBanner({
  titulo,
  mensagem,
  tag,
  tone = 'info',
}: NotifyOrderEventParams): void {
  const accentClass =
    tone === 'success'
      ? 'border-emerald-500/70 bg-emerald-600'
      : tone === 'warning'
      ? 'border-amber-500/70 bg-amber-600'
      : 'border-[#4B0BDB]/70 bg-[#4B0BDB]';

  toast.custom(
    (t) =>
      React.createElement(
        'div',
        {
          role: 'status',
          className: `pointer-events-auto w-full max-w-sm rounded-2xl border border-border bg-surface text-ink shadow-xl gema-elevated-shadow overflow-hidden transition-all ${
            t.visible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
          }`,
        },
        React.createElement(
          'div',
          { className: 'flex items-stretch' },
          React.createElement('div', { className: `w-1.5 shrink-0 ${accentClass}` }),
          React.createElement(
            'div',
            { className: 'flex-1 px-3.5 py-3 min-w-0' },
            React.createElement(
              'div',
              { className: 'flex items-start justify-between gap-2' },
              React.createElement(
                'p',
                { className: 'text-xs sm:text-sm font-bold text-ink leading-snug' },
                titulo
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => toast.dismiss(t.id),
                  className:
                    'text-[11px] font-semibold text-muted hover:text-ink px-1.5 py-0.5 rounded-lg hover:bg-surface-2 cursor-pointer shrink-0',
                  'aria-label': 'Fechar alerta',
                },
                'Fechar'
              )
            ),
            React.createElement(
              'p',
              { className: 'mt-0.5 text-xs text-muted leading-snug break-words' },
              mensagem
            )
          )
        )
      ),
    {
      id: tag ? `toast-${tag}` : undefined,
      duration: 6000,
    }
  );
}

export async function notificarEventoPedido({
  titulo,
  mensagem,
  tag,
  tone = 'info',
  forceSound = false,
}: NotifyOrderEventParams): Promise<void> {
  if (forceSound || isSoundEnabled()) {
    void playNotificationSound();
  }

  showInAppAlertBanner({ titulo, mensagem, tag, tone });

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return;
  }
  if (Notification.permission !== 'granted') {
    return;
  }

  const notifOptions = {
    body: mensagem,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    vibrate: [200, 100, 200],
    tag: tag || 'gema-pedido',
    renotify: true,
    data: { url: '/pedidos' },
  } as NotificationOptions & { vibrate?: number[]; renotify?: boolean };

  try {
    const registration = await resolveActiveServiceWorkerRegistration();
    if (registration && typeof registration.showNotification === 'function') {
      await registration.showNotification(titulo, notifOptions);
      return;
    }
  } catch {
    // Fallback to Notification constructor below
  }

  try {
    new Notification(titulo, {
      body: mensagem,
      icon: '/pwa-192x192.png',
      tag: tag || 'gema-pedido',
    });
  } catch {
    // Ignore environments where window.Notification constructor is disallowed
  }
}

export async function requestNotificationsAndUnlockAudio(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    await unlockNotificationAudio();
    await playNotificationSound();
    toast.success('Alerta sonoro ativado no aplicativo!');
    return 'unsupported';
  }

  // No iOS Safari PWA, Notification.requestPermission() DEVE ser chamado diretamente
  // dentro do evento de clique antes de qualquer await demorado.
  let permission: NotificationPermission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }

  await unlockNotificationAudio();

  if (permission === 'granted') {
    setSoundEnabled(true);
    await registerAppServiceWorker();
    await notificarEventoPedido({
      titulo: '🔔 Notificações do Gema Ativadas!',
      mensagem: 'Alertas ativados! Você receberá avisos de pedidos neste aparelho.',
      tag: 'gema-alertas-ativados',
      tone: 'success',
      forceSound: true,
    });
    return 'granted';
  }

  if (permission === 'denied') {
    if (isSoundEnabled()) {
      await playNotificationSound();
    }
    toast.error(
      'Notificações bloqueadas no navegador. Libere nas configurações do site para receber alertas neste aparelho.'
    );
    return 'denied';
  }

  return permission;
}
