#!/bin/sh
# Starts the built app against throwaway library folders and checks how it copes with unusable ones.
set -eu
PORT=${STORAGE_PORT:-19251}
WORK=$(mktemp -d)
PROFILE=$WORK/profile
LIB=$WORK/lib
mkdir -p "$PROFILE" "$LIB"
echo "{\"libraryPath\":\"$LIB\"}" > "$PROFILE/app-settings.json"
# The binary itself, not npx: killing the npx wrapper would leave the app running and answering the next scenario.
ELECTRON=$(node -p "require('electron')")
APP=
trap 'kill $APP 2>/dev/null || true; chmod -R u+rwx "$WORK"; rm -rf "$WORK"' EXIT

run() {
  choice=$1
  scenario=$2
  SIMPLETAVERN_STARTUP_CHOICE=$choice SIMPLETAVERN_REMOTE_DEBUGGING_PORT=$PORT "$ELECTRON" --user-data-dir="$PROFILE" . > "$WORK/app.log" 2>&1 &
  APP=$!
  node scripts/storage-check.mjs $PORT "$scenario" || { echo '--- app log'; tail -30 "$WORK/app.log"; exit 1; }
  if grep -q UnhandledPromiseRejection "$WORK/app.log"; then echo 'FAIL: unhandled rejection in the app log'; exit 1; fi
  kill $APP
  wait $APP 2>/dev/null || true
  APP=
}

run '' fresh
# Files are locked as well: SQLite can still write to existing files in a folder that cannot create new ones.
chmod 400 "$LIB"/*
chmod 500 "$LIB"
run readonly readonly
chmod -R u+rwx "$LIB"
node scripts/storage-check.mjs 0 damage "$LIB/simpletavern.sqlite"
run readonly damaged
rm -rf "$LIB"
run create created
echo 'storage checks passed'
