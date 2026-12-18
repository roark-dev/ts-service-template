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
key="app/probe-$RELEASE_ID"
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
await db.query("SELECT 1");
await db.end();'

# The committed config is also the recovery point on a host restart.
mkdir -p edge
old=
slot=blue
api=3000
web=5173
if [[ -f edge/Caddyfile ]]; then
  read -r marker old < edge/Caddyfile
  [[ $marker == '#' && ( $old == blue || $old == green ) ]]
  if [[ $old == blue ]]; then slot=green; api=3001; web=5174; fi
  [[ $(docker inspect --format '{{.State.Running}}' service-edge) == true ]]
fi
reload() {
  docker exec service-edge caddy reload --config "/etc/edge/$1" --adapter caddyfile
}
remove_slot() {
  docker rm -f "service-api-$1" "service-web-$1" >/dev/null 2>&1 || true
  docker network rm "service-$1" >/dev/null 2>&1 || true
}
switched=false
rollback() {
  if [[ $switched == true ]]; then
    if [[ -n $old ]]; then
      # Leave both slots available for repair if Caddy cannot restore traffic.
      reload Caddyfile || exit 1
    else
      docker rm -f service-edge
    fi
  fi
  if [[ -z $old ]]; then rm -f edge/Caddyfile; fi
  rm -f edge/candidate
  remove_slot "$slot"
}
# A killed previous SSM process may have reloaded Caddy without committing.
if [[ -n $old && -f edge/candidate ]]; then reload Caddyfile; fi
remove_slot "$slot"
docker network create "service-$slot"
trap 'trap - ERR; rollback; exit 1' ERR
set -E
common=(--network "service-$slot" --restart unless-stopped --log-opt max-size=10m --log-opt max-file=3 -e "APP_ORIGIN=https://$DOMAIN")
docker run -d --name "service-api-$slot" --network-alias api -p "127.0.0.1:$api:3000" \
  "${common[@]}" "${tls[@]}" -e AWS_REGION -e FILE_BUCKET -e BETTER_AUTH_SECRET "$IMAGE"
docker run -d --name "service-web-$slot" -p "127.0.0.1:$web:5173" \
  "${common[@]}" "$IMAGE" node web/server.mjs
for path in "$api/health" "$web/"; do
  curl --max-time 5 --retry 12 --retry-all-errors --retry-delay 2 -fsS "http://127.0.0.1:$path" >/dev/null
done
cat >edge/candidate <<CONFIG
# $slot
$DOMAIN {
  header X-Service-Release "$RELEASE_ID"
  @api path /trpc /trpc/* /api /api/* /health
  reverse_proxy @api 127.0.0.1:$api
  reverse_proxy 127.0.0.1:$web
}
CONFIG
if [[ $WWW == true ]]; then
  printf 'www.%s {\n  redir https://%s{uri} permanent\n}\n' "$DOMAIN" "$DOMAIN" >> edge/candidate
fi
if [[ -n $old ]]; then
  switched=true
  reload candidate
else
  cp edge/candidate edge/Caddyfile
  docker run -d --name service-edge --network host --restart unless-stopped \
    -v "$PWD/edge:/etc/edge:ro" -v service-caddy:/data public.ecr.aws/docker/library/caddy:2-alpine \
    caddy run --config /etc/edge/Caddyfile --adapter caddyfile
fi
switched=true
# A second SSM invocation confirms the exact release from outside the host.
for attempt in {1..120}; do
  [[ -f verified-$RELEASE_ID ]] && break
  sleep 2
done
test -f "verified-$RELEASE_ID"
mv edge/candidate edge/Caddyfile
trap - ERR
rm -f "verified-$RELEASE_ID"
if [[ -n $old ]]; then
  sleep 15
  docker stop --time 30 "service-web-$old"
  docker stop --time 30 "service-api-$old"
  remove_slot "$old"
fi
