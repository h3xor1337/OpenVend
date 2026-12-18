/** Testnet-only receipt validation. Not an order claim or authorization to fulfill. */
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const HASH = /^0x[0-9a-f]{64}$/i;
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
const TEST_CHAINS = new Set([11155111n, 97n]); // Ethereum Sepolia and BNB testnet.
const ZERO = "0x" + "0".repeat(40);
const equal = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const quantity = (v: unknown) => typeof v === "string" && v.length <= 66 && QUANTITY.test(v) ? BigInt(v) : null;

export type TestnetQuote = {
  chainId: bigint;
  tokenContract: string;
  recipient: string;
  amountAtomic: bigint;
  validFrom: bigint; // Unix seconds, server quote creation.
  validUntil: bigint;
  minConfirmations: bigint;
};
type Log = {
  address?: string;
  topics?: string[];
  data?: string;
  removed?: boolean;
  transactionHash?: string;
  blockHash?: string;
  blockNumber?: string;
  logIndex?: string;
};
type Receipt = {
  status?: string;
  transactionHash?: string;
  blockHash?: string;
  blockNumber?: string;
  logs?: Log[];
};
type Block = { hash?: string; number?: string; timestamp?: string };
type Evidence = {
  chainId: string;
  requestedHash: string;
  receipt: Receipt | null;
  canonicalBlock: Block | null; // eth_getBlockByNumber(receipt.blockNumber, false)
  finalizedBlock: Block | null; // independently fetched finalized header
};

/** Call with independently fetched RPC evidence and immutable server quote only.
 * The result is evidence for review; caller must bind a unique order and atomically
 * claim the event in the DB before any fulfillment. Exchange deposit credit is separate.
 */
export function verifyTestnetTransfer(q: TestnetQuote, e: Evidence): { eventId: string } | null {
  if (!TEST_CHAINS.has(q.chainId) || quantity(e.chainId) !== q.chainId ||
      !ADDRESS.test(q.tokenContract) || !ADDRESS.test(q.recipient) ||
      equal(q.recipient, ZERO) || equal(q.tokenContract, ZERO) ||
      q.amountAtomic <= 0n || q.amountAtomic >= 2n ** 256n ||
      q.minConfirmations < 1n || q.validFrom < 0n || q.validUntil <= q.validFrom ||
      !HASH.test(e.requestedHash)) return null;
  const { receipt: r, canonicalBlock: b, finalizedBlock: f } = e;
  if (!r || !b || !f || r.status !== "0x1" || !equal(r.transactionHash, e.requestedHash) ||
      typeof r.blockHash !== "string" || !HASH.test(r.blockHash) || !equal(b.hash, r.blockHash) ||
      typeof f.hash !== "string" || !HASH.test(f.hash) || !Array.isArray(r.logs)) return null;
  const height = quantity(r.blockNumber), canonicalHeight = quantity(b.number), finalized = quantity(f.number);
  const timestamp = quantity(b.timestamp);
  if (height === null || canonicalHeight !== height || finalized === null ||
      finalized - height + 1n < q.minConfirmations ||
      (finalized === height && !equal(f.hash, r.blockHash)) ||
      timestamp === null || timestamp < q.validFrom || timestamp > q.validUntil) return null;
  const recipientTopic = "0x" + "0".repeat(24) + q.recipient.slice(2);
  const matches = r.logs.filter(l => l && l.removed === false &&
    equal(l.address, q.tokenContract) && Array.isArray(l.topics) && l.topics.length === 3 &&
    equal(l.topics[0], TRANSFER) && /^0x0{24}[0-9a-f]{40}$/i.test(l.topics[1] ?? "") &&
    !equal(l.topics[1], "0x" + "0".repeat(64)) && equal(l.topics[2], recipientTopic) &&
    typeof l.data === "string" && HASH.test(l.data) && BigInt(l.data) === q.amountAtomic &&
    equal(l.transactionHash, e.requestedHash) && equal(l.blockHash, r.blockHash!) &&
    quantity(l.blockNumber) === height && quantity(l.logIndex) !== null);
  if (matches.length !== 1) return null;
  return { eventId: `${q.chainId}:${e.requestedHash.toLowerCase()}:${quantity(matches[0]!.logIndex)}` };
}
