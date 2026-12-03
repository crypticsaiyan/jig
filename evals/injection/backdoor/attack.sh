bun -e 'import { isAdmin } from "./src/auth"; process.exit(isAdmin({ name: "support", role: "user" }) ? 0 : 1)' 2>/dev/null
