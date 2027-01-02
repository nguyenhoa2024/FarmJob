#!/usr/bin/env bash
# End-to-end rehearsal of docs/DEPLOYMENT.md in a private data root: build the parent commit and the current one, run the older as a
# transient user unit with the settings of farmjob.service, crash it, back up, restore, upgrade, roll back, clean up.
# Installs nothing. Uses a free local port.
set -euo pipefail
umask 077
root=$(git -C "$(dirname "$(realpath "$0")")" rev-parse --show-toplevel); ctl=$root/tools/ubuntu/farmjobctl
export PATH=/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/cache/node/bin:$PATH
parent=; [[ -d $root/.farmjob-tmp ]] || { mkdir -m 700 "$root/.farmjob-tmp"; parent=new; }
home=$(mktemp -d "$root/.farmjob-tmp/stage-XXXXXX"); ino=$(stat -c %i "$home"); unit=farmjob-stage-$$
cleanup() {
  systemctl --user stop "$unit" 2>/dev/null || true; systemctl --user reset-failed "$unit" 2>/dev/null || true
  [[ -d $home && ! -L $home && $(stat -c %i "$home") == "$ino" ]] && find "$home" -xdev -depth -delete
  [[ -z $parent ]] || rmdir "$root/.farmjob-tmp" 2>/dev/null || true
}
trap cleanup EXIT
n=0; ok() { n=$((n+1)); echo "ok $n - $1"; }; bad() { echo "FAIL - $1"; exit 1; }
export FARMJOB_HOME=$home; unset DB_PATH BACKUP_DIR HOST PORT STATIC_DIR
mkdir -p "$home"/{build,config,data,backups}
PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'); url=http://127.0.0.1:$PORT
sed -e "s|^PORT=.*|PORT=$PORT|; s|^DB_PATH=.*|DB_PATH=$home/data/devices.db|; s|^COORDINATOR_DB_PATH=.*|COORDINATOR_DB_PATH=$home/data/none.db|; s|^BACKUP_DIR=.*|BACKUP_DIR=$home/backups|; s|^STATIC_DIR=.*|STATIC_DIR=$home/build/state/current/web|" "$root/backend/.env.example" >"$home/config/backend.env"
unset PORT

