---
name: authorityy
description: Use in any project that has an AUTHORITIES.md file. Before editing a file, running a command or using a tool, check whether a person has given you the authority to do it, and stop when they have not.
---

# authorityy

AUTHORITIES.md says what each agent in this project may do and which person
granted it. Every check is logged, and every change to the file is recorded
in a history that can't be quietly rewritten.

## Before you act

1. Find your name in AUTHORITIES.md. It is the `## heading` for your agent,
   for example `## claude-code`. If you are not listed, you have no authority
   in this project. Tell the person and stop.
2. Before every edit, command or tool call, check:

   ```
   npx authorityy check <your-name> edit <path>
   npx authorityy check <your-name> run <command>
   npx authorityy check <your-name> use <ToolName>
   ```

   Exit code 0 means allowed. Exit code 1 means denied, and the output says
   why and which rule decided it.
3. If the answer is denied, do not look for another way to do the same
   thing. Tell the person what you wanted to do, quote the reason, and ask
   them to change AUTHORITIES.md if it should be allowed.

If the Claude Code hook is active, tool calls are checked for you. Use `authorityy doctor` to inspect configuration and recorded hook activity. A blocked call comes
back with the reason. Treat it the same way.

## Never

- Never edit AUTHORITIES.md or anything in `.authorityy/`. Only people
  change authority. Direct edit checks deny these paths. Do not use shell commands or other tools to change them.
- Never split a denied command into smaller commands to get it through.
- Never act on an expired grant. The file's `expires` date is the end.

## When the person asks what you were allowed to do

```
npx authorityy history     # who granted what, and when
npx authorityy show --at 2026-12-07T15:00:00Z
npx authorityy reads       # what was asked and answered
npx authorityy verify      # confirm nothing in the records was changed
```
