/**
 * Public URL resolution for reverse proxies (Nginx, Caddy, Traefik) and
 * Cloudflare Tunnels (`cloudflared`), plus runtime `PUBLIC_APP_URL` overrides.
 */

export function normalizePublicUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid URL.
  }
  return '';
}

function firstHeaderValue(headers: Headers, name: string): string {
  const raw = headers.get(name);
  if (!raw) return '';
  return raw.split(',')[0].trim();
}

function cfVisitorScheme(headers: Headers): string {
  const raw = headers.get('cf-visitor');
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as { scheme?: unknown };
    return parsed.scheme === 'https' || parsed.scheme === 'http' ? parsed.scheme : '';
  } catch {
    return '';
  }
}

/**
 * Resolve the external origin seen by Stremio / browsers.
 * Precedence: PUBLIC_APP_URL -> NEXT_PUBLIC_APP_URL -> proxy/Cloudflare headers -> request URL.
 */
export function resolvePublicOrigin(req: Request): string {
  const envOrigin =
    normalizePublicUrl(process.env.PUBLIC_APP_URL) ||
    normalizePublicUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (envOrigin) return envOrigin;

  const fallback = new URL(req.url);
  const forwardedHost = firstHeaderValue(req.headers, 'x-forwarded-host');
  const host = forwardedHost || firstHeaderValue(req.headers, 'host');
  if (!host) return fallback.origin;

  const forwardedProto = firstHeaderValue(req.headers, 'x-forwarded-proto').toLowerCase();
  const cfScheme = cfVisitorScheme(req.headers);
  const proto =
    cfScheme ||
    (forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : fallback.protocol.replace(':', ''));

  const candidate = normalizePublicUrl(`${proto}://${host}`);
  return candidate || fallback.origin;
}
