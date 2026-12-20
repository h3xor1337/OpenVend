import assert from "node:assert/strict";
import {readFile,readdir} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {drizzle} from "drizzle-orm/pglite";
import {eq} from "drizzle-orm";
import {schema} from "../src/lib/db";
import {runStockMigration,parseStockManifest,stockMigrationApplyEnabled} from "../src/lib/stock-migration";
import {rehearseStockMigration} from "../src/lib/stock-migration-rehearsal";
async function main(){
 const pg=new PGlite(),db=drizzle(pg,{schema,casing:"snake_case"});
 const globals=globalThis as unknown as {webshopDb:unknown;webshopDbSchema:unknown};
 globals.webshopDb=db;globals.webshopDbSchema=schema;
 try{
  for(const f of (await readdir("drizzle")).filter(n=>/^\d+.*\.sql$/.test(n)).sort()){
   if(f.startsWith("0013"))await db.insert(schema.shops).values({id:"dummy-shop",name:"Hexor Services",currency:"USD"});
   await pg.exec(await readFile("drizzle/"+f,"utf8"));
  }
  const shopId="dummy-shop";
  const [p]=await db.insert(schema.products).values({shopId,name:"Dummy batch",slug:"dummy-batch",visibility:"hidden",deliveryType:"serials"}).returning();
  assert(p);
  const [a,b]=await db.insert(schema.productVariants).values(["a","b"].map(id=>({id:"dummy-batch-"+id,shopId,productId:p.id,name:id,priceCents:100}))).returning();
  assert(a&&b);
  const raw=(rows:{variantId:string;expectedCount:number;serials:string[]}[])=>JSON.stringify({version:1,variants:rows});
  const good=raw([{variantId:a.id,expectedCount:1,serials:["DUMMY-BATCH-A"]},{variantId:b.id,expectedCount:1,serials:["DUMMY-BATCH-B"]}]);
  const before=(await db.select().from(schema.stockItems)).length;
  assert.equal((await runStockMigration(shopId,good,"preview")).total,2);
  assert.equal((await db.select().from(schema.stockItems)).length,before);
  assert.throws(()=>parseStockManifest(raw([{variantId:a.id,expectedCount:2,serials:["X"," X "]}])));
  assert.throws(()=>parseStockManifest(raw([{variantId:a.id,expectedCount:2,serials:["X"]}])));
  await assert.rejects(runStockMigration("foreign-shop",good,"preview"));
  await db.update(schema.products).set({visibility:"public"}).where(eq(schema.products.id,p.id));
  await assert.rejects(runStockMigration(shopId,good,"preview"));
  await db.update(schema.products).set({visibility:"hidden"}).where(eq(schema.products.id,p.id));
  Object.assign(process.env,{RAILWAY_ENVIRONMENT_NAME:"staging",APP_URL:"https://openvend-staging.up.railway.app",STOCK_MIGRATION_REHEARSAL_ENABLED:"true",STOCK_MIGRATION_APPLY_ENABLED:"true"});
  assert.equal(stockMigrationApplyEnabled(),false);
  await assert.rejects(runStockMigration(shopId,raw([{variantId:a.id,expectedCount:1,serials:["NOT-A-DUMMY"]}]),"preview"));
  await assert.rejects(runStockMigration(shopId,good,"apply"));
  assert.equal(await rehearseStockMigration(),"passed");
  assert.equal((await db.select().from(schema.stockItems)).length,before);
  // Only the isolated dummy DB uses the non-staging apply path.
  process.env.RAILWAY_ENVIRONMENT_NAME="isolated-ci";
  assert.equal((await runStockMigration(shopId,good,"apply")).total,2);
  await assert.rejects(runStockMigration(shopId,good,"apply"));
  assert.equal((await db.select().from(schema.stockItems)).length,before+2);
  console.log("PASS batch manifest preview rollback, exact counts, duplicate input, hidden shop scope, staging apply lock, atomic multi-variant import, replay rejection, dummy rehearsal");
 }finally{await pg.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
