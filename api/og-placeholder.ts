function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHexColor(raw: string | undefined, fallback: string): string {
  const val = String(raw || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val)) return val;
  return fallback;
}

function buildMonogram(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && w !== '-' && w !== '•' && w !== '·');
  const letters = parts
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
  return letters || 'LJ';
}

export default function handler(req: any, res: any) {
  const url = new URL(req.url || '/api/og-placeholder.svg', 'http://localhost');
  const rawTitle = (url.searchParams.get('title') || 'Loja Virtual').trim().slice(0, 72);
  const rawSubtitle = (url.searchParams.get('subtitle') || 'Catálogo online')
    .trim()
    .slice(0, 120);
  const color = sanitizeHexColor(url.searchParams.get('color') || undefined, '#1F513F');

  const safeTitle = escapeXml(rawTitle);
  const safeSubtitle = escapeXml(rawSubtitle);
  const safeMonogram = escapeXml(buildMonogram(rawTitle));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${safeTitle}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${color}" />
      <stop offset="100%" stop-color="#111827" />
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)" />
  <circle cx="1060" cy="120" r="220" fill="#ffffff" fill-opacity="0.06" />
  <circle cx="140" cy="540" r="180" fill="#ffffff" fill-opacity="0.05" />
  <rect x="88" y="88" width="1024" height="454" rx="36" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.16" stroke-width="2" />
  <rect x="140" y="162" width="112" height="112" rx="28" fill="#ffffff" />
  <text x="196" y="234" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="44" font-weight="800" fill="${color}">${safeMonogram}</text>
  <text x="140" y="366" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="56" font-weight="800" fill="#ffffff">${safeTitle}</text>
  <text x="140" y="424" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="28" font-weight="500" fill="#e5e7eb">${safeSubtitle}</text>
</svg>`;

  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  res.status(200).send(svg);
}
