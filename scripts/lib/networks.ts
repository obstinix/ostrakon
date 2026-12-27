// Where Ostrakon can be deployed and how the site reads it. To move to another network, add it here and
// deploy: the deploy script copies these settings into the deployment record that the site loads.
import type { Deployment } from "../../web/src/chain/deployment.ts";

export type NetworkSettings = Pick<Deployment, "chainName" | "rpcs" | "blockTime" | "explorerUrl" | "faucets">;

/**
 * Public endpoints only: every URL here ends up in the site, so none may contain a key. Each was checked
 * on 2026-12-27 for browser access (CORS) and for the block range it accepts in eth_getLogs.
 */
export const NETWORKS: Record<number, NetworkSettings> = {
  11155111: {
    chainName: "Sepolia",
    blockTime: 12,
    rpcs: [
      // Keeps the full history; refuses ranges over 10,000 blocks.
      { url: "https://rpc.sepolia.ethpandaops.io", logRange: 9_000 },
      // Same range, but drops old logs. It says so instead of returning none, so the next node is asked.
      { url: "https://ethereum-sepolia-rpc.publicnode.com", logRange: 9_000 },
      // Keeps the full history; refuses ranges over 1,400 blocks.
      { url: "https://gateway.tenderly.co/public/sepolia", logRange: 1_000 },
      // At most 100 blocks of logs, so only used for everything else.
      { url: "https://sepolia.drpc.org" },
    ],
    explorerUrl: "https://sepolia.etherscan.io",
    faucets: [
      { name: "Google Cloud", url: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia" },
      { name: "the PoW faucet", url: "https://sepolia-faucet.pk910.de/" },
    ],
  },
};
