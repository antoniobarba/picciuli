#!/usr/bin/env bash
# Deploy the app to the home server (thekaneb@192.168.0.127).
#
# The server is an ARM board too slow to build, so the images are built here
# for linux/arm64 (qemu-binfmt registers the emulated interpreters; the web
# build stage runs natively via FROM --platform=$BUILDPLATFORM), piped to the
# server with docker save/load, and the stack is restarted there. Only the
# compose definition is synced: deploy/.env, deploy/secrets and deploy/data
# live on the server (a one-time migration copies them over; see the
# home-server skill).
#
# Override the target with HOME_SERVER / HOME_SERVER_DIR if needed.
#
#   ./deploy/deploy-server.sh
set -euo pipefail
cd "$(dirname "$0")/.."

host=${HOME_SERVER:-thekaneb@192.168.0.127}
dir=${HOME_SERVER_DIR:-apps/picciuli}

# The compose definition on the server.
scp deploy/compose.yml deploy/compose.home.yml deploy/Caddyfile.home \
    "$host:$dir/deploy/"

# Build the server images for the board's platform, tagged apart from the
# local :home tags so the two stacks never share an image.
docker buildx build --platform linux/arm64 --load \
    -t picciuli-api:home-server -f apps/api/Dockerfile .
docker buildx build --platform linux/arm64 --load \
    -t picciuli-web:home-server -f apps/web/Dockerfile .

# Transfer both images in one stream, then retag them as compose expects.
docker save picciuli-api:home-server picciuli-web:home-server \
    | gzip -1 | ssh "$host" 'gunzip | docker load'
ssh "$host" bash -s <<EOF
set -euo pipefail
cd \$HOME/$dir
docker tag picciuli-api:home-server picciuli-api:home
docker tag picciuli-web:home-server picciuli-web:home
compose=(docker compose -f deploy/compose.yml -f deploy/compose.home.yml
         --env-file deploy/.env)
"\${compose[@]}" up --detach --wait --wait-timeout 300
# Bind-mounted configuration changes do not recreate the Caddy container.
"\${compose[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile ||
    echo "warning: could not reload Caddy (is it running?)" >&2
"\${compose[@]}" ps
# Remove the previous, now dangling, images of this project only.
docker image prune --force \
    --filter "label=com.docker.compose.project=picciuli" >/dev/null
EOF

# Keep this machine lean too: drop the transfer tags (the build cache keeps
# the layers for the next incremental build) and the dangling build cache.
docker rmi picciuli-api:home-server picciuli-web:home-server >/dev/null 2>&1 || true
docker builder prune --force >/dev/null 2>&1 || true
echo "deployed picciuli-api:home and picciuli-web:home to $host"