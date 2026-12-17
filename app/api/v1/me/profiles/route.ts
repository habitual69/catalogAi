import { handleV1MeProfilesList, handleV1MeProfileSave, v1JsonResponse } from '@/lib/v1-api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  return v1JsonResponse(await handleV1MeProfilesList(new URL(req.url)));
}

export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return v1JsonResponse({ status: 400, body: { error: 'Request body must be valid JSON.' } });
  }
  return v1JsonResponse(handleV1MeProfileSave(body));
}
