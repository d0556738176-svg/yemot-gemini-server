#!/bin/bash
# Extension 2 / 11 YouTube downloads (owner, 16.12): the ext2 log of 15-16.12
# showed WARP downloads refused with "HTTP Error 403" on the media data itself,
# and many "not a bot" answers. Current yt-dlp needs a JavaScript runtime to
# solve YouTube's signature challenges; without one it hands out unsigned
# stream addresses that YouTube refuses with 403, and it falls into the bot wall
# far more often. This gives it one, system-wide (/etc/yt-dlp.conf, read by
# every yt-dlp call of the server):
#   - Deno (yt-dlp's recommended runtime), installed from its official release;
#   - Node (already on the server) as the second choice;
#   - the challenge-solver scripts allowed from yt-dlp's own GitHub if missing.
# Each option is tried on the live yt-dlp first; anything it does not accept is
# left out, so this can never break downloads. Runs as root from maintain.sh
# and after the nightly yt-dlp update. Result: /var/lib/yemot-data/ytdlp-js.json
set -u
YT=/usr/local/bin/yt-dlp; OUT=/var/lib/yemot-data/ytdlp-js.json; mkdir -p /var/lib/yemot-data
[ -x "$YT" ] || { echo '{"state":"no yt-dlp"}' > "$OUT"; exit 0; }
# Deno: official single binary, refreshed at most once a week.
if [ ! -x /usr/local/bin/deno ] || [ -n "$(find /usr/local/bin/deno -mtime +7 2>/dev/null)" ]; then
  t=$(mktemp -d)
  if curl -fsSL --retry 3 -o "$t/deno.zip" https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip \
     && python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$t/deno.zip" "$t" && chmod 755 "$t/deno" && "$t/deno" --version >/dev/null 2>&1; then
    mv -f "$t/deno" /usr/local/bin/deno
  fi
  rm -rf "$t"
fi
NODE=$(command -v node || true); DENO=$( [ -x /usr/local/bin/deno ] && echo /usr/local/bin/deno || true )
conf=""
ok() { "$YT" --ignore-config "$@" --version >/dev/null 2>&1; }
[ -n "$DENO" ] && ok --js-runtimes "deno:$DENO" && conf="$conf--js-runtimes deno:$DENO"$'\n'
[ -n "$NODE" ] && ok --js-runtimes "node:$NODE" && conf="$conf--js-runtimes node:$NODE"$'\n'
ok --remote-components ejs:github && conf="$conf--remote-components ejs:github"$'\n'
if [ -n "$conf" ]; then
  printf '# Written by deploy/vps/ytdlp-js.sh (owner, 16.12): JavaScript runtime for YouTube challenges.\n%s' "$conf" > /etc/yt-dlp.conf.new && mv -f /etc/yt-dlp.conf.new /etc/yt-dlp.conf
  chmod 644 /etc/yt-dlp.conf
fi
# What yt-dlp itself reports now (its debug header lists the runtimes it found).
rt=$("$YT" -v --simulate --skip-download "ytsearch0:x" 2>&1 | grep -iE 'JS runtimes|js_runtimes' | head -1 | tr -d '"' | cut -c1-200)
printf '{"at":"%s","yt_dlp":"%s","deno":"%s","node":"%s","config":%s,"runtimes":"%s"}\n' "$(date -u +%FT%TZ)" "$("$YT" --version 2>/dev/null)" \
  "$( [ -n "$DENO" ] && "$DENO" --version 2>/dev/null | head -1 )" "$( [ -n "$NODE" ] && "$NODE" -v )" \
  "$(printf '%s' "$conf" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read().split(chr(10))[:-1]))')" "$rt" > "$OUT"
cat "$OUT"
