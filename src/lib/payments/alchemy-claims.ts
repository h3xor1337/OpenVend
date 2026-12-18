import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { finalizeLockedOrderPaid } from "@/lib/orders";
import { verifyAlchemyTestnetReceipt } from "./alchemy-rpc";

type QuoteRow = typeof schema.alchemyTestnetQuotes.$inferSelect;
type OrderRow = typeof schema.orders.$inferSelect;
const hashPattern = /^0x[0-9a-f]{64}$/i;

/** No public route or production network. Fixture settlement is separately gated.
 * Only trusted staging fixture/provisioning code may create quotes. A quote
 * MUST bind to an independently verified, merchant-controlled unique address.
 * Never insert a shared Binance/exchange address into this table.
 */
function mayClaim(order: OrderRow | undefined, quote: QuoteRow, now: Date): boolean {
  return !!order && order.id === quote.orderId && order.paymentProvider === "alchemy-testnet" &&
    order.status === "pending" && order.totalCents === quote.amountCents && order.currency === quote.currency &&
    quote.currency === "USD" && order.reservationExpiresAt !== null &&
    now <= order.reservationExpiresAt && now <= quote.validUntil && now >= quote.validFrom;
}
function identity(row: QuoteRow): string {
  return JSON.stringify([row.orderId, row.chainId, row.tokenContract, row.recipient, row.amountAtomic,
    row.validFrom.toISOString(), row.validUntil.toISOString(), row.minConfirmations, row.amountCents, row.currency]);
}

/** Fetch chain evidence before taking locks, then ensure the same immutable
 * quote still applies. Both event and order uniqueness are enforced in SQL.
 * The ordinary claim call has no payment effects; fixture settlement alone
 * combines claim and dummy stock fulfillment in the same transaction.
 */
type ClaimResult = "claimed" | "already_claimed" | "rejected" | "delivered" | "already_delivered";

export async function claimAlchemyTestnetReceipt(orderId: string, txHash: string): Promise<ClaimResult> {
  return claim(orderId, txHash, false);
}

/** Internal fixture-only settlement; never exposed as a customer checkout route.
 * Explicit opt-in, only dedicated dummy product/stock, no emails or real assets.
 */
export async function settleAlchemyTestnetFixture(orderId: string, txHash: string): Promise<ClaimResult> {
  if (process.env.ALCHEMY_TESTNET_FIXTURE_SETTLEMENT_ENABLED !== "true") return "rejected";
  return claim(orderId, txHash, true);
}

async function claim(orderId: string, txHash: string, settleFixture: boolean): Promise<ClaimResult> {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" || process.env.ALCHEMY_TESTNET_CLAIMS_ENABLED !== "true" ||
      !hashPattern.test(txHash)) return "rejected";
  const db = getDb();
  const quote = await db.query.alchemyTestnetQuotes.findFirst({ where: eq(schema.alchemyTestnetQuotes.orderId, orderId) });
  if (!quote) return "rejected";
  const order = await db.query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  if (!mayClaim(order, quote, new Date())) {
    // Idempotent response only for the same already-consumed event. No side effects.
    if (settleFixture && order?.status === "delivered" && order.paymentProvider === "alchemy-testnet") {
      const prior = await db.query.alchemyTestnetClaims.findFirst({ where: eq(schema.alchemyTestnetClaims.orderId, orderId) });
      if (prior?.eventId.split(":")[1]?.toLowerCase() === txHash.toLowerCase()) return "already_delivered";
    }
    return "rejected";
  }
  const evidence = await verifyAlchemyTestnetReceipt({
    chainId: BigInt(quote.chainId), tokenContract: quote.tokenContract, recipient: quote.recipient,
    amountAtomic: BigInt(quote.amountAtomic), validFrom: BigInt(Math.ceil(quote.validFrom.getTime() / 1000)),
    validUntil: BigInt(Math.floor(quote.validUntil.getTime() / 1000)), minConfirmations: BigInt(quote.minConfirmations),
  }, txHash);
  if (!evidence) return "rejected";
  return db.transaction(async tx => {
    const [lockedOrder] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    const [lockedQuote] = await tx.select().from(schema.alchemyTestnetQuotes).where(eq(schema.alchemyTestnetQuotes.orderId, orderId)).for("update");
    if (!lockedQuote || identity(lockedQuote) !== identity(quote) || !lockedOrder) return "rejected";
    const previous = await tx.query.alchemyTestnetClaims.findFirst({ where: eq(schema.alchemyTestnetClaims.orderId, orderId) });
    if (settleFixture && lockedOrder.status === "delivered" && lockedOrder.paymentProvider === "alchemy-testnet" &&
        previous?.eventId === evidence.eventId) return "already_delivered";
    if (!mayClaim(lockedOrder, lockedQuote, new Date())) return "rejected";
    if (settleFixture) {
      const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).for("update");
      // Dedicated fixture product and stock only. Do not fall back to available
      // (potentially real) inventory. Require intact reservations, exact count.
      if (items.length !== 1) return "rejected";
      const item = items[0]!;
      if (item.productId !== "alchemy-testnet-dummy-product" || item.variantId !== "alchemy-testnet-dummy-variant" ||
          item.deliveryType !== "serials" || item.quantity < 1) return "rejected";
      const reserved = await tx.select().from(schema.stockItems).where(and(
        eq(schema.stockItems.orderItemId, item.id), eq(schema.stockItems.status, "reserved"))).for("update");
      if (reserved.length !== item.quantity || reserved.some(row =>
        row.productId !== item.productId || row.variantId !== item.variantId ||
        !row.content.startsWith("DUMMY-ALCHEMY-TESTNET-"))) return "rejected";
    }
    const result = await tx.insert(schema.alchemyTestnetClaims).values({ eventId: evidence.eventId, orderId })
      .onConflictDoNothing().returning({ eventId: schema.alchemyTestnetClaims.eventId });
    if (result.length !== 1 && previous?.eventId !== evidence.eventId) return "rejected";
    if (!settleFixture) return result.length === 1 ? "claimed" : "already_claimed";
    const finalized = await finalizeLockedOrderPaid(tx, lockedOrder, "alchemy-testnet");
    // Throw to roll back both the event claim and any partial fulfillment.
    if (finalized.outcome !== "delivered") throw new Error("Fixture settlement failed");
    return "delivered";
  });
}
