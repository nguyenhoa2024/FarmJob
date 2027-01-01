// Business flows through the real website, each result confirmed through the API of the real backend.
// Independent flows run in parallel, each with its own account. The restart flow has its own server.
// node tests/flows.ts [--only NAME]
import assert from "node:assert/strict";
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
    const find = async (n: string) => (await s.admin("GET", "/users")).items.find((u: any) => u.username === n);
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
    await v.page.locator("main").getByText(items[0].name).first().waitFor(); assert.ok(items[0].size_bytes > 0); v.check(); await v.ctx.close();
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
      if (!shown) { await v.go("/users"); assert.equal(await button(v.page, /^New user$/).count(), 0); }
      assert.equal(await v.page.locator('nav a[href$="/devices"]').count(), 0, "device menu with the module off"); v.check(); await v.ctx.close();
    }
  }],
  ["device: approve, live update, edit, revoke", "devices", async (s) => {
    const v = await visitor(s), d = s.devices[0]!; await v.login("admin0"); await live(v.page); await v.go(`/devices/${d.id}`);
    const get = () => s.admin("GET", `/devices/${d.id}`), confirm = (n: RegExp) => dialog(v.page).getByRole("button", { name: n }).last().click();
    await button(v.page, /^Approve device$/).click(); await confirm(/^(Approve|Confirm)/); await until("approved", async () => (await get()).approval === "APPROVED");
    await s.beat(d, 0.37); await v.page.locator("main").getByText(/\b37\s?%/).first().waitFor({ timeout: 5000 }); // no reload: this arrives through the stream
    if (!(await v.page.locator("#dev-edit-name").isVisible())) await button(v.page, /^Edit/).click();
    await v.page.locator("#dev-edit-name").fill("Renamed <b>phone</b>"); await button(v.page, /^Save changes$/).click(); await until("renamed", async () => (await get()).name === "Renamed <b>phone</b>"); assert.equal(await v.page.locator("main b").filter({ hasText: /^phone$/ }).count(), 0, "name rendered as HTML");
    await button(v.page, /^Revoke access$/).click(); await confirm(/^(Revoke|Confirm)/); await until("revoked", async () => (await get()).approval === "REVOKED"); assert.equal((await s.beat(d)).status, 401); v.check(); await v.ctx.close();
  }],
  ["devices: search, CSV export, one-time code", "devices", async (s) => {
    const v = await visitor(s); await v.login("admin1"); await live(v.page); await v.go("/devices");
    await v.page.getByRole("searchbox").or(v.page.getByRole("textbox", { name: /^Search/ })).first().fill("Máy thử 07"); await until("one result", async () => (await v.page.locator("main").getByText(/Máy thử \d\d/).count()) >= 1 && (await v.page.locator("main").getByText(/Máy thử (?!07)\d\d/).count()) === 0);
    const [file] = await Promise.all([v.page.waitForEvent("download"), button(v.page, /^Export CSV$/).click()]); assert.match(file.suggestedFilename(), /\.csv$/);
    await v.go("/enrollment-codes"); if (!(await v.page.locator("#enroll-label").isVisible())) await button(v.page, /code/i).click();
    await v.page.locator("#enroll-label").fill("flow"); await button(v.page, /^Generate code$/).click(); const code = (await v.page.getByTestId("revealed-enrollment-code").innerText()).trim(); assert.ok(code.length >= 8);
    await v.page.reload(); await v.page.locator("main h1").first().waitFor(); await v.page.waitForTimeout(500); assert.ok(!(await v.page.content()).includes(code), "code visible after reload"); v.check(); await v.ctx.close();
  }],
  ["server restart: page reconnects and catches up", "restart" as "core", async (s) => {
    const v = await visitor(s); v.allowed.push(/^50\d /); await v.login("admin0"); await live(v.page); await v.go("/activity");
    await s.stop("SIGKILL"); await v.page.getByTestId("sse-status").filter({ hasNotText: /^\s*Live/ }).waitFor({ timeout: 10_000 });
    await s.start(); await live(v.page); await s.admin("POST", "/users", { username: "after.restart", password: "first-password-1", role: "viewer" });
    await v.page.locator("main").getByText(/after\.restart|user\.created/).first().waitFor({ timeout: 10_000 }); v.check(); await v.ctx.close();
  }],
];

let failed = 0, ran = 0;
try {
  await Promise.all(["core", "devices", "restart"].map(async (kind) => {
    const mine = flows.filter(([n, on]) => on === kind && (!a.only || n.includes(a.only))); if (!mine.length) return;
    const s = await startStack({ devices: kind === "devices" });
    try { await Promise.all(mine.map(async ([name, , run]) => { const t = Date.now(); ran++; try { await run(s); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e).slice(0, 500)}`); } })); }
    finally { await s.close(); }
  }));
} finally { await browser.close(); }
console.log(`${ran - failed}/${ran} flows passed`);
process.exit(failed || !ran ? 1 : process.exitCode ?? 0);
