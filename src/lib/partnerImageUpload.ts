import { supabase } from './supabase';

export type PartnerMediaKind = 'capa' | 'logo' | 'favicon' | 'produto';

export const PARTNER_MEDIA_SPECS: Record<
  PartnerMediaKind,
  { width: number; height: number; label: string; ratioText: string; quality: number }
> = {
  capa: {
    width: 1200,
    height: 400,
    label: 'Capa (Banner)',
    ratioText: '1200×400 (3:1)',
    quality: 0.86,
  },
  logo: {
    width: 512,
    height: 512,
    label: 'Logomarca',
    ratioText: '512×512 (1:1)',
    quality: 0.9,
  },
  favicon: {
    width: 128,
    height: 128,
    label: 'Barra de navegação / Favicon',
    ratioText: '128×128 (1:1)',
    quality: 0.9,
  },
  produto: {
    width: 800,
    height: 800,
    label: 'Foto / Estampa do Produto',
    ratioText: '800×800 (1:1)',
    quality: 0.86,
  },
};

export interface CroppedImageResult {
  blob: Blob;
  previewDataUrl: string;
  contentType: string;
  extension: 'webp' | 'jpg';
  width: number;
  height: number;
}

/**
 * Redimensiona e faz recorte centralizado (object-fit: cover) via Canvas
 * sem distorcer a imagem original, otimizando para WebP (ou JPEG como fallback).
 */
export async function autoCropImageToSpec(
  file: File,
  kind: PartnerMediaKind
): Promise<CroppedImageResult> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Selecione um arquivo de imagem válido (PNG, JPG, WebP).');
  }
  const spec = PARTNER_MEDIA_SPECS[kind];

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
      el.src = objectUrl;
    });

    const targetW = spec.width;
    const targetH = spec.height;
    const targetRatio = targetW / targetH;
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('Dimensões inválidas na imagem selecionada.');
    }
    const srcRatio = srcW / srcH;

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;

    if (srcRatio > targetRatio) {
      // Imagem mais larga que o alvo: corta laterais centralmente
      sw = srcH * targetRatio;
      sx = (srcW - sw) / 2;
    } else if (srcRatio < targetRatio) {
      // Imagem mais alta que o alvo: corta topo/base centralmente
      sh = srcW / targetRatio;
      sy = (srcH - sh) / 2;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Seu navegador não suporta processamento Canvas de imagem.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Fundo branco para PNGs transparentes em capa/produto
    if (kind === 'capa' || kind === 'produto') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

    // Tenta WebP primeiro, cai para JPEG se não suportado
    let blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', spec.quality)
    );
    let contentType = 'image/webp';
    let extension: 'webp' | 'jpg' = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', spec.quality)
      );
      contentType = 'image/jpeg';
      extension = 'jpg';
    }

    if (!blob) {
      throw new Error('Falha ao converter a imagem enquadrada.');
    }

    const previewDataUrl = canvas.toDataURL(contentType, spec.quality);

    return {
      blob,
      previewDataUrl,
      contentType,
      extension,
      width: targetW,
      height: targetH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface StorageUploadResult {
  ok: boolean;
  publicUrl?: string;
  path?: string;
  bucket?: string;
  error?: string;
}

const STORAGE_CANDIDATE_BUCKETS = [
  'loja-virtual',
  'produtos',
  'parceiros',
  'fechamentos-anexos',
  'comprovantes-comissao',
];

/**
 * Faz upload REAL no Supabase Storage em caminho estritamente isolado por parceiro_id:
 * - parceiros/${parceiroId}/logo-...
 * - parceiros/${parceiroId}/capa-...
 * - parceiros/${parceiroId}/favicon-...
 * - parceiros/${parceiroId}/produtos/${produtoId}-...
 */
export async function uploadPartnerMediaToStorage(params: {
  parceiroId: string;
  kind: PartnerMediaKind;
  cropped: CroppedImageResult;
  produtoId?: string | null;
}): Promise<StorageUploadResult> {
  const cleanPartnerId = String(params.parceiroId || '').trim();
  if (!cleanPartnerId) {
    return { ok: false, error: 'parceiro_id inválido para upload.' };
  }

  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 7);
  const ext = params.cropped.extension;

  const path =
    params.kind === 'produto'
      ? `parceiros/${cleanPartnerId}/produtos/${String(params.produtoId || 'novo').trim()}-${ts}-${rand}.${ext}`
      : `parceiros/${cleanPartnerId}/${params.kind}-${ts}-${rand}.${ext}`;

  const errors: string[] = [];

  for (const bucket of STORAGE_CANDIDATE_BUCKETS) {
    try {
      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(path, params.cropped.blob, {
          cacheControl: '3600',
          contentType: params.cropped.contentType,
          upsert: true,
        });

      if (uploadError) {
        errors.push(`${bucket}: ${uploadError.message}`);
        continue;
      }

      const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(path);
      if (pubData?.publicUrl) {
        return {
          ok: true,
          publicUrl: pubData.publicUrl,
          path,
          bucket,
        };
      }
      errors.push(`${bucket}: publicUrl não retornada.`);
    } catch (err: any) {
      errors.push(`${bucket}: ${err?.message || String(err)}`);
    }
  }

  return {
    ok: false,
    error: `Falha ao enviar imagem para o Supabase Storage (${errors[0] || 'nenhum bucket gravável encontrado'}). Verifique as políticas de Storage.`,
  };
}
