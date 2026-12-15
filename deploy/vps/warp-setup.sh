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
# (29.11: an IPv6 route learned from the router carries a countdown -
# "expires 1586sec" - that changes every second by itself; it is not a change.
# 8.12: the same for the router's own advertisements ("proto ra"): a default
# route that the provider's router adds or drops by itself is not WARP's doing
# (it stopped WARP on 8.12 13:17 for exactly that). Static routes, rules and
# links are still compared.)
netdump() { { echo "## v4 default"; ip route show default; echo "## v6 default"; ip -6 route show default | grep -v 'proto ra'; echo "## rules v4"; ip rule show; echo "## rules v6"; ip -6 rule show; echo "## links"; ip -o link show | awk -F': ' '{print $2}'; } 2>/dev/null | sed -E 's/ expires [0-9]+sec//'; }
netstate() { netdump | md5sum; }
# 15.12 (owner: extension 11 stopped for a day): on 14.12, right after a power
# cut at the provider, one address lookup came back EMPTY ("after=?"); that was
# taken as "the server's address changed", WARP was switched off for good and
# extension 11 (which downloads only through WARP) stood still. Now the lookup
# is tried on three services, three times, and only a real, different address
# counts as a change. A safety stop is also retried after an hour (still proxy
# mode only, still checked), instead of waiting for a new version of this file.
myip() { local i u ip; for i in 1 2 3; do for u in https://api.ipify.org https://ipv4.icanhazip.com https://checkip.amazonaws.com; do ip=$(curl -4 -fsS -m 8 "$u" 2>/dev/null | tr -d '[:space:]'); [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] && { echo "$ip"; return; }; done; sleep 3; done; }
[ -f /var/lib/yemot-data/warp-off ] && { status off "switched off by the owner"; exit 0; }
# After a safety stop it never tries again by itself: only a new version of
# this script (a fix) tries once more.
ME=$(md5sum "$0" | cut -c1-12)
if [ -f /var/lib/yemot-data/warp-stopped ] && [ "$(cat /var/lib/yemot-data/warp-stopped)" = "$ME" ]; then
  # Retried after an hour; three stops within a day keep it off (the owner hears it in the morning report).
  age=$(( $(date +%s) - $(stat -c %Y /var/lib/yemot-data/warp-stopped) ))
  stops=$(find /var/lib/yemot-data -maxdepth 1 -name 'warp-stop-*' -mmin -1440 2>/dev/null | wc -l)
  if [ $age -lt 3600 ] || [ "$stops" -ge 3 ]; then exit 0; fi
  rm -f /var/lib/yemot-data/warp-stopped
  systemctl enable warp-svc >/dev/null 2>&1
fi
find /var/lib/yemot-data -maxdepth 1 -name 'warp-stop-*' -mmin +1440 -delete 2>/dev/null

netdump > /var/lib/yemot-data/warp-net-before.txt; before_net=$(netstate); before_ip=$(myip)

# 1. The official client, once (unofficial ones are rate-limited by Cloudflare).
if ! command -v warp-cli >/dev/null 2>&1; then
  codename=$(. /etc/os-release; echo "${VERSION_CODENAME:-noble}")
  curl -fsSL -m 60 https://pkg.cloudflareclient.com/pubkey.gpg | gpg --yes --dearmor -o /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg || { status failed "could not get the Cloudflare key"; exit 0; }
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $codename main" > /etc/apt/sources.list.d/cloudflare-client.list
  DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1 || true
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq cloudflare-warp >/dev/null 2>&1 || { status failed "install failed"; exit 0; }
fi
systemctl enable --now warp-svc >/dev/null 2>&1; sleep 3
# 1.12: every warp-cli call has a time limit (on 1.12 one call hung, the job
# never finished, and the 15-minute timer never ran it again).
W="timeout 30 warp-cli --accept-tos"

# 2. Proxy mode first - never connect in any other mode.
$W registration show >/dev/null 2>&1 || $W registration new >/dev/null 2>&1
$W mode proxy >/dev/null 2>&1
$W proxy port 40000 >/dev/null 2>&1
if ! $W settings 2>/dev/null | grep -qi 'WarpProxy'; then
  $W disconnect >/dev/null 2>&1
  status failed "WARP is not in proxy mode - kept disconnected"
  exit 0
fi
connect_now() { $W connect >/dev/null 2>&1; for i in $(seq 1 15); do $W status 2>/dev/null | grep -qi 'Connected' && break; sleep 2; done; }
# 3. The server itself must be exactly as before (checked after every connect).
safe_or_stop() {
after_net=$(netstate); after_ip=$(myip)
if [ "$before_net" != "$after_net" ] || { [ -n "$before_ip" ] && [ -n "$after_ip" ] && [ "$after_ip" != "$before_ip" ]; }; then
  netdump > /var/lib/yemot-data/warp-net-after.txt
  $W disconnect >/dev/null 2>&1; systemctl disable --now warp-svc >/dev/null 2>&1
  echo "$ME" > /var/lib/yemot-data/warp-stopped; touch /var/lib/yemot-data/warp-stop-$(date +%s)
  d=$(diff /var/lib/yemot-data/warp-net-before.txt /var/lib/yemot-data/warp-net-after.txt | grep '^[<>]' | tr '"\\' "'/" | head -8 | tr '\n' ';')
  status failed "the server's own network changed - WARP stopped and switched off. ip before=${before_ip:-?} after=${after_ip:-?}. diff: $d"
  exit 0
fi
}
proxy_ok() { curl -fsS -m 20 -x socks5h://127.0.0.1:40000 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null | grep -q 'warp=on'; }
proxy_mode() { $W mode proxy >/dev/null 2>&1; $W proxy port 40000 >/dev/null 2>&1; $W settings 2>/dev/null | grep -qi 'WarpProxy'; }
connect_now; safe_or_stop

# 4. Does the proxy really leave through Cloudflare? 1.12: if not, it heals
# itself in steps (reconnect; restart the WARP service; a new free
# registration), each step in proxy mode only and checked for safety.
how=""
if ! proxy_ok; then
  $W disconnect >/dev/null 2>&1; sleep 3; connect_now; safe_or_stop; proxy_ok && how="reconnected"
fi
if [ -z "$how" ] && ! proxy_ok; then
  $W disconnect >/dev/null 2>&1; systemctl restart warp-svc >/dev/null 2>&1; sleep 5
  if proxy_mode; then connect_now; safe_or_stop; proxy_ok && how="service restarted"; else $W disconnect >/dev/null 2>&1; fi
fi
if [ -z "$how" ] && ! proxy_ok; then
  $W disconnect >/dev/null 2>&1; $W registration delete >/dev/null 2>&1; $W registration new >/dev/null 2>&1
  if proxy_mode; then connect_now; safe_or_stop; proxy_ok && how="new registration"; else $W disconnect >/dev/null 2>&1; fi
fi
# 5. 1.12: the small check above can pass while no YouTube DATA flows (every
# download stalled for hours). So YouTube's own page must really arrive through
# the proxy; if not (or the app asked for it: warp-heal-request), reconnect,
# then restart the WARP service (a new registration only by the 6.12 rule above).
yt_ok() { n=$(curl -sS -m 25 -o /dev/null -w '%{size_download}' -x socks5h://127.0.0.1:40000 https://www.youtube.com/ 2>/dev/null); [ "${n:-0}" -gt 100000 ] 2>/dev/null; }
# 6.12 (owner): YouTube marks WARP addresses too. When the app asks again
# within 3 hours of the last heal (a reconnect did not help), the next step is a
# NEW free WARP registration (a fresh identity and address) - at most once in
# 12 hours, proxy mode only, checked for safety like every other step.
D=/var/lib/yemot-data; now_s=$(date +%s)
last_heal=$(cat "$D/warp-heal-last" 2>/dev/null || echo 0); last_reg=$(cat "$D/warp-newreg-last" 2>/dev/null || echo 0)
case "$last_heal$last_reg" in *[!0-9]*) last_heal=0; last_reg=0;; esac
if proxy_ok && [ -f "$D/warp-heal-request" ] && [ $((now_s - last_heal)) -lt 10800 ] && [ $((now_s - last_reg)) -gt 43200 ]; then
  rm -f "$D/warp-heal-request"; echo "$now_s" > "$D/warp-heal-last"; echo "$now_s" > "$D/warp-newreg-last"
  $W disconnect >/dev/null 2>&1; $W registration delete >/dev/null 2>&1; $W registration new >/dev/null 2>&1
  if proxy_mode; then connect_now; safe_or_stop; else $W disconnect >/dev/null 2>&1; fi
  if proxy_ok && yt_ok; then how="new registration (YouTube marked WARP again within 3 h)"; fi
fi
if proxy_ok && { [ -f /var/lib/yemot-data/warp-heal-request ] || ! yt_ok; }; then
  [ -f /var/lib/yemot-data/warp-heal-request ] && echo "$now_s" > "$D/warp-heal-last"
  rm -f /var/lib/yemot-data/warp-heal-request
  $W disconnect >/dev/null 2>&1; sleep 3; connect_now; safe_or_stop
  if proxy_ok && yt_ok; then how="reconnected (YouTube data was not flowing)"; else
    $W disconnect >/dev/null 2>&1; systemctl restart warp-svc >/dev/null 2>&1; sleep 5
    if proxy_mode; then connect_now; safe_or_stop; fi
    if proxy_ok && yt_ok; then how="service restarted (YouTube data was not flowing)"; else how="YouTube data still not flowing through the proxy"; fi
  fi
fi
# 7. 7.12: proxy mode works ONLY on Cloudflare's MASQUE tunnel ("Proxy mode only
# supports MASQUE" - seen on the server 6.12 22:39 when WireGuard was tried for
# a speed comparison), so MASQUE is kept set; nothing is compared any more.
if $W settings 2>/dev/null | grep -i 'protocol' | grep -qi 'wireguard'; then
  $W tunnel protocol set MASQUE >/dev/null 2>&1; $W disconnect >/dev/null 2>&1; sleep 2
  if proxy_mode; then connect_now; safe_or_stop; fi
  for i in 1 2 3 4 5 6; do proxy_ok && break; sleep 5; done
fi
# The speed through the proxy, measured once a day (25 MB from Cloudflare).
pdetail=""
last_speed=$(stat -c %Y "$D/warp-speed" 2>/dev/null || echo 0)
if proxy_ok && [ $(( $(date +%s) - last_speed )) -gt 86400 ]; then
  sp=$(curl -sS -m 40 -o /dev/null -w '%{speed_download}' -x socks5h://127.0.0.1:40000 'https://speed.cloudflare.com/__down?bytes=25000000' 2>/dev/null | cut -d. -f1)
  echo "$(( ${sp:-0} * 8 / 1000000 )) Mbit/s on $(date -u +%F)" > "$D/warp-speed"
fi
[ -f "$D/warp-speed" ] && pdetail="speed $(cat "$D/warp-speed")"
# 1.12: right after a reconnect the proxy may need a few seconds more.
proxy_ok || for i in 1 2 3 4 5 6; do sleep 5; proxy_ok && break; done
if proxy_ok; then
  status ok "proxy socks5://127.0.0.1:40000 leaves through Cloudflare; server address unchanged${how:+ (healed: $how)}${pdetail:+; $pdetail}"
else
  status failed "proxy not answering through Cloudflare (reconnect, service restart and new registration tried)"
fi
