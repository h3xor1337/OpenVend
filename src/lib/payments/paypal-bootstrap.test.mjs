import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapPaypalSandbox } from "./paypal-bootstrap.ts";

test("sandbox bootstrap registers only the correct hook, discovers merchant without capture, and reuses it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hexor-paypal-test-"));
  const old = { ...process.env };
  const fetchOld = globalThis.fetch;
  const url = "https://openvend-staging.up.railway.app/api/webhooks/paypal";
  const hook = { id: "HOOK1", url, event_types: [{ name: "CHECKOUT.ORDER.APPROVED" }, { name: "PAYMENT.CAPTURE.COMPLETED" }] };
  let registered = false, orders = 0;
  try {
    Object.assign(process.env, { PAYPAL_SANDBOX_AUTO_SETUP: "true", RAILWAY_ENVIRONMENT_NAME: "staging",
      APP_URL: "https://openvend-staging.up.railway.app", DATA_DIR: dir,
      PAYPAL_SANDBOX_CLIENT_ID: "test-id", PAYPAL_SANDBOX_CLIENT_SECRET: "test-secret",
      PAYPAL_SANDBOX_MERCHANT_ID: "", PAYPAL_SANDBOX_WEBHOOK_ID: "", PAYPAL_SANDBOX_ENABLED: "false" });
    globalThis.fetch = async (input, options) => {
      assert(String(input).startsWith("https://api-m.sandbox.paypal.com/"));
      assert(!String(input).endsWith("/capture"));
      if (String(input).endsWith("/oauth2/token")) return Response.json({ access_token: "test-token" });
      if (String(input).endsWith("/notifications/webhooks")) {
        if (options.method === "POST") {
          assert.equal(JSON.parse(options.body).url, url);
          registered = true;
          return Response.json(hook);
        }
        return Response.json({ webhooks: registered ? [hook] : [] });
      }
      if (String(input).endsWith("/v2/checkout/orders")) {
        orders++;
        return Response.json({ id: "ORDER1" });
      }
      if (String(input).endsWith("/v2/checkout/orders/ORDER1")) return Response.json({ purchase_units: [{ payee: { merchant_id: "MERCHANT1" } }] });
      throw new Error("unexpected API path");
    };
    await bootstrapPaypalSandbox();
    assert.equal(process.env.PAYPAL_SANDBOX_MERCHANT_ID, "MERCHANT1");
    assert.equal(process.env.PAYPAL_SANDBOX_WEBHOOK_ID, "HOOK1");
    assert.equal(process.env.PAYPAL_SANDBOX_ENABLED, "false");
    await bootstrapPaypalSandbox();
    assert.equal(orders, 1);
    process.env.RAILWAY_ENVIRONMENT_NAME = "production";
    globalThis.fetch = async () => { throw new Error("must not call provider in production"); };
    await bootstrapPaypalSandbox();
  } finally {
    globalThis.fetch = fetchOld;
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
    await rm(dir, { recursive: true, force: true });
  }
});
