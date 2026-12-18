import { z } from "zod";

import { getDb } from "@/lib/db";
import { fetchCryptoPaymentStatus, verifyNowPaymentsSignature } from "@/lib/payments/nowpayments";
import { applyNowPaymentsStatus } from "@/lib/payments/nowpayments-status";
import { getShop } from "@/lib/shop";

const ipnPayloadSchema = z.looseObject({
  payment_status: z.string(),
  order_id: z.string().nullish(),
  invoice_id: z.union([z.string(), z.number()]).nullish(),
  payment_id: z.union([z.string(), z.number()]).nullish(),
  actually_paid: z.union([z.string(), z.number()]).nullish(),
  pay_currency: z.string().nullish(),
  price_amount: z.union([z.string(), z.number()]).nullish(),
  price_currency: z.string().nullish(),
});

export async function POST(request: Request): Promise<Response> {
  const shop = await getShop();
  if (process.env.NOWPAYMENTS_SANDBOX_ENABLED !== "true" || !shop || !shop.nowpaymentsIpnSecretEnc) {
    return Response.json({ error: "NOWPayments is not configured" }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-nowpayments-sig");
  if (!verifyNowPaymentsSignature(shop, rawBody, signature)) {
    console.warn("[nowpayments] IPN signature verification failed");
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  const parsed = ipnPayloadSchema.safeParse(JSON.parse(rawBody));
  if (!parsed.success) {
    return Response.json({ error: "Unrecognized payload" }, { status: 400 });
  }
  const ipn = parsed.data;
  const orderId = ipn.order_id ?? null;

  const paymentId = ipn.payment_id == null ? null : String(ipn.payment_id);
  if (!orderId || !paymentId) return Response.json({ received: true });
  // Query the provider after signature verification rather than trusting stale IPN status.
  const payment = await getDb().query.payments.findFirst({
    where: (p, { and, eq }) => and(eq(p.provider, "nowpayments"), eq(p.orderId, orderId), eq(p.externalId, paymentId)),
  });
  if (!payment) return Response.json({ received: true });
  try {
    const remote = await fetchCryptoPaymentStatus(shop, paymentId, orderId);
    await applyNowPaymentsStatus(orderId, remote.status, { ...remote, paymentId });
    return Response.json({ received: true });
  } catch {
    return Response.json({ error: "Reconciliation failed; retry" }, { status: 503 });
  }
}
