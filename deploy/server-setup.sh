#!/usr/bin/env bash
# Prepares an Ubuntu server and (re)starts the control system. Safe to run again: it never
# overwrites existing secrets. Runs as root from /opt/platform (the deploy workflow copies it there).
#
#   API_IMAGE=ghcr.io/owner/repo-api:latest bash /opt/platform/server-setup.sh
set -euo pipefail
APP_DIR=/opt/platform
cd "$APP_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | sh
fi

# Only SSH and the web ports are open (TD §11).
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

# The server's public IPv4 address: the host's metadata service first (DigitalOcean), then public lookups. An answer
# counts only when it is a dotted IPv4: another host's metadata path can answer 200 with a page or nothing, and an empty
# address made SITE_ADDRESS ".sslip.io", for which Caddy can get no certificate.
public_ip() {
  local candidate
  for candidate in \
    "$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null || true)" \
    "$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)" \
    "$(curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)"; do
    if [[ "$candidate" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] \
      && [ "${BASH_REMATCH[1]}" -le 255 ] && [ "${BASH_REMATCH[2]}" -le 255 ] \
      && [ "${BASH_REMATCH[3]}" -le 255 ] && [ "${BASH_REMATCH[4]}" -le 255 ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

mkdir -p backups downloads
if [ ! -f .env ]; then
  echo "Writing $APP_DIR/.env with new secrets..."
  ip=$(public_ip) || { echo "Could not find this server's public IP: write SITE_ADDRESS in $APP_DIR/.env by hand." >&2; exit 1; }
  secret() { openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48; }
  key=$(openssl genpkey -algorithm ed25519 | awk 'NF { printf "%s\\n", $0 }')
  umask 077
  cat > .env <<ENV
# Written by server-setup.sh. Keep this file secret and backed up: LICENSE_PRIVATE_KEY signs every
# desktop license, and losing it means every PC has to sign in again.
SITE_ADDRESS=${ip//./-}.sslip.io
POSTGRES_PASSWORD=$(secret)
JWT_SECRET=$(secret)
LICENSE_PRIVATE_KEY='${key}'
ALLOW_REGISTRATION=true
ENV
fi

# An .env written with no address (a missing line, an empty value or ".sslip.io") is repaired from the server's own IP.
# A value with a real domain in it, alone or in a list, is left as it is.
case "$(grep '^SITE_ADDRESS=' .env | cut -d= -f2-)" in
  ""|.sslip.io)
    ip=$(public_ip) || { echo "SITE_ADDRESS in $APP_DIR/.env is empty and the public IP is unknown." >&2; exit 1; }
    if grep -q '^SITE_ADDRESS=' .env; then
      sed -i "s#^SITE_ADDRESS=.*#SITE_ADDRESS=${ip//./-}.sslip.io#" .env
    else
      echo "SITE_ADDRESS=${ip//./-}.sslip.io" >> .env
    fi
    echo "SITE_ADDRESS repaired: ${ip//./-}.sslip.io"
    ;;
esac

# The deploy workflow drops the Claude API key here (from the ANTHROPIC_API_KEY repository secret).
if [ -f .anthropic-key ]; then
  anthropic_key=$(tr -d '\r\n' < .anthropic-key)
  rm -f .anthropic-key
  umask 077
  { grep -v '^ANTHROPIC_API_KEY=' .env || true; echo "ANTHROPIC_API_KEY=${anthropic_key}"; } > .env.new
  mv .env.new .env
  echo "Claude API key updated."
fi

# The admin dashboard's owner sign-in (ADMIN_EMAIL / ADMIN_PASSWORD repository secrets), line by line.
if [ -f .admin-credentials ]; then
  admin_email=$(sed -n 1p .admin-credentials | tr -d '\r')
  admin_password=$(sed -n 2p .admin-credentials | tr -d '\r')
  rm -f .admin-credentials
  case "$admin_password" in
    *"'"*) echo "ADMIN_PASSWORD must not contain a single quote ('); the admin sign-in was not changed." >&2 ;;
    *)
      umask 077
      { grep -v -e '^ADMIN_EMAIL=' -e '^ADMIN_PASSWORD=' .env || true
        echo "ADMIN_EMAIL=${admin_email}"
        echo "ADMIN_PASSWORD='${admin_password}'"; } > .env.new
      mv .env.new .env
      echo "Admin sign-in updated."
      ;;
  esac
fi

# Telegram remote control: the keys are made once and kept; the bot's token and name come from the TELEGRAM_BOT_TOKEN /
# TELEGRAM_BOT_USERNAME repository secrets (docs/remote-control.md).
umask 077
for generated in REMOTE_ENCRYPTION_KEY TELEGRAM_WEBHOOK_SECRET; do
  grep -q "^${generated}=" .env || echo "${generated}=$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)" >> .env
done
if [ -f .telegram-credentials ]; then
  telegram_token=$(sed -n 1p .telegram-credentials | tr -d '\r')
  telegram_name=$(sed -n 2p .telegram-credentials | tr -d '\r')
  rm -f .telegram-credentials
  { grep -v -e '^TELEGRAM_BOT_TOKEN=' -e '^TELEGRAM_BOT_USERNAME=' .env || true
    echo "TELEGRAM_BOT_TOKEN=${telegram_token}"
    echo "TELEGRAM_BOT_USERNAME=${telegram_name}"; } > .env.new
  mv .env.new .env
  echo "Telegram bot updated."
fi

# The website's address (the SITE_URL repository variable): where "Open the cabinet" in the app and the card payments' return
# lead. Without the variable a SITE_URL already in .env is left alone (an address set by hand there keeps working), except the old
# example address, which was never the real site and is dropped, so the address in docker-compose.yml applies.
if [ -f .site-url ]; then
  site_url=$(sed -n 1p .site-url | tr -d '\r' | sed -e 's#^[[:space:]]*##' -e 's#[[:space:]]*$##' -e 's#/*$##')
  rm -f .site-url
  if ! printf '%s' "$site_url" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^[:space:]"'"'"']*)?$'; then
    echo "The SITE_URL variable must be an address like https://example.uz (got: '${site_url}'). Fix it under Settings -> Secrets and variables -> Actions -> Variables." >&2
    exit 1
  fi
  { grep -v '^SITE_URL=' .env || true
    echo "SITE_URL=${site_url}"; } > .env.new
  mv .env.new .env
  echo "Site address updated."
