# authorityy

[![npm](https://img.shields.io/npm/v/authorityy)](https://www.npmjs.com/package/authorityy)

The command line tool for [AUTHORITIES.md](https://quarterback.github.io/authorityy/), one file that says what each AI agent in your project may do, and who said so.

It works with any agent: Claude Code, Codex, Cursor, Gemini CLI, Copilot, or
one you built yourself. If it can run a shell command or read an agent skill,
it can check AUTHORITIES.md before it acts.

```
npx authorityy init
```

That creates `AUTHORITIES.md`. Each agent gets its own section, named however
you like:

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

To start with a different agent, run `npx authorityy init --agent codex`.

Agents ask before they act. People change the file. authorityy keeps two
records next to it:

- **A change history.** Every version of the file, who it granted, and when it
  changed. Each entry carries the fingerprint of the one before it, so removing
  or rewriting an old entry breaks every entry after it.
- **A read log.** Every question an agent asked, the answer it got, the rule
  that decided it, and the exact version of the file the answer came from.

Both can be stamped with [OpenTimestamps](https://opentimestamps.org), which
proves they existed by a certain time without trusting any company, and
without publishing what they say.

So when something goes wrong a month from now, you can answer three questions
with evidence: what was this agent allowed to do, who allowed it, and did
anyone change that after the fact.

## Ask

Any agent, script or CI job can ask with one command:

```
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

Exit code 0 means allowed and 1 means denied, so scripts and CI can use it.
Add `--json` for machine output.

## Connect your agents

There are three ways in. Use whichever your agent supports.

**The agent skill.** Works with any agent that reads agent skills.

```
npx skills add quarterback/authorityy
```

It tells an agent to find its section, check before it acts, stop when denied,
and never touch the file or its records.

**The check command.** Works with anything that can run a command. Put a line
in your agent's instructions file (AGENTS.md, CLAUDE.md, .cursorrules or
similar) telling it to run `npx authorityy check <its name> ...` before it
edits, runs or uses something, or call it from your own hooks, wrappers and
CI steps.

**The Claude Code hook.** For Claude Code, authorityy can also block denied
calls on its own, so the agent doesn't have to remember to ask.

```
npx authorityy install-hook
```

This adds a `PreToolUse` hook to `.claude/settings.json`. Before every tool
call, Claude Code sends the call to authorityy. A denied call is blocked, and
Claude sees the reason and the rule. An allowed call goes on to Claude Code's
normal permission prompts, so authorityy only ever narrows what an agent can
do.

The hook runs through `npx`, which is slower than a global install. For speed,
run `npm install -g authorityy` and change the hook command to
`authorityy hook --agent claude-code`.

## The file

Each agent gets a `##` heading. Each line under it is `key: value`. Lists are
comma separated.

| Key | What it means |
|---|---|
| `may edit` | Paths the agent may change. `src/**` is everything under src. A plain folder name covers what is inside it. |
| `may run` | Commands the agent may run, matched by whole words. `npm test` covers `npm test -- --watch` but not `npm testx`. |
| `may use` | If present, the only other tools the agent may use. Leave it out to allow tools other than edits and commands. |
| `may not edit`, `may not run`, `may not use` | Exceptions. These always win. |
| `granted by` | The person who granted it. Required. A grant with no name is denied. |
| `granted` | The date the grant starts. |
| `expires` | The last day the grant holds. |
| `note` | Anything a person should know. |

How a check is decided:

- No section for the agent: denied. The same agent listed twice: denied.
- No `granted by`, a start date in the future, or an end date in the past: denied.
- `AUTHORITIES.md` and the records folder can never be edited by an agent,
  whatever the file says.
- A command with several parts (`a && b`, `a | b`, `a; b`) is allowed only if
  every part is. A redirect like `> file` counts as an edit of that file.
  Command substitution (`$(...)` or backticks) is denied because it can't be
  checked ahead of time.
- Anything not covered by a rule is denied.

Run `npx authorityy lint` to catch mistakes in the file.

## Look back

```
npx authorityy history                          # who granted what, and when
npx authorityy show --at 2026-12-07T15:00:00Z   # the file as it stood then
npx authorityy reads --agent claude-code        # what was asked and answered
npx authorityy verify                           # confirm nothing was changed
```

`verify` walks both records and reports any entry that was removed, reordered
or edited, any snapshot of the file that was changed, and any answer that came
from a version of the file that is not in the history.

## Stamp

```
npx authorityy stamp
```

This stamps the newest entry of each record. Each entry's fingerprint covers
every entry before it, so one stamp proves the whole history existed by that
time. authorityy sends the calendar servers a salted hash, never the record
itself.

Proofs start out pending. A few hours later, use the official
[ots client](https://github.com/opentimestamps/opentimestamps-client) to add
the Bitcoin attestation and check it:

```
ots upgrade .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots
ots verify -d <digest> .authorityy/stamps/changes-3.a.pool.opentimestamps.org.ots
```

The digest is the `digest` field for that stamp in `.authorityy/stamps.jsonl`.

## Where the records live

By default, records go in `.authorityy/` next to the file. `init` keeps the
read log out of git, so questions and answers stay on your machine while the
change history and stamps can be committed.

An agent that can run arbitrary commands could reach that folder by some route
authorityy doesn't see. For a stronger guarantee, keep the records where the
agent can't write, such as a folder owned by another user:

```
export AUTHORITYY_DIR=/var/lib/authorityy/my-project
```

## What it is for

AI tools already let you allow or block a tool. They don't record who granted
an agent its authority, when that ends, how it changed over time, or what the
agent asked before it acted. authorityy is that record, kept in a file anyone
can read and a history anyone can check.

It has no runtime dependencies and needs Node 20 or later.

## License

MIT
