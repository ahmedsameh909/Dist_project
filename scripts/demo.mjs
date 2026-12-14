import { randomUUID } from 'node:crypto';

const base = 'http://127.0.0.1:' + (process.env.PORT ?? 3000);
const key = randomUUID();
const payload = {
  from_account: '1160e821-6848-44fc-b80e-d41ab1224be5',
  to_account: '569ed0dc-4025-4b78-86e6-64008b506dc6',
  amount_cents: 250
};
const get = async path => (await fetch(base + path)).json();
const balances = async () => (await get('/accounts')).filter(a => [payload.from_account, payload.to_account].includes(a.id));
console.log('Before'); console.table(await balances());
for (const expected of [201, 200]) {
  const response = await fetch(base + '/transfers', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload)
  });
  console.log(response.status, response.headers.get('x-gateway'), await response.json());
  if (response.status !== expected) throw new Error('Unexpected response');
}
console.log('After two calls with the same key'); console.table(await balances());
console.log('Stored receipt:', await get('/transfers/' + key));
