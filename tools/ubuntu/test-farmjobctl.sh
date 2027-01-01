#!/usr/bin/env bash
# Exercises farmjobctl with two hand-made releases of the real backend in a private data root.
# Needs backend/node_modules (npm ci). Leaves nothing behind.
set -euo pipefail
umask 077
root=$(git -C "$(dirname "$(realpath "$0")")" rev-parse --show-toplevel); ctl=$root/tools/ubuntu/farmjobctl
parent=; [[ -d $root/.farmjob-tmp ]] || { mkdir -m 700 "$root/.farmjob-tmp"; parent=new; }; home=$(mktemp -d "$root/.farmjob-tmp/ctl-XXXXXX"); ino=$(stat -c %i "$home")
cleanup() { [[ -d $home && ! -L $home && $(stat -c %i "$home") == "$ino" ]] && find "$home" -xdev -depth -delete; [[ -z $parent ]] || rmdir "$root/.farmjob-tmp" 2>/dev/null || true; }
trap cleanup EXIT
export FARMJOB_HOME=$home; unset DB_PATH BACKUP_DIR
mkdir -p "$home"/{build/releases,config,data,backups}
A=aaaaaaaaaaaa B=bbbbbbbbbbbb C=cccccccccccc
for n in $A $B $C; do
  d=$home/build/releases/$n; mkdir -p "$d/web" "$d/docs" "$d/backend"; echo "$n" >"$d/COMMIT"; cp "$root/docs/openapi.yaml" "$d/docs/"
  cp -r "$root"/backend/{src,migrations,package.json} "$d/backend/"; ln -s "$root/backend/node_modules" "$d/backend/node_modules"
done
echo 'CREATE TABLE extra(x TEXT);' >"$home/build/releases/$C/backend/migrations/002.up.sql"; echo 'DROP TABLE extra;' >"$home/build/releases/$C/backend/migrations/002.down.sql"
n=0; ok() { n=$((n+1)); echo "ok $n - $1"; }; bad() { echo "FAIL - $1"; exit 1; }
active() { basename "$(readlink "$home/build/state/current")"; }
run() { (cd "$home/build/state/current/backend" && DB_PATH=$1 node src/cli.ts "${@:2}"); }
db=$home/data/devices.db

"$ctl" activate $A >/dev/null; [[ $(active) == "$A" ]] || bad "first activation"; ok "first activation"
echo password-123 | run "$db" create-admin admin >/dev/null
out=$("$ctl" activate $B); file=$(sed -n 's/^backup: //p' <<<"$out"); [[ $(active) == "$B" && -s $file && $(stat -c %a "$file") == 600 ]] || bad "activation makes a private backup"; ok "activation makes a private backup"
[[ $("$ctl" activate $B) == *"already active"* ]] || bad "same release twice changes nothing"; ok "same release twice changes nothing"
"$ctl" rollback >/dev/null; [[ $(active) == "$A" ]] || bad rollback; "$ctl" rollback >/dev/null; [[ $(active) == "$B" ]] || bad "rollback twice alternates"; ok "rollback twice alternates"
if BACKUP_DIR=$home/missing/dir "$ctl" activate $C >/dev/null 2>&1; then bad "activated without backup"; fi; [[ $(active) == "$B" ]] || bad "failed backup stops activation"; ok "failed backup stops activation"
file=$("$ctl" activate $C | sed -n 's/^backup: //p'); run "$db" migrate
if "$ctl" rollback >/dev/null 2>&1; then bad "rolled back over a migration"; fi; [[ $(active) == "$C" ]] || bad "rollback refuses different migrations"; ok "rollback refuses different migrations"
new=$("$ctl" restore "$file"); new=${new%%$'\n'*}; [[ -s $new && $new != "$db" ]] || bad restore
"$ctl" rollback --database-restored >/dev/null; [[ $(active) == "$B" ]] || bad "rollback after restore"
run "$new" migrate; [[ $(node -e 'const{DatabaseSync}=require("node:sqlite");console.log(new DatabaseSync(process.argv[1]).prepare("select username from users").get().username)' "$new") == admin ]] || bad "old release runs on the restored database with its data"; ok "old release runs on the restored database with its data"
if "$ctl" activate ../../etc >/dev/null 2>&1; then bad "path accepted"; fi
ln -s "$home/build/releases/$A" "$home/build/releases/dddddddddddd"; if "$ctl" activate dddddddddddd >/dev/null 2>&1; then bad "symlinked release accepted"; fi; ok "rejects paths and symlinked releases"
mv "$home/backups" "$home/elsewhere"; ln -s "$home/elsewhere" "$home/backups"; if "$ctl" status >/dev/null 2>&1; then bad "symlinked backups accepted"; fi; ok "rejects a redirected data directory"
rm "$home/backups"; mv "$home/elsewhere" "$home/backups"
# history stays right when activation is killed at any moment
export DB_PATH=$new
pair() { echo "$(readlink "$home/build/state/current") $(readlink "$home/build/state/previous")"; }
before=$(pair); after="$home/build/releases/$A $(readlink "$home/build/state/current")"; killed=0
for ms in 0.02 0.05 0.1 0.2 0.25 0.3 0.35 0.4 0.5 3; do
  rc=0; { timeout -s KILL $ms "$ctl" activate $A; } >/dev/null 2>&1 || rc=$?; [[ $rc == 0 || $rc == 137 ]] || bad "activate exited $rc"; [[ $rc == 0 ]] || killed=$((killed+1))
  now=$(pair); [[ $now == "$before" || $now == "$after" ]] || bad "torn state: $now"
done; [[ $(pair) == "$after" && $killed -gt 0 ]] || bad "activation after kills"; ok "killed activation leaves the old or the new pair, never a mix ($killed kills)"
ln -s /etc "$home/build/releases/$C/backend/src/link"; if "$ctl" activate $C >/dev/null 2>&1; then bad "nested symlink accepted"; fi; ok "rejects a release with a nested symlink"
echo 'touch "$FARMJOB_HOME/ran"' >"$home/evil"; ln -s "$home/evil" "$home/config/backend.env"; if "$ctl" status >/dev/null 2>&1; then bad "symlinked backend.env accepted"; fi; [[ ! -e $home/ran ]] || bad "ran a redirected backend.env"; ok "never runs a redirected backend.env"
[[ $n == 12 ]] || bad "only $n checks ran"
echo "$n checks passed"
