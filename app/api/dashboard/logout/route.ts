import { clearSessionCookie } from '@/lib/dashboard-auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Set-Cookie': clearSessionCookie(req),
    },
  });
}
