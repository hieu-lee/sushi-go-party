#!/usr/bin/env bash
set -euo pipefail
root="$HOME/.local/share/sushi-go-party-server"
repo=hieu-lee/sushi-go-party
service=sushi-room-server.service
cd "$root"
exec 9>update.lock
flock -n 9 || exit 0

# The existing router renewal task writes the HTTPS origin after the proxy is healthy.
origin=$(tr -d '\r\n' < /mnt/c/Users/hieul/AppData/Local/SlayTheSpireServer/published-origin.txt)
[[ "$origin" =~ ^https://sts-[0-9-]+\.[0-9a-f-]+\.sslip\.io:18443$ ]]
if [[ ! -f origin || $(<origin) != "$origin" ]]; then
  gh variable set VITE_SERVER_ORIGIN --repo "$repo" --body "$origin"
  gh workflow run deploy.yml --repo "$repo" --ref main
  echo "$origin" > origin
fi

head_sha() { gh api "repos/$repo/git/ref/heads/main" --jq .object.sha; }
sha=$(head_sha)
[[ "$sha" =~ ^[0-9a-f]{40}$ ]]
previous=$(readlink current || true)
release="releases/$sha"
if [[ "$previous" == "$release" ]] && systemctl --user is-active --quiet "$service"; then exit 0; fi

# Ignore queued reruns. They cannot start until the active run finishes waiting for this release.
run=$(gh api "repos/$repo/actions/workflows/deploy.yml/runs?branch=main&head_sha=$sha&per_page=10" \
  --jq '[.workflow_runs[] | select((.event == "push" or .event == "workflow_dispatch") and
    (.status == "in_progress" or .status == "completed"))][0].id // empty')
[[ -n "$run" ]] || exit 0
# A failed candidate must not keep interrupting the working release on every timer tick.
if [[ -f failed-run && $(<failed-run) == "$run" ]]; then exit 0; fi
verified=$(gh api "repos/$repo/actions/runs/$run/jobs" --jq '.jobs[] | select(.name == "verify") | .conclusion')
[[ "$verified" == success ]] || exit 0

mkdir -p releases
if [[ ! -d "$release" ]]; then
  candidate=$(mktemp -d releases/.stage.XXXXXX)
  trap 'rm -rf -- "$candidate"' EXIT
  gh run download "$run" --repo "$repo" --name sushi-server --dir "$candidate"
  [[ $(<"$candidate/commit") == "$sha" && -s "$candidate/index.js" ]]
  echo "SUSHI_RELEASE_SHA=$sha" > "$candidate/release.env"
  (cd "$candidate" && pnpm install --prod --frozen-lockfile --ignore-scripts)
  mv "$candidate" "$release"
  trap - EXIT
fi
[[ "$(head_sha)" == "$sha" ]] || exit 0

activate() {
  ln -sfn "$1" current.next &&
    mv -Tf current.next current &&
    systemctl --user restart "$service"
}
healthy() {
  local url=$1
  for attempt in {1..15}; do
    if curl -fsS --max-time 5 "$url/healthz" 2>/dev/null | grep -Fq "\"releaseSha\":\"$sha\""; then return 0; fi
    sleep 1
  done
  return 1
}
if ! activate "$release" || ! healthy http://127.0.0.1:8788 || ! healthy "$origin/sushi-go-party"; then
  echo "$run" > failed-run
  if [[ -n "$previous" && "$previous" != "$release" ]]; then
    activate "$previous"
    sha=${previous#releases/}
    healthy http://127.0.0.1:8788 || echo 'Rollback failed' >&2
  fi
  echo 'Release health check failed' >&2
  exit 1
fi
# If the laptop was asleep for the entire publish window, resume Pages once the server is ready.
if [[ $(gh api "repos/$repo/actions/runs/$run" --jq .conclusion) == failure ]]; then
  gh workflow run deploy.yml --repo "$repo" --ref main
fi
for old in releases/*; do
  [[ "$old" =~ ^releases/[0-9a-f]{40}$ && "$old" != "$previous" && "$old" != "$release" ]] || continue
  rm -rf -- "$old"
done
