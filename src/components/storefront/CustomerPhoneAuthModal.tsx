import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  LogIn,
  MapPin,
  Phone,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  CustomerAccount,
  loginOrCheckCustomerByPhone,
  registerCustomerByPhone,
} from '../../lib/customerAccountApi';
import {
  BRAZIL_UFS,
  formatBrazilianWhatsAppMask,
  inferUfFromCity,
  normalizeBrazilianWhatsApp,
} from '../../lib/storefrontTracking';
import { COMMON_CITIES } from '../../lib/format';
import { formatCepMask } from '../../lib/storefrontConfig';
import { useBodyScrollLock } from '../../lib/scrollLock';
import { portalIdentificarClientePorTelefone } from '../../lib/globalCustomerSso';

interface CustomerPhoneAuthModalProps {
  open: boolean;
  onClose: () => void;
  empresaSlug: string;
  empresaNome: string;
  primaryColor: string;
  secondaryColor: string;
  purpose?: 'account' | 'track';
  sellerId?: string | null;
  parceiroId?: string | null;
  requiresCep?: boolean;
  onAuthenticated: (account: CustomerAccount | null, phoneDigits: string) => void;
}

type AuthStep = 'phone' | 'register';

export const CustomerPhoneAuthModal: React.FC<CustomerPhoneAuthModalProps> = ({
  open,
  onClose,
  empresaSlug,
  empresaNome,
  primaryColor,
  secondaryColor,
  purpose = 'account',
  sellerId = null,
  parceiroId = null,
  requiresCep = false,
  onAuthenticated,
}) => {
  const [step, setStep] = useState<AuthStep>('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [cep, setCep] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [complemento, setComplemento] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');
  const [pontoReferencia, setPontoReferencia] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingMigration, setMissingMigration] = useState(false);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setStep('phone');
    setErrorMsg(null);
    setMissingMigration(false);
    setFullName('');
    setCep('');
    setEndereco('');
    setNumero('');
    setComplemento('');
    setBairro('');
    setCidade('');
    setEstado('');
    setPontoReferencia('');
  }, [open, empresaSlug]);

  if (!open) return null;

  const normalizedPhone = normalizeBrazilianWhatsApp(phoneInput);

  const handleCheckPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMissingMigration(false);

    if (normalizedPhone.length < 10) {
      setErrorMsg('Informe um número de telefone válido com DDD.');
      return;
    }

    setPhoneInput(formatBrazilianWhatsAppMask(normalizedPhone));
    setLoading(true);
    try {
      const res = await loginOrCheckCustomerByPhone(empresaSlug, normalizedPhone);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Não foi possível verificar seu telefone agora.');
        setMissingMigration(Boolean(res.missingMigration));
        return;
      }

      if (res.data.found) {
        const account = res.data.account;
        const primaryAddr =
          (account.enderecos || []).find((a) => a.principal) ||
          (account.enderecos || [])[0] ||
          null;
        const ssoRes = await portalIdentificarClientePorTelefone({
          telefone: normalizedPhone,
          nome: account.nome || null,
          parceiro_id: parceiroId || null,
          preferRemoteName: true,
          endereco_salvo: primaryAddr
            ? {
                rua: primaryAddr.endereco || undefined,
                endereco: primaryAddr.endereco || undefined,
                numero: primaryAddr.numero || undefined,
                complemento: primaryAddr.complemento || undefined,
                bairro: primaryAddr.bairro || undefined,
                cidade: primaryAddr.cidade || undefined,
                estado: primaryAddr.estado || undefined,
                cep: primaryAddr.cep || undefined,
                ponto_referencia: primaryAddr.ponto_referencia || undefined,
                observacoes: primaryAddr.observacoes || undefined,
              }
            : null,
        });
        const canonicalName = ssoRes.session?.nome || account.nome || '';
        const mergedAccount = canonicalName
          ? { ...account, nome: canonicalName }
          : account;
        toast.success(
          `Bem-vindo(a)${canonicalName ? `, ${canonicalName.split(' ')[0]}` : ''}!`
        );
        onAuthenticated(mergedAccount, normalizedPhone);
        onClose();
        return;
      }

      // Telefone ainda não existe nesta loja -> avança para criar conta
      setStep('register');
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
      setStep('phone');
      return;
    }
    if (fullName.trim().length < 2) {
      setErrorMsg('Informe seu nome completo para criar sua conta.');
      return;
    }
    if (requiresCep && cep.replace(/\D/g, '').length < 8) {
      setErrorMsg('Informe um CEP válido com 8 dígitos.');
      return;
    }
    if (!endereco.trim() || !bairro.trim() || !cidade.trim()) {
      setErrorMsg('Preencha Rua/Logradouro, Bairro e Cidade.');
      return;
    }

    const finalUf = (estado || inferUfFromCity(cidade) || '').trim().toUpperCase().slice(0, 2);

    setLoading(true);
    try {
      const res = await registerCustomerByPhone(empresaSlug, {
        phone: normalizedPhone,
        nome: fullName.trim(),
        endereco: endereco.trim(),
        numero: numero.trim() || 'S/N',
        bairro: bairro.trim(),
        cidade: cidade.trim(),
        estado: finalUf || null,
        cep: cep.trim() || null,
        complemento: complemento.trim() || null,
        ponto_referencia: pontoReferencia.trim() || null,
        vendedorId: sellerId || null,
      });

      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Não foi possível criar sua conta agora.');
        setMissingMigration(Boolean(res.missingMigration));
        return;
      }

      const { account, alreadyRegistered } = res.data;
      const primaryAddr =
        (account.enderecos || []).find((a) => a.principal) ||
        (account.enderecos || [])[0] ||
        null;
      const ssoRes = await portalIdentificarClientePorTelefone({
        telefone: normalizedPhone,
        nome: fullName.trim() || account.nome || null,
        parceiro_id: parceiroId || null,
        preferRemoteName: false,
        endereco_salvo: {
          rua: primaryAddr?.endereco || endereco.trim() || undefined,
          endereco: primaryAddr?.endereco || endereco.trim() || undefined,
          numero: primaryAddr?.numero || numero.trim() || 'S/N',
          complemento: primaryAddr?.complemento || complemento.trim() || undefined,
          bairro: primaryAddr?.bairro || bairro.trim() || undefined,
          cidade: primaryAddr?.cidade || cidade.trim() || undefined,
          estado: primaryAddr?.estado || finalUf || undefined,
          cep: primaryAddr?.cep || cep.trim() || undefined,
          ponto_referencia: primaryAddr?.ponto_referencia || pontoReferencia.trim() || undefined,
          observacoes: primaryAddr?.observacoes || undefined,
        },
      });
      const canonicalName = ssoRes.session?.nome || fullName.trim() || account.nome || '';
      const mergedAccount = canonicalName
        ? { ...account, nome: canonicalName }
        : account;
      toast.success(
        alreadyRegistered
          ? `Conta encontrada! Bem-vindo(a)${canonicalName ? `, ${canonicalName.split(' ')[0]}` : ''}!`
          : `Conta criada! Bem-vindo(a)${canonicalName ? `, ${canonicalName.split(' ')[0]}` : ''}!`
      );
      onAuthenticated(mergedAccount, normalizedPhone);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Entrar na loja"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div
          className="px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0"
          style={{
            background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
          }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-extrabold leading-tight truncate">
              {step === 'register'
                ? 'Criar minha conta'
                : purpose === 'track'
                  ? 'Acompanhar pedido'
                  : 'Entrar'}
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

          {missingMigration && (
            <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 text-xs space-y-1 leading-relaxed">
              <p className="font-extrabold">Atualização de banco necessária</p>
              <p>
                Execute o script <code>supabase_migracao_loja_login_telefone.sql</code> no SQL
                Editor do Supabase para ativar o login e cadastro por telefone.
              </p>
            </div>
          )}

          {step === 'phone' && (
            <form onSubmit={handleCheckPhone} className="space-y-4">
              <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC]">
                <div
                  className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Phone className="w-4 h-4" />
                </div>
                <p className="text-xs text-[#4A524C] leading-relaxed">
                  Digite seu telefone com DDD. Se você já tem conta em{' '}
                  <strong className="text-[#1F2421]">{empresaNome}</strong>, entra na hora. Se for
                  sua primeira vez, criamos sua conta em segundos!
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
                    autoFocus
                    required
                    value={phoneInput}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setPhoneInput(formatBrazilianWhatsAppMask(e.target.value));
                    }}
                    placeholder="(41) 99999-9999"
                    className="w-full h-12 pl-10 pr-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-base font-mono font-semibold text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || normalizedPhone.length < 10}
                className="w-full h-12 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm transition-opacity hover:opacity-95"
                style={{ backgroundColor: primaryColor }}
              >
                <LogIn className="w-4 h-4" />
                <span>{loading ? 'Verificando...' : 'Entrar'}</span>
              </button>

              <p className="text-[11px] text-center text-[#7A827C] leading-relaxed">
                Sua conta fica vinculada exclusivamente à loja{' '}
                <strong className="text-[#4A524C]">{empresaNome}</strong>.
              </p>
            </form>
          )}

          {step === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#7A827C]">
                    Telefone informado
                  </p>
                  <p className="text-sm font-mono font-extrabold text-[#1F2421] truncate">
                    {formatBrazilianWhatsAppMask(normalizedPhone)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setErrorMsg(null);
                  }}
                  disabled={loading}
                  className="h-8 px-2.5 rounded-lg border border-[#DDD6C9] bg-white hover:bg-[#F5F1EA] text-[11px] font-bold text-[#1F2421] inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Trocar</span>
                </button>
              </div>

              <p className="text-xs text-[#4A524C] leading-relaxed">
                Não encontramos esse número em <strong className="text-[#1F2421]">{empresaNome}</strong>.
                Complete seu nome e endereço para criar sua conta e já entrar:
              </p>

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
                    autoFocus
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

              <div className="pt-1 flex items-center gap-1.5 text-xs font-extrabold text-[#1F2421]">
                <MapPin className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                <span>Endereço de entrega</span>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Rua / Logradouro *
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="street-address"
                    value={endereco}
                    onChange={(e) => setEndereco(e.target.value)}
                    placeholder="Ex.: Rua das Flores"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
                <div className="col-span-4 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">Número *</label>
                  <input
                    type="text"
                    required
                    value={numero}
                    onChange={(e) => setNumero(e.target.value)}
                    placeholder="123"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-6 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">Bairro *</label>
                  <input
                    type="text"
                    required
                    value={bairro}
                    onChange={(e) => setBairro(e.target.value)}
                    placeholder="Ex.: Centro"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
                <div className="col-span-6 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Complemento <span className="font-normal text-[#7A827C]">(opc.)</span>
                  </label>
                  <input
                    type="text"
                    value={complemento}
                    onChange={(e) => setComplemento(e.target.value)}
                    placeholder="Apto, casa..."
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">Cidade *</label>
                  <input
                    type="text"
                    required
                    list="customer-reg-cities"
                    value={cidade}
                    onChange={(e) => {
                      setCidade(e.target.value);
                      const uf = inferUfFromCity(e.target.value);
                      if (uf) setEstado(uf);
                    }}
                    placeholder="Ex.: Curitiba"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                  <datalist id="customer-reg-cities">
                    {COMMON_CITIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="col-span-4 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">UF</label>
                  <select
                    value={estado}
                    onChange={(e) => setEstado(e.target.value)}
                    className="w-full h-10 px-2 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-semibold text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  >
                    <option value="">UF</option>
                    {BRAZIL_UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-5 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    CEP {requiresCep ? '*' : <span className="font-normal text-[#7A827C]">(opc.)</span>}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required={requiresCep}
                    value={cep}
                    onChange={(e) => setCep(formatCepMask(e.target.value))}
                    placeholder="00000-000"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
                <div className="col-span-7 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Ponto de ref. <span className="font-normal text-[#7A827C]">(opc.)</span>
                  </label>
                  <input
                    type="text"
                    value={pontoReferencia}
                    onChange={(e) => setPontoReferencia(e.target.value)}
                    placeholder="Perto do mercado..."
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  loading ||
                  fullName.trim().length < 2 ||
                  !endereco.trim() ||
                  !bairro.trim() ||
                  !cidade.trim()
                }
                className="w-full h-12 rounded-xl text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm transition-opacity hover:opacity-95 mt-1"
                style={{ backgroundColor: primaryColor }}
              >
                <UserPlus className="w-4 h-4" />
                <span>{loading ? 'Criando conta...' : 'Criar conta e entrar'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