elif grep -Eq '^SITE_URL=["'"'"']?https://1c-integration\.vercel\.app/*["'"'"']?[[:space:]]*$' .env; then
  { grep -v '^SITE_URL=' .env || true; } > .env.new
  mv .env.new .env
  echo "Dropped an old SITE_URL that was not the real site."
fi

# The CRM's bot (docs/crm.md) and the Google key for importing sheets, from the CRM_BOT_TOKEN / CRM_BOT_USERNAME and
# GOOGLE_SERVICE_ACCOUNT_JSON repository secrets.
if [ -f .crm-credentials ]; then
  crm_token=$(sed -n 1p .crm-credentials | tr -d '\r')
  crm_name=$(sed -n 2p .crm-credentials | tr -d '\r')
  rm -f .crm-credentials
  { grep -v -e '^CRM_BOT_TOKEN=' -e '^CRM_BOT_USERNAME=' .env || true
    echo "CRM_BOT_TOKEN=${crm_token}"
    echo "CRM_BOT_USERNAME=${crm_name}"; } > .env.new
  mv .env.new .env
  echo "CRM bot updated."
fi
if [ -f .google-credentials ]; then
  google_json=$(tr -d '\r\n' < .google-credentials)
  rm -f .google-credentials
  { grep -v '^GOOGLE_SERVICE_ACCOUNT_JSON=' .env || true
    echo "GOOGLE_SERVICE_ACCOUNT_JSON='${google_json}'"; } > .env.new
  mv .env.new .env
  echo "Google service account updated."
fi

if [ -n "${API_IMAGE:-}" ]; then
  grep -q '^API_IMAGE=' .env && sed -i "s#^API_IMAGE=.*#API_IMAGE=${API_IMAGE}#" .env || echo "API_IMAGE=${API_IMAGE}" >> .env
fi

# SITE_ADDRESS may hold several addresses ("api.example.com, 1-2-3-4.sslip.io"). The Mini App's link and the Telegram webhook
# need ONE host: PUBLIC_HOST, the first address that answers over HTTPS (set again below once one is known to answer).
sites=$(grep '^SITE_ADDRESS=' .env | cut -d= -f2- | tr ',' ' ' | sed -e 's#https\?://##g' -e 's#/*\( \|$\)#\1#g')
set_public_host() {
  ( umask 077; { grep -v '^PUBLIC_HOST=' .env || true; echo "PUBLIC_HOST=$1"; } > .env.new )
  mv .env.new .env
}
if ! grep -q '^PUBLIC_HOST=.' .env; then
  set_public_host "$(echo $sites | awk '{print $1}')"
fi

docker compose pull --quiet api postgres caddy backup 2>/dev/null || docker compose pull api postgres caddy backup
docker compose up -d --remove-orphans
docker image prune -f >/dev/null

echo "Waiting for the control system at: $sites ..."
for _ in $(seq 1 60); do
  for site in $sites; do
    if curl -fsS --max-time 10 "https://${site}/health" >/dev/null 2>&1; then
      echo "OK: the control system answers at https://${site}"
      # The API was started with the host chosen before; if another one is the one that answers, use that.
      if [ "$site" != "$(grep '^PUBLIC_HOST=' .env | cut -d= -f2-)" ]; then
        set_public_host "$site"
        docker compose up -d
      fi
      exit 0
    fi
  done
  sleep 5
done
echo "The API did not answer over HTTPS yet. Check: docker compose -f $APP_DIR/docker-compose.yml logs --tail 50"
exit 1
