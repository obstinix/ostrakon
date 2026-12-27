import type { ReactNode } from "react";
import { Link } from "react-router";
import { useRuntime } from "../chain/runtime";
import { explorerLink } from "../lib/explorer";
import { short } from "../lib/format";
import { CopyButton } from "./Copy";

/** Links to the block explorer where the chain has one; plain text on a local chain. */
function Explore({ href, children }: { href: string | undefined; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only"> (block explorer, opens in a new tab)</span>
    </a>
  );
}

export function Footer({ inert }: { inert: boolean }) {
  const { runtime, health } = useRuntime();
  const { deployment, chain } = runtime;
  const block = health.block?.toString();
  const reach = health.rpc === "up" ? "Answering" : health.rpc === "down" ? "Not answering" : "Checking";

  return (
    <footer className="colophon" inert={inert}>
      <dl className="record" aria-label="Where the elections are stored">
        <div>
          <dt>Contract</dt>
          <dd>
            <Explore href={explorerLink(deployment, "address", deployment.address)}>
              <code title={deployment.address}>{short(deployment.address, 10, 8)}</code>
            </Explore>{" "}
            <CopyButton value={deployment.address} label="contract address" />
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>
            {chain.name}, chain <code>{chain.id}</code>
            <span className={`reach reach-${health.rpc}`}>{reach}</span>
          </dd>
        </div>
        <div>
          <dt>Latest block</dt>
          <dd data-testid="block-number">
            {block ? (
              <Explore href={explorerLink(deployment, "block", block)}>
                <code>#{block}</code>
              </Explore>
            ) : (
              <span className="muted">{health.rpc === "down" ? "Unknown" : "Reading…"}</span>
            )}
          </dd>
        </div>
      </dl>
      <div className="colophon-notes">
        <p>
          Votes become <strong>public</strong> on chain once they are counted. <Link to="/how">How it works</Link>
        </p>
        <p className="muted">
          Developed by Piyush Pandey (obstinix).{" "}
          <a href="https://github.com/obstinix/ostrakon" rel="noopener noreferrer">
            Source on GitHub
          </a>
          , under the Boost Software License 1.0.
        </p>
      </div>
    </footer>
  );
}
