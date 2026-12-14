-- Run in relay_bank. The application uses one currency (EGP), stored in piastres.
CREATE TABLE IF NOT EXISTS customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name STRING(100) NOT NULL CHECK (length(trim(full_name)) > 0),
    email STRING(254) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES customers(id),
    opening_cents INT8 NOT NULL CHECK (opening_cents >= 0),
    balance_cents INT8 NOT NULL CHECK (balance_cents >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    INDEX accounts_by_owner (customer_id)
);

-- One committed row is the receipt and the idempotency record. No pending state.
CREATE TABLE IF NOT EXISTS transfers (
    request_id UUID PRIMARY KEY,
    from_account UUID NOT NULL REFERENCES accounts(id),
    to_account UUID NOT NULL REFERENCES accounts(id),
    amount_cents INT8 NOT NULL CHECK (amount_cents BETWEEN 1 AND 1000000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT different_accounts CHECK (from_account <> to_account),
    INDEX outgoing (from_account, created_at DESC),
    INDEX incoming (to_account, created_at DESC)
);

-- Derive both sides from a single journal row.
CREATE VIEW IF NOT EXISTS postings AS
    SELECT request_id, from_account AS account_id, -amount_cents AS delta_cents FROM transfers
    UNION ALL
    SELECT request_id, to_account AS account_id, amount_cents AS delta_cents FROM transfers;
