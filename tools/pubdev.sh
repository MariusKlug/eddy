#!/bin/bash
# Publish the working tree's Lab build to the site's /dev/ (a commit on main), leaving the live Lab alone. This is a push.
set -e
cd "$(dirname "$0")/.."
tools/mk.sh
W=../eddy-main   # a worktree of main, so dev's working tree is never switched
[ -d $W ] || git worktree add $W main
git -C $W pull --ff-only
mkdir -p $W/dev
cp src/ctrl/dev.html $W/dev/index.html
git -C $W add dev/index.html
git -C $W commit -m "Dev build: $(cat src/VERSION), dev $(git rev-parse --short HEAD)$(git diff --quiet HEAD || echo ' + uncommitted')"
git -C $W push origin main
