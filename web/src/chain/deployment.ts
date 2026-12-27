import { isAddress, type Address, type Hash } from "viem";

/** One node the browser may read from. Its URL is public: never put one that carries a private key here. */
export interface RpcEndpoint {
  url: string;
  /** Most blocks this node accepts in one eth_getLogs request. Leave out to never ask it for logs. */
  logRange?: number;
}

export interface NamedLink {
  name: string;
  url: string;
}

/**
 * Everything the site knows about where it runs. Written by the deploy scripts from the settings in
 * scripts/lib/networks.ts and served as deployment.json, so moving to another chain needs no code change.
 */
export interface Deployment {
  chainId: number;
  chainName: string;
  /** Tried in order: the next one is used when one fails. */
  rpcs: RpcEndpoint[];
  /** Seconds between blocks. Sets how often the page looks for news. */
  blockTime: number;
  /** Block explorer origin, e.g. https://sepolia.etherscan.io. Absent for a local chain. */
  explorerUrl?: string;
  /** Where to get free test coins. Absent where nobody needs one. */
  faucets?: NamedLink[];
  address: Address;
  deployBlock: string; // decimal string (JSON has no bigint)
  deployTx: Hash;
  deployedAt: string; // ISO time
}

/** Anvil's chain id: the only chain that is expected to restart from zero. */
export const LOCAL_CHAIN_ID = 31337;
export const isLocal = (d: Pick<Deployment, "chainId">): boolean => d.chainId === LOCAL_CHAIN_ID;

export type DeploymentLoad =
  | { status: "ok"; deployment: Deployment }
  | { status: "missing" } // file absent: dev script not run / no contract published with the site
  | { status: "invalid" }; // file present but malformed

const isHttps = (v: unknown): v is string => typeof v === "string" && /^https:\/\//.test(v);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

function isEndpoint(v: unknown): v is RpcEndpoint {
  if (!isRecord(v) || typeof v.url !== "string" || !/^https?:\/\//.test(v.url)) return false;
  return v.logRange === undefined || (Number.isInteger(v.logRange) && (v.logRange as number) > 0);
}

export function parseDeployment(raw: unknown): Deployment | null {
  if (!isRecord(raw)) return null;
  const d = raw;
  if (
    typeof d.chainId !== "number" ||
    typeof d.chainName !== "string" ||
    !Array.isArray(d.rpcs) ||
    !d.rpcs.every(isEndpoint) ||
    !d.rpcs.some((r) => r.logRange !== undefined) ||
    typeof d.blockTime !== "number" ||
    !(d.blockTime > 0) ||
    typeof d.address !== "string" ||
    !isAddress(d.address) ||
    typeof d.deployBlock !== "string" ||
    !/^\d+$/.test(d.deployBlock) ||
    typeof d.deployTx !== "string" ||
    typeof d.deployedAt !== "string"
  ) {
    return null;
  }
  // Rendered as links, so only https is accepted.
  if (d.explorerUrl !== undefined && !isHttps(d.explorerUrl)) return null;
  if (
    d.faucets !== undefined &&
    !(Array.isArray(d.faucets) && d.faucets.every((f) => isRecord(f) && typeof f.name === "string" && isHttps(f.url)))
  ) {
    return null;
  }
  return d as unknown as Deployment;
}

export async function loadDeployment(url: string): Promise<DeploymentLoad> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return { status: "missing" };
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("json")) return { status: "missing" };
    const parsed = parseDeployment(await res.json());
    return parsed ? { status: "ok", deployment: parsed } : { status: "invalid" };
  } catch (err) {
    console.error("deployment: failed to load", err);
    return { status: "missing" };
  }
}
