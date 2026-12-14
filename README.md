# Relay Bank

A local REST API for bank transfers on a three-node **CockroachDB v23.1.30** cluster. A request UUID identifies the payment across retries, including a lost reply after commit.

[Project report](output/pdf/Relay-Bank-Report.pdf) · [Entity relationship diagram](output/pdf/Relay-Bank-ERD.pdf) · [SQL schema](db/schema.sql) · [Test evidence](results/recorded/) · [Live demonstration](docs/demo.md)

## Start the project

Use Node.js 22 or newer, npm, and Docker with the Compose plugin and Linux containers. Start Docker Desktop first. In Windows PowerShell, use `npm.cmd` in place of `npm` if script execution is restricted.

```sh
git clone https://github.com/ahmedsameh909/Dist_project.git
cd Dist_project
npm ci
npm run up
npm start
```

If you downloaded the ZIP, open the extracted folder containing `package.json` and start with `npm ci`. Setup initializes the cluster, creates the schema, inserts the three sample accounts and waits for three voters per table range. Repeating setup preserves existing balances and receipts.

In a second terminal in the same directory, run the demo.

```sh
npm run demo
```

The demo sends EGP 2.50 from Mona to Youssef twice with one UUID. The first call returns 201, the second returns 200 and the balances change once. Each new demo run makes one new transfer.

