// Framework-agnostic read paths. The React app and scripts/lifecycle.ts both use these,
// so the scripted verification exercises exactly what the UI renders.
import {
  encodeAbiParameters,
  keccak256,
  parseEventLogs,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
} from "viem";
import { ostrakonAbi } from "../generated/ostrakonAbi";

/** Contract enum order. Open ballots never use "Reveal". */
export const PHASES = ["Registration", "Voting", "Reveal", "Ended"] as const;
export type PhaseName = (typeof PHASES)[number];
export const PAGE = 100n;
/** Contract constant: seconds Reveal stays open while sealed votes are still unopened. */
export const MIN_REVEAL_TIME = 3_600n;

/** The phases this election actually goes through, in order. */
export function phasesFor(e: { secret: boolean }): readonly PhaseName[] {
  return e.secret ? PHASES : (["Registration", "Voting", "Ended"] as const);
}

/** Position of the election's current phase within its own phase list (0-based). */
export function phaseStep(e: { secret: boolean; phase: PhaseName }): number {
  return phasesFor(e).indexOf(e.phase);
}

export interface ElectionSummary {
  id: bigint;
  admin: Address;
  name: string;
  phase: PhaseName;
  /** Contract enum value: 0 Registration, 1 Voting, 2 Reveal, 3 Ended. */
  phaseIndex: 0 | 1 | 2 | 3;
  votingStart: bigint;
  votingEnd: bigint;
  createdBlock: bigint;
  candidateCount: number;
  voterCount: number;
  /** Counted votes: cast (open ballot) or revealed (secret ballot). */
  totalVotes: number;
  finalized: boolean;
  tie: boolean;
  winner: number;
  secret: boolean;
  revealEnd: bigint;
  /** Secret ballot: sealed votes submitted during Voting. Always 0 for open ballots. */
  committed: number;
  /** Nominated admin awaiting `acceptAdmin` (zero address if none). */
  pendingAdmin: Address;
  /** Merkle allowlist root (zero hash if none). */
  allowlistRoot: Hex;
  /** Secret ballot: when Reveal opened (0 before that). */
  revealStart: bigint;
}

export interface ElectionDetail extends ElectionSummary {
  candidates: string[];
  tallies: number[];
}

export interface VoterStatus {
  registered: boolean;
  /** Open ballot: voted. Secret ballot: committed a sealed vote. */
  voted: boolean;
  /** Secret ballot: revealed (and therefore counted). */
  revealed: boolean;
}

type RawView = {
  id: bigint;
  admin: Address;
  name: string;
  phase: number;
  votingStart: bigint;
  votingEnd: bigint;
  createdBlock: bigint;
  candidateCount: bigint;
  voterCount: bigint;
  totalVotes: bigint;
  finalized: boolean;
  tie: boolean;
  winner: number;
  secret: boolean;
  revealEnd: bigint;
  committed: bigint;
  pendingAdmin: Address;
  allowlistRoot: Hex;
  revealStart: bigint;
};

export function toSummary(v: RawView): ElectionSummary {
  const phaseIndex = v.phase as 0 | 1 | 2 | 3;
  return {
    id: v.id,
    admin: v.admin,
    name: v.name,
    phase: PHASES[phaseIndex],
    phaseIndex,
    votingStart: v.votingStart,
    votingEnd: v.votingEnd,
    createdBlock: v.createdBlock,
    candidateCount: Number(v.candidateCount),
    voterCount: Number(v.voterCount),
    totalVotes: Number(v.totalVotes),
    finalized: v.finalized,
    tie: v.tie,
    winner: v.winner,
    secret: v.secret,
    revealEnd: v.revealEnd,
    committed: Number(v.committed),
    pendingAdmin: v.pendingAdmin,
    allowlistRoot: v.allowlistRoot,
    revealStart: v.revealStart,
  };
}

