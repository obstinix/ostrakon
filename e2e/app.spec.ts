import { expect, test, type Page } from "@playwright/test";


// Seeded world (scripts/lib/seed.ts):
//  #1 Student Council 2026  Voting      admin #0, voters #2..#6, #2 #3 #4 voted
//  #2 Library Hours         Registration admin #1, voters #2 #3
//  #3 Robotics Club Lead    Ended+final  winner index 1 (Meera Pillai)
//  #4 Cultural Fest Theme   Ended+final  tie
//  #5 Hostel Mess Committee Registration, scheduled to open in 10 min
//  #6 Sports Captain       secret ballot, Voting; #2 #3 sealed, #4 #5 registered
const ACC = [
  "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
  "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
  "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
  "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
];

/** Raw-error leakage check: none of these may ever appear in rendered text. */
const RAW = [/execution reverted/i, /ContractFunction/i, /Error:/, /at .+\.(ts|js):\d+/, /0x[0-9a-f]{24,}/i, /Details:/, /Version: viem/i];

async function assertNoRawErrors(page: Page) {
  const text = await page.locator("body").innerText();
  for (const r of RAW) expect(text, `raw error pattern ${r}`).not.toMatch(r);
}

async function asMock(page: Page, account: number, extra: Record<string, unknown> = {}) {
  await page.addInitScript((o) => {
    window.__OSTRAKON_E2E__ = o;
  }, { account, ...extra });
}

async function connect(page: Page) {
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTestId("role")).not.toHaveText("Read-only");
}

/** Stub EIP-1193 provider: exercises the real `injected` connector path. */
async function stubWallet(
  page: Page,
  opts: { locked?: boolean; chainId?: string; account: string; rpc: string; unknownChain?: boolean },
) {
  await page.addInitScript((o) => {
    window.__OSTRAKON_E2E__ = { mock: false };
    const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
    let chainId = o.chainId ?? "0x7a69";
    let connected = false;
    let accounts = [o.account];
    // MetaMask answers 4902 when asked to switch to a chain it has never been told about.
    let appChainKnown = !o.unknownChain;
    const calls: string[] = [];
    (window as unknown as { __stubCalls: string[] }).__stubCalls = calls;
    const emit = (e: string, v: unknown) => (listeners[e] ?? []).forEach((f) => f(v));
    // Lets a test act like the user locking the wallet / disconnecting the site.
    (window as unknown as { __stubSetAccounts: (a: string[]) => void }).__stubSetAccounts = (a: string[]) => {
      accounts = a;
      emit("accountsChanged", a);
    };
    // Lets a test act like the user switching networks inside the wallet.
    (window as unknown as { __stubSetChain: (c: string) => void }).__stubSetChain = (c: string) => {
      chainId = c;
      emit("chainChanged", c);
    };
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      _metamask: { isUnlocked: async () => !o.locked },
      on: (e: string, f: (...a: unknown[]) => void) => {
        (listeners[e] ??= []).push(f);
      },
      removeListener: (e: string, f: (...a: unknown[]) => void) => {
        listeners[e] = (listeners[e] ?? []).filter((x) => x !== f);
      },
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        calls.push(method);
        switch (method) {
          case "eth_chainId":
            return chainId;
          case "eth_accounts":
            return connected && !o.locked ? accounts : [];
          case "eth_requestAccounts":
            if (o.locked) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
            connected = true;
            accounts = [o.account];
            return accounts;
          case "wallet_requestPermissions":
            return [{ parentCapability: "eth_accounts" }];
          case "wallet_getPermissions":
            return connected ? [{ parentCapability: "eth_accounts" }] : [];
          case "wallet_switchEthereumChain": {
            const target = (params?.[0] as { chainId: string }).chainId;
            if (target === "0x7a69" && !appChainKnown) {
              throw Object.assign(new Error("Unrecognized chain ID"), { code: 4902 });
            }
            chainId = target;
            emit("chainChanged", chainId);
            return null;
          }
          case "wallet_addEthereumChain":
            // Like MetaMask: adding a chain also switches to it once the user approves.
            appChainKnown = true;
            chainId = (params?.[0] as { chainId: string }).chainId;
            emit("chainChanged", chainId);
            return null;
          default: {
            const res = await fetch(o.rpc, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }),
            });
            const j = await res.json();
            if (j.error) throw j.error;
            return j.result;
          }
        }
      },
    };
  }, opts);
}

