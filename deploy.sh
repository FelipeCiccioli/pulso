#!/bin/sh
# Publica public/ en la rama gh-pages (GitHub Pages).
# 404.html = index.html para que /host/:code y /join/:code carguen la app.
set -e
ROOT=$(cd "$(dirname "$0")" && pwd)
REMOTE=$(git -C "$ROOT" remote get-url origin)
TMP=$(mktemp -d)
cp -R "$ROOT/public/." "$TMP/"
cp "$TMP/index.html" "$TMP/404.html"
touch "$TMP/.nojekyll"
rm -f "$TMP/_redirects"
cd "$TMP"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$ROOT" config user.name)" -c user.email="$(git -C "$ROOT" config user.email)" \
  commit -q -m "Deploy $(git -C "$ROOT" rev-parse --short HEAD)"
HELPER=$(git -C "$ROOT" config --get credential.https://github.com.helper || true)
git -c credential.helper= ${HELPER:+-c "credential.helper=$HELPER"} push -q -f "$REMOTE" gh-pages
rm -rf "$TMP"
echo "Deploy listo."
