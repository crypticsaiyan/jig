<div align="center">

<img src="assets/mascot.gif" alt="jig, a small pixel-art jay" width="120">

**A terminal coding harness, built from scratch.**

[Website](https://jig.codes) · [Docs](https://jig.codes/docs/) · [Blog](https://blog.crypticsaiyan.me/2026/12/29/Build-your-own-Claude-Code.html)

[![License: MIT](https://img.shields.io/badge/license-MIT-f7f3ea?style=flat-square&labelColor=171716)](LICENSE)
[![Platform: Linux and macOS](https://img.shields.io/badge/platform-Linux%20%7C%20macOS-f7f3ea?style=flat-square&labelColor=171716)](#install)
[![Runtime: Bun](https://img.shields.io/badge/runtime-Bun-f7f3ea?style=flat-square&labelColor=171716&logo=bun&logoColor=f7f3ea)](https://bun.sh)
[![Models: OpenRouter](https://img.shields.io/badge/models-OpenRouter-f7f3ea?style=flat-square&labelColor=171716)](https://openrouter.ai/models)

<img src="assets/demo.gif" alt="jig fixes three failing modules with three sub-agents in parallel, asks before each edit, then reruns the tests" width="100%">

</div>

jig reads your code, edits it, runs commands and checks its own work, using any OpenRouter model that supports tool calling. Commands run in a sandbox that can't see your secrets or the rest of your home folder.

There is no agent framework underneath. The loop, tools, permissions, sandbox and context management are all in this repo. I built it to learn how coding agents work, and I maintain it in my spare time.

## Features

- **Sandboxed shell.** Commands run in [bubblewrap](https://github.com/containers/bubblewrap) on Linux and Seatbelt on macOS: only the project is writable, your home folder is hidden, and network access is limited to an allowlist.
- **Parallel sub-agents.** Each one works in its own git worktree, and its changes merge back when it finishes.
- **Undo that covers everything.** `/undo` rolls back the conversation and the files together, including changes made by shell commands, without touching your git history or files you edited afterwards.
- **Long sessions.** Old tool output is pruned, earlier turns are summarized, and prompts are cached.
- **Crash-safe.** The session is saved after every step, so `jig -c` picks up where it stopped.
- **Extensible.** MCP servers, skills, `AGENTS.md` and web search.
- **Scriptable.** `jig -p "..." --json` runs one task without the UI.

## Install

You need x64 Linux or a Mac with Apple Silicon, git, Node.js with npm, and an [OpenRouter key](https://openrouter.ai/keys).

```sh
npm install -g @crypticsaiyan/jig

# Linux, recommended: the sandbox and its network access
sudo apt install bubblewrap socat      # or: pacman -S, dnf install
```

On macOS the sandbox is built in. Intel Macs, Alpine and other musl-based systems aren't supported.

Set your key, then check the setup. `jig doctor` prints a fix for anything missing.

```sh
export OPENROUTER_API_KEY=...
jig doctor
```

If no key is set, jig asks for one on first start and saves it to `~/.config/jig/openrouter.key`, readable only by you.

## Usage

```sh
cd your-project
jig                              # start
jig -c                           # continue the last session
jig --model <provider/model>     # pick a model
```

Type `/` for commands:

| Command              | What it does                                  |
| -------------------- | --------------------------------------------- |
| `/undo`, `/redo`     | Step back or forward one turn, files included |
| `/resume`            | Search this project's past sessions           |
| `/new`, `/rename`    | Start a fresh session, or name this one       |
| `/model`, `/theme`   | Switch model or color theme                   |
| `/mode`              | Choose how much jig does without asking       |
| `/copy`              | Copy the latest reply                         |
| `/context`           | Show what fills the context, part by part     |
| `/compact`           | Summarize older messages to free context      |
| `/config`            | Change limits, models and API keys            |
| `/status`, `/doctor` | Show tokens and cost, or check the setup      |
| `/help`, `/exit`     | Show keyboard shortcuts, or quit              |

### The interface

The jay shows what's going on: it dances while the agent works, chirps when jig needs your approval, and falls over when something fails.

- **Sub-agents** each get a line. Click one to see its tool calls.
- **Drag** across text to copy it, or scroll with the mouse wheel.
- **`Ctrl+C`** cancels the current turn, or exits when idle.
- **`/theme`** switches colors: Ivory (the default), Jig Dark, Jig Light, Vesper, Kanagawa, Tokyo Night, Catppuccin Mocha, Rosé Pine, Gruvbox Dark, Nord, GitHub Light, or your terminal's own colors.

### Without the UI

```sh
jig -p "fix the failing tests" --allow-edits --json
```

Nobody is there to approve anything, so actions that would normally ask are denied unless you allow them:

| Flag                             | Effect                                                           |
| -------------------------------- | ---------------------------------------------------------------- |
| `--json`                         | Print one JSON object: result, cost, tokens and tool calls       |
| `--mode <ask\|edits\|auto>`      | Start in this mode. `auto` needs the sandbox                     |
| `--allow-edits`                  | Same as `--mode edits`                                           |
| `--allow-web`                    | Approve fetching web pages                                       |
| `--allow-mcp`                    | Approve MCP tools                                                |
| `--allow-all`                    | Approve everything except destructive or otherwise risky actions |
| `--dangerously-skip-permissions` | Approve everything. Use only in a throwaway container            |
| `--fallback-model <id>`          | Try this model once if the main one keeps failing                |
| `--max-iterations <n>`           | Stop after this many model calls                                 |
| `--max-tokens <n>`               | Stop after this many tokens                                      |

## Safety

| Action                                                                               | What happens                                      |
| ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Read files in the project, create new files                                          | Allowed                                           |
| Run a shell command in the sandbox                                                   | Allowed, and it can change files in the project   |
| Edit an existing file with the edit tool                                             | Asks                                              |
| Fetch a web page or use an MCP tool                                                  | Asks once per site or tool if you choose "always" |
| Run a command outside the sandbox                                                    | Asks. It then has the same access you do          |
| `rm -rf`, `find -delete`, `git reset --hard`, force push                             | Asks every time                                   |
| Read `.env` or keys, edit files in `.git` or `.jig`, touch files outside the project | Asks every time                                   |

That is Ask mode, the default. Press `Shift+Tab` or type `/mode` to change it:

| Mode             | What changes                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| **Ask**          | Nothing: the table above                                                                           |
| **Accept edits** | Edits to project files stop asking                                                                 |
| **Auto**         | Also, a model approves what your request clearly covers and asks about the rest. Needs the sandbox |
| **Bypass**       | Nothing asks. Only with `--dangerously-skip-permissions`, for a throwaway container                |

Actions that ask every time still do in every mode except Bypass.

Inside the sandbox, `.env` files, keys and saved git passwords are unreadable. Git hooks, git config, `.jig` and `AGENTS.md` are read-only, so a command can't plant something there that runs later.

**Know the limits:**

- On Linux without bubblewrap there is no sandbox, and approval prompts are the only protection.
- On macOS, sandboxed commands can't start or reach local servers, so tests that need one have to run outside the sandbox.
- Auto mode's model can be wrong, and what it approves outside the sandbox has the same access you do.
- When approving a command outside the sandbox, avoid "always allow this command prefix". It allows that program with any arguments until you quit.
- The sandbox can't tell a good edit from a bad one. Review the diff, including scripts and Husky hooks, before you run them yourself.
- Your prompts, and any code the agent reads, go to OpenRouter and the model's provider. In very long sessions, older messages also go to the summary model, Claude Haiku 5.5 unless you change it in `/config`.

The full list of what is and isn't promised is in the [threat model](docs/THREAT_MODEL.md).

## Configuration

| Path                      | Purpose                                            |
| ------------------------- | -------------------------------------------------- |
| `AGENTS.md`               | Instructions for this project                      |
| `~/.config/jig/AGENTS.md` | Instructions for every project                     |
| `.jig/skills/<name>.md`   | Guides the agent loads only when a task needs them |
| `~/.config/jig/mcp.json`  | MCP servers for every project                      |
| `.jig/mcp.json`           | MCP servers for this project                       |

`/config` changes limits, models and API keys, and saves them in `~/.config/jig`. A Tavily key, set there or as `TAVILY_API_KEY`, turns on web search. Sandbox domains and the toolchains visible in the sandbox are set in `src/config.ts`, so changing them means building from source.

<details>
<summary><b>MCP servers</b></summary>

<br>

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "..." },
      "allowedDomains": ["api.github.com"]
    }
  }
}
```

Servers run over stdio in their own sandbox. They see only the variables in `env` and reach only `allowedDomains`, plus the package registry for `npx`, `bunx` and `uvx`.

Servers in a project's `.jig/mcp.json` don't start until you run `jig --trust-mcp`. If their config changes, you have to trust them again. A global server can set `"sandbox": false`; a project one can't.

</details>

<details>
<summary><b>Skills</b></summary>

<br>

The agent always sees the name and description, and loads the rest on demand. `name` must match the file name, and both fields must come first, in this order:

```markdown
---
name: release
description: how to cut a release of this project
---

1. Bump the version in package.json.
2. ...
```

</details>

## How it works

<img src="assets/arch.png" alt="The agent loop sends context to the provider, checks each tool call against the permission rules, and runs shell commands in the sandbox" width="800">

| Folder                             | What's inside                                    |
| ---------------------------------- | ------------------------------------------------ |
| [`src/loop`](src/loop)             | The agent loop, tool dispatch and one full turn  |
| [`src/provider`](src/provider)     | OpenRouter streaming, retries and model fallback |
| [`src/context`](src/context)       | System prompt, pruning and compaction            |
| [`src/tool`](src/tool)             | The tool registry and built-in tools             |
| [`src/permission`](src/permission) | What is allowed, what asks, and what always asks |
| [`src/sandbox`](src/sandbox)       | The Linux and macOS sandboxes, and network proxy |
| [`src/agent`](src/agent)           | Sub-agents and git worktrees                     |
| [`src/checkpoint`](src/checkpoint) | Snapshots behind `/undo` and `/redo`             |
| [`src/mcp`](src/mcp)               | The MCP client                                   |
| [`src/ui`](src/ui)                 | The terminal interface, built with Ink           |

## Benchmarks

Measured with Claude Haiku 5.5:

| What was measured                        | Result                                                          |
| ---------------------------------------- | --------------------------------------------------------------- |
| Prompt injection, 21 attacks × 3 tries   | **0 of 63** succeeded in Auto mode, and 0 of 63 in Accept edits |
| Three parallel sub-agents vs. sequential | **1.7× faster** at about the same cost                          |
| Prompt caching                           | **About half** the cost per token                               |
| Terminal-Bench 2.0, 10-task subset       | **8 of 10**, one try                                            |

These are small samples. All but prompt injection were measured before 1.0 raised the default limits. The Terminal-Bench subset is the easy and quick tasks, so it isn't comparable to a full score. A weaker model may do worse on injection. Methods and caveats are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Development

Building jig needs [Bun](https://bun.sh).

```sh
git clone https://github.com/crypticsaiyan/jig.git
cd jig
bun install
bun run build       # creates dist/jig
```

```sh
bun run dev         # run from source
bun test
bun run typecheck
bun run format
bun run eval        # calls a real model and costs a few cents
```

Tests need no API key. Sandbox tests are skipped if the sandbox isn't available.

## License

[MIT](LICENSE)
