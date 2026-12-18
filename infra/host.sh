#!/bin/bash
# SSM runs this on the dedicated EC2 host. Only non-secret settings arrive via SSM.
set -euo pipefail
umask 077
exec 9>/run/service-release.lock
flock -w 180 9
cloud-init status --wait >/dev/null
systemctl is-active docker >/dev/null
install -d -m 755 /opt/service
cd /opt/service
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -f "$DOCKER_CONFIG/config.json"; rmdir "$DOCKER_CONFIG"' EXIT
aws ecr get-login-password | docker login --username AWS --password-stdin "${IMAGE%%/*}"
docker pull "$IMAGE"
docker pull public.ecr.aws/docker/library/caddy:2-alpine
curl --retry 3 -fsS "https://truststore.pki.rds.amazonaws.com/$AWS_REGION/$AWS_REGION-bundle.pem" -o rds.pem.new
chmod 644 rds.pem.new
mv rds.pem.new rds.pem
secret() {
  aws secretsmanager get-secret-value --secret-id "$PREFIX/$1" --query SecretString --output text
}
# Verify prefix-scoped access without overwriting an existing object.
key="app/probe-$(cat /proc/sys/kernel/random/uuid)"
printf '%s' "$key" | aws s3 cp - "s3://$FILE_BUCKET/$key" --only-show-errors
test "$(aws s3 cp "s3://$FILE_BUCKET/$key" - --only-show-errors)" = "$key"
aws s3 rm "s3://$FILE_BUCKET/$key" --only-show-errors
export DATABASE_URL BETTER_AUTH_SECRET
database() {
  local password
  password=$(secret "$1")
  DATABASE_URL="postgres://$1:$password@$DB_HOST/app?sslmode=verify-full"
}
tls=(-v "$PWD/rds.pem:/rds.pem:ro" -e NODE_EXTRA_CA_CERTS=/rds.pem -e DATABASE_URL)
database migrator
docker run --rm "${tls[@]}" "$IMAGE" node dist/infra/db/migrate.js
database api
BETTER_AUTH_SECRET=$(secret auth)
docker run --rm "${tls[@]}" "$IMAGE" node --input-type=module -e '
import pg from "pg";
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
await db.query("SELECT 1 FROM tasks LIMIT 1");
await db.end();'
cat >Caddyfile <<CONFIG
$DOMAIN {
  @api path /trpc /trpc/* /api/auth /api/auth/* /health
  reverse_proxy @api 127.0.0.1:3000
  reverse_proxy 127.0.0.1:5173
}
CONFIG
if [[ $WWW == true ]]; then
  printf 'www.%s {\n  redir https://%s{uri} permanent\n}\n' "$DOMAIN" "$DOMAIN" >> Caddyfile
fi
chmod 644 Caddyfile
common=(--restart unless-stopped --log-opt max-size=10m --log-opt max-file=3 -e "APP_ORIGIN=https://$DOMAIN")
docker rm -f service-api service-web service-edge >/dev/null 2>&1 || true
docker run -d --name service-api --network host "${common[@]}" "${tls[@]}" \
  -e AWS_REGION -e FILE_BUCKET -e BETTER_AUTH_SECRET "$IMAGE"
docker run -d --name service-web -p 127.0.0.1:5173:5173 --add-host api:host-gateway \
  "${common[@]}" "$IMAGE" node web/server.mjs
docker run -d --name service-edge --network host --restart unless-stopped \
  -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -v service-caddy:/data public.ecr.aws/docker/library/caddy:2-alpine
for path in 3000/health 5173/; do
  curl --retry 12 --retry-all-errors --retry-delay 2 -fsS "http://127.0.0.1:$path" >/dev/null
done
