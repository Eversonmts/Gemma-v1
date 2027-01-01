import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LogOut,
  MapPin,
  Package,
  Pencil,
  Lock,
  Phone,
  Plus,
  ShieldCheck,
  Star,
  Trash2,
  Truck,
  User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  changeCustomerPin,
  completeCustomerProfile,
  CustomerAccount,
  CustomerAddress,
  CustomerOrder,
  deleteCustomerAddress,
  deleteScopedSecondaryAddress,
  fetchCustomerAccount,
  fetchCustomerOrders,
  getCustomerInitials,
  getPaymentMethodLabel,
  getPaymentStatusLabel,
  isWeakClientPin,
  mergeCustomerAddresses,
  promoteScopedAddressToPrimary,
  readCachedStoreSession,
  readScopedCustomerAddresses,
  resolveCustomerAddressKey,
  saveCustomerAddress,
  saveCustomerPreferences,
  saveScopedPrimaryAddress,
  saveScopedSecondaryAddress,
  setPrimaryCustomerAddress,
} from '../../lib/customerAccountApi';
import {
  atualizarEnderecoClienteLoja,
  BRAZIL_UFS,
  formatBrazilianWhatsAppMask,
  formatClientFullAddress,
  getTrackedOrderStatusMeta,
  inferUfFromCity,
  parseConcatenatedAddress,
} from '../../lib/storefrontTracking';
import { cleanPhoneDigits, COMMON_CITIES, formatarDataBR, formatBRL } from '../../lib/format';
import { formatCepMask } from '../../lib/storefrontConfig';
import { useBodyScrollLock } from '../../lib/scrollLock';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../SupabaseErrorAlert';

export type CustomerAccountTab = 'perfil' | 'enderecos' | 'pedidos' | 'preferencias';
type OrderFilter = 'todos' | 'em_andamento' | 'entregues' | 'cancelados';

interface CustomerAccountModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: CustomerAccountTab;
  empresaSlug: string;
  empresaNome: string;
  primaryColor: string;
  secondaryColor: string;
  account: CustomerAccount;
  onAccountChange: (account: CustomerAccount) => void;
  onSignOut: () => void;
  onOpenTracker?: () => void;
  initialOrders?: CustomerOrder[] | null;
}

const TABS: Array<{ id: CustomerAccountTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'perfil', label: 'Perfil', icon: User },
  { id: 'enderecos', label: 'Endereços', icon: MapPin },
  { id: 'pedidos', label: 'Meus pedidos', icon: Package },
  { id: 'preferencias', label: 'Preferências', icon: Bell },
];

