import { ApiError } from './db.mjs';

export function uuid(value, label) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ApiError(400, label + ' must be a UUID');
  }
  return value.toLowerCase();
}

export function validate(key, body) {
  const requestId = uuid(key, 'Idempotency-Key');
  const from = uuid(body?.from_account, 'from_account');
  const to = uuid(body?.to_account, 'to_account');
  const amount = body?.amount_cents;
  if (from === to) throw new ApiError(400, 'Accounts must be different');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) {
    throw new ApiError(400, 'amount_cents must be an integer between 1 and 1000000000');
  }
  return { requestId, from, to, amount };
}

export async function receipt(client, id) {
  const result = await client.query('SELECT * FROM transfers WHERE request_id = $1', [id]);
  if (!result.rowCount) throw new ApiError(404, 'Receipt not found');
  return result.rows[0];
}

export async function transfer(client, { requestId, from, to, amount }) {
  // Claim the key before testing available funds. An already settled debit might
  // have emptied the account, but sending it again must still return its receipt.
  let inserted;
  try {
    inserted = await client.query(
      `INSERT INTO transfers (request_id, from_account, to_account, amount_cents)
       VALUES ($1, $2, $3, $4) ON CONFLICT (request_id) DO NOTHING RETURNING *`,
      [requestId, from, to, amount]);
  } catch (error) {
    if (error.code === '23503') throw new ApiError(404, 'Account not found');
    throw error;
  }
  if (!inserted.rowCount) {
    const old = await receipt(client, requestId);
    if (old.from_account !== from || old.to_account !== to || BigInt(old.amount_cents) !== BigInt(amount)) {
      throw new ApiError(409, 'Idempotency-Key already used for another transfer');
    }
    return { receipt: old, replayed: true };
  }

  const accounts = await client.query(
    'SELECT id, balance_cents FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE', [from, to]);
  if (accounts.rowCount !== 2) throw new ApiError(404, 'Account not found');
  const source = accounts.rows.find(a => a.id === from);
  if (BigInt(source.balance_cents) < BigInt(amount)) throw new ApiError(422, 'Insufficient funds');
  const changed = await client.query(
    `UPDATE accounts SET balance_cents = balance_cents +
        CASE WHEN id = $1 THEN -$3::INT8 ELSE $3::INT8 END
      WHERE id IN ($1, $2)`, [from, to, amount]);
  if (changed.rowCount !== 2) throw new Error('Expected to update two accounts');
  return { receipt: inserted.rows[0], replayed: false };
}

export async function accounts(client) {
  return (await client.query(
    `SELECT a.id, c.full_name, a.balance_cents FROM accounts AS a
     JOIN customers AS c ON a.customer_id = c.id ORDER BY a.created_at, a.id`)).rows;
}
