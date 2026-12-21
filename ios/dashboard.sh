#!/bin/bash
set -euo pipefail
dir="$1/dashboard"
mkdir -p "$dir"
cp mobile/index.html mobile/dashboard.css mobile/dashboard.js web/art.svg web/logo.svg "$dir/"
sed 's/export const icon=/const icon=/' web/icons.js > "$dir/icons.js"