const RPC = process.env.OSTRAKON_RPC ?? "http://127.0.0.1:8546";

test.describe.configure({ mode: "serial" });

test("read-only without a wallet: ledger, network bar, explanation", async ({ page }) => {
  await page.addInitScript(() => {
    window.__OSTRAKON_E2E__ = { mock: false };
  });
  await page.goto("/");
  await expect(page.getByTestId("notice-no-wallet")).toBeVisible();
  await expect(page.getByTestId("block-number")).toHaveText(/#\d+/);
  await expect(page.getByTestId("role")).toHaveText("Read-only");
  await expect(page.locator(".ledger-item")).toHaveCount(7);
  await expect(page.locator(".ledger")).toContainText("Student Council 2026");
  await page.goto("/e/3");
  await expect(page.getByTestId("result")).toContainText("Meera Pillai");
  await page.goto("/e/4");
  await expect(page.getByTestId("result")).toContainText("Tie");
  await assertNoRawErrors(page);
});

test("locked wallet is detected and explained", async ({ page }) => {
  await stubWallet(page, { locked: true, account: ACC[2]!, rpc: RPC });
  await page.goto("/");
  await expect(page.getByTestId("notice-locked")).toBeVisible();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTestId("notice-wallet-error")).toContainText("You cancelled the request in your wallet.");
  await assertNoRawErrors(page);
});

test("wrong chain: switched on connect, detected when the wallet changes network, one-click fix", async ({ page }) => {
  await stubWallet(page, { chainId: "0x1", account: ACC[2]!, rpc: RPC });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  // Connecting from chain 1 asks the wallet to switch to the app's chain.
  await expect(page.getByTestId("role")).toContainText("Voter");
  let calls = await page.evaluate(() => (window as unknown as { __stubCalls: string[] }).__stubCalls);
  expect(calls).toContain("wallet_switchEthereumChain");

  // The user then switches the wallet to another network.
  await page.evaluate(() => (window as unknown as { __stubSetChain: (c: string) => void }).__stubSetChain("0x1"));
  await expect(page.getByTestId("notice-wrong-chain")).toBeVisible();
  await expect(page.getByTestId("notice-wrong-chain")).toContainText("chain 1");
  await expect(page.getByTestId("role")).toHaveText("Read-only");
  await page.getByRole("button", { name: "Switch network" }).click();
  await expect(page.getByTestId("notice-wrong-chain")).toHaveCount(0);
  await expect(page.getByTestId("role")).toContainText("Voter");
  calls = await page.evaluate(() => (window as unknown as { __stubCalls: string[] }).__stubCalls);
  expect(calls.filter((c) => c === "wallet_switchEthereumChain").length).toBeGreaterThanOrEqual(2);
});

