// A web Response sent through Node's own, for the Vercel entry.

import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

export async function respond(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  // A streamed reply (the assistant's), which tRPC marks as chunked, is passed on
  // as it comes; the rest goes whole, as it always has.
  if (response.body && response.headers.get('transfer-encoding') === 'chunked') {
    res.removeHeader('transfer-encoding'); // Node sets its own
    await pipeline(Readable.fromWeb(response.body as ReadableStream), res);
    return;
  }
  res.end(Buffer.from(await response.arrayBuffer()));
}
