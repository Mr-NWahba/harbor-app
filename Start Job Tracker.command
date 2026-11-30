#!/bin/zsh
# Double-click this file to start the tracker and open it in your browser.
# Close the Terminal window it opens (or press Control+C) to stop the tracker.
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")" || exit 1
URL="http://localhost:4317"

if ! command -v node >/dev/null; then
  echo "Node.js is not installed. Install it from nodejs.org, then try again."
  read -r "?Press Return to close."
  exit 1
fi

# If it is already running, just open it.
if curl -s -o /dev/null --max-time 2 "$URL/api/counts"; then
  echo "The tracker is already running. Opening it."
  open "$URL"
  exit 0
fi

echo "Starting the tracker. Keep this window open while you use it."
echo "To stop: close this window, or press Control+C."
echo
( sleep 1; open "$URL" ) &
exec node server/index.js
