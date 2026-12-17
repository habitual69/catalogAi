import { handleV1MeProfileDelete, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await ctx.params;
  return v1JsonResponse(handleV1MeProfileDelete(id));
}
