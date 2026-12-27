import { describe, expect, it } from "vitest";
import { shardFor } from "./shard";

const a = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const b = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe("shardFor", () => {
  it("is stable for an address whatever its letter case", () => {
    expect(shardFor(a)).toEqual(shardFor(a.toLowerCase()));
  });

  it("differs between addresses and stays inside its 32-unit box", () => {
    expect(shardFor(a).outline).not.toBe(shardFor(b).outline);
    for (const addr of [a, b, `0x${"0".repeat(40)}`, `0x${"f".repeat(40)}`]) {
      const s = shardFor(addr);
      const numbers = `${s.outline} ${s.cuts}`.match(/-?[\d.]+/g)!.map(Number);
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...numbers)).toBeLessThanOrEqual(32);
    }
  });
});
