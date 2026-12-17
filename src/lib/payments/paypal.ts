import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { handleOrderPaid } from "@/lib/delivery";
import { PaymentError, type PaymentProvider } from "./provider";
import { paypalOrderMatches, verifiedPaypalCapture, type PaypalOrder } from "./settlement";

// No production API endpoint: this integration is intentionally sandbox-only.
const API = "https://api-m.sandbox.paypal.com";
function configuration() {
  const { PAYPAL_SANDBOX_CLIENT_ID: clientId, PAYPAL_SANDBOX_CLIENT_SECRET: secret,
    PAYPAL_SANDBOX_MERCHANT_ID: merchantId, PAYPAL_SANDBOX_WEBHOOK_ID: webhookId } = process.env;
  return process.env.PAYPAL_SANDBOX_ENABLED === "true" && clientId && secret && merchantId && webhookId
    ? { clientId, secret, merchantId, webhookId } : null;
}
export function paypalSandboxEnabled(): boolean { return configuration() !== null; }

async function accessToken(): Promise<string> {
  const config = configuration();
  if (!config) throw new PaymentError("PayPal sandbox is not configured");
  const response = await fetch(API + "/v1/oauth2/token", {
    method: "POST", headers: {
      Authorization: "Basic " + Buffer.from(config.clientId + ":" + config.secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    }, body: "grant_type=client_credentials", cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json() as { access_token?: string };
  if (!response.ok || !data.access_token) throw new PaymentError("PayPal sandbox authentication failed");
  return data.access_token;
}

async function request<T>(path: string, method = "GET", body?: unknown, requestId?: string): Promise<T> {
  const token = await accessToken();
  const response = await fetch(API + path, {
    method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json",
      Prefer: "return=representation", ...(requestId ? { "PayPal-Request-Id": requestId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new PaymentError("PayPal sandbox request failed (" + response.status + ")");
  return await response.json() as T;
}

export const paypalProvider: PaymentProvider = {
  id: "paypal",
  async createCheckout(_shop, input) {
    if (input.currency.toUpperCase() !== "USD") throw new PaymentError("PayPal sandbox currently supports USD only");
    const returnUrl = env().APP_URL + "/api/paypal/return?order=" + encodeURIComponent(input.accessToken);
    const remote = await request<PaypalOrder>("/v2/checkout/orders", "POST", {
      intent: "CAPTURE",
      purchase_units: [{ reference_id: input.orderId, custom_id: input.orderId,
        amount: { currency_code: "USD", value: (input.totalCents / 100).toFixed(2) } }],
      payment_source: { paypal: { experience_context: {
        user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING",
        return_url: returnUrl, cancel_url: env().APP_URL + "/order/" + encodeURIComponent(input.accessToken),
      } } },
    }, input.orderId + "-o");
    const approval = remote.links?.find(link => link.rel === "payer-action" || link.rel === "approve")?.href;
    if (!remote.id || !approval || !["https://www.sandbox.paypal.com", "https://sandbox.paypal.com"].includes(new URL(approval).origin)) {
      throw new PaymentError("PayPal sandbox approval link unavailable");
    }
    return { externalId: remote.id, redirectUrl: approval };
  },
};

/** Only a matching order returned by the authenticated provider API can release inventory. */
export async function reconcilePaypalOrder(externalId: string, captureApproved: boolean, access?: string): Promise<void> {
  const config = configuration();
  if (!config || !/^[A-Z0-9]{1,40}$/i.test(externalId)) return;
  const db = getDb();
  const payments = await db.select().from(schema.payments).where(and(
    eq(schema.payments.provider, "paypal"), eq(schema.payments.externalId, externalId))).limit(2);
  if (payments.length !== 1) return;
  const payment = payments[0]!;
  const order = await db.query.orders.findFirst({ where: eq(schema.orders.id, payment.orderId) });
  if (!order || (access !== undefined && access !== order.accessToken) ||
    order.paymentProvider !== "paypal" || order.shopId !== payment.shopId ||
    order.totalCents !== payment.amountCents || order.currency !== payment.currency ||
    ["delivered", "refunded", "requires_review"].includes(order.status)) return;
  const expected = { externalId, orderId: order.id, amountCents: order.totalCents,
    currency: order.currency, merchantId: config.merchantId };
  const path = "/v2/checkout/orders/" + encodeURIComponent(externalId);
  let remote = await request<PaypalOrder>(path);
  if (!paypalOrderMatches(remote, expected)) return;
  if (remote.status === "APPROVED" && captureApproved && order.status === "pending" &&
    order.reservationExpiresAt && order.reservationExpiresAt.getTime() > Date.now()) {
    try { await request<PaypalOrder>(path + "/capture", "POST", {}, order.id + "-c"); }
    catch { /* A concurrent callback or transient failure may already have captured it. Re-read. */ }
    remote = await request<PaypalOrder>(path);
  }
  const captureId = verifiedPaypalCapture(remote, expected);
  if (!captureId) {
    if (remote.status === "APPROVED" && captureApproved && order.status === "pending" &&
      order.reservationExpiresAt && order.reservationExpiresAt.getTime() > Date.now()) {
      throw new PaymentError("PayPal capture not completed; retry required");
    }
    return;
  }
  await handleOrderPaid(order.id, "paypal");
  await db.update(schema.payments).set({ status: "completed", updatedAt: new Date() })
    .where(eq(schema.payments.id, payment.id));
}

export async function verifyPaypalWebhook(headers: Headers, event: unknown): Promise<boolean> {
  const config = configuration();
  if (!config) return false;
  const transmissionId = headers.get("paypal-transmission-id");
  const transmissionTime = headers.get("paypal-transmission-time");
  const certUrl = headers.get("paypal-cert-url");
  const authAlgo = headers.get("paypal-auth-algo");
  const transmissionSig = headers.get("paypal-transmission-sig");
  if (!transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig) return false;
  const result = await request<{ verification_status?: string }>("/v1/notifications/verify-webhook-signature", "POST", {
    transmission_id: transmissionId, transmission_time: transmissionTime, cert_url: certUrl,
    auth_algo: authAlgo, transmission_sig: transmissionSig, webhook_id: config.webhookId, webhook_event: event,
  });
  return result.verification_status === "SUCCESS";
}
