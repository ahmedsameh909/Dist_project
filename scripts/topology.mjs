import pg from 'pg';
import { setTimeout as delay } from 'node:timers/promises';
import { gateways, options } from '../src/db.mjs';

export async function direct(gateway, sql, database = 'relay_bank') {
  const c = new pg.Client(options(gateway, database));
  try {
    await c.connect();
    return (await c.query(sql)).rows;
  } finally { await c.end(); }
}

export async function nodes() {
  return Promise.all(gateways.map(async g => ({
    gateway: g.name, port: g.port,
    ...(await direct(g, 'SELECT crdb_internal.node_id() AS node_id, version() AS build', 'defaultdb'))[0]
  })));
}

export async function topology() {
  const status = await nodes();
  const ids = new Set(status.map(n => n.node_id));
  if (ids.size !== 3) throw new Error('Expected three distinct SQL nodes');
  const ranges = await direct(gateways[0], `SELECT table_name, range_id, lease_holder, voting_replicas
    FROM [SHOW RANGES FROM DATABASE relay_bank WITH DETAILS] ORDER BY table_name, range_id`);
  if (!['customers', 'accounts', 'transfers'].every(name => ranges.some(r => r.table_name === name))
      || ranges.some(r => r.voting_replicas.length !== 3 || !r.voting_replicas.every(id => ids.has(id)))) {
    throw new Error('Waiting for three voters on every table range');
  }
  return { status, ranges };
}

export async function untilReady(fn, seconds = 90) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try { return await fn(); }
    catch (error) {
      if (Date.now() > deadline) throw error;
      await delay(1000);
    }
  }
}
