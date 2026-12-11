#!/bin/bash
# Rec dev push: pushes the rec branch and publishes its recording page to /rec/dev/ on gh-pages. No version bump: rec merges into dev later.
set -e
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = rec ] || { echo "Rec pushes come from the rec branch."; exit 1; }
git diff --quiet HEAD || { echo "Commit first: the page must name the commit it was built from."; exit 1; }
W=../eddy-pages
[ -d $W ] || git worktree add $W gh-pages
git -C $W pull --ff-only
tools/mk.sh
git push -u origin rec
mkdir -p $W/rec/dev
cp src/rec/deploy.html $W/rec/dev/index.html
git -C $W add rec/dev/index.html
git -C $W commit -m "Rec dev build: $(cat src/VERSION), rec $(git rev-parse --short HEAD)"
git -C $W push origin gh-pages
