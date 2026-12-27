import { formatEther } from "viem";
import { plural } from "./format";

/** Balance for people: four decimals at most, and never "0" for an amount that isn't zero. */
export function fmtBalance(wei: bigint): string {
  if (wei === 0n) return "0";
  const eth = Number(formatEther(wei));
  if (eth < 0.0001) return "less than 0.0001";
  return eth.toLocaleString("en-US", { maximumFractionDigits: 4, useGrouping: true });
}

export function roleSummary(adminOf: number, voterIn: number): string {
  if (adminOf && voterIn) return `Admin of ${adminOf}, voter in ${voterIn}`;
  if (adminOf) return `Admin of ${plural(adminOf, "election")}`;
  if (voterIn) return `Voter in ${plural(voterIn, "election")}`;
  return "None yet";
}

const CHAIN_NAMES: Record<number, string> = {
  1: "Ethereum mainnet",
  10: "OP Mainnet",
  56: "BNB Smart Chain",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum One",
  59144: "Linea",
  11155111: "Sepolia",
};

export function chainLabel(id: number): string {
  return CHAIN_NAMES[id] ?? `chain ${id}`;
}
