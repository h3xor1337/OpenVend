import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireAdminSession } from "@/lib/session";
import { requireShop } from "@/lib/shop";
import { stockMigrationApplyEnabled } from "@/lib/stock-migration";
import { StockImportForm } from "@/components/admin/products/stock-import-form";

export default async function StockImportPage(){
  await requireAdminSession();
  const shop=await requireShop();
  const targets=await getDb().select({variantId:schema.productVariants.id,productName:schema.products.name,variantName:schema.productVariants.name})
    .from(schema.productVariants).innerJoin(schema.products,eq(schema.productVariants.productId,schema.products.id))
    .where(and(eq(schema.productVariants.shopId,shop.id),eq(schema.products.shopId,shop.id),eq(schema.products.visibility,"hidden"),eq(schema.products.deliveryType,"serials")));
  return <div className="max-w-3xl space-y-5">
    <Link href="/admin/products" className="text-sm text-muted-foreground hover:underline">Back to products</Link>
    <h1 className="text-2xl font-semibold">Inventory migration</h1>
    <StockImportForm targets={targets} applyEnabled={stockMigrationApplyEnabled()}/>
  </div>;
}
