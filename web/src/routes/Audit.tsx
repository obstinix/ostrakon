import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useAccount, useAuditLog, useElection, useElections, useLogProgress, useMyCommits, useMyVotes } from "../chain/hooks";
import { PHASES, type AuditEntry } from "../chain/reads";
import { useRuntime } from "../chain/runtime";
import { Hex } from "../components/Copy";
import { WalletGate } from "../components/WalletGate";

const EVENTS: AuditEntry["eventName"][] = [
  "ElectionCreated",
  "VoterRegistered",
  "PhaseChanged",
  "Voted",
  "VoteCommitted",
  "Finalized",
  "AdminTransferStarted",
  "AdminTransferred",
  "AllowlistSet",
];

function Args({ ev }: { ev: AuditEntry }) {
  const a = ev.args;
  const pairs: [string, React.ReactNode][] = [];
  for (const [k, v] of Object.entries(a)) {
    if (k === "electionId") continue;
    let shown: React.ReactNode;
    // Addresses and 32-byte hashes (commitments) are shown truncated with a copy button.
    if (typeof v === "string" && /^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(v)) shown = <Hex value={v} label={k} />;
    else if ((k === "from" || k === "to") && typeof v === "number") shown = PHASES[v] ?? String(v);
    else if (Array.isArray(v)) shown = v.join(", ");
    else shown = String(v);
    pairs.push([k, shown]);
  }
  return (
    <dl className="args">
      {pairs.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AuditPage() {
  const { live } = useRuntime();
  const [election, setElection] = useState<string>("all");
  const [kind, setKind] = useState<string>("all");
  const elections = useElections();
  const log = useAuditLog();
  const progress = useLogProgress();
  const liveKeys = useMemo(() => new Set(live.map((l) => l.key)), [live]);

  const rows = useMemo(() => {
    const all = [...(log.data ?? [])].reverse();
    return all.filter(
      (r) => (election === "all" || r.electionId.toString() === election) && (kind === "all" || r.eventName === kind),
    );
  }, [log.data, election, kind]);

  return (
    <section className="page" aria-labelledby="audit-title">
      <header className="page-head">
        <p className="eyebrow">Audit trail</p>
        <h1 id="audit-title">The contract's own record, event by event.</h1>
        <p className="lede">
          Decoded from contract logs since deployment. New events appear as blocks arrive. Anyone can rebuild this list
          from a public node.
        </p>
      </header>

      <VerifyMyVote />

      <section aria-labelledby="feed-title" className="feed">
        <div className="section-head">
          <h2 id="feed-title">Event feed</h2>
          <div className="filters">
            <label>
              <span>Election</span>
              <select value={election} onChange={(e) => setElection(e.target.value)}>
                <option value="all">All</option>
                {(elections.data ?? []).map((e) => (
                  <option key={e.id.toString()} value={e.id.toString()}>
                    #{e.id.toString()} · {e.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Event</span>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="all">All</option>
                {EVENTS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <p className="muted small" aria-live="polite">
          {log.isSuccess
            ? rows.length === 0 && log.data.length === 0
              ? "No events yet. Creating an election records the first one."
              : `${rows.length} event${rows.length === 1 ? "" : "s"}`
            : log.isError
              ? ""
              : progress === null
                ? "Reading events…"
                : `Reading the full history, block by block: ${progress}%. This browser keeps it for next time.`}
        </p>
        {log.isError && <LogProblem onRetry={() => void log.refetch()} />}
        <table className="table" hidden={rows.length === 0}>
          <thead>
            <tr>
              <th scope="col">Block</th>
              <th scope="col">Event</th>
              <th scope="col">Election</th>
              <th scope="col">Details</th>
              <th scope="col">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={liveKeys.has(r.key) ? "fresh" : undefined}>
                <td data-label="Block" className="mono">
                  #{r.blockNumber.toString()}
                </td>
                <td data-label="Event">
                  <span className={`ev ev-${r.eventName}`}>{r.eventName}</span>
                </td>
                <td data-label="Election" className="mono">
                  <Link to={`/e/${r.electionId.toString()}`}>#{r.electionId.toString()}</Link>
                </td>
                <td data-label="Details">
                  <Args ev={r} />
                </td>
                <td data-label="Transaction">
                  <Hex explore="tx" value={r.txHash} label="transaction hash" head={10} tail={6} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  );
}

function LogProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="inline-error" role="alert">
      None of the public nodes returned the event history.{" "}
      <button type="button" className="btn-link" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

interface MyRecord {
  electionId: bigint;
  commit?: AuditEntry;
  vote?: AuditEntry;
}

function VerifyMyVote() {
  const account = useAccount();
  const votes = useMyVotes(account);
  const commits = useMyCommits(account);
  const elections = useElections();
  const byId = new Map((elections.data ?? []).map((e) => [e.id.toString(), e]));

  const records = useMemo(() => {
    const m = new Map<string, MyRecord>();
    for (const c of commits.data ?? []) m.set(c.electionId.toString(), { electionId: c.electionId, commit: c });
    for (const v of votes.data ?? []) {
      const k = v.electionId.toString();
      m.set(k, { ...(m.get(k) ?? { electionId: v.electionId }), vote: v });
    }
    return [...m.values()].sort((a, b) => (a.electionId < b.electionId ? -1 : 1));
  }, [votes.data, commits.data]);

  return (
    <section id="verify" className="panel verify" aria-labelledby="verify-title" data-testid="verify">
      <h2 id="verify-title">Verify my vote</h2>
      {!account ? (
        <WalletGate to="to look up the votes recorded for your account" />
      ) : votes.isError ? (
        <LogProblem onRetry={() => void votes.refetch()} />
      ) : votes.isPending || commits.isPending ? (
        <p className="muted">Searching the logs for this account…</p>
      ) : records.length === 0 ? (
        <p>The chain has no vote recorded from this account.</p>
      ) : (
        <>
          <p className="small">
            Each row is what the contract recorded for your address. A <code>Voted</code> event proves the vote was
            accepted and counted, and shows the candidate publicly. In a secret ballot, a <code>VoteCommitted</code>{" "}
            event proves a sealed vote was accepted; the chain does not show the choice until you reveal it, and an
            unrevealed vote is not counted.
          </p>
          <ul className="receipts">
            {records.map((r) => {
              const e = byId.get(r.electionId.toString());
              let state: string;
              if (r.vote && r.commit) state = "Sealed, revealed and counted";
              else if (r.vote) state = "Counted";
              else if (e?.phase === "Ended") state = "Sealed but never revealed: not counted";
              else state = "Sealed: choice hidden, not counted until you reveal it";
              return (
                <li key={r.electionId.toString()} className="receipt">
                  <p className="receipt-title">
                    <Link to={`/e/${r.electionId.toString()}`}>
                      #{r.electionId.toString()} {e?.name ?? ""}
                    </Link>{" "}
                    <span className="muted small">· {state}</span>
                  </p>
                  <dl className="kv">
                    {r.commit && (
                      <div>
                        <dt>Sealed in block</dt>
                        <dd>
                          <span className="mono">{r.commit.blockNumber.toString()}</span>{" "}
                          <Hex explore="tx" value={r.commit.txHash} label="sealed vote transaction hash" head={8} tail={6} />
                        </dd>
                      </div>
                    )}
                    {r.vote && (
                      <div>
                        <dt>{r.commit ? "Revealed in block" : "Block"}</dt>
                        <dd>
                          <span className="mono">{r.vote.blockNumber.toString()}</span>{" "}
                          <Hex explore="tx" value={r.vote.txHash} label="vote transaction hash" head={8} tail={6} />
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Candidate</dt>
                      <dd>
                        {r.vote ? (
                          <>
                            <CandidateName electionId={r.electionId} index={Number(r.vote.args.candidateIndex)} />{" "}
                            <span className="muted small">(public)</span>
                          </>
                        ) : (
                          <span className="muted">hidden on chain</span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function CandidateName({ electionId, index }: { electionId: bigint; index: number }) {
  const e = useElection(electionId);
  return (
    <>
      {/* Numbered from 1, as on the candidate's card. The contract counts from 0: see candidateIndex in the feed. */}
      <span className="mono">{String(index + 1).padStart(2, "0")}</span> {e.data?.candidates[index] ?? ""}
    </>
  );
}
