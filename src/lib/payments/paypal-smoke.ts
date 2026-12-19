import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { createPendingOrder, getOrderByAccessToken, cancelPendingOrder } from "@/lib/orders";
import { getShop } from "@/lib/shop";
import { paypalSandboxEnabled } from "./paypal";
import { paypalOrderMatches, verifiedPaypalCapture, type PaypalOrder } from "./settlement";

const API = "https://api-m.sandbox.paypal.com";
const STAGING = "https://openvend-staging.up.railway.app";
const FIXTURE = "hexor-paypal-smoke-20261218-v1";
const DUMMY_SERIAL = "TEST-ONLY-NOT-A-REAL-LICENSE";
const INSTRUCTIONS = "Sandbox test only. No real product or license.";

/** Opt-in, one-shot, hidden synthetic order. Never uses a real card or stock.
 * Do not call reconciliation directly: only the genuine signed webhook may
 * deliver this test order. The product's unique slug prevents repeat attempts.
 */
export async function runPaypalSandboxSmoke(): Promise<void> {
  if (process.env.PAYPAL_SANDBOX_SMOKE_TEST !== "true" ||
      process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" ||
      process.env.APP_URL?.replace(/\/$/, "") !== STAGING ||
      !paypalSandboxEnabled()) return;
  let stage = "preflight";
  try {
    const db = getDb();
    const shop = await getShop();
    if (!shop || shop.currency !== "USD") throw new Error("shop must use USD");
    // Do not notify an existing external email/Discord integration.
    if (shop.smtpFrom || shop.discordWebhookUrl) {
      console.warn("[paypal smoke] skipped: external notification configuration present");
      return;
    }
    const existing = await db.query.products.findFirst({ where: eq(schema.products.slug, FIXTURE) });
    if (existing) { console.info("[paypal smoke] one-shot fixture already exists; no repeat transaction"); return; }
    const clientId = process.env.PAYPAL_SANDBOX_CLIENT_ID;
    const secret = process.env.PAYPAL_SANDBOX_CLIENT_SECRET;
    const merchantId = process.env.PAYPAL_SANDBOX_MERCHANT_ID;
    if (!clientId || !secret || !merchantId) throw new Error("configuration missing");
    stage = "authentication";
    const auth = await fetch(API + "/v1/oauth2/token", {
      method: "POST", headers: { Authorization: "Basic " + Buffer.from(clientId + ":" + secret).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(10000), cache: "no-store",
    });
    if (!auth.ok) throw new Error("HTTP " + auth.status);
    const { access_token } = await auth.json() as { access_token?: string };
    if (!access_token) throw new Error("token missing");
    async function request(path: string, body?: unknown, requestId?: string): Promise<PaypalOrder> {
      const res = await fetch(API + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json",
          Prefer: "return=representation", ...(requestId ? { "PayPal-Request-Id": requestId } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000), cache: "no-store",
      });
      if (!res.ok) {
        const problem = await res.json().catch(() => ({})) as { name?: string; details?: { issue?: string }[] };
        const issue = problem.details?.[0]?.issue ?? problem.name ?? "";
        throw new Error("HTTP " + res.status + (/^[A-Z_]{1,80}$/.test(issue) ? " " + issue : ""));
      }
      return await res.json() as PaypalOrder;
    }
    stage = "create dummy fixture";
    const fixture = await db.transaction(async tx => {
      const [product] = await tx.insert(schema.products).values({ shopId: shop.id, name: "PayPal sandbox test (not for sale)",
        slug: FIXTURE, visibility: "hidden", deliveryType: "serials", serviceInstructions: INSTRUCTIONS }).onConflictDoNothing().returning();
      if (!product) return null;
      const [variant] = await tx.insert(schema.productVariants).values({ shopId: shop.id, productId: product.id, name: "Dummy", priceCents: 100, maxQuantity: 1 }).returning();
      if (!variant) throw new Error("variant missing");
      await tx.insert(schema.stockItems).values({ shopId: shop.id, productId: product.id, variantId: variant.id, content: DUMMY_SERIAL });
      return { product, variant };
    });
    if (!fixture) return;
    const order = await createPendingOrder({ shop, ...fixture, quantity: 1, email: "paypal-smoke@example.invalid",
      context: { ipAddress: null, country: null, userAgent: null }, coupon: null, discountCents: 0 });
    console.info("[paypal smoke] one hidden dummy key reserved");
    stage = "create order";
    let remote: PaypalOrder;
    try {
      remote = await request("/v2/checkout/orders", {
        intent: "CAPTURE", purchase_units: [{ reference_id: order.id, custom_id: order.id,
          amount: { currency_code: "USD", value: "1.00" } }],
      }, order.id + "-o");
    } catch (error) { await cancelPendingOrder(order.id); throw error; }
    if (!remote.id || !/^[A-Z0-9]{1,40}$/i.test(remote.id)) throw new Error("invalid order response");
    const path = "/v2/checkout/orders/" + encodeURIComponent(remote.id);
    const expected = { externalId: remote.id, orderId: order.id, amountCents: 100, currency: "USD", merchantId };
    if (!paypalOrderMatches(await request(path), expected)) throw new Error("remote order mismatch");
    await db.transaction(async tx => {
      await tx.insert(schema.payments).values({ shopId: shop.id, orderId: order.id, provider: "paypal",
        externalId: remote.id!, status: "created", amountCents: 100, currency: "USD" });
      await tx.update(schema.orders).set({ paymentProvider: "paypal" }).where(eq(schema.orders.id, order.id));
    });
    stage = "sandbox test card capture";
    // Synthetic test card from PayPal's sandbox webhook lifecycle guide.
    // The base URL is hardcoded to sandbox and the amount is fixed at $1 test funds.
    try {
      await request(path + "/capture", { payment_source: { card: {
        number: "4005519200000004", expiry: "2027-12", name: "Test Buyer", security_code: "123",
      } } }, order.id + "-c");
    } catch (error) {
      // No repeat capture after an ambiguous response. Verify the order via GET.
      const current = await request(path);
      if (!verifiedPaypalCapture(current, expected)) throw error;
    }
    if (!verifiedPaypalCapture(await request(path), expected)) throw new Error("sandbox capture not completed");
    console.info("[paypal smoke] provider confirmed completed sandbox capture; waiting for signed webhook");
    stage = "signed webhook fulfillment";
    for (let i = 0; i < 24; i++) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const delivered = await getOrderByAccessToken(order.accessToken);
      if (delivered?.status === "delivered") {
        const item = delivered.items[0];
        if (delivered.items.length !== 1 || item?.serials.length !== 1 || item.serials[0] !== DUMMY_SERIAL ||
            item.serviceInstructions !== INSTRUCTIONS) throw new Error("delivery mismatch");
        console.info("[paypal smoke] PASS signed PayPal sandbox webhook delivered exactly one dummy key and instruction snapshot");
        return;
      }
    }
    console.warn("[paypal smoke] capture confirmed, signed webhook delivery not observed within 120 seconds");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.warn("[paypal smoke] failed at " + stage + (/^HTTP \d{3}( [A-Z_]{1,80})?$/.test(message) ? " (" + message + ")" : ""));
  }
}

