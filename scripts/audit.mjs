import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createDb } from '../src/db.mjs';

export async function audit(db) {
  const statement = await readFile(new URL('../db/audit.sql', import.meta.url), 'utf8');
  const { value } = await db.transaction(async client => (await client.query(statement)).rows[0]);
  assert.ok(Number(value.accounts) > 0);
  assert.equal(value.opening_cents, value.current_cents, 'Total funds changed');
  assert.equal(Number(value.negative_accounts), 0, 'Negative balances');
  assert.equal(Number(value.mismatches), 0, 'Balances inconsistent with receipts');
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createDb();
  try { console.log(await audit(db)); }
  finally { await db.close(); }
}
