import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Image as ImageIcon, Loader2, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  autoCropImageToSpec,
  PARTNER_MEDIA_SPECS,
  uploadPartnerMediaToStorage,
  type CroppedImageResult,
  type PartnerMediaKind,
} from '../../lib/partnerImageUpload';

interface AutoCropImageUploaderProps {
  parceiroId: string;
  kind: PartnerMediaKind;
  produtoId?: string | null;
  value: string;
  label?: string;
  allowManualUrl?: boolean;
  onChangeUrl: (nextUrl: string) => void;
  /** Chamado opcionalmente após upload real bem-sucedido no Supabase Storage */
  onUploadedPublicUrl?: (publicUrl: string) => Promise<void> | void;
}

export const AutoCropImageUploader: React.FC<AutoCropImageUploaderProps> = ({
  parceiroId,
  kind,
  produtoId,
  value,
  label,
  allowManualUrl = true,
  onChangeUrl,
  onUploadedPublicUrl,
}) => {
  const spec = PARTNER_MEDIA_SPECS[kind];
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingCrop, setPendingCrop] = useState<CroppedImageResult | null>(null);
  const [processing, setProcessing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const previewClass =
    kind === 'capa'
      ? 'w-full h-24 sm:h-28 rounded-xl'
      : kind === 'favicon'
        ? 'w-14 h-14 rounded-xl'
        : 'w-20 h-20 rounded-xl';

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setUploadError(null);
    setProcessing(true);
    try {
      const cropped = await autoCropImageToSpec(file, kind);
      setPendingCrop(cropped);
      toast.success(`Imagem auto-enquadrada para ${spec.ratioText}. Confira o preview e confirme.`);
    } catch (err: any) {
      const msg = err?.message || 'Erro ao processar imagem.';
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmUpload = async () => {
    if (!pendingCrop) return;
    setUploadError(null);
    setUploading(true);
    try {
      const res = await uploadPartnerMediaToStorage({
        parceiroId,
        kind,
        cropped: pendingCrop,
        produtoId,
      });

      if (!res.ok || !res.publicUrl) {
        const msg = res.error || 'Falha ao enviar imagem ao Supabase Storage.';
        setUploadError(msg);
        toast.error(msg);
        return;
      }

      onChangeUrl(res.publicUrl);
      if (onUploadedPublicUrl) {
        await onUploadedPublicUrl(res.publicUrl);
      }
      setPendingCrop(null);
      toast.success(`${spec.label} salva no Storage!`);
    } catch (err: any) {
      const msg = err?.message || 'Erro inesperado no upload.';
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const displaySrc = pendingCrop?.previewDataUrl || value || '';

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-xs font-bold text-[#334155]">
          {label || spec.label}
        </label>
        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[#475569] text-[10px] font-bold tabular-nums">
          Auto-enquadre {spec.ratioText}
        </span>
      </div>

      <div
        className={`flex ${kind === 'capa' ? 'flex-col' : 'flex-row items-center'} gap-3`}
      >
        <div
          className={`${previewClass} border border-[#DCE2EC] bg-[#F8FAFC] overflow-hidden flex items-center justify-center shrink-0 relative`}
        >
          {displaySrc ? (
            <img
              src={displaySrc}
              alt={label || spec.label}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-[#94A3B8] p-2 text-center">
              <ImageIcon className="w-5 h-5" />
              <span className="text-[10px] font-semibold mt-0.5">{spec.ratioText}</span>
            </div>
          )}
          {pendingCrop && (
            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-amber-400 text-[#0F172A] text-[9px] font-extrabold shadow-xs">
              Preview
            </span>
          )}
        </div>

        <div className="flex-1 w-full space-y-2 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleFileSelect(e)}
            />
            <button
              type="button"
              disabled={processing || uploading}
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {processing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-[#0052FF]" />
              )}
              <span>{processing ? 'Enquadrando...' : 'Enviar arquivo'}</span>
            </button>

            {pendingCrop && (
              <>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleConfirmUpload()}
                  className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {uploading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>{uploading ? 'Enviando...' : 'Confirmar upload'}</span>
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setPendingCrop(null)}
                  className="h-9 px-2.5 rounded-xl border border-[#DCE2EC] bg-white text-xs font-bold text-[#64748B] hover:text-rose-600 cursor-pointer"
                  aria-label="Cancelar preview"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {allowManualUrl && (
            <input
              type="text"
              value={value}
              onChange={(e) => {
                setPendingCrop(null);
                setUploadError(null);
                onChangeUrl(e.target.value);
              }}
              placeholder="Ou cole a URL da imagem (https://...)"
              className="w-full h-9 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs focus:outline-none focus:border-[#0052FF]"
            />
          )}
        </div>
      </div>

      {uploadError && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-800 flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
          <span>{uploadError}</span>
        </div>
      )}
    </div>
  );
};
