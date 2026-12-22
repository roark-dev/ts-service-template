#!/usr/bin/env bash
# Run the production matcher with local HTTP and four identifiable upstreams.
set -euo pipefail
config=$(sed -n '/^cat >edge\/candidate <<CONFIG$/,/^CONFIG$/p' infra/host.sh | sed '1d;$d')
test -n "$config"
docker run --rm -i --entrypoint sh -e "CONFIG=$config" public.ecr.aws/docker/library/caddy:2-alpine <<'TEST'
set -eu
for slot in blue green; do
  api=3000; web=5173
  if [ "$slot" = green ]; then api=3001; web=5174; fi
  echo "$CONFIG" | sed -e 's/$DOMAIN/:8080/g' -e "s/\$slot/$slot/g" -e "s/\$RELEASE_ID/$slot/g" -e "s/\$api/$api/g" -e "s/\$web/$web/g" > "$slot"
  for port in 3000 3001 5173 5174; do
    printf '\n:%s {\n  respond "%s"\n}\n' "$port" "$port" >> "$slot"
  done
done
caddy start --config blue --adapter caddyfile
check() {
  for path in api/agent/run api/webhooks/stripe api/auth/login trpc/tasks.create health; do
    test "$(wget -qO- "http://127.0.0.1:8080/$path")" = "$1"
  done
  test "$(wget -qO- http://127.0.0.1:8080/dashboard)" = "$2"
}
check 3000 5173
caddy reload --config green --adapter caddyfile
check 3001 5174
caddy reload --config blue --adapter caddyfile
check 3000 5173
TEST
