# AAR: building authorityy 0.1.0

Date: 2026-12-07

## What was asked for

Release the authorities idea from October 2026 as its own package, tonight:
an AUTHORITIES.md file that says what each agent may do and who granted it,
a tamper evident history of every change to that file, a log of every time
it is read, and OpenTimestamps stamps on both. It should be easy to remember,
installable as a skill or tool, and explainable on its own.

## What was built

- `AUTHORITIES.md` format: one `##` section per agent with `may edit`,
  `may run`, `may use`, their `may not` exceptions, `granted by`, `granted`,
  `expires` and `note`.
- `authorityy check`: answers allowed or denied with the rule that decided it,
  records the file first if it changed, and logs the question.
- Change history (`changes.jsonl` plus full snapshots) and read log
  (`reads.jsonl`), both hash chained so removing, reordering or editing an
  entry shows up in `authorityy verify`.
- `authorityy hook` and `install-hook`: a Claude Code PreToolUse hook that
  blocks denied tool calls and tells the agent why.
- `authorityy stamp`: a dependency free OpenTimestamps client that stamps the
  newest entry of each log and writes standard `.ots` proofs.
- `history`, `show --at`, `reads`, `lint`, `init`.
- Agent skill at `skills/authorityy/SKILL.md`.
- 40 tests. GitHub Actions workflow that tests every push and publishes to
  npm on a published release.

## Design decisions worth recording

- **Deterministic checks only.** Rules are paths, command words and tool
  names, so no model interprets them and nothing in a check can be talked
  around by a prompt. Free text rules like "refunds up to $200" were left out
  for that reason.
- **Default deny for edits and commands; default allow for other tools.**
  Blocking reads would make the hook unusable. A `may use` line switches an
  agent to an allow list for tools.
- **Protected paths.** AUTHORITIES.md and the records folder can never be
  edited by an agent, whatever the file says, including through `>` redirects.
- **Conservative command splitting.** Compound commands must be allowed in
  every part. Command substitution is denied outright. Splitting too much can
  only make a check stricter.
- **The hook only narrows.** An allowed call still goes through Claude Code's
  own permission prompts.
- **Fail closed.** If the hook is installed and the file is missing or the
  input can't be read, the call is blocked with instructions.
- **Own OpenTimestamps client.** The `opentimestamps` npm package brings in 11
  known vulnerabilities (2 critical) through old dependencies. A trust tool
  shouldn't ship those, so the stamp format was written directly (about 100
  lines) to match what `ots stamp` produces for one digest. Upgrade and
  Bitcoin verification are left to the official `ots` client.
- **One proof per calendar.** Merging replies from several calendars into one
  proof needs a full timestamp parser. Separate files avoid that and still
  give redundancy.
- **Read log out of git by default.** `init` adds it to `.gitignore`. The
  change history and stamps can be committed. `AUTHORITYY_DIR` moves records
  somewhere the agent can't write.
- **Folder lock.** Parallel hook calls could fork a chain; a mkdir based lock
  serializes appends.

## Validation

- `npm test`: 40 passing, covering parsing, globbing, every deny path,
  compound commands, redirects, chain tampering (edited entry, removed entry,
  edited snapshot), records outside the project, hook mapping, settings
  merge, proof building, salted calendar submission and stamping.
- A generated `.ots` proof was parsed by the official opentimestamps library,
  which read the digest, nonce, operations and pending attestation correctly.
- The packed tarball was installed in a clean folder and `npx authorityy`
  ran `init` and `check`.
- End to end in a scratch git repo: init, allowed and denied checks, hook
  blocking an edit to AUTHORITIES.md and allowing `npm test`, history, reads,
  verify, lint, install-hook, show.

## What I did not do / follow-ups

- **A live stamp was not tested.** The build sandbox can't reach the
  calendar servers. The format was checked against the official parser, but
  the first real `authorityy stamp` should be watched.
- **First npm publish needs a token.** npm Trusted Publishing only works for a
  package that exists. Add an `NPM_TOKEN` repository secret for the first
  release, then switch the package to Trusted Publishing on npmjs.com.
- No MCP server yet. The CLI, skill and hook cover Claude Code and any agent
  that can run a command.
- Shell parsing ignores quoting, so a quoted `;` or `|` splits the command and
  may cause a false deny.
- Other agent hosts (Codex, Cursor, Gemini CLI) have hook systems that could
  call `authorityy hook` with small input adapters.

## Things to remember

- The newest entry's hash covers the whole chain; that is the only thing
  stamped.
- `verify` treats an answer that came from a file version missing from the
  change history as a problem, because it means a check ran on an unrecorded
  file.
