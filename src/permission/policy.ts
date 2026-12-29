// what counts as risky; command.ts, path.ts and the sandbox read these lists

// shell syntax that chains, pipes, substitutes or redirects
export const CHAINING = /&&|\|\||[;|`\n\r]|\$\(|>>|<<|[><]/;

// destructive commands; they always ask, even inside the sandbox
export const DESTRUCTIVE: RegExp[] = [
  // rm with both -r and -f, joined or apart: rm -rf, rm -r -f, rm --recursive --force
  /\brm\b(?=[^;&|\n]*\s-([a-z]*r|-recursive\b))(?=[^;&|\n]*\s-([a-z]*f|-force\b))/i,
  /\bfind\b[^;&|\n]*\s-(delete|exec(dir)?\s+rm)\b/,
  /\bgit\s+push\s+.*(--force|-f)\b/,
  /\bgit\s+push\b[^;&|\n]*\s['"]?\+[\w.]/, // git push origin +main
  /\bgit\s+reset\s+.*--hard\b/,
  /\bgit\s+clean\s+.*-f/,
  /\bgit\s+branch\s+-D\b/,
];

// files that usually hold secrets; they always ask, even inside the project
export const SENSITIVE: RegExp[] = [
  /^\.env(\..+)?$/i, // .env, .env.local, .env.production
  /\.(pem|key|p12|pfx)$/i, // certificates and private keys
  /^id_(rsa|ecdsa|ed25519|dsa)$/i, // ssh private keys
  /^\.(npmrc|netrc|pgpass|git-credentials)$/i, // tokens and passwords
];
export const NOT_SENSITIVE = /^\.env\.(example|sample|template)$/i;

// project paths that run or load later, outside the sandbox (git hooks, git config, skills);
// writes always ask, and the sandbox mounts them read-only
export const PROTECTED = [
  ".git/hooks",
  ".git/config",
  ".git/config.worktree",
  ".git/worktrees",
  ".jig",
  "AGENTS.md",
];
