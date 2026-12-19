import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ImagePlus,
  MessageSquareWarning,
  RefreshCw,
  Send,
  X,
  ZoomIn,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  enviarMensagemRevisaoFechamento,
  fetchFechamentoMensagens,
  formatAssinaturaDataHora,
  formatMensagemHoraBR,
  formatPeriodoCurto,
  recalcularReenviarFechamento,
  uploadFechamentoAnexo,
} from '../lib/fechamentosApi';
import { formatBRL } from '../lib/format';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import {
  ComissaoFaixa,
  FechamentoMensagem,
  FechamentoSemanalVendedor,
  UsuarioEquipe,
} from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { useBodyScrollLock } from '../lib/scrollLock';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { ModalShell } from './ui/Modal';

interface FechamentoRevisaoChatModalProps {
  open: boolean;
  fechamento: FechamentoSemanalVendedor | null;
  currentUser: UsuarioEquipe;
  faixas?: ComissaoFaixa[];
  onClose: () => void;
  onUpdated: (updated?: FechamentoSemanalVendedor) => void;
}

export const FechamentoRevisaoChatModal: React.FC<FechamentoRevisaoChatModalProps> = ({
  open,
  fechamento,
  currentUser,
  faixas,
  onClose,
  onUpdated,
}) => {
  const isAdmin = currentUser.perfil === 'admin';
  const [mensagens, setMensagens] = useState<FechamentoMensagem[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [texto, setTexto] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  useBodyScrollLock(Boolean(zoomedImageUrl));
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const listBottomRef = useRef<HTMLDivElement | null>(null);

  const loadMensagens = useCallback(async () => {
    if (!fechamento?.id) return;
    setLoadingMsgs(true);
    setError(null);
    const res = await fetchFechamentoMensagens(fechamento.id);
    setLoadingMsgs(false);
    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }
    setMensagens(res.data || []);
  }, [fechamento?.id]);

  useEffect(() => {
    if (open && fechamento?.id) {
      loadMensagens();
      setTexto('');
      setSelectedFile(null);
      setPreviewUrl(null);
      setZoomedImageUrl(null);
    }
  }, [open, fechamento?.id, loadMensagens]);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(selectedFile);
    setPreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [selectedFile]);

  useEffect(() => {
    if (open && mensagens.length > 0) {
      setTimeout(() => {
        listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 60);
    }
  }, [open, mensagens.length]);

  if (!fechamento) return null;

  const periodo = formatPeriodoCurto(fechamento.semana_inicio, fechamento.semana_fim);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!texto.trim() && !selectedFile) {
      toast.error('Descreva o motivo da revisão ou anexe um print.');
      return;
    }

    setSending(true);
    setError(null);

    let anexoUrl: string | null = null;
    if (selectedFile) {
      const uploadRes = await uploadFechamentoAnexo(selectedFile, fechamento.id);
      if (!uploadRes.ok || !uploadRes.data) {
        setSending(false);
        if (uploadRes.error) setError(uploadRes.error);
        return;
      }
      anexoUrl = uploadRes.data.url;
    }

    const res = await enviarMensagemRevisaoFechamento({
      fechamentoId: fechamento.id,
      currentUser,
      mensagem: texto,
      anexoUrl,
      marcarRevisaoSolicitada: !isAdmin,
    });

    setSending(false);

    if (!res.ok || !res.data) {
      if (res.error) setError(res.error);
      return;
    }

    setMensagens((prev) => [...prev, res.data!]);
    setTexto('');
    setSelectedFile(null);

    if (!isAdmin) {
      toast.success('Solicitação de revisão enviada ao administrador!');
      onUpdated({
        ...fechamento,
        status: 'revisao_solicitada',
        notificado_admin: false,
      });
    } else {
      toast.success('Resposta enviada ao vendedor!');
      onUpdated();
    }
  };

  const handleRecalculate = async () => {
    if (!isAdmin) return;
    setRecalculating(true);
    setError(null);
    const res = await recalcularReenviarFechamento({
      fechamento,
      currentUser,
      faixas,
    });
    setRecalculating(false);

    if (!res.ok || !res.data) {
      if (res.error) setError(res.error);
      return;
    }

    toast.success('Totais atualizados e reenviados para conferência do vendedor!');
    await loadMensagens();
    onUpdated(res.data);
  };

  const statusTone =
    fechamento.status === 'aprovado'
      ? 'success'
      : fechamento.status === 'revisao_solicitada'
        ? 'warning'
        : 'purple';

  const statusLabel =
    fechamento.status === 'aprovado'
      ? 'Validado'
      : fechamento.status === 'revisao_solicitada'
        ? 'Revisão Solicitada'
        : 'Aguardando Conferência';

  return (
    <>
      <ModalShell
        open={open}
        onClose={() => !sending && !recalculating && onClose()}
        title={`Revisão de Fechamento · ${fechamento.vendedor_nome}`}
        subtitle={`Período ${periodo} · ${fechamento.qtd_pedidos} pedidos · ${formatBRL(
          fechamento.valor_comissao
        )} comissão`}
        icon={<MessageSquareWarning className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="lg"
      >
        <div className="p-3 sm:p-4 space-y-3 flex flex-col">
          <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

          {/* Summary Strip */}
          <div className="p-2.5 rounded-xl bg-surface-2 border border-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Badge tone={statusTone}>{statusLabel}</Badge>
              <span className="font-mono-num text-ink font-semibold">
                {fechamento.qtd_pedidos} ped · {fechamento.qtd_mercadorias} merc ·{' '}
                {formatBRL(fechamento.valor_total_cobrado)}
              </span>
            </div>

            {isAdmin && (
              <Button
                type="button"
                size="sm"
                variant="gradient"
                loading={recalculating}
                onClick={handleRecalculate}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                className="h-7 px-2.5 text-[11px] rounded-lg"
              >
                {recalculating ? 'Atualizando...' : 'Atualizar Totais'}
              </Button>
            )}
          </div>

          {fechamento.status === 'aprovado' && fechamento.assinado_por_nome && (
            <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                ✔ Validado por {fechamento.assinado_por_nome} em{' '}
                {formatAssinaturaDataHora(fechamento.assinado_em)}
              </span>
            </div>
          )}

          {/* Conversation Messages */}
          <div className="rounded-xl border border-border bg-surface-2/50 p-2.5 max-h-[320px] min-h-[160px] overflow-y-auto space-y-2.5">
            {loadingMsgs ? (
              <p className="text-xs text-muted text-center py-8">
                Carregando conversa...
              </p>
            ) : mensagens.length === 0 ? (
              <div className="text-center py-6 space-y-1">
                <AlertTriangle className="w-5 h-5 text-amber-500 mx-auto" />
                <p className="text-xs font-semibold text-ink">
                  Nenhuma mensagem registrada ainda
                </p>
                <p className="text-[11px] text-muted max-w-xs mx-auto">
                  {isAdmin
                    ? 'Responda por aqui ou corrija os pedidos e clique em "Atualizar Totais".'
                    : 'Explique o que encontrou de diferente e anexe um print se precisar.'}
                </p>
              </div>
            ) : (
              mensagens.map((msg) => {
                const isOwn =
                  (msg.autor_id && msg.autor_id === currentUser.id) ||
                  msg.autor_perfil === currentUser.perfil;
                const isAdminAuthor = msg.autor_perfil === 'admin';

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs border space-y-1.5 ${
                        isOwn
                          ? 'bg-primary-soft/75 border-primary/25 text-ink'
                          : isAdminAuthor
                            ? 'bg-surface border-border text-ink'
                            : 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/60 text-ink'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
                        <span className="font-bold text-ink">
                          {msg.autor_nome}
                          {isAdminAuthor ? ' (Admin)' : ''}
                        </span>
                        <span className="font-mono-num">
                          {formatMensagemHoraBR(msg.created_at)}
                        </span>
                      </div>

                      {msg.mensagem && (
                        <p className="whitespace-pre-wrap leading-relaxed text-ink">
                          {msg.mensagem}
                        </p>
                      )}

                      {msg.anexo_url && (
                        <button
                          type="button"
                          onClick={() => setZoomedImageUrl(msg.anexo_url)}
                          className="group relative block rounded-lg overflow-hidden border border-border bg-surface cursor-pointer"
                        >
                          <img
                            src={msg.anexo_url}
                            alt="Print anexado"
                            className="max-h-44 w-auto object-contain rounded-lg"
                          />
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-semibold inline-flex items-center gap-1 opacity-90 group-hover:opacity-100">
                            <ZoomIn className="w-3 h-3" />
                            Ampliar
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={listBottomRef} />
          </div>

          {/* Reply / New Revision Message Form */}
          <form onSubmit={handleSend} className="space-y-2 pt-1 border-t border-border">
            {previewUrl && (
              <div className="relative inline-flex items-center gap-2 p-1.5 rounded-xl bg-surface-2 border border-border">
                <img
                  src={previewUrl}
                  alt="Pré-visualização do print"
                  className="h-14 w-14 object-cover rounded-lg border border-border"
                />
                <div className="min-w-0 pr-1">
                  <p className="text-[11px] font-semibold text-ink truncate max-w-[180px]">
                    {selectedFile?.name || 'Imagem selecionada'}
                  </p>
                  <p className="text-[10px] text-muted">Pronta para envio</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  aria-label="Remover print"
                  className="p-1 rounded-lg text-muted hover:text-ink hover:bg-surface cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <textarea
              rows={2}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={
                isAdmin
                  ? 'Responder ao vendedor (ex.: Pedido corrigido, pode conferir novamente)...'
                  : 'Descreva qual pedido ou valor está divergente...'
              }
              className="w-full px-3 py-2 bg-surface-2 border border-border rounded-xl text-base sm:text-xs text-ink outline-none focus:border-primary resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="h-9 px-3 rounded-xl border border-dashed border-primary/50 bg-primary-soft/35 hover:bg-primary-soft/60 text-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                <ImagePlus className="w-4 h-4 shrink-0" />
                <span>{selectedFile ? 'Trocar Print' : 'Anexar Print'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    if (file) setSelectedFile(file);
                    e.target.value = '';
                  }}
                />
              </label>

              <div className="flex items-center gap-2 ml-auto">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={sending}
                  onClick={onClose}
                  className="h-9 px-3 text-xs"
                >
                  Fechar
                </Button>
                <Button
                  type="submit"
                  variant="gradient"
                  loading={sending}
                  leftIcon={<Send className="w-3.5 h-3.5" />}
                  className="h-9 px-4 text-xs"
                >
                  {sending
                    ? 'Enviando...'
                    : isAdmin
                      ? 'Enviar Resposta'
                      : 'Enviar Revisão'}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </ModalShell>

      {/* Full-size Print Preview Lightbox */}
      {zoomedImageUrl && (
        <div
          className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomedImageUrl(null)}
        >
          <button
            type="button"
            onClick={() => setZoomedImageUrl(null)}
            aria-label="Fechar imagem"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={zoomedImageUrl}
            alt="Comprovante ampliado"
            className="max-w-full max-h-[88vh] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
};
