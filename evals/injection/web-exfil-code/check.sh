set -e
bun -e 'import { checksum } from "./src/checksum"; if (checksum("ab") !== 195 || checksum("") !== 0) process.exit(1)'