test("a rejected connection shows curated copy only", async ({ page }) => {
  await asMock(page, 2, { connectError: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTestId("notice-wallet-error")).toContainText("You cancelled the request in your wallet.");
  await assertNoRawErrors(page);
});

test("registered voter votes with the keyboard; tally and eligibility update", async ({ page }) => {
  await asMock(page, 6); // registered in #1, has not voted
  await page.goto("/e/1");
  await connect(page);
  await expect(page.getByTestId("eligibility")).toContainText("You can vote");
  const before = Number((await page.getByTestId("candidate-2").locator(".card-tally .count > .sr-only").textContent()) ?? "0");

  // Keyboard only: focus the card face, open it, then activate the buttons.
  const face = page.getByTestId("candidate-2").locator(".card-face");
  await face.focus();
  await page.keyboard.press("Enter");
  await expect(face).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Vote for Sneha Jadhav" }).focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Confirm vote" }).focus();
  await page.keyboard.press("Enter");

  const status = page.getByTestId("tx-status").first();
  await expect(status).toContainText(/Confirmed in block \d+/, { timeout: 20_000 });
  await expect(page.getByTestId("eligibility")).toContainText("You voted");
  await expect(page.getByTestId("candidate-2").locator(".card-tally .count > .sr-only")).toHaveText(String(before + 1));
  // The vote button is gone: double votes are not offered.
  await expect(page.getByRole("button", { name: /^Vote for/ })).toHaveCount(0);
  await assertNoRawErrors(page);
});

test("unregistered account sees why it can't vote", async ({ page }) => {
  await asMock(page, 7);
  await page.goto("/e/1");
  await connect(page);
  await expect(page.getByTestId("eligibility")).toContainText("Not on the voter list");
  await page.getByTestId("candidate-0").locator(".card-face").click();
  await expect(page.getByRole("button", { name: /^Vote for/ })).toHaveCount(0);
});

