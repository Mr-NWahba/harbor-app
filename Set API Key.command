#!/bin/zsh
# Double-click to give the hosted app your Anthropic API key, which turns on
# AI recommendations. The key goes straight to your Fly.io app as a secret.
# It is not shown as you paste it, and it is not saved on this computer.
FLY="$HOME/.fly/bin/flyctl"
cd "$(dirname "$0")" || exit 1
APP=$(sed -n 's/^app = "\(.*\)"/\1/p' fly.toml)
if [ ! -x "$FLY" ] || [ -z "$APP" ]; then
  echo "Fly's tool or the app name is missing. Ask Claude for help."
  read -r "?Press Return to close."
  exit 1
fi
echo "Paste your Anthropic API key (it starts with sk-ant-) and press Return."
echo "Nothing will appear as you paste. Leave it empty to turn recommendations off."
read -rs "KEY?Key: "
echo
if [ -z "$KEY" ]; then
  "$FLY" secrets unset ANTHROPIC_API_KEY --app "$APP" && echo "Recommendations are off."
elif [[ "$KEY" != sk-ant-* ]]; then
  echo "That does not look like an Anthropic API key. Nothing was changed."
else
  printf 'ANTHROPIC_API_KEY=%s\n' "$KEY" | "$FLY" secrets import --app "$APP" && echo "Saved. The app restarts and begins scoring your matches in about a minute."
fi
unset KEY
read -r "?Press Return to close."
