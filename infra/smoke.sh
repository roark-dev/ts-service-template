#!/usr/bin/env bash
# Test the release image on a disposable Docker network without AWS credentials.
set -euo pipefail
image=${1:?Pass the image built with API_ORIGIN=http://api:3000}
net="smoke-$(openssl rand -hex 8)"
docker network create "$net" >/dev/null
cleanup() {
  docker rm -f "$net-api" "$net-web" "$net-db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null
}
trap cleanup EXIT
docker run --rm -d --network "$net" --name "$net-db" -e POSTGRES_DB=app -e POSTGRES_PASSWORD=test \
  public.ecr.aws/docker/library/postgres:18
timeout_cmd=0
until docker exec "$net-db" pg_isready -h 127.0.0.1 -U postgres; do
  (( ++timeout_cmd < 60 )) || exit 1
  sleep 1
done
sed -e 's/__API_PASSWORD__/testapi/g' -e 's/__MIGRATOR_PASSWORD__/testmigration/g' infra/bootstrap.sql |
  docker exec -i "$net-db" psql -X -v ON_ERROR_STOP=1 -U postgres -d app
export DATABASE_URL="postgres://migrator:testmigration@$net-db/app"
docker run --rm --network "$net" -e DATABASE_URL "$image" node dist/infra/db/migrate.js
export DATABASE_URL="postgres://api:testapi@$net-db/app"
docker run --rm -d --network "$net" --name "$net-api" --network-alias api \
  -e DATABASE_URL -e APP_ORIGIN=https://test.example.org -e BETTER_AUTH_SECRET="$(openssl rand -hex 32)" "$image"
docker run --rm -d --network "$net" --name "$net-web" -e APP_ORIGIN=https://test.example.org \
  "$image" node web/server.mjs
docker exec "$net-web" node --input-type=module -e '
for (const url of ["http://api:3000/health", "http://127.0.0.1:5173/"]) {
  for (let attempt=0; ; attempt++) {
    const res = await fetch(url).catch(() => null);
    if (res?.ok && (url.endsWith("health") || (await res.text()).includes("<html"))) break;
    if (attempt >= 30) throw Error("Failed readiness check " + url);
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}'
docker exec "$net-web" node --input-type=module -e '
const credentials = {email:"sandbox@example.org",password:"integration-pass-1234",name:"Sandbox"};
async function post(path,body,cookie=""){
 const res=await fetch("http://api:3000"+path,{method:"POST",headers:{origin:"https://test.example.org","content-type":"application/json",cookie},body:JSON.stringify(body)});
 if(!res.ok) throw Error(path+" "+res.status+" "+await res.text());
 return res;
}
await post("/api/auth/sign-up/email",credentials);
const login=await post("/api/auth/sign-in/email",credentials);
const cookie=login.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
const result=await post("/trpc/tasks.create",{title:"Sandbox task"},cookie);
if((await result.json()).result.data.title!=="Sandbox task")throw Error("Task creation failed");
'
