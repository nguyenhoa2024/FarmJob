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
echo 'CREATE TABLE extra(x TEXT);' >"$home/build/releases/$C/backend/migrations/004.up.sql"; echo 'DROP TABLE extra;' >"$home/build/releases/$C/backend/migrations/004.down.sql"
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
# a failed, stopped or successful build removes what it made, and nothing else
rm "$home/config/backend.env"; export RAN=$home/build-ran
repo=$home/repo; mkdir -p "$repo"/{backend/src,frontend,docs,tools}; cp -r "$root/tools/ubuntu" "$repo/tools/"; cp "$root/docs/openapi.yaml" "$repo/docs/"; echo 1 >"$repo/backend/src/a.ts"
for p in backend frontend; do
  printf '{"name":"%s","version":"1.0.0","scripts":{"build":"sh build.sh"}}\n' $p >"$repo/$p/package.json"
  printf '{"name":"%s","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"%s","version":"1.0.0"}}}\n' $p $p >"$repo/$p/package-lock.json"
done
cat >"$repo/frontend/build.sh" <<'E'
echo "$MODE" >>"$RAN"; mkdir -p dist node_modules/x; echo built >dist/index.html; ln -s ../x node_modules/x/link
case $MODE in
  fail) exit 1 ;;
  stray) echo mine >../notes.txt; exit 1 ;;
  inside) echo mine >src.local; exit 1 ;;
  moved) mv "$OLD" dist/old.txt; exit 1 ;;
  slow) : >"$READY"; sleep 20 ;;
esac
E
git -C "$repo" init -q; git -C "$repo" add -A; git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm t
rel=$repo/tools/ubuntu/farmjobctl
left() { find "$home/build/releases" -maxdepth 1 -name '.build-*' | wc -l; }
if MODE=fail "$rel" release >/dev/null 2>&1; then bad "broken build published"; fi; [[ $(cat "$RAN") == fail && $(left) == 0 && $(active) == "$A" ]] || bad "failed build leaves files"; ok "failed build publishes nothing and removes its files"
export READY=$home/ready; MODE=slow setsid "$rel" release >"$home/slow.log" 2>&1 & pid=$!
for _ in {1..100}; do [[ -e $READY ]] && break; sleep 0.1; done; [[ -e $READY ]] || bad "slow build did not start: $(cat "$home/slow.log")"
kill -TERM -- "-$pid"; if wait "$pid"; then bad "stopped build succeeded"; fi; [[ $(left) == 0 ]] || bad "stopped build leaves files"; ok "stopped build removes its files"
export OLD=$home/old.txt; echo older >"$OLD"; sleep 1.1; seen=0
for m in stray inside moved; do
  if err=$(MODE=$m "$rel" release 2>&1 >/dev/null); then bad "$m build published"; fi
  seen=$((seen+1)); [[ $err == *CLEANUP_BLOCKED* && $(left) == "$seen" ]] || bad "$m: $err"
