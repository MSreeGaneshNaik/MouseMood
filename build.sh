#!/bin/sh
set -e
cd "$(dirname "$0")"
npx esbuild src/index.ts --bundle --format=iife --global-name=MouseMood --outfile=dist/mouse-mood.js --minify
(printf 'window.MOOD_MODEL='; cat model/mood.min.json; printf ';\n') > dist/model.js

npx esbuild src/hud.ts --bundle --format=iife --minify --loader:.json=json --outfile=dist/mouse-mood-hud.js