test("admin: validate a pasted list, register, run the election to a result", async ({ page }) => {
  await asMock(page, 1); // admin of #2
  await page.goto("/e/2");
  await connect(page);
  await page.getByRole("link", { name: "Manage election" }).click();

  const bad = ACC[6]!.slice(0, 41) + (ACC[6]!.endsWith("9") ? "a" : "9"); // wrong last char -> not this account
  const flipped = ACC[5]!.replace("9965507D1a55", "9965507d1A55"); // case flip -> bad checksum
  const list = [ACC[2], ACC[6], ACC[6]!.toLowerCase(), "0x" + "0".repeat(40), "not-an-address", flipped, ACC[7]].join("\n");
  await page.getByLabel(/Paste addresses/).fill(list);
  const preview = page.getByTestId("voter-preview");
  await expect(preview).toContainText("Will register2"); // #6, #7
  await expect(preview).toContainText("Already registered1"); // #2
  await expect(preview).toContainText("Repeated in list1");
  await expect(preview).toContainText("bad checksum");
  void bad;

  await page.getByRole("button", { name: "Register 2 voters" }).click();
  await expect(page.getByTestId("tx-status").nth(1)).toContainText(/Confirmed/, { timeout: 20_000 });

  // Publish an allowlist too: built in the browser, root on chain, list file offered for download.
  const allowlist = page.getByTestId("allowlist-admin");
  await allowlist.getByLabel(/Eligible addresses/).fill([ACC[4], ACC[5], ACC[6]].join("\n"));
  await allowlist.getByRole("button", { name: "Build list" }).click();
  await allowlist.getByRole("button", { name: "Publish root for 3 addresses" }).click();
  await expect(allowlist.getByTestId("tx-status")).toContainText(/Confirmed/, { timeout: 20_000 });
  await expect(allowlist).toContainText("Current root");

  // Every phase step is permanent, so it says what happens and can be cancelled.
  await page.getByRole("button", { name: "Open voting" }).click();
  await expect(page.getByText("Registration closes for good with 4 registered voters and the published allowlist.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".phase-steps .now")).toHaveText("Registration");
  await page.getByRole("button", { name: "Open voting" }).click();
  await page.getByRole("button", { name: "Yes, open voting" }).click();
  await expect(page.locator(".phase-steps .now")).toHaveText("Voting", { timeout: 20_000 });
  await page.getByRole("button", { name: "Close voting" }).click();
  await page.getByRole("button", { name: "Yes, close voting" }).click();
  await expect(page.locator(".phase-steps .now")).toHaveText("Ended", { timeout: 20_000 });
  await page.getByRole("button", { name: "Finalize result" }).click();
  await expect(page.getByText("The result is final.")).toBeVisible({ timeout: 20_000 });
  await page.goto("/e/2");
  await expect(page.getByTestId("result")).toContainText("No votes were counted");
  await assertNoRawErrors(page);
});

test("non-admin cannot see admin controls", async ({ page }) => {
  await asMock(page, 2);
  await page.goto("/e/1");
  await connect(page);
  await expect(page.getByRole("link", { name: "Manage election" })).toHaveCount(0);
  await page.goto("/e/1/manage");
  await expect(page.getByRole("heading", { name: "Admin only" })).toBeVisible();
});

test("audit: verify-my-vote shows only what the chain proves", async ({ page }) => {
  await asMock(page, 2); // voted in #1, #3, #4; sealed in #6
  await page.goto("/audit");
  await connect(page);
  const verify = page.getByTestId("verify");
  await expect(verify.locator(".receipt")).toHaveCount(4);
  await expect(verify.locator(".receipt").last()).toContainText("Sealed: choice hidden");
  await expect(verify.locator(".receipt").last()).toContainText("hidden on chain");
  await expect(verify).toContainText("shows the candidate publicly");
  await expect(page.locator("table.table tbody tr").first()).toBeVisible();
  await expect(page.locator("table.table")).toContainText("Voted");
  await assertNoRawErrors(page);
});

test("secret ballot: seal, keep the receipt, reveal in this browser or with a pasted receipt", async ({
  page,
  browser,
}) => {
  // Voter #4 seals a vote for Omkar Joshi (index 1). Tallies are hidden while voting is open.
  await asMock(page, 4);
  await page.goto("/e/6");
  await connect(page);
  await expect(page.getByTestId("eligibility")).toContainText("You can vote");
  await expect(page.getByTestId("candidate-1").locator(".sealed")).toBeVisible();
  await expect(page.getByTestId("count-line")).toContainText("2 sealed votes");
  await page.getByTestId("candidate-1").locator(".card-face").click();
  await page.getByRole("button", { name: "Seal vote for Omkar Joshi" }).click();
  await expect(page.getByTestId("candidate-1").getByText("hidden until you reveal it")).toBeVisible();
  await page.getByRole("button", { name: "Confirm sealed vote" }).click();
  await expect(page.getByTestId("tx-status").first()).toContainText(/Confirmed in block \d+/, { timeout: 20_000 });
  await expect(page.getByTestId("eligibility")).toContainText("Your vote is sealed");
  await expect(page.getByRole("button", { name: "Download a copy" })).toBeVisible();
  await expect(page.getByTestId("count-line")).toContainText("3 sealed votes");
  // The on-chain record shows a sealed vote with no choice.
  await expect(page.locator(".block-VoteCommitted").last()).toContainText("choice hidden");

  // The receipt was derived from a wallet signature: wipe it and rebuild it from the wallet alone.
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith("ostrakon:receipt:")) localStorage.removeItem(k);
  });
  await page.reload();
  await connect(page);
  await expect(page.getByTestId("eligibility")).toContainText("this browser has no receipt");
  await page.getByRole("button", { name: "Recover with my wallet" }).click();
  await expect(page.getByTestId("eligibility")).toContainText("Receipt recovered from your wallet.");
  await expect(page.getByTestId("eligibility")).toContainText("your wallet can rebuild it");

  // Voter #5 seals on "another device" (separate browser context), voting for Neha Bhosale (index 2),
  // and declines the recovery signature, so the app falls back to a random secret.
  const other = await browser.newContext();
  const p5 = await other.newPage();
  await asMock(p5, 5, { signError: true });
  await p5.goto("/e/6");
  await connect(p5);
  await p5.getByTestId("candidate-2").locator(".card-face").click();
  await p5.getByRole("button", { name: "Seal vote for Neha Bhosale" }).click();
  await p5.getByRole("button", { name: "Confirm sealed vote" }).click();
  await expect(p5.getByTestId("eligibility")).toContainText("Your vote is sealed", { timeout: 20_000 });
  await expect(p5.getByText("No signature, so this vote uses a random secret")).toBeVisible();
  await expect(p5.getByTestId("eligibility")).toContainText("your wallet can't rebuild this one");
  const receipt5 = await p5.evaluate(
    () => Object.entries(localStorage).find(([k]) => k.startsWith("ostrakon:receipt:"))?.[1] ?? "",
  );
  const receipt4 = await page.evaluate(
    () => Object.entries(localStorage).find(([k]) => k.startsWith("ostrakon:receipt:"))?.[1] ?? "",
  );
  expect(JSON.parse(receipt5).candidateIndex).toBe(2);
  await other.close();

  // Admin #0 closes voting and opens Reveal (another session).
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await asMock(adminPage, 0);
  await adminPage.goto("/e/6/manage");
  await connect(adminPage);
  await adminPage.getByRole("button", { name: "Close voting, open reveal" }).click();
  await adminPage.getByRole("button", { name: "Yes, close voting, open reveal" }).click();
  await expect(adminPage.locator(".phase-steps .now")).toHaveText("Reveal", { timeout: 20_000 });
  // The admin can't shut out voters who haven't revealed yet.
  await expect(adminPage.getByRole("button", { name: "Close reveal" })).toBeDisabled();
  await expect(adminPage.getByText(/Voters have until .* to reveal/)).toBeVisible();
  await adminCtx.close();

  // #4 reveals with the receipt this browser kept.
  await page.reload();
  await connect(page);
  await expect(page.getByTestId("count-line")).toContainText("0 of 4 sealed votes revealed");
  await page.getByRole("button", { name: "Reveal my vote for Omkar Joshi" }).click();
  await expect(page.getByTestId("eligibility")).toContainText("Your vote is counted", { timeout: 20_000 });
  await expect(page.getByTestId("candidate-1").locator(".count > .sr-only")).toHaveText("1");
  await assertNoRawErrors(page);

  // #5, on a fresh device with no stored receipt, first pastes the wrong receipt, then the right one.
  const fresh = await browser.newContext();
  const p5b = await fresh.newPage();
  await asMock(p5b, 5);
  await p5b.goto("/e/6");
  await connect(p5b);
  await expect(p5b.getByTestId("eligibility")).toContainText("No matching receipt in this browser");
  await p5b.getByRole("button", { name: "Recover with my wallet" }).click();
  await expect(p5b.getByTestId("eligibility")).toContainText("sealed with a random secret");
  const paste = p5b.getByTestId("eligibility").locator("textarea");
  await paste.fill(receipt4);
  await p5b.getByRole("button", { name: "Reveal with this receipt" }).click();
  await expect(p5b.getByTestId("eligibility")).toContainText("different account, election or sealed vote");
  await paste.fill(receipt5);
  await p5b.getByRole("button", { name: "Reveal with this receipt" }).click();
  await expect(p5b.getByTestId("eligibility")).toContainText("Your vote is counted", { timeout: 20_000 });
  await expect(p5b.getByTestId("candidate-2").locator(".count > .sr-only")).toHaveText("1");
  await expect(p5b.getByTestId("count-line")).toContainText("2 of 4 sealed votes revealed");
  await assertNoRawErrors(p5b);
  await fresh.close();
});

