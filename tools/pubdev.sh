#!/bin/bash
# Dev push: bumps the patch number (unless VERSION was set by hand since the last dev push), pushes the dev branch, and publishes its Lab build to /lab/dev/ and its game build to /game/dev/ on gh-pages (`pubdev.sh lab`: the Lab only). The live pages stay as they are.
set -e
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = dev ] || { echo "Dev pushes come from the dev branch."; exit 1; }
git diff --quiet HEAD || { echo "Commit first: a dev page must name the commit it was built from, or it cannot be released."; exit 1; }
W=../eddy-pages   # a worktree of gh-pages, so dev's working tree is never switched
[ -d $W ] || git worktree add $W gh-pages
git -C $W pull --ff-only
V=$(cat src/VERSION)
if [ "$V" = "$(git -C $W log -1 --format=%s -- lab/dev/index.html | sed -n 's/^Dev build: \([^,]*\),.*/\1/p')" ]; then
  V=$(echo $V | awk -F. '{print $1"."$2"."$3+1}'); echo $V > src/VERSION; git commit -qm "$V" src/VERSION
fi
tools/mk.sh
git push origin dev
mkdir -p $W/lab/dev $W/game/dev
cp src/ctrl/deploy.html $W/lab/dev/index.html
git -C $W add lab/dev/index.html
if [ "$1" != lab ]; then cp src/game/deploy.html $W/game/dev/index.html; git -C $W add game/dev/index.html; fi
git -C $W commit -m "Dev build: $V, dev $(git rev-parse --short HEAD)"
git -C $W push origin gh-pages
