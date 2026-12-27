// The header, account menu, phone menu and footer record. Read-only: sends no transactions.
import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, path = "/", wallet: Record<string, unknown> = { account: 0 }) {
  await page.addInitScript((o) => {
    window.__OSTRAKON_E2E__ = o;
  }, wallet);
  await page.goto(path);
  await expect(page.getByTestId("account")).toHaveText("Connect wallet");
}

const wide = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

test("current page is marked, and an election counts as part of Elections", async ({ page }) => {
  await page.setViewportSize(wide);
  await open(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Elections" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Audit" }).click();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(nav.getByRole("link", { name: "Audit" })).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("[aria-current]")).toHaveCount(1);
  await page.goto("/e/1");
  await expect(nav.getByRole("link", { name: "Elections" })).toHaveAttribute("aria-current", "true");
  await page.getByRole("banner").getByRole("link", { name: "New election" }).click();
  await expect(page).toHaveURL(/\/new$/);
});

test("account menu by keyboard: connect, open, Tab through, Escape, disconnect", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari's Tab key skips links unless the user turns that on");
  await page.setViewportSize(wide);
  await open(page);
  const account = page.getByTestId("account");
  await account.focus();
  await page.keyboard.press("Enter");
  await expect(account).toContainText("0xf39F");
  await expect(account).toBeFocused();

  await page.keyboard.press("Enter");
  const menu = page.getByRole("dialog", { name: "Your account" });
  await expect(menu).toBeFocused();
  await expect(account).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByTestId("role")).toContainText("Admin of");
  await expect(menu.getByTestId("balance")).toContainText("test ETH");
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("button", { name: "Copy address" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(account).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab"); // no explorer on a local chain, so Disconnect is next and last
  await expect(menu.getByRole("button", { name: "Disconnect" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(account).toHaveText("Connect wallet");
  await expect(account).toBeFocused();
});

test("account menu closes on a click outside and when focus leaves it", async ({ page }) => {
  await page.setViewportSize(wide);
  await open(page);
  const account = page.getByTestId("account");
  await account.click();
  await expect(account).toContainText("0x");
  await account.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await account.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("link", { name: "Ostrakon, home" }).focus();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a prompt inside a page opens the same wallet panel, and keeps what was typed", async ({ page }) => {
  await open(page, "/new");
  await page.getByLabel("Election name").fill("Typed before connecting");
  await expect(page.getByRole("button", { name: "Create election" })).toHaveCount(0);
  await page.getByRole("main").getByRole("button", { name: "Connect wallet" }).click();
  await expect(page.getByRole("button", { name: "Create election" })).toBeEnabled();
  await expect(page.getByLabel("Election name")).toHaveValue("Typed before connecting");
});

test("phone menu: large targets, page behind is inert, closes on Escape, navigation and widening", async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page);
  const button = page.locator(".menu-btn");
  const menu = page.locator("#site-menu");
  await expect(menu).toBeHidden();
  await button.click();
  await expect(menu).toBeVisible();
  await expect(button).toHaveAccessibleName("Close menu");
  await expect(page.locator("main")).toHaveAttribute("inert", "");
  for (const box of await menu.getByRole("link").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(box).toBeGreaterThanOrEqual(48);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await button.click();
  await menu.getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/\/how$/);
  await expect(menu).toBeHidden();

  await button.click();
  await page.setViewportSize(wide);
  await expect(page.locator("main")).not.toHaveAttribute("inert", "");
});

test("header boxes keep their size and place through every wallet state", async ({ page }) => {
  for (const size of [wide, phone, { width: 360, height: 740 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(size);
    await open(page);
    const account = page.getByTestId("account");
    const before = await account.boundingBox();
    const height = (await page.getByRole("banner").boundingBox())!.height;
    await account.click();
    await expect(account).toContainText("0x");
    expect(await account.boundingBox()).toEqual(before);
    expect((await page.getByRole("banner").boundingBox())!.height).toBe(height);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `overflow at ${size.width}`).toBeLessThanOrEqual(0);
    await account.click();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(account).toHaveText("Connect wallet");
  }
});

test("loading and connecting cause no unexpected layout shift", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "layout-shift entries are Chromium-only");
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__cls += (e as unknown as { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  for (const size of [wide, phone]) {
    await page.setViewportSize(size);
    await open(page);
    await expect(page.locator(".ledger-item").first()).toBeVisible();
    await page.getByTestId("account").click();
    await expect(page.getByTestId("account")).toContainText("0x");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.02);
  }
});

test("footer record links to the explorer when the deployment names one", async ({ page }) => {
  await page.route("**/deployment.json", async (route) => {
    const real = await (await route.fetch()).json();
    await route.fulfill({ json: { ...real, explorerUrl: "https://explorer.test" } });
  });
  await open(page);
  const record = page.getByRole("contentinfo");
  await expect(record.getByTestId("block-number").getByRole("link")).toHaveAttribute(
    "href",
    /^https:\/\/explorer\.test\/block\/\d+$/,
  );
  await expect(record.locator(".record a").first()).toHaveAttribute("href", /^https:\/\/explorer\.test\/address\/0x/);
});
