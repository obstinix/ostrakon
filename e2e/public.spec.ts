// What a visitor of the public site meets: an empty ledger, an account without coins, a rejected
// transaction. The chain is the test Anvil; deployment.json is changed to look like a public network's.
import { expect, test, type Page } from "@playwright/test";

const FAUCET = { name: "Test faucet", url: "https://faucet.test" };

/** Serve `file` as the deployment record, with `extra` merged in. */
async function deployment(page: Page, file: "deployment.json" | "empty.json", extra: Record<string, unknown> = {}) {
  await page.route("**/deployment.json", async (route) => {
    const record = await (await page.request.get(`/${file}`)).json();
    await route.fulfill({ json: { ...record, ...extra } });
  });
}
async function wallet(page: Page, o: Record<string, unknown>) {
  await page.addInitScript((v) => {
    window.__OSTRAKON_E2E__ = v;
  }, o);
}

test("empty ledger: what to do, and one example that is never counted, listed or audited", async ({ page }) => {
  await wallet(page, { account: 7 });
  await deployment(page, "empty.json");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No elections yet" })).toBeVisible();
  const example = page.getByTestId("example");
  await expect(example).toContainText("Example, not on the blockchain");
  await expect(page.getByTestId("example")).toHaveCount(1);
  await expect(page.locator(".ledger-item")).toHaveCount(0);
  for (const total of await page.locator(".figures .count > .sr-only").allTextContents()) expect(total).toBe("0");

  await page.goto("/audit");
  await expect(page.getByText("No events yet.")).toBeVisible();
  await expect(page.locator(".filters select").first().locator("option")).toHaveCount(1);
});

test("hover: buttons and shards lift, and a shard keeps its name on top", async ({ page, isMobile }) => {
  test.skip(isMobile, "hover needs a mouse");
  await wallet(page, { account: 7 });
  await deployment(page, "empty.json");
  await page.goto("/");
  const button = page.getByRole("link", { name: "Create an election" });
  const lift = (l: typeof button) => l.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).f);
  await button.hover();
  await expect.poll(() => lift(button)).toBe(-2);
  const shard = page.locator(".sherds li").nth(1);
  await shard.hover();
  await expect.poll(() => lift(shard.locator("svg"))).toBeLessThan(-3);
  // Polled: for the first second the name is still being scratched in, so part of it isn't there to hit.
  const onTop = () =>
    shard.locator("span").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    });
  await expect.poll(onTop).toBe(true);
});

test("reduced motion: nothing keeps moving and hover doesn't shift anything", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await wallet(page, { account: 7 });
  await deployment(page, "empty.json");
  await page.goto("/");
  const button = page.getByRole("link", { name: "Create an election" });
  await button.hover();
  await expect(button).toHaveCSS("transform", "none");
  await expect(page.locator(".sherds span").first()).toBeVisible();
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  expect(running).toBe(0);
});

test("the example only fills the form; what is sent is what the user made of it", async ({ page }) => {
  await wallet(page, { account: 7 });
  await deployment(page, "empty.json");
  await page.goto("/");
  await page.getByRole("link", { name: "Start from this example" }).click();
  await expect(page.getByLabel("Election name")).toHaveValue("Where should we hold the picnic?");
  await page.getByLabel("Election name").fill("Our own question");
  await page.getByLabel(/Candidates, one per line/).fill("Yes\nNo");
  await page.getByRole("main").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page).toHaveURL(/\/e\/1$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Our own question");
  await page.getByRole("navigation").getByRole("link", { name: "Elections" }).or(page.getByRole("link", { name: "Ostrakon, home" })).first().click();
  await expect(page.locator(".ledger-item")).toHaveCount(1);
  await expect(page.getByTestId("example")).toHaveCount(0);
});

test("New election opened directly starts blank: placeholders are hints, not data", async ({ page }) => {
  await wallet(page, { account: 7 });
  await page.goto("/new");
  await expect(page.getByLabel("Election name")).toHaveValue("");
  await expect(page.getByLabel("Election name")).toHaveAttribute("placeholder", /For example/);
  await page.getByRole("main").getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page.getByRole("alert")).toContainText("Give the election a name.");
});

