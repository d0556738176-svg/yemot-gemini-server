#!/usr/bin/env bash
# Owner, 12.12: extension 12's Claude run may install on the server any program
# the system needs, by listing it in the repository (reviewable in git, and
# reinstalled after a new server): deploy/vps/packages.txt (Ubuntu packages,
# apt) and deploy/vps/pip-packages.txt (Python). One name per line, '#' starts
# a comment. Runs as root after every main update (maintain.sh), idempotent;
# a failure changes nothing else. Result: /var/lib/yemot-data/packages.json
set -u
D=/opt/yemot/main/deploy/vps
OUT=/var/lib/yemot-data/packages.json
mkdir -p /var/lib/yemot-data
names() { [ -f "$1" ] && sed -e 's/#.*//' -e 's/[[:space:]]//g' "$1" | grep -E '^[A-Za-z0-9][A-Za-z0-9.+_=<>~-]{0,80}$' || true; }
apt_ok=(); apt_new=(); apt_bad=()
want=$(names $D/packages.txt)
missing=()
for p in $want; do dpkg -s "$p" >/dev/null 2>&1 && apt_ok+=("$p") || missing+=("$p"); done
if [ ${#missing[@]} -gt 0 ]; then
  timeout 600 apt-get update -qq >/dev/null 2>&1 || true
  for p in "${missing[@]}"; do
    if DEBIAN_FRONTEND=noninteractive timeout 900 apt-get install -y -qq --no-install-recommends "$p" >/dev/null 2>&1; then apt_new+=("$p"); else apt_bad+=("$p"); fi
  done
fi
pip_new=(); pip_bad=()
for p in $(names $D/pip-packages.txt); do
  n=${p%%[=<>~]*}
  python3 -m pip show "$n" >/dev/null 2>&1 && continue
  if timeout 900 python3 -m pip install -q --break-system-packages "$p" >/dev/null 2>&1; then pip_new+=("$p"); else pip_bad+=("$p"); fi
done
j() { local IFS=,; printf '"%s"' "$*" | sed 's/,/","/g; s/^""$//'; }
printf '{"at":"%s","apt_installed_now":[%s],"apt_failed":[%s],"apt_already":[%s],"pip_installed_now":[%s],"pip_failed":[%s]}\n' \
  "$(date -u +%FT%TZ)" "$(j "${apt_new[@]:-}")" "$(j "${apt_bad[@]:-}")" "$(j "${apt_ok[@]:-}")" "$(j "${pip_new[@]:-}")" "$(j "${pip_bad[@]:-}")" > $OUT
logger -t yemot-packages "apt new: ${apt_new[*]:-none}; failed: ${apt_bad[*]:-none}; pip new: ${pip_new[*]:-none}; failed: ${pip_bad[*]:-none}"
