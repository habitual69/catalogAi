import {
  isGeminiInteractionsUrl,
  isGeminiNativeV1BetaUrl,
} from '@/lib/ai/llm';
import { AI_PROVIDERS } from '@/lib/ai/providers';
import { providerRequestHeaders } from '@/lib/ai/requestHeaders';
import { effectiveApiKey, loadAiSettings } from '@/lib/ai/settings';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

/** Send a tiny chat completion to verify the saved provider settings. */
export async function POST(): Promise<Response> {
  const settings = loadAiSettings();
  const preset = AI_PROVIDERS[settings.provider];

  if (!settings.enabled) {
    return json({ ok: false, error: 'AI is turned off. Enable it and save to test the connection.' });
  }

  const apiKey = effectiveApiKey(settings);
  if (preset.requiresKey && !apiKey) {
    return json({ ok: false, error: `Add a ${preset.name} API key and save before testing.` });
  }

  const started = Date.now();
  try {
    const geminiInteractions = isGeminiInteractionsUrl(settings.baseUrl);
    const geminiNative = isGeminiNativeV1BetaUrl(settings.baseUrl);
    const cleanModel = settings.model.replace(/^models\//, '');
    const fullGeminiModel = settings.model.startsWith('models/')
      ? settings.model
      : `models/${settings.model}`;

    const endpoint = geminiInteractions
      ? `${settings.baseUrl}?key=${encodeURIComponent(apiKey)}`
      : geminiNative
        ? `${settings.baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `${settings.baseUrl}/chat/completions`;

    const body = geminiInteractions
      ? {
          model: fullGeminiModel,
          input: 'Reply with the single word OK.',
          generation_config: {
            max_output_tokens: 16,
            thinking_level: 'low',
          },
        }
      : geminiNative
        ? {
            contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }],
            generationConfig: { maxOutputTokens: 8, temperature: 0 },
          }
        : {
            model: settings.model,
            messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
            max_tokens: 8,
            temperature: 0,
            stream: false,
          };

    const headers: Record<string, string> = {
      ...providerRequestHeaders(settings.provider),
      'Content-Type': 'application/json',
    };
    if (!geminiInteractions && !geminiNative) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    if (geminiInteractions && res.status === 400) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: fullGeminiModel,
          input: 'Reply with the single word OK.',
          generation_config: { max_output_tokens: 16 },
        }),
        signal: AbortSignal.timeout(15000),
      });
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
      return json({ ok: false, error: `Provider responded with HTTP ${res.status}${suffix}` });
    }

    return json({
      ok: true,
      message: `Connected to ${preset.name} with ${settings.model}.`,
      latencyMs: Date.now() - started,
    });
  } catch (e) {
    const err = e as { name?: string };
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return json({ ok: false, error: 'The provider did not respond within 15 seconds.' });
    }
    return json({
      ok: false,
      error: `Could not reach ${settings.baseUrl}. Check the base URL and that the provider is running.`,
    });
  }
}
