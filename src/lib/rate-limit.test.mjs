import test from "node:test";
import assert from "node:assert/strict";
import {SlidingWindowLimiter} from "./rate-limit.ts";
test("rate limiting bounds spoofed identities without evicting active buckets",()=>{
 let now=0;
 const limiter=new SlidingWindowLimiter(2,()=>now);
 const hit=key=>limiter.consume({key,limit:2,windowMs:100});
 assert.equal(hit("a"),true);
 assert.equal(hit("a"),true);
 assert.equal(hit("a"),false);
 assert.equal(hit("b"),true);
 assert.equal(hit("spoofed-c"),false);
 assert.equal(hit("a"),false);
 now=101;
 assert.equal(hit("spoofed-c"),true);
 assert.equal(hit("a"),true);
 assert.equal(hit("b"),false);
});
test("rate limiting rejects oversized or invalid inputs",()=>{
 const limiter=new SlidingWindowLimiter(2,()=>1);
 assert.equal(limiter.consume({key:"x".repeat(513),limit:2,windowMs:100}),false);
 assert.equal(limiter.consume({key:"a",limit:0,windowMs:100}),false);
 assert.equal(limiter.consume({key:"a",limit:2,windowMs:100}),true);
});
