import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

const MAX_LINES = 10_000;
const MAX_SERIAL_BYTES = 64 * 1024;
export class StockImportError extends Error {}

/** Preserve case and internal whitespace; trim only surrounding whitespace.
 * Never return or log license content. Counts include repeated pasted lines. */
export async function importVariantStock(shopId: string, variantId: string, text: string, mode: "append" | "replace") {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > MAX_LINES) throw new StockImportError("At most 10,000 serials per upload");
  if (lines.some(line => Buffer.byteLength(line, "utf8") > MAX_SERIAL_BYTES || line.includes("\0")))
    throw new StockImportError("A serial contains invalid data or exceeds 64 KiB");
  if (!lines.length && mode === "append") throw new StockImportError("Paste one serial per line");
  const unique = [...new Set(lines)].sort();
  return getDb().transaction(async tx => {
    // Serialize admin edits against each other without blocking FK key-share locks.
    const [variant] = await tx.select().from(schema.productVariants).where(and(
      eq(schema.productVariants.id, variantId), eq(schema.productVariants.shopId, shopId))).for("no key update");
    if (!variant) throw new StockImportError("Variant not found");
    if (mode === "replace") {
      await tx.delete(schema.stockItems).where(and(eq(schema.stockItems.shopId, shopId),
        eq(schema.stockItems.variantId, variantId), eq(schema.stockItems.status, "available")));
    }
    let added = 0;
    for (let i = 0; i < unique.length; i += 500) {
      const inserted = await tx.insert(schema.stockItems).values(unique.slice(i, i + 500).map(content => ({
        shopId, productId: variant.productId, variantId, content,
      }))).onConflictDoNothing().returning({id: schema.stockItems.id});
      added += inserted.length;
    }
    return { productId: variant.productId, added, skipped: lines.length - added };
  });
}
