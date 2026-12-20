import { createHash } from "node:crypto";

/** Bounded process-local sliding-window limiter. Single-instance protection,
 * not a replacement for an authenticated edge or distributed rate limiter. */
interface Bucket { timestamps:number[]; expiresAt:number }
export interface RateLimitOptions { key:string; limit:number; windowMs:number }

export class SlidingWindowLimiter {
  private readonly buckets=new Map<string,Bucket>();
  private nextSweep=0;
  constructor(private readonly maxBuckets=10_000,private readonly clock=Date.now){}
  consume({key,limit,windowMs}:RateLimitOptions):boolean{
    if(!key||key.length>512||!Number.isSafeInteger(limit)||limit<1||limit>10_000||
        !Number.isSafeInteger(windowMs)||windowMs<1||windowMs>86_400_000)return false;
    const now=this.clock();
    // Hash keys to avoid keeping raw order tokens or email addresses in memory.
    const fingerprint=createHash("sha256").update(key).digest("hex");
    if(now>=this.nextSweep||this.buckets.size>=this.maxBuckets){
      for(const [id,bucket] of this.buckets)if(bucket.expiresAt<=now)this.buckets.delete(id);
      this.nextSweep=now+30_000;
    }
    let bucket=this.buckets.get(fingerprint);
    if(!bucket){
      // Never evict active buckets to make room for rotating spoofed identities.
      if(this.buckets.size>=this.maxBuckets)return false;
      bucket={timestamps:[],expiresAt:now+windowMs};
      this.buckets.set(fingerprint,bucket);
    }
    bucket.timestamps=bucket.timestamps.filter(t=>now-t<windowMs);
    if(bucket.timestamps.length>=limit)return false;
    bucket.timestamps.push(now);
    bucket.expiresAt=now+windowMs;
    return true;
  }
}
interface GlobalWithLimiter {webshopBoundedRateLimiter?:SlidingWindowLimiter}
const state=globalThis as GlobalWithLimiter;
export function consumeRateLimit(options:RateLimitOptions):boolean{
  return (state.webshopBoundedRateLimiter??=new SlidingWindowLimiter()).consume(options);
}
/** Global service budget must be checked before untrusted per-client headers. */
export function consumePublicBudget(scope:"checkout"|"coupon"|"coins"|"ordersync"|"paypal-return"|"track"):boolean{
  const limits={checkout:120,coupon:240,coins:240,ordersync:240,"paypal-return":240,track:1200};
  return consumeRateLimit({key:"public-budget:"+scope,limit:limits[scope],windowMs:60_000});
}
