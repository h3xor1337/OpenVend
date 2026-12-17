import { createHash } from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { join } from "node:path";

const API = "https://api-m.sandbox.paypal.com";
const STAGING = "https://openvend-staging.up.railway.app";
const WEBHOOK = STAGING + "/api/webhooks/paypal";
const EVENTS = ["CHECKOUT.ORDER.APPROVED", "PAYMENT.CAPTURE.COMPLETED"];
type Hook = { id?: string; url?: string; event_types?: { name?: string }[] };
type Order = { id?: string; purchase_units?: { payee?: { merchant_id?: string } }[] };
type Cache = { fingerprint: string; merchantId: string };

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

/** Only runs when explicitly opted in, on the designated staging service.
 * Neither the sandbox probe order nor this routine captures payment.
 * Never prints client credentials, IDs, remote bodies, or access tokens.
 */
export async function bootstrapPaypalSandbox(): Promise<void> {
  if (process.env.PAYPAL_SANDBOX_AUTO_SETUP !== "true" ||
      process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" ||
      process.env.APP_URL?.replace(/\/$/, "") !== STAGING) return;
  const clientId = process.env.PAYPAL_SANDBOX_CLIENT_ID?.trim();
  const secret = process.env.PAYPAL_SANDBOX_CLIENT_SECRET?.trim();
  if (!clientId || !secret) {
    console.warn("[paypal setup] sandbox credentials missing");
    return;
  }
  let stage = "authentication";
  try {
    const auth = await fetch(API + "/v1/oauth2/token", {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(clientId + ":" + secret).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials", signal: AbortSignal.timeout(10_000), cache: "no-store",
    });
    if (!auth.ok) throw new Error("HTTP " + auth.status);
    const { access_token } = await auth.json() as { access_token?: string };
    if (!access_token) throw new Error("missing token");
    console.info("[paypal setup] sandbox authentication succeeded");
    async function request<T>(path: string, body?: unknown, key?: string): Promise<T> {
      const response = await fetch(API + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json",
          Prefer: "return=representation", ...(key ? { "PayPal-Request-Id": key } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000), cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json() as T;
    }
    const fingerprint = createHash("sha256").update(clientId).digest("hex");
    const key = (label: string) => createHash("sha256").update(fingerprint + label).digest("hex").slice(0, 36);
    stage = "webhook list";
    const list = await request<{ webhooks?: Hook[] }>("/v1/notifications/webhooks");
    if (!Array.isArray(list.webhooks)) throw new Error("invalid webhook list");
    const matching = list.webhooks.filter(h => h.url === WEBHOOK);
    let hook = matching.find(h => EVENTS.every(e => h.event_types?.some(t => t.name === e || t.name === "*")));
    if (!hook && matching.length) throw new Error("existing webhook missing required events");
    if (!hook) {
      stage = "webhook registration";
      hook = await request<Hook>("/v1/notifications/webhooks", {
        url: WEBHOOK, event_types: EVENTS.map(name => ({ name })),
      }, key("hexor-webhook"));
    }
    if (!validId(hook.id) || hook.url !== WEBHOOK ||
        !EVENTS.every(e => hook.event_types?.some(t => t.name === e || t.name === "*"))) throw new Error("unverified webhook");
    if (process.env.PAYPAL_SANDBOX_WEBHOOK_ID && process.env.PAYPAL_SANDBOX_WEBHOOK_ID !== hook.id)
      throw new Error("configured webhook differs");
    console.info("[paypal setup] required sandbox webhook verified");
    stage = "merchant identity";
    const dataDir = process.env.DATA_DIR || "./data";
    const cachePath = join(dataDir, "paypal-sandbox-bootstrap.json");
    let cached: Cache | null = null;
    try { cached = JSON.parse(await readFile(cachePath, "utf8")) as Cache; } catch { /* first setup */ }
    let merchantId = cached?.fingerprint === fingerprint && validId(cached.merchantId) ? cached.merchantId : null;
    if (!merchantId) {
      // Unapproved sandbox order solely to obtain the authenticated merchant identity.
      // There is no local order, buyer, capture request or inventory reservation.
      const probe = await request<Order>("/v2/checkout/orders", {
        intent: "CAPTURE", purchase_units: [{ amount: { currency_code: "USD", value: "1.00" } }],
      }, key("hexor-merchant-probe"));
      if (!validId(probe.id)) throw new Error("invalid sandbox order response");
      const details = await request<Order>("/v2/checkout/orders/" + encodeURIComponent(probe.id));
      const found = details.purchase_units?.[0]?.payee?.merchant_id;
      if (!validId(found)) throw new Error("merchant identity unavailable");
      merchantId = found;
      await mkdir(dataDir, { recursive: true });
      const tmp = cachePath + "." + process.pid + ".tmp";
      await writeFile(tmp, JSON.stringify({ fingerprint, merchantId }), { mode: 0o600 });
      await rename(tmp, cachePath);
    }
    if (process.env.PAYPAL_SANDBOX_MERCHANT_ID && process.env.PAYPAL_SANDBOX_MERCHANT_ID !== merchantId)
      throw new Error("configured merchant differs");
    process.env.PAYPAL_SANDBOX_WEBHOOK_ID = hook.id;
    process.env.PAYPAL_SANDBOX_MERCHANT_ID = merchantId;
    console.info("[paypal setup] sandbox merchant verified; configuration ready");
  } catch (error) {
    // No upstream response bodies or secret values are logged.
    const message = error instanceof Error ? error.message : "";
    const status = /^HTTP \d{3}$/.test(message) ? " (" + message + ")" : "";
    console.warn("[paypal setup] failed at " + stage + status);
    // Fail closed even if manually entered IDs exist.
    process.env.PAYPAL_SANDBOX_ENABLED = "false";
  }
}
