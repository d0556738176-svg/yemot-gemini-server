#!/bin/bash
# The server's addresses follow its current public IP (owner's rule 1, 18.11;
# 15.12: Empire moved the server to 176.97.205.33 and every Yemot link still
# pointed at the old 176.97.205.41, so the whole phone line was cut until a
# manual fix). Run by the updater every few minutes and after each boot:
#   - Caddy serves main./ext2.<current-ip>.sslip.io (old hosts kept as backup)
#   - PUBLIC_BASE_URL / RENDER_EXTERNAL_URL of both apps and every setting that
#     named the old sslip hosts move to the new ones
#   - both apps restart, and at start they point every Yemot extension at the
#     new address by themselves.
# The network settings (netplan, cloud-init) are never touched (rule 2).
# Nothing changes when the IP cannot be read or is not a public IPv4 address.
set -u
ROOT=/opt/yemot
STATE=/var/lib/yemot-data/ip-follow.json
mkdir -p /var/lib/yemot-data
IP=""
for u in https://api.ipify.org https://ipv4.icanhazip.com https://checkip.amazonaws.com; do
  IP=$(curl -4 -fsS -m 8 "$u" 2>/dev/null | tr -d '[:space:]')
  [[ "$IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] && break || IP=""
done
[ -n "$IP" ] || exit 0
case "$IP" in 10.*|127.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*) exit 0;; esac
# The address must be the machine's own (on an interface), so a lookup that
# went out some other way (a proxy) never moves the line.
hostname -I 2>/dev/null | tr ' ' '\n' | grep -qx "$IP" || {
  # Some hosts give the public address through NAT only: accept it when it
  # answers our own app through Caddy (checked below after Caddy knows it).
  NAT=1; }
DASH=${IP//./-}
MAIN_HOST="main.$DASH.sslip.io"; EXT2_HOST="ext2.$DASH.sslip.io"
cur=$(grep -E '^PUBLIC_BASE_URL=' $ROOT/main.env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' | sed -E 's#^https?://##; s#/.*##')
[ "$cur" = "$MAIN_HOST" ] && exit 0
logger -t yemot-ip "public address is $IP; apps still use ${cur:-nothing} - moving to $MAIN_HOST"

# 1. Caddy: add the new hosts, keep every old one.
CF=/etc/caddy/Caddyfile
changed_caddy=0
grep -qF "$MAIN_HOST" $CF 2>/dev/null || { printf '%s {\n  reverse_proxy 127.0.0.1:3000\n}\n' "$MAIN_HOST" >> $CF; changed_caddy=1; }
grep -qF "$EXT2_HOST" $CF 2>/dev/null || { printf '%s {\n  reverse_proxy 127.0.0.1:3001\n}\n' "$EXT2_HOST" >> $CF; changed_caddy=1; }
if [ $changed_caddy = 1 ]; then
  if caddy validate --config $CF --adapter caddyfile >/dev/null 2>&1; then systemctl reload caddy 2>/dev/null || systemctl restart caddy
  else logger -t yemot-ip "Caddyfile did not validate after adding $MAIN_HOST - addresses not moved"; exit 1; fi
fi
# NAT case: the new address must reach our own app through Caddy before anything moves.
if [ "${NAT:-0}" = 1 ]; then
  ok=0; for i in $(seq 1 20); do [ "$(curl -s -m 8 -o /dev/null -w '%{http_code}' https://$MAIN_HOST/health)" = 200 ] && { ok=1; break; }; sleep 6; done
  [ $ok = 1 ] || { logger -t yemot-ip "$MAIN_HOST does not answer yet - addresses not moved"; exit 0; }
fi

# 2. Settings: every old sslip host of ours becomes the new one.
for app in main ext2; do
  f=$ROOT/$app.env; [ -f "$f" ] || continue
  cp -p "$f" "$f.before-ip-$DASH" 2>/dev/null
  sed -i -E "s#https://main\.[0-9]+-[0-9]+-[0-9]+-[0-9]+\.sslip\.io#https://$MAIN_HOST#g; s#https://ext2\.[0-9]+-[0-9]+-[0-9]+-[0-9]+\.sslip\.io#https://$EXT2_HOST#g" "$f"
  host=$MAIN_HOST; [ $app = ext2 ] && host=$EXT2_HOST
  for k in PUBLIC_BASE_URL RENDER_EXTERNAL_URL; do
    grep -v "^$k=" "$f" > "$f.n"; echo "$k=\"https://$host\"" >> "$f.n"; mv "$f.n" "$f"
  done
  chmod 600 "$f" "$f.before-ip-$DASH" 2>/dev/null
done

# 3. Restart: each app points its Yemot extensions at the new address at start.
systemctl restart yemot-main yemot-ext2
ok=0; for i in $(seq 1 60); do sleep 3; curl -sf -m 4 http://127.0.0.1:3000/health >/dev/null && curl -sf -m 4 http://127.0.0.1:3001/health >/dev/null && { ok=1; break; }; done
pub=$(curl -s -m 15 -o /dev/null -w '%{http_code}' https://$MAIN_HOST/health)
printf '{"ip":"%s","from":"%s","to":"%s","appsUp":%s,"publicHealth":"%s","at":"%s"}\n' "$IP" "${cur:-}" "$MAIN_HOST" "$([ $ok = 1 ] && echo true || echo false)" "$pub" "$(date -u +%FT%TZ)" > $STATE
logger -t yemot-ip "moved to $MAIN_HOST (apps up: $ok, public health: $pub)"
# The outward report (no secrets), so the move can be seen from outside.
(sleep 60; bash $ROOT/main/deploy/vps/self-report.sh >/dev/null 2>&1) &
exit 0
