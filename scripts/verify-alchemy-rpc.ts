/** Isolated provider contract tests; no network or actual wallet. */
import assert from "node:assert/strict";
import { verifyAlchemyTestnetReceipt, probeAlchemyTestnets } from "../src/lib/payments/alchemy-rpc";
const old = process.env.ALCHEMY_TESTNET_API_KEY, originalFetch = globalThis.fetch;
const key = "DUMMY-test-only-key", hash = (c: string) => "0x" + c.repeat(64);
const addr = (c: string) => "0x" + c.repeat(40);
const topic = (c: string) => "0x" + "0".repeat(24) + c.repeat(40);
const quote = { chainId: 11155111n, tokenContract: addr("a"), recipient: addr("b"),
  amountAtomic: 15000000n, validFrom: 1000n, validUntil: 2000n, minConfirmations: 2n };

async function main() {
  process.env.ALCHEMY_TESTNET_API_KEY = key;
  let wrongChain = false, fail = false, calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = String(input);
    assert([ `https://eth-sepolia.g.alchemy.com/v2/${key}`, `https://bnb-testnet.g.alchemy.com/v2/${key}` ].includes(url));
    assert.equal(init?.redirect, "error"); assert.equal(init?.cache, "no-store");
    const body = JSON.parse(String(init?.body));
    if (fail) throw new Error("transport leaked " + key);
    let result;
    switch (body.method) {
      case "eth_chainId": result = wrongChain ? "0x1" : url.includes("bnb-testnet") ? "0x61" : "0xaa36a7"; break;
      case "eth_getTransactionReceipt":
        assert.deepEqual(body.params, [hash("c")]);
        result = { status: "0x1", transactionHash: hash("c"), blockHash: hash("d"), blockNumber: "0x10",
          logs: [{ address: quote.tokenContract, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic("f"), topic("b")],
            data: "0x" + quote.amountAtomic.toString(16).padStart(64, "0"), removed: false,
            transactionHash: hash("c"), blockHash: hash("d"), blockNumber: "0x10", logIndex: "0x2" }] };
        break;
      case "eth_getBlockByNumber":
        assert.equal(body.params[1], false);
        result = body.params[0] === "finalized" ? { hash: hash("e"), number: "0x11" } :
          { hash: hash("d"), number: "0x10", timestamp: "0x5dc" };
        break;
      default: throw new Error("unexpected RPC method");
    }
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  };
  assert.deepEqual(await verifyAlchemyTestnetReceipt(quote, hash("c")), { eventId: `11155111:${hash("c")}:2` });
  assert.deepEqual(await verifyAlchemyTestnetReceipt({ ...quote, chainId: 97n }, hash("c")), { eventId: `97:${hash("c")}:2` });
  const before = calls;
  await assert.rejects(verifyAlchemyTestnetReceipt({ ...quote, chainId: 1n }, hash("c")), /testnet only/);
  assert.equal(await verifyAlchemyTestnetReceipt(quote, "bad-hash"), null);
  assert.equal(calls, before);
  wrongChain = true;
  await assert.rejects(verifyAlchemyTestnetReceipt(quote, hash("c")), /chain mismatch/);
  wrongChain = false;
  fail = true;
  await assert.rejects(verifyAlchemyTestnetReceipt(quote, hash("c")), (error: Error) => error.message === "Alchemy testnet RPC request failed");
  fail = false;
  await probeAlchemyTestnets();
  console.info("PASS read-only testnet RPC host/method restrictions, canonical evidence, chain mismatch, secret redaction and health probes (mock API)");
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => {
  globalThis.fetch = originalFetch;
  if (old === undefined) delete process.env.ALCHEMY_TESTNET_API_KEY; else process.env.ALCHEMY_TESTNET_API_KEY = old;
});
