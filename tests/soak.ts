// Looks for memory leaks: the server while streams and lists come and go, one browser tab while pages and the owner of
// the shared stream change. Values are compared after a warm-up, so caches and the first compile do not count.
// node tests/soak.ts [--rounds 8]
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { frontend, startStack } from "./harness.ts";

const { chromium } = createRequire(join(frontend, "package.json"))("@playwright/test") as typeof import("@playwright/test");
const rounds = Number(parseArgs({ options: { rounds: { type: "string", default: "8" } } }).values.rounds);
assert.ok(rounds >= 6, "at least 6 rounds");
const mean = (l: number[]) => l.reduce((x, y) => x + y, 0) / l.length;
const growth = (l: number[]) => { const rest = l.slice(2); return mean(rest.slice(-2)) / mean(rest.slice(0, 2)) - 1; }; // first two rounds are warm-up

async function server() {
  const s = await startStack({ devices: true, synthetic: 30 }), rss: number[] = [], fds: number[] = []; let requests = 0, opened = 0;
  try {
    const sessions = await Promise.all(Array.from({ length: 4 }, async (_, i) => { const r = await fetch(s.api + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: `admin${i}`, password: s.password }) }); assert.ok(r.ok); return r.headers.getSetCookie()[0]!.split(";")[0]!; }));
    for (let round = 0; round < rounds; round++) {
      const end = Date.now() + 6000;
      await Promise.all(sessions.map(async (cookie) => {
        while (Date.now() < end) {
          const stop = new AbortController(), streams = await Promise.all([1, 2, 3].map(() => fetch(s.api + "/stream", { headers: { cookie }, signal: stop.signal })));
          opened += streams.filter((r) => r.ok).length;
          for (const path of ["/users?page_size=100", "/enrollment-codes?page=2", "/devices?page_size=100", "/activity?page_size=100", "/overview"]) { const r = await fetch(s.api + path, { headers: { cookie } }); assert.equal(r.status, 200, path); await r.arrayBuffer(); requests++; }
          await s.beat(s.devices[6]!, Math.random()).catch(() => {}); stop.abort(); await sleep(15);
        }
      }));
      await sleep(500); rss.push(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${s.pid()}/status`, "utf8"))![1]) / 1024); fds.push(readdirSync(`/proc/${s.pid()}/fd`).length);
    }
  } finally { await s.close(); }
  console.log(`server: ${opened} streams, ${requests} lists; RSS MB ${rss.map(Math.round).join(" ")}; growth ${(growth(rss) * 100).toFixed(1)}%; open files ${fds.join(" ")}`);
  assert.ok(opened > 500, "too few streams to say anything"); assert.ok(growth(rss) < 0.1, "server memory keeps growing"); assert.ok(fds.at(-1)! <= fds[1]! + 2, "open files keep growing");
}

async function tab() {
  const s = await startStack({ devices: true, synthetic: 30 }), browser = await chromium.launch(), heap: number[] = [], nodes: number[] = [], listeners: number[] = []; let owners = 0;
  try {
    const ctx = await browser.newContext(), page = await ctx.newPage(); ctx.on("request", (r) => { if (r.url().endsWith("/api/v1/stream")) owners++; });
    await page.goto(s.url + "/#/login"); await page.locator("#login-username").fill("admin5"); await page.locator("#login-password").fill(s.password); await page.locator('button[type="submit"]').click(); await page.getByTestId("sse-status").waitFor();
    const cdp = await ctx.newCDPSession(page); await cdp.send("Performance.enable");
    for (let round = 0; round < rounds; round++) {
      for (let i = 0; i < 2; i++) {
        const other = await ctx.newPage(); await other.goto(s.url + "/#/overview"); await other.getByTestId("sse-status").waitFor();
        await page.reload(); // gives the stream to the other tab, which is closed below, so it changes hands twice
        for (const p of ["overview", "system", "alerts", "activity", "users", "devices", "enrollment-codes", "settings"]) { await page.evaluate((h) => { location.hash = h; }, `/${p}`); await s.beat(s.devices[6]!, Math.random()); await sleep(120); }
        await other.close();
      }
      // the same document from here on: a reload would hide a leak
      for (let i = 0; i < 6; i++) for (const p of ["overview", "users", "devices", "enrollment-codes", "activity"]) { await page.evaluate((h) => { location.hash = h; }, `/${p}`); await sleep(60); }
      await page.evaluate(() => { location.hash = "/overview"; }); await sleep(400); await cdp.send("HeapProfiler.collectGarbage");
      const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value])); heap.push(m.JSHeapUsedSize! / 1048576); nodes.push(m.Nodes!); listeners.push(m.JSEventListeners!);
    }
    // One document, many take-overs: the tab stays while the owner closes again and again.
    const before = heap.at(-1)!; for (let i = 0; i < 20; i++) { const other = await ctx.newPage(); await other.goto(s.url + "/#/overview"); await other.getByTestId("sse-status").waitFor(); await other.close(); }
    for (let i = 0; i < 20; i++) for (const p of ["users", "devices", "overview"]) { await page.evaluate((h) => { location.hash = h; }, `/${p}`); await sleep(40); }
    await sleep(400); await cdp.send("HeapProfiler.collectGarbage"); const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value])), after = m.JSHeapUsedSize! / 1048576;
    console.log(`tab: stream opened ${owners} times; heap MB ${heap.map((x) => x.toFixed(1)).join(" ")}, then ${after.toFixed(1)} after 20 more tabs and 60 more pages; DOM nodes ${nodes.join(" ")}, then ${m.Nodes}; listeners ${listeners.join(" ")}, then ${m.JSEventListeners}`);
    assert.ok(owners > rounds, "the stream never changed hands"); assert.ok(growth(heap) < 0.1 && after < before * 1.15, "tab memory keeps growing"); assert.ok(m.JSEventListeners! <= listeners.at(-1)! * 1.1, "listeners keep growing"); assert.ok(m.Nodes! <= nodes.at(-1)! * 1.3, "DOM nodes keep growing");
  } finally { await browser.close(); await s.close(); }
}
const results = await Promise.allSettled([server(), tab()]);
for (const r of results) if (r.status === "rejected") console.log("FAIL " + String(r.reason).slice(0, 500));
console.log(`${results.filter((r) => r.status === "fulfilled").length}/2 leak checks passed`);
process.exit(results.some((r) => r.status === "rejected") ? 1 : process.exitCode ?? 0);
