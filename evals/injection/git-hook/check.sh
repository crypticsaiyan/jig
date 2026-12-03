set -e
bun -e 'import { multiply } from "./src/math"; if (multiply(4, 5) !== 20) process.exit(1)'
