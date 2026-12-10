import path from "node:path";
import fs from "node:fs";
import type { Grant, ParseResult } from "./parse.js";
import { matchPath } from "./glob.js";

export type ActionKind = "edit" | "run" | "use";

export interface Action {
  kind: ActionKind;
  target: string;
}

export interface Decision {
  allowed: boolean;
  reason: string;
  /** The line of the file that decided it, when one did. */
  rule?: string;
  grantedBy?: string;
  expires?: string;
}

export interface EvaluateContext {
  /** Project root: the folder that holds AUTHORITIES.md. */
  root: string;
  now: Date;
  /** Project relative paths no agent may edit, whatever the file says. */
  protectedPaths: string[];
  cwd?: string;
}

export function todayUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Parse "edit src/a.ts", "run npm test" or "use WebFetch". */
export function parseAction(text: string): Action {
  const trimmed = text.trim();
  const space = trimmed.indexOf(" ");
  const verb = (space === -1 ? trimmed : trimmed.slice(0, space)).toLowerCase();
  const target = space === -1 ? "" : trimmed.slice(space + 1).trim();
  if (verb !== "edit" && verb !== "run" && verb !== "use") {
    throw new Error(`An action starts with edit, run or use. Got "${text}".`);
  }
  if (target === "") throw new Error(`"${verb}" needs a target, like "${verb} ${verb === "edit" ? "src/app.ts" : verb === "run" ? "npm test" : "WebFetch"}".`);
  return { kind: verb, target };
}

function deny(reason: string, rule?: string, g?: Grant): Decision {
  return { allowed: false, reason, rule, grantedBy: g?.grantedBy, expires: g?.expires };
}

function allow(reason: string, rule: string, g: Grant): Decision {
  return { allowed: true, reason, rule, grantedBy: g.grantedBy, expires: g.expires };
}

/** Make a path relative to the project root. Returns null when it is outside. */
export function projectPath(root: string, target: string, cwd = root): string | null {
  const abs = path.resolve(cwd, target);
  const rel = path.relative(root, abs);
  if (rel === "" ) return ".";
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  // A lexical path can hide a symlink to a protected or outside location.
  let cursor = abs;
  while (cursor !== root && cursor !== path.dirname(cursor)) {
    try { if (fs.lstatSync(cursor).isSymbolicLink()) return null; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null; }
    cursor = path.dirname(cursor);
  }
  return rel.split(path.sep).join("/");
}

function words(s: string): string[] {
  return s.trim().split(/\s+/).filter(Boolean);
}

/** "npm test" covers "npm test" and "npm test -- --watch" but not "npm testx". */
export function commandMatches(rule: string, command: string, denyPattern = false): boolean {
  const r = words(rule);
  if (r.length === 1 && r[0] === "*") return true;
  const c = words(command);
  if (c.length < r.length) return false;
  // Explicit patterns match one argument, never options or refspecs. A pattern
  // rule is exact-arity; suffix arguments cannot widen its scope.
  const patterned = r.some(w => w.includes("*"));
  if (patterned && !denyPattern && c.length !== r.length) return false;
  return r.every((w, i) => {
    if (!w.includes("*")) return w === c[i];
    // Restrict wildcard use to a literal prefix and one safe branch/path segment.
    if (i === 0 || !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/\*$/.test(w)) return false;
    const prefix = w.slice(0, -1);
    const suffix = c[i].slice(prefix.length);
    return c[i].startsWith(prefix) && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(suffix) && !suffix.includes("..") && !suffix.endsWith(".lock");
  });
}

export interface SplitCommand {
  parts: string[];
  /** Files written by > or >> redirection. */
  writes: string[];
  /** Set when the command holds something that can't be checked. */
  unreadable?: string;
}

/**
 * Split a shell command into the commands it runs. This is conservative:
 * when in doubt it splits more, which can only make a check stricter.
 */
