import pg from 'pg';
import { setTimeout as sleep } from 'node:timers/promises';

export const gateways = [27257, 27258, 27259].map((port, i) => ({
  name: 'db' + (i + 1), host: '127.0.0.1', port
}));

export function options(gateway, database = 'relay_bank') {
  return {
    host: gateway.host, port: gateway.port, database, user: 'root', ssl: false,
    application_name: 'relay-bank', connectionTimeoutMillis: 2000,
    query_timeout: 12000, max: 12, idleTimeoutMillis: 15000
  };
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function classify(error) {
  if (error.code === '40001') return 'serialization';
  if (error.code === '40003') return 'ambiguous';
  if (/^(08...|57P0[123]|58030|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|EPIPE)$/.test(error.code)
      || /connection (terminated|ended|closed)|timeout exceeded when trying to connect|query read timeout|connection timeout|socket hang up|node is draining/i.test(error.message)) {
    return 'connection';
  }
  return null;
}

// The callback may run more than once. It must have no external side effects.
// Writes must be protected by a stable, database-enforced request key.
export function createDb({ nodes = gateways, poolFactory = g => new pg.Pool(options(g)),
  maxAttempts = 10, wait = sleep, now = Date.now } = {}) {
  const stats = { commits: {}, failures: {}, retries: { serialization: 0, ambiguous: 0, connection: 0 } };
  const slots = nodes.map(g => {
    const pool = poolFactory(g);
    const slot = { ...g, pool, until: 0 };
    stats.commits[g.name] = stats.failures[g.name] = 0;
    pool.on('error', () => { slot.until = now() + 2000; }); // Idle socket lost.
    return slot;
  });

  let cursor = 0;
  function pick() {
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[cursor++ % slots.length];
      if (slot.until <= now()) return slot;
    }
    return slots.reduce((a, b) => a.until <= b.until ? a : b);
  }

  async function transaction(work) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const node = pick();
      let client, broken = false;
      const lost = () => { broken = true; };
      try {
        client = await node.pool.connect();
        client.on('error', lost);
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE');
        const value = await work(client);
        await client.query('COMMIT');
        stats.commits[node.name]++;
        return { value, gateway: node.name, attempts: attempt };
      } catch (error) {
        const reason = classify(error);
        if (reason === 'connection' || reason === 'ambiguous') broken = true;
        if (client && !broken) {
          try { await client.query('ROLLBACK'); } catch { broken = true; }
        }
        if (!reason) throw error;
        stats.failures[node.name]++;
        if (reason === 'connection') node.until = now() + 2000;
        if (attempt === maxAttempts) {
          throw new ApiError(503, 'Database unavailable. Retry writes with the same Idempotency-Key.');
        }
        stats.retries[reason]++;
      } finally {
        if (client) {
          client.off('error', lost);
          client.release(broken);
        }
      }
      // Release the client before waiting. Cap jittered exponential backoff at 1 s.
      await wait(Math.floor((0.5 + Math.random() / 2) * Math.min(1000, 20 * 2 ** (attempt - 1))));
    }
  }

  return { transaction, stats, close: () => Promise.all(slots.map(s => s.pool.end())) };
}
