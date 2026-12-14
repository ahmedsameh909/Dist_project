import { randomUUID } from 'node:crypto';
import { createDb } from '../src/db.mjs';

// Give each run its own accounts. Stable UUIDs allow retry after a lost commit reply.
export async function fixture(n, balance = 100000) {
  const db = createDb();
  const owner = randomUUID();
  const ids = Array.from({ length: n }, () => randomUUID());
  try {
    await db.transaction(async c => {
      await c.query(`INSERT INTO customers (id, full_name, email)
        VALUES ($1, 'Test customer', $2) ON CONFLICT (id) DO NOTHING`, [owner, owner + '@example.test']);
      await c.query(`INSERT INTO accounts (id, customer_id, opening_cents, balance_cents)
        SELECT account_id, $1::UUID, $2::INT8, $2::INT8 FROM unnest($3::UUID[]) AS t(account_id)
        ON CONFLICT (id) DO NOTHING`, [owner, balance, ids]);
    });
    return ids;
  } finally { await db.close(); }
}

export async function send(url, from, to, amount, key = randomUUID()) {
  const start = performance.now();
  const res = await fetch(url + '/transfers', {
    method: 'POST', signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ from_account: from, to_account: to, amount_cents: amount })
  });
  const body = await res.json();
  return { body, key, status: res.status, gateway: res.headers.get('x-gateway'),
    attempts: Number(res.headers.get('x-attempts')), ms: performance.now() - start };
}

export async function state(db, ids) {
  const { value } = await db.transaction(async c => {
    const accounts = (await c.query('SELECT id, balance_cents FROM accounts WHERE id = ANY($1::UUID[])', [ids])).rows;
    const rows = (await c.query('SELECT * FROM transfers WHERE from_account = ANY($1::UUID[]) OR to_account = ANY($1::UUID[])', [ids])).rows;
    return { balances: ids.map(id => Number(accounts.find(a => a.id === id).balance_cents)), rows };
  });
  return value;
}
