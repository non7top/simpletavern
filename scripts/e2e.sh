#!/bin/sh
# Starts the built app with a throwaway profile and runs scripts/e2e-check.mjs against it.
# Needs a model server on localhost:1234 (run with host networking). DUMP_FILE optionally names a Perchance export to round-trip.
set -eu
PORT=${E2E_PORT:-19222}
INSPECT=${E2E_INSPECT_PORT:-19229}
PROFILE=$(mktemp -d)
mkdir -p out/e2e
SIMPLETAVERN_REMOTE_DEBUGGING_PORT=$PORT npx electron --inspect=$INSPECT --user-data-dir="$PROFILE" . > "$PROFILE/app.log" 2>&1 &
APP=$!
trap 'kill $APP 2>/dev/null || true; rm -rf "$PROFILE"' EXIT
for i in $(seq 1 40); do
  curl -fsS "http://127.0.0.1:$PORT/json/list" > /dev/null 2>&1 && curl -fsS "http://127.0.0.1:$INSPECT/json/list" > /dev/null 2>&1 && break
  sleep 1
done
sleep 4
node scripts/e2e-check.mjs $PORT $INSPECT "$PROFILE" "${DUMP_FILE:-}" || { echo '--- app log'; tail -40 "$PROFILE/app.log"; exit 1; }
