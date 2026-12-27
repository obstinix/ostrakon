import { Fragment } from "react";
import { useRuntime } from "../chain/runtime";

/** Where to get free test coins on this chain. Renders nothing where none are listed. */
export function Faucets() {
  const { runtime } = useRuntime();
  const list = runtime.deployment.faucets ?? [];
  if (list.length === 0) return null;
  return (
    <>
      Get free test ETH from{" "}
      {list.map((f, i) => (
        <Fragment key={f.url}>
          {i > 0 && (i === list.length - 1 ? " or " : ", ")}
          <a href={f.url} target="_blank" rel="noopener noreferrer">
            {f.name}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Fragment>
      ))}
      .
    </>
  );
}
