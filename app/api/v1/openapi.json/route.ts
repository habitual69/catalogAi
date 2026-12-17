import { buildLocalOpenApiSpec, originFromRequest, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  return v1JsonResponse({ status: 200, body: buildLocalOpenApiSpec(originFromRequest(req)) });
}
