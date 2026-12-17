import { subscribeLiveEvents } from '@/lib/realtime';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const encoder = new TextEncoder();
  let cleanup: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let pendingTimer: ReturnType<typeof setTimeout> | undefined;
      let lastTopic = 'ready';

      const push = (topic: string) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: update\ndata: ${JSON.stringify({ topic, ts: Date.now() })}\n\n`)
          );
        } catch {
          // Closed by client.
        }
      };

      push('ready');

      const unsubscribe = subscribeLiveEvents((event) => {
        if (
          event.topic === 'classifications' ||
          event.topic === 'profiles' ||
          event.topic === 'ai'
        ) {
          lastTopic = event.topic;
          if (pendingTimer) return;
          pendingTimer = setTimeout(() => {
            pendingTimer = undefined;
            push(lastTopic);
          }, 200);
        }
      });

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          // Closed.
        }
      }, 20000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        if (pendingTimer) clearTimeout(pendingTimer);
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
