#!/usr/bin/env bash
# Aplica os domínios app./api.escaladormusical.com.br no servidor.
# Uso (com o usuário ubuntu):  sudo bash /opt/escalador-musical/deploy/aplicar-dominio.sh
set -euo pipefail

APP_DOMAIN="app.escaladormusical.com.br"
API_DOMAIN="api.escaladormusical.com.br"
PROJ="/opt/escalador-musical"
WEB="/var/www/escalador-musical"
SITE="/etc/nginx/sites-available/escalador-musical"
RUN_USER="deploy"
CERT_EMAIL="${CERT_EMAIL:-marioruler7@gmail.com}"

[ "$(id -u)" -eq 0 ] || { echo "Rode com sudo."; exit 1; }

echo "== 1. Conferindo DNS =="
IP_PUBLICO=$(curl -4 -s https://ifconfig.me || true)
for d in "$APP_DOMAIN" "$API_DOMAIN"; do
  r=$(getent ahostsv4 "$d" | awk '{print $1; exit}' || true)
  echo "$d -> ${r:-SEM REGISTRO} (servidor: $IP_PUBLICO)"
  if [ -z "$r" ]; then echo "Crie o registro A de $d apontando para $IP_PUBLICO e rode de novo."; exit 1; fi
  if [ -n "$IP_PUBLICO" ] && [ "$r" != "$IP_PUBLICO" ]; then echo "$d não aponta para este servidor."; exit 1; fi
done

echo "== 2. Nginx =="
[ -f "$SITE" ] && cp "$SITE" "/root/escalador-musical.nginx.$(date +%Y%m%d%H%M%S).bak"
cat > "$SITE" <<NGINX
server {
    listen 80;
    server_name $APP_DOMAIN;
    root $WEB;
    index index.html;

    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    location /assets/ {
        try_files \$uri =404;
        expires 30d;
    }
    location = /index.html {
        add_header Cache-Control "no-cache";
    }
    location / {
        try_files \$uri \$uri/ /index.html;
    }
}

server {
    listen 80;
    server_name $API_DOMAIN;
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:3333;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 10s;
        proxy_read_timeout 90s;
        proxy_send_timeout 90s;
    }
}
NGINX
ln -sfn "$SITE" /etc/nginx/sites-enabled/escalador-musical
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

echo "== 3. Certificado Let's Encrypt =="
certbot --nginx --non-interactive --agree-tos -m "$CERT_EMAIL" \
  -d "$APP_DOMAIN" -d "$API_DOMAIN" --redirect
nginx -t && systemctl reload nginx

echo "== 4. CORS do Gerenciador =="
CFG="$PROJ/ApiGerenciador/config-apigerenciador.js"
sed -i -E "s#^export const ADDRESS_WEB *=.*#export const ADDRESS_WEB = 'https://$APP_DOMAIN'#" "$CFG"
grep -n "ADDRESS_WEB" "$CFG"

echo "== 5. Build do frontend =="
sudo -iu "$RUN_USER" bash -lc "cd $PROJ && npm ci && npm run build"
grep -rq "$API_DOMAIN" "$PROJ/dist/assets/" || { echo "O build não contém $API_DOMAIN. Confira o .env.production."; exit 1; }
rsync -a --delete "$PROJ/dist/" "$WEB/"
chown -R www-data:www-data "$WEB"

echo "== 6. Reiniciando as APIs =="
sudo -iu "$RUN_USER" bash -lc "pm2 reload api-gerenciador && pm2 save"

echo "== 7. Testes =="
curl -s -o /dev/null -w "app: %{http_code}\n" "https://$APP_DOMAIN/"
curl -s -o /dev/null -w "api /chave-publica: %{http_code}\n" "https://$API_DOMAIN/chave-publica"
curl -s -I -H "Origin: https://$APP_DOMAIN" "https://$API_DOMAIN/chave-publica" | grep -i "access-control-allow-origin" || true

echo
echo "Pronto. Abra https://$APP_DOMAIN e recarregue com Ctrl+Shift+R."
echo "Lembre de autorizar $APP_DOMAIN no Firebase (Authentication > Settings > Authorized domains)."
