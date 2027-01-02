// Visits every menu entry and presses every button of the real website against the real backend.
// Layout: 6 viewports x VI/EN x light/dark. Buttons: desktop and phone, three roles. Both with the devices module off and on.
// Fails on JS errors, unexpected HTTP errors, wrong or error pages, horizontal overflow, cut-off text in controls,
// dialogs leaving the screen and buttons without an effect of their own.
// node tests/crawl.ts [--shots DIR] [--only layout|buttons]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { frontend, startStack } from "./harness.ts";

const { chromium } = createRequire(join(frontend, "package.json"))("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;
type Context = import("@playwright/test").BrowserContext;
const { values: a } = parseArgs({ options: { shots: { type: "string" }, only: { type: "string" } } });
if (a.shots) mkdirSync(a.shots, { recursive: true });
const words: string[] = []; // the app's own error messages, in both languages
for (const l of ["en", "vi"]) for (const [k, v] of Object.entries(((await import(join(frontend, `src/i18n/${l}.ts`))) as any)[l] as Record<string, string>)) if (k.startsWith("error.")) words.push(v);
if (words.length < 20) throw new Error("error messages not found");
const VIEWPORTS = [[375, 667], [390, 844], [768, 1024], [1366, 768], [1440, 900], [1920, 1080]] as const;
const problems = new Set<string>(), exempt = new Set<string>(), repeats = new Set<string>(); let pagesSeen = 0, pressed = 0;
const bad = (x: string) => problems.add(x);
const short = (href: string) => { const u = new URL(href); return (u.pathname + u.search + u.hash).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ":id"); };

