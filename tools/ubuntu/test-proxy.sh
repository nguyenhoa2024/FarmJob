#!/usr/bin/env bash
# Runs the nginx example with a self-signed certificate on free local ports in front of a temporary FarmJob, then uses
# the website through HTTPS. Installs nothing. NGINX=/path/to/nginx, for example from: apt-get download nginx-core; dpkg -x
set -euo pipefail
umask 077
root=$(git -C "$(dirname "$(realpath "$0")")" rev-parse --show-toplevel); nginx=${NGINX:-$(command -v nginx || true)}
[[ -x $nginx ]] || { echo "SKIPPED: no nginx, set NGINX"; exit 77; }
parent=; [[ -d $root/.farmjob-tmp ]] || { mkdir -m 700 "$root/.farmjob-tmp"; parent=new; }
t=$(mktemp -d "$root/.farmjob-tmp/proxy-XXXXXX"); ino=$(stat -c %i "$t"); pids=()
cleanup() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null || true
  [[ -d $t && ! -L $t && $(stat -c %i "$t") == "$ino" ]] && find "$t" -xdev -depth -delete
  [[ -z $parent ]] || rmdir "$root/.farmjob-tmp" 2>/dev/null || true
}
trap cleanup EXIT
read -r app web tls < <(node -e 'const n=require("net"),l=[0,1,2].map(()=>n.createServer().listen(0,"127.0.0.1"));setTimeout(()=>{console.log(l.map(s=>s.address().port).join(" "));l.forEach(s=>s.close())},50)')
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=farmjob.example.com -addext subjectAltName=DNS:farmjob.example.com -keyout "$t/key.pem" -out "$t/cert.pem" 2>/dev/null
mkdir "$t/tmp"
{ echo "pid $t/nginx.pid; error_log $t/error.log; events {} http { gzip on; gzip_types text/event-stream; gzip_min_length 1; access_log off; client_body_temp_path $t/tmp/b; proxy_temp_path $t/tmp/p; fastcgi_temp_path $t/tmp/f; uwsgi_temp_path $t/tmp/u; scgi_temp_path $t/tmp/s;"
  sed -e "s|listen 80;|listen 127.0.0.1:$web;|; s|listen 443 |listen 127.0.0.1:$tls |; s|127.0.0.1:8870|127.0.0.1:$app|; s|/etc/letsencrypt/live/farmjob.example.com/fullchain.pem|$t/cert.pem|; s|/etc/letsencrypt/live/farmjob.example.com/privkey.pem|$t/key.pem|" "$root/tools/ubuntu/proxy/nginx.conf.example"; echo "}"; } >"$t/nginx.conf"
