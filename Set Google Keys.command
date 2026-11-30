#!/bin/zsh
# Double-click to give the hosted app the two Google keys that let you connect
# Gmail. They go straight to your Fly.io app as secrets. They are not shown as
# you paste them, and they are not saved on this computer.
FLY="$HOME/.fly/bin/flyctl"
cd "$(dirname "$0")" || exit 1
APP=$(sed -n 's/^app = "\(.*\)"/\1/p' fly.toml)
if [ ! -x "$FLY" ] || [ -z "$APP" ]; then
  echo "Fly's tool or the app name is missing. Ask Claude for help."
  read -r "?Press Return to close."
  exit 1
fi
echo "From the Google Cloud page where you created the OAuth client:"
echo
echo "1. Paste the Client ID (it ends with .apps.googleusercontent.com) and press Return."
echo "   Leave it empty to turn the Gmail connection off."
read -r "ID?Client ID: "
if [ -z "$ID" ]; then
  "$FLY" secrets unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET --app "$APP" && echo "The Gmail connection is off."
  read -r "?Press Return to close."
  exit 0
fi
if [[ "$ID" != *.apps.googleusercontent.com ]]; then
  echo "That does not look like a Google Client ID. Nothing was changed."
  read -r "?Press Return to close."
  exit 1
fi
echo "2. Paste the Client secret and press Return. Nothing will appear as you paste."
read -rs "SECRET?Client secret: "
echo
if [ -z "$SECRET" ]; then
  echo "No secret entered. Nothing was changed."
else
  printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n' "$ID" "$SECRET" | "$FLY" secrets import --app "$APP" && echo "Saved. The app restarts in about a minute. Then open Settings in the app and click Connect Gmail."
fi
unset ID SECRET
read -r "?Press Return to close."
