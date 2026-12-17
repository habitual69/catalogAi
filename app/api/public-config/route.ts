import { normalizePublicUrl, resolvePublicOrigin } from '@/lib/public-url';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const envUrl =
    normalizePublicUrl(process.env.PUBLIC_APP_URL) ||
    normalizePublicUrl(process.env.NEXT_PUBLIC_APP_URL);
  const detectedOrigin = resolvePublicOrigin(req);

  return new Response(
    JSON.stringify({
      publicUrl: envUrl || detectedOrigin,
      detectedOrigin,
      envConfigured: Boolean(envUrl),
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
