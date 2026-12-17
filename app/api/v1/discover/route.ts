import { handleV1Discover, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  return v1JsonResponse(await handleV1Discover(new URL(req.url)));
}
