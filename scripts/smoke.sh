#!/bin/sh
# Starts the built app, runs scripts/smoke-check.mjs against it, then stops it.
set -eu
PORT=${SMOKE_PORT:-19224}
SIMPLETAVERN_OPEN_PERCHANCE=1 SIMPLETAVERN_REMOTE_DEBUGGING_PORT=$PORT npx electron . > /tmp/simpletavern-smoke.log 2>&1 &
APP=$!
trap 'kill $APP 2>/dev/null || true' EXIT
for i in $(seq 1 40); do
  curl -fsS "http://127.0.0.1:$PORT/json/list" > /dev/null 2>&1 && break
  sleep 1
done
sleep 8
node scripts/smoke-check.mjs $PORT

# Real key events: F12 with the toolbar focused (menu accelerator), then with the page focused.
devtools_windows() { xdotool search --name 'Developer Tools' 2>/dev/null | wc -l; }
MAIN=$(xdotool search --name '^Perchance page$' | head -1)
xdotool windowfocus "$MAIN"
sleep 1
echo "devtools windows at start: $(devtools_windows)"
xdotool key F12
sleep 3
echo "after F12 (toolbar focused): $(devtools_windows)"
xdotool windowfocus "$MAIN"
xdotool key F12
sleep 2
echo "after second F12 (toggle off): $(devtools_windows)"
xdotool mousemove 700 500 click 1
sleep 1
xdotool key F12
sleep 3
echo "after F12 (page focused): $(devtools_windows)"
xdotool windowraise "$MAIN"
xdotool windowfocus "$MAIN"
xdotool mousemove 700 500 click 1
sleep 1
xdotool key ctrl+shift+i
sleep 2
echo "after Ctrl+Shift+I (page focused, toggle off): $(devtools_windows)"
