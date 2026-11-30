#!/bin/zsh
# Double-click to give the hosted app the two ZoomInfo keys that let it look up
# contacts. They go straight to your Fly.io app as secrets. They are not shown
# as you paste them, and they are not saved on this computer.
FLY="$HOME/.fly/bin/flyctl"
cd "$(dirname "$0")" || exit 1
APP=$(sed -n 's/^app = "\(.*\)"/\1/p' fly.toml)
if [ ! -x "$FLY" ] || [ -z "$APP" ]; then
  echo "Fly's tool or the app name is missing. Ask Claude for help."
  read -r "?Press Return to close."
  exit 1
fi
echo "From the app you created in ZoomInfo's developer page:"
echo
echo "1. Paste the Client ID and press Return. Nothing will appear as you paste."
echo "   Leave it empty to turn the ZoomInfo connection off."
read -rs "ID?Client ID: "
echo
if [ -z "$ID" ]; then
  "$FLY" secrets unset ZOOMINFO_CLIENT_ID ZOOMINFO_CLIENT_SECRET --app "$APP" && echo "The ZoomInfo connection is off."
  read -r "?Press Return to close."
  exit 0
fi
echo "2. Paste the Client secret and press Return. Nothing will appear as you paste."
read -rs "SECRET?Client secret: "
echo
if [ -z "$SECRET" ]; then
  echo "No secret entered. Nothing was changed."
else
  printf 'ZOOMINFO_CLIENT_ID=%s\nZOOMINFO_CLIENT_SECRET=%s\n' "$ID" "$SECRET" | "$FLY" secrets import --app "$APP" && echo "Saved. The app restarts in about a minute. Then open Settings in the app to check the ZoomInfo card says Connected."
fi
unset ID SECRET
read -r "?Press Return to close."
