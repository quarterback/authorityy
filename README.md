# authorityy

[![npm](https://img.shields.io/npm/v/authorityy)](https://www.npmjs.com/package/authorityy)

CLI and open Markdown format for [AUTHORITIES.md](https://quarterback.github.io/authorityy/). Declare what each AI agent in a repository may edit, run, or use, who granted the permission, and when it expires.

Compatible with Claude Code, Codex, Cursor, Gemini CLI, Copilot, and custom agents. Any agent that can run a shell command or load an Agent Skill can check `AUTHORITIES.md` before acting.

## Quick start

Initialize `AUTHORITIES.md` in your repository root:

```bash
npx authorityy init
