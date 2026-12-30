#!/bin/bash
# VPS self-report (15.12): the address of the server stopped answering from
# outside on 14.12 while the server kept running, and every check of ours goes
# through that address. This report goes OUT (GitHub workflow server-report)
# after each maintenance run: addresses, services, WARP, ports, firewall, and
# whether the server reaches itself by its public address. Names and states
# only - no setting values except the public addresses.
T=$(grep -E '^GITHUB_DISPATCH_TOKEN=' /opt/yemot/main.env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"')
[ -n "$T" ] || exit 0
R=$( {
  echo "time: $(date -u +%FT%TZ)  up: $(uptime -p)"
  echo "version main: $(git -C /opt/yemot/main rev-parse --short HEAD 2>/dev/null)  ext2: $(git -C /opt/yemot/ext2 rev-parse --short HEAD 2>/dev/null)"
  echo "ipify (direct): $(curl -4 -fsS -m 10 https://api.ipify.org 2>&1)"
  echo "host addresses: $(hostname -I)"
  echo "default routes:"; ip -4 route show default; ip -6 route show default 2>/dev/null | head -3
  echo "interfaces:"; ip -br addr
  echo "PUBLIC_BASE_URL main: $(grep -E '^PUBLIC_BASE_URL=' /opt/yemot/main.env | cut -d= -f2- | tr -d '"')"
  echo "PUBLIC_BASE_URL ext2: $(grep -E '^PUBLIC_BASE_URL=' /opt/yemot/ext2.env | cut -d= -f2- | tr -d '"')"
  echo "caddy hosts: $(grep -Eo '[a-z0-9.-]+\.sslip\.io' /etc/caddy/Caddyfile 2>/dev/null | sort -u | tr '\n' ' ')"
  for u in yemot-main yemot-ext2 caddy warp-svc yemot-update.timer yemot-warp.timer ufw; do echo "$u: $(systemctl is-active $u 2>&1)"; done
  echo "warp: $(warp-cli --accept-tos status 2>&1 | tr '\n' ' ' | head -c 200)  mode: $(warp-cli --accept-tos settings 2>/dev/null | grep -iE 'mode' | tr '\n' ' ' | head -c 200)"
  echo "listening:"; ss -ltnp 2>/dev/null | grep -E ':(80|443|3000|3001|3002) ' | awk '{print $4, $6}' | cut -c1-120
  echo "ssh: $(systemctl is-active ssh 2>&1) socket: $(systemctl is-active ssh.socket 2>&1) enabled: $(systemctl is-enabled ssh 2>&1)"
  echo "ssh listen :22: $(ss -ltnp 2>/dev/null | grep -E ':22 ' | awk '{print $4, $6}' | tr '\n' ' ' | cut -c1-200)"
  echo "ssh local greeting: $(timeout 8 bash -c 'exec 3<>/dev/tcp/127.0.0.1/22 && timeout 5 head -c 40 <&3' 2>&1 | tr -d '\r\n' | head -c 60)"
  echo "sshd -t: $(sshd -t 2>&1 | head -3 | tr '\n' ' ' | cut -c1-200)  host keys: $(ls /etc/ssh/ssh_host_*_key 2>/dev/null | wc -l)  /run/sshd: $(test -d /run/sshd && echo yes || echo no)"
  echo "fail2ban: $(systemctl is-active fail2ban 2>&1)  hosts.deny lines: $(grep -cvE '^\s*(#|$)' /etc/hosts.deny 2>/dev/null)"
  echo "ssh journal (last 8):"; journalctl -u ssh -u ssh.socket --since '-2d' --no-pager 2>/dev/null | tail -8 | cut -c1-200
  echo "ssh guard (last 6):"; tail -6 /var/log/yemot-ssh-guard.log 2>/dev/null
  echo "ufw: $(ufw status 2>&1 | head -8 | tr '\n' ' ')"
  echo "iptables INPUT policy: $(iptables -S INPUT 2>/dev/null | head -3 | tr '\n' ' ')"
  echo "nft tables: $(nft list tables 2>/dev/null | tr '\n' ' ')"
  u=$(grep -E '^PUBLIC_BASE_URL=' /opt/yemot/main.env | cut -d= -f2- | tr -d '"')
  echo "local 127.0.0.1:3000/health: $(curl -s -m 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/health)"
  echo "self by public address $u/health: $(curl -s -m 15 -o /dev/null -w '%{http_code}' "$u/health" 2>&1)"
  echo "sms to mail (last 6, counts only):"; journalctl -u yemot-main -u yemot-ext2 --since '-30min' --no-pager 2>/dev/null | grep -F '[SMS_MAIL]' | tail -6 | cut -c1-200
  echo "caddy errors (last 6):"; journalctl -u caddy --since '-6h' --no-pager 2>/dev/null | grep -iE 'error|fail' | tail -6 | cut -c1-220
  echo "network events (last 8):"; journalctl --since '-3d' --no-pager 2>/dev/null | grep -iE 'warp|dhcp|link (up|down)|carrier|address' | tail -8 | cut -c1-200
} 2>&1 | head -c 40000 )
TXT=$(printf '%s' "$R" | gzip -9 | base64 -w0)
IPN=$(curl -4 -fsS -m 10 https://api.ipify.org 2>/dev/null)
jq -n --arg t "$TXT" --arg ti "$(date -u +%m-%dT%H:%M) $IPN" '{ref:"main",inputs:{title:$ti,text:$t}}' |
  curl -s -m 30 -o /dev/null -w '%{http_code}\n' -X POST -H "Authorization: Bearer $T" -H 'accept: application/vnd.github+json' -H 'content-type: application/json' \
    --data-binary @- https://api.github.com/repos/d0556738176-svg/yemot-gemini-server/actions/workflows/server-report.yml/dispatches
