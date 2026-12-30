#!/bin/bash
# 30.12 (owner: "ssh root@176.97.205.33" -> "kex_exchange_identification: Connection closed",
# the same from outside NetFree): the SSH server answers the connection but never says hello.
# Idempotent repair, run from maintain.sh: when the server's own SSH does not greet locally,
# the usual causes are fixed - missing privilege-separation folder, missing or empty host keys,
# the service or its socket not running, the firewall rule. A broken sshd_config is only
# reported (never rewritten). The network settings (netplan, cloud-init) are never touched.
LOG=/var/log/yemot-ssh-guard.log
greet() { timeout 8 bash -c 'exec 3<>/dev/tcp/127.0.0.1/22 && timeout 5 head -c 8 <&3' 2>/dev/null | grep -q '^SSH-'; }
{
  echo "== $(date -u +%FT%TZ)"
  if greet; then echo "ssh greets locally - nothing to do"; exit 0; fi
  echo "ssh does not greet - repairing"
  command -v sshd >/dev/null 2>&1 || DEBIAN_FRONTEND=noninteractive apt-get install -y openssh-server
  mkdir -p /run/sshd && chmod 755 /run/sshd
  find /etc/ssh -maxdepth 1 -name 'ssh_host_*_key' -size 0 -print -delete
  ssh-keygen -A
  if ! sshd -t 2>&1; then echo "sshd_config is invalid - left as is (reported)"; exit 1; fi
  ufw allow 22/tcp >/dev/null 2>&1 || true
  systemctl enable ssh >/dev/null 2>&1 || true
  systemctl restart ssh.socket >/dev/null 2>&1 || true
  systemctl restart ssh >/dev/null 2>&1 || systemctl restart sshd >/dev/null 2>&1 || true
  sleep 3
  greet && echo "ssh greets now" || echo "ssh still silent"
} >> $LOG 2>&1
