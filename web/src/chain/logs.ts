// Reads the contract's whole event history from public nodes. They limit how many blocks one request
// may cover, drop old history, throttle, and lag behind each other, so this:
//   - asks for block ranges each node accepts, and moves to the next node when one refuses;
//   - keeps blocks that are final, so they are downloaded once per browser;
//   - re-reads the newest, not yet final blocks every time, so a reorg can't leave a wrong record.
import type { Address, Hash, Hex, Log } from "viem";
import { decodeLogs, type AuditEntry } from "./reads";

export interface StoredLog {
  block: string;
  index: number;
  tx: Hash;
  topics: Hex[];
  data: Hex;
}

/** Every log from `from` to `to` (both included), all in final blocks. */
export interface StoredLogs {
  from: string;
  to: string;
  logs: StoredLog[];
}

export interface LogStore {
  load(): Promise<StoredLogs | null>;
  save(value: StoredLogs): Promise<void>;
  clear(): Promise<void>;
}

export interface LogSource {
  /** Most blocks per request. */
  range: number;
  head(): Promise<bigint>;
  /** Newest final block, or null if the node can't say. */
  finalized(): Promise<bigint | null>;
  logs(from: bigint, to: bigint): Promise<StoredLog[]>;
}

export interface Progress {
  done: number;
  total: number;
}

interface Options {
  address: Address;
  sources: LogSource[];
  store: LogStore;
  /** Block of the first election, or null while there are none: nothing before it can hold an event. */
  firstBlock(): Promise<bigint | null>;
  /** Waits between rounds of attempts, in ms. */
  backoff?: number[];
}

/** Assumed depth of finality when a node doesn't report it (two epochs and a margin). */
const FINAL_DEPTH = 128n;
const PARALLEL = 4;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** [from, to] cut into consecutive ranges of at most `size` blocks. */
export function splitRange(from: bigint, to: bigint, size: number): [bigint, bigint][] {
  const out: [bigint, bigint][] = [];
  for (let start = from; start <= to; start += BigInt(size)) out.push([start, min(start + BigInt(size) - 1n, to)]);
  return out;
}

export function createLogReader({ address, sources, store, firstBlock, backoff = [400, 1_500] }: Options) {
  const chunk = Math.max(...sources.map((s) => s.range));
  let kept: StoredLogs | null = null;
  let loaded = false;
  let last: { head: bigint; entries: AuditEntry[] } | null = null;
  let running: Promise<AuditEntry[]> | null = null;
  let generation = 0;
  let progress: Progress | null = null;
  const listeners = new Set<() => void>();
  const report = (p: Progress | null) => {
    progress = p;
    listeners.forEach((l) => l());
  };

  /** Try each node in turn, then all of them again after a pause. */
  async function attempt<T>(ask: (s: LogSource) => Promise<T>): Promise<T> {
    let failure: unknown;
    for (let round = 0; round <= backoff.length; round++) {
      if (round > 0) await wait(backoff[round - 1]!);
      for (const s of sources) {
        try {
          return await ask(s);
        } catch (err) {
          failure = err;
        }
      }
    }
    throw failure;
  }

  const fetchRange = (from: bigint, to: bigint) =>
    attempt(async (s) => {
      const parts: StoredLog[][] = [];
      for (const [a, b] of splitRange(from, to, s.range)) parts.push(await s.logs(a, b));
      return parts.flat();
    });

  async function run(mine: number): Promise<AuditEntry[]> {
    const current = () => mine === generation;
    if (!loaded) {
      const stored = await store.load().catch(() => null);
      if (!current()) return [];
      kept = stored;
      loaded = true;
    }
    const first = kept ? BigInt(kept.from) : await firstBlock();
    if (first === null) return [];

    const { head, final } = await attempt(async (s) => {
      const newest = await s.head();
      return { head: newest, final: min((await s.finalized().catch(() => null)) ?? newest - FINAL_DEPTH, newest) };
    });
    // A node that is behind the one that answered last time has nothing new to say.
    if (last && head <= last.head) return last.entries;

    const from = kept ? BigInt(kept.to) + 1n : first;
    const chunks = splitRange(from, final, chunk);
    for (let i = 0; i < chunks.length; i += PARALLEL) {
      if (chunks.length > 1) report({ done: i, total: chunks.length });
      const batch = chunks.slice(i, i + PARALLEL);
      const got = await Promise.all(batch.map(([a, b]) => fetchRange(a, b)));
      if (!current()) return [];
      kept = {
        from: first.toString(),
        to: batch.at(-1)![1].toString(),
        logs: [...(kept?.logs ?? []), ...got.flat()],
      };
      // Saved as it goes: leaving the page halfway doesn't lose what was read. Storage is optional.
      await store.save(kept).catch((err: unknown) => console.warn("[ostrakon] couldn't keep the event history", err));
    }
    const settled = kept ? BigInt(kept.to) + 1n : first;
    const fresh = settled <= head ? await fetchRange(settled, head) : [];
    if (!current()) return [];

    const byKey = new Map(decode(address, [...(kept?.logs ?? []), ...fresh]).map((e) => [e.key, e]));
    const entries = [...byKey.values()].sort((a, b) =>
      a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
    );
    last = { head, entries };
    return entries;
  }

  return {
    /** Every event so far, oldest first. Calls made while one is running share its result. */
    read(): Promise<AuditEntry[]> {
      if (running) return running;
      const mine: Promise<AuditEntry[]> = run(generation).finally(() => {
        if (running === mine) running = null;
        if (progress) report(null);
      });
      running = mine;
      return mine;
    },
    /** The chain restarted (local development): nothing read so far is true any more. */
    async reset(): Promise<void> {
      generation++;
      kept = null;
      last = null;
      running = null;
      loaded = true;
      await store.clear().catch(() => undefined);
    },
    /** Set only while a long history is being read. */
    progress: () => progress,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type LogReader = ReturnType<typeof createLogReader>;

function decode(address: Address, logs: StoredLog[]): AuditEntry[] {
  return decodeLogs(
    logs.map(
      (l) =>
        ({
          address,
          blockNumber: BigInt(l.block),
          logIndex: l.index,
          transactionHash: l.tx,
          topics: l.topics,
          data: l.data,
          blockHash: null,
          transactionIndex: null,
          removed: false,
        }) as unknown as Log,
    ),
  );
}

export function toStored(l: Log): StoredLog {
  if (l.blockNumber === null || l.logIndex === null || l.transactionHash === null) throw new Error("log without a block");
  return { block: l.blockNumber.toString(), index: l.logIndex, tx: l.transactionHash, topics: [...l.topics], data: l.data };
}

export function memoryStore(): LogStore {
  let value: StoredLogs | null = null;
  return {
    load: async () => value,
    save: async (v) => {
      value = v;
    },
    clear: async () => {
      value = null;
    },
  };
}

/**
 * Keeps final logs in IndexedDB. Not localStorage: that has a few MB in all, and vote receipts live there.
 */
export function browserStore(key: string): LogStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("ostrakon", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("logs");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
    });
  async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("logs", mode);
        const req = act(tx.objectStore("logs"));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write failed"));
      });
    } finally {
      db.close();
    }
  }
  return {
    load: async () => {
      const v = (await run("readonly", (s) => s.get(key))) as StoredLogs | undefined;
      return v && /^\d+$/.test(v.from) && /^\d+$/.test(v.to) && Array.isArray(v.logs) ? v : null;
    },
    save: async (v) => void (await run("readwrite", (s) => s.put(v, key))),
    clear: async () => void (await run("readwrite", (s) => s.delete(key))),
  };
}
