import { Link } from "react-router";
import { EXAMPLE, type NewElectionState } from "../lib/example";

/** Broken-pot outlines, one per candidate: an ostrakon was the shard a voter scratched a name into. */
const SHERDS = [
  "M8 30 40 6 112 10 152 34 146 82 96 100 30 92 4 62Z",
  "M14 16 74 4 140 18 154 58 118 98 52 94 10 76Z",
  "M6 40 34 10 98 4 150 24 148 70 124 96 60 100 16 84Z",
];

export function EmptyLedger() {
  return (
    <section className="first" aria-labelledby="first-title">
      <div className="first-start">
        <h2 id="first-title">No elections yet</h2>
        <p>Name an election and list its candidates, and it appears here for everyone to check.</p>
        <Link className="btn btn-solid" to="/new">
          Create an election
        </Link>
      </div>
      <figure className="example" aria-labelledby="example-mark example-name" data-testid="example">
        <p id="example-mark" className="example-mark">
          Example, not on the blockchain
        </p>
        <h3 id="example-name">{EXAMPLE.name}</h3>
        <ul className="sherds" aria-label="Candidates in the example">
          {EXAMPLE.candidates.map((c, i) => (
            <li key={c}>
              <svg viewBox="0 0 158 104" aria-hidden="true">
                <path d={SHERDS[i]} />
              </svg>
              <span>{c}</span>
            </li>
          ))}
        </ul>
        <figcaption>
          You decide who can vote. Each of them picks one name, and anyone can check the count.
        </figcaption>
        <Link className="btn btn-quiet" to="/new" state={{ fromExample: true } satisfies NewElectionState}>
          Start from this example
        </Link>
      </figure>
    </section>
  );
}
