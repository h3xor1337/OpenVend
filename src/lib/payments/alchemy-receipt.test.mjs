import assert from "node:assert/strict";
import test from "node:test";
import { verifyTestnetTransfer } from "./alchemy-receipt.ts";
const addr = c => "0x" + c.repeat(40);
const hash = c => "0x" + c.repeat(64);
const topic = c => "0x" + "0".repeat(24) + c.repeat(40);
const qty = n => "0x" + n.toString(16);
const quote = { chainId: 11155111n, tokenContract: addr("a"), recipient: addr("b"),
  amountAtomic: 15000000n, validFrom: 1000n, validUntil: 2000n, minConfirmations: 2n };
function fixture() {
  return { chainId: qty(quote.chainId), requestedHash: hash("c"),
    canonicalBlock: { hash: hash("d"), number: "0x10", timestamp: qty(1500n) },
    finalizedBlock: { hash: hash("e"), number: "0x11" },
    receipt: { status: "0x1", transactionHash: hash("c"), blockHash: hash("d"), blockNumber: "0x10",
      logs: [{ address: quote.tokenContract, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic("f"), topic("b")],
        data: "0x" + quote.amountAtomic.toString(16).padStart(64, "0"), removed: false,
        transactionHash: hash("c"), blockHash: hash("d"), blockNumber: "0x10", logIndex: "0x2" }] } };
}
test("verified testnet transfer returns stable chain/hash/log identity", () => {
  const e = fixture(); const result = verifyTestnetTransfer(quote, e);
  assert.deepEqual(result, { eventId: `${quote.chainId}:${hash("c")}:2` });
  assert.deepEqual(verifyTestnetTransfer(quote, e), result);
  assert(verifyTestnetTransfer({ ...quote, chainId: 97n }, { ...e, chainId: "0x61" }));
});
test("reject mainnet and mismatched chain", () => {
  assert.equal(verifyTestnetTransfer({ ...quote, chainId: 1n }, { ...fixture(), chainId: "0x1" }), null);
  assert.equal(verifyTestnetTransfer(quote, { ...fixture(), chainId: "0x61" }), null);
});
test("reject wrong contract, recipient, exact amount, mint, and removed logs", () => {
  for (const mutate of [
    e => e.receipt.logs[0].address = addr("b"),
    e => e.receipt.logs[0].topics[2] = topic("a"),
    e => e.receipt.logs[0].data = hash("0"),
    e => e.receipt.logs[0].data = hash("f"),
    e => e.receipt.logs[0].topics[1] = hash("0"),
    e => e.receipt.logs[0].removed = true,
    e => e.receipt.logs.push({ ...e.receipt.logs[0], logIndex: "0x3" }),
  ]) { const e = fixture(); mutate(e); assert.equal(verifyTestnetTransfer(quote, e), null); }
});
test("reject failed, unfinalized, reorganized, mismatched and out-of-window receipts", () => {
  for (const mutate of [
    e => e.receipt.status = "0x0",
    e => e.finalizedBlock = null,
    e => e.finalizedBlock.number = "0x10",
    e => e.canonicalBlock.hash = hash("f"),
    e => e.receipt.transactionHash = hash("f"),
    e => e.receipt.logs[0].transactionHash = hash("f"),
    e => e.canonicalBlock.timestamp = qty(999n),
    e => e.canonicalBlock.timestamp = qty(2001n),
  ]) { const e = fixture(); mutate(e); assert.equal(verifyTestnetTransfer(quote, e), null); }
});
