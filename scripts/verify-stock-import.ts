/** Isolated dummy database; no provider calls or real serials. */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { importVariantStock } from "../src/lib/stock-import";
async function main() {
  const pg = new PGlite();
  const db = drizzle(pg, {schema, casing:"snake_case"});
  const globals = globalThis as unknown as {webshopDb:unknown;webshopDbSchema:unknown};
  globals.webshopDb=db; globals.webshopDbSchema=schema;
  try {
    for(const file of (await readdir("drizzle")).filter(n=>/^\d+.*\.sql$/.test(n)).sort()){
      if(file.startsWith("0013"))await db.insert(schema.shops).values({id:"dummy-shop",name:"Hexor Services",currency:"USD"});
      if(file.startsWith("0018")){
        // Reproduce the historical staging duplicate using synthetic rows only.
        const [p1,p2] = await db.insert(schema.products).values([
          {shopId:"dummy-shop",name:"Dummy smoke",slug:"hexor-paypal-smoke-20261218-v1",visibility:"hidden",deliveryType:"serials"},
          {shopId:"dummy-shop",name:"Dummy wallet",slug:"paypal-wallet-test-7e925b444091",visibility:"unlisted",deliveryType:"serials"}
        ]).returning(); assert(p1&&p2);
        await db.insert(schema.stockItems).values([
          {shopId:"dummy-shop",productId:p1.id,content:"TEST-ONLY-NOT-A-REAL-LICENSE",status:"available"},
          {shopId:"dummy-shop",productId:p2.id,content:"TEST-ONLY-NOT-A-REAL-LICENSE",status:"delivered"},
        ]);
      }
      await pg.exec(await readFile("drizzle/"+file,"utf8"));
    }
    const shopId="dummy-shop";
    const [a,b]=await db.insert(schema.products).values(["a","b"].map(s=>({shopId,name:"Dummy "+s,slug:"dummy-stock-"+s,visibility:"hidden" as const,deliveryType:"serials" as const}))).returning();
    assert(a&&b);
    const [v,w]=await db.insert(schema.productVariants).values([a,b].map(p=>({shopId,productId:p.id,name:"Dummy",priceCents:100}))).returning();
    assert(v&&w);
    assert.deepEqual(await importVariantStock(shopId,v.id," DUMMY-A \nDUMMY-A\nDUMMY-B","append"),{productId:a.id,added:2,skipped:1});
    await db.update(schema.stockItems).set({status:"delivered"}).where(eq(schema.stockItems.content,"DUMMY-A"));
    await db.update(schema.stockItems).set({status:"reserved"}).where(eq(schema.stockItems.content,"DUMMY-B"));
    assert.equal((await importVariantStock(shopId,w.id,"DUMMY-A\nDUMMY-B\nDUMMY-C","append")).added,1);
    assert.equal((await importVariantStock(shopId,v.id,"DUMMY-A\nDUMMY-C\nDUMMY-D","replace")).added,1);
    const rows=await db.select().from(schema.stockItems);
    assert.equal(rows.length,6);
    assert.equal(rows.filter(r=>r.content==="TEST-ONLY-NOT-A-REAL-LICENSE"&&r.status==="delivered").length,1);
    assert.equal(rows.filter(r=>r.content.startsWith("TEST-ONLY-NOT-A-REAL-LICENSE-")&&r.status==="available").length,1);
    assert.equal(rows.find(r=>r.content==="DUMMY-A")?.status,"delivered");
    assert.equal(rows.find(r=>r.content==="DUMMY-B")?.status,"reserved");
    await assert.rejects(db.delete(schema.products).where(eq(schema.products.id,a.id)));
    await assert.rejects(db.update(schema.stockItems).set({status:"available"}).where(eq(schema.stockItems.content,"DUMMY-A")));
    await assert.rejects(db.insert(schema.stockItems).values({shopId,productId:b.id,variantId:w.id,content:" DUMMY-A "}));
    assert.equal((await importVariantStock(shopId,v.id,"X".repeat(10000),"append")).added,1);
    await assert.rejects(importVariantStock("other-shop",v.id,"DUMMY-E","append"));
    const [o1,o2]=await db.insert(schema.orders).values(["one","two"].map(x=>({shopId,email:"dummy@example.invalid",accessToken:"dummy-"+x,subtotalCents:100,totalCents:100,currency:"USD"}))).returning();
    assert(o1&&o2);
    const payment={shopId,provider:"paypal",externalId:"dummy-external-id",status:"created",amountCents:100,currency:"USD"};
    await db.insert(schema.payments).values({...payment,orderId:o1.id});
    await assert.rejects(db.insert(schema.payments).values({...payment,orderId:o2.id}));
    console.log("PASS repeated lines, cross-product duplicates, delivered/reserved retention, atomic overwrite, long serial, shop scope, duplicate payment identity");
  } finally { await pg.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
