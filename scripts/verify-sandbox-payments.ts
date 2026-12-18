/** Isolated in-memory database; no Railway, real stock, provider or email network. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { POST as cryptoWebhook } from "../src/app/api/webhooks/nowpayments/route";
import { createCryptoPayment, sortKeysDeep } from "../src/lib/payments/nowpayments";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq, and } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { createPendingOrder, releaseExpiredReservations, getOrderByAccessToken, cancelPendingOrder } from "../src/lib/orders";
import { paypalProvider, reconcilePaypalOrder, verifyPaypalWebhook } from "../src/lib/payments/paypal";
import { resendDeliveryEmail } from "../src/lib/delivery";
import { encryptSecret } from "../src/lib/crypto";
import { applyNowPaymentsStatus } from "../src/lib/payments/nowpayments-status";

async function main() {
  const pg = new PGlite();
  const db = drizzle(pg, { schema, casing: "snake_case" });
  const globals = globalThis as unknown as { webshopDb: unknown; webshopDbSchema: unknown };
  globals.webshopDb = db;
  globals.webshopDbSchema = schema;
  const originalFetch = globalThis.fetch;
  const previous = { ...process.env };
  try {
    // All configuration here is deliberately fake; fetch rejects every unrecognized request.
    Object.assign(process.env, {
      DATABASE_URL: "postgres://dummy:dummy@invalid.invalid/dummy", APP_SECRET: "dummy-secret-for-local-tests-only",
      APP_URL: "https://example.invalid", PAYPAL_SANDBOX_ENABLED: "true", PAYPAL_SANDBOX_CLIENT_ID: "dummy",
      PAYPAL_SANDBOX_CLIENT_SECRET: "dummy", PAYPAL_SANDBOX_MERCHANT_ID: "merchant", PAYPAL_SANDBOX_WEBHOOK_ID: "dummy",
      NOWPAYMENTS_SANDBOX_ENABLED: "true",
    });
    const files = (await readdir("drizzle")).filter(name => /^\d+.*\.sql$/.test(name)).sort();
    for (const file of files) {
      if (file.startsWith("0013")) await db.insert(schema.shops).values({ id: "dummy-shop", name: "Hexor Services", currency: "USD" });
      await pg.exec(await readFile("drizzle/" + file, "utf8"));
    }
    const shop = (await db.select().from(schema.shops))[0]!;
    const [product] = await db.insert(schema.products).values({
      shopId: shop.id, name: "Dummy", slug: "dummy", visibility: "hidden", deliveryType: "serials",
      serviceInstructions: "Dummy redemption instructions",
    }).returning();
    assert(product);
    const [variant] = await db.insert(schema.productVariants).values({
      shopId: shop.id, productId: product.id, name: "Dummy variant", priceCents: 1000,
    }).returning();
    assert(variant);
    await db.insert(schema.stockItems).values(Array.from({ length: 3 }, (_, i) => ({
      shopId: shop.id, productId: product.id, variantId: variant.id, content: "DUMMY-" + i,
    })));
    const input = { shop, product, variant, quantity: 1, email: "dummy@example.invalid",
      context: { ipAddress: null, country: null, userAgent: null }, coupon: null, discountCents: 0 };
    async function order(provider: string, id: string) {
      const row = await createPendingOrder(input);
      await db.insert(schema.payments).values({
        shopId: shop.id, orderId: row.id, provider, externalId: id, amountCents: 1000, currency: "USD",
        status: "created", providerData: provider === "nowpayments" ? {
          payAddress: "dummy", payAmount: "10.000001", payCurrency: "usdcbsc", network: "bsc", payinExtraId: null, expiresAt: null,
        } : null,
      });
      await db.update(schema.orders).set({ paymentProvider: provider }).where(eq(schema.orders.id, row.id));
      return row;
    }
    const paypal = await order("paypal", "PAYPAL1");
    let remoteStatus = "APPROVED", captureCount = 0, signatureValid = false;
    let wrongAmount = false;
    globalThis.fetch = async (url, init) => {
      const address = String(url);
      assert(address.startsWith("https://api-m.sandbox.paypal.com/"), "no real network calls");
      if (address.endsWith("/oauth2/token")) return Response.json({ access_token: "fake" });
      if (address.endsWith("/v2/checkout/orders")) {
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.intent, "CAPTURE");
        assert.equal(body.purchase_units[0].amount.value, "10.00");
        assert.equal(body.purchase_units[0].custom_id, paypal.id);
        return Response.json({ id: "PAYPAL1", links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL1" }] });
      }
      if (address.endsWith("/verify-webhook-signature")) return Response.json({ verification_status: signatureValid ? "SUCCESS" : "FAILURE" });
      if (address.endsWith("/capture")) {
        assert.equal(init?.method, "POST");
        captureCount++;
        remoteStatus = "COMPLETED";
        return Response.json({ status: "COMPLETED" });
      }
      assert(address.endsWith("/PAYPAL1"));
      return Response.json({ id: "PAYPAL1", intent: "CAPTURE", status: remoteStatus, purchase_units: [{
        reference_id: paypal.id, custom_id: paypal.id, payee: { merchant_id: "merchant" },
        amount: { value: "10.00", currency_code: "USD" }, payments: { captures: [{
          id: "CAPTURE1", status: "COMPLETED", final_capture: true,
          amount: { value: wrongAmount ? "9.99" : "10.00", currency_code: "USD" },
        }] },
      }] });
    };
    const checkout = await paypalProvider.createCheckout(shop, {
      orderId: paypal.id, orderNumber: paypal.orderNumber, accessToken: paypal.accessToken, email: paypal.email,
      totalCents: 1000, currency: "USD", productSummary: "Dummy", reservationExpiresAtMs: Date.now() + 10000,
    });
    assert.equal(checkout.externalId, "PAYPAL1");
    const headers = new Headers(Object.fromEntries(["transmission-id", "transmission-time", "cert-url", "auth-algo", "transmission-sig"].map(key => ["paypal-" + key, "dummy"])));
    assert.equal(await verifyPaypalWebhook(headers, {}), false);
    signatureValid = true;
    assert.equal(await verifyPaypalWebhook(headers, {}), true);
    await reconcilePaypalOrder("PAYPAL1", true, "wrong-token");
    assert.equal(captureCount, 0);
    assert.deepEqual((await getOrderByAccessToken(paypal.accessToken))?.items[0]?.serials, []);
    wrongAmount = true;
    await reconcilePaypalOrder("PAYPAL1", true, paypal.accessToken);
    assert.equal(captureCount, 1);
    assert.equal((await getOrderByAccessToken(paypal.accessToken))?.status, "pending");
    wrongAmount = false;
    await reconcilePaypalOrder("PAYPAL1", false);
    await reconcilePaypalOrder("PAYPAL1", false);
    assert.equal(captureCount, 1);
    const paid = await getOrderByAccessToken(paypal.accessToken);
    assert.equal(paid?.status, "delivered");
    assert.equal(paid?.items[0]?.serials.length, 1);
    assert.equal(paid?.items[0]?.serviceInstructions, "Dummy redemption instructions");
    console.log("PASS PayPal signature, wrong token, wrong amount, capture, delivery and replay (mock API)");
    assert.equal(paid?.deliveryEmailStatus, "not_configured");
    assert.match((await resendDeliveryEmail(paypal.id)) ?? "", /Configure/);
    assert.equal((await getOrderByAccessToken(paypal.accessToken))?.deliveryEmailAcceptedAt, null);
    const originalProviderFetch = globalThis.fetch;
    await db.update(schema.shops).set({ emailProvider: "resend", smtpFrom: "Hexor <orders@example.invalid>", resendApiKeyEnc: encryptSecret("dummy") }).where(eq(schema.shops.id, shop.id));
    let emailCount = 0, failEmail = true;
    globalThis.fetch = async (url, init) => {
      if (String(url) !== "https://api.resend.com/emails") return originalProviderFetch(url, init);
      emailCount++;
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.to, ["dummy@example.invalid"]);
      assert.match(body.subject, /Your order #/);
      assert.match(body.text, /DUMMY-/);
      assert.match(body.text, /Dummy redemption instructions/);
      assert.match(body.text, /https:\/\/example.invalid\/order\//);
      return failEmail ? Response.json({ message: "mock failure" }, { status: 503 }) : Response.json({ id: "mock-email" });
    };
    assert.match((await resendDeliveryEmail(paypal.id)) ?? "", /Sending failed/);
    assert.equal((await getOrderByAccessToken(paypal.accessToken))?.deliveryEmailStatus, "failed");
    failEmail = false;
    assert.equal(await resendDeliveryEmail(paypal.id), null);
    const emailAccepted = await getOrderByAccessToken(paypal.accessToken);
    assert.equal(emailAccepted?.deliveryEmailStatus, "accepted");
    assert(emailAccepted?.deliveryEmailAcceptedAt);
    assert.equal(emailCount, 2);
    await reconcilePaypalOrder("PAYPAL1", false);
    assert.equal(emailCount, 2);
    const crypto = await order("nowpayments", "CRYPTO1");
    const meta = { paymentId: "CRYPTO1", actuallyPaid: "10.000001", payCurrency: "usdcbsc", priceAmount: "10.00", priceCurrency: "usd" };
    await applyNowPaymentsStatus(crypto.id, "finished", { ...meta, paymentId: "OTHER" });
    assert.equal((await getOrderByAccessToken(crypto.accessToken))?.status, "pending");
    const ipnSecret = "fake-ipn-key";
    const [cryptoShop] = await db.update(schema.shops).set({
      nowpaymentsApiKeyEnc: encryptSecret("fake-api-key"), nowpaymentsIpnSecretEnc: encryptSecret(ipnSecret),
    }).where(eq(schema.shops.id, shop.id)).returning();
    assert(cryptoShop);
    let remotePaymentId = "CRYPTO1", remoteOrderId = crypto.id;
    const emailFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const address = String(url);
      if (!address.startsWith("https://api-sandbox.nowpayments.io/v1/")) return emailFetch(url, init);
      assert.equal(new Headers(init?.headers).get("x-api-key"), "fake-api-key");
      if (address.endsWith("/merchant/coins")) return Response.json({ selectedCurrencies: ["usdterc20", "usdcbsc", "usdttrc20"] });
      if (address.endsWith("/payment")) {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.case, "success");
        assert.equal(body.order_id, crypto.id);
        assert.equal(body.pay_currency, "usdcbsc");
        return Response.json({ payment_id: "CRYPTO1", order_id: crypto.id, payment_status: "finished", pay_address: "fake", pay_amount: "10.000001", pay_currency: "usdcbsc" });
      }
      assert(address.endsWith("/payment/CRYPTO1"));
      return Response.json({ payment_id: remotePaymentId, order_id: remoteOrderId, payment_status: "finished",
        actually_paid: "10.000001", pay_currency: "usdcbsc", price_amount: "10.00", price_currency: "usd" });
    };
    const checkoutInput = { orderId: crypto.id, orderNumber: crypto.orderNumber, accessToken: crypto.accessToken,
      email: crypto.email, totalCents: 1000, currency: "USD", productSummary: "Dummy", reservationExpiresAtMs: Date.now() + 10000 };
    const cryptoSession = await createCryptoPayment(cryptoShop, checkoutInput, "usdcbsc");
    assert.equal(cryptoSession.status, "waiting");
    await assert.rejects(createCryptoPayment(cryptoShop, checkoutInput, "usdttrc20"), /not available/);
    const ipn = { payment_id: "CRYPTO1", order_id: crypto.id, payment_status: "finished" };
    const body = JSON.stringify(ipn);
    const signature = createHmac("sha512", ipnSecret).update(JSON.stringify(sortKeysDeep(ipn))).digest("hex");
    const request = (sig: string) => new Request("https://example.invalid/api/webhooks/nowpayments", {
      method: "POST", headers: { "x-nowpayments-sig": sig }, body,
    });
    assert.equal((await cryptoWebhook(request("invalid"))).status, 401);
    remotePaymentId = "OTHER";
    assert.equal((await cryptoWebhook(request(signature))).status, 503);
    remotePaymentId = "CRYPTO1"; remoteOrderId = "OTHER";
    assert.equal((await cryptoWebhook(request(signature))).status, 503);
    assert.equal((await getOrderByAccessToken(crypto.accessToken))?.status, "pending");
    remoteOrderId = crypto.id;
    assert.equal((await cryptoWebhook(request(signature))).status, 200);
    assert.equal((await cryptoWebhook(request(signature))).status, 200);
    console.log("PASS sandbox crypto creation, allowed asset, signature, provider identity mismatch, settlement and replay (mock API)");
    await applyNowPaymentsStatus(crypto.id, "partially_paid", meta);
    const cryptoPaid = await getOrderByAccessToken(crypto.accessToken);
    assert.equal(cryptoPaid?.status, "delivered");
    assert.equal(cryptoPaid?.deliveryEmailStatus, "accepted");
    assert.equal(emailCount, 3);
    console.log("PASS missing provider, failed send, admin resend, automatic email, and payment replay (mock email)");
    assert.equal(cryptoPaid?.items[0]?.serials.length, 1);
    assert.notEqual(cryptoPaid?.items[0]?.serials[0], paid?.items[0]?.serials[0]);
    console.log("PASS crypto payment binding, delivery, duplicate/reordered status");
    const expiring = await createPendingOrder(input);
    await assert.rejects(createPendingOrder(input), /Not enough stock/);
    await db.update(schema.orders).set({ reservationExpiresAt: new Date(0) }).where(eq(schema.orders.id, expiring.id));
    assert.equal(await releaseExpiredReservations(), 1);
    const contenders = await Promise.allSettled([createPendingOrder(input), createPendingOrder(input)]);
    assert.equal(contenders.filter(result => result.status === "fulfilled").length, 1);
    const winner = contenders.find(result => result.status === "fulfilled");
    assert(winner?.status === "fulfilled");
    assert(await cancelPendingOrder(winner.value.id));
    const bad = await order("nowpayments", "CRYPTO2");
    await applyNowPaymentsStatus(bad.id, "finished", { ...meta, paymentId: "CRYPTO2", payCurrency: "usdterc20" });
    assert.equal((await getOrderByAccessToken(bad.accessToken))?.status, "requires_review");
    assert.deepEqual((await getOrderByAccessToken(bad.accessToken))?.items[0]?.serials, []);
    assert.equal((await db.select().from(schema.stockItems).where(and(eq(schema.stockItems.variantId, variant.id), eq(schema.stockItems.status, "delivered")))).length, 2);
    await db.update(schema.orders).set({ reservationExpiresAt: new Date(0) }).where(eq(schema.orders.id, bad.id));
    await releaseExpiredReservations();
    assert.equal((await getOrderByAccessToken(bad.accessToken))?.status, "requires_review");
    const afterReview = await createPendingOrder(input);
    assert(await cancelPendingOrder(afterReview.id));
    console.log("PASS stock exhaustion, expiry, competing reservations (single-engine PGlite), cancellation and wrong network");
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    delete (globalThis as unknown as { webshopDb?: unknown }).webshopDb;
    delete (globalThis as unknown as { webshopDbSchema?: unknown }).webshopDbSchema;
    await pg.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
