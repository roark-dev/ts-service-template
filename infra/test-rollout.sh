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
    "ps -aq "*) if [[ $failure != first-before ]]; then echo stale; fi ;;
    "update --restart unless-stopped service-edge") test -f verified-test && test -L edge/Caddyfile ;;
    "stop --time 30 service-web-blue") [[ $failure != cleanup ]] ;;
    "run -d --name service-edge "*) test -L edge/Caddyfile ;;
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
for failure in migration readiness reload verification none cleanup first first-timeout first-before first-running; do
  mkdir "$failure"
  (
    cd "$failure"
    mkdir edge
    if [[ $failure != first* ]]; then echo '# blue' > edge/Caddyfile; fi
    if [[ $failure == first-before || $failure == first-running ]]; then
      echo '# blue' >edge/candidate
      ln -s candidate edge/Caddyfile
    fi
    if [[ $failure == none || $failure == cleanup || ($failure == first* && $failure != first-timeout) ]]; then touch verified-test; fi
    sed -e 's@/opt/service@.@g' -e '/^exec 9>/d; /^flock /d; /^cloud-init /d; /^systemctl /d' "$script" > host
    export failure
    export -f docker aws curl sleep
    if bash host 2>errors; then result=ok; else result=error; fi
    grep -q migrate.js events
    if [[ $failure == first* && $failure != first-timeout ]]; then
      test ! -L edge/Caddyfile
      test ! -f edge/candidate
      if [[ $failure == first-running ]]; then grep -q 'rm -f stale' events; fi
      test "$result" = ok
      grep -q '^# blue' edge/Caddyfile
      grep -q 'run -d --name service-edge' events
      grep -q 'update --restart unless-stopped service-edge' events
    elif [[ $failure == first-timeout ]]; then
      test "$result" = error
      test ! -L edge/Caddyfile
      test ! -f edge/Caddyfile
      grep -q 'rm -f stale' events
    elif [[ $failure == none || $failure == cleanup ]]; then
      if [[ $failure == cleanup ]]; then
        grep -q 'WARNING' errors
        grep -q 'stop --time 30 service-api-blue' events
      fi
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
