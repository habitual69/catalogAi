import {
  isGeminiInteractionsUrl,
  isGeminiNativeV1BetaUrl,
} from '@/lib/ai/llm';
import { AI_PROVIDERS, type AiProviderId, type AiModelOption } from '@/lib/ai/providers';
import { providerRequestHeaders } from '@/lib/ai/requestHeaders';
import {
  loadAiSettings,
  normalizeBaseUrl,
  storedApiKey,
  storedProviderConfig,
} from '@/lib/ai/settings';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

interface RawModel {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown } | null;
  context_length?: unknown;
  contextLength?: unknown;
}

function isNonChatModel(id: string, model: RawModel): boolean {
  if (typeof model.type === 'string' && /embed|decision/i.test(model.type)) return true;
  return /embedding/i.test(id) || /-decision$/i.test(id) || /^jev-/i.test(id);
}

function isFreeModel(model: RawModel): boolean {
  if (typeof model.id === 'string' && /:free$/i.test(model.id.trim())) return true;
  if (model.pricing && typeof model.pricing === 'object') {
    const prompt = Number(model.pricing.prompt);
    const completion = Number(model.pricing.completion);
    if (Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0) {
      return true;
    }
  }
  return false;
}

function extractRawList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const record = payload as { data?: unknown; models?: unknown };
    if (Array.isArray(record.data)) return record.data;
    if (Array.isArray(record.models)) return record.models;
    if (record.models && typeof record.models === 'object') {
      return Object.entries(record.models as Record<string, unknown>).map(([id, meta]) =>
        meta && typeof meta === 'object' ? { id, ...(meta as Record<string, unknown>) } : { id }
      );
    }
  }
  return [];
}

/**
 * Fetch the provider's available models from its OpenAI-compatible `/models`
 * endpoint. Uses the API key from the request when present; otherwise falls
 * back to the saved/env key only when provider + base URL match the current
 * server settings (so a key is never sent to a different provider).
 */
export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return error('Request body must be valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return error('Request body must be a JSON object.');
  }

  const input = body as Record<string, unknown>;
  if (typeof input.provider !== 'string' || !Object.hasOwn(AI_PROVIDERS, input.provider)) {
    return error('Unknown AI provider.');
  }
  const provider = input.provider as AiProviderId;
  const preset = AI_PROVIDERS[provider];

  if (typeof input.baseUrl !== 'string') return error('Base URL must be a string.');
  const baseUrl = normalizeBaseUrl(input.baseUrl) || preset.baseUrl;
  if (!baseUrl) return error('Base URL is required.');
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return error('Base URL must start with http:// or https://.');
    }
  } catch {
    return error('Base URL is not a valid URL.');
  }

  let apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length > 500) return error('API key is too long.');

  if (!apiKey && input.clearApiKey !== true) {
    const savedProfile = storedProviderConfig(provider);
    const savedKey = storedApiKey(provider);
    const expectedBase = normalizeBaseUrl(savedProfile?.baseUrl || preset.baseUrl);
    if (savedKey && (!expectedBase || expectedBase === baseUrl)) {
      apiKey = savedKey;
    } else {
      const current = loadAiSettings();
      if (
        current.apiKey &&
        current.provider === provider &&
        normalizeBaseUrl(current.baseUrl) === baseUrl
      ) {
        apiKey = current.apiKey;
      }
    }
  }

  if (preset.requiresKey && !apiKey) {
    return error(`Add a ${preset.name} API key to list the available models.`);
  }

  const geminiNative = isGeminiInteractionsUrl(baseUrl) || isGeminiNativeV1BetaUrl(baseUrl);
  const usesPresetEndpoint =
    Boolean(preset.baseUrl) &&
    Boolean(preset.modelsUrl) &&
    normalizeBaseUrl(preset.baseUrl) === baseUrl;
  let modelsEndpoint = geminiNative
    ? 'https://generativelanguage.googleapis.com/v1beta/models'
    : usesPresetEndpoint
      ? preset.modelsUrl!
      : `${baseUrl}/models`;

  let res: Response;
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...providerRequestHeaders(provider),
    };
    if (geminiNative && apiKey && !apiKey.startsWith('ya29.')) {
      modelsEndpoint = `${modelsEndpoint}?key=${encodeURIComponent(apiKey)}`;
    } else if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    res = await fetch(modelsEndpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    const err = e as { name?: string };
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return error('The provider did not return its model list within 15 seconds.', 502);
    }
    return error(`Could not reach ${baseUrl} to list models. Check the base URL and that the provider is running.`, 502);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const text = await res.text();
      const parsed = JSON.parse(text) as { error?: { message?: string } | string };
      detail = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? '';
    } catch {
      // Non-JSON error body - the status code is enough.
    }
    const suffix = detail ? `: ${detail.slice(0, 160)}` : '';
    return error(`Provider responded with HTTP ${res.status}${suffix}`, 502);
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    return error('Provider returned an invalid model list.', 502);
  }

  const models: AiModelOption[] = [];
  const seen = new Set<string>();
  for (const raw of extractRawList(payload)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as RawModel;
    const id =
      typeof item.id === 'string'
        ? item.id.trim()
        : typeof item.name === 'string'
          ? item.name.trim()
          : '';
    if (!id || seen.has(id)) continue;
    if (provider === 'opencode-go' && isNonChatModel(id, item)) continue;
    if (
      geminiNative &&
      /embedding|imagen|veo|aqa|bison|gecko|tts|robotics/i.test(id)
    ) {
      continue;
    }
    seen.add(id);
    const ctxRaw = item.context_length ?? item.contextLength;
    const ctx = Number(ctxRaw);
    models.push({
      id,
      free: isFreeModel(item),
      contextLength: Number.isFinite(ctx) && ctx > 0 ? Math.floor(ctx) : undefined,
    });
  }

  // OpenRouter: free variants first, then paid. Everything else: alphabetical.
  models.sort((a, b) => {
    if (provider === 'openrouter' && a.free !== b.free) return a.free ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  return json({ models, provider, baseUrl });
}
