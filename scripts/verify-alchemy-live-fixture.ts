import assert from "node:assert/strict";
import { readFile,readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { schema } from "../src/lib/db";
import { prepareSepoliaUsdcFixture } from "../src/lib/payments/alchemy-live-fixture";

async function main(){
 const pg=new PGlite();
 const db=drizzle(pg,{schema,casing:"snake_case"});
 const g=globalThis as unknown as {webshopDb?:unknown;webshopDbSchema?:unknown};
 g.webshopDb=db;g.webshopDbSchema=schema;
 const old=globalThis.fetch;
 try{
  Object.assign(process.env,{APP_URL:"https://openvend-staging.up.railway.app",RAILWAY_ENVIRONMENT_NAME:"staging",
   ALCHEMY_SEPOLIA_USDC_FIXTURE_ENABLED:"false",ALCHEMY_SEPOLIA_USDC_FIXTURE_RECIPIENT:"0x"+"b".repeat(40),
   ALCHEMY_TESTNET_CLAIMS_ENABLED:"true",ALCHEMY_TESTNET_FIXTURE_SETTLEMENT_ENABLED:"true",ALCHEMY_TESTNET_API_KEY:"dummy-test-only-key"});
  delete process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_TX_HASH;
  for(const f of (await readdir("drizzle")).filter(n=>/^\d+.*\.sql$/.test(n)).sort()){
   if(f.startsWith("0013"))await db.insert(schema.shops).values({id:"dummy-shop",name:"Hexor Services",currency:"USD"});
   await pg.exec(await readFile("drizzle/"+f,"utf8"));
  }
  assert.equal(await prepareSepoliaUsdcFixture(),"disabled");
  assert.equal((await db.select().from(schema.orders)).length,0);
  process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_ENABLED="true";
  assert.equal(await prepareSepoliaUsdcFixture(),"ready");
  assert.equal(await prepareSepoliaUsdcFixture(),"ready");
  const [q]=await db.select().from(schema.alchemyTestnetQuotes);
  assert(q);assert.equal(q.chainId,11155111);assert.equal(q.amountAtomic,"20000000");
  assert.equal((await db.select().from(schema.orders)).length,1);
  assert.equal((await db.select().from(schema.stockItems)).length,1);
  const h=(s:string)=>"0x"+s.repeat(64);
  const topic=(s:string)=>"0x"+"0".repeat(24)+s.repeat(40);
  globalThis.fetch=async(url,init)=>{
   assert.equal(String(url),"https://eth-sepolia.g.alchemy.com/v2/dummy-test-only-key");
   const {method,params}=JSON.parse(String(init?.body));let result;
   switch(method){
    case "eth_chainId":result="0xaa36a7";break;
    case "eth_getTransactionReceipt":result={status:"0x1",transactionHash:h("1"),blockHash:h("2"),blockNumber:"0x10",
     logs:[{address:q.tokenContract,topics:["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",topic("a"),topic("b")],
     data:"0x"+BigInt(q.amountAtomic).toString(16).padStart(64,"0"),removed:false,transactionHash:h("1"),blockHash:h("2"),blockNumber:"0x10",logIndex:"0x0"}]};break;
    case "eth_getBlockByNumber":result=params[0]==="finalized"?{number:"0x11",hash:h("3")}:
     {number:"0x10",hash:h("2"),timestamp:"0x"+Math.floor(Date.now()/1000).toString(16)};break;
    default:throw new Error("Unexpected mock method");
   }
   return Response.json({jsonrpc:"2.0",id:1,result});
  };
  process.env.ALCHEMY_SEPOLIA_USDC_FIXTURE_TX_HASH=h("1");
  assert.equal(await prepareSepoliaUsdcFixture(),"settled");
  assert.equal(await prepareSepoliaUsdcFixture(),"settled");
  assert.equal((await db.select().from(schema.alchemyTestnetClaims)).length,1);
  assert.equal((await db.select().from(schema.orders))[0]?.status,"delivered");
  assert.equal((await db.select().from(schema.stockItems))[0]?.status,"delivered");
  console.log("PASS one-shot hidden Sepolia fixture, immutable quote, dummy delivery and restart replay (mock RPC)");
 }finally{globalThis.fetch=old;delete g.webshopDb;delete g.webshopDbSchema;await pg.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
