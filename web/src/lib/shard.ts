/** Geometry for the account mark: a small potsherd whose outline, clay and scratches come from the address. */
export interface ShardShape {
  outline: string;
  cuts: string;
  tone: "clay" | "olive" | "ochre" | "oxblood" | "ink";
}

const TONES: ShardShape["tone"][] = ["clay", "olive", "ochre", "oxblood", "ink"];
const POINTS = 7;

export function shardFor(address: string): ShardShape {
  const hex = address.toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const n = (i: number) => parseInt(hex[i]!, 16) || 0; // 0..15
  const at = (angle: number, r: number) =>
    `${(16 + Math.cos(angle) * r).toFixed(1)} ${(16 + Math.sin(angle) * r).toFixed(1)}`;

  const corners = Array.from({ length: POINTS }, (_, i) => {
    const angle = ((i + (n(i) / 15 - 0.5) * 0.55) / POINTS) * Math.PI * 2 - Math.PI / 2;
    return at(angle, 10.5 + (n(i + POINTS) / 15) * 4.5);
  });

  const tilt = (n(20) / 15) * Math.PI;
  const cuts = Array.from({ length: 2 + (n(21) % 2) }, (_, i) => {
    const offset = (i - 0.75) * 5;
    const half = 3.5 + (n(22 + i) / 15) * 3;
    const cx = 16 + Math.cos(tilt + Math.PI / 2) * offset;
    const cy = 16 + Math.sin(tilt + Math.PI / 2) * offset;
    const dx = Math.cos(tilt) * half;
    const dy = Math.sin(tilt) * half;
    return `M${(cx - dx).toFixed(1)} ${(cy - dy).toFixed(1)}L${(cx + dx).toFixed(1)} ${(cy + dy).toFixed(1)}`;
  });

  return {
    outline: `M${corners.join("L")}Z`,
    cuts: cuts.join(""),
    tone: TONES[(n(30) * 16 + n(31)) % TONES.length]!,
  };
}
