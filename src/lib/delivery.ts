import { and, eq, inArray, lt, ne, or } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { sendDiscordSaleNotification } from "@/lib/discord";
import { isEmailConfigured, sendOrderDeliveredEmail } from "@/lib/email";
import {
  finalizeOrderPaid,
  getOrderByAccessToken,
  type FinalizeOptions,
  type FinalizeOutcome,
  type OrderWithDeliverables,
} from "@/lib/orders";
import { getShop, type Shop } from "@/lib/shop";

/**
 * Called when a payment provider confirms payment: assigns stock, then sends
 * the delivery email and Discord notification. Notification failures are
 * logged but never fail the webhook — the order page always has the goods.
 */
export async function handleOrderPaid(
  orderId: string,
  providerId: string,
  options: FinalizeOptions = {},
): Promise<FinalizeOutcome> {
  const finalizeResult = await finalizeOrderPaid(orderId, providerId, options);
  if (finalizeResult.order === null || finalizeResult.outcome === "not_found") {
    return finalizeResult.outcome;
  }
  if (finalizeResult.outcome === "already_finalized") {
    return finalizeResult.outcome;
  }

  const shop = await getShop();
  const fullOrder = await getOrderByAccessToken(finalizeResult.order.accessToken);
  if (!shop || !fullOrder) {
    return finalizeResult.outcome;
  }

  const needsReview = finalizeResult.outcome === "requires_review";
  const notificationResults = await Promise.allSettled([
    needsReview ? Promise.resolve() : attemptDeliveryEmail(shop, fullOrder),
    sendDiscordSaleNotification(shop, fullOrder, needsReview),
  ]);
  for (const notificationResult of notificationResults) {
    if (notificationResult.status === "rejected") {
      console.error("[delivery] notification failed", notificationResult.reason);
    }
  }

  return finalizeResult.outcome;
}

/**
 * Persist provider acceptance separately from order delivery. Claim before network I/O
 * so concurrent admin resends cannot send twice. An interrupted attempt can be retried
 * manually after two minutes; acceptance is not proof of inbox delivery.
 */
async function attemptDeliveryEmail(shop: Shop, order: OrderWithDeliverables): Promise<string | null> {
  const db = getDb();
  const now = new Date();
  const claimed = await db.update(schema.orders)
    .set({ deliveryEmailStatus: "sending", deliveryEmailAttemptedAt: now })
    .where(and(
      eq(schema.orders.id, order.id),
      inArray(schema.orders.status, ["delivered", "refunded"]),
      or(ne(schema.orders.deliveryEmailStatus, "sending"),
        lt(schema.orders.deliveryEmailAttemptedAt, new Date(now.getTime() - 120_000))),
    ))
    .returning({ id: schema.orders.id });
  if (claimed.length === 0) return "Email is already being sent; try again shortly";

  const configured = isEmailConfigured(shop);
  let status = configured ? "failed" : "not_configured";
  if (configured) {
    try {
      await sendOrderDeliveredEmail(shop, order);
      status = "accepted";
    } catch {
      console.warn("[delivery] email provider failed", { orderNumber: order.orderNumber });
    }
  }
  await db.update(schema.orders)
    .set({ deliveryEmailStatus: status, ...(status === "accepted" ? { deliveryEmailAcceptedAt: new Date() } : {}) })
    .where(and(eq(schema.orders.id, order.id), eq(schema.orders.deliveryEmailAttemptedAt, now)));
  if (status === "accepted") return null;
  if (!configured) return "Configure a delivery email provider in Settings first";
  return "Sending failed — check the email provider settings and retry";
}

/** Re-sends the delivery email for an already-delivered order (admin action). */
export async function resendDeliveryEmail(orderId: string): Promise<string | null> {
  const shop = await getShop();
  if (!shop) {
    return "Shop is not set up";
  }
  const orderRows = await getDb()
    .select({ accessToken: schema.orders.accessToken, status: schema.orders.status })
    .from(schema.orders)
    .where(eq(schema.orders.id, orderId))
    .limit(1);
  const orderRow = orderRows[0];
  if (!orderRow) {
    return "Order not found";
  }
  if (orderRow.status !== "delivered" && orderRow.status !== "refunded") {
    return "Only delivered orders can be re-sent";
  }
  const fullOrder = await getOrderByAccessToken(orderRow.accessToken);
  if (!fullOrder) {
    return "Order not found";
  }
  try {
    return await attemptDeliveryEmail(shop, fullOrder);
  } catch {
    console.error("[delivery] resend failed");
    return "Sending failed — check the email provider settings";
  }
}
