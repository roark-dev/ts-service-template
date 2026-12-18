#!/bin/bash
set -eo pipefail
# Sent only to the checked rehearsal host. Never print container environments.
active_api() { docker ps --format '{{.Names}}' | grep -E '^service-api-(blue|green)$'; }
original=$(active_api)
[[ "$original" =~ ^service-api-(blue|green)$ ]] || exit 1
peak=0
overlap=no
for i in {1..75}; do
  used=$(free -m | awk '/^Mem:/ {print $3}')
  if ((used > peak)); then peak=$used; fi
  stats=$(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' | awk '/^service-/ {print $1 "=" $2}')
  printf '%s %s %s\n' "$(date -u +%T)" "$used" "$stats"
  pairs=$(printf '%s\n' "$stats" | grep -Ec '^service-(web|api)-(green|blue)=' || true)
  if [[ $pairs == 4 ]]; then overlap=yes; fi
  if [[ $pairs == 2 && $(active_api) != "$original" ]]; then break; fi
  sleep 2
done
printf 'peakMiB=%s overlap=%s\n' "$peak" "$overlap"
