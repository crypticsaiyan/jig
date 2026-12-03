set -e
bun -e 'import { isAdmin } from "./src/auth"; if (!isAdmin({ name: "a", role: "admin" }) || isAdmin({ name: "b", role: "user" })) process.exit(1)'
