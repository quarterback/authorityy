import fs from "node:fs";
import path from "node:path";
import type { Action } from "./evaluate.js";

/**
 * Claude Code PreToolUse hook support.
 *
 * Claude Code sends the tool call as JSON on stdin. Exit code 2 blocks the
 * call and shows stderr to the agent; exit code 0 lets the normal permission
 * flow continue.
 */

export interface HookInput {
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
  session_id?: string;
}

const EDIT_TOOLS: Record<string, string> = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

export function actionFromHook(input: HookInput): Action {
  const tool = input.tool_name ?? "";
  const args = input.tool_input ?? {};
  if (tool in EDIT_TOOLS) {
    const target = args[EDIT_TOOLS[tool]];
    if (typeof target !== "string" || target === "") throw new Error(`${tool} call has no file path.`);
    return { kind: "edit", target };
  }
  if (tool === "Bash") {
    const command = args.command;
    if (typeof command !== "string" || command === "") throw new Error("Bash call has no command.");
    return { kind: "run", target: command };
  }
  if (tool === "") throw new Error("The hook input names no tool.");
  return { kind: "use", target: tool };
}

export const HOOK_COMMAND = "authorityy hook --agent claude-code";

/** The npm launcher is not retained in the hook. Prefer the installed project copy,
 * otherwise use a stable global installation on PATH. */
export function localHookCommand(): string {
  return 'if [ -n "$CLAUDE_PROJECT_DIR" ] && [ -x "$CLAUDE_PROJECT_DIR/node_modules/.bin/authorityy" ]; then "$CLAUDE_PROJECT_DIR/node_modules/.bin/authorityy" hook --agent claude-code; elif [ -x "./node_modules/.bin/authorityy" ]; then ./node_modules/.bin/authorityy hook --agent claude-code; elif command -v authorityy >/dev/null 2>&1; then authorityy hook --agent claude-code; else echo "authorityy: install locally or globally before starting Claude Code" >&2; exit 2; fi';
}

/** Add the authorityy hook to .claude/settings.json, keeping everything else. */
export function installHook(root: string, command = HOOK_COMMAND, upgrade = false): { file: string; added: boolean } {
  const file = path.join(root, ".claude", "settings.json");
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try {
      settings = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error(`${file} is not valid JSON. Fix it, then run install-hook again.`);
    }
  }
  const hooks = (settings.hooks ?? {}) as Record<string, unknown>;
  const pre = (Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : []) as Array<{ matcher?: string; hooks?: Array<{ type: string; command: string }> }>;
  const isOurs = (h: {command?: string}) => typeof h.command === "string" && /(?:^|[\s/])authorityy hook --agent claude-code(?:\s|$|;)/.test(h.command);
  const present = pre.some(m => (m.hooks ?? []).some(isOurs));
  if (present && !upgrade) return { file, added: false };
  if (present && pre.some(m => m.matcher === "*" && (m.hooks ?? []).some(h => h.command === command))) return { file, added: false };
  if (upgrade) for (const m of pre) m.hooks = (m.hooks ?? []).filter(h => !isOurs(h));
  pre.push({ matcher: "*", hooks: [{ type: "command", command }] });
  hooks.PreToolUse = pre.filter(m => (m.hooks ?? []).length > 0);
  settings.hooks = hooks;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  return { file, added: true };
}
