-- Re-running the seed preserves balances and receipts.
INSERT INTO customers (id, full_name, email) VALUES
    ('1aa0a4fc-3c46-43e6-b872-d39b9a70b102', 'Mona Ali', 'mona@example.test'),
    ('61e31b21-8b6a-4911-a209-60fd8ef30644', 'Youssef Samir', 'youssef@example.test'),
    ('c86b7790-79a2-4369-a28f-1cae110c4197', 'Salma Hassan', 'salma@example.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO accounts (id, customer_id, opening_cents, balance_cents) VALUES
    ('1160e821-6848-44fc-b80e-d41ab1224be5', '1aa0a4fc-3c46-43e6-b872-d39b9a70b102', 100000, 100000),
    ('569ed0dc-4025-4b78-86e6-64008b506dc6', '61e31b21-8b6a-4911-a209-60fd8ef30644', 100000, 100000),
    ('cd88cba2-7a06-43e5-a6c5-94a6fd86f599', 'c86b7790-79a2-4369-a28f-1cae110c4197', 100000, 100000)
ON CONFLICT (id) DO NOTHING;
