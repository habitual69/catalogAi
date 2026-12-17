import { authMode, createSessionToken, createStoredAuth, sessionCookie } from '@/lib/dashboard-auth';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
}

export async function POST(req: Request): Promise<Response> {
  const mode = authMode();
  if (mode === 'env') {
    return json({ error: 'The dashboard password is managed by DASHBOARD_PASSWORD.' }, 409);
  }
  if (mode === 'stored') {
    return json({ error: 'A dashboard password is already set. Sign in instead.' }, 409);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  const password = (body as { password?: unknown } | null)?.password;
  if (typeof password !== 'string') return json({ error: 'Password is required.' }, 400);
  if (password.length < 6) return json({ error: 'Use a password of at least 6 characters.' }, 400);
  if (password.length > 200) return json({ error: 'Password is too long.' }, 400);

  try {
    createStoredAuth(password);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Could not create dashboard password.' }, 409);
  }
  const token = createSessionToken();
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, token) });
}
