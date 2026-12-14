import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { gateways } from '../src/db.mjs';
import { direct, nodes, topology, untilReady } from './topology.mjs';

const compose = (...args) => execFileSync('docker', ['compose', ...args], {
  encoding: 'utf8', timeout: 180000, stdio: 'pipe'
});

async function setup() {
  console.log('Starting the three gateways...');
  try {
    compose('up', '-d');
    console.log(compose('exec', '-T', 'db1', '/cockroach/cockroach', 'init', '--insecure', '--host=db1:26257').trim());
  } catch (error) {
    if (!/already been initialized|already initialized/i.test(error.stderr)) throw error;
    console.log('Using the existing cluster.');
  }
  await untilReady(nodes);
  await direct(gateways[0], 'CREATE DATABASE IF NOT EXISTS relay_bank', 'defaultdb');
  for (const file of ['schema', 'seed']) {
    const sql = await readFile(new URL('../db/' + file + '.sql', import.meta.url), 'utf8');
    // Apply DDL statements separately so each schema change has committed.
    for (const stmt of sql.split(';').filter(s => s.trim())) await direct(gateways[0], stmt);
  }
  console.log('Checking replica placement...');
}

const up = process.argv[2] === 'up';
if (up) await setup();
const { status, ranges } = up ? await untilReady(topology) : await topology();
console.table(status);
console.table(ranges);
