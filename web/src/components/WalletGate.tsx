import { useRuntime } from "../chain/runtime";
import { useWallet } from "../chain/wallet";

/**
 * Stands in for an action that needs a connected wallet on the right network: says what is missing
 * and offers the button that fixes it, instead of a disabled control. Renders nothing once ready.
 */
export function WalletGate({ to }: { to: string }) {
  const { runtime } = useRuntime();
  const wallet = useWallet();
  const s = wallet.state;
  if (s.kind === "connected") return null;
  const wrong = s.kind === "wrong-chain";
  return (
    <div className="gate">
      <p>{wrong ? `Switch your wallet to ${runtime.chain.name} ${to}.` : `Connect a wallet ${to}.`}</p>
      <button type="button" className="btn btn-quiet" onClick={wallet.act}>
        {wrong ? `Switch to ${runtime.chain.name}` : "Connect wallet"}
      </button>
    </div>
  );
}
