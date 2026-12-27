// Transactions as a first-class UI state:
//   simulating -> awaiting-signature -> pending(hash) -> confirmed(block, confirmations)
//   rejected     the user said no in the wallet: nothing was sent
//   failed       it didn't happen: refused before sending, cancelled, or mined and reverted (has a hash)
//   unconfirmed  sent, outcome unknown: the network stopped answering or took too long
// Every write is checked against the chain and the account's balance first, so predictable failures
// never reach the wallet.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type {
  ContractFunctionArgs,
  ContractFunctionName,
  Hash,
  PublicClient,
  ReplacementReason,
  TransactionReceipt,
} from "viem";
import { useConnection } from "wagmi";
import { writeContract } from "wagmi/actions";
import { ostrakonAbi } from "../generated/ostrakonAbi";
import { fmtBalance } from "../lib/account";
import { decodeError, type Curated } from "./errors";
import { useRuntime } from "./runtime";

type WriteName = ContractFunctionName<typeof ostrakonAbi, "nonpayable">;
type WriteArgs<N extends WriteName> = ContractFunctionArgs<typeof ostrakonAbi, "nonpayable", N>;

export type TxState =
  | { status: "idle" }
  | { status: "simulating" }
  | { status: "awaiting-signature" }
  | { status: "pending"; hash: Hash }
  | { status: "confirmed"; hash: Hash; blockNumber: bigint }
  | { status: "rejected"; error: Curated }
  | { status: "unconfirmed"; hash: Hash }
  | { status: "failed"; error: Curated; hash?: Hash };

export interface TxCall<N extends WriteName = WriteName> {
  functionName: N;
  args: WriteArgs<N>;
}

/**
 * What a wallet-side replacement means for the user's action. viem resolves with the replacement's
 * receipt in every case, but only a "repriced" replacement (same call, higher fee) did what the
 * user asked; "cancelled" and "replaced" (a different call) mean the action never happened.
 */
export function replacementOutcome(reason: ReplacementReason): "same-action" | "did-not-happen" {
  return reason === "repriced" ? "same-action" : "did-not-happen";
}

/** How long to wait for inclusion before telling the user to check back. */
export const RECEIPT_TIMEOUT_MS = 180_000;

/** Explains a balance that can't pay the network fee, or null if it can. */
export function feeProblem(balance: bigint, fee: bigint | null): Curated | null {
  if (balance > 0n && (fee === null || balance >= fee)) return null;
  if (balance === 0n) {
    return { code: "funds", message: "This account has no test ETH, and every transaction pays a small network fee. Nothing was sent." };
  }
  return {
    code: "funds",
    message: `This account has ${fmtBalance(balance)} test ETH, but the network fee may be up to ${fmtBalance(fee!)}. Nothing was sent.`,
  };
}

/** Balance and the most this call should cost. A failed estimate isn't a reason to stop: the wallet makes its own. */
async function checkFunds(client: PublicClient, call: { account: `0x${string}` } & Record<string, unknown>) {
  const [balance, fee] = await Promise.all([
    client.getBalance({ address: call.account }),
    Promise.all([client.estimateContractGas(call as never), client.estimateFeesPerGas()]).then(
      ([gas, fees]) => gas * fees.maxFeePerGas,
      () => null,
    ),
  ]);
  return feeProblem(balance, fee);
}

export function useTx() {
  const { runtime } = useRuntime();
  const connection = useConnection();
  const qc = useQueryClient();
  const [state, setState] = useState<TxState>({ status: "idle" });
  const busy = useRef(false);

  const run = useCallback(
    async <N extends WriteName>(call: TxCall<N>): Promise<TransactionReceipt | null> => {
      if (busy.current) return null;
      if (connection.status !== "connected") {
        setState({ status: "failed", error: { code: "no-account", message: "Connect a wallet first." } });
        return null;
      }
      if (connection.chainId !== runtime.chain.id) {
        setState({
          status: "failed",
          error: { code: "wrong-chain", message: `Switch your wallet to ${runtime.chain.name} first.` },
        });
        return null;
      }
      busy.current = true;
      let hash: Hash | undefined;
      try {
        setState({ status: "simulating" });
        const target = {
          address: runtime.deployment.address,
          abi: ostrakonAbi,
          functionName: call.functionName,
          args: call.args,
          account: connection.address,
        };
        const [{ request }, unfunded] = await Promise.all([
          runtime.client.simulateContract(target as never),
          checkFunds(runtime.client, target),
        ]);
        if (unfunded) {
          setState({ status: "failed", error: unfunded });
          return null;
        }
        setState({ status: "awaiting-signature" });
        hash = await writeContract(runtime.wagmi, { ...(request as object), chainId: runtime.chain.id } as never);
        setState({ status: "pending", hash });
        let replaced: ReplacementReason | null = null;
        const receipt = await runtime.client.waitForTransactionReceipt({
          hash,
          timeout: RECEIPT_TIMEOUT_MS,
          onReplaced: (r) => {
            replaced = r.reason;
          },
        });
        if (replaced !== null && replacementOutcome(replaced) === "did-not-happen") {
          setState({
            status: "failed",
            hash: receipt.transactionHash,
            error: {
              code: "replaced",
              message:
                replaced === "cancelled"
                  ? "You cancelled this transaction in your wallet, so it didn't happen."
                  : "Your wallet replaced this transaction with a different one, so this action didn't happen.",
            },
          });
          await qc.invalidateQueries({ queryKey: ["ostrakon"] });
          return null;
        }
        hash = receipt.transactionHash; // a repriced (sped-up) replacement has a new hash
        if (receipt.status !== "success") {
          setState({
            status: "failed",
            hash,
            error: { code: "reverted", message: "The transaction was mined but reverted. Nothing was changed." },
          });
          return null;
        }
        setState({ status: "confirmed", hash, blockNumber: receipt.blockNumber });
        await qc.invalidateQueries({ queryKey: ["ostrakon"] });
        return receipt;
      } catch (err) {
        const error = decodeError(err);
        // Once there is a hash the transaction is out: not hearing back doesn't mean it failed.
        if (hash) setState({ status: "unconfirmed", hash });
        else setState({ status: error.code === "rejected" ? "rejected" : "failed", error });
        return null;
      } finally {
        busy.current = false;
      }
    },
    [connection, runtime, qc],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, reset };
}

export function isBusy(s: TxState): boolean {
  return s.status === "simulating" || s.status === "awaiting-signature" || s.status === "pending";
}
