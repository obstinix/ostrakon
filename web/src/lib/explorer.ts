import type { Deployment } from "../chain/deployment";

/** Block explorer link, or undefined when this chain has none (a local chain). */
export function explorerLink(
  deployment: Pick<Deployment, "explorerUrl">,
  kind: "address" | "block" | "tx",
  value: string,
): string | undefined {
  return deployment.explorerUrl ? `${deployment.explorerUrl.replace(/\/+$/, "")}/${kind}/${value}` : undefined;
}
