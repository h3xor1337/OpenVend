import { verifyTestnetTransfer, type TestnetQuote } from "./alchemy-receipt";

const NETWORKS = { "eth-sepolia": 11155111n, "bnb-testnet": 97n } as const;
type Network = keyof typeof NETWORKS;
type Evidence = Parameters<typeof verifyTestnetTransfer>[1];
const HASH = /^0x[0-9a-f]{64}$/i;
const HEX = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
type Method = "eth_chainId" | "eth_getTransactionReceipt" | "eth_getBlockByNumber";

function networkFor(chainId: bigint): Network {
  if (chainId === NETWORKS["eth-sepolia"]) return "eth-sepolia";
  if (chainId === NETWORKS["bnb-testnet"]) return "bnb-testnet";
  throw new Error("Alchemy testnet only");
}

async function rpc<T>(network: Network, method: Method, params: unknown[]): Promise<T> {
  const key = process.env.ALCHEMY_TESTNET_API_KEY;
  if (!key || !/^[A-Za-z0-9_-]{10,200}$/.test(key)) throw new Error("Alchemy testnet key missing or malformed");
  // Only hard-coded testnet hostnames, read-only RPC methods and no redirects.
  // Do not log the URL, key, upstream error body or transport exception.
  try {
    const response = await fetch(`https://${network}.g.alchemy.com/v2/${key}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("HTTP error");
    const payload = await response.json();
    if (payload?.jsonrpc !== "2.0" || payload.id !== 1 || payload.error || !("result" in payload)) {
      throw new Error("RPC error");
    }
    return payload.result as T;
  } catch { throw new Error("Alchemy testnet RPC request failed"); }
}

async function checkChain(network: Network): Promise<string> {
  const chain = await rpc<string>(network, "eth_chainId", []);
  if (typeof chain !== "string" || !HEX.test(chain) || BigInt(chain) !== NETWORKS[network]) {
    throw new Error("Alchemy testnet chain mismatch");
  }
  return chain;
}

/** Read-only provider evidence. Never authorizes an order or exchanges funds. */
export async function verifyAlchemyTestnetReceipt(quote: TestnetQuote, hash: string) {
  const network = networkFor(quote.chainId);
  if (!HASH.test(hash)) return null;
  const chainId = await checkChain(network);
  const receipt = await rpc<Evidence["receipt"]>(network, "eth_getTransactionReceipt", [hash]);
  if (!receipt || typeof receipt.blockNumber !== "string" || !HEX.test(receipt.blockNumber)) return null;
  const [canonicalBlock, finalizedBlock] = await Promise.all([
    rpc<Evidence["canonicalBlock"]>(network, "eth_getBlockByNumber", [receipt.blockNumber, false]),
    rpc<Evidence["finalizedBlock"]>(network, "eth_getBlockByNumber", ["finalized", false]),
  ]);
  return verifyTestnetTransfer(quote, { chainId, requestedHash: hash, receipt, canonicalBlock, finalizedBlock });
}

/** Bounded, read-only checks run at staging boot only when credentials are provided. */
export async function probeAlchemyTestnets(): Promise<void> {
  for (const network of Object.keys(NETWORKS) as Network[]) {
    try {
      await checkChain(network);
      const block = await rpc<Evidence["finalizedBlock"]>(network, "eth_getBlockByNumber", ["finalized", false]);
      if (!block || typeof block.hash !== "string" || !HASH.test(block.hash) ||
          typeof block.number !== "string" || !HEX.test(block.number)) throw new Error("Missing finalized block");
      console.info(`[alchemy testnet] ${network}: chain and finalized block verified`);
    } catch {
      console.warn(`[alchemy testnet] ${network}: read-only probe failed`);
    }
  }
}
