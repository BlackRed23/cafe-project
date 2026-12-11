#!/usr/bin/env bash
set -euo pipefail

[[ "${DEPLOY_SHA:-}" =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid deployment SHA' >&2; exit 2; }
for app in API AGENT WEB; do
  key="${app}_IMAGE"
  value="${!key:-}"
  [[ "$value" =~ ^ghcr\.io/[a-z0-9._-]+/cafe-${app,,}@sha256:[a-f0-9]{64}$ ]] || {
    echo "Invalid $key" >&2; exit 2;
  }
done

exec 9>.azure-deploy.lock
flock 9
[[ "$(git rev-parse HEAD)" == "$DEPLOY_SHA" ]] || exit 2
git fetch origin production
[[ "$(git rev-parse origin/production)" == "$DEPLOY_SHA" ]] || {
  echo 'Deployment superseded by newer production commit' >&2; exit 2;
}

compose=(docker compose -f docker-compose.yml -f deploy/compose.azure.yml)
"${compose[@]}" config --quiet
previous_revision="$(awk 'NR==1 {print $1}' .last-successful-images 2>/dev/null || true)"
previous_config_hash="$(cat .last-successful-config.sha256 2>/dev/null || true)"
candidate_config_hash="$("${compose[@]}" config | sha256sum | cut -d' ' -f1)"
previous_api="$("${compose[@]}" ps -q api 2>/dev/null || true)"
previous_agent="$("${compose[@]}" ps -q agent 2>/dev/null || true)"
previous_web="$("${compose[@]}" ps -q web 2>/dev/null || true)"
previous_refs=()
for cid in "$previous_api" "$previous_agent" "$previous_web"; do
  if [[ -n "$cid" ]]; then
    previous_refs+=("$(docker inspect --format '{{.Config.Image}}' "$cid")")
  else
    previous_refs+=("")
  fi
done
printf 'previous_revision=%s previous_config_sha256=%s\n' "$previous_revision" "$previous_config_hash"

verify() {
  local service expected cid actual actual_id expected_id status
  for service in api agent web; do
    case "$service" in
      api) expected="$API_IMAGE" ;;
      agent) expected="$AGENT_IMAGE" ;;
      web) expected="$WEB_IMAGE" ;;
    esac
    cid="$("${compose[@]}" ps -q "$service")" || return 1
    [[ -n "$cid" ]] || return 1
    actual="$(docker inspect --format '{{.Config.Image}}' "$cid")" || return 1
    [[ "$actual" == "$expected" ]] || return 1
    actual_id="$(docker inspect --format '{{.Image}}' "$cid")" || return 1
    expected_id="$(docker image inspect --format '{{.Id}}' "$expected")" || return 1
    [[ "$actual_id" == "$expected_id" ]] || return 1
    status="$(docker inspect --format '{{.State.Status}}' "$cid")" || return 1
    [[ "$status" == running ]] || return 1
  done
  "${compose[@]}" exec -T postgres sh -c \
    'pg_isready -U "$POSTGRES_USER"' >/dev/null || return 1
  for url in http://127.0.0.1:5000/health http://127.0.0.1:5055/health http://127.0.0.1:8080/; do
    curl --fail --silent --show-error --max-time 5 "$url" >/dev/null || return 1
  done
  "${compose[@]}" exec -T api node -e "require('http').get('http://agent:5055/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" || return 1
}

wait_healthy() {
  for _ in $(seq 1 20); do
    verify && return 0
    sleep 5
  done
  return 1
}

rollback() {
  if [[ ! -f .env ]] || ! grep -qx 'DB_SCHEMA_ROLLBACK_COMPATIBLE=YES' .env; then
    echo 'Rollback blocked: database schema compatibility not confirmed' >&2
    return 1
  fi
  local ref
  for ref in "${previous_refs[@]}"; do
    if [[ -z "$ref" ]] || ! docker image inspect "$ref" >/dev/null 2>&1; then
      echo "Rollback blocked: prior image missing: ${ref:-unknown}" >&2
      return 1
    fi
  done
  export API_IMAGE="${previous_refs[0]}" AGENT_IMAGE="${previous_refs[1]}" WEB_IMAGE="${previous_refs[2]}"
  "${compose[@]}" up -d --no-build agent api web && wait_healthy
}

fail_with_rollback() {
  if rollback; then
    echo 'ROLLBACK_PASS' >&2
  else
    echo 'ROLLBACK_FAILED' >&2
  fi
  exit 1
}

"${compose[@]}" pull agent api web || exit 1
"${compose[@]}" up -d --no-build agent api web || fail_with_rollback
wait_healthy || fail_with_rollback
printf '%s %s %s %s\n' "$DEPLOY_SHA" "$API_IMAGE" "$AGENT_IMAGE" "$WEB_IMAGE" > .last-successful-images.tmp
mv -f .last-successful-images.tmp .last-successful-images
printf '%s\n' "$candidate_config_hash" > .last-successful-config.sha256
echo 'AZURE_DEPLOY_PASS'
