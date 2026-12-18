# Alchemy direct-transfer staging

Status: receipt validation library, read-only testnet RPC client, and local unit tests. No new checkout provider,
webhook, balance changes, payment acceptance, or fulfillment is enabled.

## Infrastructure
Create an Alchemy app restricted to Ethereum Sepolia (chain 11155111) and BNB
Smart Chain testnet (chain 97). Use test tokens with contracts verified on each
testnet and merchant-controlled test receiving addresses. Never use mainnet
exchange deposit addresses or real assets in the test environment. Store RPC
credentials in private server configuration, never client bundle or source.
Use the dedicated testnet-only app and set its API key as ALCHEMY_TESTNET_API_KEY in Railway staging. Startup performs read-only chain ID and finalized block probes without exposing credentials.

## Order binding and settlement
The pure validator compares a server-owned immutable quote with independently
fetched chain ID, transaction receipt, canonical block and finalized block.
It returns chain/transaction/log identity; this is evidence, not proof of buyer
ownership or exchange credit. Before connecting it to delivery:
- Use an unambiguous per-order payment destination or an independently
  authenticated order-specific binding. A shared exchange address plus transaction
  hash, price, amount, order number or screenshots alone cannot establish ownership;
  a public transaction can be claimed by someone else.
- Store quotes in atomic units (integer), pin exact token contract and network,
  and enforce price and quote expiry. Unknown or ambiguous cases require review.
- Use a DB uniqueness constraint for the chain + transaction hash + log index
  and one consumed settlement per order. Claim and fulfill in a transaction
  with existing inventory locking and retries. Do not trust webhook fields alone.
- Handle late deposits, wrong/partial/overpaid transfers, removed logs, stale
  RPC responses, finality lag, rate limits and duplicate deliveries.
- For exchange deposits, require verified account credit and compatible deposit
  network/minimum; an on-chain event is not proof of credit. Do not request a
  withdrawal-enabled exchange API key or a private wallet key.
- First run mocked RPC tests, then actual testnet RPC and dummy token transfer
  tests with dedicated test wallets. Separately run concurrency/replay and
  end-to-end stock/email tests. Keep mainnet unavailable until authorized.

## Staging claim ledger
Migration 0017 binds a quote to one pending order and enforces unique receiving
addresses per chain, unique event IDs, and one claim per order. The internal
claim helper is disabled by default and requires the staging environment and
an explicit flag. It verifies RPC evidence before taking locks, rechecks the
quote and pending order under locks, and records the claim idempotently.
No route, quote issuer, wallet provisioning or fulfillment is enabled.
Run `node --import tsx scripts/verify-alchemy-claims.ts` for isolated PGlite
migration, duplicate/replay, destination, amount, token and expiry tests using
mock RPC. A passing test does not demonstrate actual testnet token delivery.


## Isolated atomic fulfillment fixture
The internal `settleAlchemyTestnetFixture` helper additionally requires
`ALCHEMY_TESTNET_FIXTURE_SETTLEMENT_ENABLED=true` and the existing staging
claim gate. It accepts only the dedicated dummy product and variant, verifies
the exact reserved dummy-key count under lock, and commits the event claim
and delivery atomically. It refuses unrelated stock, and does not send email
or expose a public route. Both switches remain disabled in deployments.
The isolated PGlite/mocked-RPC test verifies gated delivery and concurrent
replay; a real testnet transfer and multi-connection database test are still
required before any customer-facing crypto checkout.
