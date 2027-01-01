#!/usr/bin/env bash
# Run as the owner of the FarmJob checkout, never as root.
set -euo pipefail
umask 077
root=/home/hoanguyen/QuanLyPort/FarmJob
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $(id -un) == hoanguyen && $EUID != 0 ]] || fail "Run as hoanguyen without sudo"
[[ $(realpath -e -- "$root") == "$root" ]] || fail "Missing or redirected root"
cd -- "$root"
[[ $(git rev-parse --show-toplevel) == "$root" ]] || fail "Unexpected checkout"
case "$(git remote get-url origin)" in
  https://github.com/nguyenhoa2024/FarmJob|https://github.com/nguyenhoa2024/FarmJob.git|git@github.com:nguyenhoa2024/FarmJob|git@github.com:nguyenhoa2024/FarmJob.git) ;;
  *) fail "Unexpected origin" ;;
esac
[[ -z $(git ls-files -- .farmjob .farmjob-tmp) ]] || fail "Runtime paths are tracked"
dirs=(.farmjob .farmjob-tmp)
for leaf in config data backups logs run cache build worktrees reports; do
  dirs+=(".farmjob/$leaf")
done
for item in "${dirs[@]}"; do
  path="$root/$item"
  [[ ! -L "$path" ]] || fail "Symlink refused: $item"
  git check-ignore -q -- "$item/" || fail "Missing ignore rule for $item"
  if [[ -e "$path" ]]; then
    [[ -d "$path" && -O "$path" && $(stat -c %a "$path") == 700 ]] || fail "Inspect ownership/type/mode of $item"
    ! mountpoint -q "$path" || fail "Unexpected mount: $item"
  fi
done
for item in "${dirs[@]}"; do
  [[ -d "$item" ]] || mkdir -m 700 -- "$item"
done
printf 'FarmJob directories ready: %s\n' "$root"
