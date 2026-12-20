import { createHmac } from "node:crypto";

export const BINANCE_ASSETS = {
  ETH_USDT:{coin:"USDT",network:"ETH",chainId:1,contract:"0xdac17f958d2ee523a2206206994597c13d831ec7",decimals:6},
  BNB_USDC:{coin:"USDC",network:"BSC",chainId:56,contract:"0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",decimals:18},
} as const;
type Asset = typeof BINANCE_ASSETS[keyof typeof BINANCE_ASSETS];
type Obj=Record<string,unknown>;
function obj(value:unknown):Obj|null{return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Obj:null;}
const addressPattern=/^0x[0-9a-f]{40}$/i;
const hashPattern=/^0x[0-9a-f]{64}$/i;
const origin="https://api.binance.com";
const PATHS={permissions:"/sapi/v1/account/apiRestrictions",networks:"/sapi/v1/capital/config/getall",
 addresses:"/sapi/v1/capital/deposit/address/list",history:"/sapi/v1/capital/deposit/hisrec"} as const;
type Path=keyof typeof PATHS;
type FailureKind="invalid-credential-format"|"key-ip-or-permission-rejected"|"signature-rejected"|"timestamp-rejected"|"region-restricted"|"access-blocked"|"rate-limited"|"provider-unavailable"|"unexpected-response"|"transport-failed"|"not-strictly-read-only";
class BinanceProbeFailure extends Error {
 constructor(readonly kind:FailureKind,readonly endpoint?:Path){super("Binance read-only: "+kind);}
}
function responseFailure(status:number,body:unknown):FailureKind{
 const code=obj(body)?.code;
 if(status===451)return "region-restricted";
 if(status===429||status===418)return "rate-limited";
 if(code===-2014)return "invalid-credential-format";
 if(code===-2015||code===-1002)return "key-ip-or-permission-rejected";
 if(code===-1022)return "signature-rejected";
 if(code===-1021)return "timestamp-rejected";
 if(status===401||status===403)return "access-blocked";
 if(status>=500)return "provider-unavailable";
 return "unexpected-response";
}

export function isReadOnlyBinanceKey(input:unknown):boolean{
 const p=obj(input);
 if(!p || p.enableReading!==true)return false;
 for(const key of ["enableWithdrawals","enableInternalTransfer","permitsUniversalTransfer","enableSpotAndMarginTrading","enableMargin","enableFutures"])
   if(p[key]!==false)return false;
 // Reject any current or future enabled permission except explicit reading-only flags.
 for(const [key,value] of Object.entries(p))
   if((key.startsWith("enable")||key.startsWith("permits"))&&value===true&&!["enableReading","enableFixReadOnly"].includes(key))return false;
 return true;
}
function atomic(text:unknown,decimals:number):bigint|null{
 if(typeof text!=="string" || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)||text.length>100)return null;
 const [whole,frac=""]=text.split(".");
 if(frac.length>decimals && /[1-9]/.test(frac.slice(decimals)))return null;
 return BigInt(whole!)*10n**BigInt(decimals)+BigInt(frac.slice(0,decimals).padEnd(decimals,"0")||"0");
}
/** No external payment effect. Use only after independent canonical chain verification
 * and permanent one-order recipient binding. An exchange credit alone never authorizes delivery. */
export function verifiedBinanceCredit(rows:unknown,expected:{asset:Asset;recipient:string;txHash:string;amountAtomic:bigint;validFromMs:number;validUntilMs:number}):string|null{
 if(!Array.isArray(rows)||!addressPattern.test(expected.recipient)||!hashPattern.test(expected.txHash)||expected.amountAtomic<=0n)return null;
 const exact=rows.map(obj).filter(r=>r&&typeof r.txId==="string"&&r.txId.toLowerCase()===expected.txHash.toLowerCase());
 if(exact.length!==1)return null;
 const r=exact[0]!;
 if(r.coin!==expected.asset.coin||r.network!==expected.asset.network||r.status!==1||r.transferType!==0||
    r.travelRuleStatus!==0||r.addressTag!==""||typeof r.address!=="string"||r.address.toLowerCase()!==expected.recipient.toLowerCase()||
    atomic(r.amount,expected.asset.decimals)!==expected.amountAtomic||typeof r.insertTime!=="number"||
    r.insertTime<expected.validFromMs||r.insertTime>expected.validUntilMs||
    typeof r.completeTime!=="number"||r.completeTime<r.insertTime||r.completeTime>Date.now()||
    typeof r.id!=="string"||!/^\d{1,40}$/.test(r.id))return null;
 return r.id;
}

/** Fixed read-only endpoints, strict permissions before any other request.
 * Never expose secret, signature, URL, balances, addresses or raw provider errors. */
