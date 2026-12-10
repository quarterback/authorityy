# AAR: README covers every agent

Date: 2026-12-10

## What was asked for

The README read as if authorityy only worked with Claude Code. Clean it up so
it is clear the file and its checks work with any agent.

## What changed

- The opening now says authorityy works with any agent that can run a shell
  command or read an agent skill, and names common ones.
- The sample AUTHORITIES.md shows two agents, `claude-code` and `codex`, with
  a `note` line, so readers see that section names are up to them.
- Added `npx authorityy init --agent codex` to show starting with another
  agent.
- The second `check` example uses `codex`, with the output copied from a real
  run of the built CLI.
- New "Connect your agents" section lays out the three ways in: the agent
  skill, the check command from any instructions file, hook, wrapper or CI
  step, and the Claude Code hook as the one integration that blocks calls on
  its own.

## What did not change

No code changes. The CLI, the hook, the skill and the rest of the README are
as they were. All 40 tests pass. Version bumped to 0.1.1 so the npm page picks up the new README at the next release.

## Checked

Built the package and ran both README examples and `lint` against the sample
file in a scratch repo. The README output matches what the CLI prints.
