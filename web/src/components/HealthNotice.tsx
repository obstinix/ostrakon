import { isLocal } from "../chain/deployment";
import { useRuntime } from "../chain/runtime";
import { short } from "../lib/format";
import { Explore } from "./Explore";

/**
 * Explains the chain conditions that would otherwise look like a blank or broken page: chain
 * unreachable, or no contract at the saved address. Wallet conditions live in the account control.
 */
export function HealthNotice() {
  const { runtime, health } = useRuntime();
  const { deployment, chain } = runtime;
  const local = isLocal(deployment);
  const notices: { tone: "error"; title: string; body: React.ReactNode; id: string }[] = [];

  if (health.rpc === "down") {
    notices.push({
      id: "rpc-down",
      tone: "error",
      title: "Can't reach the chain",
      body: local ? (
        <>
          Nothing is answering at <code>{deployment.rpcs[0]?.url}</code>. Start it again with <code>npm run dev</code>.
          This page reconnects by itself; until then it shows the last data it read.
        </>
      ) : (
        <>
          None of the public {chain.name} nodes this page uses is answering. Check your internet connection. This page
          keeps trying by itself; until then it shows the last data it read.
        </>
      ),
    });
  } else if (health.rpc === "up" && health.code === "missing") {
    notices.push({
      id: "stale",
      tone: "error",
      title: "The contract isn't at the saved address",
      body: local ? (
        <>
          The chain is up, but there's no contract code at <code>{short(deployment.address, 10, 6)}</code>. The local
          chain probably restarted and lost its state. Run <code>npm run chain:deploy</code> to deploy it again; this
          page picks it up by itself. Anything still shown below was read before the restart and is not on this chain.
        </>
      ) : (
        <>
          {chain.name} is answering, but there's no contract code at{" "}
          <Explore kind="address" value={deployment.address}>
            <code>{short(deployment.address, 10, 6)}</code>
          </Explore>
          . The network may have been reset. Anything still shown below was read earlier.
        </>
      ),
    });
  }

  if (notices.length === 0) return null;
  return (
    <div className="notices" aria-live="polite">
      {notices.map((n) => (
        <section key={n.id} className={`notice notice-${n.tone}`} data-testid={`notice-${n.id}`}>
          <h2>{n.title}</h2>
          <p>{n.body}</p>
        </section>
      ))}
    </div>
  );
}
