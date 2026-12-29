// `npm run deploy:remote`: deploy Ostrakon to a public EVM chain and write the record the site loads.
// Dry run unless --yes is passed. Nothing is seeded: a real deployment starts empty.
//
//   npm run deploy:remote -- --chain sepolia [--yes] [--out <file>]     (default out: deployments/<chainId>.json)
//   npm run deploy:remote -- --chain sepolia --wallet
//
// With --wallet a browser wallet signs: this opens no key prompt, serves a page on this computer and waits
// for the approval there. Without it, the private key is asked for on the terminal, hidden, and used only in memory. It is never printed or
// saved. Settings for the site (public nodes, explorer, faucets) come from scripts/lib/networks.ts.
//
// Optional environment variables, for other chains and for automation:
//   OSTRAKON_DEPLOY_RPC   RPC URL to deploy through (may contain an API key; never printed or written)
//   OSTRAKON_DEPLOY_KEY   deployer private key, instead of the prompt
//   OSTRAKON_PUBLIC_RPC   public RPC URL for browsers, for a chain that networks.ts doesn't list
//   OSTRAKON_LOG_RANGE    blocks that RPC accepts per eth_getLogs request (default 1000)
//   OSTRAKON_CHAIN_NAME   display name for such a chain (default "Chain <id>")
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createPublicClient, createWalletClient, defineChain, formatEther, http, isHex, type Hash, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { LOCAL_CHAIN_ID, parseDeployment, type Deployment } from "../web/src/chain/deployment.ts";
import { ostrakonAbi } from "../web/src/generated/ostrakonAbi.ts";
import { ostrakonBytecode } from "../web/src/generated/ostrakonBytecode.ts";
import { account } from "./lib/accounts.ts";
import { NETWORKS, type NetworkSettings } from "./lib/networks.ts";
import { askHidden } from "./lib/prompt.ts";
import { serveWalletPage } from "./lib/wallet-page.ts";

