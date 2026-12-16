#!/bin/sh
# Starts the built app with a throwaway profile, opens Settings and saves a screenshot of each page named in "$@" into out/ui/.
set -eu
PORT=${UI_PORT:-19232}
INSPECT=${UI_INSPECT_PORT:-19239}
PROFILE=$(mktemp -d)
mkdir -p out/ui
SIMPLETAVERN_REMOTE_DEBUGGING_PORT=$PORT npx electron --inspect=$INSPECT --user-data-dir="$PROFILE" . > "$PROFILE/app.log" 2>&1 &
APP=$!
trap 'kill $APP 2>/dev/null || true; rm -rf "$PROFILE"' EXIT
for i in $(seq 1 40); do
  curl -fsS "http://127.0.0.1:$PORT/json/list" > /dev/null 2>&1 && curl -fsS "http://127.0.0.1:$INSPECT/json/list" > /dev/null 2>&1 && break
  sleep 1
done
sleep 4
node scripts/${UI_SCRIPT:-ui-check.mjs} $PORT $INSPECT out/ui "$@" || { echo '--- app log'; tail -40 "$PROFILE/app.log"; exit 1; }
