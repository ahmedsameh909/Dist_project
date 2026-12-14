import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../src/server.mjs';
import { createDb, options } from '../src/db.mjs';
import { transfer } from '../src/bank.mjs';
import { fixture, state, send } from './helpers.mjs';
import { audit } from '../scripts/audit.mjs';
import { topology } from '../scripts/topology.mjs';

const app = createApp();
const db = app.db;
let url;
before(async () => { url = await app.start(); });
after(async () => { await app.close(); });

test('three distinct CockroachDB v23.1 gateways serve the replicated schema', async () => {
  const { status } = await topology();
  assert.ok(status.every(n => n.build.includes('v23.1.')));
  const ids = new Set();
  for (let i = 0; i < 3; i++) ids.add((await (await fetch(url + '/health')).json()).node_id);
  assert.equal(ids.size, 3);
});

test('12 simultaneous copies of a full-balance debit create one receipt', async () => {
  const ids = await fixture(2, 500);
  const key = randomUUID();
  const responses = await Promise.all(Array.from({ length: 12 }, () => send(url, ...ids, 500, key)));
  assert.equal(responses.filter(r => r.status === 201).length, 1);
  assert.equal(responses.filter(r => r.status === 200 && r.body.replayed).length, 11);
  const saved = await (await fetch(url + '/transfers/' + key)).json();
  for (const r of responses) assert.deepEqual(r.body.receipt, saved);
  assert.equal((await send(url, ...ids, 499, key)).status, 409);
  assert.equal((await send(url, ids[1], ids[0], 500, key)).status, 409);
  const end = await state(db, ids);
  assert.equal(end.rows.length, 1);
  assert.deepEqual(end.balances, [0, 1000]);
});

test('concurrent distinct withdrawals cannot overdraw a shared source', async () => {
  const ids = await fixture(3, 100);
  const results = await Promise.all(ids.slice(1).map(to => send(url, ids[0], to, 80)));
  assert.deepEqual(results.map(r => r.status).sort(), [201, 422]);
  const rejected = results.find(r => r.status === 422);
  assert.equal((await fetch(url + '/transfers/' + rejected.key)).status, 404);
  const end = await state(db, ids);
  assert.equal(end.rows.length, 1);
  assert.equal(end.balances[0], 20);
  assert.equal(end.balances[1] + end.balances[2], 280);
});

test('malformed requests, missing accounts and insufficient funds have no side effects', async () => {
  const ids = await fixture(2, 50);
  assert.equal((await send(url, ...ids, -1)).status, 400);
  assert.equal((await send(url, ...ids, 1, 'bad-key')).status, 400);
  assert.equal((await send(url, ids[0], randomUUID(), 20)).status, 404);
  assert.equal((await send(url, ...ids, 51)).status, 422);
  assert.equal((await fetch(url + '/transfers', { method: 'POST', body: 'abc' })).status, 415);
  const response = await fetch(url + '/transfers', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
  });
  assert.equal(response.status, 400);
  const end = await state(db, ids);
  assert.deepEqual(end.balances, [50, 50]);
  assert.equal(end.rows.length, 0);
});

test('a real CockroachDB 40001 after the writes retries the entire transfer', async () => {
  const ids = await fixture(2, 100);
  const input = { requestId: randomUUID(), from: ids[0], to: ids[1], amount: 33 };
  const before = db.stats.retries.serialization;
  let first = true;
  const result = await db.transaction(async c => {
    const r = await transfer(c, input);
    if (first) {
      first = false;
      await c.query("SELECT crdb_internal.force_retry('1h'::INTERVAL)");
    }
    return r;
  });
  assert.ok(result.attempts >= 2);
  assert.ok(db.stats.retries.serialization > before);
  const end = await state(db, ids);
  assert.equal(end.rows.length, 1);
  assert.deepEqual(end.balances, [67, 133]);
});

test('a simulated lost commit acknowledgement resolves against a real committed receipt', async () => {
  const ids = await fixture(2, 100);
  let inject = true;
  const uncertain = createDb({ poolFactory(g) {
    const pool = new pg.Pool(options(g));
    pool.on('connect', c => {
      const query = c.query.bind(c);
      c.query = async (...args) => {
        const result = await query(...args);
        if (args[0] === 'COMMIT' && inject) {
          inject = false;
          throw Object.assign(new Error('simulated lost reply'), { code: '40003' });
        }
        return result;
      };
    });
    return pool;
  } });
  try {
    const input = { requestId: randomUUID(), from: ids[0], to: ids[1], amount: 75 };
    const r = await uncertain.transaction(c => transfer(c, input));
    assert.equal(r.value.replayed, true);
    assert.equal(uncertain.stats.retries.ambiguous, 1);
    const end = await state(db, ids);
    assert.deepEqual(end.balances, [25, 175]);
    assert.equal(end.rows.length, 1);
  } finally { await uncertain.close(); }
});

test('a direct SQL overdraft is blocked by the schema', async () => {
  const [id] = await fixture(1, 500);
  await assert.rejects(db.transaction(c => c.query('UPDATE accounts SET balance_cents = -1 WHERE id = $1', [id])),
    { code: '23514' });
  assert.deepEqual((await state(db, [id])).balances, [500]);
});
test('the whole journal reconciles with every stored balance', async () => { await audit(db); });
