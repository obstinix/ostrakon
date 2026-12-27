// `npm run verify:remote`: check a public deployment against this source code. Needs no key.
//   1. the code at the recorded address is byte for byte what this repository builds
//   2. the recorded transaction created that contract, in the recorded block
//   3. with --publish: submit the source to Sourcify, so anyone can read it on the explorers
//
//   npm run verify:remote -- [--publish] [<record>]     (default record: deployments/11155111.json)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, fallback, http } from "viem";
import { parseDeployment } from "../web/src/chain/deployment.ts";
import { ostrakonBytecode } from "../web/src/generated/ostrakonBytecode.ts";
import { foundryBin } from "./lib/foundry.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--")) ?? join(root, "deployments/11155111.json");

let failed = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? "ok   " : "FAIL "} ${what}`);
  if (!ok) failed++;
}

const record = parseDeployment(JSON.parse(readFileSync(file, "utf8")));
if (!record) {
  console.error(`verify: ${file} is not a valid deployment record`);
  process.exit(1);
}
const artifact = JSON.parse(readFileSync(join(root, "contracts/out/Ostrakon.sol/Ostrakon.json"), "utf8")) as {
  deployedBytecode: { object: string };
};
const pc = createPublicClient({ transport: fallback(record.rpcs.map((r) => http(r.url, { timeout: 15_000 }))) });

console.log(`${record.address} on ${record.chainName} (chain ${record.chainId})\n`);
check((await pc.getChainId()) === record.chainId, "the nodes serve the recorded chain");
const code = await pc.getCode({ address: record.address });
check(code === artifact.deployedBytecode.object, `code on chain is exactly this build (${((code?.length ?? 2) - 2) / 2} bytes)`);
const [receipt, tx] = await Promise.all([
  pc.getTransactionReceipt({ hash: record.deployTx }),
  pc.getTransaction({ hash: record.deployTx }),
]);
check(receipt.contractAddress?.toLowerCase() === record.address.toLowerCase(), "the recorded transaction created it");
check(receipt.blockNumber.toString() === record.deployBlock, `in the recorded block (${record.deployBlock})`);
check(tx.input === ostrakonBytecode, "from this build's creation code");

if (failed === 0 && args.includes("--publish")) {
  console.log("\nPublishing the source on Sourcify…");
  const r = spawnSync(
    foundryBin("forge"),
    ["verify-contract", record.address, "contracts/src/Ostrakon.sol:Ostrakon", "--chain", String(record.chainId), "--verifier", "sourcify", "--watch"],
    { cwd: root, stdio: "inherit" },
  );
  if (r.status !== 0) failed++;
}
process.exitCode = failed ? 1 : 0;
