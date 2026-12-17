import { authMode, isAuthenticated } from '@/lib/dashboard-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const mode = authMode();
  const authenticated = mode !== 'setup' && isAuthenticated(req);
  return new Response(JSON.stringify({ authenticated, mode, needsSetup: mode === 'setup' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
