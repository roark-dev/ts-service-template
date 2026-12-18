#!/usr/bin/env bash
# Execute the host sequence with fake external commands and an existing blue release.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
script=$PWD/infra/host.sh
cd "$root"
export DOMAIN=test.example.org WWW=false IMAGE=image AWS_REGION=test FILE_BUCKET=bucket PREFIX=test DB_HOST=db RELEASE_ID=test
docker() {
  echo "$*" >> events
  case "$*" in
    *migrate.js) [[ $failure != migration ]] ;;
    *login*) cat >/dev/null ;;
    *"caddy reload"*) [[ $failure != reload || $* != *candidate* ]] ;;
    *"inspect"*) echo true ;;
  esac
}
aws() {
  case "$*" in
    "s3 cp - "*) cat > object ;;
    "s3 cp s3:"*) cat object ;;
    *) echo stub ;;
  esac
}
curl() {
  echo "$*" >> events
  if [[ $* == *truststore* ]]; then touch rds.pem.new; return; fi
  [[ $failure != readiness ]]
}
sleep() { :; }
for failure in migration readiness reload verification none first first-timeout; do
  mkdir "$failure"
  (
    cd "$failure"
    mkdir edge
    if [[ $failure != first* ]]; then echo '# blue' > edge/Caddyfile; fi
    if [[ $failure == none || $failure == first ]]; then touch verified-test; fi
    sed -e 's@/opt/service@.@g' -e '/^exec 9>/d; /^flock /d; /^cloud-init /d; /^systemctl /d' "$script" > host
    export failure
    export -f docker aws curl sleep
    if bash host; then result=ok; else result=error; fi
    grep -q migrate.js events
    if [[ $failure == first ]]; then
      test "$result" = ok
      grep -q '^# blue' edge/Caddyfile
      grep -q 'run -d --name service-edge' events
    elif [[ $failure == first-timeout ]]; then
      test "$result" = error
      test ! -f edge/Caddyfile
      grep -q 'rm -f service-edge' events
    elif [[ $failure == none ]]; then
      test "$result" = ok
      grep -q '^# green' edge/Caddyfile
      grep -E 'migrate.js|run -d --name service-api-green|caddy reload|stop .*service-api-blue' events | awk '
        /migrate.js/ {a=NR} /run -d/ {b=NR} /caddy reload/ {c=NR} /stop / {d=NR}
        END {exit !(a && a<b && b<c && c<d)}'
    else
      test "$result" = error
      grep -q '^# blue' edge/Caddyfile
      if grep -Eq '(stop|rm) .*service-api-blue' events; then exit 1; fi
      case "$failure" in
        migration) if grep -q 'run -d' events; then exit 1; fi ;;
        readiness) if grep -q 'caddy reload' events; then exit 1; fi ;;
        verification) grep -q 'caddy reload .*edge/Caddyfile' events ;;
      esac
    fi
  )
done
