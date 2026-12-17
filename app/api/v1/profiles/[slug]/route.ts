import { handleV1ProfileBySlug, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  ctx: { params: Promise<{ slug: string }> }
): Promise<Response> {
  const { slug } = await ctx.params;
  return v1JsonResponse(await handleV1ProfileBySlug(slug, new URL(req.url)));
}