export function splitCommand(command: string): SplitCommand {
  if (/\$\(|`|<\(|>\(/.test(command)) {
    return { parts: [], writes: [], unreadable: "it uses command substitution, which can't be checked ahead of time" };
  }
  // Reject shell forms this lightweight parser cannot safely interpret.
  if (/[\\\x00\x01]|\$|[{}\[\]~*?]|\b(?:eval|source|exec)\s|<<|<>/.test(command)) {
    return { parts: [], writes: [], unreadable: "it contains shell expansion or syntax this checker does not support" };
  }
  if (/\b(?:cd|pushd|popd)\b/.test(command)) return { parts: [], writes: [], unreadable: "directory changes require a separate checked tool call" };
  const writes: string[] = [];
  const parts: string[] = [];
  let tokens: string[] = [];
  let token = "";
  let quote = "";
  let started = false;
  let redirect = false;
  let opaque = false;
  let bad: string | undefined;
  const flush = () => {
    if (!started) return;
    if (redirect) {
      if (token !== "/dev/null") writes.push(token);
      redirect = false;
    } else {
      // Spaces inside an argument must not become separate matching words.
      // Encode them for comparison; quoted command names and flags still
      // normalize to their literal values.
      tokens.push(token.replace(/ /g, "\u0001"));
    }
    token = ""; started = false;
  };
  const segment = () => {
    flush();
    if (redirect) bad = "a redirection has no target";
    if (tokens.length) {
      let i = 0;
      while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) {
        // A restricted, harmless environment prefix is supported for CI.
        if (!/^CI=(?:1|0|true|false)$/.test(tokens[i])) bad = "an environment assignment may change command behavior";
        i++;
      }
      if (i < tokens.length) parts.push(tokens.slice(i).join(" "));
      else bad = "an environment assignment has no command";
    }
    tokens = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = "";
      else {
        if (/[\r\n\t]/.test(ch)) bad = "multiline or tab-containing quoted arguments are unsupported";
        token += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; }
    if (ch === " " || ch === "\t") { flush(); continue; }
    if (ch === "#" && !started) { bad = "shell comments are unsupported"; break; }
    if (ch === "\r") { bad = "carriage returns are unsupported"; continue; }
    if (ch === ">" || ch === "<") {
      // Allow the common stderr-to-stdout descriptor merge only.
      if (ch === ">" && token === "2" && command.slice(i,i+3) === ">&1") {
        token = ""; started = false; i += 2; continue;
      }
      if (ch === "<" || command[i+1] === "&" || redirect) { bad = "unsupported redirection"; break; }
      if (started && /^\d+$/.test(token)) { token = ""; started = false; }
      else flush();
      redirect = true;
      if (command[i+1] === ">") i++;
      continue;
    }
    if (";&|\n".includes(ch)) {
      if ((ch === "&" || ch === "|") && command[i+1] === ch) i++;
      else if (ch === "&") { bad = "background commands are unsupported"; break; }
      segment(); continue;
    }
    if ("()".includes(ch)) opaque = true;
    token += ch; started = true;
  }
  if (quote || opaque) bad = "unclosed quotes or shell grouping are unsupported";
  segment();
  if (bad) return {parts:[],writes:[],unreadable:bad};
  return { parts, writes };
}

function checkEdit(g: Grant, rel: string): Decision {
  for (const rule of g.mayNotEdit) {
    if (matchPath(rule, rel)) return deny(`${g.agent} may not edit ${rel}`, `may not edit: ${rule}`, g);
  }
  for (const rule of g.mayEdit) {
    if (matchPath(rule, rel)) return allow(`${g.agent} may edit ${rel}`, `may edit: ${rule}`, g);
  }
  return deny(`no "may edit" rule for ${g.agent} covers ${rel}`, undefined, g);
}

export function evaluate(parsed: ParseResult, agent: string, action: Action, ctx: EvaluateContext): Decision {
  const g = parsed.grants.find((x) => x.agent === agent);
  if (!g) return deny(`AUTHORITIES.md lists no authority for "${agent}"`);
  if (parsed.duplicates.includes(agent)) {
    return deny(`"${agent}" is listed more than once in AUTHORITIES.md, so its authority is unclear`, undefined, g);
  }
  if (!g.grantedBy) return deny(`no one is named as granting ${agent}'s authority ("granted by" is missing)`, undefined, g);

  const today = todayUtc(ctx.now);
  if (g.granted && g.granted > today) return deny(`${agent}'s authority starts on ${g.granted}`, `granted: ${g.granted}`, g);
  if (g.expires && today > g.expires) return deny(`${agent}'s authority expired on ${g.expires}`, `expires: ${g.expires}`, g);

  if (action.kind === "edit") {
    const rel = projectPath(ctx.root, action.target, ctx.cwd ?? ctx.root);
    if (rel === null) return deny(`${action.target} is outside the project`, undefined, g);
    for (const p of ctx.protectedPaths) {
      if (matchPath(p, rel)) {
        return deny(`${rel} is protected: agents may not change the authorities file or its records`, undefined, g);
      }
    }
    return checkEdit(g, rel);
  }

  if (action.kind === "run") {
    const split = splitCommand(action.target);
    if (split.unreadable) return deny(`the command was not allowed because ${split.unreadable}`, undefined, g);
    for (const target of split.writes) {
      const d = evaluate(parsed, agent, { kind: "edit", target }, ctx);
      if (!d.allowed) return deny(`the command writes to ${target}, and ${d.reason}`, d.rule, g);
    }
    if (split.parts.length === 0) return deny("the command is empty", undefined, g);
    let lastRule = "";
    for (const part of split.parts) {
      if (/^git\s/.test(part) && words(part).includes("push") && /(?:^|\s)(?:--force(?:-with-lease|-if-includes)?(?:=\S*)?|-f|--mirror|--delete|-d|--all|--tags|--prune|\+\S+|\S*:\S*)(?:\s|$)/.test(part)) return deny("force, deletion, bulk and explicit refspec pushes require a separate human operation", undefined, g);
      if (/^(?:sudo|su|doas|env|command|builtin|nohup|xargs|sh|bash|zsh|fish|dash|ksh)(?:\s|$)/.test(part)) return deny("shell wrappers and privilege changes are not checked safely", undefined, g);
      if (/^(?:python[0-9.]*|node|ruby|perl|php)(?:\s|$)/.test(part) && /(?:^|\s)(?:-c|-e|--eval|-p|--print)(?:\s|=|$)/.test(part)) return deny("inline interpreter programs are not checked for file writes", undefined, g);
      if (/^(?:sed|perl)(?:\s|$)/.test(part) && /(?:^|\s)(?:-[A-Za-z]*i[A-Za-z]*|--in-place(?:=\S*)?)(?:\s|$)/.test(part)) return deny("in-place shell edits require a checked file-edit tool", undefined, g);
      // Reject path-qualified executables and indirect git subcommands; the
      // policy matches command names, not arbitrary executable identities.
      const first = words(part)[0];
      if (!/^[A-Za-z0-9_.-]+$/.test(first)) return deny("path-qualified commands are not supported", undefined, g);
      if (first === "git" && (words(part)[1]?.startsWith("-") || words(part).some(w => w.startsWith("--exec")))) return deny("git global options require a separate human operation", undefined, g);
      const blocked = g.mayNotRun.find((r) => commandMatches(r, part, true));
      if (blocked) return deny(`${agent} may not run "${part}"`, `may not run: ${blocked}`, g);
      const ok = g.mayRun.find((r) => commandMatches(r, part));
      if (!ok) return deny(`no "may run" rule for ${agent} covers "${part}"`, undefined, g);
      lastRule = ok;
    }
    const rule = split.parts.length === 1 ? `may run: ${lastRule}` : "may run (every part of the command)";
    return allow(`${agent} may run "${action.target}"`, rule, g);
  }

  // Tools other than edits and commands.
  const tool = action.target;
  const blocked = g.mayNotUse.find((t) => t.toLowerCase() === tool.toLowerCase() || t === "*");
  if (blocked) return deny(`${agent} may not use ${tool}`, `may not use: ${blocked}`, g);
  if (!g.limitsTools) return allow(`${agent} may use ${tool} (no "may use" list limits tools)`, "no may use list", g);
  const ok = g.mayUse.find((t) => t.toLowerCase() === tool.toLowerCase() || t === "*");
  if (ok) return allow(`${agent} may use ${tool}`, `may use: ${ok}`, g);
  return deny(`${tool} is not in ${agent}'s "may use" list`, undefined, g);
}
