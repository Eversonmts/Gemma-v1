import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Phone,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  completeCustomerProfile,
  CustomerAccount,
  fetchCustomerAccount,
  sendCustomerPhoneOtp,
  signOutCustomerAccount,
  verifyCustomerPhoneOtp,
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

type AuthStep = 'phone' | 'otp' | 'complete' | 'pending_review';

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
  const [step, setStep] = useState<AuthStep>('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerUnavailable, setProviderUnavailable] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [pendingAccount, setPendingAccount] = useState<CustomerAccount | null>(null);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setStep('phone');
    setOtpInput('');
    setFullName('');
    setEmail('');
    setErrorMsg(null);
    setProviderUnavailable(false);
    setCooldown(0);
    setPendingAccount(null);
  }, [open]);

  useEffect(() => {
    if (!open || cooldown <= 0) return;
    const t = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, cooldown]);

  if (!open) return null;

  const normalizedPhone = normalizeBrazilianWhatsApp(phoneInput);

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg(null);
    setProviderUnavailable(false);

    if (normalizedPhone.length < 10) {
      setErrorMsg('Informe um número de telefone válido com DDD.');
      return;
    }

    setPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));
    setLoading(true);
    try {
      const res = await sendCustomerPhoneOtp(normalizedPhone);
      if (!res.ok) {
        setErrorMsg(res.error || 'Não foi possível enviar o código SMS.');
        if (res.providerNotConfigured) {
          setProviderUnavailable(true);
        }
        return;
      }
      setStep('otp');
      setOtpInput('');
      setCooldown(60);
      toast.success('Se o número for válido, você receberá um código por SMS.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const digits = cleanPhoneDigits(otpInput);
    if (digits.length < 4) {
      setErrorMsg('Digite o código recebido por SMS.');
      return;
    }

    setLoading(true);
    try {
      const authRes = await verifyCustomerPhoneOtp(normalizedPhone, digits);
      if (!authRes.ok) {
        setErrorMsg(authRes.error || 'Código inválido ou expirado.');
        if (authRes.providerNotConfigured) {
          setProviderUnavailable(true);
        }
        return;
      }

      const accRes = await fetchCustomerAccount(empresaSlug);
      if (!accRes.ok || !accRes.data) {
        setErrorMsg(
          accRes.error || 'Telefone confirmado, mas não foi possível carregar sua conta agora.'
        );
        return;
      }

      const account = accRes.data;
      if (account.status_vinculo === 'pendente_revisao') {
        setPendingAccount(account);
        setStep('pending_review');
        onAuthenticated(account, normalizedPhone);
        return;
      }

      if (account.status_vinculo === 'novo' && !account.nome) {
        setPendingAccount(account);
        setStep('complete');
        return;
      }

      toast.success(`Bem-vindo(a)${account.nome ? `, ${account.nome.split(' ')[0]}` : ''}!`);
      onAuthenticated(account, normalizedPhone);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!fullName.trim()) {
      setErrorMsg('Informe seu nome completo para concluir o acesso.');
      return;
    }

    setLoading(true);
    try {
      const res = await completeCustomerProfile(empresaSlug, fullName.trim(), email.trim() || null);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Não foi possível concluir seu cadastro agora.');
        return;
      }
      toast.success('Conta criada com sucesso!');
      onAuthenticated(res.data, normalizedPhone);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleLeavePending = async () => {
    if (pendingAccount) {
      onAuthenticated(pendingAccount, normalizedPhone);
    }
    onClose();
  };

  const handleCancelAndSignOut = async () => {
    await signOutCustomerAccount();
    setStep('phone');
    setOtpInput('');
    setPendingAccount(null);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Entrar com telefone"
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
          {errorMsg && (
            <div className="p-3 rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 text-xs flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {providerUnavailable && (
            <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 text-xs space-y-1.5 leading-relaxed">
              <p className="font-extrabold">Configuração necessária no Supabase</p>
              <p>
                Para enviar códigos reais por SMS, ative o provedor <strong>Phone</strong> em{' '}
                <em>Authentication → Providers → Phone</em> no painel do Supabase e informe as
                credenciais do provedor SMS (Twilio, MessageBird, Vonage ou Textlocal).
              </p>
            </div>
          )}

          {step === 'phone' && (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div className="flex items-start gap-3 p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                <div
                  className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
                  style={{ backgroundColor: primaryColor }}
                >
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <p className="text-xs text-[#4A524C] leading-relaxed">
                  Entre sem senha usando apenas seu telefone. Por segurança, não informamos se um
                  número está cadastrado antes da confirmação do código SMS.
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

              <button
                type="submit"
                disabled={loading || normalizedPhone.length < 10}
                className="w-full h-11 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm transition-opacity hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <KeyRound className="w-4 h-4" />
                <span>{loading ? 'Enviando código...' : 'Receber código por SMS'}</span>
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setStep('phone');
                  setErrorMsg(null);
                }}
                disabled={loading}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5C645E] hover:text-[#1F2421] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Trocar número</span>
              </button>

              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[#1F2421]">
                  Confirme o código enviado
                </h3>
                <p className="text-xs text-[#5C645E] leading-relaxed">
                  Se o número{' '}
                  <strong className="font-mono text-[#1F2421]">
                    {formatBrazilianWhatsAppMask(normalizedPhone)}
                  </strong>{' '}
                  for válido, você receberá um código por SMS em instantes.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="customer-auth-otp"
                  className="block text-xs font-extrabold text-[#1F2421]"
                >
                  Código de verificação
                </label>
                <input
                  id="customer-auth-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  required
                  value={otpInput}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setOtpInput(cleanPhoneDigits(e.target.value).slice(0, 8));
                  }}
                  placeholder="000000"
                  className="w-full h-12 px-4 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-center text-xl font-mono font-extrabold tracking-[0.35em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || cleanPhoneDigits(otpInput).length < 4}
                className="w-full h-11 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{loading ? 'Validando...' : 'Confirmar e entrar'}</span>
              </button>

              <div className="text-center">
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={() => void handleSendOtp()}
                  className="text-xs font-bold text-[#5C645E] hover:text-[#1F2421] disabled:opacity-50 cursor-pointer"
                >
                  {cooldown > 0 ? `Reenviar código em ${cooldown}s` : 'Reenviar código SMS'}
                </button>
              </div>
            </form>
          )}

          {step === 'complete' && (
            <form onSubmit={handleCompleteProfile} className="space-y-4">
              <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
                <UserCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Telefone{' '}
                  <strong className="font-mono">
                    {formatBrazilianWhatsAppMask(normalizedPhone)}
                  </strong>{' '}
                  confirmado! Complete seus dados para criar sua área pessoal na loja.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-[#1F2421]">
                  Nome completo *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Seu nome completo"
                  className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-extrabold text-[#1F2421]">
                  E-mail <span className="font-normal text-[#5C645E]">(opcional)</span>
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCancelAndSignOut()}
                  disabled={loading}
                  className="h-11 px-4 rounded-xl border border-[#DDD6C9] bg-white text-xs font-bold text-[#5C645E] cursor-pointer"
                >
                  Sair
                </button>
                <button
                  type="submit"
                  disabled={loading || !fullName.trim()}
                  className="flex-1 h-11 rounded-xl text-white text-sm font-extrabold disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: primaryColor }}
                >
                  {loading ? 'Salvando...' : 'Concluir cadastro'}
                </button>
              </div>
            </form>
          )}

          {step === 'pending_review' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-amber-950 text-xs space-y-2 leading-relaxed">
                <p className="font-extrabold text-sm">
                  Confirmação necessária pela loja
                </p>
                <p>
                  Seu telefone foi validado com sucesso. Por segurança, identificamos mais de um
                  cadastro associado a este número e <strong>não vinculamos automaticamente</strong>{' '}
                  para proteger seus dados.
                </p>
                <p>
                  A equipe da loja poderá confirmar seu cadastro para liberar o histórico de
                  pedidos. Enquanto isso, você pode continuar comprando normalmente.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleLeavePending()}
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
