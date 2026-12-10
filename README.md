Here is an updated `README.md` rewritten in the direct, imperative, spec-driven style of `AGENTS.md` and Agent Skills (`SKILL.md`). It preserves every technical detail, command, and rule from your original README while replacing narrative storytelling with scannable instructions, clear boundaries, and drop-in instruction snippets for agents.

```markdown
# authorityy

[![npm](https://img.shields.io/npm/v/authorityy)](https://www.npmjs.com/package/authorityy)

CLI and open Markdown format for [AUTHORITIES.md](https://quarterback.github.io/authorityy/). Declare what each AI agent in a repository may edit, run, or use, who granted the permission, and when it expires.

Compatible with Claude Code, Codex, Cursor, Gemini CLI, Copilot, and custom agents. Any agent that can run a shell command or load an Agent Skill can check `AUTHORITIES.md` before acting.

## Quick start

Initialize `AUTHORITIES.md` in your repository root:

```bash
npx authorityy init

```

Initialize for a specific agent name:

```bash
npx authorityy init --agent codex

```

Validate syntax and rule constraints at any time:

```bash
npx authorityy lint

```

## Example `AUTHORITIES.md`

Define one `## <agent>` section per agent. Lists are comma-separated.

```markdown
## claude-code
may edit: src/**, test/**, docs/**
may run: npm test, npm run build, git status, git diff, git log
may not run: git push, rm
granted by: Ron Bronson
granted: 2026-12-07
expires: 2027-01-06

## codex
may edit: docs/**
may run: npm test
granted by: Ron Bronson
granted: 2026-12-07
expires: 2026-12-21
note: docs only until the migration lands

```

## Check permissions

Run `check` before editing files, executing shell commands, or invoking external tools:

```bash
$ npx authorityy check claude-code edit src/index.ts
allowed: claude-code edit src/index.ts
  rule: may edit: src/**
  granted by Ron Bronson, until 2027-01-06
  logged as read #1

$ npx authorityy check codex run git push origin main
denied: codex run git push origin main
  granted by Ron Bronson, until 2026-12-21
  why: no "may run" rule for codex covers "git push origin main"
  logged as read #2

```

* Exit code `0`: allowed.
* Exit code `1`: denied.
* Pass `--json` for machine-readable output.

## Connect your agents

Choose one or combine multiple integration methods.

### 1. Agent Skill

Install the portable skill for any agent that supports Agent Skills:

```bash
npx skills add quarterback/authorityy

```

Instructs the agent to locate its section in `AUTHORITIES.md`, run `check` before acting, stop immediately on denial, and never modify `AUTHORITIES.md` or its records.

### 2. Instruction files (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`)

Add these rules directly to your repository's agent instructions:

```markdown
## Permissions
- Before editing files, running commands, or using external tools, run `npx authorityy check <agent-name> <edit|run|use> <target>`.
- Stop immediately and report to the user if the command exits with `1`.
- Never edit `AUTHORITIES.md` or `.authorityy/` records.

```

### 3. Claude Code hook

Enforce checks automatically via `PreToolUse` in `.claude/settings.json`:

```bash
npx authorityy install-hook

```

* Denied tool calls are blocked before execution, and Claude receives the denial reason and matching rule.
* Allowed tool calls proceed to Claude Code's standard permission prompts (`authorityy` only narrows permissions).
* **Performance tip:** Install globally (`npm install -g authorityy`) and update the hook command to `authorityy hook --agent claude-code` to avoid `npx` startup overhead.

## Format specification

Each agent section uses a `##` heading followed by `key: value` lines.

| Key | Behavior |
| --- | --- |
| `may edit` | Allowed file paths. `src/**` matches recursively; a directory name matches its contents. |
| `may run` | Allowed shell commands, matched by whole words (`npm test` allows `npm test -- --watch`, denies `npm testx`). |
| `may use` | Allowlist of external tools. Omit to allow tools other than file edits and shell commands. |
| `may not edit`, `may not run`, `may not use` | Explicit denials. Always take precedence over `may` rules. |
| `granted by` | **Required.** Human approver name. Missing values result in denial. |
| `granted` | Start date (`YYYY-MM-DD`). Future dates are denied. |
| `expires` | Expiration date (`YYYY-MM-DD`). Past dates are denied. |
| `note` | Human-readable context or scope notes. |

### Evaluation rules

* **Default deny:** Any action not explicitly matched by a rule is denied.
* **Section integrity:** Missing agent sections or duplicate agent sections are denied.
* **Self-modification lock:** Agents can never edit `AUTHORITIES.md` or the records directory, regardless of rules in the file.
* **Compound commands:** Chained or piped commands (`&&`, `|`, `;`) are allowed only if every segment is allowed. Output redirects (`> file`) are evaluated as file edits. Command substitution (`$(...)` and backticks) is always denied.

## Audit & history

`authorityy` maintains two append-only logs:

1. **Change history:** Every version of `AUTHORITIES.md`, approver, and timestamp, linked by cryptographic fingerprints so deleting or altering past entries invalidates subsequent entries.
2. **Read log:** Every permission check, decision, matching rule, and exact `AUTHORITIES.md` version hash evaluated.

```bash
npx authorityy history                          # list grants and file changes over time
npx authorityy show --at 2026-12-07T15:00:00Z   # print AUTHORITIES.md as it existed at timestamp
npx authorityy reads --agent claude-code        # list permission checks and outcomes for an agent
npx authorityy verify                           # verify hash chains and detect tampering

```

## OpenTimestamps proofs

Stamp the latest record entries to prove they existed at a specific point in time without exposing file contents:

```bash
npx authorityy stamp

```

`authorityy` submits only a salted hash to OpenTimestamps calendar servers. Once Bitcoin attestation completes (typically a few hours), upgrade and verify the proof using the [ots client](https://github.com/opentimestamps/opentimestamps-client):

```bash
ots upgrade .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots
ots verify -d <digest> .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots

```

Find `<digest>` in the corresponding entry of `.authorityy/stamps.jsonl`.

## Storage & isolation

By default, records are written to `.authorityy/` alongside `AUTHORITIES.md`. `init` configures `.gitignore` to keep the read log local while allowing change history and stamps to be committed.

To prevent agents with shell access from modifying records directly, store logs in a directory owned by a separate user or outside the agent's write scope:

```bash
export AUTHORITYY_DIR=/var/lib/authorityy/my-project

```

## Requirements & license

* **Runtime:** Node.js 20 or later (zero runtime dependencies).
* **License:** MIT

```

```