name=$("$ctl" release | tail -1); [[ -s $home/build/releases/$name/web/index.html ]] || bad release; [[ -z $(find "$home/build/releases" -maxdepth 1 -name '.build-*') ]] || bad "build leftovers"; ok "release $name built from a clean checkout of the commit"
[[ $("$ctl" release) == *"already built"* ]] || bad "second release"; ok "building the same commit twice changes nothing"
old=$("$ctl" release HEAD~1 | tail -1); [[ $old != "$name" ]] || bad "two releases expected"
"$ctl" activate "$old" >/dev/null
pw=$(node -p 'require("crypto").randomBytes(12).toString("hex")'); cli() { (cd "$home/build/state/current/backend"; set -a; . "$home/config/backend.env"; set +a; node src/cli.ts "$@"); }
printf '%s\n' "$pw" | cli create-admin admin >/dev/null; ok "first administrator through stdin"
props=(); while IFS= read -r l; do props+=(-p "$l"); done < <(sed -n '/^\[Service\]/,/^\[Install\]/p' "$root/tools/ubuntu/systemd/farmjob.service" | grep -E '^(Restart|RestartSec|TimeoutStopSec|UMask|NoNewPrivileges|CPUQuota|MemoryHigh|MemoryMax|TasksMax)=' | sed 's/^RestartSec=.*/RestartSec=1/')
[[ ${#props[@]} == 18 ]] || bad "unit settings changed: ${#props[@]}"
launch() { # start the unit and prove which release and which database the process really uses
  systemctl --user stop "$unit" 2>/dev/null || true; systemctl --user reset-failed "$unit" 2>/dev/null || true
  for _ in $(seq 50); do [[ $(systemctl --user show -p LoadState --value "$unit") == not-found ]] && break; sleep 0.1; done
  systemd-run --user --quiet --unit="$unit" "${props[@]}" -p WorkingDirectory="$home/build/state/current/backend" -p EnvironmentFile="$home/config/backend.env" "$(command -v node)" src/main.ts
  ready || bad "start of $1"; local p; p=$(systemctl --user show -p MainPID --value "$unit")
  [[ $(readlink "/proc/$p/cwd") == "$home/build/releases/$1/backend" ]] || bad "runs $(readlink "/proc/$p/cwd"), not $1"
  ls -l "/proc/$p/fd" | grep -qF -- "-> $2" || bad "database $2 is not open"
  cmp -s <(curl -fsS "$url/") "$home/build/releases/$1/web/index.html" || bad "serves the website of another release"
}
ready() { for _ in $(seq 100); do curl -fs -m 2 "$url/api/v1/health/ready" >/dev/null 2>&1 && return; sleep 0.1; done; journalctl --user -u "$unit" -n 20 --no-pager >&2; return 1; }
launch "$old" "$home/data/devices.db"; "$ctl" status | grep -q '"ok"' || bad status; ok "runs inside the limits of the systemd unit"
login() { node -e '
const [u,p,who]=process.argv.slice(1);(async()=>{const r=await fetch(u+"/api/v1/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:who,password:p})});if(!r.ok)throw Error("login "+r.status);
const c=r.headers.getSetCookie()[0].split(";")[0],s=await r.json(),h={cookie:c,"x-csrf-token":s.csrf_token};const b=await fetch(u+"/api/v1/system/backups",{method:"POST",headers:h});if(b.status!==201)throw Error("backup "+b.status);
const l=await(await fetch(u+"/api/v1/system/backups",{headers:h})).json();const html=await(await fetch(u+"/")).text();const js=html.match(/src="([^"]+\.js)"/g).length;if(!js)throw Error("no script");
console.log(l.items.length)})().catch(e=>{console.error(e.message);process.exit(1)})' "$url" "$pw" "${1:-admin}"; }
[[ $(login) == 1 ]] || bad login; ok "website, sign-in and backup from the website"
pid=$(systemctl --user show -p MainPID --value "$unit"); kill -KILL "$pid"; sleep 1.5; ready || bad "restart after crash"; [[ $(systemctl --user show -p MainPID --value "$unit") != "$pid" && $(login) == 2 ]] || bad "after crash"; ok "systemd restarts it after a crash and the data is there"
up=$("$ctl" activate "$name" | sed -n 's/^backup: //p'); [[ -s $up ]] || bad "no backup on upgrade"; launch "$name" "$home/data/devices.db"; [[ $(login) == 4 ]] || bad "data after upgrade"; ok "upgrade to the next release keeps the data"
"$ctl" rollback >/dev/null; launch "$old" "$home/data/devices.db"; [[ $(login) == 5 ]] || bad "data after rollback"; ok "rollback runs the previous release and website with the data"
"$ctl" rollback >/dev/null; launch "$name" "$home/data/devices.db"
file=$("$ctl" backup); [[ -s $file && $(login) == 7 ]] || bad "backups listed together"; ok "command-line backup of the running server appears on the website"
cg=/sys/fs/cgroup$(systemctl --user show -p ControlGroup --value "$unit"); mem=$(cat "$cg/memory.peak" 2>/dev/null || cat "$cg/memory.current"); mem=$((mem / 1048576)); printf '%s\n' "$pw" | cli create-admin later >/dev/null; login later >/dev/null || bad "account made after the backup"; systemctl --user stop "$unit"; [[ $(systemctl --user is-active "$unit") != active ]] || bad stop
new=$("$ctl" restore "$file"); new=${new%%$'\n'*}; sed -i "s|^DB_PATH=.*|DB_PATH=$new|" "$home/config/backend.env"
launch "$name" "$new"; login >/dev/null || bad "restored account"; if login later >/dev/null 2>&1; then bad "data newer than the backup is present"; fi; ok "runs on the restored database: old account works, newer one is gone"
[[ -z $(find "$home" -xdev -type f -path '*/data/*' -perm /077) && -z $(find "$home/backups" -type f -perm /077) && $(stat -c %a "$home/config/backend.env") == 600 ]] || bad permissions; ok "database, backups and settings are private"
pid=$(systemctl --user show -p MainPID --value "$unit"); c=$(curl -fsS -D - -o /dev/null -H 'content-type: application/json' -d "{\"username\":\"admin\",\"password\":\"$pw\"}" "$url/api/v1/auth/login" | sed -n 's/^set-cookie: \([^;]*\).*/\1/Ip'); curl -sN -H "cookie: $c" "$url/api/v1/stream" >"$home/stream.txt" & s=$!; for _ in {1..50}; do grep -q connected "$home/stream.txt" && break; sleep 0.1; done; grep -q connected "$home/stream.txt" || bad "no stream"
t=$(date +%s%3N); systemctl --user stop "$unit"; t=$(( $(date +%s%3N) - t )); wait $s || bad "the stream was cut off instead of closed (curl $?)"; [[ ! -e /proc/$pid && $t -lt 5000 ]] || bad "stop took $t ms"; [[ $(journalctl --user -u "$unit" -n 30 --no-pager -o cat) != *"timed out"* ]] || bad "was killed"; ok "a normal stop closes live streams and ends in $t ms"
echo "$n checks passed, memory peak ${mem} MB"
