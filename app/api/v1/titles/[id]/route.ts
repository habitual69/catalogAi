import { handleV1TitleById, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await ctx.params;
  return v1JsonResponse(await handleV1TitleById(id, new URL(req.url)));
}
