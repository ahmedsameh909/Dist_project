# Live demonstration

Allow time for the Docker image download on the first run. Use the project root for each terminal. On Windows, `npm.cmd` works when PowerShell blocks `npm.ps1`.

## 1. Show the cluster

With Docker running, execute the setup once.

```sh
npm ci
npm run up
npm run status
```

Show the three distinct SQL node IDs. Each table range should have three voting replicas. A leaseholder coordinates access to a range. A SQL gateway receives a request and can route work to another node.

## 2. Show duplicate protection

Start the API with `npm start` and leave that terminal open. In a second terminal run `npm run demo`. Compare the two response statuses, request IDs and balances. The transfer should move exactly 250 piastres once. Open [the API counters](http://127.0.0.1:3000/metrics) to see the gateways used by this process.

## 3. Show conflicting transfers and retries

Run `npm run integration`. Point out the test that attempts two simultaneous withdrawals of 80 from 100. One succeeds and leaves 20. The other is rejected. Another test makes CockroachDB raise a serialization error after the balance update. The application retries and leaves one committed receipt.

## 4. Show utilization and a node outage

```sh
npm run load
npm run failover
npm run status
npm run audit
```

The workloads launch their own API process and print gateway counts. Their counters are in the console and the JSON results, separate from the manually started API. The [db1 console](http://127.0.0.1:18080) also shows the cluster, although dashboards can lag a short outage.

During the failover run, the script kills the project's db2 process with active requests, confirms the container is stopped and checks its SQL connection fails. The next 120 transfers must go through db1 and db3. The script restarts db2 with the same volume, waits for SQL readiness and verifies that all three gateways serve requests again.

Compare the offline row with the transition row. The latter includes requests that began while all nodes were online. Use `results/latest/failover.json` for event times, range leases, retries and response latency. Check that the audit shows equal totals, zero negative accounts and zero mismatches.

## 5. Finish

Stop the API with Ctrl+C. Run `npm run down` to stop the containers and preserve the data.

If the outage test is interrupted, use `npm run up` to bring all nodes back and repeat the audit. If a port is already occupied, check `docker compose ps` and the [port list](../README.md#start-the-project) before starting a second copy. Inspect startup errors with `docker compose logs --tail 50 db1 db2 db3`.
