import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { handleOrderPaid } from "@/lib/delivery";
import { cancelPendingOrder, markOrderRequiresReview } from "@/lib/orders";
import { cryptoSettlementMatches } from "./settlement";
import { isHexorCryptoCoin } from "./crypto-coins";

export interface NowPaymentsStatusMeta {
  paymentId?: string | null;
  actuallyPaid?: string | null;
  payCurrency?: string | null;
  priceAmount?: string | null;
  priceCurrency?: string | null;
}

/** Both signed IPN and authenticated polling must bind the exact payment and quote. */
export async function applyNowPaymentsStatus(
  orderId: string, paymentStatus: string, meta: NowPaymentsStatusMeta = {},
): Promise<void> {
  if (process.env.NOWPAYMENTS_SANDBOX_ENABLED !== "true" || !meta.paymentId) return;
  const db = getDb();
  const rows = await db.select().from(schema.payments).where(and(
    eq(schema.payments.provider, "nowpayments"), eq(schema.payments.orderId, orderId),
    eq(schema.payments.externalId, meta.paymentId))).limit(2);
  if (rows.length !== 1) return;
  const payment = rows[0]!;
  const order = await db.query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  if (!order || order.paymentProvider !== "nowpayments" || order.shopId !== payment.shopId ||
    payment.amountCents !== order.totalCents || payment.currency !== order.currency ||
    ["delivered", "refunded", "requires_review"].includes(order.status)) return;
  const quote = payment.providerData;
  if (paymentStatus === "finished") {
    if (!quote || !isHexorCryptoCoin(quote.payCurrency) ||
      !cryptoSettlementMatches({ amountCents: payment.amountCents, currency: payment.currency,
        payCurrency: quote.payCurrency, payAmount: quote.payAmount }, meta)) {
      await markOrderRequiresReview(orderId, "Crypto settlement did not match the stored amount, asset and network.");
      return;
    }
    await handleOrderPaid(orderId, "nowpayments");
  } else if (paymentStatus === "partially_paid") {
    await markOrderRequiresReview(orderId, "Crypto payment is incomplete; merchant review required.");
  } else if (paymentStatus === "failed" || paymentStatus === "refunded" || paymentStatus === "expired") {
    await cancelPendingOrder(orderId, paymentStatus === "expired" ? "expired" : "cancelled");
  }
  // Avoid overwriting a completed payment with a stale event arriving concurrently.
  await db.update(schema.payments).set({ status: paymentStatus, updatedAt: new Date() })
    .where(and(eq(schema.payments.id, payment.id), eq(schema.payments.status, payment.status)));
}
