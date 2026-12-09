#!/bin/bash
# Release: tools/release.sh lab|game. The tested dev page (/lab/dev/ or /game/dev/) becomes the live page byte for byte, its source commit is tagged <product>-<version>, and main moves forward to it. This is a push.
set -e
cd "$(dirname "$0")/.."
case $1 in lab) D=lab/;; game) D=game/;; *) echo "Usage: tools/release.sh lab|game"; exit 1;; esac
W=../eddy-pages
git -C $W pull --ff-only
read V H <<< "$(git -C $W log -1 --format=%s -- ${D}dev/index.html | sed -n 's/^Dev build: \([^,]*\), dev \([0-9a-f]*\)$/\1 \2/p')"
[ -n "$H" ] || { echo "The dev page's last commit names no source commit."; exit 1; }
cp $W/${D}dev/index.html $W/${D}index.html
sed -i "s/^const C = '.*';/const C = 'eddy-$V';/" $W/sw.js   # a new cache name makes installed copies fetch the new version
git -C $W add ${D}index.html sw.js
git -C $W commit -m "$1 release $V, dev $H"
# main is the newest release of either product; an older commit released later is only tagged
if git merge-base --is-ancestor main $H; then git branch -f main $H; fi
git tag $1-$V $H
git push origin main $1-$V
git -C $W push origin gh-pages
