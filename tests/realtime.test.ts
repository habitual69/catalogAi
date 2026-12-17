import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { GET as dashboardStream } from '@/app/api/dashboard/stream/route';
import { POST as setup } from '@/app/api/dashboard/setup/route';
import { GET as v1Stream } from '@/app/api/v1/stream/route';
import { getClassificationMap, resetClassifications, touchClassifications } from '@/lib/ai/classificationStore';
import { clearCache } from '@/lib/cache';
import { emitLiveEvent, subscribeLiveEvents, type LiveEvent } from '@/lib/realtime';
import { resetObservability } from '@/lib/observability';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-rt-'));
process.env.CACHE_DIR = tmp;

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  clearCache();
  resetClassifications();
  resetObservability();
});

test('realtime bus delivers emitted events and unsubscribes cleanly', () => {
  const seen: LiveEvent[] = [];
  const off = subscribeLiveEvents((e) => seen.push(e));
  emitLiveEvent('overview');
  emitLiveEvent('classifications');
  off();
  emitLiveEvent('profiles');
  expect(seen.map((e) => e.topic)).toEqual(['overview', 'classifications']);
});

test('classificationStore reloads when classifications.json is updated on disk', () => {
  expect(getClassificationMap().size).toBe(0);
  const file = path.join(tmp, 'classifications.json');
  fs.writeFileSync(file, JSON.stringify({ tt999: { categories: ['Action'], source: 'llm', ts: 10, score: 91 } }));
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(file, future, future);

  const reloaded = getClassificationMap();
  expect(reloaded.get('tt999')).toMatchObject({ categories: ['Action'], source: 'llm', score: 91 });
});

test('dashboard SSE requires auth and streams live overview updates', async () => {
  const unauth = await dashboardStream(new Request('http://localhost:7800/api/dashboard/stream'));
  expect(unauth.status).toBe(401);

  const created = await setup(
    new Request('http://localhost:7800/api/dashboard/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'secret123' }),
    })
  );
  const cookie = (created.headers.get('set-cookie') ?? '').split(';')[0];

  const ac = new AbortController();
  const res = await dashboardStream(
    new Request('http://localhost:7800/api/dashboard/stream', {
      headers: { cookie },
      signal: ac.signal,
    })
  );
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  const chunk = decoder.decode(first.value);
  expect(chunk).toContain('event: overview');

  touchClassifications();
  const second = await reader.read();
  expect(decoder.decode(second.value)).toContain('event: overview');
  ac.abort();
});

test('v1 SSE stream emits ready and live classification updates', async () => {
  const ac = new AbortController();
  const res = await v1Stream(new Request('http://localhost:7800/api/v1/stream', { signal: ac.signal }));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  expect(decoder.decode(first.value)).toContain('event: update');

  emitLiveEvent('profiles');
  const second = await reader.read();
  expect(decoder.decode(second.value)).toContain('"topic":"profiles"');
  ac.abort();
});
