import { describe, expect, it } from "vitest";
import { chainLabel, fmtBalance, roleSummary } from "./account";
import { explorerLink } from "./explorer";

describe("account menu text", () => {
  it("rounds balances without hiding a tiny amount", () => {
    expect(fmtBalance(0n)).toBe("0");
    expect(fmtBalance(1n)).toBe("less than 0.0001");
    expect(fmtBalance(1_234_567_890_000_000_000n)).toBe("1.2346");
  });

  it("describes roles in words", () => {
    expect(roleSummary(0, 0)).toBe("None yet");
    expect(roleSummary(1, 0)).toBe("Admin of 1 election");
    expect(roleSummary(0, 2)).toBe("Voter in 2 elections");
    expect(roleSummary(5, 2)).toBe("Admin of 5, voter in 2");
  });

  it("names common networks and falls back to the id", () => {
    expect(chainLabel(1)).toBe("Ethereum mainnet");
    expect(chainLabel(424242)).toBe("chain 424242");
  });
});

describe("explorerLink", () => {
  it("links only when the deployment names an explorer", () => {
    expect(explorerLink({}, "tx", "0x1")).toBeUndefined();
    expect(explorerLink({ explorerUrl: "https://x.test/" }, "block", "7")).toBe("https://x.test/block/7");
  });
});
