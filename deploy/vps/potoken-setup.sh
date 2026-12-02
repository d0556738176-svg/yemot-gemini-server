#!/usr/bin/env bash
# 2.12 (owner approved): the YouTube "proof of origin" token maker (bgutil,
# by a yt-dlp maintainer), so yt-dlp can use YouTube's web player types
# without the media stream stalling or answering 403.
#  - the token server listens on 127.0.0.1:4416 only (never outside);
#  - the yt-dlp plugin goes to /opt/yemot/ytdlp-plugins (the downloads pass
#    --plugin-dirs; if the server is down they just go on without a token);
#  - nothing in the network settings is touched.
# Idempotent; maintain.sh runs it as its own short job; a failure changes nothing.
set -u
VER=2.0.2
DIR=/opt/yemot/bgutil
PLUG=/opt/yemot/ytdlp-plugins
MARK=$DIR/.installed-$VER
log() { logger -t yemot-potoken "$*"; echo "$*"; }

if [ ! -f "$MARK" ]; then
  command -v git >/dev/null || apt-get install -y -qq git >/dev/null 2>&1
  rm -rf "$DIR.new"
  if git clone -q --depth 1 --branch "$VER" https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git "$DIR.new" \
     && (cd "$DIR.new/server" && npm ci --no-audit --no-fund >/dev/null 2>&1 && npx --yes tsc >/dev/null 2>&1) \
     && [ -f "$DIR.new/server/build/main.js" ]; then
    rm -rf "$DIR" && mv "$DIR.new" "$DIR" && touch "$MARK"
    log "token server $VER built"
  else
    rm -rf "$DIR.new"; log "token server build failed; downloads go on without it"; exit 0
  fi
fi

mkdir -p "$PLUG"
if [ ! -f "$PLUG/.v-$VER" ]; then
  if curl -fsSL --retry 3 -m 120 -o "$PLUG/bgutil-ytdlp-pot-provider.zip.new" \
       "https://github.com/Brainicism/bgutil-ytdlp-pot-provider/releases/download/$VER/bgutil-ytdlp-pot-provider.zip" \
     && unzip -tq "$PLUG/bgutil-ytdlp-pot-provider.zip.new" >/dev/null 2>&1; then
    mv -f "$PLUG/bgutil-ytdlp-pot-provider.zip.new" "$PLUG/bgutil-ytdlp-pot-provider.zip"
    rm -f "$PLUG"/.v-*; touch "$PLUG/.v-$VER"; log "yt-dlp plugin $VER in place"
  else
    rm -f "$PLUG/bgutil-ytdlp-pot-provider.zip.new"; log "plugin download failed"
  fi
fi

cat > /etc/systemd/system/yemot-potoken.service <<UNIT
[Unit]
Description=YouTube PO token maker for yt-dlp (localhost only)
After=network-online.target
[Service]
WorkingDirectory=$DIR/server
ExecStart=/usr/bin/node build/main.js --port 4416
Restart=always
RestartSec=10
Nice=5
MemoryMax=400M
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable yemot-potoken >/dev/null 2>&1
systemctl is-active -q yemot-potoken || systemctl restart yemot-potoken
sleep 5
if curl -sf -m 5 http://127.0.0.1:4416/ping >/dev/null; then log "token server answers on 127.0.0.1:4416"; else log "token server not answering yet"; fi
# Status for /deploy-status (no secrets in it).
mkdir -p /var/lib/yemot-data
st=down; curl -sf -m 5 http://127.0.0.1:4416/ping >/dev/null && st=ok
printf '{"state":"%s","version":"%s","plugin":%s,"at":"%s"}\n' "$st" "$VER" "$([ -f "$PLUG/bgutil-ytdlp-pot-provider.zip" ] && echo true || echo false)" "$(date -u +%FT%TZ)" > /var/lib/yemot-data/potoken-status.json
