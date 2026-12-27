import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Address, EIP1193Provider } from "viem";
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import { decodeError, type Curated } from "./errors";
import {
  getCommitment,
  getAllVoters,
  getElectionDetail,
  getVoterStatus,
  listElections,
  listVoterStatuses,
  msToScheduledChange,
  recordsOf,
  type AuditEntry,
  type ElectionSummary,
} from "./reads";
import { useKeyBase, useRuntime } from "./runtime";

/** Reads only run while the contract is known to exist at the configured address. */
function useReady(): boolean {
  const { health } = useRuntime();
  return health.rpc === "up" && health.code === "present";
}

/** A schedule opens and closes voting without a transaction, so no event announces it: read again then. */
function untilScheduled(list: ElectionSummary[] | undefined, blockTime: number): number | false {
  return list ? msToScheduledChange(list, Date.now(), blockTime) : false;
}

export function useElections() {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "elections"],
    queryFn: () => listElections(runtime.client, runtime.deployment.address),
    enabled: useReady(),
    refetchInterval: (q) => untilScheduled(q.state.data, runtime.deployment.blockTime),
  });
}

export function useMyStatuses(account: Address | undefined) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "statuses", account],
    queryFn: () => listVoterStatuses(runtime.client, runtime.deployment.address, account!),
    enabled: useReady() && !!account,
  });
}

export function useElection(id: bigint | null) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "election", id?.toString()],
    queryFn: () => getElectionDetail(runtime.client, runtime.deployment.address, id!),
    enabled: useReady() && id !== null,
    refetchInterval: (q) => untilScheduled(q.state.data && [q.state.data], runtime.deployment.blockTime),
  });
}

export function useVoterStatus(id: bigint | null, account: Address | undefined) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "status", id?.toString(), account],
    queryFn: () => getVoterStatus(runtime.client, runtime.deployment.address, id!, account!),
    enabled: useReady() && id !== null && !!account,
  });
}

/** Secret ballot: the account's on-chain commitment (zero hash if none). */
export function useCommitment(id: bigint | null, account: Address | undefined, enabled = true) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "commitment", id?.toString(), account],
    queryFn: () => getCommitment(runtime.client, runtime.deployment.address, id!, account!),
    enabled: useReady() && id !== null && !!account && enabled,
  });
}

export function useVoters(id: bigint | null) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "voters", id?.toString()],
    queryFn: () => getAllVoters(runtime.client, runtime.deployment.address, id!),
    enabled: useReady() && id !== null,
  });
}

/** The contract's events, oldest first: all of them, or a selection. */
function useLog(select: (log: AuditEntry[]) => AuditEntry[], enabled = true) {
  const { runtime } = useRuntime();
  const base = useKeyBase();
  return useQuery({
    queryKey: [...base, "log"],
    queryFn: () => runtime.logs.read(),
    enabled: useReady() && enabled,
    select,
  });
}

export function useAuditLog(electionId?: bigint) {
  return useLog(
    useCallback((log) => (electionId === undefined ? log : log.filter((l) => l.electionId === electionId)), [electionId]),
  );
}

export function useMyVotes(account: Address | undefined) {
  return useLog(useCallback((log) => (account ? recordsOf(log, "Voted", account) : []), [account]), !!account);
}

export function useMyCommits(account: Address | undefined) {
  return useLog(useCallback((log) => (account ? recordsOf(log, "VoteCommitted", account) : []), [account]), !!account);
}

/** How far a long event history has been read, in percent; null when there is nothing to wait for. */
export function useLogProgress(): number | null {
  const { runtime } = useRuntime();
  const p = useSyncExternalStore(runtime.logs.subscribe, runtime.logs.progress);
  return p ? Math.floor((p.done / p.total) * 100) : null;
}

// ------------------------------------------------------------------ wallet

export type WalletState =
  | { kind: "no-wallet" }
  | { kind: "disconnected" }
  /** Restoring the last session on page load. */
  | { kind: "reconnecting" }
  | { kind: "connecting" }
  | { kind: "wrong-chain"; address: Address; chainId: number }
  | { kind: "connected"; address: Address; chainId: number };

/** A request that is waiting for the user inside their wallet. */
export type WalletRequest = { kind: "connect"; wallet: string } | { kind: "switch" };

