/**
 * Extra request headers required/requested by specific AI providers.
 *
 * OpenCode Go asks clients to send a stable session id in `x-opencode-session`
 * (for routing and prompt caching) and a real client `User-Agent`; without the
 * session header chat completions fail with HTTP 400.
 */

import { randomUUID } from 'node:crypto';
import type { AiProviderId } from './providers';

const SESSION_KEY = Symbol.for('catalogai.opencode.session');

type SessionHolder = { [SESSION_KEY]?: string };

/** Stable id shared by this server process (override with OPENCODE_SESSION_ID). */
export function opencodeSessionId(): string {
  const configured = process.env.OPENCODE_SESSION_ID?.trim();
  if (configured) return configured;
  const holder = globalThis as SessionHolder;
  if (!holder[SESSION_KEY]) holder[SESSION_KEY] = randomUUID();
  return holder[SESSION_KEY]!;
}

export function providerRequestHeaders(provider: AiProviderId): Record<string, string> {
  if (provider === 'opencode-go') {
    return {
      'x-opencode-session': opencodeSessionId(),
      'User-Agent': 'catalogAi/2.0',
    };
  }
  return {};
}
