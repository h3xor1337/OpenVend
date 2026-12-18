# Hexor payment staging
No new checkout uses a live payment endpoint. Keep all migrated products hidden until coordinated cutover.

## PayPal sandbox (Goods & Services)
In PayPal Developer Dashboard (https://developer.paypal.com/dashboard/), switch to Sandbox, create an app for a sandbox business account, and register the HTTPS endpoint
`https://openvend-staging.up.railway.app/api/webhooks/paypal` for CHECKOUT.ORDER.APPROVED and PAYMENT.CAPTURE.COMPLETED. In Railway **staging** service variables, enter:
- PAYPAL_SANDBOX_CLIENT_ID
- PAYPAL_SANDBOX_CLIENT_SECRET
- PAYPAL_SANDBOX_MERCHANT_ID (sandbox business account's merchant ID)
- PAYPAL_SANDBOX_WEBHOOK_ID
- PAYPAL_SANDBOX_ENABLED=true only once the other values are configured.

Do not commit credentials, use live credentials, or send credentials through chat. Test with a sandbox personal buyer account. Approval alone cannot release stock; the server captures and reads the PayPal order, verifying purchase unit, merchant, exact charge, currency and completed final capture before fulfillment.

## NOWPayments sandbox
Use an account at https://account-sandbox.nowpayments.io/ and its sandbox API key and IPN secret. In OpenVend admin payment settings, enter the sandbox API key and IPN secret, enable NOWPayments, and configure
`https://openvend-staging.up.railway.app/api/webhooks/nowpayments` as IPN callback. Set Railway staging NOWPAYMENTS_SANDBOX_ENABLED=true only after configuring credentials. Verify the merchant coin list contains usdterc20 and usdcbsc; unsupported coins remain unavailable. Sandbox is not maintained in sync with live API; verify actual provider compatibility separately before any cutover approval. Never send real coins to sandbox addresses.

## Verification
`npm test`, `npm run typecheck` (run `npx next typegen` first), and
`node --import tsx scripts/verify-sandbox-payments.ts`.
The last command uses an isolated in-memory PGlite database, synthetic inventory and mocked PayPal responses. It does not access Railway, production credentials, real stock or the provider. Single-engine PGlite cannot establish multi-connection Postgres concurrency guarantees. Actual credential-backed provider sandbox and mail delivery remain separate tests.

## Automated payment regression gate and reports

Run `npm run verify:payments` for a consolidated report (each check runs even
if another check fails; exit nonzero on any failure). The suite regenerates
Next.js route types, typechecks, runs unit tests, RPC mocks, isolated claim
and fulfillment tests, and sandbox payment/inventory/email regression tests.
It uses dummy configuration, not deployed payment secrets. GitHub Actions
runs it for main pushes and PRs and writes a job summary; the Railway Docker
builder runs the same suite before building the app. A regression prevents
the candidate Docker image from being built. Never treat mocked-provider tests
as proof of real settlement or actual inbox delivery. The testnet transactions,
real PostgreSQL multi-connection races, Brevo order-delivery proof and secure
inventory cutover rehearsal remain separate acceptance gates.

The `postgres-concurrency` GitHub Actions job provisions a fresh loopback-only
PostgreSQL 16 service with synthetic credentials. It refuses nonempty databases
and does not read Railway DATABASE_URL. Its fixture exercises independent
connections, a deliberately locked inventory row, six competing checkouts,
six concurrent finalization attempts and late payment against reallocated
stock. No provider credentials or real inventory are used. Require actual CI
success before attributing a PostgreSQL race-test pass to a commit.