/** A wallet whose account and answers the test controls; reads go to the real test chain. */
async function stubWallet(page: Page, o: { account: string; rejectSend?: boolean }) {
  await page.addInitScript((v) => {
    window.__OSTRAKON_E2E__ = { mock: false };
    let connected = false;
    const calls: string[] = [];
    (window as unknown as { __calls: string[] }).__calls = calls;
    (window as unknown as { ethereum: unknown }).ethereum = {
      on: () => {},
      removeListener: () => {},
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        calls.push(method);
        if (method === "eth_chainId") return "0x7a69";
        if (method === "eth_requestAccounts") connected = true;
        if (method === "eth_requestAccounts" || method === "eth_accounts") return connected ? [v.account] : [];
        if (method.startsWith("wallet_")) return [{ parentCapability: "eth_accounts" }];
        if (method === "eth_sendTransaction" && v.rejectSend) throw Object.assign(new Error("denied"), { code: 4001 });
        const res = await fetch(v.rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }),
        });
        const j = await res.json();
        if (j.error) throw j.error;
        return j.result;
      },
    };
  }, { ...o, rpc: process.env.OSTRAKON_RPC ?? "http://127.0.0.1:8546" });
}
const sent = (page: Page) => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls.includes("eth_sendTransaction"));

async function create(page: Page) {
  await page.goto("/new");
  await page.getByTestId("account").click();
  await page.getByLabel("Election name").fill("Fee check");
  await page.getByLabel(/Candidates, one per line/).fill("Yes\nNo");
  await page.getByRole("button", { name: "Create election" }).click();
}

test("no test ETH: said before the wallet is asked, with a link to get some", async ({ page }) => {
  await stubWallet(page, { account: "0x00000000000000000000000000000000000Fee00" });
  await deployment(page, "deployment.json", { faucets: [FAUCET] });
  await create(page);
  const status = page.getByTestId("tx-status");
  await expect(status).toContainText("This account has no test ETH");
  await expect(status.getByRole("link", { name: /Test faucet/ })).toHaveAttribute("href", FAUCET.url);
  expect(await sent(page)).toBe(false);
  await page.getByTestId("account").click();
  await expect(page.getByRole("dialog").getByRole("link", { name: /Test faucet/ })).toBeVisible();
});

test("rejecting in the wallet is its own state, not a failure", async ({ page }) => {
  await stubWallet(page, { account: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", rejectSend: true });
  await create(page);
  await expect(page.locator(".tx-rejected")).toContainText("You rejected this in your wallet. Nothing was sent.");
  expect(await sent(page)).toBe(true);
});

test("confirmed transactions link to the explorer", async ({ page }) => {
  await wallet(page, { account: 7 });
  await deployment(page, "deployment.json", { explorerUrl: "https://explorer.test" });
  await page.goto("/audit");
  await expect(page.locator("table a[href^='https://explorer.test/tx/0x']").first()).toBeVisible();
});

test("one dead node doesn't matter while another answers", async ({ page }) => {
  await wallet(page, { mock: false });
  const real = await (await page.request.get("/deployment.json")).json();
  await deployment(page, "deployment.json", { rpcs: [{ url: "http://127.0.0.1:1", logRange: 5000 }, ...real.rpcs] });
  await page.goto("/audit");
  await expect(page.locator("table.table tbody tr").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".notice")).toHaveCount(0);
});

test("a throttling node is left for the next one at once", async ({ page }) => {
  await wallet(page, { mock: false });
  const real = await (await page.request.get("/deployment.json")).json();
  await page.route("https://busy.test/**", (route) =>
    route.fulfill({ status: 429, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "" }),
  );
  await deployment(page, "deployment.json", { rpcs: [{ url: "https://busy.test/", logRange: 5000 }, ...real.rpcs] });
  await page.goto("/");
  await expect(page.locator(".ledger-item").first()).toBeVisible({ timeout: 5_000 });
  await expect(page.locator(".notice")).toHaveCount(0);
});

test("a hidden tab stops asking the nodes, and catches up when shown", async ({ page }) => {
  await wallet(page, { mock: false });
  await page.goto("/");
  await expect(page.getByTestId("block-number")).toHaveText(/#\d+/);
  const hide = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await hide(true);
  await page.waitForTimeout(1_500); // let a request already on its way finish
  let requests = 0;
  page.on("request", (r) => {
    if (r.url().startsWith(process.env.OSTRAKON_RPC ?? "http://127.0.0.1:8546")) requests++;
  });
  await page.waitForTimeout(2_500);
  expect(requests).toBe(0);
  await hide(false);
  await expect.poll(() => requests).toBeGreaterThan(0);
});