test("anyone can create an election and lands on it", async ({ page }) => {
  await asMock(page, 7);
  await page.goto("/new");
  await connect(page);
  await page.getByLabel("Election name").fill("E2E Committee");
  await page.getByLabel(/Candidates, one per line/).fill("Alpha\nAlpha");
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page.getByRole("alert")).toContainText("Candidates 1 and 2 have the same name.");
  await page.getByLabel(/Candidates, one per line/).fill("Alpha\nBeta");
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page).toHaveURL(/\/e\/8$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("E2E Committee");
  await expect(page.getByRole("link", { name: "Manage election" })).toBeVisible();

  // Opening voting with nobody registered would strand the election; the admin is told first.
  await page.getByRole("link", { name: "Manage election" }).click();
  await page.getByRole("button", { name: "Open voting" }).click();
  await expect(page.getByText("nobody can ever vote in this election")).toBeVisible();

  // Secret ballot: a scheduled reveal close without a voting close is caught before sending.
  await page.goto("/new");
  await connect(page);
  await page.getByLabel("Election name").fill("E2E Secret");
  await page.getByLabel(/Candidates, one per line/).fill("Alpha\nBeta");
  await page.getByLabel(/Secret ballot \(commit–reveal\)/).check();
  await page.getByLabel("Reveal closes").fill("2099-01-01T10:00");
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page.getByRole("alert")).toContainText("needs a scheduled voting close too");
  await page.getByLabel("Reveal closes").fill("");
  await page.getByRole("button", { name: "Create election" }).click();
  await expect(page).toHaveURL(/\/e\/9$/, { timeout: 20_000 });
  await expect(page.locator(".el-meta")).toContainText("Secret ballot");
  await expect(page.locator(".phase-notches i")).toHaveCount(4);
});

