#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

# Production SHA identifies the deployment; images were built from the verified Main SHA.
[[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ ]]
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ ]]
[[ "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]]
source_sha="$(cat image-source-sha.txt)"
[[ "$source_sha" =~ ^[a-f0-9]{40}$ ]]
owner="${GITHUB_REPOSITORY_OWNER,,}"
for app in api agent web; do
  ref="$(cat "image-$app.txt")"
  prefix="ghcr.io/$owner/cafe-$app@sha256:"
  [[ "$ref" == "$prefix"* && "${ref#"$prefix"}" =~ ^[a-f0-9]{64}$ ]]
  export "${app^^}_IMAGE=$ref"
done

# Synthetic credentials, no production environment or host ports.
export STAGING_DB_PASSWORD="$(openssl rand -hex 32)"
export STAGING_AGENT_TOKEN="$(openssl rand -hex 32)"
export STAGING_JWT_SECRET="$(openssl rand -hex 32)"
export STAGING_DATABASE_URL="postgresql://staging:$STAGING_DB_PASSWORD@postgres:5432/cafe_staging?schema=public"
compose=(docker compose --env-file /dev/null -p "cafe-staging-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" -f deploy/compose.staging.yml)
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then "${compose[@]}" ps -a || true; fi
  "${compose[@]}" down --volumes --remove-orphans || status=1
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" pull
for app in api agent web; do
  key="${app^^}_IMAGE"
  [[ "$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "${!key}")" == "$source_sha" ]]
done
"${compose[@]}" up -d --no-build --wait --wait-timeout 90 postgres
"${compose[@]}" run --rm --no-deps api node packages/database/prisma/deploy.mjs
"${compose[@]}" up -d --no-build agent api web

# Execute inside the isolated network; the public API hostname is never contacted.
"${compose[@]}" exec -T api node - <<'NODE'
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const api = 'http://api:5000';
const web = 'http://web';
const agent = 'http://agent:5055';
async function request(url, status, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, status, `${url}: unexpected HTTP status`);
  return response;
}
async function ready() {
  for (let i = 0; i < 30; i++) {
    try {
      await request(`${api}/health`, 200);
      await request(`${agent}/health`, 200);
      await request(web, 200);
      return;
    } catch { await new Promise(resolve => setTimeout(resolve, 2000)); }
  }
  throw Error('Staging services not ready');
}
const post = body => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
(async () => {
  await ready();
  assert.match(await (await request(web, 200)).text(), /<html/i);
  const catalog = await (await request(`${web}/api/products`, 200)).json();
  assert.equal(catalog.success, true);
  assert.ok(Array.isArray(catalog.data.products));
  const credentials = { email: 'staging@example.invalid', password: `Aa1!${randomBytes(16).toString('hex')}` };
  const registered = await (await request(`${web}/api/auth/register`, 201, post({ ...credentials, name: 'Staging Customer', phone: '0900000000' }))).json();
  assert.equal(registered.user.role, 'CUSTOMER');
  const login = await (await request(`${web}/api/auth/login`, 200, post(credentials))).json();
  assert.ok(login.accessToken);
  const headers = { authorization: `Bearer ${login.accessToken}` };
  const me = await (await request(`${web}/api/auth/me`, 200, { headers })).json();
  assert.equal(me.id, registered.user.id);
  await request(`${web}/api/products`, 403, { ...post({}), headers: { ...post({}).headers, ...headers } });
  await request(`${agent}/internal/agent/logs`, 401);
  await request(`${agent}/internal/agent/logs`, 403, { headers: { 'x-agent-internal-token': process.env.AGENT_INTERNAL_TOKEN, 'x-agent-user-id': me.id } });
  console.log('STAGING_INTEGRATION_PASS: web proxy, catalog, registration, login, RBAC, agent authorization');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
NODE
