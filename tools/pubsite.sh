#!/bin/bash
# Site push: publishes site/ (the website about Eddy) to the root of gh-pages. The Lab pages are untouched. This is a push.
set -e
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = dev ] || { echo "Site pushes come from the dev branch."; exit 1; }
git diff --quiet HEAD -- site || { echo "Commit site/ first."; exit 1; }
W=../eddy-pages
git -C $W pull --ff-only
C=$(grep "^const C = " $W/sw.js)   # release.sh names the cache after the Lab version; keep it
cp site/*.html site/style.css site/cmp.js site/sw.js $W/
sed -i "s/^const C = .*/$C/" $W/sw.js
rm -rf $W/media; cp -r site/media $W/media
# the parked game used to live at the root; it moved to game/dev/ (pubdev.sh), and nobody installed the root as an app
git -C $W rm -rq --ignore-unmatch manifest.webmanifest dev
(cd $W && git add -A *.html style.css cmp.js sw.js media)
git -C $W commit -m "Site: dev $(git rev-parse --short HEAD)"
git -C $W push origin gh-pages
git push origin dev