/** One private-by-link wallet checkout fixture for explicit buyer approval.
 * No order or payment is created until a buyer actually starts checkout.
 */
export async function preparePaypalWalletFixture(): Promise<void> {
  if (process.env.PAYPAL_SANDBOX_WALLET_FIXTURE !== "true" ||
      process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" ||
      process.env.APP_URL?.replace(/\/$/, "") !== STAGING || !paypalSandboxEnabled()) return;
  const db = getDb();
  const shop = await getShop();
  if (!shop || shop.currency !== "USD" || shop.smtpFrom || shop.discordWebhookUrl) {
    console.warn("[paypal wallet test] skipped: shop or notification configuration needs review");
    return;
  }
  const slug = "paypal-wallet-test-7e925b444091";
  await db.transaction(async tx => {
    const [product] = await tx.insert(schema.products).values({ shopId: shop.id,
      name: "PayPal Sandbox Test — NOT A REAL PRODUCT",
      slug, visibility: "unlisted", deliveryType: "serials",
      description: "A $1 sandbox-only test. Use a PayPal personal sandbox buyer account. No real money or license.",
      serviceInstructions: INSTRUCTIONS }).onConflictDoNothing().returning();
    if (!product) return;
    const [variant] = await tx.insert(schema.productVariants).values({ shopId: shop.id,
      productId: product.id, name: "Dummy license", priceCents: 100, maxQuantity: 1 }).returning();
    if (!variant) throw new Error("fixture variant missing");
    await tx.insert(schema.stockItems).values({ shopId: shop.id, productId: product.id,
      variantId: variant.id, content: DUMMY_SERIAL + "-WALLET" });
  });
  console.info("[paypal wallet test] unlisted $1 sandbox-only fixture ready");
}
