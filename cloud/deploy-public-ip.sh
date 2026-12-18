#!/usr/bin/env bash
# Usage: sudo bash deploy-public-ip.sh PUBLIC_IPV4 /path/to/verified/caddy
# Run from a staged cloud source tree after its tests and Caddy checksum pass.
set -euo pipefail
test "$(id -u)" -eq 0 || { echo 'Run with sudo.' >&2; exit 1; }
public_ip="${1:?Public IPv4 is required}"
caddy_binary="${2:?Checksum-verified Caddy binary is required}"
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
python3 -c 'import ipaddress,sys; assert ipaddress.ip_address(sys.argv[1]).version == 4' "$public_ip"
test -x "$caddy_binary"
test -f /etc/building-monitor/server.env
test -f /var/lib/building-monitor/monitor.db
backup_dir="/var/lib/building-monitor/backups/public-deploy-$(date +%Y%m%d-%H%M%S)"
install -d -m 700 "$backup_dir"
cp -p /etc/building-monitor/server.env "$backup_dir/server.env"
cp -p /etc/systemd/system/building-monitor.service "$backup_dir/building-monitor.service"
tar -czf "$backup_dir/service-code.tar.gz" -C /opt building-monitor
python3 - "$backup_dir" <<'PY'
import sqlite3,sys,os,json
folder=sys.argv[1]
source=sqlite3.connect('/var/lib/building-monitor/monitor.db')
target=sqlite3.connect(folder+'/monitor-before.db')
source.backup(target)
counts={t:source.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in ['users','buildings','devices','samples','alerts','actions','audit','notifications','deliveries']}
with open(folder+'/counts-before.json','w') as f:json.dump(counts,f)
source.close();target.close()
os.chmod(folder+'/monitor-before.db',0o600)
PY
if test -f /etc/caddy/Caddyfile; then cp -p /etc/caddy/Caddyfile "$backup_dir/Caddyfile.before"; fi
if test -f /etc/systemd/system/caddy.service; then cp -p /etc/systemd/system/caddy.service "$backup_dir/caddy.service.before"; fi
id caddy >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/caddy --shell /usr/sbin/nologin caddy
install -d -m 755 /etc/caddy
install -d -o caddy -g caddy -m 700 /var/lib/caddy
install -m 755 "$caddy_binary" /usr/local/bin/caddy
install -m 644 "$source_dir/Caddyfile.ip" /etc/caddy/Caddyfile
sed "s/BM_PUBLIC_IP=154.8.173.152/BM_PUBLIC_IP=$public_ip/" "$source_dir/caddy-ip.service" > /etc/systemd/system/caddy.service
chmod 644 /etc/systemd/system/caddy.service
runuser -u caddy -- env BM_PUBLIC_IP="$public_ip" XDG_DATA_HOME=/var/lib/caddy XDG_CONFIG_HOME=/var/lib/caddy/config /usr/local/bin/caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
restore_backend() {
  tar -xzf "$backup_dir/service-code.tar.gz" -C /opt
  cp -p "$backup_dir/server.env" /etc/building-monitor/server.env
  systemctl restart building-monitor
}
trap 'restore_backend' ERR
systemctl stop building-monitor
install -d -m 755 /opt/building-monitor /opt/building-monitor/public
install -m 644 "$source_dir"/*.mjs "$source_dir/package.json" /opt/building-monitor/
install -m 644 "$source_dir"/public/* /opt/building-monitor/public/
systemctl daemon-reload
systemctl enable building-monitor caddy
systemctl restart building-monitor
for attempt in 1 2 3 4 5; do
  if curl -fsS http://127.0.0.1:8787/api/health; then break; fi
  if test "$attempt" -eq 5; then false; fi
  sleep 1
done
systemctl start caddy
systemctl is-active building-monitor caddy
trap - ERR
printf '\nBackup: %s\nAwait public certificate issuance before enabling BM_PUBLIC_ORIGIN and secure cookies.\n' "$backup_dir"
