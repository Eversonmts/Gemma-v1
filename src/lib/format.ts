export function formatBRL(value: number | null | undefined): string {
  const num = Number(value) || 0;
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
  });
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  // Handle YYYY-MM-DD safely in local timezone
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('pt-BR');
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getPeriodRange(period: 'hoje' | 'semana' | 'mes'): { start: string; end: string } {
  const now = new Date();
  const toISO = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const end = toISO(now);

  if (period === 'hoje') {
    return { start: end, end };
  }

  if (period === 'semana') {
    const d = new Date(now);
    const dayOfWeek = d.getDay(); // 0 = Sun, 1 = Mon...
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    d.setDate(d.getDate() - diffToMonday);
    return { start: toISO(d), end };
  }

  // 'mes'
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: toISO(firstOfMonth), end };
}

export function cleanPhoneDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export function buildWhatsAppUrl(phone: string | null | undefined, message?: string): string | null {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return null;
  const full = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${full}${query}`;
}

export function buildMapsUrl(endereco?: string | null, bairro?: string | null): string | null {
  const parts = [endereco, bairro].filter(Boolean).join(', ').trim();
  if (!parts) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(parts)}`;
}
