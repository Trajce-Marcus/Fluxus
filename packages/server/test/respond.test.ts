// The Vercel entry's reply: a streamed one goes out as it comes.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { respond } from '../src/respond';

async function through(response: Response): Promise<Response> {
  const server = createServer((_req, res) => void respond(res, response));
  await new Promise<void>((ok) => server.listen(0, ok));
  server.unref();
  return fetch(`http://localhost:${(server.address() as AddressInfo).port}`);
}

it('passes on each part of a streamed reply before the next exists', async () => {
  let more = (_text: string | null) => {};
  const body = new ReadableStream({ start(c) { more = (text) => (text === null ? c.close() : c.enqueue(new TextEncoder().encode(text))); } });
  const reply = through(new Response(body, { headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' } }));
  more('one');
  const reader = (await reply).body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('one');
  more('two');
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('two');
  more(null);
  expect((await reader.read()).done).toBe(true);
});

it('sends the rest whole, with its status and headers', async () => {
  const res = await through(new Response('{"a":1}', { status: 418, headers: { 'x-a': 'b' } }));
  expect([res.status, res.headers.get('x-a'), res.headers.get('content-length'), await res.text()]).toEqual([418, 'b', '7', '{"a":1}']);
});
