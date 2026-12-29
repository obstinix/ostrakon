// The single chain layer: clients, wagmi config, chain health and the event history.
// Everything chain-related in the UI reads from here; timers are created once and torn down
// on unmount.
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPublicClient, defineChain, fallback, http, type Chain, type PublicClient } from "viem";
import { createConfig, WagmiProvider, type Config, type CreateConnectorFn } from "wagmi";
import { isLocal, type Deployment } from "./deployment";
import { browserStore, createLogReader, toStored, type LogReader, type LogSource } from "./logs";
import { firstElectionBlock, type AuditEntry } from "./reads";

export interface Runtime {
  deployment: Deployment;
  chain: Chain;
  client: PublicClient;
  /** Fail-fast client for liveness checks (no retries, short timeout). */
  health: PublicClient;
  wagmi: Config;
  /** The contract's event history. */
  logs: LogReader;
  /** How often to look for a new block, in ms: once per block, within reason. */
  pollMs: number;
}

export function createRuntime(deployment: Deployment, connectors: CreateConnectorFn[]): Runtime {
  const { rpcs, address, explorerUrl } = deployment;
  const chain = defineChain({
    id: deployment.chainId,
    name: deployment.chainName,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: rpcs.map((r) => r.url) } },
    // Passed on to wallets that have to add the chain first.
    ...(explorerUrl ? { blockExplorers: { default: { name: "Explorer", url: explorerUrl } } } : {}),
    testnet: true,
  });
  const pollMs = Math.min(Math.max(deployment.blockTime * 1_000, 1_000), 15_000);
  // A node that is down or throttling is left for the next one at once; `rounds` repeats the whole list.
  const through = ({ rounds, timeout }: { rounds: number; timeout: number }) =>
    fallback(
      rpcs.map((r) => http(r.url, { retryCount: 0, timeout })),
      { retryCount: rounds - 1 },
    );
  const transport = through({ rounds: 2, timeout: 10_000 });
  const client = createPublicClient({
    chain,
    transport,
    pollingInterval: Math.min(Math.max(pollMs / 3, 500), 4_000),
  }) as PublicClient;
  const health = createPublicClient({ chain, transport: through({ rounds: 1, timeout: 4_000 }) }) as PublicClient;
  const wagmi = createConfig({
    chains: [chain],
    connectors,
    transports: { [chain.id]: transport },
    multiInjectedProviderDiscovery: true,
  });

  const sources = rpcs.flatMap((r): LogSource[] => {
    if (r.logRange === undefined) return [];
    const node = createPublicClient({ chain, transport: http(r.url, { retryCount: 0, timeout: 15_000 }) });
    return [
      {
        range: r.logRange,
        head: () => node.getBlockNumber({ cacheTime: 0 }),
        finalized: async () => (await node.getBlock({ blockTag: "finalized" })).number,
        logs: async (fromBlock, toBlock) => (await node.getLogs({ address, fromBlock, toBlock })).map(toStored),
      },
    ];
  });
  const logs = createLogReader({
    address,
    sources,
    // deployedAt keeps a redeployed local chain (same address, same transaction) apart from the last one.
    store: browserStore(`${chain.id}:${address.toLowerCase()}:${deployment.deployTx}:${deployment.deployedAt}`),
    firstBlock: () => firstElectionBlock(client, address),
  });
  return { deployment, chain, client, health, wagmi, logs, pollMs };
}

/**
 * The block to show after a node answers `next`. Public nodes run a few blocks apart, so a lower
 * number there is a slower node, not news. A local chain that goes backwards was restarted.
 */
export function nextBlock(prev: bigint | null, next: bigint, local: boolean): { block: bigint; reset: boolean } {
  if (prev === null || next >= prev) return { block: next, reset: false };
  return local ? { block: next, reset: true } : { block: prev, reset: false };
}

// ------------------------------------------------------------------ health

export type RpcState = "checking" | "up" | "down";
export type CodeState = "checking" | "present" | "missing";

export interface Health {
  rpc: RpcState;
  code: CodeState;
  block: bigint | null;
  /** Bumped whenever the chain is detected to have reset (block number went backwards). */
  resets: number;
}

interface Ctx {
  runtime: Runtime;
  health: Health;
  /** Most recent live events (newest first), for the audit feed's "just in" markers. */
  live: AuditEntry[];
}

const RuntimeContext = createContext<Ctx | null>(null);

