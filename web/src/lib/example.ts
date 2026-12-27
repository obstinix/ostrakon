/**
 * The one illustrated example on an empty ledger. It exists only in this file: it is never counted,
 * listed or audited, and becomes an election only if someone edits, signs and sends it themselves.
 */
export const EXAMPLE = {
  name: "Where should we hold the picnic?",
  candidates: ["Riverside", "Hill fort", "Old orchard"],
} as const;

/** Router state that asks the New election form to start from the example. */
export interface NewElectionState {
  fromExample: true;
}

export function startsFromExample(state: unknown): state is NewElectionState {
  return !!state && typeof state === "object" && (state as Partial<NewElectionState>).fromExample === true;
}