done
b=("$home"/build/releases/.build-*)
[[ $(cat "${b[@]/%//notes.txt}" 2>/dev/null) == mine && $(cat "${b[@]/%//frontend/src.local}" 2>/dev/null) == mine && $(cat "${b[@]/%//frontend/dist/old.txt}" 2>/dev/null) == older ]] || bad "foreign file lost"
ok "keeps the directory and names the file when something else wrote there"
name=$(MODE=ok "$rel" release); [[ $(left) == 3 && -s $home/build/releases/$name/web/index.html ]] || bad "good build"; ok "good build publishes and removes its work directory"
printf 'PORT=1\nSTATIC_DIR=web\nCOORDINATOR_DB_PATH=/x\n' >"$home/config/backend.env"; chmod 644 "$home/config/backend.env"; sum() { find "$home" -xdev -printf '%p %s %T@\n' | sort | sha256sum; }; was=$(sum)
if out=$("$ctl" check); then bad "check passed a bad setup"; fi; [[ $out == *"FAIL  backend.env must have mode 600"* && $out == *"FAIL  STATIC_DIR"* && $out == *"ok    port 1 is free"* && $out == *"ok    active release"* && $(sum) == "$was" ]] || bad "check: $out"
sed -i 's|^STATIC_DIR=.*|STATIC_DIR=/web|' "$home/config/backend.env"; chmod 600 "$home/config/backend.env"; echo 'LOG_LEVEL=$(touch "$FARMJOB_HOME/ran")`touch "$FARMJOB_HOME/ran"`' >>"$home/config/backend.env"; "$ctl" check >/dev/null || bad "check refuses a good setup: $("$ctl" check)"; [[ ! -e $home/ran ]] || bad "check ran code from backend.env"; ok "check reports what is missing and changes nothing"
printf 'DB_PATH=%s  \r\n' "$new" >"$home/config/backend.env"; was=$(ls "$home/backups" | wc -l); cur=$(active); to=$B; [[ $cur != "$B" ]] || to=$A
(unset DB_PATH; "$ctl" activate $to >/dev/null) || bad "trailing blanks"; [[ $(active) == "$to" && $(ls "$home/backups" | wc -l) == $((was+1)) ]] || bad "backup skipped because of trailing blanks"
echo "DB_PATH=$home/data/typo.db" >"$home/config/backend.env"; if (unset DB_PATH; "$ctl" activate "$cur" >/dev/null 2>&1); then bad "upgrade without a database"; fi; [[ $(active) == "$to" ]] || bad "switched without backup"; ok "an unclear or wrong DB_PATH never skips the backup"
rm "$home/config/backend.env"; export BACKUP_DIR=$home/backups; mkdir "$home/off"; count=$(ls "$BACKUP_DIR"/farmjob-*.db | wc -l); echo other >"$home/off/keep.txt"; echo note >"$BACKUP_DIR/note.txt"
if "$ctl" copy-backups "$home/off" >/dev/null 2>&1; then bad "same disk passed as off-site"; fi; [[ ! -e $(ls "$home/off"/farmjob-*.db 2>/dev/null | head -n 1) ]] || bad "copied to the same disk"; if "$ctl" copy-backups "$home/off" --same-disk >/dev/null 2>&1; then bad "copied to an unmarked disk"; fi; [[ -z $(find "$home/off" -name "farmjob-*.db") ]] || bad "wrote to an unmarked disk"; "$ctl" copy-backups "$home/off" --same-disk --first-time >/dev/null 2>&1 && "$ctl" copy-backups "$home/off" --same-disk >/dev/null 2>&1 || bad "local copy"; [[ $(ls "$home/off"/farmjob-*.db | wc -l) == "$count" && ! -e $home/off/note.txt && -e $home/off/keep.txt ]] || bad "copied files"
f=$(ls "$home/off"/farmjob-*.db | head -n 1); [[ $(stat -c %a "$f") == 600 ]] || bad "copy is not private"; echo damaged >"$f"; if "$ctl" copy-backups "$home/off" --same-disk >/dev/null 2>&1; then bad "damaged copy passed"; fi; [[ $(cat "$f") == damaged ]] || bad "destination was overwritten"
printf '#!/bin/sh\n[ "$1" != -l ] || shift 2; shift; exec "$@"\n' >"$home/rsh"; chmod +x "$home/rsh"; mkdir "$home/remote"; RSYNC_RSH=$home/rsh "$ctl" copy-backups "me@host:$home/remote" >/dev/null || bad "remote copy"; [[ $(ls "$home/remote" | wc -l) == "$count" ]] || bad "remote files"
printf '#!/bin/sh\necho x >>"%s"; [ "$(wc -l <"%s")" -lt 2 ] || exit 255\n[ "$1" != -l ] || shift 2; shift; exec "$@"\n' "$home/calls" "$home/calls" >"$home/rsh"; if RSYNC_RSH=$home/rsh "$ctl" copy-backups "me@host:$home/remote" >/dev/null 2>&1; then bad "lost connection during the comparison passed"; fi; [[ $(wc -l <"$home/calls") == 2 ]] || bad "comparison was not reached"
if "$ctl" copy-backups "$home/not-mounted" >/dev/null 2>&1; then bad "missing disk passed"; fi; [[ ! -e $home/not-mounted ]] || bad "made the mount point"; "$ctl" copy-backups --if-configured >/dev/null || bad "unset destination fails the daily backup"; ok "off-site copy: local and remote, compared, never overwrites"
real=$home/real; mkdir -p "$real" "$home/st/data"; echo REAL >"$real/backend.env"; echo DATA >"$real/devices.db"; tried=0
for no in "$(dirname "$(dirname "$home")")/.farmjob" "$home/../$(basename "$home")/st" /home/hoanguyen/QuanLyPort/FarmJob/.farmjob "$root"; do if out=$(STAGING_HOME=$no "$root/tools/ubuntu/staging.sh" status 2>&1); then bad "staging accepted $no"; fi; [[ $out == "STAGING_HOME must be"* ]] || bad "staging stopped late for $no"; done
for link in "config $real" "data/staging.db $real/devices.db" "data/coordinator.db $real/devices.db" "config/backend.env $real/backend.env"; do
  set -- $link; [[ $1 != config/* ]] || mkdir "$home/st/config"; ln -s "$2" "$home/st/$1"; if STAGING_HOME=$home/st "$root/tools/ubuntu/staging.sh" start >/dev/null 2>&1; then bad "staging followed $1"; fi; tried=$((tried+1)); rm "$home/st/$1"; [[ ! -d $home/st/config ]] || rmdir "$home/st/config"
done; [[ $tried == 4 && $(cat "$real/backend.env" "$real/devices.db") == $'REAL\nDATA' && $(ls "$real" | wc -l) == 2 ]] || bad "staging changed real files"; ok "staging refuses links to other settings or data"
[[ $n == 20 ]] || bad "only $n checks ran"
echo "$n checks passed"