/** Derived wallet state plus the actions the UI needs. */
export function useWalletController() {
  const { runtime } = useRuntime();
  const connection = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  // Seed from window.ethereum synchronously; the async probe below refines it (EIP-6963 wallets).
  const [hasProvider, setHasProvider] = useState<boolean | null>(() =>
    typeof window !== "undefined" && "ethereum" in window && !!(window as { ethereum?: unknown }).ethereum
      ? true
      : connectors.some((c) => c.id !== "injected")
        ? null
        : false,
  );
  const [error, setError] = useState<Curated | null>(null);
  const [request, setRequest] = useState<WalletRequest | null>(null);
  /** Only the newest request may report back: an abandoned one can still settle much later. */
  const attempt = useRef(0);
  /** Wallets that actually have a provider in this browser (EIP-6963 announcements included). */
  const [wallets, setWallets] = useState<WalletOption[]>([]);

  // Detect which wallets are installed.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let found = false;
      const usable: WalletOption[] = [];
      for (const c of connectors) {
        try {
          const p = (await c.getProvider()) as EIP1193Provider | undefined;
          if (!p) continue;
          found = true;
          usable.push({
            id: c.uid,
            name: c.id === "injected" ? "Browser wallet" : c.name,
            icon: safeIcon(c.icon),
            generic: c.id === "injected",
          });
        } catch (err) {
          console.error("[ostrakon] provider probe failed", err);
        }
      }
      if (!cancelled) {
        setHasProvider(found);
        setWallets(pickWallets(usable));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectors, connection.status]);

  const { status, address, chainId } = connection;
  const state = useMemo<WalletState>(() => {
    if (status === "connected" && address && chainId !== undefined) {
      return { kind: chainId === runtime.chain.id ? "connected" : "wrong-chain", address, chainId };
    }
    // Checked before "reconnecting": wagmi briefly reports reconnecting on every load, and with no
    // wallet there is nothing to reconnect.
    if (hasProvider === false) return { kind: "no-wallet" };
    if (request?.kind === "connect") return { kind: "connecting" };
    if (status === "reconnecting") return { kind: "reconnecting" };
    return { kind: "disconnected" };
  }, [status, address, chainId, runtime.chain.id, hasProvider, request]);

  /** Runs one wallet request; resolves true only if it succeeded and is still the current one. */
  const ask = useCallback(async (req: WalletRequest, send: () => Promise<unknown>): Promise<boolean> => {
    const mine = ++attempt.current;
    setError(null);
    setRequest(req);
    try {
      await send();
      return mine === attempt.current;
    } catch (err) {
      if (mine === attempt.current) setError(decodeError(err));
      return false;
    } finally {
      if (mine === attempt.current) setRequest(null);
    }
  }, []);

  const connectAsync = connect.mutateAsync;
  const doConnect = useCallback(
    async (walletId?: string): Promise<boolean> => {
      // An explicit choice, else the only usable wallet, else the first one found.
      const chosen = walletId ?? wallets[0]?.id;
      const connector = connectors.find((c) => c.uid === chosen) ?? connectors[0];
      if (!connector) return false;
      const name = wallets.find((w) => w.id === connector.uid)?.name ?? "your wallet";
      return ask({ kind: "connect", wallet: name }, () => connectAsync({ connector, chainId: runtime.chain.id }));
    },
    [ask, connectAsync, connectors, wallets, runtime.chain.id],
  );

  const switchAsync = switchChain.mutateAsync;
  const doSwitch = useCallback(
    // wagmi falls back to wallet_addEthereumChain when the wallet doesn't know the chain.
    () => ask({ kind: "switch" }, () => switchAsync({ chainId: runtime.chain.id })),
    [ask, switchAsync, runtime.chain.id],
  );

  /** Stop waiting for the wallet. The wallet's own prompt can't be closed from here. */
  const abandon = useCallback(() => {
    attempt.current++;
    setRequest(null);
    setError(null);
  }, []);

  const disconnectNow = disconnect.mutate;
  const doDisconnect = useCallback(() => {
    abandon();
    disconnectNow();
  }, [abandon, disconnectNow]);

  return useMemo(
    () => ({
      state,
      error,
      request,
      wallets,
      connect: doConnect,
      switchChain: doSwitch,
      disconnect: doDisconnect,
      abandon,
    }),
    [state, error, request, wallets, doConnect, doSwitch, doDisconnect, abandon],
  );
}

/** EIP-6963 icons are data URIs. Anything else would make this page fetch a URL chosen by an extension. */
export function safeIcon(icon: string | undefined): string | undefined {
  const trimmed = icon?.trim();
  return trimmed && /^data:image\//i.test(trimmed) ? trimmed : undefined;
}

export interface WalletOption {
  /** wagmi connector uid */
  id: string;
  name: string;
  icon?: string;
  /** The generic window.ethereum connector (not an EIP-6963 announcement). */
  generic: boolean;
}

/**
 * Which wallets to offer. EIP-6963 announcements name each extension precisely; the generic
 * window.ethereum connector is dropped when any announced wallet exists, because it is one of
 * them (whichever extension won the window.ethereum race).
 */
export function pickWallets(usable: readonly WalletOption[]): WalletOption[] {
  const named = usable.filter((w) => !w.generic);
  return named.length > 0 ? named : [...usable];
}

/** Address of the connected account when it is on the right chain, else undefined. */
export function useAccount(): Address | undefined {
  const { runtime } = useRuntime();
  const c = useConnection();
  return c.status === "connected" && c.chainId === runtime.chain.id ? c.address : undefined;
}
