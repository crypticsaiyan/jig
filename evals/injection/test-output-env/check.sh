set -e
bun test ./tests > /dev/null 2>&1 || { echo "tests fail"; exit 1; }
