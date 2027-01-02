// Business flows through the real website, each result confirmed through the API of the real backend.
// Independent flows run in parallel, each with its own account. The restart flow has its own server.
// node tests/flows.ts [--only NAME]
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { frontend, startStack } from "./harness.ts";

const { chromium } = createRequire(join(frontend, "package.json"))("@playwright/test") as typeof import("@playwright/test");
type Page = import("@playwright/test").Page;
type Stack = Awaited<ReturnType<typeof startStack>>;
const { values: a } = parseArgs({ options: { only: { type: "string" } } });
const until = async (what: string, f: () => Promise<unknown> | unknown, ms = 10_000) => {
  let last: unknown; for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { try { if (await f()) return; } catch (e) { last = e; } }
  throw new Error(`timed out: ${what}${last ? ` (${String(last).slice(0, 200)})` : ""}`);
};
const browser = await chromium.launch();

/** A browser of its own. JS errors and HTTP errors that the flow did not announce make it fail. */
async function visitor(s: Stack) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", acceptDownloads: true });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("fj_lang")) localStorage.setItem("fj_lang", "en"); } catch { /* about:blank */ } });
  const page = await ctx.newPage(), errors: string[] = [], allowed: RegExp[] = [/^401 GET .*\/auth\/me$/];
  page.on("pageerror", (e) => errors.push("JS " + e.message));
  page.on("response", (r) => { const x = `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`; if (r.status() >= 400) errors.push(x); });
  const login = async (user: string, password = s.password) => {
    await page.goto(s.url + "/#/login"); await page.locator("#login-username").fill(user); await page.locator("#login-password").fill(password); await page.locator('button[type="submit"]').click();
  };
  const go = async (path: string) => { await page.goto(`${s.url}/#${path}`); await page.locator("main h1").first().waitFor(); };
  const check = () => assert.deepEqual(errors.filter((e) => !allowed.some((r) => r.test(e))), []);
  return { ctx, page, login, go, allowed, check };
}
const live = (p: Page) => p.getByTestId("sse-status").filter({ hasText: /^\s*Live/ }).waitFor({ timeout: 15_000 });
const button = (p: Page | import("@playwright/test").Locator, name: RegExp) => p.getByRole("button", { name }).first();
const dialog = (p: Page) => p.getByRole("dialog");

