import { randomInt, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApp } from '../src/server.mjs';
import { gateways } from '../src/db.mjs';
import { fixture, send, state } from '../test/helpers.mjs';
import { direct, topology, untilReady } from './topology.mjs';
import { audit } from './audit.mjs';

const mode = process.argv[2];
assert.ok(['load', 'failover'].includes(mode), 'Use load or failover');
const workers = Number(process.env.WORKERS || 12);
const count = Number(process.env.TRANSFERS || 600);
assert.ok(Number.isInteger(workers) && workers >= 2 && workers <= 32, 'WORKERS must be 2..32');
assert.ok(Number.isInteger(count) && count >= 12 && count <= 10000, 'TRANSFERS must be 12..10000');

const compose = async (...args) => (await promisify(execFile)('docker', ['compose', ...args], { timeout: 60000 })).stdout;
const node2 = gateways[1];
const report = { mode, started: new Date().toISOString(), node: process.version, workers,
  cluster: await untilReady(topology), phases: [], events: [] };
const app = createApp();
const opening = 1000000;
const ids = await fixture(48, opening);
const expected = ids.map(() => opening);
const accepted = new Map();
const url = await app.start();

function event(message) {
  const time = new Date().toISOString();
  console.log(time, message);
  report.events.push({ time, message });
}
const round = n => Number(n.toFixed(2));

async function phase(name, total) {
  const times = [], errors = [];
  const byGateway = { db1: 0, db2: 0, db3: 0 };
  let next = 0, retried = 0;
  const started = new Date().toISOString();
  const start = performance.now();
  async function worker() {
    while (next++ < total) {
      const i = randomInt(ids.length);
      const j = (i + randomInt(1, ids.length)) % ids.length;
      const amount = randomInt(1, 101);
      const key = randomUUID();
      try {
        const r = await send(url, ids[i], ids[j], amount, key);
        assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
        assert.ok(Object.hasOwn(byGateway, r.gateway));
        assert.equal(r.body.receipt.request_id, key);
        assert.equal(r.body.receipt.from_account, ids[i]);
        assert.equal(r.body.receipt.to_account, ids[j]);
        assert.equal(Number(r.body.receipt.amount_cents), amount);
        times.push(r.ms);
        byGateway[r.gateway]++;
        if (r.attempts > 1) retried++;
        expected[i] -= amount;
        expected[j] += amount;
        accepted.set(key, [ids[i], ids[j], amount]);
      } catch (error) { errors.push({ key, message: error.message }); }
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  const seconds = (performance.now() - start) / 1000;
  times.sort((a, b) => a - b);
  const pct = q => round(times[Math.ceil(times.length * q) - 1] ?? 0);
  const record = { name, started, seconds: round(seconds), submitted: total, successful: times.length,
    errors: errors.length, byGateway, retried, tps: round(times.length / seconds),
    p50_ms: pct(0.5), p95_ms: pct(0.95), max_ms: pct(1) };
  report.phases.push(record);
  console.log(record);
  if (errors.length) throw new Error('Failed requests: ' + JSON.stringify(errors.slice(0, 3)));
  return record;
}

function allUsed(record) {
  assert.ok(Object.values(record.byGateway).every(n => n > 0), 'Expected all three SQL gateways to serve writes');
}

async function outage() {
  allUsed(await phase('before', 60));
  try {
    // Start workers first. Kill just this project's second container during traffic.
    const traffic = phase('transition', 120);
    event('Issued SIGKILL to db2 with HTTP requests in flight');
    const results = await Promise.allSettled([traffic, compose('kill', '-s', 'SIGKILL', 'db2')]);
    for (const r of results) if (r.status === 'rejected') throw r.reason;
    const running = async () => (await compose('ps', '--status', 'running', '--services')).trim().split(/\s+/).sort();
    assert.deepEqual(await running(), ['db1', 'db3']);
    await assert.rejects(direct(node2, 'SELECT 1'));
    event('db2 stopped and direct SQL unavailable');
    const down = await phase('offline', 120);
    assert.equal(down.byGateway.db2, 0);
    assert.ok(down.byGateway.db1 && down.byGateway.db3);
    assert.deepEqual(await running(), ['db1', 'db3']);
    event('Confirmed db2 remained stopped throughout the offline phase');
  } finally {
    event('Starting db2 with its original volume');
    await compose('start', 'db2');
    await untilReady(() => direct(node2, 'SELECT 1'));
    await delay(2200); // Allow the gateway cooldown to expire before sampling recovery.
    report.recovered = await untilReady(topology);
    event('All three SQL gateways reachable again');
  }
  allUsed(await phase('recovered', 60));
}

try {
  if (mode === 'load') allUsed(await phase('steady', count));
  else await outage();
  report.api = structuredClone(app.db.stats);
  const end = await state(app.db, ids);
  assert.equal(accepted.size, report.phases.reduce((n, phase) => n + phase.submitted, 0));
  assert.equal(end.rows.length, accepted.size);
  for (const row of end.rows) {
    assert.deepEqual([row.from_account, row.to_account, Number(row.amount_cents)], accepted.get(row.request_id));
  }
  assert.deepEqual(end.balances, expected);
  report.fixture = { accounts: ids.length, receipts: end.rows.length, opening_cents: ids.length * opening,
    current_cents: end.balances.reduce((a, b) => a + b, 0), mismatches: 0, min_cents: Math.min(...end.balances) };
  report.globalAudit = await audit(app.db);
  report.finished = new Date().toISOString();
  await mkdir('results/latest', { recursive: true });
  await writeFile('results/latest/' + mode + '.json', JSON.stringify(report, null, 2) + '\n');
  console.log('Verified all request IDs, receipts and balances.', report.fixture, report.api);
} finally { await app.close(); }
