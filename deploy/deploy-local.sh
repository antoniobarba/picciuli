#!/usr/bin/env bash
# Rebuild and redeploy the app locally (this machine), for testing.
#
# The local stack builds picciuli-api:home and picciuli-web:home from the
# working tree (compose.home.yml overrides the GHCR images with local builds),
# so deploying new code is just: write code, run this script. Compose only
# recreates what changed; Postgres, Zitadel, Caddy and the tunnel keep running.
#
# To deploy to the home server instead, use deploy-server.sh.
#
#   ./deploy/deploy-local.sh
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -f deploy/compose.yml -f deploy/compose.home.yml
         --env-file deploy/.env)

"${compose[@]}" up --detach --build --wait --wait-timeout 300
# Bind-mounted configuration changes do not recreate the Caddy container.
"${compose[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile ||
    echo "warning: could not reload Caddy (is it running?)" >&2
"${compose[@]}" ps
# Remove the previous, now dangling, images of this project only.
docker image prune --force \
    --filter "label=com.docker.compose.project=picciuli" >/dev/null
echo "deployed picciuli-api:home and picciuli-web:home"
