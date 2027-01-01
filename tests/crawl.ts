// Visits every menu entry and presses every button of the real website against the real backend.
// Fails on JS errors, unexpected HTTP errors, page-level horizontal overflow, clipped dialogs and buttons without any effect.
// node tests/crawl.ts [--shots DIR]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { frontend, startStack } from "./harness.ts";

const { chromium } = createRequire(join(frontend, "package.json"))("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;
const { values: a } = parseArgs({ options: { shots: { type: "string" } } });
if (a.shots) mkdirSync(a.shots, { recursive: true });
const VIEWPORTS = [[375, 667], [390, 844], [768, 1024], [1366, 768], [1440, 900], [1920, 1080]] as const;
const problems: string[] = []; let pagesSeen = 0, buttonsPressed = 0;

async function login(page: Page, url: string, user: string, password: string) {
  await page.goto(url);
  await page.locator('input:not([type="password"])').first().fill(user);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.locator("nav a, nav button").first().waitFor({ state: "attached" });
}
function watch(page: Page, where: () => string) {
  page.on("pageerror", (e) => problems.push(`${where()}: JS error ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`${where()}: console ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (r.status() >= 400 && !(r.status() === 401 && /auth\/me/.test(r.url()))) problems.push(`${where()}: HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
}
const links = (page: Page) => page.locator("nav a[href]").evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLAnchorElement).href))]);
const settle = async (page: Page) => { await page.locator("main").waitFor(); await page.waitForTimeout(350); };
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function pressAll(page: Page, href: string, at: (x: string) => void) {
  await page.goto("about:blank"); await page.goto(href); await settle(page);
  const names = await page.locator("main button:visible:enabled").evaluateAll((b) => b.map((x) => (x.getAttribute("aria-label") || x.textContent || "").trim().slice(0, 50)));
  const seen = new Map<string, number>();
  for (let i = 0; i < names.length; i++) {
    const n = (seen.get(names[i]!) ?? 0) + 1; seen.set(names[i]!, n); if (n > 2) continue; // same action repeated per table row
    at(`${new URL(href).pathname}${new URL(href).hash} button "${names[i]}"`);
    await page.goto("about:blank"); await page.goto(href); await settle(page);
    const b = page.locator("main button:visible:enabled").nth(i);
    if (!(await b.count())) continue;
    if (!names[i]) problems.push(`${href}: button ${i} has no accessible name`);
    let requests = 0; const onReq = () => { requests++; }, onDl = () => { requests++; };
    page.on("request", onReq); page.on("download", onDl);
    await page.evaluate(() => { (window as any).__m = 0; new MutationObserver((l) => { (window as any).__m += l.length; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); });
    const pressedAlready = await b.evaluate((x) => x.getAttribute("aria-pressed") === "true" || x.getAttribute("aria-selected") === "true" || x.getAttribute("aria-current") !== null);
    try { await b.click({ timeout: 2000 }); } catch { problems.push(`${href}: button "${names[i]}" cannot be clicked (covered or moving)`); continue; }
    buttonsPressed++; await page.waitForTimeout(250);
    if (!pressedAlready && !requests && !(await page.evaluate(() => (window as any).__m))) problems.push(`${href}: button "${names[i]}" has no effect`);
    const box = await page.locator('[role="dialog"]:visible').first().boundingBox().catch(() => null), v = page.viewportSize()!;
    if (box && (box.x < 0 || box.y < 0 || box.x + box.width > v.width + 1 || box.y + box.height > v.height + 1)) problems.push(`${href}: dialog from "${names[i]}" leaves the screen`);
    page.off("request", onReq); page.off("download", onDl);
  }
}

const browser = await chromium.launch();
try {
  const runs = await Promise.allSettled([false, true].map(async (devices) => {
    const stack = await startStack({ devices });
    try {
      // layout of every page per viewport, alternating language and theme through storage-independent media settings
      await Promise.all(VIEWPORTS.map(async ([width, height], n) => {
        const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: n % 2 ? "dark" : "light", hasTouch: width < 800 });
        const page = await ctx.newPage(); let now = "login"; watch(page, () => `[${devices ? "devices" : "core"} ${width}x${height}] ${now}`);
        await page.goto(stack.url); if ((await overflow(page)) > 0) problems.push(`login overflows at ${width}x${height}`);
        await login(page, stack.url, `admin${n}`, stack.password);
        const all = await links(page); if (devices && stack.devices[2]) { const d = all.find((x) => /devices$/.test(x)); if (d) all.push(`${d}/${stack.devices[2].id}`); }
        if (all.length < 6) problems.push(`only ${all.length} menu links found`);
        for (const href of all) {
          now = href; await page.goto("about:blank"); await page.goto(href); await settle(page); pagesSeen++;
          const o = await overflow(page); if (o > 0) problems.push(`[${width}x${height}] ${href} overflows by ${o}px`);
          if (((await page.locator("main").innerText()).trim().length) < 10) problems.push(`[${width}x${height}] ${href} is empty`);
          if (a.shots) await page.screenshot({ path: join(a.shots, `${devices ? "devices" : "core"}-${width}-${(new URL(href).pathname + new URL(href).hash).replace(/[^a-z0-9]+/gi, "_").slice(0, 40)}.png`) });
        }
        await ctx.close();
      }));
      // every button, per role
      await Promise.all((["admin", "operator", "viewer"] as const).map(async (role) => {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
        const page = await ctx.newPage(); let now = "login"; watch(page, () => `[${role}] ${now}`);
        await login(page, stack.url, role, stack.password);
        const all = await links(page);
        await Promise.all([0, 1, 2].map(async (k) => {
          const p = k ? await ctx.newPage() : page; let here = ""; if (k) watch(p, () => `[${role}] ${here}`);
          for (const href of all.filter((_, i) => i % 3 === k)) await pressAll(p, href, (x) => { here = x; now = x; });
        }));
        await ctx.close();
      }));
      if (stack.log.join("").includes("INTERNAL_ERROR")) problems.push("backend logged INTERNAL_ERROR");
    } finally { await stack.close(); }
  }));
  for (const r of runs) if (r.status === "rejected") problems.push(`crawl aborted: ${String(r.reason).slice(0, 300)}`);
} finally { await browser.close(); }
const unique = [...new Set(problems)];
console.log(JSON.stringify({ pages_checked: pagesSeen, buttons_pressed: buttonsPressed, problems: unique.length }));
for (const p of unique.slice(0, 60)) console.log("- " + p);
process.exit(unique.length ? 1 : 0);
