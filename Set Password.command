#!/bin/zsh
# Double-click this file to set or change the sign-in password.
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")" || exit 1
npm run -s set-password
echo
read -r "?Press Return to close this window."