/** All elections, newest first. One `getElections` call per 100 elections. */
export async function listElections(client: PublicClient, address: Address): Promise<ElectionSummary[]> {
  const count = await client.readContract({ address, abi: ostrakonAbi, functionName: "electionCount" });
  const pages: Promise<readonly RawView[]>[] = [];
  for (let offset = 0n; offset < count; offset += PAGE) {
    pages.push(
      client.readContract({ address, abi: ostrakonAbi, functionName: "getElections", args: [offset, PAGE] }),
    );
  }
  const all = (await Promise.all(pages)).flat().map(toSummary);
  return all.reverse();
}

/** Registered/voted/revealed flags for `voter` across all elections, keyed by election id. */
export async function listVoterStatuses(
  client: PublicClient,
  address: Address,
  voter: Address,
): Promise<Map<bigint, VoterStatus>> {
  const count = await client.readContract({ address, abi: ostrakonAbi, functionName: "electionCount" });
  const out = new Map<bigint, VoterStatus>();
  const jobs: Promise<void>[] = [];
  for (let offset = 0n; offset < count; offset += PAGE) {
    const start = offset;
    jobs.push(
      client
        .readContract({ address, abi: ostrakonAbi, functionName: "getVoterStatuses", args: [voter, start, PAGE] })
        .then(([reg, voted, revealed]) => {
          reg.forEach((r, i) =>
            out.set(start + BigInt(i) + 1n, {
              registered: r,
              voted: voted[i] ?? false,
              revealed: revealed[i] ?? false,
            }),
          );
        }),
    );
  }
  await Promise.all(jobs);
  return out;
}

/** Summary, candidate names and all tallies (three reads, issued in parallel). */
export async function getElectionDetail(client: PublicClient, address: Address, id: bigint): Promise<ElectionDetail> {
  const [view, candidates, tallies] = await Promise.all([
    client.readContract({ address, abi: ostrakonAbi, functionName: "getElection", args: [id] }),
    client.readContract({ address, abi: ostrakonAbi, functionName: "getCandidates", args: [id] }),
    client.readContract({ address, abi: ostrakonAbi, functionName: "getTallies", args: [id] }),
  ]);
  return { ...toSummary(view), candidates: [...candidates], tallies: tallies.map(Number) };
}

export async function getVoterStatus(
  client: PublicClient,
  address: Address,
  id: bigint,
  voter: Address,
): Promise<VoterStatus> {
  const [registered, voted, revealed] = await Promise.all([
    client.readContract({ address, abi: ostrakonAbi, functionName: "isRegistered", args: [id, voter] }),
    client.readContract({ address, abi: ostrakonAbi, functionName: "hasVoted", args: [id, voter] }),
    client.readContract({ address, abi: ostrakonAbi, functionName: "hasRevealed", args: [id, voter] }),
  ]);
  return { registered, voted, revealed };
}

/** The election's allowlist root (zero hash if none) and the URI where the admin published the tree. */
export async function getAllowlist(
  client: PublicClient,
  address: Address,
  id: bigint,
): Promise<{ root: Hex; uri: string }> {
  const [root, uri] = await client.readContract({ address, abi: ostrakonAbi, functionName: "getAllowlist", args: [id] });
  return { root, uri };
}

/** The sealed commitment `voter` submitted (zero hash if none). Public data. */
export async function getCommitment(client: PublicClient, address: Address, id: bigint, voter: Address): Promise<Hex> {
  return client.readContract({ address, abi: ostrakonAbi, functionName: "commitmentOf", args: [id, voter] });
}

/**
 * The commitment for a secret vote, computed locally. Must match the contract:
 * keccak256(abi.encode(chainId, contract, electionId, voter, candidateIndex, salt)).
 * Never ask a node to compute this: that would tell the node the choice.
 */
export function commitmentHash(
  chainId: number,
  contract: Address,
  electionId: bigint,
  voter: Address,
  candidateIndex: bigint,
  salt: Hex,
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
      ],
      [BigInt(chainId), contract, electionId, voter, candidateIndex, salt],
    ),
  );
}

