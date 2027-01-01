#!/usr/bin/env bash
# Exercises farmjobctl with two hand-made releases of the real backend in a private data root.
# Needs backend/node_modules (npm ci). Leaves nothing behind.
set -euo pipefail
umask 077
root=$(git -C "$(dirname "$(realpath "$0")")" rev-parse --show-toplevel); ctl=$root/tools/ubuntu/farmjobctl
mkdir -p -m 700 "$root/.farmjob-tmp"; home=$(mktemp -d "$root/.farmjob-tmp/ctl-XXXXXX"); ino=$(stat -c %i "$home")
cleanup() { [[ -d $home && ! -L $home && $(stat -c %i "$home") == "$ino" ]] && find "$home" -xdev -depth -delete; rmdir "$root/.farmjob-tmp" 2>/dev/null || true; }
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
active() { basename "$(readlink "$home/build/current")"; }
run() { (cd "$home/build/current/backend" && DB_PATH=$1 node src/cli.ts "${@:2}"); }
db=$home/data/devices.db

"$ctl" activate $A >/dev/null; [[ $(active) == "$A" ]] && ok "first activation"
echo password-123 | run "$db" create-admin admin >/dev/null
out=$("$ctl" activate $B); file=$(sed -n 's/^backup: //p' <<<"$out"); [[ $(active) == "$B" && -s $file && $(stat -c %a "$file") == 600 ]] && ok "activation makes a private backup" || bad backup
[[ $("$ctl" activate $B) == *"already active"* ]] && ok "same release twice changes nothing"
"$ctl" rollback >/dev/null; [[ $(active) == "$A" ]] || bad rollback; "$ctl" rollback >/dev/null; [[ $(active) == "$B" ]] && ok "rollback twice alternates"
if BACKUP_DIR=$home/missing/dir "$ctl" activate $C >/dev/null 2>&1; then bad "activated without backup"; fi; [[ $(active) == "$B" ]] && ok "failed backup stops activation"
file=$("$ctl" activate $C | sed -n 's/^backup: //p'); run "$db" migrate
if "$ctl" rollback >/dev/null 2>&1; then bad "rolled back over a migration"; fi; [[ $(active) == "$C" ]] && ok "rollback refuses different migrations"
new=$("$ctl" restore "$file" | head -1); [[ -s $new && $new != "$db" ]] || bad restore
"$ctl" rollback --database-restored >/dev/null; [[ $(active) == "$B" ]] || bad "rollback after restore"
run "$new" migrate; [[ $(node -e 'const{DatabaseSync}=require("node:sqlite");console.log(new DatabaseSync(process.argv[1]).prepare("select username from users").get().username)' "$new") == admin ]] && ok "old release runs on the restored database with its data"
if "$ctl" activate ../../etc >/dev/null 2>&1; then bad "path accepted"; fi
ln -s "$home/build/releases/$A" "$home/build/releases/dddddddddddd"; if "$ctl" activate dddddddddddd >/dev/null 2>&1; then bad "symlinked release accepted"; fi; ok "rejects paths and symlinked releases"
mv "$home/backups" "$home/elsewhere"; ln -s "$home/elsewhere" "$home/backups"; if "$ctl" status >/dev/null 2>&1; then bad "symlinked backups accepted"; fi; ok "rejects a redirected data directory"
echo "$n checks passed"
