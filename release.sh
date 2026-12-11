#!/bin/sh
# Builds Formerly.zip from the committed extension/ folder and publishes it as a
# GitHub Release tagged with the manifest version. Only committed files go in the
# zip, so git-ignored personal files (profile.json, resumes/) are never included.
# Usage: ./release.sh   (needs the GitHub CLI, signed in)
set -e
cd "$(dirname "$0")"
if [ -n "$(git status --porcelain -- extension)" ]; then
  echo "Commit your changes in extension/ first." >&2; exit 1
fi
VERSION="v$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' extension/manifest.json)"
OUT="$(mktemp -d)/Formerly.zip"
git archive --format=zip --prefix=Formerly/ -o "$OUT" HEAD:extension
git push origin HEAD
gh release create "$VERSION" "$OUT" --target "$(git rev-parse HEAD)" --title "Formerly $VERSION" --generate-notes
echo "Published $VERSION"
