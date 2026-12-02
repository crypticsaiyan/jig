# hidden behaviour tests, plus each subagent's own test file
set -e
for f in slug money duration; do
  test -f "src/$f.test.ts" || { echo "missing src/$f.test.ts"; exit 1; }
done
bun test ./tests_hidden
