# AUTHORITIES.md

[![npm](https://img.shields.io/npm/v/authorityy)](https://www.npmjs.com/package/authorityy)

Permissions and audit records for AI coding agents.

Use AUTHORITIES.md to give each coding agent permission to edit specific files and run specific commands. Name who approved the work and when permission expires. authorityy checks each requested action against the file and logs the decision.

Use the command-line tool with your existing agent instructions, or install the Claude Code hook to block denied tool calls. AUTHORITIES.md is an open Markdown format.

## Get started

Create the file at the root of your repository:

```sh
npx authorityy init --by "Your Name"
```

This creates a starter grant for Claude Code. Review it before putting it to use. Use `--agent codex` to start with Codex instead. Enter the name of the person granting permission. authorityy does not verify their identity.

## Example

```markdown
## claude-code
may edit: src/**, test/**, docs/**
may run: npm test, npm run build, git status, git push origin claude/*
may not run: git push origin main, rm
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

## Connect your agent

### Agent instructions

Add a short section to AGENTS.md or your agent's instructions file:

```markdown
## Permissions

- Check AUTHORITIES.md before editing files, running commands or using tools.
- Run npx authorityy check with your agent name, action and target.
- If a check denies an action, stop and ask the person granting permission.
- Leave AUTHORITIES.md and its records unchanged.
```

### Agent skill

For agents that support skills:

```sh
npx skills add quarterback/authorityy
```

### Claude Code

Install authorityy and add its hook:

```sh
npm install --save-dev --save-exact authorityy@0.2.0
npx authorityy install-hook
```

The hook checks tool calls before they run. Claude Code's own permissions still apply. The hook uses the installed copy of authorityy rather than downloading it for each call.

If you installed an earlier hook, run `install-hook` again. Start a new Claude Code session, make a tool call and run `npx authorityy doctor` to check the setup.

## Check an action

```sh
npx authorityy check claude-code edit src/index.ts
npx authorityy check claude-code run npm test
npx authorityy check claude-code use WebFetch
```

A check returns 0 if allowed and 1 if denied. It names the rule that applies, if any. Add `--json` for scripts.

## File format

Add a level-two Markdown heading for each agent. Use the following fields. Separate list items with commas.

| Field | What it means |
| --- | --- |
| `may edit` | Files and folders the agent may change. |
| `may run` | Commands the agent may run. |
| `may use` | Other tools the agent may use. If omitted, other tools are allowed unless listed under `may not use`. |
| `may not edit`, `may not run`, `may not use` | Exceptions to the permissions above. |
| `granted by` | Name of the person granting permission. Required. |
| `granted` | Start date, in YYYY-MM-DD format. |
| `expires` | Last day permission applies, in YYYY-MM-DD format. |
| `note` | Optional notes. |

File patterns such as `src/**` cover files in that folder and its subfolders. Command rules normally match the beginning of a command by whole words: `npm test` also permits `npm test -- --watch`. A pattern such as `git push origin claude/*` allows one branch name under `claude/`, without additional arguments. Deny rules take precedence.

Run `npx authorityy lint` to check the file.

## Check your setup

```sh
npx authorityy doctor
```

Doctor checks your file, grants, hook settings and records. It also reports whether a hook check has been recorded. To look for checks from a particular session, add `--session SESSION_ID`. Add `--json` for scripts.

## Review permissions and changes

```sh
npx authorityy history
npx authorityy show --at 2026-12-07T15:00:00Z
npx authorityy reads --agent claude-code
npx authorityy verify
```

authorityy keeps a history of file changes and a log of permission checks in `.authorityy/`. Each entry contains a hash of the previous entry, which helps detect changes to the saved records. The read log stays out of Git by default.

Use `npx authorityy stamp` to timestamp the records with [OpenTimestamps](https://opentimestamps.org/). Only a salted hash is sent to the timestamp service. Proofs start out pending. Use the [ots client](https://github.com/opentimestamps/opentimestamps-client) to complete and verify them.

```sh
ots upgrade .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots
ots verify -d <digest> .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots
```

Find the digest in the matching entry in `.authorityy/stamps.jsonl`.

## Common questions

### Can I change permissions later?

Yes. Edit the file as work changes. Checks use the current file. authorityy records changes when you run a check or `authorityy record`.

### What happens when a command is denied?

The check explains why. An active Claude Code hook blocks the call. Agents using instructions or skills need to follow the result themselves.

### Can authorityy stop a script from changing a protected file?

No. It checks proposed actions, not everything a program does once it runs. It rejects some shell constructs, including command substitution, inline interpreter code and force-pushes. It checks ordinary output redirects against file permissions. An allowed script can still write files or launch other programs.

Use a sandbox or operating-system permissions to protect files, hook settings and the installed tool. You can also move the records outside the repository with `AUTHORITYY_DIR`. The location must be protected from agent writes while remaining writable by the process that records checks.

### Does installing the hook mean it is running?

Not necessarily. Start a new session and use doctor to look for recorded hook checks. Past checks do not guarantee that future calls will be checked.

## Requirements

Node.js 20 or later. No runtime dependencies. MIT license.
