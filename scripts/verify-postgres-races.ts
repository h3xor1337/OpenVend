/** CI-only PostgreSQL concurrency test. Never connects to a configured app DB. */
import assert from "node:assert/strict";
import { readFile, readdir, appendFile } from "node:fs/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { importVariantStock } from "../src/lib/stock-import";
import { claimStatusPoll } from "../src/lib/payments/status-poll";
import { CheckoutError, createPendingOrder, finalizeOrderPaid, releaseExpiredReservations, getOrderByAccessToken } from "../src/lib/orders";

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "CI-only test");
  assert.equal(process.env.OPENVEND_EPHEMERAL_PG_TEST, "true", "ephemeral service required");
  // Fixed loopback and synthetic credentials. Never use DATABASE_URL/PGHOST.
  const pool = new Pool({ host: "127.0.0.1", port: 54329, user: "openvend_ci", password: "openvend_ci_dummy_only",
    database: "openvend_ci_races", max: 8, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  const db = drizzle(pool, { schema, casing: "snake_case" });
  const globals = globalThis as unknown as { webshopDb: unknown; webshopDbSchema: unknown };
  try {
    const identity = await pool.query("select current_database() as db, current_user as usr");
    assert.deepEqual(identity.rows[0], { db: "openvend_ci_races", usr: "openvend_ci" });
    const tables = await pool.query("select count(*)::int as n from pg_tables where schemaname = 'public'");
    assert.equal(tables.rows[0].n, 0, "Refusing nonempty DB; no cleanup or deletion performed");
    globals.webshopDb = db; globals.webshopDbSchema = schema;
    // Prove that PostgreSQL has at least two independent concurrent connections.
    const [c1, c2] = await Promise.all([pool.connect(), pool.connect()]);
    try {
      const [p1,p2] = await Promise.all([c1.query("select pg_backend_pid() as pid"), c2.query("select pg_backend_pid() as pid")]);
      assert.notEqual(p1.rows[0].pid, p2.rows[0].pid);
    } finally { c1.release(); c2.release(); }
    for (const file of (await readdir("drizzle")).filter(n => /^\d+.*\.sql$/.test(n)).sort()) {
      if (file.startsWith("0013")) await db.insert(schema.shops).values({ id: "dummy-shop", name: "Hexor Services", currency: "USD" });
      await pool.query(await readFile("drizzle/" + file, "utf8"));
    }
    const [shop] = await db.select().from(schema.shops);
    assert(shop);
    const [product] = await db.insert(schema.products).values({ shopId:shop.id, name:"CI dummy", slug:"ci-dummy-races", visibility:"hidden", deliveryType:"serials" }).returning();
    assert(product);
    const [variant] = await db.insert(schema.productVariants).values({ shopId:shop.id,productId:product.id,name:"CI dummy",priceCents:1000 }).returning();
    assert(variant);
    const [stock] = await db.insert(schema.stockItems).values({shopId:shop.id,productId:product.id,variantId:variant.id,content:"DUMMY-PG-RACE-1"}).returning();
    assert(stock);
    const input = {shop,product,variant,quantity:1,email:"dummy@example.invalid",context:{ipAddress:null,country:null,userAgent:null},coupon:null,discountCents:0};
    // With held row lock, SKIP LOCKED must not assign the same stock to checkout.
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM stock_items WHERE id=$1 FOR UPDATE",[stock.id]);
      await assert.rejects(createPendingOrder(input), (e:unknown) => e instanceof CheckoutError && /Not enough stock/.test(e.message));
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
    const orders = await Promise.allSettled(Array.from({length:6},()=>createPendingOrder(input)));
    const winners = orders.filter(r=>r.status==="fulfilled");
    assert.equal(winners.length,1);
    for (const r of orders) if (r.status==="rejected") assert(r.reason instanceof CheckoutError);
    const winner = winners[0]!;
    const order = winner.value;
    const outcomes = await Promise.all(Array.from({length:6},()=>finalizeOrderPaid(order.id,"paypal")));
    assert.equal(outcomes.filter(r=>r.outcome==="delivered").length,1);
    assert.equal(outcomes.filter(r=>r.outcome==="already_finalized").length,5);
    const delivered = await getOrderByAccessToken(order.accessToken);
    assert.deepEqual(delivered?.items[0]?.serials,["DUMMY-PG-RACE-1"]);
    assert.equal((await db.select().from(schema.stockItems).where(and(eq(schema.stockItems.variantId,variant.id),eq(schema.stockItems.status,"delivered")))).length,1);
    // A late settlement after expiry must not steal stock re-reserved by a new buyer.
    await db.insert(schema.stockItems).values({shopId:shop.id,productId:product.id,variantId:variant.id,content:"DUMMY-PG-RACE-2"});
    const expired = await createPendingOrder(input);
    await db.update(schema.orders).set({reservationExpiresAt:new Date(0)}).where(eq(schema.orders.id,expired.id));
    assert.equal(await releaseExpiredReservations(),1);
    const replacement = await createPendingOrder(input);
    const [late, paid] = await Promise.all([finalizeOrderPaid(expired.id,"paypal"),finalizeOrderPaid(replacement.id,"paypal")]);
    assert.equal(late.outcome,"requires_review");
    assert.equal(paid.outcome,"delivered");
    assert.deepEqual((await getOrderByAccessToken(expired.accessToken))?.items[0]?.serials,[]);
    assert.deepEqual((await getOrderByAccessToken(replacement.accessToken))?.items[0]?.serials,["DUMMY-PG-RACE-2"]);
    // Concurrent imports contend on the database identity, not a read-before-write check.
    const duplicateImports = await Promise.all(Array.from({length:6},()=>importVariantStock(shop.id,variant.id,"DUMMY-PG-IMPORT","append")));
    assert.equal(duplicateImports.reduce((n,r)=>n+r.added,0),1);
    assert.equal((await importVariantStock(shop.id,variant.id,"DUMMY-PG-RACE-1","append")).added,0);
    const payment={shopId:shop.id,provider:"paypal",externalId:"dummy-race-external-id",status:"created",amountCents:1000,currency:"USD"};
    const paymentRace=await Promise.allSettled([db.insert(schema.payments).values({...payment,orderId:order.id}),db.insert(schema.payments).values({...payment,orderId:replacement.id})]);
    assert.equal(paymentRace.filter(r=>r.status==="fulfilled").length,1);
    assert.equal(paymentRace.filter(r=>r.status==="rejected").length,1);
    const pollPayment=(await db.select().from(schema.payments).where(eq(schema.payments.externalId,payment.externalId)))[0]!;
    await db.update(schema.payments).set({updatedAt:new Date(0)}).where(eq(schema.payments.id,pollPayment.id));
    const slots=await Promise.all(Array.from({length:6},()=>claimStatusPoll(pollPayment.id)));
    assert.equal(slots.filter(Boolean).length,1);
    console.log("PASS concurrent stock import, duplicate payment identity, atomic provider polling slot");
    console.log("PASS independent PostgreSQL connections, SKIP LOCKED, competing checkouts, concurrent fulfillment replay and late payment isolation");
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
      "\n## PostgreSQL concurrency\n\nPASS: independent connections, locked-stock rejection, six simultaneous checkouts, six simultaneous fulfillment attempts, late settlement vs replacement reservation. Dummy stock only; no real provider calls.\n");
  } finally {
    delete (globalThis as unknown as {webshopDb?:unknown}).webshopDb;
    delete (globalThis as unknown as {webshopDbSchema?:unknown}).webshopDbSchema;
    await pool.end();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
