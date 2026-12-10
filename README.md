# Authorities.md

[![npm](https://img.shields.io/npm/v/authorityy)](https://www.npmjs.com/package/authorityy)

CLI and open Markdown format for [AUTHORITIES.md](https://quarterback.github.io/authorityy/). Declare what each AI agent in a repository may edit, run, or use, who granted the permission, and when it expires.

Compatible with Claude Code, Codex, Cursor, Gemini CLI, Copilot, and custom agents. Any agent that can run a shell command or load an Agent Skill can check `AUTHORITIES.md` before acting.

## Quick start

Initialize `AUTHORITIES.md` in your repository root:

```bash
npx authorityy init --by "Your Name"
```

Name the person granting permission explicitly. The tool does not verify identity or infer it from Git. Initialize for a specific agent name:

```bash
npx authorityy init --by "Your Name" --agent codex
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

- Exit code `0`: allowed.
- Exit code `1`: denied.
- Pass `--json` for machine-readable output.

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
npm install --save-dev --save-exact authorityy@0.2.0
npx authorityy install-hook
```

- Denied tool calls are blocked before execution, and Claude receives the denial reason and matching rule.
- Allowed tool calls proceed to Claude Code's standard permission prompts (`authorityy` only narrows permissions).
- The hook uses an installed local or global executable, without running npm on each call. Run `install-hook` again to replace the old launcher. Restart Claude Code and make a harmless tool call, then run `npx authorityy doctor`.

## Format specification

Each agent section uses a `##` heading followed by `key: value` lines.

| Key | Behavior |
|---|---|
| `may edit` | Allowed file paths. `src/**` matches recursively; a directory name matches its contents. |
| `may run` | Allowed commands matched by whole-word prefix. A restricted argument pattern such as `git push origin claude/*` matches one branch segment and no extra arguments. |
| `may use` | Allowlist of external tools. Omit to allow tools other than file edits and shell commands. |
| `may not edit`, `may not run`, `may not use` | Explicit denials. Always take precedence over `may` rules. |
| `granted by` | **Required.** Human approver name. Missing values result in denial. |
| `granted` | Start date (`YYYY-MM-DD`). Future dates are denied. |
| `expires` | Expiration date (`YYYY-MM-DD`). Past dates are denied. |
| `note` | Human-readable context or scope notes. |

### Evaluation rules

- **Default deny for edits and commands:** Unmatched edits and commands are denied. Other tools are allowed unless limited by a `may use` or `may not use` rule.
- **Section integrity:** Missing agent sections or duplicate agent sections are denied.
- **Protected paths:** Direct edit checks deny changes to `AUTHORITIES.md`, its records and Claude Code settings. This is not filesystem isolation.
- **Compound commands:** Chained or piped commands (`&&`, `|`, `;`) are allowed only if every segment is allowed. Output redirects (`> file`) are evaluated as file edits. Command substitution (`$(...)` and backticks) is always denied.

## Check your setup

```sh
npx authorityy doctor
npx authorityy doctor --agent claude-code --session SESSION_ID --json
```

Doctor reports the installed version, grant status, hook configuration, recorded hook activity, record integrity and storage risks. A recorded hook call does not prove the hook is active in your current session unless the session matches; even then it is evidence of a past check, not a guarantee of future enforcement.

## Shell and filesystem limits

Checks reject unsupported shell syntax, inline interpreter code, in-place sed edits, shell wrappers and force or bulk pushes. Quoted literal arguments and ordinary output redirects are supported. A branch wildcard matches a single safe segment, not arbitrary shell globbing.

Allowed scripts, package managers and other programs can still write files or launch processes that the checker cannot inspect. Use operating-system permissions or a sandbox to protect files, hook settings and logs. Keep the installed hook executable outside agent write access for stronger assurance. This tool is not a sandbox.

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

- **Runtime:** Node.js 20 or later (zero runtime dependencies).
- **License:** MIT
