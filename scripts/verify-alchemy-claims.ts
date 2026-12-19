/** Dummy orders and mocked read-only RPC; no external network or actual inventory. */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { claimAlchemyTestnetReceipt, settleAlchemyTestnetFixture } from "../src/lib/payments/alchemy-claims";

async function main() {
  const pg = new PGlite();
  const db = drizzle(pg, { schema, casing: "snake_case" });
  const globals = globalThis as unknown as { webshopDb: unknown; webshopDbSchema: unknown };
  globals.webshopDb = db;
  globals.webshopDbSchema = schema;
  const originalFetch = globalThis.fetch;
  try {
    Object.assign(process.env, { DATABASE_URL: "postgres://dummy:dummy@invalid.invalid/dummy",
      RAILWAY_ENVIRONMENT_NAME: "staging", ALCHEMY_TESTNET_CLAIMS_ENABLED: "true", ALCHEMY_TESTNET_API_KEY: "dummy-test-only-key" });
    for (const file of (await readdir("drizzle")).filter(n => /^\d+.*\.sql$/.test(n)).sort()) {
      if (file.startsWith("0013")) await db.insert(schema.shops).values({ id: "dummy-shop", name: "Hexor Services", currency: "USD" });
      await pg.exec(await readFile("drizzle/" + file, "utf8"));
    }
    const hash = (c: string) => "0x" + c.repeat(64);
    const addr = (c: string) => "0x" + c.repeat(40);
    const topic = (c: string) => "0x" + "0".repeat(24) + c.repeat(40);
    const now = Math.floor(Date.now()/1000);
    async function order(n: number, recipient: string) {
      const [o] = await db.insert(schema.orders).values({ shopId: "dummy-shop", email: "dummy@example.invalid",
        subtotalCents: 1000, totalCents: 1000, currency: "USD", accessToken: "dummy-token-" + n,
        paymentProvider: "alchemy-testnet", reservationExpiresAt: new Date((now+120)*1000) }).returning();
      assert(o);
      const quote = { orderId: o.id, chainId: 11155111, tokenContract: addr("a"), recipient,
        amountAtomic: "10000000", amountCents: 1000, currency: "USD", minConfirmations: 2,
        validFrom: new Date((now-60)*1000), validUntil: new Date((now+60)*1000) };
      return { o, quote };
    }
    const a = await order(1, addr("b")), b = await order(2, addr("c")), c = await order(3, addr("b"));
    await db.insert(schema.alchemyTestnetQuotes).values([a.quote, b.quote]);
    await assert.rejects(db.insert(schema.alchemyTestnetQuotes).values(c.quote));
    let token = addr("a"), destination = "b", amount = 10000000n, timestamp = now, calls = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(String(url), "https://eth-sepolia.g.alchemy.com/v2/dummy-test-only-key");
      const body = JSON.parse(String(init?.body));
      let result;
      switch(body.method) {
        case "eth_chainId": result = "0xaa36a7"; break;
        case "eth_getTransactionReceipt": {
          const txHash = body.params[0];
          result = { status: "0x1", transactionHash: txHash, blockHash: hash("d"), blockNumber: "0x10",
            logs: [{ address: token, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic("f"), topic(destination)],
              data: "0x" + amount.toString(16).padStart(64,"0"), removed: false, transactionHash: txHash, blockHash: hash("d"), blockNumber: "0x10", logIndex: "0x2" }] };
          break;
        }
        case "eth_getBlockByNumber":
          result = body.params[0] === "finalized" ? { hash: hash("e"), number: "0x11" } :
            { hash: hash("d"), number: "0x10", timestamp: "0x"+timestamp.toString(16) }; break;
        default: throw new Error("unexpected RPC call");
      }
      return Response.json({ jsonrpc: "2.0", id: 1, result });
    };
    process.env.ALCHEMY_TESTNET_CLAIMS_ENABLED = "false";
    assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("1")), "rejected");
    assert.equal(calls, 0);
    process.env.ALCHEMY_TESTNET_CLAIMS_ENABLED = "true";
    token = addr("e"); assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("1")), "rejected");
    token = addr("a"); amount--; assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("1")), "rejected");
    amount++; timestamp = now-61; assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("1")), "rejected");
    timestamp = now;
    await db.update(schema.orders).set({ paymentProvider: "paypal" }).where(eq(schema.orders.id, a.o.id));
    assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("1")), "rejected");
    await db.update(schema.orders).set({ paymentProvider: "alchemy-testnet" }).where(eq(schema.orders.id, a.o.id));
    const parallel = await Promise.all([claimAlchemyTestnetReceipt(a.o.id, hash("1")), claimAlchemyTestnetReceipt(a.o.id, hash("1"))]);
    assert.deepEqual(parallel.sort(), ["already_claimed", "claimed"]);
    assert.equal(await claimAlchemyTestnetReceipt(a.o.id, hash("2")), "rejected");
    assert.equal(await claimAlchemyTestnetReceipt(b.o.id, hash("1")), "rejected");
    const claims = await db.select().from(schema.alchemyTestnetClaims);
    assert.equal(claims.length, 1);
    await assert.rejects(db.insert(schema.alchemyTestnetClaims).values({ orderId: b.o.id, eventId: claims[0]!.eventId }));
    assert.equal((await db.query.orders.findFirst({where:eq(schema.orders.id,a.o.id)}))?.status, "pending");
    console.info("PASS: migration, unique recipient, disabled gate, wrong token/amount/time/provider, concurrent replay, copied transfer, event uniqueness, no fulfillment");
    const fixture = await order(4, addr("e"));
    await db.insert(schema.alchemyTestnetQuotes).values(fixture.quote);
    const productId = "alchemy-testnet-dummy-product", variantId = "alchemy-testnet-dummy-variant";
    await db.insert(schema.products).values({ id: productId, shopId: "dummy-shop", name: "Dummy Alchemy fixture", slug: "dummy-alchemy-fixture", visibility: "hidden", deliveryType: "serials" });
    await db.insert(schema.productVariants).values({ id: variantId, shopId: "dummy-shop", productId, name: "Dummy", priceCents: 1000 });
    const [item] = await db.insert(schema.orderItems).values({ orderId: fixture.o.id, productId, variantId, productName: "Dummy", variantName: "Dummy", deliveryType: "serials", quantity: 1, unitPriceCents: 1000 }).returning();
    assert(item);
    const [unrelated] = await db.insert(schema.stockItems).values({ shopId: "dummy-shop", productId, variantId, content: "DUMMY-UNRELATED-STOCK", status: "reserved", orderItemId: item.id }).returning();
    assert(unrelated);
    destination = "e";
    assert.equal(await settleAlchemyTestnetFixture(fixture.o.id, hash("3")), "rejected");
    process.env.ALCHEMY_TESTNET_FIXTURE_SETTLEMENT_ENABLED = "true";
    await assert.rejects(db.update(schema.stockItems).set({content:"DUMMY-ALCHEMY-TESTNET-001"}).where(eq(schema.stockItems.id,unrelated.id)));
    assert.equal(await settleAlchemyTestnetFixture(fixture.o.id, hash("3")), "rejected");
    assert.equal((await db.select().from(schema.alchemyTestnetClaims)).length, 1);
    await db.update(schema.stockItems).set({status:"available",orderItemId:null}).where(eq(schema.stockItems.id,unrelated.id));
    const [stock] = await db.insert(schema.stockItems).values({shopId:"dummy-shop",productId,variantId,content:"DUMMY-ALCHEMY-TESTNET-001",status:"reserved",orderItemId:item.id}).returning();
    assert(stock);
    const outcomes = await Promise.all([settleAlchemyTestnetFixture(fixture.o.id, hash("3")), settleAlchemyTestnetFixture(fixture.o.id, hash("3"))]);
    assert.deepEqual(outcomes.sort(), ["already_delivered", "delivered"]);
    assert.equal((await db.query.orders.findFirst({where:eq(schema.orders.id,fixture.o.id)}))?.status, "delivered");
    assert.equal((await db.query.stockItems.findFirst({where:eq(schema.stockItems.id,stock.id)}))?.status, "delivered");
    assert.equal(await settleAlchemyTestnetFixture(fixture.o.id, hash("4")), "rejected");
    assert.equal((await db.select().from(schema.alchemyTestnetClaims)).length, 2);
    console.info("PASS: gated atomic dummy-stock settlement, unrelated stock rejected, replay idempotent");

  } finally {
    globalThis.fetch = originalFetch;
    await pg.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
