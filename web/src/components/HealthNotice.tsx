import { useRuntime } from "../chain/runtime";
import { short } from "../lib/format";

/**
 * Explains the chain conditions that would otherwise look like a blank or broken page: chain
 * unreachable, or no contract at the saved address. Wallet conditions live in the account control.
 */
export function HealthNotice() {
  const { runtime, health } = useRuntime();
  const notices: { tone: "error"; title: string; body: React.ReactNode; id: string }[] = [];

  if (health.rpc === "down") {
    notices.push({
      id: "rpc-down",
      tone: "error",
      title: "Can't reach the chain",
      body: (
        <>
          Nothing is answering at <code>{runtime.deployment.rpcUrl}</code>. If you are running locally, start it again
          with <code>npm run dev</code>. This page reconnects by itself; until then it shows the last data it read.
        </>
      ),
    });
  } else if (health.rpc === "up" && health.code === "missing") {
    notices.push({
      id: "stale",
      tone: "error",
      title: "The contract isn't at the saved address",
      body: (
        <>
          The chain is up, but there's no contract code at <code>{short(runtime.deployment.address, 10, 6)}</code>.
          This usually means the local chain restarted and lost its state. Run <code>npm run chain:deploy</code> to
          deploy and seed it again; this page picks it up by itself. Anything still shown below was read before the
          restart and is not on this chain.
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