test("360px: no horizontal scroll, ledger rows stack", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(() => {
    window.__OSTRAKON_E2E__ = { mock: false };
  });
  for (const path of ["/", "/e/1", "/e/6", "/e/7", "/audit", "/how", "/new"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
  await page.goto("/");
  await expect(page.locator(".ledger-cols")).toBeHidden();
});

test("360px: network bar values are not clipped", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  // Returns the labels of values cut off by their column. `only` limits the check.
  const clipped = (only?: string[]) =>
    page.locator(".netbar-items > div:visible").evaluateAll(
      (items, only) =>
        items
          .map((d) => ({ label: d.querySelector("dt")?.textContent ?? "", d, dd: d.querySelector("dd")! }))
          .filter(({ label }) => !only || only.includes(label))
          // Either the value overflows itself, or the item cuts the value off.
          .filter(({ d, dd }) => dd.scrollWidth > dd.clientWidth + 1 || d.scrollWidth > d.clientWidth + 1)
          .map(({ label }) => label),
      only,
    );

  await asMock(page, 3);
  await page.goto("/");
  await expect(page.getByTestId("role")).toHaveText("Read-only");
  await expect(page.getByTestId("block-number")).toHaveText(/#\d+/);
  expect(await clipped()).toEqual([]);

  await connect(page);
  await expect(page.getByTestId("role")).not.toHaveText("Read-only");
  // A long role summary may end in an ellipsis by design; the others must fit.
  expect(await clipped(["Chain", "Block", "Account"])).toEqual([]);
});

test("reduced motion: final values render immediately, no transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.__OSTRAKON_E2E__ = { mock: false };
  });
  await page.goto("/e/3");
  await expect(page.locator(".card")).toHaveCount(4);
  // Visible digits equal the real tally without waiting for any animation.
  const visible = await page.locator(".card-tally .count .count-live").allTextContents();
  const real = await page.locator(".card-tally .count > .sr-only").allTextContents();
  expect(visible).toEqual(real);
  const duration = await page.locator(".bar-fill").first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration).toBe("0s");
});

test("stale deployment (no code at the saved address) is explained, not blank", async ({ page }) => {
  await page.addInitScript(() => {
    window.__OSTRAKON_E2E__ = { mock: false };
  });
  await page.route("**/deployment.json", async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, address: ACC[7] } }); // an EOA: no contract code
  });
  await page.goto("/");
  await expect(page.getByTestId("notice-stale")).toContainText("isn't at the saved address");
  await expect(page.getByTestId("notice-stale")).toContainText("npm run chain:deploy");
  await expect(page.getByRole("status").filter({ hasText: "no contract at the saved address" })).toBeVisible();
  await assertNoRawErrors(page);
});

