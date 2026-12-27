import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useWalletController, type WalletState } from "./hooks";

/** The panel under the account control. Which one can be open follows from the wallet's state. */
export type WalletPanel = "connect" | "switch" | "account";

function panelFor(state: WalletState): WalletPanel {
  return state.kind === "connected" ? "account" : state.kind === "wrong-chain" ? "switch" : "connect";
}

function useWalletUi() {
  const wallet = useWalletController();
  const [requested, setRequested] = useState<WalletPanel | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const { state, wallets, connect, switchChain, disconnect } = wallet;
  const current = panelFor(state);
  // A panel for a state that has passed (the wallet locked itself, say) simply isn't open any more.
  const panel = requested === current ? requested : null;

  const open = useCallback((p: WalletPanel) => {
    const from = document.activeElement;
    // Safari does not focus a clicked button, which leaves the body here: fall back to the account button.
    opener.current = from instanceof HTMLElement && from !== document.body ? from : null;
    setRequested(p);
  }, []);
  const close = useCallback(() => setRequested(null), []);

  const connectWith = useCallback(
    async (walletId?: string) => {
      if (await connect(walletId)) setRequested(null);
    },
    [connect],
  );
  const switchNetwork = useCallback(async () => {
    if (await switchChain()) setRequested(null);
  }, [switchChain]);
  const leave = useCallback(() => {
    setRequested(null);
    disconnect();
  }, [disconnect]);

  /** What the account control does when pressed, in every state. In-page prompts reuse it. */
  const act = useCallback(() => {
    if (panel) return close();
    open(current);
    if (state.kind === "wrong-chain") void switchNetwork();
    else if (current === "connect" && state.kind !== "connecting" && wallets.length === 1) void connectWith(wallets[0]!.id);
  }, [panel, close, open, current, state.kind, wallets, switchNetwork, connectWith]);

  return useMemo(
    () => ({ ...wallet, panel, opener, act, close, connect: connectWith, switchChain: switchNetwork, disconnect: leave }),
    [wallet, panel, act, close, connectWith, switchNetwork, leave],
  );
}

type Wallet = ReturnType<typeof useWalletUi>;
const WalletContext = createContext<Wallet | null>(null);

/** One wallet controller for the whole app (one provider probe, one error slot, one open panel). */
export function WalletProvider({ children }: { children: ReactNode }) {
  const wallet = useWalletUi();
  return <WalletContext.Provider value={wallet}>{children}</WalletContext.Provider>;
}

export function useWallet(): Wallet {
  const w = useContext(WalletContext);
  if (!w) throw new Error("useWallet outside WalletProvider");
  return w;
}
