import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { ApiError, createDb, classify } from '../src/db.mjs';
import { validate } from '../src/bank.mjs';

const id = randomUUID();
const body = { from_account: randomUUID(), to_account: randomUUID(), amount_cents: 123 };

test('accepts an integer number of piastres and normalizes UUIDs', () => {
  assert.equal(validate(id.toUpperCase(), body).requestId, id);
  assert.equal(validate(id, body).amount, 123);
});
test('rejects invalid amounts without rounding or coercion', () => {
  for (const amount_cents of [0, -1, 0.01, 1000000001, '1', undefined, NaN, true]) {
    assert.throws(() => validate(id, { ...body, amount_cents }), { status: 400 });
  }
});
test('requires a key and two distinct, valid accounts', () => {
  assert.throws(() => validate('', body), { status: 400 });
  assert.throws(() => validate(id, { ...body, from_account: 'x' }), { status: 400 });
  assert.throws(() => validate(id, { ...body, to_account: body.from_account.toUpperCase() }), { status: 400 });
});
test('distinguishes transient, ambiguous and permanent database errors', () => {
  for (const code of ['08006', 'ECONNRESET', '57P01']) assert.equal(classify({ code }), 'connection');
  assert.equal(classify({ code: '40003' }), 'ambiguous');
  assert.equal(classify({ code: '40001' }), 'serialization');
  assert.equal(classify({ code: '23505' }), null);
});

function harness(fail) {
  const log = [];
  const db = createDb({
    maxAttempts: 3, wait: async () => log.push('wait'), now: () => 1,
    poolFactory: g => Object.assign(new EventEmitter(), {
      connect: async () => Object.assign(new EventEmitter(), {
        async query(q) {
          const op = q.split(' ')[0];
          log.push(g.name + ' ' + op);
          if (op === 'COMMIT') fail(g.name);
        },
        release(broken) { log.push(broken ? 'discard' : 'release'); }
      }),
      async end() {}
    })
  });
  return { db, log };
}
const failure = code => { throw Object.assign(new Error('injected'), { code }); };

test('a serialization error at commit reruns all work after rollback and release', async () => {
  const { db, log } = harness(name => { if (name === 'db1') failure('40001'); });
  const result = await db.transaction(c => c.query('WORK'));
  assert.equal(result.attempts, 2);
  assert.deepEqual(log, ['db1 BEGIN', 'db1 WORK', 'db1 COMMIT', 'db1 ROLLBACK', 'release', 'wait',
    'db2 BEGIN', 'db2 WORK', 'db2 COMMIT', 'release']);
});
test('a broken socket is discarded and the next gateway commits', async () => {
  const { db, log } = harness(name => { if (name === 'db1') failure('ECONNRESET'); });
  assert.equal((await db.transaction(async () => 5)).gateway, 'db2');
  assert.equal(log[2], 'discard');
  assert.equal(db.stats.retries.connection, 1);
});
test('business errors roll back once, without a retry', async () => {
  const { db, log } = harness(() => {});
  await assert.rejects(db.transaction(async () => { throw new ApiError(422, 'Insufficient funds'); }), { status: 422 });
  assert.deepEqual(log, ['db1 BEGIN', 'db1 ROLLBACK', 'release']);
});
test('permanent unavailability returns 503 after bounded retries', async () => {
  const { db, log } = harness(() => failure('08006'));
  await assert.rejects(db.transaction(async () => 1), { status: 503 });
  assert.equal(log.filter(x => x === 'discard').length, 3);
  assert.equal(db.stats.retries.connection, 2);
});
