import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {BINANCE_ASSETS,BinanceReadOnlyClient,isReadOnlyBinanceKey,verifiedBinanceCredit} from "./binance-readonly.ts";
const permissions={enableReading:true,enableWithdrawals:false,enableInternalTransfer:false,permitsUniversalTransfer:false,enableSpotAndMarginTrading:false,enableMargin:false,enableFutures:false};
test("Binance key rejects write permissions and incomplete permission evidence",()=>{
 assert.equal(isReadOnlyBinanceKey(permissions),true);
 for(const key of ["enableWithdrawals","enableInternalTransfer","permitsUniversalTransfer","enableSpotAndMarginTrading","enableMargin","enableFutures","enablePortfolioMarginTrading","enableUnknownWrite"])assert.equal(isReadOnlyBinanceKey({...permissions,[key]:true}),false);
 assert.equal(isReadOnlyBinanceKey({enableReading:true}),false);
});
test("Binance credit requires exact completed external deposit and rejects ambiguous evidence",()=>{
 const asset=BINANCE_ASSETS.BNB_USDC,recipient="0x"+"1".repeat(40),txHash="0x"+"2".repeat(64),now=Date.now();
 const expected={asset,recipient,txHash,amountAtomic:20n*10n**18n,validFromMs:now-10_000,validUntilMs:now};
 const row={id:"123",coin:"USDC",network:"BSC",address:recipient,addressTag:"",txId:txHash,amount:"20.000000000000000000",status:1,transferType:0,travelRuleStatus:0,insertTime:now-5000,completeTime:now-1000};
 assert.equal(verifiedBinanceCredit([row],expected),"123");
 for(const patch of [{status:0},{status:6},{travelRuleStatus:1},{coin:"USDT"},{network:"ETH"},{amount:"19.99"},{addressTag:"1"},{address:"0x"+"3".repeat(40)},{transferType:1},{insertTime:now-20000}])
   assert.equal(verifiedBinanceCredit([{...row,...patch}],expected),null);
 assert.equal(verifiedBinanceCredit([row,row],expected),null);
 assert.equal(verifiedBinanceCredit([{...row,amount:"20e0"}],expected),null);
});
test("probe uses only signed read-only fixed paths, filters contract and default addresses",async()=>{
 const original=globalThis.fetch;
 let calls=[];
 const secret="dummy-secret-1234567890",key="dummy-key-1234567890";
 const addr="0x"+"1".repeat(40);
 try{
 globalThis.fetch=async(input,init)=>{
   const u=new URL(String(input));assert.equal(u.origin,"https://api.binance.com");assert.equal(init.method,"GET");assert.equal(init.redirect,"error");
   assert.equal(init.headers["X-MBX-APIKEY"],key);
   const sig=u.searchParams.get("signature");u.searchParams.delete("signature");
   assert.equal(sig,createHmac("sha256",secret).update(u.searchParams.toString()).digest("hex"));
   calls.push(u.pathname);
   if(u.pathname.endsWith("apiRestrictions"))return Response.json(permissions);
   if(u.pathname.endsWith("getall"))return Response.json([
     {coin:"USDT",depositAllEnable:true,networkList:[{network:"ETH",depositEnable:true,busy:false,contractAddress:BINANCE_ASSETS.ETH_USDT.contract}]},
     {coin:"USDC",depositAllEnable:true,networkList:[{network:"BSC",depositEnable:true,busy:false,contractAddress:BINANCE_ASSETS.ETH_USDT.contract}]}
   ]);
   if(u.pathname.endsWith("address/list"))return Response.json([{address:addr,tag:"",isDefault:0},{address:addr,tag:"",isDefault:0},{address:"0x"+"2".repeat(40),tag:"",isDefault:1}]);
   throw Error("Unexpected request");
 };
 const c=new BinanceReadOnlyClient(key,secret);
 assert.deepEqual(await c.probe(),[{asset:"ETH_USDT",enabled:true,nonDefaultAddresses:1},{asset:"BNB_USDC",enabled:false,nonDefaultAddresses:0}]);
 assert.equal(calls.length,3);
 }finally{globalThis.fetch=original;}
});

test("Binance failures expose only fixed diagnostics, never provider message or credentials",async()=>{
 const original=globalThis.fetch;
 const c=new BinanceReadOnlyClient("dummy-key-1234567890","dummy-secret-1234567890");
 try{
  for(const [status,code,kind] of [[451,0,"region-restricted"],[401,-2015,"key-ip-or-permission-rejected"],[400,-1022,"signature-rejected"],[400,-1021,"timestamp-rejected"],[400,-2014,"invalid-credential-format"],[429,0,"rate-limited"],[503,0,"provider-unavailable"]]){
   let calls=0;
   globalThis.fetch=async()=>{calls++;return Response.json({code,msg:"secret-sensitive-provider-text"},{status});};
   await assert.rejects(c.probe(),e=>e.kind===kind&&e.endpoint==="permissions"&&!e.message.includes("secret-sensitive-provider-text"));
   assert.equal(calls,1);
  }
  globalThis.fetch=async()=>{throw new Error("sensitive request URL and signature");};
  await assert.rejects(c.probe(),e=>e.kind==="transport-failed"&&!e.message.includes("signature"));
  globalThis.fetch=async()=>Response.json({...permissions,enableWithdrawals:true});
  await assert.rejects(c.probe(),e=>e.kind==="not-strictly-read-only");
 }finally{globalThis.fetch=original;}
});
