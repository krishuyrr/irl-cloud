#!/usr/bin/env bash
set -euo pipefail

echo "=== CloudRelay Studio: Free Cloud Server Installer ==="

if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y curl ffmpeg git build-essential
fi

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 22 ]; then
  echo "Installing Node.js 22..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

npm install
npm run build

if ! command -v pm2 >/dev/null 2>&1; then
  sudo npm install -g pm2
fi

NODE_ENV=production pm2 start npm --name cloudrelay -- start
pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u "$USER" --hp "$HOME" || true

# Open firewall ports if UFW is active
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow 3000/tcp || true
  sudo ufw allow 9000/udp || true
fi

echo ""
echo "CloudRelay Studio is running 24/7!"
echo "Open dashboard at: http://$(curl -s ifconfig.me || echo 'YOUR_SERVER_IP'):3000"
