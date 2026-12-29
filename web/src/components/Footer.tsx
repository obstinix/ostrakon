import { Link } from "react-router";
import { isLocal } from "../chain/deployment";
import { useRuntime } from "../chain/runtime";
import { short } from "../lib/format";
import { CopyButton } from "./Copy";
import { Explore } from "./Explore";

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
            <Explore kind="address" value={deployment.address}>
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
              <Explore kind="block" value={block}>
                <code key={block} className="tick">
                  #{block}
                </code>
              </Explore>
            ) : (
              <span className="muted">{health.rpc === "down" ? "Unknown" : "Reading…"}</span>
            )}
          </dd>
        </div>
      </dl>
      <div className="colophon-notes">
        <p>
          {isLocal(deployment)
            ? "This is a local development chain. "
            : `Ostrakon runs on the ${chain.name} test network and uses free test coins, not real money. `}
          Votes become <strong>public</strong> once they are counted. The contract has had no external audit.{" "}
          <Link to="/how">How it works</Link>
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
