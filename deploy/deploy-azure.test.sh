#!/usr/bin/env bash
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/deploy-azure.sh"
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root/bin"

cat > "$root/bin/git" <<'MOCK'
#!/usr/bin/env bash
case "$1 $2" in
  'rev-parse HEAD'|'rev-parse origin/production') printf '%s\n' "$DEPLOY_SHA" ;;
  'fetch origin') [[ "$3" == production ]] ;;
  *) exit 2 ;;
esac
MOCK

cat > "$root/bin/docker" <<'MOCK'
#!/usr/bin/env bash
if [[ "$1" == compose ]]; then
  shift
  while [[ "$1" == -f ]]; do shift 2; done
  command="$1"; shift
  case "$command" in
    config) [[ "${1:-}" == --quiet ]] || printf 'mock config\n' ;;
    pull) exit 0 ;;
    ps) printf 'cid-%s\n' "$2" ;;
    up)
      if [[ "${UP_FAIL:-}" == yes && "$API_IMAGE" != "$OLD_API" ]]; then exit 1; fi
      touch .started ;;
    exec)
      if [[ "$2" == postgres && "${FAIL_SERVICE:-}" == postgres && "$API_IMAGE" != "$OLD_API" ]] ||
         [[ "$2" == postgres && "${FAIL_ROLLBACK:-}" == yes && "$API_IMAGE" == "$OLD_API" ]]; then exit 1; fi
      if [[ "$2" == api && "${FAIL_SERVICE:-}" == link && "$API_IMAGE" != "$OLD_API" ]]; then exit 1; fi ;;
    *) exit 2 ;;
  esac
  exit 0
fi
if [[ "$1" == image && "$2" == inspect ]]; then
  if [[ "${3:-}" != --format ]]; then
    [[ "${MISSING_OLD:-}" != yes ]] || exit 1
    exit 0
  fi
  service="${5##*cafe-}"; service="${service%%@*}"
  printf 'id-%s\n' "$service"
  exit 0
fi
if [[ "$1" == inspect ]]; then
  format="$3"; service="${4#cid-}"
  case "$format" in
    *Config.Image*)
      if [[ ! -f .started ]]; then
        case "$service" in api) echo "$OLD_API";; agent) echo "$OLD_AGENT";; web) echo "$OLD_WEB";; esac
      else
        case "$service" in api) echo "$API_IMAGE";; agent) echo "$AGENT_IMAGE";; web) echo "$WEB_IMAGE";; esac
      fi ;;
    *State.Status*) echo running ;;
    *Image*) printf 'id-%s\n' "$service" ;;
    *) exit 2 ;;
  esac
  exit 0
fi
exit 2
MOCK

cat > "$root/bin/curl" <<'MOCK'
#!/usr/bin/env bash
url="${@: -1}"
if [[ "$API_IMAGE" != "$OLD_API" || "${FAIL_ROLLBACK:-}" == yes ]]; then
  case "${FAIL_SERVICE:-}:$url" in
    api:*5000*|agent:*5055*|web:*8080*) exit 1 ;;
  esac
fi
exit 0
MOCK

cat > "$root/bin/sleep" <<'MOCK'
#!/usr/bin/env bash
printf 'x\n' >> .wait-count
MOCK
chmod +x "$root/bin/"*

export DEPLOY_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export API_IMAGE=ghcr.io/example/cafe-api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export AGENT_IMAGE=ghcr.io/example/cafe-agent@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export WEB_IMAGE=ghcr.io/example/cafe-web@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
export OLD_API=ghcr.io/example/cafe-api@sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd
export OLD_AGENT=ghcr.io/example/cafe-agent@sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
export OLD_WEB=ghcr.io/example/cafe-web@sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
export PATH="$root/bin:$PATH"

run_case() {
  local name="$1" expected="$2" marker="$3"; shift 3
  mkdir "$root/$name"
  (
    cd "$root/$name"
    if [[ "$name" == schema_blocked ]]; then
      printf 'DB_SCHEMA_ROLLBACK_COMPATIBLE=NO\n' > .env
    else
      printf 'DB_SCHEMA_ROLLBACK_COMPATIBLE=YES\n' > .env
    fi
    env "$@" bash "$script" >output 2>&1
  ) && status=0 || status=$?
  [[ "$status" == "$expected" ]] || { echo "$name: exit $status, expected $expected"; return 1; }
  grep -q "$marker" "$root/$name/output" || { echo "$name: missing $marker"; return 1; }
  if [[ "$status" != 0 ]]; then
    ! grep -q AZURE_DEPLOY_PASS "$root/$name/output" || return 1
    [[ ! -f "$root/$name/.last-successful-images" ]] || return 1
  fi
  echo "PASS $name"
}

run_case healthy 0 AZURE_DEPLOY_PASS
for service in postgres api agent web link; do
  run_case "${service}_failure" 1 ROLLBACK_PASS "FAIL_SERVICE=$service"
  [[ "$(wc -l < "$root/${service}_failure/.wait-count")" -eq 20 ]] || exit 1
done
run_case prior_image_missing 1 ROLLBACK_FAILED FAIL_SERVICE=postgres MISSING_OLD=yes
grep -q 'prior image missing' "$root/prior_image_missing/output"
run_case schema_blocked 1 ROLLBACK_FAILED FAIL_SERVICE=web
grep -q 'schema compatibility not confirmed' "$root/schema_blocked/output"
run_case rollback_not_ready 1 ROLLBACK_FAILED FAIL_SERVICE=api FAIL_ROLLBACK=yes
[[ "$(wc -l < "$root/rollback_not_ready/.wait-count")" -eq 40 ]]
run_case startup_failure 1 ROLLBACK_PASS UP_FAIL=yes