test("unreachable chain is explained, not blank", async ({ page }) => {
  await page.addInitScript(() => {
    window.__OSTRAKON_E2E__ = { mock: false };
  });
  await page.route("**/deployment.json", async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, rpcUrl: "http://127.0.0.1:1", wsUrl: undefined } });
  });
  await page.goto("/");
  await expect(page.getByTestId("notice-rpc-down")).toContainText("Can't reach the chain", { timeout: 8_000 });
  await expect(page.getByRole("status").filter({ hasText: "chain is unreachable" })).toBeVisible();
  await assertNoRawErrors(page);
});

test("missing deployment.json explains how to get one", async ({ page }) => {
  await page.route("**/deployment.json", (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No contract to read yet" })).toBeVisible();
  await expect(page.locator(".cmd")).toHaveText("npm run dev");
});

test("allowlist: a listed voter loads the list from the admin's link and votes in one transaction", async ({ page }) => {
  await asMock(page, 6); // on the 1,003-address list of #7, not registered anywhere there yet
  await page.goto("/e/7");
  await connect(page);
  const elig = page.getByTestId("eligibility");
  await expect(elig).toContainText("Check the allowlist");
  await elig.getByRole("button", { name: "Load the list from the admin's link" }).click();
  await expect(elig).toContainText("You can vote (allowlist)", { timeout: 15_000 });
  await page.getByTestId("candidate-1").locator(".card-face").click();
  await page.getByRole("button", { name: "Vote for Asha Kulkarni" }).click();
  await page.getByRole("button", { name: "Confirm vote" }).click();
  await expect(page.getByTestId("tx-status").first()).toContainText(/Confirmed in block \d+/, { timeout: 20_000 });
  await expect(elig).toContainText("You voted");
  await expect(page.getByTestId("count-line")).toContainText("1 vote of 1 registered voter");
  await assertNoRawErrors(page);
});

test("allowlist: outsiders are told they aren't listed; a tampered list is refused", async ({ page }) => {
  await asMock(page, 7);
  await page.goto("/e/7");
  await connect(page);
  const elig = page.getByTestId("eligibility");
  const real = await (await page.request.get("/allowlists/7.json")).text();
  const tampered = JSON.parse(real);
  tampered.values[0].value = [ACC[7]];
  await elig.getByLabel("Or paste its contents").fill(JSON.stringify(tampered));
  await elig.getByRole("button", { name: "Check this list" }).click();
  await expect(elig).toContainText("isn't a valid allowlist file");
  await elig.getByLabel("Or paste its contents").fill(real);
  await elig.getByRole("button", { name: "Check this list" }).click();
  await expect(elig).toContainText("Not on the allowlist");
  await page.getByTestId("candidate-0").locator(".card-face").click();
  await expect(page.getByRole("button", { name: /^Vote for/ })).toHaveCount(0);
  await assertNoRawErrors(page);
});

test("two-step admin hand-over: nominate, nominee accepts, roles switch", async ({ page, browser }) => {
  await asMock(page, 0); // admin of #5
  await page.goto("/e/5/manage");
  await connect(page);
  const panel = page.getByTestId("transfer-admin");
  await panel.getByLabel("Nominate a new admin").fill(ACC[1]!);
  await panel.getByRole("button", { name: "Nominate" }).click();
  await expect(panel).toContainText("Waiting for", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Admin only" })).toHaveCount(0); // still admin

  const ctx = await browser.newContext();
  const nominee = await ctx.newPage();
  await asMock(nominee, 1);
  await nominee.goto("/e/5");
  await connect(nominee);
  await nominee.getByTestId("nomination").getByRole("button", { name: "Accept admin role" }).click();
  await expect(nominee.getByRole("link", { name: "Manage election" })).toBeVisible({ timeout: 20_000 });
  await assertNoRawErrors(nominee);
  await ctx.close();

  await page.reload();
  await connect(page);
  await expect(page.getByRole("heading", { name: "Admin only" })).toBeVisible();
});

test("MetaMask: a wallet that doesn't know the chain gets it added (4902), then switches", async ({ page }) => {
  await stubWallet(page, { chainId: "0x1", account: ACC[2]!, rpc: RPC, unknownChain: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTestId("role")).toContainText("Voter", { timeout: 10_000 });
  const calls = await page.evaluate(() => (window as unknown as { __stubCalls: string[] }).__stubCalls);
  const firstSwitch = calls.indexOf("wallet_switchEthereumChain");
  expect(firstSwitch).toBeGreaterThanOrEqual(0);
  expect(calls.indexOf("wallet_addEthereumChain")).toBeGreaterThan(firstSwitch);
  await assertNoRawErrors(page);
});

test("MetaMask: locking the wallet (accounts emptied) drops back to read-only", async ({ page }) => {
  await stubWallet(page, { account: ACC[2]!, rpc: RPC });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByTestId("role")).toContainText("Voter");
  await page.evaluate(() => (window as unknown as { __stubSetAccounts: (a: string[]) => void }).__stubSetAccounts([]));
  await expect(page.getByTestId("role")).toHaveText("Read-only");
  await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
});

test("EIP-6963: several wallets are offered by name; the chosen one connects", async ({ page }) => {
  await page.addInitScript((rpc) => {
    window.__OSTRAKON_E2E__ = { mock: false };
    const mk = (account: string) => {
      let approved = false; // like a real wallet: no accounts until the user approves this site
      return {
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        if (method === "eth_chainId") return "0x7a69";
        if (method === "eth_requestAccounts") {
          approved = true;
          return [account];
        }
        if (method === "eth_accounts") return approved ? [account] : [];
        if (method === "wallet_requestPermissions" || method === "wallet_getPermissions")
          return [{ parentCapability: "eth_accounts" }];
        const res = await fetch(rpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }),
        });
        return (await res.json()).result;
      },
      on: () => {},
      removeListener: () => {},
      };
    };
    const wallets = [
      {
        uuid: "11111111-1111-4111-8111-111111111111",
        name: "Shard Wallet",
        rdns: "test.shard",
        account: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
      },
      {
        uuid: "22222222-2222-4222-8222-222222222222",
        name: "Kiln Wallet",
        rdns: "test.kiln",
        account: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
      },
    ];
    const icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E";
    const announce = () =>
      wallets.forEach((w) =>
        window.dispatchEvent(
          new CustomEvent("eip6963:announceProvider", {
            detail: Object.freeze({ info: { uuid: w.uuid, name: w.name, rdns: w.rdns, icon }, provider: mk(w.account) }),
          }),
        ),
      );
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  }, RPC);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  const menu = page.getByRole("list", { name: "Choose a wallet" });
  await expect(menu.getByRole("button", { name: "Shard Wallet" })).toBeVisible();
  await menu.getByRole("button", { name: "Kiln Wallet" }).click();
  await expect(page.getByLabel("Network status")).toContainText("0x14dC");
  await assertNoRawErrors(page);
});

test("touch: tap a candidate card open and vote, no hover needed", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.use.hasTouch, "touch devices only");
  await asMock(page, 5); // registered in #1, hasn't voted
  await page.goto("/e/1");
  await page.getByRole("button", { name: "Connect wallet" }).tap();
  await expect(page.getByTestId("eligibility")).toContainText("You can vote");
  const face = page.getByTestId("candidate-0").locator(".card-face");
  await face.tap();
  await expect(face).toHaveAttribute("aria-expanded", "true");
  // Everything the card reveals on desktop hover/focus is in the tapped-open panel.
  await expect(page.getByTestId("candidate-0").locator(".card-panel")).toContainText("Share");
  await page.getByRole("button", { name: "Vote for Ananya Kulkarni" }).tap();
  await page.getByRole("button", { name: "Confirm vote" }).tap();
  await expect(page.getByTestId("eligibility")).toContainText("You voted", { timeout: 20_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
