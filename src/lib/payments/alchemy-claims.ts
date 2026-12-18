import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { verifyAlchemyTestnetReceipt } from "./alchemy-rpc";

type QuoteRow = typeof schema.alchemyTestnetQuotes.$inferSelect;
type OrderRow = typeof schema.orders.$inferSelect;
const hashPattern = /^0x[0-9a-f]{64}$/i;

/** No public route, no production network, and no fulfillment side effects.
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
 * Accepted claims are intentionally NOT payments: fulfillment with atomic
 * order state changes and safe retry must be implemented separately.
 */
export async function claimAlchemyTestnetReceipt(orderId: string, txHash: string): Promise<"claimed" | "already_claimed" | "rejected"> {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" || process.env.ALCHEMY_TESTNET_CLAIMS_ENABLED !== "true" ||
      !hashPattern.test(txHash)) return "rejected";
  const db = getDb();
  const quote = await db.query.alchemyTestnetQuotes.findFirst({ where: eq(schema.alchemyTestnetQuotes.orderId, orderId) });
  if (!quote) return "rejected";
  const order = await db.query.orders.findFirst({ where: eq(schema.orders.id, orderId) });
  if (!mayClaim(order, quote, new Date())) return "rejected";
  const evidence = await verifyAlchemyTestnetReceipt({
    chainId: BigInt(quote.chainId), tokenContract: quote.tokenContract, recipient: quote.recipient,
    amountAtomic: BigInt(quote.amountAtomic), validFrom: BigInt(Math.ceil(quote.validFrom.getTime() / 1000)),
    validUntil: BigInt(Math.floor(quote.validUntil.getTime() / 1000)), minConfirmations: BigInt(quote.minConfirmations),
  }, txHash);
  if (!evidence) return "rejected";
  return db.transaction(async tx => {
    const [lockedOrder] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    const [lockedQuote] = await tx.select().from(schema.alchemyTestnetQuotes).where(eq(schema.alchemyTestnetQuotes.orderId, orderId)).for("update");
    if (!lockedQuote || identity(lockedQuote) !== identity(quote) || !mayClaim(lockedOrder, lockedQuote, new Date())) return "rejected";
    const result = await tx.insert(schema.alchemyTestnetClaims).values({ eventId: evidence.eventId, orderId })
      .onConflictDoNothing().returning({ eventId: schema.alchemyTestnetClaims.eventId });
    if (result.length === 1) return "claimed";
    const existing = await tx.query.alchemyTestnetClaims.findFirst({ where: eq(schema.alchemyTestnetClaims.orderId, orderId) });
    return existing?.eventId === evidence.eventId ? "already_claimed" : "rejected";
  });
}