export class BinanceReadOnlyClient {
 constructor(private readonly apiKey:string,private readonly secret:string){
   if(!/^[A-Za-z0-9_-]{16,256}$/.test(apiKey)||!/^[A-Za-z0-9_-]{16,256}$/.test(secret))throw new BinanceProbeFailure("invalid-credential-format");
 }
 private async get(path:Path,params:Record<string,string>={}):Promise<unknown>{
   const query=new URLSearchParams({...params,timestamp:String(Date.now()),recvWindow:"5000"});
   const sig=createHmac("sha256",this.secret).update(query.toString()).digest("hex");
   try{
     const response=await fetch(origin+PATHS[path]+"?"+query.toString()+"&signature="+sig,{method:"GET",headers:{"X-MBX-APIKEY":this.apiKey},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
     let result:unknown;
     try{result=await response.json();}catch{
       throw new BinanceProbeFailure(responseFailure(response.status,null),path);
     }
     if(!response.ok||obj(result)?.code!==undefined)throw new BinanceProbeFailure(responseFailure(response.status,result),path);
     return result;
   }catch(error){
     if(error instanceof BinanceProbeFailure)throw error;
     throw new BinanceProbeFailure("transport-failed",path);
   }
 }
 async verifyPermissions():Promise<void>{
   if(!isReadOnlyBinanceKey(await this.get("permissions")))throw new BinanceProbeFailure("not-strictly-read-only","permissions");
 }
 async probe():Promise<ReadonlyArray<{asset:keyof typeof BINANCE_ASSETS;enabled:boolean;nonDefaultAddresses:number}>>{
   await this.verifyPermissions();
   const configs=await this.get("networks");
   if(!Array.isArray(configs))throw new BinanceProbeFailure("unexpected-response","networks");
   const results:{asset:keyof typeof BINANCE_ASSETS;enabled:boolean;nonDefaultAddresses:number}[]=[];
   for(const [id,asset] of Object.entries(BINANCE_ASSETS) as [keyof typeof BINANCE_ASSETS,Asset][]){
     const coins=configs.map(obj).filter(r=>r?.coin===asset.coin);
     const coin=coins.length===1?coins[0]:null;
     const matches=Array.isArray(coin?.networkList)?coin.networkList.map(obj).filter(r=>r?.network===asset.network):[];
     const net=matches.length===1?matches[0]:null;
     const enabled=coin?.depositAllEnable===true&&net?.depositEnable===true&&net.busy===false&&
       typeof net.contractAddress==="string"&&net.contractAddress.toLowerCase()===asset.contract;
     let nonDefaultAddresses=0;
     if(enabled){
       const response=await this.get("addresses",{coin:asset.coin,network:asset.network});
       if(!Array.isArray(response))throw new BinanceProbeFailure("unexpected-response","addresses");
       // Count candidates only; this does NOT establish that a non-default
       // address is newly generated, unused, or eligible for an order.
       const addresses=new Set<string>();
       for(const item of response){
         const row=obj(item);
         if(row?.isDefault===0&&row.tag===""&&typeof row.address==="string"&&addressPattern.test(row.address)&&!/^0x0{40}$/i.test(row.address))addresses.add(row.address.toLowerCase());
       }
       nonDefaultAddresses=addresses.size;
     }
     results.push({asset:id,enabled,nonDefaultAddresses});
   }
   return results;
 }
 async readCredit(expected:Parameters<typeof verifiedBinanceCredit>[1]):Promise<string|null>{
   await this.verifyPermissions();
   if(!hashPattern.test(expected.txHash)||!Object.values(BINANCE_ASSETS).some(a=>a===expected.asset))return null;
   const history=await this.get("history",{coin:expected.asset.coin,txId:expected.txHash,limit:"100"});
   return verifiedBinanceCredit(history,expected);
 }
}
export async function probeBinanceReadOnly():Promise<void>{
 if(process.env.RAILWAY_ENVIRONMENT_NAME!=="staging"||process.env.BINANCE_READONLY_PROBE_ENABLED!=="true")return;
 const key=process.env.BINANCE_READONLY_API_KEY,secret=process.env.BINANCE_READONLY_API_SECRET;
 if(!key||!secret){console.warn("[binance read-only] credentials missing");return;}
 try{
   const client=new BinanceReadOnlyClient(key,secret);
   const result=await client.probe();
   for(const item of result)console.info("[binance read-only] "+item.asset+": "+(item.enabled?"deposit network and contract verified":"not verified")+", non-default address candidates="+item.nonDefaultAddresses);
 }catch(error){
   // Only fixed enumerations, never a provider message, request URL, or raw error.
   const failure=error instanceof BinanceProbeFailure?error:null;
   console.warn("[binance read-only] probe failed: "+(failure?.kind??"unexpected-error")+
     (failure?.endpoint?" at "+failure.endpoint:""));
 }
}