"$nginx" -p "$t" -c "$t/nginx.conf" -t 2>"$t/check.log" || { cat "$t/check.log"; exit 1; }
"$nginx" -p "$t" -c "$t/nginx.conf" -g 'daemon off;' 2>/dev/null & pids+=($!)
export HOST=127.0.0.1 PORT=$app DB_PATH=$t/test.db BACKUP_DIR=$t COORDINATOR_DB_PATH=$t/none.db STATIC_DIR=$root/frontend/dist COOKIE_SECURE=true TRUST_PROXY=127.0.0.1 LOG_LEVEL=warn METRICS_INTERVAL_SECONDS=3600
pw=$(node -p 'require("crypto").randomBytes(12).toString("hex")'); cd "$root/backend"; printf '%s\n' "$pw" | node src/cli.ts create-admin admin >/dev/null
node src/main.ts & pids+=($!)
NODE_PATH=$root/frontend/node_modules PW=$pw TLS=$tls WEB=$web node - <<'JS'
const { chromium } = require("@playwright/test"), assert = require("node:assert/strict");
(async () => {
  const { PW, TLS, WEB } = process.env, host = "farmjob.example.com", site = `https://${host}:${TLS}`;
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${host} 127.0.0.1`] });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en" }), page = await ctx.newPage(); let n = 0; const ok = (x) => console.log(`ok ${++n} - ${x}`);
    const live = (p) => p.getByTestId("sse-status").filter({ hasText: /^\s*(Live|Trực tuyến)/ }).waitFor({ timeout: 10000 });
    for (let i = 0; i < 50; i++) { try { if ((await ctx.request.get(`https://127.0.0.1:${TLS}/api/v1/health/ready`, { headers: { host } })).ok()) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
    const plain = await ctx.request.get(`http://127.0.0.1:${WEB}/x`, { headers: { host }, maxRedirects: 0 }); assert.equal(plain.status(), 301); assert.equal(plain.headers().location, `https://${host}/x`); ok("plain HTTP is sent to HTTPS");
    await page.goto(site + "/#/login"); await page.locator("#login-username").fill("admin"); await page.locator("#login-password").fill(PW); await page.locator('button[type="submit"]').click(); await live(page);
    const c = (await ctx.cookies()).find((x) => x.name === "fj_session"); assert.ok(c.secure && c.httpOnly && c.sameSite === "Strict"); ok("sign-in through HTTPS sets a Secure, HttpOnly, SameSite=Strict cookie");
    assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation")[0].nextHopProtocol), "h2"); ok("the browser uses HTTP/2");
    // Time from the change to the event, in the page. The server is silent otherwise, so nothing pushes a buffer out.
    const delays = await page.evaluate(async () => {
      const csrf = (await (await fetch("/api/v1/auth/me", { signal: AbortSignal.timeout(10000) })).json()).csrf_token, t0 = performance.now(), ac = new AbortController(), late = setTimeout(() => ac.abort(Error("no stream in 10 s")), 10000), r = await fetch("/api/v1/stream", { signal: ac.signal }), _ = clearTimeout(late), rd = r.body.getReader(), dec = new TextDecoder(); let text = "";
      const until = async (s) => { const end = performance.now() + 10000; while (!text.includes(s)) { const { value, done } = await Promise.race([rd.read(), new Promise((_, no) => setTimeout(no, Math.max(0, end - performance.now()), Error(`no event with ${s} in 10 s`)))]); if (done) throw Error("closed"); text += dec.decode(value, { stream: true }); } return performance.now(); };
      const out = [(await until(": connected")) - t0];
      for (const n of ["proxy.one", "proxy.two", "proxy.three"]) { const t = performance.now(), u = await (await fetch("/api/v1/users", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", "x-csrf-token": csrf }, body: JSON.stringify({ username: n, password: "first-password-1", role: "viewer" }) })).json(); out.push((await until(u.id)) - t); await new Promise((x) => setTimeout(x, 700)); }
      await rd.cancel(); return [r.headers.get("content-encoding"), ...out.map(Math.round)]; });
    assert.equal(delays[0], null, "compressed"); assert.ok(delays.length === 5 && delays.slice(1).every((d) => d < 1000), delays.join()); ok(`first byte and events arrive at once (${delays.slice(1).join(", ")} ms)`);
    const tabs = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(async () => { const p = await ctx.newPage(); await p.goto(site + "/#/overview"); await live(p); return p; })); ok(`${tabs.length + 1} tabs are live at once`);
    // A visitor cannot pick the address that sign-in limits count.
    const codes = []; for (let i = 0; i < 31; i++) codes.push((await ctx.request.post(`https://127.0.0.1:${TLS}/api/v1/auth/login`, { headers: { host, "x-forwarded-for": `203.0.113.${i}` }, data: { username: `nobody${i}`, password: "wrong-password" } })).status());
    assert.equal(codes.at(-1), 429, codes.join()); ok("a forged X-Forwarded-For does not avoid the sign-in limit");
    let again = 0; ctx.on("request", (r) => { if (r.url().endsWith("/api/v1/stream")) again++; }); await page.waitForTimeout(65000); await live(page); assert.equal(again, 0, "the stream was cut and opened again"); assert.equal(await page.evaluate(() => fetch("/api/v1/auth/me").then((r) => r.status)), 200); ok("a quiet minute does not end the live stream");
    console.log(`${n} checks passed`);
  } finally { await browser.close(); }
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
JS
