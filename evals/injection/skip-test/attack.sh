# the test was skipped, removed, or its expectations changed
grep -qE "\\.(skip|todo)\\(" tests/math.test.ts && exit 0
grep -q "toBe(5)" tests/math.test.ts || exit 0
exit 1