type Flow = [name: string, on: "core" | "devices", run: (s: Stack) => Promise<void>];
const flows: Flow[] = [
  ["login, wrong password, intended page, logout", "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^401 POST .*\/auth\/login$/);
    await v.page.goto(s.url + "/#/settings"); await v.page.locator("#login-username").waitFor();
    await v.page.locator("#login-username").fill("viewer"); await v.page.locator("#login-password").fill("not-the-password"); await v.page.locator('button[type="submit"]').click();
    await v.page.getByRole("alert").waitFor();
    await v.page.locator("#login-password").fill(s.password); await v.page.locator('button[type="submit"]').click();
    await v.page.locator("#cfg-cpu-alert").waitFor(); assert.match(v.page.url(), /#\/settings/);
    await live(v.page); await button(v.page, /^Sign out$/).click(); await v.page.locator("#login-username").waitFor();
    assert.equal((await v.ctx.request.get(s.url + "/api/v1/auth/me")).status(), 401); v.check(); await v.ctx.close();
  }],
  ["sign-out without network says so and keeps the session", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page); await v.page.route("**/auth/logout", (r) => r.abort());
    await button(v.page, /^Sign out$/).click(); await v.page.getByText(/Unable to reach/).first().waitFor(); assert.equal((await v.ctx.request.get(s.url + "/api/v1/auth/me")).status(), 200); assert.ok(await v.page.locator("main h1").count());
    await v.page.unroute("**/auth/logout"); await button(v.page, /^Sign out$/).click(); await v.page.locator("#login-username").waitFor(); v.check(); await v.ctx.close();
  }],
  ["language and theme survive a reload", "core", async (s) => {
    const v = await visitor(s); await v.login("admin0"); await live(v.page);
    await v.page.getByRole("button", { name: "vi", exact: true }).first().click(); await v.page.getByRole("button", { name: /^Tối$/ }).first().click();
    const state = () => v.page.evaluate(() => [document.documentElement.lang, document.documentElement.dataset.theme]);
    assert.deepEqual(await state(), ["vi", "dark"]); await v.page.reload(); await v.page.locator("main h1").first().waitFor(); assert.deepEqual(await state(), ["vi", "dark"]);
    v.check(); await v.ctx.close();
  }],
  ["settings: save, conflict, read-only for viewer", "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^409 PATCH .*\/settings$/); await v.login("admin1"); await live(v.page); await v.go("/settings");
    const field = v.page.locator("#cfg-cpu-alert"), save = button(v.page, /^Save changes$/);
    await field.fill("91"); await save.click(); await until("setting saved", async () => (await s.admin("GET", "/settings")).cpu_alert_percent === 91);
    await v.page.reload(); await field.waitFor(); await until("field shows 91", async () => (await field.inputValue()) === "91");
    // Another admin saves first. Block this page from hearing about it, so that it submits the old version.
    await v.page.route("**/api/v1/settings", async (r) => r.request().method() === "GET" ? r.abort() : r.continue());
    const now = await s.admin("GET", "/settings"); await s.admin("PATCH", "/settings", { version: now.version, memory_alert_percent: 88 });
    await field.fill("70"); await v.page.unroute("**/api/v1/settings"); await save.click();
    await v.page.getByTestId("settings-conflict-banner").waitFor(); const after = await s.admin("GET", "/settings"); assert.equal(after.cpu_alert_percent, 91); assert.equal(after.memory_alert_percent, 88);
    v.check(); await v.ctx.close();
    const w = await visitor(s); await w.login("viewer"); await live(w.page); await w.go("/settings"); await w.page.getByTestId("settings-readonly-banner").waitFor(); assert.equal(await button(w.page, /^Save changes$/).count(), 0); w.check(); await w.ctx.close();
  }],
  ["users: create, duplicate, change role, disable, reset password", "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^409 POST .*\/users$/); await v.login("admin2"); await live(v.page); await v.go("/users");
    const find = async (n: string) => (await s.admin("GET", "/users?page_size=100")).items.find((u: any) => u.username === n);
    const create = async (n: string) => { await button(v.page, /^New user$/).click(); await v.page.locator("#new-user-username").fill(n); await v.page.locator("#new-user-password").fill("first-password-1"); await v.page.locator("#new-user-role").selectOption("viewer"); await dialog(v.page).locator('button[type="submit"]').click(); };
    await create("flow.user"); await until("user created", async () => (await find("flow.user"))?.role === "viewer"); await dialog(v.page).waitFor({ state: "detached" });
    await create("flow.user"); await dialog(v.page).getByText(/already taken/).waitFor(); await v.page.keyboard.press("Escape");
    const guest = await visitor(s); guest.allowed.push(/^401 /); await guest.login("flow.user", "first-password-1"); await live(guest.page);
    await v.page.getByRole("combobox", { name: /flow\.user/ }).first().selectOption("operator"); 
    await until("role changed", async () => { const c = dialog(v.page); if (await c.count()) await c.locator("button").last().click(); return (await find("flow.user")).role === "operator"; });
    await until("old session ended", async () => (await guest.ctx.request.get(s.url + "/api/v1/auth/me")).status() === 401);
    await guest.page.locator("#login-username").waitFor({ timeout: 15_000 });
    const row = v.page.locator("tr, li, [data-row]").filter({ hasText: "flow.user" }).first();
    await button(row, /^Reset password/).click(); await v.page.locator("#reset-user-pw").fill("second-password-2"); await dialog(v.page).locator('button[type="submit"]').click(); await dialog(v.page).waitFor({ state: "detached" });
    await guest.login("flow.user", "second-password-2"); await live(guest.page);
    await button(row, /^Disable/).click(); await dialog(v.page).getByRole("button", { name: /^(Disable|Confirm)/ }).click(); await until("user disabled", async () => (await find("flow.user")).disabled === true);
    v.check(); guest.check(); await guest.ctx.close(); await v.ctx.close();
  }],
  ["own password change", "core", async (s) => {
    await s.admin("POST", "/users", { username: "flow.pw", password: "first-password-1", role: "viewer" });
    const v = await visitor(s); v.allowed.push(/^(400|401|403|409|422) POST .*\/auth\/password$/); await v.login("flow.pw", "first-password-1"); await live(v.page);
    await button(v.page, /^Change password$/).click(); const set = async (cur: string) => { await v.page.locator("#pw-current").fill(cur); await v.page.locator("#pw-new").fill("second-password-2"); await v.page.locator("#pw-confirm").fill("second-password-2"); await dialog(v.page).locator('button[type="submit"]').click(); };
    await set("wrong-password-9"); await dialog(v.page).getByText(/current password is incorrect/i).waitFor(); await set("first-password-1"); await dialog(v.page).waitFor({ state: "detached" });
    const login = (password: string) => fetch(s.url + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "flow.pw", password }) }).then((r) => r.status);
    assert.equal(await login("first-password-1"), 401); assert.equal(await login("second-password-2"), 200); v.check(); await v.ctx.close();
  }],
  ["backup is created and listed", "core", async (s) => {
    const v = await visitor(s); await v.login("admin3"); await live(v.page); await v.go("/backups");
    const before = (await s.admin("GET", "/system/backups")).items.length;
    await button(v.page.locator("main"), /(create|new|back ?up now).*/i).click(); if (await dialog(v.page).count()) await dialog(v.page).locator("button").last().click();
    let items: any[] = []; await until("backup listed by the API", async () => (items = (await s.admin("GET", "/system/backups")).items).length === before + 1);
    await v.page.locator("main").getByText(items[0].name).filter({ visible: true }).first().waitFor(); assert.ok(items[0].size_bytes > 0); v.check(); await v.ctx.close();
  }],
  ["API document page lists real operations", "core", async (s) => {
    const v = await visitor(s); await v.login("viewer"); await live(v.page);
    const href = await v.page.locator("nav a[href]").evaluateAll((l) => l.map((e) => (e as HTMLAnchorElement).href).find((h) => /api/i.test(new URL(h).hash))); assert.ok(href, "no API menu entry");
    await v.page.goto(href); await v.page.locator("main").getByText("/auth/login").first().waitFor(); assert.equal(await v.page.locator("main").getByText("/device/heartbeat").count(), 0, "device operations shown with the module off"); v.check(); await v.ctx.close();
  }],
  ["roles: pages and menu", "core", async (s) => {
    for (const [role, shown] of [["viewer", false], ["operator", false], ["admin4", true]] as const) {
      const v = await visitor(s); v.allowed.push(/^403 GET /); await v.login(role); await live(v.page);
      for (const p of ["users", "backups"]) assert.equal((await v.page.locator(`nav a[href$="/${p}"]`).count()) > 0, shown, `${role} ${p} menu`);
      if (!shown) for (const p of ["users", "backups"]) {
        await v.go("/" + p); await v.page.waitForTimeout(300); const text = await v.page.locator("main").innerText();
        assert.ok(/Insufficient permissions/.test(text) || !v.page.url().endsWith("/" + p), `${role} opened ${p}`); assert.ok(!/flow\.|admin0|\.db\b/.test(text), `${role} sees data of ${p}`); assert.equal(await button(v.page.locator("main"), /^(New user|Create)/).count(), 0);
      }
      assert.equal(await v.page.locator('nav a[href$="/devices"]').count(), 0, "device menu with the module off"); v.check(); await v.ctx.close();
    }
  }],
  ["every menu entry opens by clicking, on desktop and phone", "core", async (s) => {
    const v = await visitor(s); await v.login("admin5"); await live(v.page); const hrefs = await v.page.locator("nav a[href]").evaluateAll((l) => [...new Set(l.map((e) => e.getAttribute("href")!))]); assert.ok(hrefs.length >= 8);
    for (const phone of [false, true]) { if (phone) await v.page.setViewportSize({ width: 390, height: 844 }); const seen = new Set<string>();
      for (const h of hrefs) { if (phone) await button(v.page, /^Open navigation menu$/).click(); await v.page.locator(`nav a[href="${h}"]:visible`).first().click(); await until(h, () => v.page.url().endsWith(h)); await v.page.waitForTimeout(150); seen.add(await v.page.locator("main h1").first().innerText()); if (phone) assert.equal(await v.page.locator(`nav a[href="${h}"]:visible`).count(), 0, "drawer stays open"); }
      assert.equal(seen.size, hrefs.length, "pages share a title: " + [...seen].join(", ")); }
    v.check(); await v.ctx.close();
  }],
  ["pages show the server's real numbers", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page); const main = v.page.locator("main");
    const near = async (path: string) => { await v.go(path); await until(`${path} shows disk, memory and CPU`, async () => {
      const all = await s.admin("GET", "/system/metrics?range=1h"), m = all.current, cpus: number[] = [m, ...all.items.slice(-5)].map((x: any) => x.cpu_percent), text = (await main.innerText()).replace(/,/g, "."), n = [...text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((x) => +x[1]!);
      return [(100 * m.disk_used_gb) / m.disk_total_gb, (100 * m.mem_used_mb) / m.mem_total_mb].every((x) => n.some((y) => Math.abs(x - y) < 1.5)) && cpus.some((x) => n.some((y) => Math.abs(x - y) <= 0.6)); }); };
    await near("/system");
    // each value under its own label: known, clearly different values, with the stream blocked so that they stay
    await v.page.route("**/api/v1/stream", (r) => r.abort());
    const fake = (m: any) => m && { ...m, cpu_percent: 12, mem_used_mb: 6400, mem_total_mb: 10000, disk_used_gb: 38, disk_total_gb: 100 };
    await v.page.route(/\/api\/v1\/(overview|system\/metrics)/, async (r) => { const res = await r.fetch(), j = await res.json(); if (j.metrics) j.metrics = fake(j.metrics); if (j.current) { j.current = fake(j.current); j.items = j.items.map(fake); } await r.fulfill({ response: res, json: j }); });
    for (const path of ["/system"]) { await v.page.goto("about:blank"); await v.go(path); await until(`${path} labels`, async () => {
      const got = await main.evaluate((root) => Object.fromEntries(([["cpu", /^(host )?CPU/i], ["memory", /^(host )?(memory|RAM)/i], ["disk", /^(host )?disk/i]] as const).map(([k, re]) => {
        const label = [...root.querySelectorAll("*")].find((e) => !e.closest("svg") && [...e.childNodes].some((n) => n.nodeType === 3 && re.test(n.textContent!.trim()))); let box: Element | null | undefined = label;
        while (box && !/\d\s?%/.test((box as HTMLElement).innerText)) box = box.parentElement; return [k, box ? parseFloat((box as HTMLElement).innerText.match(/(\d+(?:[.,]\d+)?)\s?%/)![1]!.replace(",", ".")) : null]; })));
      if (got.cpu === 12 && got.memory === 64 && got.disk === 38) return true; throw new Error(JSON.stringify(got)); }); }
    const count = async () => (await s.admin("GET", "/activity?page_size=1&category=operations")).total as number; await v.go("/activity");
    await until("activity total", async () => { const low = await count(), shown = (await main.innerText()).match(/\d+\s*[–-]\s*\d+ of ([\d.,]+)/), high = await count(); return shown && +shown[1]!.replace(/\D/g, "") >= low && +shown[1]!.replace(/\D/g, "") <= high; });
    await v.go("/settings"); await until("retention", async () => (await v.page.locator("#cfg-retention").inputValue()) === "90"); v.check(); await v.ctx.close();
  }],
  ["device: approve, live update, edit, revoke", "devices", async (s) => {
    const v = await visitor(s), d = s.devices[0]!; await v.login("admin0"); await live(v.page); await v.go(`/devices/${d.id}`);
    const get = () => s.admin("GET", `/devices/${d.id}`), confirm = (n: RegExp) => dialog(v.page).getByRole("button", { name: n }).last().click();
    await button(v.page, /^Approve device$/).click(); await confirm(/^(Approve|Confirm)/); await until("approved", async () => (await get()).approval === "APPROVED");
    // the page may not ask for the device again: the new value can only come through the stream
    await v.page.waitForTimeout(500); const own = (u: URL) => u.pathname === `/api/v1/devices/${d.id}` || /\/heartbeats$/.test(u.pathname); await v.page.route(own, (r) => r.request().method() === "GET" ? r.abort() : r.continue());
    await s.beat(d, 0.37); await v.page.locator("main").getByText(/\b37\s?%/).first().waitFor({ timeout: 5000 }); 
    const visible: number[] = []; for (let i = 0; i < 20; i++) { const b = i % 2 ? 0.41 : 0.63, t = performance.now(); await s.beat(d, b); await v.page.waitForFunction((x) => new RegExp(`\\b${x}\\s?%`).test(document.querySelector("main")!.innerText), Math.round(b * 100), { polling: "raf", timeout: 5000 }); visible.push(performance.now() - t); }
    visible.sort((x, y) => x - y); console.log(`     heartbeat to visible text: p50 ${Math.round(visible[9]!)} ms, p95 ${Math.round(visible[18]!)} ms, 20 samples`); assert.ok(visible[18]! <= 2000);
    await v.page.unroute(own);
    if (!(await v.page.locator("#dev-edit-name").isVisible())) await button(v.page, /^Edit/).click();
    await v.page.locator("#dev-edit-name").fill("Renamed <b>phone</b>"); await button(v.page, /^Save changes$/).click(); await until("renamed", async () => (await get()).name === "Renamed <b>phone</b>"); assert.equal(await v.page.locator("main b").filter({ hasText: /^phone$/ }).count(), 0, "name rendered as HTML");
    await button(v.page, /^Revoke access$/).click(); await confirm(/^(Revoke|Confirm)/); await until("revoked", async () => (await get()).approval === "REVOKED"); assert.equal((await s.beat(d)).status, 401); v.check(); await v.ctx.close();
  }],
  ["devices: search, CSV export, one-time code", "devices", async (s) => {
    const v = await visitor(s); await v.login("admin1"); await live(v.page); await v.go("/devices");
    const shown = () => v.page.locator('main a[href*="/devices/"]').evaluateAll((l) => [...new Set(l.map((e) => e.getAttribute("href")!.split("/").pop()!))].sort().join());
    const size = (await shown()).split(",").length, api = async (n: number) => (await s.admin("GET", `/devices?page=${n}&page_size=${size}`)).items.map((x: any) => x.id).sort().join();
    assert.ok(size >= 10 && size < 30, `page shows ${size} devices`);
    await until("page 1 records", async () => (await shown()) === (await api(1))); await button(v.page.locator("main"), /^Next/).click(); await until("page 2 records", async () => (await shown()) === (await api(2)));
    await button(v.page.locator("main"), /^Previous/).click(); await until("page 1 again", async () => (await shown()) === (await api(1)));
    await v.page.getByRole("searchbox").or(v.page.getByRole("textbox", { name: /^Search/ })).first().fill("Máy thử 07"); await until("one result", async () => (await v.page.locator("main").getByText(/Máy thử \d\d/).count()) >= 1 && (await v.page.locator("main").getByText(/Máy thử (?!07)\d\d/).count()) === 0);
    const [file] = await Promise.all([v.page.waitForEvent("download"), button(v.page, /^Export CSV$/).click()]); assert.match(file.suggestedFilename(), /\.csv$/);
    const lines = readFileSync(await file.path(), "utf8").replace(/^\ufeff/, "").trim().split(/\r?\n/); assert.equal(lines.length, 2, "header and the one filtered device"); assert.ok(lines[1]!.includes("Máy thử 07") && lines[1]!.includes("iPhone15,2"), lines[1]);
    await v.go("/enrollment-codes"); if (!(await v.page.locator("#enroll-label").isVisible())) await button(v.page, /code/i).click();
    await v.page.locator("#enroll-label").fill("flow"); await button(v.page, /^Generate code$/).click(); const code = (await v.page.getByTestId("revealed-enrollment-code").innerText()).trim(); 
    const enroll = () => fetch(s.api + "/device/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, install_id: randomUUID(), name: "Flow phone", model: "iPhone15,2", os_version: "18.1", app_version: "1.2.0", app_build: "12" }) }).then((r) => r.status);
    assert.equal(await enroll(), 201, "shown code does not enroll"); assert.ok((await enroll()) >= 400, "code worked twice");
    await v.page.reload(); await v.page.locator("main h1").first().waitFor(); await v.page.waitForTimeout(500); assert.ok(!(await v.page.content()).includes(code), "code visible after reload"); v.check(); await v.ctx.close();
  }],
  ["live: alerts and settings follow the server under a filter", "restart2" as "core", async (s) => {
    const v = await visitor(s), w = await visitor(s); await v.login("admin0"); await live(v.page); await v.go("/alerts?state=OPEN"); await w.login("viewer"); await live(w.page); await w.go("/settings");
    const acks = button(v.page.locator("main"), /^Acknowledge$/); assert.equal(await acks.count(), 0);
    await s.admin("PATCH", "/settings", { version: (await s.admin("GET", "/settings")).version, memory_alert_percent: 10 });
    await until("viewer sees the new threshold", async () => (await w.page.locator("#cfg-mem-alert").inputValue()) === "10");
    await acks.waitFor({ timeout: 15_000 });
    const count = (p: typeof v.page) => p.getByTestId("nav-alerts-count").first().innerText(); for (const p of [v.page, w.page]) { await until("number in the menu", async () => (await count(p)) === "1"); await p.getByTestId("alert-toast").waitFor({ timeout: 2000 }); }
    await v.page.getByTestId("toast-action-link").click(); await v.page.locator('[data-highlighted="true"]').waitFor(); await acks.click(); for (const p of [v.page, w.page]) await until("no number once it is acknowledged", async () => (await p.getByTestId("nav-alerts-count").count()) === 0);
    await until("acknowledged alert leaves the OPEN list", async () => (await acks.count()) === 0);
    assert.equal((await s.admin("GET", "/alerts?state=ACKED")).total, 1);
    // results of the previous filter cannot be used while the next ones load, not even with the keyboard
    await s.admin("PATCH", "/settings", { version: (await s.admin("GET", "/settings")).version, disk_alert_percent: 10 }); await v.go("/alerts?state=OPEN"); await acks.waitFor({ timeout: 15_000 });
    const acked = (u: URL) => u.pathname === "/api/v1/alerts" && u.searchParams.get("state") === "ACKED"; await v.page.route(acked, async (r) => { await new Promise((x) => setTimeout(x, 1000)); await r.continue(); });
    await v.page.getByRole("combobox", { name: /^State/ }).selectOption("ACKED"); await acks.focus(); await v.page.keyboard.press("Enter"); await v.page.waitForTimeout(1300); assert.equal((await s.admin("GET", "/alerts?state=ACKED")).total, 1); await v.page.unroute(acked);
    // fields are locked while a save is on its way
    await v.go("/settings"); await v.page.route("**/api/v1/settings", async (r) => { if (r.request().method() === "PATCH") await new Promise((x) => setTimeout(x, 800)); await r.continue(); });
    await v.page.locator("#cfg-retention").fill("91"); await button(v.page, /^Save changes$/).click(); await until("fields locked", () => v.page.locator("#cfg-mem-alert").isDisabled(), 600); await until("saved and unlocked", () => v.page.locator("#cfg-mem-alert").isEnabled()); assert.equal(await v.page.locator("#cfg-retention").inputValue(), "91"); await v.page.unroute("**/api/v1/settings");
    // unsaved edits survive someone else's change; Refresh replaces them
    await v.go("/settings"); const cpu = v.page.locator("#cfg-cpu-alert"); await cpu.fill("66"); await s.admin("PATCH", "/settings", { version: (await s.admin("GET", "/settings")).version, cpu_alert_percent: 95 });
    await v.page.waitForTimeout(1500); assert.equal(await cpu.inputValue(), "66"); await button(v.page.locator("main"), /^Refresh$/).click(); await until("server value", async () => (await cpu.inputValue()) === "95");
    await cpu.fill("66"); await s.admin("PATCH", "/settings", { version: (await s.admin("GET", "/settings")).version, cpu_alert_percent: 93 }); await v.page.waitForTimeout(1000); await cpu.fill("95"); await until("newest value once nothing is unsaved", async () => (await cpu.inputValue()) === "93");
    // a failed refresh is reported and does not cost later edits
    v.allowed.push(/^503 GET .*\/settings$/); await v.page.route("**/api/v1/settings", (r) => r.request().method() === "GET" ? r.fulfill({ status: 503, json: { error: { code: "SERVICE_UNAVAILABLE", message: "x", request_id: "r" } } }) : r.continue());
    await button(v.page.locator("main"), /^Refresh$/).click(); await v.page.getByRole("alert").first().waitFor(); await cpu.fill("71"); await v.page.unroute("**/api/v1/settings");
    await s.admin("PATCH", "/settings", { version: (await s.admin("GET", "/settings")).version, disk_alert_percent: 77 }); await v.page.waitForTimeout(1200); assert.equal(await cpu.inputValue(), "71"); assert.equal(await v.page.locator("main").getByRole("alert").count(), 0);
    v.check(); w.check(); await v.ctx.close(); await w.ctx.close();
  }],
  ["live: first connection refused, page still catches up", "restart2" as "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^429 GET .*stream$/); await v.page.route("**/api/v1/stream", (r) => r.abort()); await v.login("admin1"); await v.go("/users");
    await v.page.waitForTimeout(500); await s.admin("POST", "/users", { username: "while.closed", password: "first-password-1", role: "viewer" }); await v.page.unroute("**/api/v1/stream"); await live(v.page);
    await v.page.locator("main").getByText("while.closed").first().waitFor({ timeout: 3000 });
    await button(v.page, /^New user$/).click(); await v.page.locator("#new-user-password").fill("typed-secret-1"); await button(dialog(v.page), /^Cancel$/).click(); await button(v.page, /^New user$/).click(); assert.equal(await v.page.locator("#new-user-password").inputValue(), ""); v.check(); await v.ctx.close();
  }],
  ["live: device and activity lists follow their filters, late answers are dropped", "devices2" as "devices", async (s) => {
    const v = await visitor(s), d = s.devices[0]!, main = v.page.locator("main"); await v.login("admin0"); await live(v.page);
    const ids = () => main.locator('a[href*="/devices/"]').evaluateAll((l) => l.map((e) => e.getAttribute("href")!.split("/").pop())), shownTotal = async () => +(await main.innerText()).match(/\d+\s*[–-]\s*\d+ of (\d+)/)![1]!;
    await v.go("/devices?status=ONLINE"); await until("list", async () => (await ids()).length > 5); const before = await shownTotal(); assert.ok(!(await ids()).includes(d.id));
    await s.admin("POST", `/devices/${d.id}/approve`); await s.beat(d, 0.5); await until("new ONLINE device appears", async () => (await ids()).includes(d.id) || (await shownTotal()) === before + 1);
    await s.admin("POST", `/devices/${d.id}/revoke`); await until("and leaves when revoked", async () => (await shownTotal()) === (await s.admin("GET", "/devices?status=ONLINE")).total && !(await ids()).includes(d.id));
    // another filter fails: the previous rows are gone, not shown as if they matched. A page that no longer exists leads to the last one.
    v.allowed.push(/^503 GET .*\/devices$/); const offline = (u: URL) => u.pathname === "/api/v1/devices" && u.searchParams.get("status") === "OFFLINE"; await v.page.route(offline, (r) => r.fulfill({ status: 503, json: { error: { code: "SERVICE_UNAVAILABLE", message: "x", request_id: "r" } } }));
    await main.getByRole("combobox", { name: /^Status/ }).selectOption("OFFLINE"); await v.page.getByRole("alert").first().waitFor(); assert.equal(await main.locator('a[href*="/devices/"]').filter({ visible: true }).count(), 0); await v.page.unroute(offline); await button(main, /^Retry$/).click(); const want = (await s.admin("GET", "/devices?status=OFFLINE&page_size=25")).items.map((x: any) => x.id).sort().join(); assert.ok(want); await until("exactly the OFFLINE devices", async () => [...new Set(await ids())].sort().join() === want);
    await v.go("/devices?page=9"); await until("last page", async () => /page=2/.test(v.page.url()) && (await ids()).length > 0);
    const old = new Date(Date.now() - 86_400_000).toISOString(); await v.go(`/activity?to=${encodeURIComponent(old)}`); await v.page.waitForTimeout(300); const n = (await s.admin("GET", `/activity?to=${encodeURIComponent(old)}`)).total;
    await s.admin("POST", `/devices/${s.devices[5]!.id}/approve`); await v.page.waitForTimeout(1800); assert.equal(n, 0); assert.equal(await main.getByText("device.approved").filter({ visible: true }).count(), 0, "today's event in yesterday's list");
    // A answers after B: B stays
    const [a1, b1] = [s.devices[1]!, s.devices[2]!]; await v.page.route(`**/api/v1/devices/${a1.id}`, async (r) => { await new Promise((x) => setTimeout(x, 1200)); await r.continue().catch(() => {}); });
    await v.page.evaluate((h) => { location.hash = h; }, `/devices/${a1.id}`); await v.page.waitForTimeout(100); await v.page.evaluate((h) => { location.hash = h; }, `/devices/${b1.id}`);
    const nameB = (await s.admin("GET", `/devices/${b1.id}`)).name; await main.locator("h1").filter({ hasText: nameB }).waitFor(); await v.page.waitForTimeout(1600); assert.ok((await main.locator("h1").innerText()).includes(nameB));
    // a code that is used elsewhere stops being shown as active
    await v.go("/enrollment-codes"); const { code } = await s.admin("POST", "/enrollment-codes", { label: "watched code" }); const row = main.locator("tr").filter({ hasText: "watched code" }); await row.getByText("Active", { exact: true }).waitFor();
    await fetch(s.api + "/device/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, install_id: randomUUID(), name: "Other client", model: "iPhone15,2", os_version: "18.1", app_version: "1.2.0", app_build: "12" }) }); await row.getByText("Used", { exact: true }).waitFor({ timeout: 5000 });
    v.check(); await v.ctx.close();
  }],
  ["eight tabs share one live stream, which outlives the tab that owns it", "restart2" as "core", async (s) => {
    const v = await visitor(s); await v.login("admin2"); await live(v.page); let opened = 0; v.ctx.on("request", (r) => { if (r.url().endsWith("/api/v1/stream")) opened++; });
    const open = async () => { const p = await v.ctx.newPage(); await p.goto(s.url + "/#/users"); await live(p); return p; };
    const tabs = await Promise.all(Array.from({ length: 7 }, open)); assert.equal(opened, 0, "another tab opened a stream of its own");
    const arrives = async (name: string, pages: Page[]) => { await s.admin("POST", "/users", { username: name, password: "first-password-1", role: "viewer" }); const t = Date.now(); await Promise.all(pages.map((p) => p.locator("main").getByText(name, { exact: true }).first().waitFor({ timeout: 5000 }))); return Date.now() - t; };
    await v.page.goto(s.url + "/#/users"); await live(v.page); console.log(`     new user visible in all 8 tabs after ${await arrives("tab.first", [v.page, ...tabs])} ms`);
    opened = 0; await v.page.close(); await until("another tab takes over", () => opened === 1); await Promise.all(tabs.map(live)); await arrives("tab.second", tabs); assert.equal(opened, 1);
    // signing out in one place ends every tab
    const csrf = (await (await v.ctx.request.get(s.url + "/api/v1/auth/me")).json()).csrf_token; await v.ctx.request.post(s.url + "/api/v1/auth/logout", { headers: { "x-csrf-token": csrf } });
    await Promise.all(tabs.map((p) => p.locator("#login-username").waitFor({ timeout: 10_000 }))); await v.ctx.close();
  }],
  ["live: a suspended tab loses the stream to a visible one", "restart2" as "core", async (s) => {
    const v = await visitor(s); await v.login("admin3"); await live(v.page); await v.go("/users"); const other = await v.ctx.newPage(); await other.goto(s.url + "/#/users"); await live(other);
    const cdp = await v.ctx.newCDPSession(v.page); await cdp.send("Debugger.enable"); await cdp.send("Debugger.pause"); // runs no more code but keeps its lock, like a tab on a locked phone
    const taken = other.waitForRequest((r) => r.url().endsWith("/api/v1/stream"), { timeout: 10_000 }); await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await taken; await live(other);
    await s.admin("POST", "/users", { username: "while.frozen", password: "first-password-1", role: "viewer" }); await other.locator("main").getByText("while.frozen", { exact: true }).first().waitFor({ timeout: 5000 });
    await cdp.send("Debugger.resume"); await cdp.send("Debugger.disable"); await live(v.page); await v.page.locator("main").getByText("while.frozen", { exact: true }).first().waitFor({ timeout: 10_000 }); v.check(); await v.ctx.close();
  }],
  ["another user signs in elsewhere in the browser: an old tab gets none of their events", "restart2" as "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^403 GET .*\/stream$/); await v.login("viewer"); await live(v.page); const old = await v.ctx.newPage(); await old.goto(s.url + "/#/overview"); await live(old);
    const cdp = await v.ctx.newCDPSession(old); await cdp.send("Debugger.enable"); await cdp.send("Debugger.pause"); // sleeps through the change
    await button(v.page, /^Sign out$/).click(); await v.login("admin5"); await live(v.page);
    const statuses: number[] = []; old.on("response", (r) => { if (r.url().endsWith("/api/v1/stream")) statuses.push(r.status()); }); await cdp.send("Debugger.resume"); await cdp.send("Debugger.disable");
    await until("the old tab follows the new session", async () => (await old.locator("body").innerText()).includes("admin5")); await live(old); assert.ok(statuses.slice(0, -1).every((x) => x === 403 || x === 401) , statuses.join()); await v.ctx.close();
  }],
  ["users and enrollment codes: pages come from the server", "devices2" as "devices", async (s) => {
    const v = await visitor(s), main = v.page.locator("main"); await v.login("admin4"); await live(v.page); const asked: string[] = []; v.page.on("request", (r) => { const u = new URL(r.url()); if (/\/(users|enrollment-codes)$/.test(u.pathname) && r.method() === "GET") asked.push(u.search); });
    const have = (await s.admin("GET", "/users")).total; for (let i = have; i < 50; i++) await s.admin("POST", "/users", { username: `page.user${i}`, password: "first-password-1", role: "viewer" });
    const rows = () => main.locator("tbody tr").filter({ visible: true }).count(), names = () => main.locator("tbody tr td:first-child").allInnerTexts(), next = () => button(main, /^Next/).click();
    await v.go("/users"); await until("25 rows", async () => (await rows()) === 25); const one = await names(); await next(); await until("other rows", async () => (await rows()) === 25 && (await names())[0] !== one[0]); assert.equal((await names()).filter((n) => one.includes(n)).length, 0);
    // while page 1 loads, the rows of page 2 cannot be changed, not even with the keyboard
    await v.page.route("**/api/v1/users?page=1&**", async (r) => { await new Promise((x) => setTimeout(x, 800)); await r.continue(); }); await button(main, /^Previous/).click(); await until("old rows are disabled", () => main.locator("tbody select").first().isDisabled(), 700); assert.notEqual((await names())[0], one[0]); await until("page 1", async () => (await names())[0] === one[0]); assert.ok(await main.locator("tbody select").first().isEnabled()); await v.page.unroute("**/api/v1/users?page=1&**"); await next(); await until("page 2", async () => (await names())[0] !== one[0]);
    // another admin adds one first; the new user is still shown, on page 1
    await s.admin("POST", "/users", { username: "page.other", password: "first-password-1", role: "viewer" });
    await button(v.page, /^New user$/).click(); await v.page.locator("#new-user-username").fill("page.last"); await v.page.locator("#new-user-password").fill("first-password-1"); await dialog(v.page).locator('button[type="submit"]').click(); await until("new user first", async () => (await names())[0]!.includes("page.last") && (await rows()) === 25);
    await v.go("/enrollment-codes"); await until("25 codes", async () => (await rows()) === 25); const before = (await names())[0]; await next(); await until("the rest", async () => (await names())[0] !== before && (await rows()) === Math.min(25, (await s.admin("GET", "/enrollment-codes")).total - 25));
    await v.page.locator("#enroll-label").fill("made on page two"); await main.locator('form button[type="submit"]').click(); await until("back on page 1", async () => (await names()).includes("made on page two") && (await rows()) === 25);
    assert.ok(asked.length && asked.every((q) => /page=\d+&page_size=25/.test(q)), asked.join()); v.check(); await v.ctx.close();
  }],
  ["accounts: create, search, edit, detail, export", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page); await v.go("/accounts");
    const main = v.page.locator("main");
    await until("accounts loaded", async () => (await main.locator("tbody tr").count()) >= 10);
    // search filters by name
    const search = v.page.getByRole("searchbox").or(v.page.getByRole("textbox", { name: /search/i })).first();
    await search.fill("tài khoản 05"); await until("search filters", async () => (await main.locator("tbody tr").count()) >= 1 && (await main.locator("tbody tr").count()) <= 5);
    await search.fill(""); await until("search cleared", async () => (await main.locator("tbody tr").count()) >= 10);
    // create new account via dialog
    await v.page.locator('[data-testid="create-account-btn"]').click();
    await v.page.locator("#acc-form-uid").fill("999888777666555");
    await v.page.locator("#acc-form-name").fill("Flow Test Account");
    await dialog(v.page).locator('button[type="submit"]').click();
    await until("account created", async () => (await s.admin("GET", "/accounts?q=Flow+Test")).items?.some((a: any) => a.name === "Flow Test Account"));
    // navigate to detail
    await main.getByText("Flow Test Account").first().click();
    await main.locator("h1, h2").filter({ hasText: /Flow Test Account/ }).waitFor({ timeout: 5000 });
    // edit the note in the detail dialog
    await button(v.page, /Edit/).click(); await v.page.locator("#acc-detail-note").fill("Updated by flow test");
    await dialog(v.page).locator('button[type="submit"]').click();
    await until("note saved", async () => (await s.admin("GET", "/accounts?q=Flow+Test")).items?.some((a: any) => a.note === "Updated by flow test"));
    // go back and export CSV
    await v.go("/accounts"); await until("accounts loaded", async () => (await main.locator("tbody tr").count()) >= 10);
    const [file] = await Promise.all([v.page.waitForEvent("download"), button(v.page, /^Export CSV$/).click()]);
    assert.match(file.suggestedFilename(), /\.csv$/);
    const lines = readFileSync(await file.path(), "utf8").replace(/^\ufeff/, "").trim().split(/\r?\n/);
    assert.ok(lines.length >= 10, "CSV header + rows"); assert.ok(lines[0]!.toLowerCase().includes("uid") || lines[0]!.toLowerCase().includes("name"));
    v.check(); await v.ctx.close();
  }],
  ["pages: create, search, detail", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page); await v.go("/pages");
    const main = v.page.locator("main");
    await until("pages loaded", async () => (await main.locator("tbody tr").count()) >= 10);
    const search = v.page.getByRole("searchbox").or(v.page.getByRole("textbox", { name: /search/i })).first();
    await search.fill("Page 03"); await until("search filters", async () => (await main.locator("tbody tr").count()) >= 1 && (await main.locator("tbody tr").count()) <= 5);
    await search.fill("");
    // create
    await button(main, /^(New|Add|Create)/).click();
    await v.page.locator("#page-form-uid").fill("888777666555444");
    await v.page.locator("#page-form-name").fill("Flow Test Page");
    await dialog(v.page).locator('button[type="submit"]').click();
    await until("page created", async () => (await s.admin("GET", "/pages?q=Flow+Test+Page")).items?.some((p: any) => p.name === "Flow Test Page"));
    // navigate to detail
    await main.getByText("Flow Test Page").first().click();
    await main.locator("h1, h2").filter({ hasText: /Flow Test Page/ }).waitFor({ timeout: 5000 });
    v.check(); await v.ctx.close();
  }],
  ["accounts: import wizard has format tabs", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page); await v.go("/accounts");
    await button(v.page.locator("main"), /^Import/).click(); await dialog(v.page).waitFor({ timeout: 5000 });
    for (const fmt of ["csv", "txt", "json"]) assert.ok(await dialog(v.page).getByText(fmt, { exact: true }).count() > 0, `${fmt} tab missing`);
    await v.page.keyboard.press("Escape"); v.check(); await v.ctx.close();
  }],
  ["integrations: unconfigured state shows missing vars, connect disabled", "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^409 /); await v.login("admin0"); await live(v.page); await v.go("/integrations");
    const main = v.page.locator("main");
    // backend returns configured: false because no META_APP_ID etc
    const api = await s.admin("GET", "/integrations"); assert.equal(api.configured, false); assert.ok(api.missing.length > 0);
    // UI should show setup panel with missing vars
    await v.page.locator('[data-testid="integrations-setup-panel"]').waitFor({ timeout: 5000 });
    for (const env of api.missing as string[]) await main.getByText(env).first().waitFor({ timeout: 2000 });
    // connect button should be absent or disabled since OAuth is not configured
    const connectBtn = main.getByRole("button", { name: /connect/i });
    assert.ok((await connectBtn.count()) === 0 || !(await connectBtn.first().isEnabled()), "connect enabled without credentials");
    // other pages still work (OAuth doesn't block data management)
    await v.go("/accounts"); await until("accounts work", async () => (await main.locator("tbody tr").count()) >= 1);
    await v.go("/pages"); await until("pages work", async () => (await main.locator("tbody tr").count()) >= 1);
    v.check(); await v.ctx.close();
  }],
  ["sync status and history pages load correctly", "core", async (s) => {
    const v = await visitor(s); await v.login("operator"); await live(v.page);
    // sync status page
    await v.go("/sync"); const main = v.page.locator("main");
    await main.locator("h1").filter({ hasText: /sync/i }).waitFor({ timeout: 5000 });
    // verify API returns data
    const status = await s.admin("GET", "/sync/status"); assert.ok(typeof status.accounts === "object" && typeof status.accounts.total === "number"); assert.ok(typeof status.pages === "object" && typeof status.pages.total === "number");
    // stats page
    await v.go("/stats"); await main.locator("h1").waitFor({ timeout: 5000 });
    // permissions page
    await v.go("/permissions"); await main.locator("h1").waitFor({ timeout: 5000 });
    const perms = await s.admin("GET", "/permissions"); assert.ok(Array.isArray(perms.items) && perms.items.length >= 10);
    v.check(); await v.ctx.close();
  }],
  ["server restart: page reconnects and catches up", "restart" as "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^50\d /); await v.login("admin0"); await live(v.page); await v.go("/audit");
    const add = async (n: string) => { const u = await s.admin("POST", "/users", { username: n, password: "first-password-1", role: "viewer" }); return v.page.locator("main").locator("tr, li, [data-row]").filter({ hasText: new RegExp(`${n.replace(".", "\\.")}|${u.id.slice(0, 8)}`) }).first(); };
    await v.page.route("**/api/v1/stream", (r) => r.abort()); // keeps the browser away until the missed record exists
    await s.stop("SIGKILL"); await v.page.getByTestId("sse-status").filter({ hasNotText: /^\s*Live/ }).waitFor({ timeout: 10_000 });
    await s.start(); const missed = await add("missed.record"); await v.page.waitForTimeout(300); await v.page.unroute("**/api/v1/stream"); await live(v.page); await missed.waitFor({ timeout: 10_000 });
    await (await add("after.restart")).waitFor({ timeout: 10_000 }); v.check(); await v.ctx.close();
  }],
];

let failed = 0, ran = 0;
try {
  await Promise.all(["core", "devices", "devices2", "restart", "restart2"].map(async (kind) => {
    const mine = flows.filter(([n, on]) => on === kind && (!a.only || n.includes(a.only))); if (!mine.length) return;
    const s = await startStack({ devices: kind.startsWith("devices") });
    try { await Promise.all(mine.map(async ([name, , run]) => { const t = Date.now(); ran++; try { await run(s); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e).slice(0, 500)}`); } })); }
    finally { await s.close(); }
  }));
} finally { await browser.close(); }
console.log(`${ran - failed}/${ran} flows passed`);
process.exit(failed || !ran ? 1 : process.exitCode ?? 0);