export const CustomerAccountModal: React.FC<CustomerAccountModalProps> = ({
  open,
  onClose,
  initialTab = 'perfil',
  empresaSlug,
  empresaNome,
  primaryColor,
  secondaryColor,
  account,
  onAccountChange,
  onSignOut,
  onOpenTracker,
  initialOrders = null,
}) => {
  const [activeTab, setActiveTab] = useState<CustomerAccountTab>(initialTab);

  // Perfil
  const [perfilNome, setPerfilNome] = useState(account.nome || '');
  const [perfilEmail, setPerfilEmail] = useState(account.email || '');
  const [savingPerfil, setSavingPerfil] = useState(false);

  // Alteração de PIN
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  // Endereços
  const [editingAddress, setEditingAddress] = useState<CustomerAddress | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [addrApelido, setAddrApelido] = useState('');
  const [addrCep, setAddrCep] = useState('');
  const [addrRua, setAddrRua] = useState('');
  const [addrNumero, setAddrNumero] = useState('');
  const [addrComplemento, setAddrComplemento] = useState('');
  const [addrBairro, setAddrBairro] = useState('');
  const [addrCidade, setAddrCidade] = useState('');
  const [addrEstado, setAddrEstado] = useState('PR');
  const [addrReferencia, setAddrReferencia] = useState('');
  const [addrObs, setAddrObs] = useState('');
  const [addrPrincipal, setAddrPrincipal] = useState(false);
  const [savingAddr, setSavingAddr] = useState(false);
  const [busyAddrId, setBusyAddrId] = useState<string | null>(null);
  const [addressSyncTick, setAddressSyncTick] = useState(0);

  const clienteAddressKey = useMemo(
    () => resolveCustomerAddressKey(account.telefone, account.cliente_id || account.id),
    [account.telefone, account.cliente_id, account.id]
  );

  const [loadingAddresses, setLoadingAddresses] = useState(false);

  const displayedAddresses = useMemo(() => {
    const dbList = Array.isArray(account.enderecos) ? account.enderecos : [];
    const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
    if (dbList.length > 0) {
      return mergeCustomerAddresses(dbList, null, scoped, { preferDb: true });
    }
    const cachedSession = readCachedStoreSession(empresaSlug);
    const sessionMatchesCustomer =
      cachedSession &&
      resolveCustomerAddressKey(cachedSession.telefone, cachedSession.clienteId) ===
        clienteAddressKey;
    const fallbackPrimary = sessionMatchesCustomer ? cachedSession?.endereco || null : null;
    return mergeCustomerAddresses([], fallbackPrimary, scoped);
  }, [empresaSlug, clienteAddressKey, account.enderecos, addressSyncTick]);

  // Pedidos
  const [orders, setOrders] = useState<CustomerOrder[]>(() => initialOrders || []);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [ordersError, setOrdersError] = useState<SupabaseErrorState | null>(null);
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('todos');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  // Preferências
  const [prefPromocoes, setPrefPromocoes] = useState(account.pref_promocoes);
  const [prefAtualizacoes, setPrefAtualizacoes] = useState(account.pref_atualizacoes_pedido);
  const [savingPrefs, setSavingPrefs] = useState(false);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    setPerfilNome(account.nome || '');
    setPerfilEmail(account.email || '');
    setCurrentPin('');
    setNewPin('');
    setConfirmNewPin('');
    setPinError(null);
    setPrefPromocoes(account.pref_promocoes);
    setPrefAtualizacoes(account.pref_atualizacoes_pedido);
  }, [account]);

  useEffect(() => {
    if (Array.isArray(initialOrders) && initialOrders.length > 0) {
      setOrders(initialOrders);
    }
  }, [initialOrders]);

  const loadOrders = useCallback(async () => {
    if (!open || account.status_vinculo !== 'vinculado') return;
    setLoadingOrders(true);
    setOrdersError(null);
    try {
      const res = await fetchCustomerOrders(empresaSlug);
      if (!res.ok) {
        setOrdersError(
          res.rawError
            ? extractSupabaseError(res.rawError)
            : {
                code: null,
                message: res.error || 'Não foi possível carregar seus pedidos.',
                details: null,
                hint: null,
              }
        );
        return;
      }
      setOrders(res.data || []);
    } finally {
      setLoadingOrders(false);
    }
  }, [open, empresaSlug, account.status_vinculo]);

  useEffect(() => {
    if (open && activeTab === 'pedidos') {
      void loadOrders();
    }
  }, [open, activeTab, loadOrders]);

  // Sincroniza account.enderecos diretamente do banco via loja_cliente_obter_conta ao abrir a aba Endereços
  useEffect(() => {
    if (!open || activeTab !== 'enderecos' || !empresaSlug) return;
    let active = true;
    setLoadingAddresses(true);
    void fetchCustomerAccount(empresaSlug)
      .then((res) => {
        if (!active || !res.ok || !res.data) return;
        const dbAddresses = Array.isArray(res.data.enderecos) ? res.data.enderecos : [];
        const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
        const merged = mergeCustomerAddresses(dbAddresses, null, scoped, { preferDb: true });
        setAddressSyncTick((t) => t + 1);
        onAccountChange({ ...res.data, enderecos: merged });
      })
      .finally(() => {
        if (active) setLoadingAddresses(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab, empresaSlug, clienteAddressKey]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const st = String(o.status || '').toLowerCase();
      if (orderFilter === 'em_andamento') {
        return st !== 'entregue' && st !== 'cancelado';
      }
      if (orderFilter === 'entregues') {
        return st === 'entregue';
      }
      if (orderFilter === 'cancelados') {
        return st === 'cancelado';
      }
      return true;
    });
  }, [orders, orderFilter]);

  if (!open) return null;

  const isPendingReview = account.status_vinculo === 'pendente_revisao';
  const initials = getCustomerInitials(account.nome);
  const formattedPhone = formatBrazilianWhatsAppMask(account.telefone);

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const cur = cleanPhoneDigits(currentPin).slice(0, 6);
    const nxt = cleanPhoneDigits(newPin).slice(0, 6);
    const cnf = cleanPhoneDigits(confirmNewPin).slice(0, 6);
    if (cur.length !== 6 || nxt.length !== 6) {
      setPinError('Os PINs devem conter exatamente 6 dígitos numéricos.');
      return;
    }
    if (nxt !== cnf) {
      setPinError('A confirmação do novo PIN não confere.');
      return;
    }
    if (nxt === cur) {
      setPinError('Escolha um novo PIN diferente do atual.');
      return;
    }
    if (isWeakClientPin(nxt, account.telefone)) {
      setPinError(
        'Escolha um PIN mais seguro (evite números repetidos, sequências como 123456 ou parte do seu telefone).'
      );
      return;
    }
    setSavingPin(true);
    try {
      const res = await changeCustomerPin(empresaSlug, {
        currentPin: cur,
        newPin: nxt,
        confirmPin: cnf,
      });
      if (!res.ok) {
        setPinError(res.error || 'Não foi possível alterar seu PIN.');
        return;
      }
      setCurrentPin('');
      setNewPin('');
      setConfirmNewPin('');
      toast.success('PIN alterado com sucesso! Outras sessões foram encerradas.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!perfilNome.trim()) {
      toast.error('Informe seu nome completo.');
      return;
    }
    setSavingPerfil(true);
    try {
      const res = await completeCustomerProfile(
        empresaSlug,
        perfilNome.trim(),
        perfilEmail.trim() || null
      );
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Não foi possível atualizar seu perfil.');
        return;
      }
      onAccountChange(res.data);
      toast.success('Perfil atualizado!');
    } finally {
      setSavingPerfil(false);
    }
  };

  const openNewAddressForm = () => {
    setEditingAddress(null);
    setAddrApelido('');
    setAddrCep('');
    setAddrRua('');
    setAddrNumero('');
    setAddrComplemento('');
    setAddrBairro('');
    setAddrCidade('');
    setAddrEstado('PR');
    setAddrReferencia('');
    setAddrObs('');
    setAddrPrincipal(displayedAddresses.length === 0);
    setShowAddressForm(true);
  };

  const openEditAddressForm = (addr: CustomerAddress) => {
    const parsed = parseConcatenatedAddress({
      endereco: addr.endereco,
      numero: addr.numero,
      bairro: addr.bairro,
      cidade: addr.cidade,
      estado: addr.estado,
    });
    setEditingAddress(addr);
    setAddrApelido(addr.apelido || (addr.principal ? 'Endereço principal' : ''));
    setAddrCep(addr.cep ? formatCepMask(addr.cep) : '');
    setAddrRua(parsed.endereco);
    setAddrNumero(parsed.numero);
    setAddrComplemento(addr.complemento || '');
    setAddrBairro(parsed.bairro);
    setAddrCidade(parsed.cidade);
    setAddrEstado(parsed.estado || inferUfFromCity(parsed.cidade) || 'PR');
    setAddrReferencia(addr.ponto_referencia || '');
    setAddrObs(addr.observacoes || '');
    setAddrPrincipal(addr.principal);
    setShowAddressForm(true);
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addrRua.trim() || !addrNumero.trim() || !addrBairro.trim() || !addrCidade.trim()) {
      toast.error('Preencha Rua, Número, Bairro e Cidade.');
      return;
    }
    setSavingAddr(true);
    try {
      const payload = {
        id: editingAddress?.id || null,
        apelido: addrApelido.trim() || (addrPrincipal ? 'Endereço principal' : 'Endereço alternativo'),
        cep: addrCep,
        endereco: addrRua,
        numero: addrNumero,
        complemento: addrComplemento,
        bairro: addrBairro,
        cidade: addrCidade,
        estado: addrEstado,
        ponto_referencia: addrReferencia,
        observacoes: addrObs,
        principal: addrPrincipal,
      };

      const isLocalOnlyId =
        Boolean(editingAddress?.id) &&
        (editingAddress!.id.startsWith('primary-') || editingAddress!.id.startsWith('sec-'));

      // Sempre mantém o principal intacto ao criar/editar endereço secundário
      if (!addrPrincipal) {
        if (!isLocalOnlyId && editingAddress?.id) {
          const res = await saveCustomerAddress(empresaSlug, payload);
          if (res.ok && res.data) {
            setAddressSyncTick((t) => t + 1);
            onAccountChange(res.data);
            setShowAddressForm(false);
            toast.success('Endereço secundário atualizado!');
            return;
          }
        }
        saveScopedSecondaryAddress(empresaSlug, clienteAddressKey, payload);
        const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
        const cachedSession = readCachedStoreSession(empresaSlug);
        const merged = mergeCustomerAddresses(
          account.enderecos || [],
          cachedSession?.endereco || null,
          scoped
        );
        setAddressSyncTick((t) => t + 1);
        onAccountChange({ ...account, enderecos: merged });
        setShowAddressForm(false);
        toast.success(
          editingAddress
            ? 'Endereço secundário atualizado!'
            : 'Endereço secundário salvo! Seu principal permanece intacto.'
        );
        return;
      }

      // Atualização/criação de endereço principal: envia campos separados via RPC
      // (public.clientes não possui coluna uf) e atualiza cache local imediatamente.
      const rpcRes = await atualizarEnderecoClienteLoja({
        empresaId: account.empresa_id || null,
        empresaSlug,
        clienteId: account.cliente_id || null,
        clienteNome: account.nome || null,
        telefone: account.telefone,
        endereco: payload.endereco,
        numero: payload.numero,
        bairro: payload.bairro,
        cidade: payload.cidade,
        estado: payload.estado,
        ponto_referencia: payload.ponto_referencia,
        observacoes: payload.observacoes,
      });

      if (!isLocalOnlyId) {
        const res = await saveCustomerAddress(empresaSlug, payload);
        if (res.ok && res.data) {
          saveScopedPrimaryAddress(empresaSlug, clienteAddressKey, payload);
          const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
          const merged = mergeCustomerAddresses(res.data.enderecos || [], null, scoped);
          setAddressSyncTick((t) => t + 1);
          onAccountChange({ ...res.data, enderecos: merged });
          setShowAddressForm(false);
          toast.success(
            editingAddress ? 'Endereço principal atualizado!' : 'Endereço principal salvo!'
          );
          return;
        }
      }

      saveScopedPrimaryAddress(empresaSlug, clienteAddressKey, payload);
      const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
      const cachedSession = readCachedStoreSession(empresaSlug);
      const merged = mergeCustomerAddresses(
        account.enderecos || [],
        cachedSession?.endereco || null,
        scoped
      );
      setAddressSyncTick((t) => t + 1);
      onAccountChange({ ...account, enderecos: merged });
      setShowAddressForm(false);
      if (rpcRes.ok) {
        toast.success('Endereço principal atualizado!');
      } else {
        toast.success('Endereço atualizado neste dispositivo!');
      }
    } finally {
      setSavingAddr(false);
    }
  };

  const handleSetPrimary = async (id: string) => {
    setBusyAddrId(id);
    try {
      const isLocalOnlyId = id.startsWith('primary-') || id.startsWith('sec-');
      if (!isLocalOnlyId) {
        const res = await setPrimaryCustomerAddress(empresaSlug, id);
        if (res.ok && res.data) {
          const promoted = res.data.enderecos.find((a) => a.id === id);
          if (promoted) {
            saveScopedPrimaryAddress(empresaSlug, clienteAddressKey, promoted);
          }
          setAddressSyncTick((t) => t + 1);
          onAccountChange(res.data);
          toast.success('Endereço principal atualizado!');
          return;
        }
      }
      const currentPrimary = displayedAddresses.find((a) => a.principal) || null;
      const nextScoped = promoteScopedAddressToPrimary(
        empresaSlug,
        clienteAddressKey,
        id,
        currentPrimary
      );
      const merged = mergeCustomerAddresses(account.enderecos || [], null, nextScoped);
      setAddressSyncTick((t) => t + 1);
      onAccountChange({ ...account, enderecos: merged });
      toast.success('Endereço principal atualizado!');
    } finally {
      setBusyAddrId(null);
    }
  };

  const handleDeleteAddress = async (id: string) => {
    setBusyAddrId(id);
    try {
      if (id.startsWith('sec-')) {
        deleteScopedSecondaryAddress(empresaSlug, clienteAddressKey, id);
        const scoped = readScopedCustomerAddresses(empresaSlug, clienteAddressKey);
        const cachedSession = readCachedStoreSession(empresaSlug);
        const merged = mergeCustomerAddresses(
          account.enderecos || [],
          cachedSession?.endereco || null,
          scoped
        );
        setAddressSyncTick((t) => t + 1);
        onAccountChange({ ...account, enderecos: merged });
        toast.success('Endereço secundário removido.');
        return;
      }

      const res = await deleteCustomerAddress(empresaSlug, id);
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Não foi possível remover o endereço.');
        return;
      }
      setAddressSyncTick((t) => t + 1);
      onAccountChange(res.data);
      toast.success('Endereço removido.');
    } finally {
      setBusyAddrId(null);
    }
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      const res = await saveCustomerPreferences(empresaSlug, prefPromocoes, prefAtualizacoes);
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Não foi possível salvar preferências.');
        return;
      }
      onAccountChange(res.data);
      toast.success('Preferências atualizadas!');
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-[#FAF8F5] text-[#1F2421] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Minha Conta"
    >
      {/* Topo fixo com identidade da loja */}
      <header
        className="sticky top-0 z-20 text-white shadow-sm"
        style={{
          background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
        }}
      >
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar para a Loja</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair</span>
          </button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-5 pb-16 space-y-5">
        {/* Cabeçalho do cliente */}
        <section className="bg-white border border-[#EAE5DC] rounded-3xl p-4 sm:p-5 flex items-center gap-3.5 shadow-[0_2px_10px_rgba(31,36,33,0.04)]">
          <div
            className="w-14 h-14 rounded-2xl text-white flex items-center justify-center shrink-0 overflow-hidden font-black text-lg"
            style={{ backgroundColor: primaryColor }}
          >
            {account.avatar_url &&
            (account.avatar_url.trim().startsWith('/') ||
              /^https?:\/\//i.test(account.avatar_url.trim())) ? (
              <img
                src={account.avatar_url}
                alt={account.nome || 'Cliente'}
                className="w-full h-full object-cover"
              />
            ) : (
              initials
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-extrabold text-[#1F2421] truncate">
              {account.nome || 'Minha Conta'}
            </h1>
            <p className="text-xs text-[#5C645E] flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span className="font-mono font-semibold">{formattedPhone}</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-2 py-0.5 rounded-full">
                <ShieldCheck className="w-3 h-3" />
                {account.auth_metodo === 'telefone_simples' ? 'Conectado' : 'Verificado'}
              </span>
            </p>
            <p className="text-[11px] text-[#7A827C] mt-0.5 truncate">{empresaNome}</p>
          </div>
        </section>

        {isPendingReview && (
          <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-amber-950 text-xs flex items-start gap-2.5 leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div className="space-y-1">
              <p className="font-extrabold">Vínculo aguardando confirmação da loja</p>
              <p>
                Encontramos mais de um cadastro com este telefone e não realizamos mesclagem
                automática para proteger suas informações. A equipe da loja confirmará seu
                vínculo em breve para liberar o histórico completo.
              </p>
            </div>
          </div>
        )}

        {/* Navegação das abas */}
        <nav
          aria-label="Seções da conta"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-10 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                  active
                    ? 'text-white border-transparent shadow-xs'
                    : 'bg-white border-[#E3DDD2] text-[#4A524C] hover:bg-[#F5F1EA]'
                }`}
                style={active ? { backgroundColor: primaryColor } : undefined}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Aba: Perfil */}
        {activeTab === 'perfil' && (
          <form
            onSubmit={handleSaveProfile}
            className="bg-white border border-[#EAE5DC] rounded-3xl p-5 space-y-4 shadow-[0_2px_10px_rgba(31,36,33,0.04)]"
          >
            <div>
              <h2 className="text-sm font-extrabold text-[#1F2421]">Dados pessoais</h2>
              <p className="text-xs text-[#5C645E]">
                {account.auth_metodo === 'telefone_simples'
                  ? 'Seu telefone identifica sua conta nesta loja e não pode ser alterado manualmente.'
                  : 'Seu telefone identifica seu acesso por PIN nesta loja e não pode ser alterado manualmente.'}
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1F2421]">Nome completo *</label>
              <input
                type="text"
                required
                value={perfilNome}
                onChange={(e) => setPerfilNome(e.target.value)}
                placeholder="Seu nome completo"
                className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1F2421]">
                Telefone cadastrado
              </label>
              <div className="h-11 px-3 rounded-xl bg-[#F3F4F6] border border-[#E5E7EB] text-sm font-mono font-semibold text-[#4B5563] flex items-center gap-2">
                <Phone className="w-4 h-4 text-[#059669] shrink-0" />
                <span>{formattedPhone}</span>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1F2421]">
                E-mail <span className="font-normal text-[#5C645E]">(opcional)</span>
              </label>
              <input
                type="email"
                value={perfilEmail}
                onChange={(e) => setPerfilEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
              />
            </div>

            {account.cadastrado_em && (
              <p className="text-[11px] text-[#7A827C]">
                Cadastro desde{' '}
                <strong className="text-[#4A524C]">
                  {formatarDataBR(account.cadastrado_em)}
                </strong>
              </p>
            )}

            <button
              type="submit"
              disabled={savingPerfil}
              className="w-full sm:w-auto h-11 px-6 rounded-xl text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 hover:opacity-95"
              style={{ backgroundColor: primaryColor }}
            >
              {savingPerfil ? 'Salvando...' : 'Salvar alterações'}
            </button>
          </form>
        )}

        {activeTab === 'perfil' && account.auth_metodo === 'pin_local' && (
          <form
            onSubmit={handleChangePin}
            className="bg-white border border-[#EAE5DC] rounded-3xl p-5 space-y-3.5 shadow-[0_2px_10px_rgba(31,36,33,0.04)]"
          >
            <div className="flex items-start gap-2.5">
              <div
                className="w-8 h-8 rounded-xl text-white flex items-center justify-center shrink-0 mt-0.5"
                style={{ backgroundColor: primaryColor }}
              >
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-[#1F2421]">Alterar PIN de acesso</h2>
                <p className="text-xs text-[#5C645E]">
                  Ao trocar seu PIN, outros dispositivos conectados serão desconectados.
                </p>
              </div>
            </div>

            {pinError && (
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs leading-relaxed">
                {pinError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#1F2421]">PIN atual</label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  maxLength={6}
                  required
                  value={currentPin}
                  onChange={(e) => {
                    setPinError(null);
                    setCurrentPin(cleanPhoneDigits(e.target.value).slice(0, 6));
                  }}
                  placeholder="••••••"
                  className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono font-bold tracking-[0.25em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#1F2421]">Novo PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  required
                  value={newPin}
                  onChange={(e) => {
                    setPinError(null);
                    setNewPin(cleanPhoneDigits(e.target.value).slice(0, 6));
                  }}
                  placeholder="••••••"
                  className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono font-bold tracking-[0.25em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#1F2421]">Confirmar novo PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  required
                  value={confirmNewPin}
                  onChange={(e) => {
                    setPinError(null);
                    setConfirmNewPin(cleanPhoneDigits(e.target.value).slice(0, 6));
                  }}
                  placeholder="••••••"
                  className="w-full h-11 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono font-bold tracking-[0.25em] text-[#1F2421] outline-none focus:bg-white focus:border-[#1F2421]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingPin || currentPin.length !== 6 || newPin.length !== 6 || confirmNewPin.length !== 6}
              className="w-full sm:w-auto h-10 px-5 rounded-xl border border-[#DDD6C9] bg-white hover:bg-[#FAF8F5] text-xs font-extrabold text-[#1F2421] cursor-pointer disabled:opacity-50"
            >
              {savingPin ? 'Atualizando PIN...' : 'Salvar novo PIN'}
            </button>
          </form>
        )}

        {/* Aba: Endereços */}
        {activeTab === 'enderecos' && (
          <section className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-[#1F2421]">Endereços salvos</h2>
                <p className="text-xs text-[#5C645E]">
                  Gerencie seu endereço principal e endereços adicionais de entrega.
                </p>
              </div>
              {!showAddressForm && (
                <button
                  type="button"
                  onClick={openNewAddressForm}
                  className="h-9 px-3.5 rounded-xl text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0 hover:opacity-95"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              )}
            </div>

            {showAddressForm ? (
              <form
                onSubmit={handleSaveAddress}
                className="bg-white border border-[#EAE5DC] rounded-3xl p-5 space-y-3.5 shadow-[0_2px_10px_rgba(31,36,33,0.04)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#1F2421]">
                    {editingAddress ? 'Editar endereço' : 'Novo endereço'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAddressForm(false)}
                    className="text-xs font-bold text-[#5C645E] hover:text-[#1F2421] cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-6 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Apelido (ex.: Casa)
                    </label>
                    <input
                      type="text"
                      value={addrApelido}
                      onChange={(e) => setAddrApelido(e.target.value)}
                      placeholder="Ex.: Casa da tia, Trabalho..."
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                  <div className="col-span-6 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      CEP <span className="font-normal text-[#5C645E]">(opcional)</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={addrCep}
                      onChange={(e) => setAddrCep(formatCepMask(e.target.value))}
                      placeholder="00000-000"
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-mono outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-8 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Rua / Logradouro *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrRua}
                      onChange={(e) => setAddrRua(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                  <div className="col-span-4 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Número *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrNumero}
                      onChange={(e) => setAddrNumero(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-6 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Complemento
                    </label>
                    <input
                      type="text"
                      value={addrComplemento}
                      onChange={(e) => setAddrComplemento(e.target.value)}
                      placeholder="Apto, bloco..."
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                  <div className="col-span-6 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Bairro *
                    </label>
                    <input
                      type="text"
                      required
                      value={addrBairro}
                      onChange={(e) => setAddrBairro(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-8 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">
                      Cidade *
                    </label>
                    <input
                      type="text"
                      required
                      list="customer-addr-cities"
                      value={addrCidade}
                      onChange={(e) => {
                        setAddrCidade(e.target.value);
                        const uf = inferUfFromCity(e.target.value);
                        if (uf) setAddrEstado(uf);
                      }}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                    />
                    <datalist id="customer-addr-cities">
                      {COMMON_CITIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div className="col-span-4 space-y-1">
                    <label className="block text-[11px] font-bold text-[#1F2421]">UF</label>
                    <select
                      value={addrEstado}
                      onChange={(e) => setAddrEstado(e.target.value)}
                      className="w-full h-10 px-2 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm font-semibold outline-none focus:bg-white focus:border-[#1F2421]"
                    >
                      {BRAZIL_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Ponto de referência
                  </label>
                  <input
                    type="text"
                    value={addrReferencia}
                    onChange={(e) => setAddrReferencia(e.target.value)}
                    placeholder="Ex.: Portão verde, próximo ao mercado"
                    className="w-full h-10 px-3 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Observações de entrega
                  </label>
                  <textarea
                    rows={2}
                    value={addrObs}
                    onChange={(e) => setAddrObs(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD6C9] text-sm outline-none focus:bg-white focus:border-[#1F2421] resize-none"
                  />
                </div>

                <label className="flex items-start gap-2 text-xs font-bold text-[#1F2421] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={addrPrincipal}
                    onChange={(e) => setAddrPrincipal(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-[#166534]"
                  />
                  <span>
                    Definir como endereço principal
                    {!addrPrincipal && displayedAddresses.length > 0 && (
                      <span className="block text-[11px] font-normal text-[#5C645E]">
                        Será salvo como endereço secundário, mantendo seu endereço principal intacto.
                      </span>
                    )}
                  </span>
                </label>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddressForm(false)}
                    disabled={savingAddr}
                    className="h-11 px-4 rounded-xl border border-[#DDD6C9] bg-white text-xs font-bold text-[#5C645E] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingAddr}
                    className="flex-1 h-11 rounded-xl text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {savingAddr ? 'Salvando...' : 'Salvar endereço'}
                  </button>
                </div>
              </form>
            ) : loadingAddresses && displayedAddresses.length === 0 ? (
              <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-2">
                <p className="text-sm font-extrabold text-[#1F2421]">
                  Carregando seus endereços...
                </p>
              </div>
            ) : displayedAddresses.length === 0 ? (
              <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-3">
                <MapPin className="w-7 h-7 text-[#8C938E] mx-auto" />
                <p className="text-sm font-extrabold text-[#1F2421]">
                  Nenhum endereço salvo ainda
                </p>
                <p className="text-xs text-[#5C645E]">
                  Adicione seu endereço principal para agilizar seus próximos pedidos.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {displayedAddresses.map((addr) => {
                  const full = formatClientFullAddress(addr);
                  const busy = busyAddrId === addr.id;
                  const canRemove = !addr.principal || displayedAddresses.length > 1;
                  return (
                    <article
                      key={addr.id}
                      className={`bg-white border rounded-2xl p-4 space-y-2.5 ${
                        addr.principal ? 'border-[#166534]/40 ring-1 ring-[#166534]/15' : 'border-[#EAE5DC]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs font-extrabold text-[#1F2421]">
                              {addr.apelido || (addr.principal ? 'Endereço principal' : 'Endereço alternativo')}
                            </p>
                            {addr.principal ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]">
                                <Check className="w-3 h-3" />
                                Endereço principal
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FAF8F5] text-[#5C645E] border border-[#DDD6C9]">
                                Secundário
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#4A524C] leading-snug">{full}</p>
                          {addr.cep && (
                            <p className="text-[11px] text-[#7A827C] font-mono">
                              CEP: {formatCepMask(addr.cep)}
                            </p>
                          )}
                          {addr.complemento && (
                            <p className="text-[11px] text-[#7A827C]">
                              Complemento: {addr.complemento}
                            </p>
                          )}
                          {addr.ponto_referencia && (
                            <p className="text-[11px] text-[#7A827C]">
                              Ref.: {addr.ponto_referencia}
                            </p>
                          )}
                          {addr.observacoes && (
                            <p className="text-[11px] text-[#7A827C]">
                              Obs.: {addr.observacoes}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#F0ECE4]">
                        {!addr.principal && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSetPrimary(addr.id)}
                            className="h-8 px-2.5 rounded-lg border border-[#DDD6C9] bg-[#FAF8F5] text-[11px] font-bold text-[#1F2421] inline-flex items-center gap-1 cursor-pointer hover:bg-white disabled:opacity-50"
                          >
                            <Star className="w-3 h-3" />
                            <span>Tornar principal</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEditAddressForm(addr)}
                          className="h-8 px-2.5 rounded-lg border border-[#DDD6C9] bg-white text-[11px] font-bold text-[#1F2421] inline-flex items-center gap-1 cursor-pointer hover:bg-[#FAF8F5] disabled:opacity-50"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Editar</span>
                        </button>
                        {canRemove && !addr.id.startsWith('primary-') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteAddress(addr.id)}
                            className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50/70 text-[11px] font-bold text-rose-700 inline-flex items-center gap-1 cursor-pointer hover:bg-rose-100 disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remover</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Aba: Meus pedidos */}
        {activeTab === 'pedidos' && (
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'em_andamento', label: 'Em andamento' },
                    { id: 'entregues', label: 'Entregues' },
                    { id: 'cancelados', label: 'Cancelados' },
                  ] as Array<{ id: OrderFilter; label: string }>
                ).map((f) => {
                  const active = orderFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOrderFilter(f.id)}
                      className={`h-8 px-3 rounded-lg text-[11px] font-bold border whitespace-nowrap cursor-pointer ${
                        active
                          ? 'text-white border-transparent'
                          : 'bg-white border-[#E3DDD2] text-[#4A524C] hover:bg-[#F5F1EA]'
                      }`}
                      style={active ? { backgroundColor: primaryColor } : undefined}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              {onOpenTracker && account.status_vinculo === 'vinculado' && (
                <button
                  type="button"
                  onClick={onOpenTracker}
                  className="h-8 px-3 rounded-lg bg-[#3B184B] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Rastrear ao vivo</span>
                </button>
              )}
            </div>

            {isPendingReview ? (
              <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-2">
                <p className="text-sm font-extrabold text-[#1F2421]">
                  Histórico protegido aguardando confirmação
                </p>
                <p className="text-xs text-[#5C645E] max-w-sm mx-auto leading-relaxed">
                  Por segurança, seus pedidos aparecerão aqui assim que a loja confirmar seu
                  cadastro vinculado a este telefone.
                </p>
              </div>
            ) : loadingOrders ? (
              <div className="py-12 flex flex-col items-center gap-2.5">
                <div
                  className="w-7 h-7 border-2 border-t-transparent rounded-full animate-spin"
                  style={{ borderColor: primaryColor, borderTopColor: 'transparent' }}
                />
                <p className="text-xs font-semibold text-[#5C645E]">
                  Carregando seus pedidos...
                </p>
              </div>
            ) : ordersError ? (
              <SupabaseErrorAlert
                error={ordersError}
                onDismiss={() => setOrdersError(null)}
              />
            ) : filteredOrders.length === 0 ? (
              <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-2">
                <Package className="w-7 h-7 text-[#8C938E] mx-auto" />
                <p className="text-sm font-extrabold text-[#1F2421]">
                  Nenhum pedido encontrado nesta categoria
                </p>
                <p className="text-xs text-[#5C645E]">
                  Seus pedidos realizados em {empresaNome} aparecerão aqui automaticamente.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((order) => {
                  const meta = getTrackedOrderStatusMeta(order.status);
                  const expanded = expandedOrderId === order.id;
                  return (
                    <article
                      key={order.id}
                      className="bg-white border border-[#EAE5DC] rounded-2xl overflow-hidden shadow-[0_1px_6px_rgba(31,36,33,0.03)]"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedOrderId(expanded ? null : order.id)}
                        className="w-full p-4 text-left flex items-center justify-between gap-3 cursor-pointer hover:bg-[#FAF8F5]/60 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-extrabold text-[#1F2421]">
                              #{order.codigo}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#5C645E]">
                            {order.created_at ? formatarDataBR(order.created_at) : '—'} ·{' '}
                            {getPaymentMethodLabel(order.forma_pagamento)} (
                            {getPaymentStatusLabel(order.status_pagamento)})
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm font-mono font-extrabold text-[#15803D]">
                            {formatBRL(order.valor_total)}
                          </span>
                          {expanded ? (
                            <ChevronUp className="w-4 h-4 text-[#7A827C]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#7A827C]" />
                          )}
                        </div>
                      </button>

                      {expanded && (
                        <div className="px-4 pb-4 pt-2 border-t border-[#F0ECE4] bg-[#FAF8F5]/70 space-y-2.5">
                          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C645E]">
                            Itens do pedido
                          </p>
                          {order.itens.length > 0 ? (
                            <ul className="divide-y divide-[#EAE5DC]">
                              {order.itens.map((it, idx) => (
                                <li
                                  key={it.id || `${order.id}-${idx}`}
                                  className="py-1.5 flex items-center justify-between gap-2 text-xs text-[#1F2421]"
                                >
                                  <span className="min-w-0">
                                    <strong className="font-mono text-[#166534]">
                                      {it.quantidade}x
                                    </strong>{' '}
                                    {it.produto_nome}
                                  </span>
                                  <span className="font-mono font-semibold shrink-0">
                                    {formatBRL(it.subtotal)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-[#5C645E]">
                              Itens registrados conforme resumo do pedido.
                            </p>
                          )}

                          <div className="pt-2 border-t border-[#E5DFD3] space-y-1 text-xs">
                            <div className="flex justify-between text-[#5C645E]">
                              <span>Produtos</span>
                              <span className="font-mono font-semibold text-[#1F2421]">
                                {formatBRL(order.valor_produtos)}
                              </span>
                            </div>
                            <div className="flex justify-between text-[#5C645E]">
                              <span>Taxa de entrega</span>
                              <span className="font-mono font-semibold text-[#1F2421]">
                                {order.taxa_entrega === 0
                                  ? 'Grátis'
                                  : formatBRL(order.taxa_entrega)}
                              </span>
                            </div>
                            <div className="flex justify-between font-extrabold text-[#1F2421] pt-1 border-t border-dashed border-[#D9D2C4]">
                              <span>Total</span>
                              <span className="font-mono text-[#15803D]">
                                {formatBRL(order.valor_total)}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Aba: Preferências */}
        {activeTab === 'preferencias' && (
          <section className="bg-white border border-[#EAE5DC] rounded-3xl p-5 space-y-4 shadow-[0_2px_10px_rgba(31,36,33,0.04)]">
            <div>
              <h2 className="text-sm font-extrabold text-[#1F2421]">
                Preferências de comunicação
              </h2>
              <p className="text-xs text-[#5C645E]">
                Escolha separadamente quais avisos deseja receber de {empresaNome}.
              </p>
            </div>

            <div className="space-y-3">
              <label className="flex items-start justify-between gap-3 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] cursor-pointer">
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-[#1F2421]">
                    Atualizações de pedidos
                  </p>
                  <p className="text-[11px] text-[#5C645E] leading-relaxed">
                    Avisos sobre aprovação, saída para entrega e status dos seus pedidos.
                  </p>
                  {account.pref_atualizacoes_pedido_em && (
                    <p className="text-[10px] text-[#7A827C]">
                      Registrado em {formatarDataBR(account.pref_atualizacoes_pedido_em)}
                    </p>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={prefAtualizacoes}
                  onChange={(e) => setPrefAtualizacoes(e.target.checked)}
                  className="w-4 h-4 mt-1 shrink-0 accent-[#166534]"
                />
              </label>

              <label className="flex items-start justify-between gap-3 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] cursor-pointer">
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-[#1F2421]">
                    Promoções e novidades
                  </p>
                  <p className="text-[11px] text-[#5C645E] leading-relaxed">
                    Ofertas exclusivas, lançamentos e cupons enviados pela loja.
                  </p>
                  {account.pref_promocoes_em && (
                    <p className="text-[10px] text-[#7A827C]">
                      Registrado em {formatarDataBR(account.pref_promocoes_em)}
                    </p>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={prefPromocoes}
                  onChange={(e) => setPrefPromocoes(e.target.checked)}
                  className="w-4 h-4 mt-1 shrink-0 accent-[#166534]"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={savingPrefs}
              onClick={() => void handleSavePrefs()}
              className="w-full sm:w-auto h-11 px-6 rounded-xl text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 hover:opacity-95"
              style={{ backgroundColor: primaryColor }}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{savingPrefs ? 'Salvando...' : 'Salvar preferências'}</span>
            </button>
          </section>
        )}
      </main>
    </div>
  );
};
