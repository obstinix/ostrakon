import type { ReactNode } from "react";
import { useRuntime } from "../chain/runtime";
import { explorerLink } from "../lib/explorer";

/** Links to the block explorer where the chain has one; plain content on a local chain. */
export function Explore({ kind, value, children }: { kind: "address" | "block" | "tx"; value: string; children: ReactNode }) {
  const { runtime } = useRuntime();
  const href = explorerLink(runtime.deployment, kind, value);
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only"> (block explorer, opens in a new tab)</span>
    </a>
  );
}