export function useRuntime(): Ctx {
  const ctx = useContext(RuntimeContext);
  if (!ctx) throw new Error("useRuntime outside RuntimeProvider");
  return ctx;
}

/** Stable query-key prefix: everything under it is invalidated on contract events. */
export function useKeyBase(): readonly [string, string, number] {
  const { runtime } = useRuntime();
  return ["ostrakon", runtime.deployment.address, runtime.deployment.chainId] as const;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
});

export function RuntimeProvider({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  return (
    <WagmiProvider config={runtime.wagmi}>
      <QueryClientProvider client={queryClient}>
        <ChainWatcher runtime={runtime}>{children}</ChainWatcher>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function ChainWatcher({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  const qc = useQueryClient();
  const [health, setHealth] = useState<Health>({ rpc: "checking", code: "checking", block: null, resets: 0 });
  const [live, setLive] = useState<AuditEntry[]>([]);
  const lastBlock = useRef<bigint | null>(null);
  const rpcUp = useRef<boolean | null>(null);
  const { deployment } = runtime;

  // One loop per block: block number, whether the contract is there, and new events. It stops while
  // the tab is hidden and catches up the moment it is visible again.
  useEffect(() => {
    let cancelled = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    let missing = 0;
    let known: Set<string> | null = null;
    /** Nodes may serve state a block later than logs, so what an event changed is read twice. */
    let settle = false;
    const local = isLocal(deployment);
    const { health: probe, logs, pollMs } = runtime;
    const refresh = () => qc.invalidateQueries({ queryKey: ["ostrakon"] });

    const checkCode = async () => {
      try {
        const code = await probe.getCode({ address: deployment.address });
        if (cancelled) return;
        const present = !!code && code !== "0x";
        missing = present ? 0 : missing + 1;
        // One public node saying "nothing there" may just be behind: ask again before believing it.
        if (!present && !local && missing < 2) return;
        setHealth((h) => ({ ...h, code: present ? "present" : "missing" }));
      } catch (err) {
        console.error("[ostrakon] getCode failed", err);
      }
    };

    const readEvents = async () => {
      try {
        const entries = await logs.read();
        if (cancelled) return;
        const before = known;
        known = new Set(entries.map((e) => e.key));
        const fresh = before ? entries.filter((e) => !before.has(e.key)) : [];
        if (fresh.length > 0) {
          setLive((prev) => [...fresh.reverse(), ...prev].slice(0, 50));
          settle = true;
          void refresh();
        } else if (settle) {
          settle = false;
          void refresh();
        }
      } catch (err) {
        console.error("[ostrakon] couldn't read the event history", err);
        if (!cancelled) void refresh(); // without events, the state itself still has to stay current
      }
    };

    const tick = async () => {
      if (busy) return;
      busy = true;
      let next = pollMs;
      try {
        const answer = await probe.getBlockNumber({ cacheTime: 0 });
        if (cancelled) return;
        const prev = lastBlock.current;
        const { block, reset } = nextBlock(prev, answer, local);
        lastBlock.current = block;
        const recovering = !rpcUp.current;
        rpcUp.current = true;
        if (reset) {
          known = null;
          await logs.reset();
        }
        // (Re)check the deployment on first contact, after an outage or reset, when it seemed gone, and now and then.
        if (reset || recovering || missing > 0 || polls % 10 === 0) await checkCode();
        if (missing > 0) next = Math.min(pollMs, 3_000);
        if (reset || recovering) {
          setLive([]);
          void refresh();
        }
        if (block !== prev || recovering) {
          setHealth((h) => ({ ...h, rpc: "up", block, resets: reset ? h.resets + 1 : h.resets }));
          if (missing === 0) void readEvents();
        }
      } catch (err) {
        if (cancelled) return;
        if (rpcUp.current !== false) console.error("[ostrakon] chain unreachable", err);
        rpcUp.current = false;
        next = Math.min(pollMs, 3_000);
        setHealth((h) => (h.rpc === "down" ? h : { ...h, rpc: "down" }));
      } finally {
        busy = false;
        polls++;
        clearTimeout(timer);
        if (!cancelled && !document.hidden) timer = setTimeout(() => void tick(), next);
      }
    };

    const onVisibility = () => {
      clearTimeout(timer);
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [runtime, deployment, qc]);

  const value = useMemo(() => ({ runtime, health, live }), [runtime, health, live]);
  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}
