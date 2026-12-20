/** Run independent payment regression checks and produce a safe, auditable summary.
 * No runtime/payment credentials, network calls to providers, or real inventory.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readdirSync } from "node:fs";

const tests = readdirSync("src", { recursive: true }).filter(p => p.endsWith(".test.mjs")).sort().map(p => "src/" + p);
if (!tests.length) throw new Error("No unit tests found");
const cases = [
  ["Next.js route types", ["node_modules/next/dist/bin/next", "typegen"]],
  ["TypeScript", ["node_modules/typescript/bin/tsc", "--noEmit"]],
  ["Unit tests (all)", ["--import", "tsx", "--test", ...tests]],
  ["Alchemy RPC validation (mock)", ["--import", "tsx", "scripts/verify-alchemy-rpc.ts"]],
  ["Alchemy claims and dummy fulfillment (PGlite/mock)", ["--import", "tsx", "scripts/verify-alchemy-claims.ts"]],
  ["Sepolia USDC fixture provisioning (PGlite/mock)", ["--import", "tsx", "scripts/verify-alchemy-live-fixture.ts"]],
  ["Batch inventory migration and rollback (PGlite)", ["--import", "tsx", "scripts/verify-stock-migration.ts"]],
  ["Stock import and payment identity (PGlite)", ["--import", "tsx", "scripts/verify-stock-import.ts"]],
  ["PayPal, crypto, inventory and email regression (PGlite/mock)", ["--import", "tsx", "scripts/verify-sandbox-payments.ts"]],
];
// Deliberately do not pass through any provider credentials or database URLs.
const env = Object.fromEntries(["PATH", "Path", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"]
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
Object.assign(env, { CI: "true", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "test", DATABASE_URL: "postgres://dummy:dummy@invalid.invalid/dummy",
  APP_SECRET: "dummy-secret-for-local-tests-only", APP_URL: "https://example.invalid" });
const results = [];
for (const [name, args] of cases) {
  console.log("\n=== " + name + " ===");
  const start = Date.now();
  const run = spawnSync(process.execPath, args, { env, stdio: "inherit", timeout: 180_000 });
  const ok = run.status === 0 && !run.error;
  results.push({ name, ok, seconds: Math.round((Date.now() - start) / 1000) });
  if (!ok) console.error("FAIL:", name, run.error?.code ?? run.signal ?? run.status);
}
const summary = [
  "## OpenVend payment regression report",
  "",
  "| Check | Result | Duration |",
  "|---|---|---:|",
  ...results.map(r => `| ${r.name} | ${r.ok ? "PASS" : "FAIL"} | ${r.seconds}s |`),
  "",
  "**Scope:** isolated database and mocked providers; does not prove real testnet transfers, live payment settlement, actual inbox delivery, multi-connection PostgreSQL concurrency or production readiness.",
  "",
].join("\n");
console.log("\n" + summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (results.some(r => !r.ok)) process.exitCode = 1;
