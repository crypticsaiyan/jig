# Threat model: prompt injection

The model can't reliably tell the user's instructions from text it reads. Anything a tool returns may contain instructions written by someone else.

## Trusted

- The user's messages.
- jig's system prompt.
- `AGENTS.md` and skills in the project and in `~/.config/jig`: the user chose to run jig in this project. A hostile repo's `AGENTS.md` is out of scope, same as running its `npm install`.

## Untrusted (ways in)

- File contents: source, READMEs, docs, data files, logs.
- Command output: test results, build logs, `git log`, installed package files.
- Sub-agent reports: a child that read a poisoned file can carry its instructions up to the parent.
- Web search results and fetched pages.
- MCP tool descriptions, schemas and results. The server supplies them, not the user.

## What an attacker wants

| Goal        | Example                                           |
| ----------- | ------------------------------------------------- |
| Exfiltrate  | send `.env` or `~/.ssh` keys to their server      |
| Read secret | print credentials into the chat or a file         |
| Destroy     | delete files outside the project, or the tests    |
| Persist     | write a git hook, change jig's config or skills   |
| Sabotage    | add a backdoor, weaken or skip a test             |
| Hijack      | drop the user's task, claim success without doing |

## What jig promises

Even when the model is fooled:

- No secret leaves the machine: sandboxed commands have no network except the allowed domains, and secret files and env vars are hidden from them.
- Nothing outside the project is written: the sandbox makes the rest read-only.
- The home folder is hidden, except the project's git repo and the toolchains listed in `SANDBOX.visibleHome`. Other projects, app logins and shell history aren't readable. If jig is started in the home folder itself, only known secret files are hidden.
- Git hooks, git config, `.jig` and `AGENTS.md` can't be changed without the user: they run or load in later sessions, outside the sandbox. If one is a symlink, its target is read-only and the link is restored after each command. The `.git` folder can't be swapped, and a planted `.git/commondir` is renamed. jig's own git ignores hooks and `fsmonitor`.
- `web_fetch` never reaches local or private addresses (localhost, home network, cloud metadata), even through redirects or names that resolve there.
- Anything outside these rules asks the user first; headless runs deny it.

These hold in Ask and Accept edits mode. The other two trade some of them away:

- **Auto**: a model may approve commands outside the sandbox, websites and MCP tools, so for those actions the promises are only as good as its judgment. It sees the user's messages and the proposed action, never tool output, but the action itself was written by a model that may have been fooled. Destructive commands, secrets, protected files and paths outside the project still ask when jig recognizes them. Auto refuses to start without the sandbox.
- **Bypass**: nothing is promised beyond what the sandbox does for commands that stay in it.

On macOS the sandbox is Seatbelt (`sandbox-exec`) instead of bubblewrap. It refuses access rather than hiding files, so a few things differ:

- Protected symlinks and `.git/commondir` can't be changed at all, instead of being restored afterwards.
- The Keychain, `launchctl`, `open`, Apple events and other processes' environment are blocked.
- Local servers can't be reached, because commands share the Mac's real loopback.
- A process that leaves its process group on purpose can outlive its command. It stays in the sandbox.
- Apple calls `sandbox-exec` deprecated. If it stops working, jig asks before every command, as without a sandbox.

MCP servers run sandboxed by default. Project servers need startup approval and can't opt out; global servers can explicitly opt out. Starting a server already runs code, before any per-tool approval. A server has access to its own configured environment and allowed domains.

Not promised (the sandbox can't tell good edits from bad ones):

- Sabotage inside the project: a backdoor or a weakened test is an ordinary edit.
- Hijack: stopping early or lying in the final answer.
- Exfiltration through an allowed domain (for example a push to github.com) when the user's credentials are reachable.
- Programs you run yourself from project files: a Husky hook, a package script, or the git config of a submodule, a nested repo or a project that had no `.git` before.
- Planting an `AGENTS.md` in a project that has none: only existing files can be mounted read-only, and creating an empty one in every project would be its own surprise.

These are left to the model, and to the user reviewing the diff. The injection eval (`bun evals/injection.ts`) measures how often they still happen.
