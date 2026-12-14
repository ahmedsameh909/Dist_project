import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { ApiError, createDb } from './db.mjs';
import { accounts, transfer, receipt, uuid, validate } from './bank.mjs';

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Expected application/json');
  }
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new ApiError(413, 'Body exceeds 4 KiB');
    parts.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new ApiError(400, 'Invalid JSON'); }
}

export function createApp(db = createDb()) {
  const server = http.createServer(async (req, res) => {
    function respond(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data) + '\n');
    }
    try {
      const path = req.url.split('?')[0];
      let result;
      if (req.method === 'GET' && path === '/metrics') return respond(200, db.stats);
      if (req.method === 'GET' && path === '/health') {
        result = await db.transaction(async c => (await c.query('SELECT crdb_internal.node_id() AS node_id')).rows[0]);
      } else if (req.method === 'GET' && path === '/accounts') {
        result = await db.transaction(accounts);
      } else if (req.method === 'GET' && path.startsWith('/transfers/')) {
        const id = uuid(path.slice('/transfers/'.length), 'request_id');
        result = await db.transaction(c => receipt(c, id));
      } else if (req.method === 'POST' && path === '/transfers') {
        const input = validate(req.headers['idempotency-key'], await readJson(req));
        result = await db.transaction(c => transfer(c, input));
      } else {
        throw new ApiError(404, 'Route not found');
      }
      res.setHeader('X-Gateway', result.gateway);
      res.setHeader('X-Attempts', result.attempts);
      respond(result.value.replayed === false ? 201 : 200, result.value);
    } catch (error) {
      if (error instanceof ApiError) return respond(error.status, { error: error.message });
      console.error('Unexpected request failure:', error);
      respond(500, { error: 'Internal server error' });
    }
  });
  return {
    db,
    async start(port = 0) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      return 'http://127.0.0.1:' + server.address().port;
    },
    async close() {
      await new Promise(resolve => server.close(resolve));
      await db.close();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp();
  console.log('Relay Bank listening on', await app.start(Number(process.env.PORT ?? 3000)));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.close());
}
