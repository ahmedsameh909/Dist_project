-- A single snapshot: test both global conservation and per-account correctness.
WITH movement AS (
    SELECT account_id, sum(delta_cents) AS net FROM postings GROUP BY account_id
)
SELECT count(*)::INT AS accounts,
       (SELECT count(*) FROM transfers)::INT AS receipts,
       sum(a.opening_cents)::STRING AS opening_cents,
       sum(a.balance_cents)::STRING AS current_cents,
       count(*) FILTER (WHERE a.balance_cents < 0)::INT AS negative_accounts,
       count(*) FILTER (WHERE a.opening_cents + coalesce(m.net, 0) <> a.balance_cents)::INT AS mismatches
FROM accounts AS a LEFT JOIN movement AS m ON a.id = m.account_id;
