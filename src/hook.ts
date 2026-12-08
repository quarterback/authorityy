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

export const HOOK_COMMAND = "npx --yes authorityy hook --agent claude-code";

/** Add the authorityy hook to .claude/settings.json, keeping everything else. */
export function installHook(root: string, command = HOOK_COMMAND): { file: string; added: boolean } {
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
  const present = pre.some((m) => (m.hooks ?? []).some((h) => typeof h.command === "string" && h.command.includes("authorityy hook")));
  if (present) return { file, added: false };
  pre.push({ matcher: "*", hooks: [{ type: "command", command }] });
  hooks.PreToolUse = pre;
  settings.hooks = hooks;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  return { file, added: true };
}
