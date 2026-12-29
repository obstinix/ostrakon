// Lets a browser wallet sign the deployment, so no private key ever reaches this program: serves one page
// on this computer only, which asks the wallet to send the transaction and reports its hash back.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { formatEther, isHash, toHex, type Hash, type Hex } from "viem";

interface Request {
  chainId: number;
  chainName: string;
  rpcUrls: string[];
  explorerUrl?: string;
  data: Hex;
  gas: bigint;
  /** Suggested to the wallet, whose own defaults can be a thousand times the going rate on a test network. */
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  faucets?: { name: string; url: string }[];
}

export interface WalletPage {
  url: string;
  hash: Promise<Hash>;
  close(): void;
}

export async function serveWalletPage(req: Request): Promise<WalletPage> {
  // Unguessable path: another website open in the same browser can't report a hash here.
  const path = `/${randomBytes(16).toString("hex")}`;
  let settle: (h: Hash) => void;
  const hash = new Promise<Hash>((resolve) => (settle = resolve));
  const server = createServer((r, res) => {
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (r.headers.host !== host || r.url !== path) return void res.writeHead(404).end();
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    if (r.method === "GET") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      return void res.end(page(req));
    }
    if (r.method !== "POST") return void res.writeHead(405).end();
    let body = "";
    r.on("data", (c: Buffer) => {
      body += c.toString();
      if (body.length > 200) r.destroy();
    });
    r.on("end", () => {
      if (!isHash(body)) return void res.writeHead(400).end();
      res.writeHead(204).end();
      settle(body);
    });
  });
  await new Promise<void>((ok, bad) => server.once("error", bad).listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
    hash,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

function page(req: Request): string {
  const config = {
    chain: {
      chainId: toHex(req.chainId),
      chainName: req.chainName,
      rpcUrls: req.rpcUrls,
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      ...(req.explorerUrl ? { blockExplorerUrls: [req.explorerUrl] } : {}),
    },
    data: req.data,
    fee: {
      gas: toHex(req.gas),
      maxFeePerGas: toHex(req.maxFeePerGas),
      maxPriorityFeePerGas: toHex(req.maxPriorityFeePerGas),
    },
    needed: toHex(req.gas * req.maxFeePerGas),
    faucets: req.faucets ?? [],
  };
  const most = Number(formatEther(req.gas * req.maxFeePerGas)).toLocaleString("en-US", { maximumSignificantDigits: 2 });
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  const name = req.chainName.replace(/[<&]/g, "");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Deploy Ostrakon</title>
<style>
  body { margin: 0; background: #efe9dd; color: #1e1b16; font: 1.0625rem/1.55 system-ui, sans-serif; }
  main { max-width: 34rem; margin: 12vh auto; padding: 0 1.25rem; }
  h1 { font: 500 2.25rem/1.15 Georgia, serif; margin: 0 0 1rem; }
  button { font: inherit; font-weight: 600; min-height: 3rem; padding: 0 1.25rem; margin: 0 .75rem .75rem 0; border: 0; border-radius: 2px; background: #a3421b; color: #f8f4eb; cursor: pointer; }
  button:hover { background: #7c3112; }
  button:disabled { background: #6b6253; cursor: default; }
  button:focus-visible { outline: 3px solid #7c3112; outline-offset: 3px; }
  #status { font-weight: 600; overflow-wrap: anywhere; }
  a { color: #7c3112; }
</style>
<main>
  <h1>Deploy the Ostrakon contract</h1>
  <p>Your wallet will ask you to approve one transaction on ${name}, a test network. The fee is at most ${most} test ETH. Your private key stays in the wallet.</p>
  <div id="wallets"></div>
  <p id="status" role="status">Looking for a wallet…</p>
  <p id="help"></p>
</main>
<script>
  const config = ${json};
  const status = document.getElementById("status");
  const list = document.getElementById("wallets");
  const help = document.getElementById("help");
  const found = new Map();
  function explainEmpty(from) {
    status.textContent = "Nothing was sent. The account " + from + " doesn't have enough test ETH on " + config.chain.chainName + ".";
    help.textContent = "Copy that address, get free coins from ";
    config.faucets.forEach((f, i) => {
      const a = Object.assign(document.createElement("a"), { href: f.url, textContent: f.name, target: "_blank", rel: "noopener noreferrer" });
      help.append(i ? " or " : "", a);
    });
    help.append(", wait for them to arrive, then press the button again.");
  }
  const buttons = (on) => list.querySelectorAll("button").forEach((b) => (b.disabled = !on));
  async function deploy(provider, name) {
    buttons(false);
    help.textContent = "";
    let sent = false;
    let from;
    try {
      status.textContent = "Approve the connection in " + name + ".";
      [from] = await provider.request({ method: "eth_requestAccounts" });
      if ((await provider.request({ method: "eth_chainId" })) !== config.chain.chainId) {
        status.textContent = "Approve the change to " + config.chain.chainName + " in " + name + ".";
        try {
          await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: config.chain.chainId }] });
        } catch (e) {
          if (e.code !== 4902 && e.data?.originalError?.code !== 4902) throw e;
          await provider.request({ method: "wallet_addEthereumChain", params: [config.chain] });
        }
        if ((await provider.request({ method: "eth_chainId" })) !== config.chain.chainId)
          throw new Error("The wallet is still on another network.");
      }
      const balance = await provider.request({ method: "eth_getBalance", params: [from, "latest"] });
      if (BigInt(balance) < BigInt(config.needed)) {
        explainEmpty(from);
        buttons(true);
        return;
      }
      status.textContent = "Approve the deployment in " + name + ".";
      const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from, data: config.data, ...config.fee }] });
      sent = true;
      status.textContent = "Sent: " + hash + ". You can close this page; the terminal shows the rest.";
      const r = await fetch(location.href, { method: "POST", body: hash });
      if (!r.ok) throw new Error("the terminal did not take it");
    } catch (e) {
      if (sent) {
        status.textContent += " The terminal didn't receive this transaction hash, so keep a copy of it. Don't deploy again.";
        return;
      }
      if (from && /insufficient funds/i.test(e.message)) explainEmpty(from);
      else status.textContent = e.code === 4001 ? "You rejected it in the wallet. Nothing was sent." : "Nothing was sent. " + (e.message || "The wallet reported an error.");
      buttons(true);
    }
  }
  function add(id, name, provider) {
    if (found.has(id)) return;
    found.set(id, name);
    const b = document.createElement("button");
    b.textContent = "Deploy with " + name;
    b.onclick = () => deploy(provider, name);
    list.append(b);
    status.textContent = "";
  }
  addEventListener("eip6963:announceProvider", (e) => add(e.detail.info.uuid, e.detail.info.name, e.detail.provider));
  dispatchEvent(new Event("eip6963:requestProvider"));
  setTimeout(() => {
    if (!found.size && window.ethereum) add("injected", "your browser wallet", window.ethereum);
    if (!found.size) status.textContent = "No wallet in this browser. Open this page's address in the browser where MetaMask is installed, then reload.";
  }, 800);
</script>
</html>`;
}
