import { refreshPoolsAndInvokeAi } from '@/lib/ai/reclassify';
import { isAuthenticated } from '@/lib/dashboard-auth';
import { buildDashboardOverview } from '@/lib/dashboard-overview';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

/**
 * Trigger background AI classification and refresh streaming catalog pools
 * (`ttlMs: 0`) so newly trending releases are added and organized in the
 * background without blocking the dashboard UI.
 */
export async function POST(req: Request): Promise<Response> {
  if (!isAuthenticated(req)) {
    return json({ error: 'Sign in to run a refresh or invoke AI.' }, 401);
  }

  let refreshCatalogs = true;
  let forceReclassify = false;
  try {
    const raw = await req.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as {
        refreshCatalogs?: unknown;
        forceReclassify?: unknown;
      };
      if (typeof parsed.refreshCatalogs === 'boolean') {
        refreshCatalogs = parsed.refreshCatalogs;
      }
      if (typeof parsed.forceReclassify === 'boolean') {
        forceReclassify = parsed.forceReclassify;
      }
    }
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }

  const result = await refreshPoolsAndInvokeAi({
    refreshCatalogs,
    forceReclassify,
  });

  return json({
    ok: true,
    ...result,
    overview: buildDashboardOverview(),
  });
}
