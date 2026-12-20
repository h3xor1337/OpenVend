import { migrate } from "drizzle-orm/node-postgres/migrator";

import { prunePageViews } from "@/lib/analytics";
import { getDb } from "@/lib/db";
import { releaseExpiredReservations } from "@/lib/orders";

const MIGRATIONS_FOLDER = "./drizzle";
const RESERVATION_CLEANUP_INTERVAL_MS = 60_000;
const ANALYTICS_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface GlobalWithStartup {
  webshopStartupDone?: boolean;
}

const globalWithStartup = globalThis as GlobalWithStartup;

/** Runs pending migrations and starts the maintenance loop, once per boot. */
export async function runStartupTasks(): Promise<void> {
  if (globalWithStartup.webshopStartupDone === true) {
    return;
  }
  globalWithStartup.webshopStartupDone = true;

  await migrate(getDb(), { migrationsFolder: MIGRATIONS_FOLDER });
  console.info("[startup] database migrations applied");

  if (process.env.PAYPAL_SANDBOX_AUTO_SETUP === "true") {
    const { bootstrapPaypalSandbox } = await import("@/lib/payments/paypal-bootstrap");
    await bootstrapPaypalSandbox();
  }

  if (process.env.PAYPAL_SANDBOX_WALLET_FIXTURE === "true") {
    try {
      const { preparePaypalWalletFixture } = await import("@/lib/payments/paypal-smoke");
      await preparePaypalWalletFixture();
    } catch { console.warn("[paypal wallet test] fixture setup failed"); }
  }

  if (process.env.PAYPAL_SANDBOX_SMOKE_TEST === "true") {
    // Do not block the HTTP listener: the provider will call our signed webhook.
    setTimeout(() => {
      void import("@/lib/payments/paypal-smoke").then(({ runPaypalSandboxSmoke }) => runPaypalSandboxSmoke())
        .catch(() => console.warn("[paypal smoke] startup failed"));
    }, 2000).unref();
  }

  if (process.env.RAILWAY_ENVIRONMENT_NAME === "staging" && process.env.ALCHEMY_TESTNET_API_KEY) {
    void import("@/lib/payments/alchemy-rpc").then(({ probeAlchemyTestnets }) => probeAlchemyTestnets())
      .catch(() => console.warn("[alchemy testnet] startup probe failed"));
  }

  if (process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_ENABLED === "true") {
    // Bounded one-shot setup/verification. No public endpoints or live payment changes.
    void import("@/lib/payments/alchemy-live-fixture").then(async ({prepareSepoliaUsdcFixture}) => {
      const outcome = await prepareSepoliaUsdcFixture();
      console.info("[alchemy sepolia fixture] " + outcome);
    }).catch(() => console.warn("[alchemy sepolia fixture] setup or verification failed"));
  }

  if (process.env.STOCK_MIGRATION_REHEARSAL_ENABLED === "true") {
    void import("@/lib/stock-migration-rehearsal").then(async ({rehearseStockMigration}) => {
      const outcome=await rehearseStockMigration();
      console.info("[stock migration rehearsal] "+outcome);
    }).catch(()=>console.warn("[stock migration rehearsal] failed"));
  }

  if (process.env.BINANCE_READONLY_PROBE_ENABLED === "true") {
    void import("@/lib/payments/binance-readonly").then(({probeBinanceReadOnly})=>probeBinanceReadOnly())
      .catch(()=>console.warn("[binance read-only] startup probe failed"));
  }

  let lastAnalyticsPruneMs = 0;
  const cleanupTimer = setInterval(() => {
    releaseExpiredReservations()
      .then((expiredCount) => {
        if (expiredCount > 0) {
          console.info(`[orders] expired ${expiredCount} unpaid order(s), stock released`);
        }
      })
      .catch((cleanupError: unknown) => {
        console.error("[orders] reservation cleanup failed", cleanupError);
      });

    if (Date.now() - lastAnalyticsPruneMs > ANALYTICS_PRUNE_INTERVAL_MS) {
      lastAnalyticsPruneMs = Date.now();
      prunePageViews().catch((pruneError: unknown) => {
        console.error("[analytics] pageview pruning failed", pruneError);
      });
    }
  }, RESERVATION_CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();
}