The API listens at [127.0.0.1:3000](http://127.0.0.1:3000/health). To change its port, set the same `PORT` environment variable in both terminals.

| Service | SQL on localhost | DB Console | Persistent volume |
|---|---:|---|---|
| db1 | 27257 | [18080](http://127.0.0.1:18080) | data1 |
| db2 | 27258 | [18081](http://127.0.0.1:18081) | data2 |
| db3 | 27259 | [18082](http://127.0.0.1:18082) | data3 |

Use **Ctrl+C** to stop the API and `npm run down` to stop the project containers. Docker keeps the named volumes for the next run.

**Classroom use only.** The API has no authentication. The cluster uses insecure SQL as root. Host ports bind to loopback. Keep it local and use synthetic data. All three stores share one computer, so they share the risk of host failure.

## Verify the project

After `npm run up`, run `npm run verify` for all checks. You can also run each command separately. Tests start their own API on a temporary port. The failover test deliberately stops this project's db2 while requests are active, then starts it again in a cleanup block. A manually started API sharing the same cluster can also experience a brief delay.

| Command | What it checks |
|---|---|
| `npm test` | Eight offline unit tests for input validation, retry classification, rollback, socket disposal and retry limits |
| `npm run integration` | Eight live tests covering replication, duplicate requests, concurrent withdrawals, a forced 40001, a simulated lost commit reply, database constraints and audit |
| `npm run load` | 600 transfers across 48 new accounts with 12 workers and all three gateways |
| `npm run failover` | 60 transfers before the interruption, 120 during the transition, 120 while db2 is confirmed offline and 60 after it returns |
| `npm run status` | SQL node IDs, build versions, range leases and voting replicas |
| `npm run audit` | System-wide conservation, nonnegative balances and agreement with the journal |

The tests keep each run's synthetic customers, accounts and receipts for inspection. Each workload uses new UUIDs. Repeated checks increase the number of accounts listed by the API. Before and after totals in the workload summaries refer only to that run's 48 accounts. The separate global audit also includes earlier data.

Set `WORKERS` from 2 to 32 to vary concurrency and `TRANSFERS` from 12 to 10000 to change the load test size. The failover batches have fixed sizes. New results go to `results/latest/` and leave the recorded evidence unchanged.

## Recorded results

On 14 December 2026, [all 16 tests passed](results/recorded/tests.tap). The two workloads produced 960 verified receipts and zero balance mismatches. The test harness checks every input against a stored receipt and independently calculates the expected closing balance of each account.

| Phase | Completed | db1 | db2 | db3 | Transfers/s | p95 latency |
|---|---:|---:|---:|---:|---:|---:|
| [Load](results/recorded/load.json) | 600/600 | 180 | 220 | 200 | 76.74 | 535.23 ms |
| [Before failure](results/recorded/failover.json) | 60/60 | 16 | 23 | 21 | 71.92 | 313.94 ms |
| Interruption | 120/120 | 56 | 12 | 52 | 11.85 | 6,841.90 ms |
| db2 offline | 120/120 | 64 | 0 | 56 | 80.81 | 370.62 ms |
| Recovered | 60/60 | 22 | 19 | 19 | 83.26 | 314.48 ms |

Each gateway column counts the final successful HTTP responses served through that SQL connection pool. The interruption includes work started before the kill took effect. The separate offline phase starts after Docker and a direct SQL check confirm db2 is unavailable. The slowest interruption response took 9.85 seconds. These measurements describe one local run. Scheduling, contention and lease placement can change the timing.

## API

| Method and route | Behavior |
|---|---|
| `GET /health` | Execute a database probe and return the serving node ID |
| `GET /accounts` | List accounts, names and balances in creation order |
| `POST /transfers` | Submit a payment with a client-generated UUID in `Idempotency-Key` |
| `GET /transfers/{uuid}` | Retrieve a committed receipt by its original key |
| `GET /metrics` | Read this API process's commit, failed attempt and retry counters |

### Example request

```http
POST /transfers HTTP/1.1
Host: 127.0.0.1:3000
Content-Type: application/json
Idempotency-Key: 8ba04068-e7b4-4e42-bb2f-9cc86571021a

{
  "from_account": "1160e821-6848-44fc-b80e-d41ab1224be5",
  "to_account": "569ed0dc-4025-4b78-86e6-64008b506dc6",
  "amount_cents": 250
}
```

Use a **new random UUID for each new payment**. Preserve the original key and payload if the response is lost. The body uses whole piastres, with 100 per EGP. The accepted range is 1 through 1,000,000,000. The driver returns SQL INT8 amounts as strings to preserve precision.

A successful transfer returns `{ "receipt": { ... }, "replayed": false }` with HTTP 201. An identical replay returns the saved receipt with `replayed: true` and HTTP 200. A new key with the same payment details creates a separate payment. The response headers `X-Gateway` and `X-Attempts` identify the final pool and the number of attempts used for a successful database request.

| Status | Meaning |
|---|---|
| 400 / 413 / 415 | Invalid input, body over 4 KiB or unsupported content type |
| 404 | Unknown account, receipt or route |
| 409 | An existing key was used with different transfer details |
| 422 | Insufficient funds. The attempted receipt is rolled back |
| 503 | The retry budget was exhausted. Query the receipt or resend the original request with the same key |

## Database design

![Tables, keys, cardinalities and derived postings](docs/erd.png)

The [schema](db/schema.sql) stores customers, accounts and committed transfers. Random IDs spread inserts across the key space as tables grow. Per-account history indexes start with an account ID and sort by time. A frequently used account still creates contention.

1. [The transaction runner](src/db.mjs) chooses an available pool in rotation and starts a serializable transaction on one client.
2. [The transfer function](src/bank.mjs) inserts the receipt using `ON CONFLICT DO NOTHING`. An existing key resolves against all three payment fields before checking funds.
3. For a new request it locks both accounts in ID order, verifies the payer's balance and updates both amounts in one statement. Commit makes the receipt and balance changes visible together.
4. A serialization error restarts the transaction. On a connection failure or ambiguous commit, the API discards the socket and reuses the key. It allows ten attempts, applies jittered backoff up to one second, and avoids a failed gateway for two seconds when alternatives exist.
5. The [audit](db/audit.sql) checks every closing balance against the opening balance plus all signed postings. It also compares global totals and counts negative balances.

## Report source

The report and standalone diagram are already in [output/pdf](output/pdf/). To regenerate them from the recorded evidence with Python 3.10+ and ReportLab, run the following from the repository root.

```sh
python -m pip install reportlab==4.4.9
python docs/report.py
```

The program uses the saved run and explanatory text for that experiment. For a new experiment, update the recorded inputs and the discussion together.

## References

- [CockroachDB transaction retry error reference](https://www.cockroachlabs.com/docs/stable/transaction-retry-error-reference)
- [CockroachDB ambiguous commit outcomes](https://www.cockroachlabs.com/blog/demonic-nondeterminism/)
- [CockroachDB range inspection](https://www.cockroachlabs.com/docs/stable/show-ranges)
- [Transactions with node-postgres](https://node-postgres.com/features/transactions)
- [Taft et al., CockroachDB architecture and replication](https://www.cockroachlabs.com/pdf/cockroachdb-the-resilient-geo-distributed-sql-database-sigmod-2020.pdf)
