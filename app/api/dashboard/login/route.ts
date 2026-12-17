import { authMode, createSessionToken, sessionCookie, verifyPassword } from '@/lib/dashboard-auth';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extra } });
}

export async function POST(req: Request): Promise<Response> {
  const mode = authMode();
  if (mode === 'setup') {
    return json({ error: 'Create a dashboard password first.' }, 409);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  const password = (body as { password?: unknown } | null)?.password;
  if (typeof password !== 'string' || !password) {
    return json({ error: 'Password is required.' }, 400);
  }

  if (!verifyPassword(password)) {
    return json({ error: 'Incorrect password.' }, 401);
  }

  const token = createSessionToken();
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, token) });
}
