// Anvil's test accounts. Kept apart from chain.ts, which needs the generated contract types.
import { mnemonicToAccount, type HDAccount } from "viem/accounts";

/** Anvil's default, publicly known test mnemonic. Never use these keys on a real network. */
export const TEST_MNEMONIC = "test test test test test test test test test test test junk";

export function account(i: number): HDAccount {
  return mnemonicToAccount(TEST_MNEMONIC, { addressIndex: i });
}
