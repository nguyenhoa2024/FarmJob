#!/usr/bin/env bash
# A staging copy of FarmJob with made-up data, in .farmjob/staging, on 127.0.0.1:8871. Apart from the real database.
#   staging.sh start [git-ref]   build, fill with demo data the first time, run until stop, sign-out or reboot
#   staging.sh stop | status
# Uses a transient user unit with the limits of farmjob.service. Installs nothing.
set -euo pipefail
umask 077
main=/home/hoanguyen/QuanLyPort/FarmJob; dir=$(dirname "$(realpath "$0")"); ctl=$dir/farmjobctl; home=${STAGING_HOME:-$main/.farmjob/staging}; unit=farmjob-staging; port=8871
export PATH=$main/.farmjob/cache/node/bin:$PATH FARMJOB_HOME=$home; unset DB_PATH BACKUP_DIR HOST PORT STATIC_DIR COORDINATOR_DB_PATH
# STAGING_HOME is for tests only and must lie below the .farmjob-tmp of this checkout, never at the real data.
if [[ $home != "$main/.farmjob/staging" ]]; then
  tmp=$(realpath -m -- "$dir/../../.farmjob-tmp"); [[ $home == "$tmp"/?* && $(realpath -m -- "$home") == "$home" ]] || { echo "STAGING_HOME must be below $tmp" >&2; exit 1; }
fi
case ${1:-} in
start)
  # Nothing here may lead to the real settings or database: check every directory and file before the first write.
  for d in "$main/.farmjob" "$home" "$home"/{build,config,data,backups}; do
    [[ -e $d || -L $d ]] || mkdir -m 700 -- "$d"
    [[ ! -L $d && -d $d && -O $d && $(realpath -e -- "$d") == "$d" ]] || { echo "$d is not a plain directory of yours" >&2; exit 1; }
  done
  conf=$home/config/backend.env
  for f in "$conf" "$home/config/admin-password" "$home"/data/{staging,coordinator}.db{,-wal,-shm}; do
    [[ ! -e $f && ! -L $f ]] || [[ ! -L $f && -f $f && -O $f && $(stat -c %h -- "$f") == 1 ]] || { echo "$f is a link or not a plain file" >&2; exit 1; }
  done
  systemctl --user stop "$unit" 2>/dev/null || true; systemctl --user reset-failed "$unit" 2>/dev/null || true
  [[ -z $(ss -Hltn "sport = :$port") ]] || { echo "port $port is used by another program" >&2; exit 1; }
  new=$(mktemp "$home/config/.backend-XXXXXX") # a new file, so no link is followed
  trap 'rm -f -- "$new"' EXIT
  sed -e "s|^PORT=.*|PORT=$port|; s|^DB_PATH=.*|DB_PATH=$home/data/staging.db|; s|^COORDINATOR_DB_PATH=.*|COORDINATOR_DB_PATH=$home/data/coordinator.db|; s|^BACKUP_DIR=.*|BACKUP_DIR=$home/backups|; s|^STATIC_DIR=.*|STATIC_DIR=$home/build/state/current/web|; s|^DEVICES_ENABLED=.*|DEVICES_ENABLED=true|; s|^COOKIE_SECURE=.*|COOKIE_SECURE=false|; /^APP_ENV=/d" "$dir/../../backend/.env.example" >"$new"; echo APP_ENV=staging >>"$new"; mv -T -- "$new" "$conf"; trap - EXIT
  name=$("$ctl" release "${2:-HEAD}" | tail -1); name=${name%% *}; [[ -s $home/data/staging.db ]] && "$ctl" activate "$name" || "$ctl" activate "$name" --no-database
  cd "$home/build/state/current/backend"
  if [[ ! -s $home/data/staging.db ]]; then
    (umask 077; node -p 'require("crypto").randomBytes(12).toString("hex")' >"$home/config/admin-password")
    (export DB_PATH=$home/data/staging.db DEVICES_ENABLED=true; node src/cli.ts seed-demo admin <"$home/config/admin-password")
  fi
  [[ -s $home/data/coordinator.db || ! -f $dir/../coordinator/demo.ts ]] || node "$dir/../coordinator/demo.ts" "$home/data/coordinator.db"
  props=(); while IFS= read -r l; do props+=(-p "$l"); done < <(grep -E '^(Restart|RestartSec|TimeoutStopSec|UMask|NoNewPrivileges|CPUQuota|MemoryHigh|MemoryMax|TasksMax)=' "$dir/systemd/farmjob.service")
  systemd-run --user --quiet --unit="$unit" "${props[@]}" -p WorkingDirectory="$PWD" -p EnvironmentFile="$conf" "$(command -v node)" src/main.ts
  for _ in {1..100}; do curl -fs -m 2 "http://127.0.0.1:$port/api/v1/health/ready" >/dev/null 2>&1 && break; sleep 0.1; done
  curl -fs -m 2 "http://127.0.0.1:$port/api/v1/health/ready" >/dev/null || { journalctl --user -u "$unit" -n 20 --no-pager >&2; exit 1; }
  echo "http://127.0.0.1:$port  user admin, password in $home/config/admin-password" ;;
stop) systemctl --user stop "$unit"; echo stopped ;;
status) systemctl --user is-active "$unit" || true; "$ctl" status ;;
*) sed -n '2,6p' "$0"; exit 2 ;;
esac
