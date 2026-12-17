import { isAuthenticated } from '@/lib/dashboard-auth';
import { buildDashboardOverview } from '@/lib/dashboard-overview';
import { subscribeLiveEvents } from '@/lib/realtime';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  if (!isAuthenticated(req)) {
    return new Response(JSON.stringify({ error: 'Sign in to view the dashboard.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let pendingTimer: ReturnType<typeof setTimeout> | undefined;
      let lastSignature = '';

      const buildSignature = (overview: ReturnType<typeof buildDashboardOverview>) =>
        [
          overview.classifications.llm,
          overview.classifications.classifier,
          overview.worker.queued,
          overview.worker.running ? 1 : 0,
          overview.worker.pendingRetry,
          overview.aiPolicy?.overloadLevel ?? 0,
          overview.aiPolicy?.cooldownUntil ?? 0,
          overview.totals.llmCalls,
          overview.totals.catalogRequests,
          overview.refreshingPools ? 1 : 0,
        ].join(':');

      const snapshotAndSend = () => {
        if (closed) return;
        try {
          const overview = buildDashboardOverview();
          lastSignature = buildSignature(overview);
          const payload = JSON.stringify(overview);
          controller.enqueue(encoder.encode(`event: overview\ndata: ${payload}\n\n`));
        } catch {
          // Stream closed by client.
        }
      };

      const scheduleSend = () => {
        if (closed || pendingTimer) return;
        pendingTimer = setTimeout(() => {
          pendingTimer = undefined;
          snapshotAndSend();
        }, 80);
      };

      snapshotAndSend();

      const unsubscribe = subscribeLiveEvents((event) => {
        if (
          event.topic === 'overview' ||
          event.topic === 'classifications' ||
          event.topic === 'ai'
        ) {
          scheduleSend();
        }
      });

      // Fallback change detector inside SSE so cross-bundle or disk updates still
      // push in real time even when an event listener sits in another route module.
      const watcher = setInterval(() => {
        if (closed) return;
        try {
          const overview = buildDashboardOverview();
          const sig = buildSignature(overview);
          if (sig !== lastSignature) {
            lastSignature = sig;
            controller.enqueue(encoder.encode(`event: overview\ndata: ${JSON.stringify(overview)}\n\n`));
          }
        } catch {
          // Ignore transient read error.
        }
      }, 2000);

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          // Stream closed.
        }
      }, 15000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        if (pendingTimer) clearTimeout(pendingTimer);
        clearInterval(watcher);
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };

      req.signal.addEventListener('abort', () => cleanup?.());
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
