import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getShop } from "@/lib/shop";
import { insertStockManifest, parseStockManifest, StockMigrationError } from "@/lib/stock-migration";
class RehearsalRollback extends Error {}
function check(value:unknown){if(!value)throw new Error("Rehearsal assertion failed");}

/** Staging only, random hidden products, no external calls, no persisted records.
 * Run against Railway PostgreSQL, not an in-memory substitute. */
export async function rehearseStockMigration():Promise<"disabled"|"passed">{
  if(process.env.RAILWAY_ENVIRONMENT_NAME!=="staging" ||
     process.env.APP_URL?.replace(/\/$/,"")!=="https://openvend-staging.up.railway.app" ||
     process.env.STOCK_MIGRATION_REHEARSAL_ENABLED!=="true")return "disabled";
  const db=getDb(),shop=await getShop();
  check(shop);
  if(!shop)throw new Error("Shop unavailable");
  const nonce=crypto.randomUUID(), prefix="DUMMY-MIGRATION-"+nonce;
  const productId="stock-rehearsal-"+nonce;
  try{
    await db.transaction(async tx=>{
      await tx.insert(schema.products).values({id:productId,shopId:shop.id,name:"TEST ONLY: stock rehearsal",slug:productId,visibility:"hidden",deliveryType:"serials"});
      const variants=await tx.insert(schema.productVariants).values(["a","b"].map(name=>({id:productId+"-"+name,shopId:shop.id,productId,name,priceCents:100}))).returning();
      const [a,b]=variants; if(!a||!b)throw new Error("Dummy target missing");
      await tx.insert(schema.stockItems).values({shopId:shop.id,productId,variantId:b.id,content:prefix+"-delivered",status:"delivered"});
      // The first variant would insert; the later conflict must roll the entire savepoint back.
      const conflict=parseStockManifest(JSON.stringify({version:1,variants:[{variantId:a.id,expectedCount:1,serials:[prefix+"-new"]},{variantId:b.id,expectedCount:1,serials:[prefix+"-delivered"]}]}));
      let rejected=false;
      try{await tx.transaction(inner=>insertStockManifest(inner,shop.id,conflict));}catch(error){if(error instanceof StockMigrationError)rejected=true;else throw error;}
      check(rejected);
      check((await tx.select({id:schema.stockItems.id}).from(schema.stockItems).where(eq(schema.stockItems.productId,productId))).length===1);
      const good=parseStockManifest(JSON.stringify({version:1,variants:[{variantId:a.id,expectedCount:2,serials:[prefix+"-a1",prefix+"-a2"]},{variantId:b.id,expectedCount:1,serials:[prefix+"-b1"]}]}));
      const outcome=await insertStockManifest(tx,shop.id,good);
      check(outcome.total===3&&outcome.variants.length===2);
      rejected=false;
      try{await tx.transaction(inner=>insertStockManifest(inner,shop.id,good));}catch(error){if(error instanceof StockMigrationError)rejected=true;else throw error;}
      check(rejected);
      check((await tx.select({id:schema.stockItems.id}).from(schema.stockItems).where(eq(schema.stockItems.productId,productId))).length===4);
      throw new RehearsalRollback();
    });
  }catch(error){if(!(error instanceof RehearsalRollback))throw error;}
  // Independently verify the temporary product and stock never persisted.
  check((await db.select({id:schema.products.id}).from(schema.products).where(eq(schema.products.id,productId))).length===0);
  check((await db.select({id:schema.stockItems.id}).from(schema.stockItems).where(eq(schema.stockItems.productId,productId))).length===0);
  return "passed";
}
