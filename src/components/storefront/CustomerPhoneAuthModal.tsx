import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  CustomerAccount,
  isWeakClientPin,
  loginCustomerWithPin,
  registerCustomerWithPin,
} from '../../lib/customerAccountApi';
import {
  formatBrazilianWhatsAppMask,
  normalizeBrazilianWhatsApp,
} from '../../lib/storefrontTracking';
import { cleanPhoneDigits } from '../../lib/format';
import { useBodyScrollLock } from '../../lib/scrollLock';

interface CustomerPhoneAuthModalProps {
  open: boolean;
  onClose: () => void;
  empresaSlug: string;
  empresaNome: string;
  primaryColor: string;
  secondaryColor: string;
  purpose?: 'account' | 'track';
  onAuthenticated: (account: CustomerAccount | null, phoneDigits: string) => void;
}

type AuthMode = 'login' | 'register' | 'pending_review';

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins > 0) {
    return `${mins}m ${String(rem).padStart(2, '0')}s`;
  }
  return `${rem}s`;
}

export const CustomerPhoneAuthModal: React.FC<CustomerPhoneAuthModalProps> = ({
  open,
  onClose,
  empresaSlug,
  empresaNome,
  primaryColor,
  secondaryColor,
  purpose = 'account',
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [phoneInput, setPhoneInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingMigration, setMissingMigration] = useState(false);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [pendingAccount, setPendingAccount] = useState<CustomerAccount | null>(null);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setMode('login');
    setPinInput('');
    setConfirmPinInput('');
    setFullName('');
    setEmail('');
    setShowPin(false);
    setErrorMsg(null);
    setMissingMigration(false);
    setLockSeconds(0);
    setPendingAccount(null);
  }, [open]);

  useEffect(() => {
    if (!open || lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, lockSeconds]);

  if (!open) return null;

  const normalizedPhone = normalizeBrazilianWhatsApp(phoneInput);
  const cleanPin = cleanPhoneDigits(pinInput).slice(0, 6);
  const cleanConfirmPin = cleanPhoneDigits(confirmPinInput).slice(0, 6);

  const switchMode = (next: 'login' | 'register') => {
    if (loading) return;
    setMode(next);
    setPinInput('');
    setConfirmPinInput('');
    setErrorMsg(null);
    setMissingMigration(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMissingMigration(false);

    if (normalizedPhone.length < 10) {
      setErrorMsg('Informe um número de telefone válido com DDD.');
      return;
    }
    if (cleanPin.length !== 6) {
      setErrorMsg('Digite seu PIN de 6 dígitos numéricos.');
      return;
    }

    setPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));
    setLoading(true);
    try {
      const res = await loginCustomerWithPin(empresaSlug, normalizedPhone, cleanPin);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Telefone ou PIN inválido.');
        setMissingMigration(Boolean(res.missingMigration));
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) {
          setLockSeconds(res.retryAfterSeconds);
        }
        setPinInput('');
        return;
      }

      const account = res.data;
      if (account.status_vinculo === 'pendente_revisao') {
        setPendingAccount(account);
        setMode('pending_review');
        onAuthenticated(account, normalizedPhone);
        return;
      }

      toast.success(`Bem-vindo(a)${account.nome ? `, ${account.nome.split(' ')[0]}` : ''}!`);
      onAuthenticated(account, normalizedPhone);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMissingMigration(false);

    if (normalizedPhone.length < 10) {
      setErrorMsg('Informe um número de telefone válido com DDD.');
      return;
    }
    if (fullName.trim().length < 2) {
      setErrorMsg('Informe seu nome completo para criar seu acesso.');
      return;
    }
    if (cleanPin.length !== 6) {
      setErrorMsg('Crie um PIN de exatamente 6 dígitos numéricos.');
      return;
    }
    if (cleanPin !== cleanConfirmPin) {
      setErrorMsg('A confirmação do PIN não confere.');
      return;
    }
    if (isWeakClientPin(cleanPin, normalizedPhone)) {
      setErrorMsg(
        'Escolha um PIN mais seguro (evite números repetidos, sequências como 123456 ou parte do seu telefone).'
      );
      return;
    }

    setPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));
    setLoading(true);
    try {
      const res = await registerCustomerWithPin(empresaSlug, {
        phone: normalizedPhone,
        pin: cleanPin,
        confirmPin: cleanConfirmPin,
        nome: fullName.trim(),
        email: email.trim() || null,
      });

      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Não foi possível criar seu acesso agora.');
        setMissingMigration(Boolean(res.missingMigration));
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) {
          setLockSeconds(res.retryAfterSeconds);
        }
        return;
      }

      const account = res.data;
      if (account.status_vinculo === 'pendente_revisao') {
        setPendingAccount(account);
        setMode('pending_review');
        onAuthenticated(account, normalizedPhone);
        return;
      }

      toast.success('Acesso criado com sucesso!');
      onAuthenticated(account, normalizedPhone);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleLeavePending = () => {
    if (pendingAccount) {
      onAuthenticated(pendingAccount, normalizedPhone);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Acessar Minha Conta com telefone e PIN"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div
          className="px-5 py-4 text-white flex items-center justify-between gap-3"
          style={{
            background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
          }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-extrabold leading-tight truncate">
              {purpose === 'track' ? 'Acompanhar Pedido' : 'Minha Conta'}
            </h2>
            <p className="text-xs text-white/85 truncate">{empresaNome}</p>
          </div>
          <button
            type="button"
            onClick={() => !loading && onClose()}
            aria-label="Fechar"
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {mode !== 'pending_review' && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                disabled={loading}
                className={`h-9 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-[#1F2421] shadow-sm'
                    : 'text-[#5C645E] hover:text-[#1F2421]'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                disabled={loading}
                className={`h-9 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white text-[#1F2421] shadow-sm'
                    : 'text-[#5C645E] hover:text-[#1F2421]'
                }`}
              >
                Criar acesso
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <div className="space-y-1">
                <span>{errorMsg}</span>
                {lockSeconds > 0 && (
                  <p className="font-mono font-bold text-rose-900">
                    Tempo restante: {formatCountdown(lockSeconds)}
                  </p>
                )}
              </div>
            </div>
          )}

          {missingMigration && (
            <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 text-xs space-y-1 leading-relaxed">
              <p className="font-extrabold">Atualização de banco necessária</p>
              <p>
                A estrutura segura de autenticação por PIN ainda não foi aplicada no Supabase.
                Execute o arquivo <code>supabase_migracao_fase2_minha_conta_pin.sql</code> no SQL
                Editor.
              </p>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="flex items-start gap-3 p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                <div
                  className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
                  style={{ backgroundColor: primaryColor }}
                >
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <p className="text-xs text-[#4A524C] leading-relaxed">
                  Acesse com seu telefone e seu PIN de 6 dígitos cadastrado nesta loja. Seus dados e
                  pedidos ficam protegidos por autenticação segura no servidor.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="customer-auth-phone"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  Telefone / WhatsApp com DDD
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#8C938E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-auth-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    required
                    value={phoneInput}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setPhoneInput(formatBrazilianWhatsAppMask(e.target.value));
                    }}
                    placeholder="(41) 99999-9999"
                    className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono font-semibold text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="customer-auth-pin"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  PIN de 6 dígitos
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#8C938E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-auth-pin"
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="current-password"
                    maxLength={6}
                    required
                    value={pinInput}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setPinInput(cleanPhoneDigits(e.target.value).slice(0, 6));
                    }}
                    placeholder="••••••"
                    className="w-full h-11 pl-10 pr-11 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-base font-mono font-extrabold tracking-[0.3em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    aria-label={showPin ? 'Ocultar PIN' : 'Mostrar PIN'}
                    className="w-9 h-9 rounded-lg text-[#5C645E] hover:text-[#1F2421] inline-flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || normalizedPhone.length < 10 || cleanPin.length !== 6 || lockSeconds > 0}
                className="w-full h-11 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm transition-opacity hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <KeyRound className="w-4 h-4" />
                <span>{loading ? 'Entrando...' : 'Entrar'}</span>
              </button>

              <div className="pt-1 text-center space-y-2">
                <p className="text-xs text-[#5C645E]">
                  Primeiro acesso?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    disabled={loading}
                    className="font-extrabold underline underline-offset-2 cursor-pointer hover:opacity-80"
                    style={{ color: primaryColor }}
                  >
                    Criar acesso
                  </button>
                </p>
                <p className="text-[11px] text-[#7A827C] leading-relaxed">
                  Esqueceu seu PIN ou já tinha conta antiga? Fale com a equipe da loja para validar
                  seu cadastro com segurança.
                </p>
              </div>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] text-xs text-[#4A524C] leading-relaxed">
                Cadastre seu telefone e crie um PIN numérico de 6 dígitos para acessar sua área
                pessoal nesta loja.
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="customer-reg-phone"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  Telefone / WhatsApp com DDD *
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#8C938E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-reg-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    required
                    value={phoneInput}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setPhoneInput(formatBrazilianWhatsAppMask(e.target.value));
                    }}
                    placeholder="(41) 99999-9999"
                    className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono font-semibold text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="customer-reg-name"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  Nome completo *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#8C938E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-reg-name"
                    type="text"
                    autoComplete="name"
                    required
                    maxLength={120}
                    value={fullName}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setFullName(e.target.value);
                    }}
                    placeholder="Seu nome completo"
                    className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="customer-reg-email"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  E-mail <span className="font-normal text-[#5C645E]">(opcional)</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#8C938E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="customer-reg-email"
                    type="email"
                    autoComplete="email"
                    maxLength={180}
                    value={email}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setEmail(e.target.value);
                    }}
                    placeholder="voce@exemplo.com"
                    className="w-full h-11 pl-10 pr-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="customer-reg-pin"
                    className="block text-xs font-extrabold text-[#1F2421]"
                  >
                    Criar PIN (6 dígitos) *
                  </label>
                  <div className="relative">
                    <input
                      id="customer-reg-pin"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="new-password"
                      maxLength={6}
                      required
                      value={pinInput}
                      onChange={(e) => {
                        setErrorMsg(null);
                        setPinInput(cleanPhoneDigits(e.target.value).slice(0, 6));
                      }}
                      placeholder="••••••"
                      className="w-full h-11 px-3 pr-10 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-base font-mono font-extrabold tracking-[0.25em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((v) => !v)}
                      aria-label={showPin ? 'Ocultar PIN' : 'Mostrar PIN'}
                      className="w-8 h-8 rounded-lg text-[#5C645E] hover:text-[#1F2421] inline-flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="customer-reg-confirm-pin"
                    className="block text-xs font-extrabold text-[#1F2421]"
                  >
                    Confirmar PIN *
                  </label>
                  <input
                    id="customer-reg-confirm-pin"
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    required
                    value={confirmPinInput}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setConfirmPinInput(cleanPhoneDigits(e.target.value).slice(0, 6));
                    }}
                    placeholder="••••••"
                    className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-base font-mono font-extrabold tracking-[0.25em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <p className="text-[11px] text-[#7A827C] leading-relaxed">
                Evite PINs fáceis como 123456, dígitos repetidos ou parte do seu telefone.
              </p>

              <button
                type="submit"
                disabled={
                  loading ||
                  normalizedPhone.length < 10 ||
                  fullName.trim().length < 2 ||
                  cleanPin.length !== 6 ||
                  cleanConfirmPin.length !== 6 ||
                  lockSeconds > 0
                }
                className="w-full h-11 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm transition-opacity hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <UserPlus className="w-4 h-4" />
                <span>{loading ? 'Criando acesso...' : 'Criar acesso'}</span>
              </button>

              <p className="text-center text-xs text-[#5C645E]">
                Já possui acesso?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  disabled={loading}
                  className="font-extrabold underline underline-offset-2 cursor-pointer hover:opacity-80"
                  style={{ color: primaryColor }}
                >
                  Entrar
                </button>
              </p>
            </form>
          )}

          {mode === 'pending_review' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-amber-950 text-xs space-y-2 leading-relaxed">
                <p className="font-extrabold text-sm">
                  Confirmação necessária pela loja
                </p>
                <p>
                  Seu acesso com PIN foi criado. Por segurança, identificamos um cadastro anterior
                  associado a este número e <strong>não vinculamos o histórico automaticamente</strong>{' '}
                  para proteger seus dados.
                </p>
                <p>
                  A equipe da loja poderá confirmar seu vínculo para liberar o histórico de
                  pedidos. Enquanto isso, você pode continuar comprando normalmente.
                </p>
              </div>

              <button
                type="button"
                onClick={handleLeavePending}
                className="w-full h-11 rounded-xl text-white text-sm font-extrabold cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                Ir para Minha Conta
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
