import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { get } from './http.ts';

const listen = (server: Server) => new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)));

test('keys never follow a redirect to another address', async () => {
  for (const code of [301, 302, 303, 307, 308]) {
    let reached: IncomingHttpHeaders | null = null;
    const other = createServer((request, response) => {
      reached = request.headers;
      response.end('{}');
    });
    const otherPort = await listen(other);
    const first = createServer((_, response) => response.writeHead(code, { location: `http://localhost:${otherPort}/x` }).end());
    const port = await listen(first);
    try {
      const answer = await get((url, init) => fetch(url, init), `http://127.0.0.1:${port}/`, { 'x-user-key': 'INVENTED', 'x-api-key': 'INVENTED' });
      assert.equal(reached, null, `${code} was followed`);
      assert.equal(answer?.status, code, 'the redirect itself is the answer, which no connection accepts');
    } finally {
      first.close();
      other.close();
    }
  }
});
