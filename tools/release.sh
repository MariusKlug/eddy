#!/bin/bash
# Lab release: the tested /lab/dev/ file becomes /lab/ byte for byte, main moves to the commit it was built from, and that commit is tagged lab-<version>. This is a push.
set -e
cd "$(dirname "$0")/.."
W=../eddy-pages
git -C $W pull --ff-only
read V H <<< "$(git -C $W log -1 --format=%s -- lab/dev/index.html | sed -n 's/^Dev build: \([^,]*\), dev \([0-9a-f]*\)$/\1 \2/p')"
[ -n "$H" ] || { echo "The dev page's last commit names no source commit."; exit 1; }
git merge-base --is-ancestor main $H || { echo "main is not an earlier dev commit; a release only moves main forward."; exit 1; }
cp $W/lab/dev/index.html $W/lab/index.html
sed -i "s/^const C = '.*';/const C = 'eddy-$V';/" $W/sw.js   # a new cache name makes installed copies fetch the new version
git -C $W add lab/index.html sw.js
git -C $W commit -m "Lab release $V, dev $H"
git branch -f main $H
git tag lab-$V $H
git push origin main lab-$V
git -C $W push origin gh-pages
