#!/usr/bin/env bash
# Owner, 29.11 (approved): YouTube blocks the server's own address ("Sign in
# to confirm you're not a bot"). Cloudflare WARP (free, official client) gives
# the YouTube downloads ONLY a Cloudflare address, as a local proxy on
# 127.0.0.1:40000. Nothing else on the server goes through it.
#
# SAFETY (owner's rule: never touch the server's network settings):
#  - WARP is put in PROXY mode BEFORE it ever connects; it never connects in
#    its full mode (that one moves all the server's traffic).
#  - The server's routes and its outside address are compared before and
#    after; on any difference WARP is disconnected and switched off at once.
#  - Nothing here edits netplan, cloud-init or any network file.
# Idempotent: runs after every update and every 15 minutes (reconnects).
# Status for the apps: /var/lib/yemot-data/warp-status.json
set -u
STATUS=/var/lib/yemot-data/warp-status.json
mkdir -p /var/lib/yemot-data
status() { printf '{"state":"%s","at":"%s","detail":"%s"}\n' "$1" "$(date -u +%FT%TZ)" "$2" > "$STATUS"; logger -t yemot-warp "$1: $2"; }
netstate() { { ip route show default; ip -6 route show default; ip rule show; } 2>/dev/null | md5sum; }
myip() { curl -4 -fsS -m 10 https://api.ipify.org 2>/dev/null; }
[ -f /var/lib/yemot-data/warp-off ] && { status off "switched off by the owner"; exit 0; }

before_net=$(netstate); before_ip=$(myip)

# 1. The official client, once (unofficial ones are rate-limited by Cloudflare).
if ! command -v warp-cli >/dev/null 2>&1; then
  codename=$(. /etc/os-release; echo "${VERSION_CODENAME:-noble}")
  curl -fsSL -m 60 https://pkg.cloudflareclient.com/pubkey.gpg | gpg --yes --dearmor -o /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg || { status failed "could not get the Cloudflare key"; exit 0; }
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $codename main" > /etc/apt/sources.list.d/cloudflare-client.list
  DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1 || true
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq cloudflare-warp >/dev/null 2>&1 || { status failed "install failed"; exit 0; }
fi
systemctl enable --now warp-svc >/dev/null 2>&1; sleep 3
W="warp-cli --accept-tos"

# 2. Proxy mode first - never connect in any other mode.
$W registration show >/dev/null 2>&1 || $W registration new >/dev/null 2>&1
$W mode proxy >/dev/null 2>&1
$W proxy port 40000 >/dev/null 2>&1
if ! $W settings 2>/dev/null | grep -qi 'WarpProxy'; then
  $W disconnect >/dev/null 2>&1
  status failed "WARP is not in proxy mode - kept disconnected"
  exit 0
fi
$W connect >/dev/null 2>&1
for i in $(seq 1 15); do $W status 2>/dev/null | grep -qi 'Connected' && break; sleep 2; done

# 3. The server itself must be exactly as before.
after_net=$(netstate); after_ip=$(myip)
if [ "$before_net" != "$after_net" ] || { [ -n "$before_ip" ] && [ "$after_ip" != "$before_ip" ]; }; then
  $W disconnect >/dev/null 2>&1; systemctl disable --now warp-svc >/dev/null 2>&1
  status failed "the server's own network changed - WARP stopped and switched off"
  exit 0
fi

# 4. Does the proxy really leave through Cloudflare?
if curl -fsS -m 20 -x socks5h://127.0.0.1:40000 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null | grep -q 'warp=on'; then
  status ok "proxy socks5://127.0.0.1:40000 leaves through Cloudflare; server address unchanged"
else
  status failed "proxy not answering through Cloudflare"
fi