async function signIn(ctx: Context, url: string, username: string, password: string) {
  const r = await ctx.request.post(url + "/api/v1/auth/login", { data: { username, password } });
  if (!r.ok()) throw new Error("login " + r.status());
}
function watch(page: Page, where: () => string) {
  page.on("pageerror", (e) => bad(`${where()}: JS error ${e.message.slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad(`${where()}: console ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (r.status() >= 400) bad(`${where()}: HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ":id")}`); });
}
const menu = (page: Page) => page.locator("nav a[href]").evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLAnchorElement).href))]);
/** The menu, plus the pages that are reached in another way. */
async function everywhere(page: Page, s: Awaited<ReturnType<typeof startStack>>, role: string) {
  const all = await menu(page), list = all.find((x) => /#\/devices$/.test(x)), at = (path: string) => `${s.url}/#${path}`;
  for (const p of ["/alerts", `/accounts/${s.accounts[0]}`, `/accounts/${s.accounts[31]}`, `/pages/${s.pages[0]}`, ...(role === "admin" ? ["/ai"] : []), ...(list ? [`/devices/${s.devices[2]!.id}`, ...(role === "viewer" ? [] : ["/enrollment-codes"])] : [])]) if (!all.includes(at(p))) all.push(at(p));
  return { all, list };
}
const open = async (page: Page, href: string) => {
  await page.goto("about:blank"); await page.goto(href); await page.locator("main h1").first().waitFor({ timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"], main .animate-pulse'), null, { timeout: 8000 }).catch(() => bad(`${short(href)}: still loading after 8 s`));
  await page.waitForTimeout(150);
};
/** Collect what changes: elements (as a path) touched by mutations, and requests. */
async function observe(page: Page, ms: number, act?: () => Promise<void>) {
  const reqs = new Map<string, number>(), add = (k: string) => reqs.set(k, (reqs.get(k) ?? 0) + 1), onReq = (r: any) => { if (!/\/stream$/.test(r.url())) add(r.method() + new URL(r.url()).pathname); }, onDl = () => add("download");
  page.on("request", onReq); page.on("download", onDl);
  await page.evaluate(() => {
    const path = (n: Node | null): string => { const p: string[] = []; for (let e = n instanceof Element ? n : n?.parentElement ?? null; e; e = e.parentElement) p.push(e.tagName + [...(e.parentElement?.children ?? [])].indexOf(e)); return p.join("<"); };
    const w = window as any; w.__seen = new Set<string>(); w.__mo?.disconnect();
    w.__mo = new MutationObserver((l) => { for (const m of l) w.__seen.add(m.type + (m.attributeName ?? "") + path(m.target)); });
    w.__mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const url = page.url(); await act?.(); await page.waitForTimeout(ms);
  const changes = new Set<string>(await page.evaluate(() => [...((window as any).__seen ?? ["navigated"])] as string[]));
  page.off("request", onReq); page.off("download", onDl);
  return { reqs, changes, moved: page.url() !== url };
}

async function checkLayout(page: Page, href: string, tag: string, titles: Map<string, string>) {
  await open(page, href); pagesSeen++;
  const got = new URL(page.url()), want = new URL(href);
  if (got.pathname + got.hash.split("?")[0] !== want.pathname + want.hash.split("?")[0]) bad(`${tag} ${short(href)} redirected to ${short(page.url())}`);
  const title = (await page.locator("main h1").first().innerText()).trim();
  const same = titles.get(title); if (!title) bad(`${tag} ${short(href)} has no title`); else if (same && same !== short(href)) bad(`${tag} ${short(href)} shows the same title as ${same}: ${title}`); titles.set(title, short(href));
  const text = await page.locator("main").innerText(), shown = words.find((w) => text.includes(w)); if (shown) bad(`${tag} ${short(href)} shows an error: ${shown}`);
  if (text.replace(title, "").trim().length < 40) bad(`${tag} ${short(href)} is almost empty`);
  const f = await page.evaluate(() => {
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden"; };
    const d = document.documentElement, small: string[] = [], cut: string[] = [], tiny: string[] = [];
    for (const e of document.querySelectorAll("button, a[href], select, input")) if (vis(e)) {
      const r = e.getBoundingClientRect(), n = (e.getAttribute("aria-label") || e.textContent || e.getAttribute("name") || e.tagName).trim().slice(0, 30);
      if (innerWidth < 500 && (e.tagName === "BUTTON" || e.tagName === "SELECT") && r.height < 39.5) small.push(`${n} ${Math.round(r.height)}px`);
      if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 1) cut.push(n);
      if (e instanceof HTMLSelectElement) { const c = document.createElement("canvas").getContext("2d")!, s = getComputedStyle(e); c.font = s.font; const w = c.measureText(e.selectedOptions[0]?.text ?? "").width + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight); if (w > r.width + 1) cut.push("select " + (e.selectedOptions[0]?.text ?? "")); }
    }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) { const p = t.parentElement!; if (t.textContent!.trim() && vis(p) && !p.closest("script,style,svg") && parseFloat(getComputedStyle(p).fontSize) < 11.5) tiny.push(t.textContent!.trim().slice(0, 25)); }
    return { over: d.scrollWidth - d.clientWidth, small: [...new Set(small)].slice(0, 4), cut: [...new Set(cut)].slice(0, 4), tiny: [...new Set(tiny)].slice(0, 3), alert: [...document.querySelectorAll('main [role="alert"]')].filter(vis).map((e) => e.textContent!.trim().slice(0, 80)), lang: d.lang, dark: d.classList.contains("dark") || d.dataset.theme === "dark" };
  });
  if (f.over > 0) bad(`${tag} ${short(href)} overflows by ${f.over}px`);
  if (f.small.length) bad(`${tag} ${short(href)} touch targets under 40px: ${f.small.join(", ")}`);
  if (f.cut.length) bad(`${tag} ${short(href)} cut-off labels: ${f.cut.join(", ")}`);
  if (f.tiny.length) bad(`${tag} ${short(href)} text under 12px: ${f.tiny.join(", ")}`);
  if (f.alert.length) bad(`${tag} ${short(href)} shows an error: ${f.alert[0]}`);
  return f;
}

async function pressAll(page: Page, href: string, tag: string, at: (x: string) => void, scope = "main button") {
  await open(page, href);
  const idle = await observe(page, 1500); if (idle.changes.size || idle.reqs.size) bad(`${tag} ${short(href)}: changes on its own although timers and live data are off: ${[...idle.reqs.keys(), ...idle.changes].slice(0, 2).join(" ").slice(0, 200)}`);
  const names = await page.locator(`${scope}:visible:enabled`).evaluateAll((b) => b.map((x) => (x.getAttribute("aria-label") || x.textContent || "").trim().slice(0, 60)));
  const total = new Map<string, number>(), nth = new Map<string, number>(); for (const n of names) total.set(n, (total.get(n) ?? 0) + 1);
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!, k = (nth.get(name) ?? 0) + 1, all = total.get(name)!; nth.set(name, k);
    if (all > 3 && k !== 1 && k !== Math.ceil(all / 2) && k !== all) { repeats.add(`${short(href)} "${name}" x${all}`); continue; } // one action per table row: first, middle, last
    at(`${tag} ${short(href)} "${name}"`);
    await open(page, href);
    const b = page.locator(`${scope}:visible:enabled`).nth(i);
    if (/^(sign out|đăng xuất)$/i.test(name)) continue; // ends the session; covered by the flows
    if (!name) bad(`${tag} ${short(href)}: button ${i} has no accessible name`);
    if (!(await b.count())) { bad(`${tag} ${short(href)}: button "${name}" vanished after reload`); continue; }
    const current = await b.evaluate((x) => x.getAttribute("aria-pressed") === "true" || x.getAttribute("aria-selected") === "true" || x.getAttribute("aria-checked") === "true");
    const press = async (target: typeof b) => { // true: effect, false: none, null: not clickable. Nothing else changes the page, so whatever follows the click is its effect.
      let clicked = true; const after = await observe(page, 300, async () => { try { await target.click({ timeout: 2000 }); } catch { clicked = false; } });
      return clicked ? after.moved || after.reqs.size > 0 || [...after.changes].some((x) => !/^attributes(class|style|data-)/.test(x)) || after.changes.size > 1 : null;
    };
    let r = await press(b);
    if (r === null) { bad(`${tag} ${short(href)}: button "${name}" cannot be clicked`); continue; }
    pressed++;
    if (r !== true && current) { // already selected: choose a neighbour, then it must react
      const other = b.locator("xpath=../button[not(@aria-pressed='true') and not(@aria-selected='true') and not(@aria-checked='true')]").first();
      if (await other.count()) { await b.evaluate((x) => x.setAttribute("data-crawl", "1")); await other.click(); await page.waitForTimeout(300); const t = page.locator('[data-crawl="1"]'); if (await t.count()) r = await press(t); } else exempt.add(`${short(href)} "${name}"`);
      if (r !== true && await other.count()) bad(`${tag} ${short(href)}: selected button "${name}" does not react after choosing another`);
    } else if (r !== true) bad(`${tag} ${short(href)}: button "${name}" has no effect`);
    const dialog = page.locator('[role="dialog"]:visible').first();
    if (await dialog.count()) {
      const box = await dialog.boundingBox(), v = page.viewportSize()!;
      if (box && (box.x < -1 || box.y < -1 || box.x + box.width > v.width + 1 || box.y + box.height > v.height + 1)) bad(`${tag} ${short(href)}: dialog from "${name}" leaves the screen`);
      const inner = await dialog.locator("button:visible:enabled").count();
      await page.keyboard.press("Escape"); await page.waitForTimeout(150);
      if (await page.locator('[role="dialog"]:visible').count()) bad(`${tag} ${short(href)}: Escape does not close the dialog from "${name}"`);
      // Press what is inside too. Writes are cut off, so that parallel browsers keep their data; the flows confirm the real result.
      if (k === 1) for (let j = 0; j < inner; j++) {
        await open(page, href); await b.click(); await dialog.waitFor({ timeout: 3000 }).catch(() => {});
        const x = dialog.locator("button:visible:enabled").nth(j); if (!(await x.count())) { bad(`${tag} ${short(href)}: dialog of "${name}" changed between openings`); break; }
        const label = ((await x.getAttribute("aria-label")) || (await x.innerText())).trim(); at(`${tag} ${short(href)} "${name}" > "${label}"`);
        const cut = (route: any) => route.request().method() === "GET" ? route.continue() : route.abort(); await page.route("**/api/**", cut);
        const invalid = await dialog.locator(":invalid").count(), got = await press(x); pressed++; await page.unroute("**/api/**", cut);
        // an empty required field: the browser itself shows the message and focuses the field
        if (got !== true && !(invalid && (await x.evaluate((e) => (e as HTMLButtonElement).type).catch(() => "")) === "submit")) bad(`${tag} ${short(href)}: dialog button "${name}" > "${label}" ${got === null ? "cannot be clicked" : "has no effect"}`);
      }
    }
  }
}

const browser = await chromium.launch();
try {
  const layout = a.only === "buttons" ? [] : [false, true].map(async (devices) => {
    const mod = devices ? "devices" : "core", stack = await startStack({ devices });
    try {
      const jobs: Promise<void>[] = [];
      for (const [n, [width, height]] of VIEWPORTS.entries()) jobs.push((async () => {
        const door = await browser.newContext(); await signIn(door, stack.url, `admin${n}`, stack.password); const storageState = await door.storageState(); await door.close(); // one login: they are rate limited
        for (const lang of ["vi", "en"]) for (const scheme of ["light", "dark"] as const) {
          const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, hasTouch: width < 800, storageState });
          await ctx.addInitScript((l) => { try { localStorage.setItem("fj_lang", l); } catch { /* about:blank */ } }, lang);
          const tag = `[${mod} ${width} ${lang} ${scheme}]`, page = await ctx.newPage(); let now = "start"; watch(page, () => `${tag} ${now}`);
          await page.goto(stack.url); await page.locator("nav a[href]").first().waitFor({ state: "attached" });
          const { all, list } = await everywhere(page, stack, "admin");
          if (devices !== !!list) bad(`${tag} device menu ${list ? "shown" : "missing"}`);
          if (all.length < 18) bad(`${tag} only ${all.length} menu links`);
          const titles = new Map<string, string>();
          for (const href of all) {
            now = short(href); const f = await checkLayout(page, href, tag, titles);
            if (!f.lang.startsWith(lang)) bad(`${tag} html lang is ${f.lang}`);
            if (f.dark !== (scheme === "dark")) bad(`${tag} theme does not follow the system`);
            if (a.shots) await page.screenshot({ path: join(a.shots, `${mod}-${width}-${lang}-${scheme}-${short(href).replace(/[^a-z]+/gi, "_")}.png`) });
          }
          await ctx.close();
        }
      })());
      for (const r of await Promise.allSettled(jobs)) if (r.status === "rejected") bad(`${mod} aborted: ${String(r.reason).slice(0, 300)}`);
      if (/INTERNAL_ERROR|Background task failed/.test(stack.log.join(""))) bad("backend logged an internal error");
    } finally { await stack.close(); }
  });
  // every combination has its own quiet backend, so no other browser can cause a change that looks like an effect
  const buttons = a.only === "layout" ? [] : [false, true].flatMap((devices) => (["admin", "operator", "viewer"] as const).flatMap((role) => ([[1440, 900], [390, 844]] as const).flatMap(([width, height]) => (role === "admin" ? [0, 1, 2, 3] : [0, 1]).map(async (part) => {
    const parts = role === "admin" ? 4 : 2, tag = `[${devices ? "devices" : "core"} ${role} ${width}]`, stack = await startStack({ devices, quiet: true });
    try {
      const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 800, permissions: ["clipboard-read", "clipboard-write"] });
      await ctx.addInitScript(() => { window.setInterval = (() => 0) as any; }); // no clocks, no polling
      await ctx.route("**/api/v1/stream", () => {}); // never answered: pushed data cannot pass for the effect of a click
      await signIn(ctx, stack.url, role, stack.password);
      const page = await ctx.newPage(); let here = tag; watch(page, () => here); await page.goto(stack.url); await page.locator("nav a[href]").first().waitFor({ state: "attached" });
      const { all, list } = await everywhere(page, stack, role); if (list) all.push(`${list}/${stack.devices[0]!.id}`);
      if (part === 0) await pressAll(page, all[0]!, tag, (x) => { here = x; }, "button:not(main *)");
      for (const href of all.filter((_, i) => i % parts === part)) await pressAll(page, href, tag, (x) => { here = x; });
      await ctx.close(); if (/INTERNAL_ERROR|Background task failed/.test(stack.log.join(""))) bad(`${tag} backend logged an internal error`);
    } finally { await stack.close(); }
  }))));
  const runs = await Promise.allSettled([...layout, ...buttons]);
  for (const r of runs) if (r.status === "rejected") bad(`stack failed: ${String(r.reason).slice(0, 300)}`);
} finally { await browser.close(); }
console.log(JSON.stringify({ pages_checked: pagesSeen, buttons_pressed: pressed, problems: problems.size, already_selected_without_effect: [...exempt], repeated_rows_sampled: [...repeats] }));
const groups = new Map<string, string[]>(); // the same problem in many combinations is one line
for (const p of problems) { const [, tag = "", text] = p.match(/^(\[[^\]]*\])?:?\s*(.*)$/s)!; groups.set(text!, [...(groups.get(text!) ?? []), tag]); }
for (const [text, tags] of [...groups].sort((x, y) => y[1].length - x[1].length)) console.log(`- ${text}  {${tags.length}x, first ${tags[0]}}`);
process.exit(problems.size ? 1 : process.exitCode ?? 0);
