import { isAiActive, loadAiSettings } from '@/lib/ai/settings';
import { dbStats } from '@/lib/db';

export const dynamic = 'force-dynamic';

const START_TIME = Date.now();

export async function GET(): Promise<Response> {
  const settings = loadAiSettings();
  const stats = dbStats();
  return new Response(
    JSON.stringify({
      ok: true,
      status: 'healthy',
      version: process.env.npm_package_version ?? '2.0.0',
      uptimeSec: Math.floor((Date.now() - START_TIME) / 1000),
      aiActive: isAiActive(settings),
      db: {
        engine: 'sqlite',
        ...stats,
      },
    }),
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
      },
    }
  );
}
