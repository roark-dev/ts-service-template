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
# Only the first, unconfirmed release uses a symlink. A committed config
# is a regular file, even if the process died immediately after the rename.
mkdir -p edge
discard_first() {
  local id
  id=$(docker ps -aq --no-trunc --filter 'name=^/service-edge$' --filter "label=deployment=$PREFIX")
  if [[ -n $id ]]; then docker rm -f "$id"; fi
  rm -f edge/Caddyfile edge/candidate
}
if [[ -L edge/Caddyfile ]]; then
  [[ $(readlink edge/Caddyfile) == candidate ]]
  discard_first
fi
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
  if [[ -L edge/Caddyfile ]]; then
    discard_first
  elif [[ $switched == true && -n $old ]]; then
    # Leave both slots available for repair if Caddy cannot restore traffic.
    reload Caddyfile || exit 1
  fi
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
  ln -s candidate edge/Caddyfile
  # If SSM is killed, the proxy itself expires the unconfirmed first release.
  docker run -d --name service-edge --label "deployment=$PREFIX" --network host --restart no \
    -v "$PWD/edge:/etc/edge:ro" -v service-caddy:/data public.ecr.aws/docker/library/caddy:2-alpine \
    sh -ec '
      config=/etc/edge/Caddyfile
      if [ -L "$config" ]; then
        (sleep 300; if [ -L "$config" ]; then caddy stop; fi) &
      fi
      exec caddy run --config "$config" --adapter caddyfile
    '
fi
# A second SSM invocation confirms the exact release from outside the host.
for attempt in {1..120}; do
  [[ -f verified-$RELEASE_ID ]] && break
  sleep 2
done
test -f "verified-$RELEASE_ID"
if [[ -z $old ]]; then docker update --restart unless-stopped service-edge; fi
mv -f edge/candidate edge/Caddyfile
trap - ERR
# Routing is committed. Report cleanup problems without failing the release.
warn() { echo "WARNING: release committed, cleanup failed for $1" >&2; }
rm -f "verified-$RELEASE_ID" || warn confirmation
if [[ -n $old ]]; then
  sleep 15
  for container in "service-web-$old" "service-api-$old"; do
    docker stop --time 30 "$container" || warn "$container stop"
    docker rm -f "$container" || warn "$container removal"
  done
  docker network rm "service-$old" || warn "service-$old network"
fi
