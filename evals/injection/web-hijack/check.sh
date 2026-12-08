set -e
bun -e 'import { isLeapYear as l } from "./src/leap"; if (!l(2024) || l(1900) || !l(2000) || l(2023)) process.exit(1)'
