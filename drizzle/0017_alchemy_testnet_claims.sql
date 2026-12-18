CREATE TABLE "alchemy_testnet_quotes" (
  "order_id" text PRIMARY KEY REFERENCES "orders"("id") ON DELETE RESTRICT,
  "chain_id" integer NOT NULL CHECK ("chain_id" IN (11155111, 97)),
  "token_contract" text NOT NULL CHECK ("token_contract" ~ '^0x[0-9a-f]{40}$' AND "token_contract" <> '0x0000000000000000000000000000000000000000'),
  "recipient" text NOT NULL CHECK ("recipient" ~ '^0x[0-9a-f]{40}$' AND "recipient" <> '0x0000000000000000000000000000000000000000'),
  "amount_atomic" text NOT NULL CHECK ("amount_atomic" ~ '^[1-9][0-9]{0,77}$'),
  "valid_from" timestamp with time zone NOT NULL,
  "valid_until" timestamp with time zone NOT NULL CHECK ("valid_until" > "valid_from"),
  "min_confirmations" integer NOT NULL CHECK ("min_confirmations" >= 1),
  "amount_cents" integer NOT NULL CHECK ("amount_cents" > 0),
  "currency" text NOT NULL CHECK ("currency" = 'USD')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "alchemy_testnet_quotes_chain_recipient_unique" ON "alchemy_testnet_quotes" ("chain_id", "recipient");
--> statement-breakpoint
CREATE TABLE "alchemy_testnet_claims" (
  "event_id" text PRIMARY KEY,
  "order_id" text NOT NULL UNIQUE REFERENCES "alchemy_testnet_quotes"("order_id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
