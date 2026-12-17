import { isAuthenticated } from '@/lib/dashboard-auth';
import { buildDashboardOverview } from '@/lib/dashboard-overview';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

export async function GET(req: Request): Promise<Response> {
  if (!isAuthenticated(req)) {
    return json({ error: 'Sign in to view the dashboard.' }, 401);
  }

  return json(buildDashboardOverview());
}
