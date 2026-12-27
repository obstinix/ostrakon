import { shardFor } from "../lib/shard";

/** Decorative account mark; the address itself is always written next to it. */
export function Shard({ address, size = 24 }: { address: string; size?: number }) {
  const s = shardFor(address);
  return (
    <svg className={`shard shard-${s.tone}`} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path d={s.outline} />
      <path className="shard-cut" d={s.cuts} />
    </svg>
  );
}