function fail(msg: string): never {
  console.error(`deploy: ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const viaWallet = args.includes("--wallet");
const send = args.includes("--yes");
const outIdx = args.indexOf("--out");
const outArg = outIdx >= 0 ? args[outIdx + 1] : undefined;
if (outIdx >= 0 && !outArg) fail("--out needs a file name");

const chainIdx = args.indexOf("--chain");
const wanted = chainIdx >= 0 ? args[chainIdx + 1]?.toLowerCase() : undefined;
const listed = Object.entries(NETWORKS).find(([id, n]) => wanted === id || wanted === n.chainName.toLowerCase());
if (chainIdx >= 0 && !listed) {
  fail(`--chain needs one of: ${Object.values(NETWORKS).map((n) => n.chainName.toLowerCase()).join(", ")}`);
}

const rpcEnv = process.env.OSTRAKON_DEPLOY_RPC || listed?.[1].rpcs[0]?.url;
if (!rpcEnv) fail("pass --chain sepolia, or set OSTRAKON_DEPLOY_RPC to the RPC URL to deploy through");
const rpc: string = rpcEnv;
const typed = viaWallet
  ? ""
  : process.env.OSTRAKON_DEPLOY_KEY || (await askHidden("Deployer private key (stays hidden, not saved): "));
if (!typed && !viaWallet) fail("no private key given: run this in a terminal to be asked for it, or set OSTRAKON_DEPLOY_KEY");
// Wallets export the key without the 0x prefix.
const key: string = typed.trim().startsWith("0x") ? typed.trim() : `0x${typed.trim()}`;
if (!viaWallet && (!isHex(key) || key.length !== 66)) fail("that isn't a 32-byte private key (64 hexadecimal characters)");

// Library errors can echo secrets: noble prints an out-of-range key as a number, and viem's RPC
// errors include the request URL (which may carry an API key). Nothing below prints them raw.
const secrets = [rpc, ...(viaWallet ? [] : [key, key.slice(2), BigInt(key).toString()])].filter((s) => s.length > 6);
function redact(text: string): string {
  return secrets.reduce((t, s) => t.split(s).join("<redacted>"), text);
}

let deployer: ReturnType<typeof privateKeyToAccount> | null = null;
if (!viaWallet) {
  try {
    deployer = privateKeyToAccount(key as Hex);
  } catch {
    fail("that is not a valid secp256k1 private key");
  }
}

/** 0.02 gwei: about 0.0006 ETH for the whole deployment. */
const MIN_FEE_CAP = 20_000_000n;

/** Opens the default browser; the address is printed too, for when the wallet is in another one. */
function openBrowser(url: string) {
  if (!process.stdout.isTTY) return;
  const [cmd, ...rest] =
    process.platform === "win32" ? ["explorer.exe", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  spawn(cmd!, rest, { stdio: "ignore", detached: true })
    .on("error", () => undefined)
    .unref();
}

async function main() {
  const probe = createPublicClient({ transport: http(rpc, { timeout: 15_000 }) });
  let chainId: number;
  try {
    chainId = await probe.getChainId();
  } catch {
    fail("the RPC did not answer eth_chainId");
  }
  if (listed && String(chainId) !== listed[0]) fail(`the RPC serves chain ${chainId}, not ${listed[1].chainName} (${listed[0]})`);
  const local = chainId === LOCAL_CHAIN_ID;

  // Anvil's keys come from a published mnemonic: anything sent to them on a real chain is taken at once.
  const anvilKeys = new Set(Array.from({ length: 20 }, (_, i) => account(i).address.toLowerCase()));
  if (!local && deployer && anvilKeys.has(deployer.address.toLowerCase())) {
    fail(`refusing to deploy to chain ${chainId} from an Anvil test key (its private key is public)`);
  }

  // `||`, not `??`: an empty variable counts as unset.
  const publicRpc = process.env.OSTRAKON_PUBLIC_RPC || (local ? rpc : undefined);
  const settings: NetworkSettings | undefined =
    NETWORKS[chainId] ??
    (publicRpc
      ? {
          chainName: process.env.OSTRAKON_CHAIN_NAME || `Chain ${chainId}`,
          rpcs: [{ url: publicRpc, logRange: Number(process.env.OSTRAKON_LOG_RANGE || 1_000) }],
          blockTime: 12,
        }
      : undefined);
  if (!settings) {
    fail(
      `chain ${chainId} isn't in scripts/lib/networks.ts. Add it there, or set OSTRAKON_PUBLIC_RPC: ` +
        "the deploy RPC may carry an API key, so it is never written to the record",
    );
  }
  const { chainName } = settings;
  const out = resolve(outArg ?? `deployments/${chainId}.json`);
  if (existsSync(out)) fail(`${out} already exists. The site uses that contract; move the file away to deploy another`);
  const chain = defineChain({
    id: chainId,
    name: chainName,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const pc = createPublicClient({ chain, transport: http(rpc, { timeout: 30_000 }) });

  const [balance, gas, fees] = await Promise.all([
    deployer ? pc.getBalance({ address: deployer.address }) : null,
    // Which account deploys makes no difference to the cost.
    pc.estimateGas({ account: deployer?.address ?? "0x000000000000000000000000000000000000dEaD", data: ostrakonBytecode }),
    pc.estimateFeesPerGas().catch(() => null),
  ]);
  const price = fees?.maxFeePerGas ?? (await pc.getGasPrice());
  const cost = gas * price;

  console.log(`chain        ${chainName} (id ${chainId})`);
  console.log(`deployer     ${deployer?.address ?? "the account you choose in your wallet"}`);
  if (balance !== null) console.log(`balance      ${formatEther(balance)}`);
  console.log(`gas          ${gas} at up to ${formatEther(price)} per gas ≈ ${formatEther(cost)}`);
  console.log(`site reads   ${settings.rpcs.map((r) => r.url).join("\n             ")}`);
  console.log(`record       ${out}`);
  if (balance !== null && balance < cost) fail("the deployer's balance doesn't cover the estimated cost");

  if (!send && !viaWallet) {
    console.log("\nDry run: nothing was sent. Re-run with --yes to deploy.");
    process.exit(0);
  }

  let hash: Hash;
  if (deployer) {
    const wallet = createWalletClient({ account: deployer, chain, transport: http(rpc, { timeout: 30_000 }) });
    hash = await wallet.deployContract({ abi: ostrakonAbi, bytecode: ostrakonBytecode });
  } else {
    const page = await serveWalletPage({
      chainId,
      chainName,
      rpcUrls: settings.rpcs.map((r) => r.url),
      explorerUrl: settings.explorerUrl,
      data: ostrakonBytecode,
      gas: (gas * 11n) / 10n,
      // Room for the base fee to climb while the approval waits; what isn't needed isn't charged.
      maxFeePerGas: price * 10n > MIN_FEE_CAP ? price * 10n : MIN_FEE_CAP,
      maxPriorityFeePerGas: fees?.maxPriorityFeePerGas || 1_000_000n,
      faucets: settings.faucets,
    });
    console.log(`\nOpen this page in the browser that has your wallet, and approve there:\n  ${page.url}\n(Ctrl+C cancels.)`);
    openBrowser(page.url);
    hash = await page.hash;
    page.close();
  }
  console.log(`sent         ${hash}`);
  if (settings.explorerUrl) console.log(`             ${settings.explorerUrl}/tx/${hash}`);
  console.log("waiting for it to be included in a block…");
  const receipt = await pc.waitForTransactionReceipt({ hash, timeout: 300_000 }).catch(() =>
    fail(`no confirmation for ${hash} after 5 minutes. It may still go through: look it up before deploying again`),
  );
  if (receipt.status !== "success" || !receipt.contractAddress) fail(`deployment transaction ${hash} failed`);
  // Speeding a transaction up in the wallet gives it a new hash. Whatever was mined has to be this contract.
  const deployTx = receipt.transactionHash;
  const mined = await pc.getTransaction({ hash: deployTx });
  if (mined.input !== ostrakonBytecode) fail(`transaction ${deployTx} deployed something else`);
  const code = await pc.getCode({ address: receipt.contractAddress });
  if (!code || code === "0x") fail(`no code at ${receipt.contractAddress} after deployment`);

  const deployment: Deployment = {
    chainId,
    ...settings,
    address: receipt.contractAddress,
    deployBlock: receipt.blockNumber.toString(),
    deployTx,
    deployedAt: new Date().toISOString(),
  };
  if (!parseDeployment(deployment)) fail("internal: the deployment record doesn't match the app's schema");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(deployment, null, 2) + "\n");
  console.log(`deployed     ${receipt.contractAddress} (block ${receipt.blockNumber})`);
  console.log(`wrote        ${out}`);
  if (settings.explorerUrl) console.log(`explorer     ${settings.explorerUrl}/address/${receipt.contractAddress}`);
}

main().catch((err: unknown) => {
  const e = err as { shortMessage?: string; message?: string };
  fail(redact(e.shortMessage ?? e.message ?? String(err)));
});
