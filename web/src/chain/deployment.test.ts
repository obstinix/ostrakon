import { describe, expect, it } from "vitest";
import { NETWORKS } from "../../../scripts/lib/networks";
import { parseDeployment } from "./deployment";
import { nextBlock } from "./runtime";
import { msToScheduledChange } from "./reads";
import { feeProblem } from "./tx";

const base = {
  chainId: 1,
  address: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  deployBlock: "1",
  deployTx: "0x00",
  deployedAt: "2026-12-27T00:00:00.000Z",
};
const sepolia = NETWORKS[11155111]!;

describe("deployment record", () => {
  it("accepts every configured network", () => {
    for (const settings of Object.values(NETWORKS)) expect(parseDeployment({ ...base, ...settings })).not.toBeNull();
  });

  it("gives every public network at least two nodes, https only, with no key in the URL", () => {
    for (const { rpcs } of Object.values(NETWORKS)) {
      expect(rpcs.filter((r) => r.logRange).length).toBeGreaterThanOrEqual(2);
      for (const { url } of rpcs) expect(url).toMatch(/^https:\/\/[a-z0-9.-]+(\/[a-z-]{1,16})*$/);
    }
  });

  it("refuses links that aren't https, and records with no node to read events from", () => {
    expect(parseDeployment({ ...base, ...sepolia, explorerUrl: "javascript:alert(1)" })).toBeNull();
    expect(parseDeployment({ ...base, ...sepolia, faucets: [{ name: "x", url: "javascript:alert(1)" }] })).toBeNull();
    expect(parseDeployment({ ...base, ...sepolia, rpcs: [{ url: "https://a.example" }] })).toBeNull();
    expect(parseDeployment({ ...base, ...sepolia, rpcs: [] })).toBeNull();
  });
});

describe("block numbers that go backwards", () => {
  it("are a slower node on a public chain, and a restart on a local one", () => {
    expect(nextBlock(100n, 97n, false)).toEqual({ block: 100n, reset: false });
    expect(nextBlock(100n, 3n, true)).toEqual({ block: 3n, reset: true });
    expect(nextBlock(100n, 101n, false)).toEqual({ block: 101n, reset: false });
    expect(nextBlock(null, 5n, true)).toEqual({ block: 5n, reset: false });
  });
});

describe("network fee check", () => {
  it("passes when the balance covers it, or when only the estimate is missing", () => {
    expect(feeProblem(10n, 10n)).toBeNull();
    expect(feeProblem(10n, null)).toBeNull();
  });
  it("explains an empty or too small balance", () => {
    expect(feeProblem(0n, null)).toMatchObject({ code: "funds", message: expect.stringContaining("no test ETH") });
    expect(feeProblem(10n ** 15n, 2n * 10n ** 15n)?.message).toContain("0.001 test ETH");
  });
});

describe("scheduled phases", () => {
  const e = { phase: "Registration" as const, votingStart: 100n, votingEnd: 200n, revealEnd: 0n };
  it("are read again one block after the scheduled time", () => {
    expect(msToScheduledChange([e], 90_000, 12)).toBe(22_000);
    expect(msToScheduledChange([{ ...e, phase: "Voting" }], 90_000, 12)).toBe(122_000);
    expect(msToScheduledChange([e], 500_000, 12)).toBe(12_000); // due, but not in a block yet
  });
  it("need no timer without a schedule", () => {
    expect(msToScheduledChange([{ ...e, votingStart: 0n }, { ...e, phase: "Ended" }], 0, 12)).toBe(false);
  });
});
