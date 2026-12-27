import { encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { ostrakonAbi } from "../generated/ostrakonAbi";
import { createLogReader, memoryStore, splitRange, type LogSource, type StoredLog } from "./logs";

const address = "0x00000000000000000000000000000000000000aa";
const voter = "0x00000000000000000000000000000000000000bb";

function registered(block: number): StoredLog {
  return {
    block: String(block),
    index: 0,
    tx: `0x${block.toString(16).padStart(64, "0")}`,
    topics: encodeEventTopics({
      abi: ostrakonAbi,
      eventName: "VoterRegistered",
      args: { electionId: 1n, voter },
    }) as Hex[],
    data: encodeAbiParameters([], []),
  };
}

/** A node holding one event per listed block, with the limits real public nodes have. */
function node(blocks: number[], o: { head: number; final?: number; range?: number; prunedBelow?: number; down?: boolean }) {
  const state = { ...o, blocks };
  const range = o.range ?? 100;
  const logs = vi.fn(async (from: bigint, to: bigint) => {
    if (state.down) throw new Error("down");
    if (to - from + 1n > BigInt(range)) throw new Error("range too large");
    if (to > BigInt(state.head)) throw new Error("beyond head");
    if (state.prunedBelow !== undefined && from < BigInt(state.prunedBelow)) throw new Error("pruned");
    return state.blocks.filter((b) => BigInt(b) >= from && BigInt(b) <= to).map(registered);
  });
  const source: LogSource = {
    range,
    head: async () => {
      if (state.down) throw new Error("down");
      return BigInt(state.head);
    },
    finalized: async () => BigInt(state.final ?? state.head),
    logs,
  };
  return { source, logs, state };
}

const reader = (sources: LogSource[], store = memoryStore(), first: bigint | null = 10n) =>
  createLogReader({ address, sources, store, firstBlock: async () => first, backoff: [0] });
const blocksOf = (list: { blockNumber: bigint }[]) => list.map((l) => Number(l.blockNumber));

describe("event history", () => {
  it("cuts a range into consecutive pieces that cover it exactly", () => {
    expect(splitRange(10n, 25n, 10)).toEqual([[10n, 19n], [20n, 25n]]);
    expect(splitRange(5n, 4n, 10)).toEqual([]);
    expect(splitRange(5n, 5n, 10)).toEqual([[5n, 5n]]);
  });

  it("reads everything from the first election on, in order", async () => {
    const n = node([10, 150, 640, 1000], { head: 1000, final: 900 });
    expect(blocksOf(await reader([n.source]).read())).toEqual([10, 150, 640, 1000]);
    expect(n.logs.mock.calls[0]![0]).toBe(10n);
  });

  it("asks for nothing while there are no elections", async () => {
    const n = node([], { head: 1000 });
    expect(await reader([n.source], memoryStore(), null).read()).toEqual([]);
    expect(n.logs).not.toHaveBeenCalled();
  });

  it("downloads final blocks once, even across page loads, and re-reads the rest", async () => {
    const store = memoryStore();
    const n = node([10, 500, 950], { head: 1000, final: 900 });
    await reader([n.source], store).read();
    n.logs.mockClear();
    n.state.head = 1005;
    n.state.blocks = [10, 500, 1002]; // block 950 was reorganised away
    expect(blocksOf(await reader([n.source], store).read())).toEqual([10, 500, 1002]);
    expect(n.logs.mock.calls.every(([from]) => from >= 901n)).toBe(true);
  });

  it("uses the next node, in that node's own range, when one is down or dropped its history", async () => {
    const pruned = node([10, 500], { head: 1000, prunedBelow: 800 });
    const small = node([10, 500], { head: 1000, range: 30 });
    expect(blocksOf(await reader([pruned.source, small.source]).read())).toEqual([10, 500]);
    const dead = node([], { head: 1000, down: true });
    expect(blocksOf(await reader([dead.source, small.source]).read())).toEqual([10, 500]);
  });

  it("fails instead of returning a history with a hole in it", async () => {
    const pruned = node([10, 900], { head: 1000, prunedBelow: 800 });
    await expect(reader([pruned.source]).read()).rejects.toThrow("pruned");
  });

  it("never loses events to a node that is behind", async () => {
    const n = node([10, 995], { head: 1000, final: 900 });
    const r = reader([n.source]);
    expect(blocksOf(await r.read())).toEqual([10, 995]);
    n.state.head = 990;
    expect(blocksOf(await r.read())).toEqual([10, 995]);
  });

  it("keeps what it read when it is interrupted, and continues from there", async () => {
    const store = memoryStore();
    const n = node([10, 450, 900], { head: 1000 });
    const real = n.source.logs;
    n.source.logs = async (a, b) => {
      if (a >= 410n) throw new Error("throttled");
      return real(a, b);
    };
    await expect(reader([n.source], store).read()).rejects.toThrow("throttled");
    n.source.logs = real;
    n.logs.mockClear();
    expect(blocksOf(await reader([n.source], store).read())).toEqual([10, 450, 900]);
    expect(n.logs.mock.calls[0]![0]).toBe(410n);
  });

  it("works without storage", async () => {
    const broken = {
      load: async () => Promise.reject(new Error("blocked")),
      save: async () => Promise.reject(new Error("blocked")),
      clear: async () => Promise.reject(new Error("blocked")),
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const n = node([10], { head: 50 });
    expect(blocksOf(await reader([n.source], broken).read())).toEqual([10]);
  });

  it("forgets everything when a local chain restarts", async () => {
    const n = node([10, 20], { head: 50 });
    const r = reader([n.source]);
    await r.read();
    await r.reset();
    n.state.blocks = [12];
    n.state.head = 15;
    expect(blocksOf(await r.read())).toEqual([12]);
  });

  it("shares one download between simultaneous callers", async () => {
    const n = node([10], { head: 50 });
    const r = reader([n.source]);
    const [a, b] = await Promise.all([r.read(), r.read()]);
    expect(a).toBe(b);
    expect(n.logs).toHaveBeenCalledTimes(1);
  });
});
