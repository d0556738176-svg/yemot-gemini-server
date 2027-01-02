#!/usr/bin/env bash
# Owner, 23.11 (42 GB disk): temporary download/recording files must never
# fill the disk. Every 10 minutes: above 70% used, temporary files older than
# 2 hours go; above 85%, older than 30 minutes. A file some program still has
# open (a recording or download in progress) is never deleted.
set -u
pct=$(df --output=pcent / | tail -1 | tr -dc 0-9)
[ "${pct:-0}" -lt 70 ] && exit 0
age=120; [ "$pct" -ge 85 ] && age=30
open=$(mktemp); find /proc/[0-9]*/fd -lname '/tmp/*' -printf '%l\n' 2>/dev/null | sort -u > "$open"
n=0
while IFS= read -r -d '' f; do
  grep -qxF "$f" "$open" && continue
  rm -f -- "$f" && n=$((n+1))
done < <(find /tmp /var/tmp -xdev -type f -mmin +$age -print0 2>/dev/null)
find /tmp -xdev -mindepth 1 -type d -empty -mmin +$age -delete 2>/dev/null
rm -f "$open"
logger -t yemot-disk "disk ${pct}%: removed $n temporary files older than ${age} min"
# 1.1.2027 (morning report: only 6.6 GB of 47.4 free): above 80% also the safe system leftovers go -
# apt package cache, journal above 200 MB, rotated/compressed logs, half-downloaded map files.
# 2.1.2027: also clear pip/npm caches, git object bloat in repos, and /var/tmp leftovers.
if [ "$(df --output=pcent / | tail -1 | tr -dc 0-9)" -ge 80 ]; then
  apt-get clean 2>/dev/null
  rm -rf /root/.cache/pip /root/.cache/pipenv /home/*/.cache/pip /root/.npm /home/*/.npm 2>/dev/null
  journalctl --vacuum-size=100M >/dev/null 2>&1
  find /var/log -xdev -type f \( -name '*.gz' -o -name '*.[0-9]' -o -name '*.old' -o -name '*.log.[0-9]*' \) -delete 2>/dev/null
  rm -f /var/lib/yemot-data/osm/*.new /var/lib/yemot-data/osm/*.pbf 2>/dev/null
  for g in /opt/yemot/*/.git /opt/searxng/*/.git; do [ -d "$g" ] && git -C "${g%/.git}" gc --auto --quiet 2>/dev/null; done
  logger -t yemot-disk "disk now $(df --output=pcent / | tail -1 | tr -dc 0-9)%; biggest: $(du -xh --max-depth=2 /var /opt /root /home /tmp 2>/dev/null | sort -rh | head -10 | tr '\t\n' ' :;' | cut -c1-600)"
fi
