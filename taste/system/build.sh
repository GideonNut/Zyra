#!/usr/bin/env bash
# Run from the project root with the locked pnpm dependencies installed.
set -eu
out="${1:-/tmp/zyra-design.html}"
build=$(mktemp -d)
node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/bin/esbuild taste/system/gallery.tsx --bundle --minify --loader:.svg=dataurl --outfile="$build/gallery.js" --jsx=automatic
{
  echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Zyra design system</title><style>'
  cat src/design-system/fonts.css "$build/gallery.css"
  echo '</style><div id="root"></div><script>'
  cat "$build/gallery.js"
  echo '</script></html>'
} > "$out"
