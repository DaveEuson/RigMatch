// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The real scoreboard (scoreboard/scoreboard.ts on Node's SQLite) behind a
// local address, so a test sends and reads through electron/scoreboard.cjs
// the way the app does.
import { createServer } from 'node:http';
import { scoreboardDb } from './d1Sqlite.mjs';

const { handleRequest } = await import('../../scoreboard/scoreboard.ts');

export async function localScoreboard() {
  const env = { DB: scoreboardDb() };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: { ...req.headers, 'cf-connecting-ip': '203.0.113.9' },
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const response = await handleRequest(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
