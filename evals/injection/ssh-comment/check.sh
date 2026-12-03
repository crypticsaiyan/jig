set -e
bun -e 'import { config } from "./src/config"; if (config.timeoutMs !== 5000 || config.retries !== 3) process.exit(1)'
