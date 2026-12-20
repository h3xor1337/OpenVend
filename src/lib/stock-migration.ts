import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Database } from "@/lib/db";

const MAX_MANIFEST_BYTES = 2_000_000;
const MAX_KEYS = 10_000;
const rowSchema = z.object({
  variantId: z.string().min(1).max(128),
  expectedCount: z.number().int().min(0).max(MAX_KEYS),
  serials: z.array(z.string().min(1)).max(MAX_KEYS),
}).strict();
const manifestSchema = z.object({version:z.literal(1), variants:z.array(rowSchema).min(1).max(200)}).strict();
export type StockManifest = z.infer<typeof manifestSchema>;
export type StockMigrationSummary = { variants: {variantId:string; count:number}[]; total:number };
export class StockMigrationError extends Error {}
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function parseStockManifest(raw:string):StockManifest {
  if (typeof raw !== "string" || Buffer.byteLength(raw,"utf8")>MAX_MANIFEST_BYTES)
    throw new StockMigrationError("Manifest must be at most 2 MB");
  let candidate:unknown;
  try { candidate=JSON.parse(raw); } catch { throw new StockMigrationError("Invalid JSON"); }
  const parsed=manifestSchema.safeParse(candidate);
  if(!parsed.success)throw new StockMigrationError("Invalid manifest format");
  const ids=new Set<string>(), keys=new Set<string>();
  let total=0;
  const variants=parsed.data.variants.map(row=>{
    if(ids.has(row.variantId))throw new StockMigrationError("One variant appears more than once");
    ids.add(row.variantId);
    if(row.serials.length!==row.expectedCount)throw new StockMigrationError("Declared stock count does not match serial count");
    total+=row.serials.length;
    if(total>MAX_KEYS)throw new StockMigrationError("At most 10,000 serials per manifest");
    const serials=row.serials.map(value=>{
      const key=value.trim();
      if(!key||Buffer.byteLength(key,"utf8")>65536||/[\r\n\0]/.test(key))throw new StockMigrationError("Invalid serial line");
      if(keys.has(key))throw new StockMigrationError("Duplicate serial within manifest");
      keys.add(key);
      return key;
    });
    return {...row,serials};
  });
  return {version:1,variants};
}

/** Atomic append-only migration. No replacing inventory, no credentials in results.
 * Only hidden serial products are eligible. Any existing identity collision aborts the whole batch.
 * Lock variants and products in a stable variant-id order. */
export async function insertStockManifest(tx:Tx,shopId:string,manifest:StockManifest):Promise<StockMigrationSummary> {
  const variants=[...manifest.variants].sort((a,b)=>a.variantId.localeCompare(b.variantId));
  const targets:{row:StockManifest["variants"][number]; productId:string}[]=[];
  for(const row of variants){
    const [target]=await tx.select({productId:schema.products.id,visibility:schema.products.visibility,deliveryType:schema.products.deliveryType})
      .from(schema.productVariants).innerJoin(schema.products,eq(schema.productVariants.productId,schema.products.id))
      .where(and(eq(schema.productVariants.id,row.variantId),eq(schema.productVariants.shopId,shopId),eq(schema.products.shopId,shopId)))
      .for("no key update");
    if(!target || target.visibility!=="hidden" || target.deliveryType!=="serials")
      throw new StockMigrationError("Every target must be a hidden serial-delivery variant in your shop");
    targets.push({row,productId:target.productId});
  }
  const summary:StockMigrationSummary={variants:[],total:0};
  for(const {row,productId} of targets){
    let added=0;
    for(let i=0;i<row.serials.length;i+=500){
      const inserted=await tx.insert(schema.stockItems).values(row.serials.slice(i,i+500).sort().map(content=>({shopId,productId,variantId:row.variantId,content})))
        .onConflictDoNothing().returning({id:schema.stockItems.id});
      added+=inserted.length;
    }
    if(added!==row.expectedCount)throw new StockMigrationError("Stock identity conflict; no keys imported. Reconcile the manifest against existing stock.");
    summary.variants.push({variantId:row.variantId,count:added});
    summary.total+=added;
  }
  return summary;
}
class PreviewRollback extends Error { constructor(readonly summary:StockMigrationSummary){super("Preview rollback");} }

export function stockMigrationApplyEnabled():boolean {
  return process.env.STOCK_MIGRATION_APPLY_ENABLED==="true" && process.env.RAILWAY_ENVIRONMENT_NAME!=="staging";
}
export async function runStockMigration(shopId:string,raw:string,mode:"preview"|"apply"):Promise<StockMigrationSummary> {
  if(mode!=="preview" && mode!=="apply")throw new StockMigrationError("Invalid mode");
  if(mode==="apply"&&!stockMigrationApplyEnabled())throw new StockMigrationError("Live imports are locked until cutover is approved");
  const manifest=parseStockManifest(raw);
  if(process.env.RAILWAY_ENVIRONMENT_NAME==="staging" && manifest.variants.some(row=>row.serials.some(key=>!key.startsWith("DUMMY-"))))
    throw new StockMigrationError("Staging only accepts DUMMY- test serials");
  try {
    return await getDb().transaction(async tx=>{
      const summary=await insertStockManifest(tx,shopId,manifest);
      if(mode==="preview")throw new PreviewRollback(summary);
      return summary;
    });
  } catch(error) {
    if(error instanceof PreviewRollback)return error.summary;
    throw error;
  }
}