/** Every registered voter, paginated 100 at a time. */
export async function getAllVoters(client: PublicClient, address: Address, id: bigint): Promise<Address[]> {
  const total = await client.readContract({ address, abi: ostrakonAbi, functionName: "voterCount", args: [id] });
  const pages: Promise<readonly Address[]>[] = [];
  for (let offset = 0n; offset < total; offset += PAGE) {
    pages.push(client.readContract({ address, abi: ostrakonAbi, functionName: "getVoters", args: [id, offset, PAGE] }));
  }
  return (await Promise.all(pages)).flat();
}

// ------------------------------------------------------------------ audit log

export type OstrakonEventName =
  | "ElectionCreated"
  | "VoterRegistered"
  | "PhaseChanged"
  | "Voted"
  | "VoteCommitted"
  | "AdminTransferStarted"
  | "AllowlistSet"
  | "Finalized"
  | "AdminTransferred";

export interface AuditEntry {
  key: string;
  eventName: OstrakonEventName;
  electionId: bigint;
  blockNumber: bigint;
  logIndex: number;
  txHash: Hash;
  args: Record<string, unknown>;
}

export function decodeLogs(logs: Parameters<typeof parseEventLogs>[0]["logs"]): AuditEntry[] {
  const parsed = parseEventLogs({ abi: ostrakonAbi, logs, strict: true });
  return parsed
    .filter((l) => l.blockNumber !== null && l.transactionHash !== null && l.logIndex !== null)
    .map((l) => {
      const args = l.args as Record<string, unknown> & { electionId: bigint };
      return {
        key: `${l.transactionHash}:${l.logIndex}`,
        eventName: l.eventName as OstrakonEventName,
        electionId: args.electionId,
        blockNumber: l.blockNumber!,
        logIndex: l.logIndex!,
        txHash: l.transactionHash!,
        args,
      };
    });
}

/** Block in which the first election was created, or null while there are none. */
export async function firstElectionBlock(client: PublicClient, address: Address): Promise<bigint | null> {
  const count = await client.readContract({ address, abi: ostrakonAbi, functionName: "electionCount" });
  if (count === 0n) return null;
  const first = await client.readContract({ address, abi: ostrakonAbi, functionName: "getElection", args: [1n] });
  return first.createdBlock;
}

/** One voter's records of one kind: `Voted` (counted) or `VoteCommitted` (sealed). */
export function recordsOf(log: AuditEntry[], eventName: "Voted" | "VoteCommitted", voter: Address): AuditEntry[] {
  return log.filter((l) => l.eventName === eventName && String(l.args.voter).toLowerCase() === voter.toLowerCase());
}

// ------------------------------------------------------------------ derived

/** When the admin may first close an unscheduled Reveal by hand (0 if that is allowed already). */
export function revealClosableAt(
  e: Pick<ElectionSummary, "phase" | "revealStart" | "revealEnd" | "totalVotes" | "committed">,
): bigint {
  if (e.phase !== "Reveal" || e.revealEnd !== 0n || e.totalVotes >= e.committed) return 0n;
  return e.revealStart + MIN_REVEAL_TIME;
}

/**
 * How long until a schedule next moves one of these elections, in ms, or false if none will. Adds one
 * block, because the contract goes by the time of the latest block; keeps asking each block until it moves.
 */
export function msToScheduledChange(
  list: Pick<ElectionSummary, "phase" | "votingStart" | "votingEnd" | "revealEnd">[],
  nowMs: number,
  blockTime: number,
): number | false {
  const due = list
    .map((e) => ({ Registration: e.votingStart, Voting: e.votingEnd, Reveal: e.revealEnd, Ended: 0n })[e.phase])
    .filter((t) => t !== 0n)
    .map((t) => Math.max(Number(t) * 1_000 - nowMs, 0) + blockTime * 1_000);
  return due.length ? Math.min(...due, 2 ** 31 - 1) : false; // setTimeout can't wait longer
}

/** Share of total, 0..1. */
export function share(tally: number, total: number): number {
  return total === 0 ? 0 : tally / total;
}

/** Indices of the top-tally candidates (more than one means a tie). */
export function leaders(tallies: number[]): number[] {
  const max = Math.max(...tallies);
  return tallies.flatMap((t, i) => (t === max ? [i] : []));
}
