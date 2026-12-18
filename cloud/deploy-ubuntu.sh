#!/usr/bin/env bash
# Run on Ubuntu as a sudo-capable user. Requires Node.js 24 installed.
set -euo pipefail
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
node_bin="$(command -v node || true)"
if [ -z "$node_bin" ] || [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 24 ]; then
  echo 'Install Node.js 24 LTS before running this script.' >&2; exit 1
fi
sudo install -d -m 755 /opt/building-monitor /etc/building-monitor
id building-monitor >/dev/null 2>&1 || sudo useradd --system --home /opt/building-monitor --shell /usr/sbin/nologin building-monitor
sudo install -d -o building-monitor -g building-monitor -m 750 /var/lib/building-monitor
sudo cp "$source_dir"/*.mjs "$source_dir/package.json" /opt/building-monitor/
sudo cp -R "$source_dir/public" /opt/building-monitor/
if ! sudo test -f /etc/building-monitor/server.env; then
  initial_password="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
  sudo install -m 600 /dev/null /etc/building-monitor/server.env
  printf 'BM_HOST=127.0.0.1\nBM_PORT=8787\nBM_DATA_DIR=/var/lib/building-monitor\nBM_ADMIN_PASSWORD=%s\nBM_WECOM_WEBHOOK_URL=\n' "$initial_password" | sudo tee /etc/building-monitor/server.env >/dev/null
fi
sudo tee /etc/systemd/system/building-monitor.service >/dev/null <<EOF
[Unit]
Description=Campus Building Health Monitor
After=network-online.target
[Service]
User=building-monitor
Group=building-monitor
WorkingDirectory=/opt/building-monitor
EnvironmentFile=/etc/building-monitor/server.env
ExecStart=$node_bin /opt/building-monitor/server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/building-monitor
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now building-monitor
sudo systemctl restart building-monitor
echo 'Service listens at 127.0.0.1:8787. Access through an SSH tunnel or an HTTPS reverse proxy.'
echo 'Initial credentials and Enterprise WeChat settings: sudo nano /etc/building-monitor/server.env'
