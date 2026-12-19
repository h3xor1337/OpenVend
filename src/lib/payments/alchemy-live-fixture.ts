/** Deliberately isolated, one-shot Sepolia USDC dummy checkout. No public route,
 * no mainnet addresses, real orders, real stock, emails or payment writes. */
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { generateOrderToken } from "@/lib/crypto";
import { getShop } from "@/lib/shop";
import { settleAlchemyTestnetFixture } from "./alchemy-claims";

const STAGING = "https://openvend-staging.up.railway.app";
const TOKEN = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238"; // Circle official Sepolia USDC
const PRODUCT = "alchemy-testnet-dummy-product";
const VARIANT = "alchemy-testnet-dummy-variant";
const CENTS = 2000;
const ATOMIC = "20000000"; // Circle faucet currently supplies 20 test USDC
const CHAIN = 11155111;

export async function prepareSepoliaUsdcFixture(): Promise<"disabled"|"ready"|"settled"|"pending"|"expired"> {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== "staging" ||
      process.env.APP_URL?.replace(/\/$/,"") !== STAGING ||
      process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_ENABLED !== "true") return "disabled";
  const recipient = process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_RECIPIENT?.toLowerCase() ?? "";
  if (!/^0x[0-9a-f]{40}$/.test(recipient) || /^0x0{40}$/.test(recipient)) throw new Error("Invalid fixture recipient");
  const db = getDb();
  const shop = await getShop();
  if (!shop || shop.currency !== "USD") throw new Error("Fixture shop must use USD");
  const quote = await db.transaction(async tx => {
    const existing = await tx.query.alchemyTestnetQuotes.findFirst({ where: and(
      eq(schema.alchemyTestnetQuotes.chainId,CHAIN),eq(schema.alchemyTestnetQuotes.recipient,recipient))});
    if (existing) {
      if (existing.tokenContract !== TOKEN || existing.amountAtomic !== ATOMIC || existing.amountCents !== CENTS)
        throw new Error("Fixture quote mismatch");
      return existing;
    }
    await tx.insert(schema.products).values({ id:PRODUCT,shopId:shop.id,name:"Alchemy Sepolia USDC — TEST ONLY",
      slug:PRODUCT,visibility:"hidden",deliveryType:"serials",serviceInstructions:"Testnet dummy only. No real license." }).onConflictDoNothing();
    const [product] = await tx.select().from(schema.products).where(eq(schema.products.id,PRODUCT)).for("update");
    if (!product || product.shopId!==shop.id || product.visibility!=="hidden" || product.deliveryType!=="serials")
      throw new Error("Unsafe fixture product");
    // Recheck after lock, including concurrent startup replicas.
    const raced = await tx.query.alchemyTestnetQuotes.findFirst({where:and(eq(schema.alchemyTestnetQuotes.chainId,CHAIN),eq(schema.alchemyTestnetQuotes.recipient,recipient))});
    if(raced) {
      if(raced.tokenContract!==TOKEN || raced.amountAtomic!==ATOMIC || raced.amountCents!==CENTS) throw new Error("Fixture quote mismatch");
      return raced;
    }
    await tx.insert(schema.productVariants).values({id:VARIANT,shopId:shop.id,productId:PRODUCT,name:"Dummy test license",priceCents:CENTS,maxQuantity:1}).onConflictDoNothing();
    const [variant] = await tx.select().from(schema.productVariants).where(eq(schema.productVariants.id,VARIANT)).for("update");
    if(!variant || variant.shopId!==shop.id || variant.productId!==PRODUCT || variant.priceCents!==CENTS) throw new Error("Unsafe fixture variant");
    const validFrom=new Date(Math.floor(Date.now()/1000)*1000);
    const validUntil=new Date(validFrom.getTime()+24*60*60*1000);
    const [order]=await tx.insert(schema.orders).values({shopId:shop.id,email:"alchemy-fixture@example.invalid",
      subtotalCents:CENTS,totalCents:CENTS,currency:"USD",paymentProvider:"alchemy-testnet",
      reservationExpiresAt:validUntil,accessToken:generateOrderToken()}).returning();
    if(!order)throw new Error("Fixture order missing");
    const [item]=await tx.insert(schema.orderItems).values({orderId:order.id,productId:PRODUCT,variantId:VARIANT,
      productName:product.name,variantName:variant.name,deliveryType:"serials",quantity:1,unitPriceCents:CENTS,
      serviceInstructions:product.serviceInstructions}).returning();
    if(!item)throw new Error("Fixture item missing");
    await tx.insert(schema.stockItems).values({shopId:shop.id,productId:PRODUCT,variantId:VARIANT,orderItemId:item.id,
      content:"DUMMY-ALCHEMY-TESTNET-"+order.id,status:"reserved",reservedAt:new Date()});
    const [created]=await tx.insert(schema.alchemyTestnetQuotes).values({orderId:order.id,chainId:CHAIN,tokenContract:TOKEN,
      recipient,amountAtomic:ATOMIC,amountCents:CENTS,currency:"USD",validFrom,validUntil,minConfirmations:2}).returning();
    if(!created)throw new Error("Fixture quote missing");
    return created;
  });
  const txHash=process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_TX_HASH;
  if (txHash) {
    // Only the dummy fixture settlement path can consume the quote. Hash is not logged.
    const result=await settleAlchemyTestnetFixture(quote.orderId,txHash);
    if (result==="delivered"||result==="already_delivered") return "settled";
  }
  if(new Date()>quote.validUntil)return "expired";
  return txHash?"pending":"ready";
}
