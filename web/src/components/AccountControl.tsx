import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { useElections, useMyStatuses, type WalletOption } from "../chain/hooks";
import { useKeyBase, useRuntime } from "../chain/runtime";
import { useWallet } from "../chain/wallet";
import { chainLabel, fmtBalance, roleSummary } from "../lib/account";
import { explorerLink } from "../lib/explorer";
import { sameAddr, short } from "../lib/format";
import { Faucets } from "./Faucets";
import { Shard } from "./Shard";

/**
 * The one wallet control in the header. A single button element serves every state, so keyboard
 * focus survives connecting, switching and disconnecting, and the header never changes size.
 */
export function AccountControl() {
  const { runtime } = useRuntime();
  const wallet = useWallet();
  const { state, panel, request, error, opener, close, act } = wallet;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = panel !== null;
  const view = `${panel}:${request ? "waiting" : error ? "error" : "idle"}`;

  // Opening, or replacing what the panel shows, moves focus to the panel so it is read out and Tab
  // continues inside it. Closing gives focus back unless the user has already moved on.
  useEffect(() => {
    if (!open) return;
    const el = dialog.current;
    if (el && !(el.contains(document.activeElement) && document.activeElement !== document.body)) {
      el.focus({ preventScroll: true });
    }
  }, [open, view]);
  useEffect(() => {
    if (!open) return;
    const from = opener.current;
    const button = trigger.current;
    return () => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      const back = from?.isConnected ? from : button;
      back?.focus({ preventScroll: true });
    };
  }, [open, opener]);

  useEffect(() => {
    if (!open) return;
    const outside = (ev: Event) => {
      if (ev.target instanceof Node && !root.current?.contains(ev.target)) close();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  let label: ReactNode;
  let tone = "";
  switch (state.kind) {
    case "connected":
      tone = "account-on";
      label = (
        <>
          <Shard address={state.address} size={22} />
          <span className="mono">
            <span className="sr-only">Account </span>
            {short(state.address)}
          </span>
          <Chevron />
        </>
      );
      break;
    case "wrong-chain":
      tone = "account-wrong";
      label = request ? "Check your wallet" : `Switch to ${runtime.chain.name}`;
      break;
    case "connecting":
      label = "Check your wallet";
      break;
    case "reconnecting":
      label = "Reconnecting…";
      break;
    default:
      label = "Connect wallet";
  }

  return (
    <div className="account" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`account-btn ${tone}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={act}
        data-testid="account"
      >
        <span className="account-label">{label}</span>
      </button>
      {open && (
        <div ref={dialog} id={id} className="pop" role="dialog" aria-labelledby={`${id}-t`} tabIndex={-1}>
          {panel === "account" && state.kind === "connected" && <AccountPanel address={state.address} titleId={`${id}-t`} />}
          {panel === "switch" && state.kind === "wrong-chain" && <SwitchPanel chainId={state.chainId} titleId={`${id}-t`} />}
          {panel === "connect" && <ConnectPanel titleId={`${id}-t`} />}
        </div>
      )}
      <span className="sr-only" role="status">
        {state.kind === "connected" ? `Wallet connected: ${short(state.address)}` : ""}
      </span>
    </div>
  );
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M2.5 4.5 6 8l3.5-3.5" />
    </svg>
  );
}

// ------------------------------------------------------------------ connected

function AccountPanel({ address, titleId }: { address: Address; titleId: string }) {
  const { runtime } = useRuntime();
  const wallet = useWallet();
  const base = useKeyBase();
  const elections = useElections();
  const statuses = useMyStatuses(address);
  const balance = useQuery({
    queryKey: [...base, "balance", address],
    queryFn: () => runtime.client.getBalance({ address }),
    staleTime: 0,
  });
  const ready = elections.isSuccess && statuses.isSuccess;
  const role = roleSummary(
    elections.data?.filter((e) => sameAddr(e.admin, address)).length ?? 0,
    [...(statuses.data?.values() ?? [])].filter((s) => s.registered).length,
  );
  const link = explorerLink(runtime.deployment, "address", address);

  return (
    <>
      <div className="pop-id">
        <Shard address={address} size={40} />
        <div>
          <h2 id={titleId}>Your account</h2>
          <code title={address}>{short(address, 10, 8)}</code>
        </div>
      </div>
      <dl className="pop-facts">
        <div>
          <dt>Network</dt>
          <dd>{runtime.chain.name}</dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd data-testid="role">{ready ? role : "Reading…"}</dd>
        </div>
        <div>
          <dt>Balance</dt>
          <dd data-testid="balance">
            {balance.isSuccess ? `${fmtBalance(balance.data)} test ETH` : balance.isError ? "Couldn't read it" : "Reading…"}
          </dd>
        </div>
      </dl>
      {balance.data === 0n && !!runtime.deployment.faucets?.length && (
        <p className="pop-foot">
          You need a little to vote or create an election. <Faucets />
        </p>
      )}
      <ul className="pop-actions">
        <li>
          <CopyRow value={address} idle="Copy address" done="Address copied" />
        </li>
        {link && (
          <li>
            <a className="pop-row" href={link} target="_blank" rel="noopener noreferrer">
              View on explorer
              <NewTab />
            </a>
          </li>
        )}
        <li className="pop-last">
          <button type="button" className="pop-row" onClick={wallet.disconnect}>
            Disconnect
          </button>
        </li>
      </ul>
    </>
  );
}

function CopyRow({ value, idle, done }: { value: string; idle: string; done: string }) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (result === "idle") return;
    const t = setTimeout(() => setResult("idle"), 2_500);
    return () => clearTimeout(t);
  }, [result]);
  return (
    <button
      type="button"
      className="pop-row"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setResult("copied");
        } catch (err) {
          console.error("[ostrakon] clipboard", err);
          setResult("failed");
        }
      }}
    >
      <span aria-live="polite">
        {result === "copied" ? done : result === "failed" ? "Your browser blocked copying" : idle}
      </span>
    </button>
  );
}

function NewTab() {
  return (
    <>
      <span className="sr-only"> (opens in a new tab)</span>
      <svg className="newtab" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" />
      </svg>
    </>
  );
}

// ------------------------------------------------------------------ wrong network

function SwitchPanel({ chainId, titleId }: { chainId: number; titleId: string }) {
  const { runtime } = useRuntime();
  const wallet = useWallet();
  const target = runtime.chain.name;
  return (
    <>
      <h2 id={titleId}>Switch to {target}</h2>
      <p>
        Your wallet is on {chainLabel(chainId)}. Ostrakon's contract is on {target}.
      </p>
      {wallet.request ? (
        <p className="pop-wait">Approve the change in your wallet. If it doesn't know {target}, it will offer to add it.</p>
      ) : (
        <>
          {wallet.error && (
            <p className="pop-error" role="alert">
              {wallet.error.message}
            </p>
          )}
          <button type="button" className="btn btn-solid pop-main" onClick={() => void wallet.switchChain()}>
            {wallet.error ? "Try again" : `Switch to ${target}`}
          </button>
        </>
      )}
      <ul className="pop-actions">
        <li className="pop-last">
          <button type="button" className="pop-row" onClick={wallet.disconnect}>
            Disconnect
          </button>
        </li>
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ not connected

function ConnectPanel({ titleId }: { titleId: string }) {
  const wallet = useWallet();
  const { request, error, wallets } = wallet;

  if (request?.kind === "connect") {
    return (
      <>
        <h2 id={titleId}>Check {request.wallet}</h2>
        <p className="pop-wait">
          Approve the connection there. If nothing opened, select the wallet's icon in your browser's toolbar and unlock
          it.
        </p>
        <button type="button" className="btn btn-quiet pop-main" onClick={wallet.abandon}>
          {wallets.length > 1 ? "Choose another wallet" : "Stop waiting"}
        </button>
      </>
    );
  }
  if (wallets.length === 0) return <GetWallet titleId={titleId} />;
  return (
    <>
      <h2 id={titleId}>{wallets.length > 1 ? "Choose a wallet" : "Connect your wallet"}</h2>
      {error && (
        <p className="pop-error" role="alert">
          {error.message}
        </p>
      )}
      <ul className="pop-wallets" aria-label="Wallets in this browser">
        {wallets.map((w) => (
          <li key={w.id}>
            <button type="button" className="pop-row" onClick={() => void wallet.connect(w.id)}>
              <WalletIcon wallet={w} />
              {w.name}
            </button>
          </li>
        ))}
      </ul>
      <p className="pop-foot">This shares your public address. Each vote still needs your approval in the wallet.</p>
    </>
  );
}

function WalletIcon({ wallet }: { wallet: WalletOption }) {
  if (wallet.icon) return <img className="wallet-icon" src={wallet.icon} alt="" width={32} height={32} />;
  return (
    <span className="wallet-icon wallet-letter" aria-hidden="true">
      {wallet.name.charAt(0)}
    </span>
  );
}

/** Phones have no extensions: there, the page has to be opened inside a wallet app. */
function GetWallet({ titleId }: { titleId: string }) {
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const here = window.location.href;
  return (
    <>
      <h2 id={titleId}>You need a wallet to vote</h2>
      <p>
        It holds your account and signs what you do. It's free, and you can read every election here without one.
      </p>
      {phone ? (
        <>
          <p>On a phone, open this page in the browser inside your wallet app.</p>
          <ul className="pop-actions">
            <li>
              <a className="pop-row" href={`https://link.metamask.io/dapp/${here.replace(/^https?:\/\//, "")}`}>
                Open in MetaMask
              </a>
            </li>
            <li>
              <CopyRow value={here} idle="Copy this page's link" done="Link copied" />
            </li>
          </ul>
        </>
      ) : (
        <>
          <ol className="pop-steps">
            <li>
              Install{" "}
              <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
                MetaMask
                <NewTab />
              </a>{" "}
              or{" "}
              <a href="https://rabby.io/" target="_blank" rel="noopener noreferrer">
                Rabby
                <NewTab />
              </a>
              .
            </li>
            <li>Create an account. Never share its recovery phrase.</li>
            <li>Reload this page and connect.</li>
          </ol>
          <button type="button" className="btn btn-quiet pop-main" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </>
      )}
    </>
  );
}
