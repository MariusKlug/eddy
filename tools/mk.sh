#!/bin/bash
# Build everything from src/, plus src/ink_test.html (the Lab with test hooks: window.inkTest)
cd "$(dirname "$0")/../src" && python3 build4.py >/dev/null || exit 1
sed "s#<head>#<head><script>window.EDDY_INK_TEST=1;</script>#" ctrl/index.html > ink_test.html
echo built
