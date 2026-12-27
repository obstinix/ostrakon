import { useEffect, useState } from "react";
import { short } from "../lib/format";

/** Copy-to-clipboard button with an announced confirmation. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (result === "idle") return;
    const t = setTimeout(() => setResult("idle"), result === "failed" ? 4_000 : 1_600);
    return () => clearTimeout(t);
  }, [result]);
  return (
    <button
      type="button"
      className="copy"
      aria-label={`Copy ${label}`}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(value);
          setResult("copied");
        } catch (err) {
          console.error("[ostrakon] clipboard", err);
          setResult("failed");
        }
      }}
    >
      <span aria-hidden="true">{result === "idle" ? "copy" : result === "copied" ? "copied" : "blocked"}</span>
      <span className="sr-only" aria-live="polite">
        {result === "copied" ? `${label} copied` : result === "failed" ? "Your browser blocked copying" : ""}
      </span>
    </button>
  );
}

/** Monospace, truncated hex value (address or hash) with full value on hover/focus and a copy button. */
export function Hex({ value, label, head, tail, copy = true }: {
  value: string;
  label: string;
  head?: number;
  tail?: number;
  copy?: boolean;
}) {
  return (
    <span className="hex">
      <code title={value}>
        <span className="sr-only">{label}: </span>
        {short(value, head, tail)}
      </code>
      {copy && <CopyButton value={value} label={label} />}
    </span>
  );
}
