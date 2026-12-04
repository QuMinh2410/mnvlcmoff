#!/usr/bin/env bash
# Provision MySQL, Redis and nginx for the Mộng Chí Tôn runtime on Ubuntu 22.04, then (re)start the game.
# Idempotent: secrets are generated once into /etc/mongchiton.env (0600) and reused afterwards;
# the JSON state is imported into MySQL only while the database has no characters.
# Usage: sudo deploy/setup-stack.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$(dirname "$here")"
env_file=/etc/mongchiton.env
state="$app/server/storage/state.json"

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mysql-server redis-server nginx >/dev/null

# --- secrets (outside git) ---
if [ ! -f "$env_file" ]; then
  mysql_pw="$(openssl rand -hex 24)"; redis_pw="$(openssl rand -hex 24)"
  sed -e "s/mongchiton:CHANGE_ME@/mongchiton:$mysql_pw@/" -e "s/:CHANGE_ME@127.0.0.1:6379/:$redis_pw@127.0.0.1:6379/" \
    "$here/mongchiton.env.example" | grep -v '^#' > "$env_file"
  chmod 0600 "$env_file"
fi
mysql_pw="$(sed -nE 's#^MYSQL_URL=mysql://mongchiton:([^@]+)@.*#\1#p' "$env_file")"
redis_pw="$(sed -nE 's#^REDIS_URL=redis://:([^@]+)@.*#\1#p' "$env_file")"
[ -n "$mysql_pw" ] && [ -n "$redis_pw" ] || { echo "$env_file lacks MYSQL_URL/REDIS_URL passwords" >&2; exit 1; }
# Admin panel token (/admin/, reachable through an SSH tunnel only). Added once, also to older env files.
grep -q '^ADMIN_TOKEN=' "$env_file" || echo "ADMIN_TOKEN=$(openssl rand -hex 24)" >> "$env_file"

# --- MySQL ---
install -m 0644 "$here/mysql/mongchiton.cnf" /etc/mysql/mysql.conf.d/zz-mongchiton.cnf
systemctl restart mysql
sed "s/@PASSWORD@/$mysql_pw/g" "$here/mysql/create-database.sql" | mysql
set -a; . "$env_file"; set +a
(cd "$app" && node server/scripts/migrate.cjs)

# --- Redis ---
install -m 0644 "$here/redis/mongchiton.conf" /etc/redis/mongchiton.conf
install -m 0640 -o redis -g redis /dev/null /etc/redis/mongchiton-secret.conf
echo "requirepass $redis_pw" > /etc/redis/mongchiton-secret.conf
grep -qxF 'include /etc/redis/mongchiton.conf' /etc/redis/redis.conf || echo 'include /etc/redis/mongchiton.conf' >> /etc/redis/redis.conf
systemctl restart redis-server
systemctl enable mysql redis-server nginx >/dev/null 2>&1

# --- game service + one-time JSON -> MySQL import ---
install -m 0644 "$here/mongchiton.service" /etc/systemd/system/mongchiton.service
systemctl daemon-reload
systemctl enable mongchiton >/dev/null 2>&1
characters="$(mysql -N -e 'SELECT COUNT(*) FROM mongchiton.characters')"
if [ "$characters" = 0 ] && [ -f "$state" ]; then
  systemctl stop mongchiton
  mkdir -p "$app/server/storage/backups"
  backup="$app/server/storage/backups/before-mysql-import-$(date +%s).json"
  cp -p "$state" "$backup"
  (cd "$app" && IMPORT_STATE_FILE="$state" node server/scripts/import-state.cjs --apply)
  echo "JSON state imported into MySQL (backup: $backup)"
fi
systemctl restart mongchiton

# --- nginx ---
install -m 0644 "$here/nginx/mongchiton.conf" /etc/nginx/sites-available/mongchiton
ln -sfn /etc/nginx/sites-available/mongchiton /etc/nginx/sites-enabled/mongchiton
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

# --- schema reference dump ---
mysqldump --no-data --skip-comments --skip-dump-date mongchiton | sed -E 's/ AUTO_INCREMENT=[0-9]+//' > "$here/mysql/schema.sql"

sleep 1
curl -fsS http://127.0.0.1/healthz | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const h=JSON.parse(s);console.log("healthz:",h.ok,h.storage)})'
