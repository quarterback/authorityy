#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parseAction, todayUtc, type Action } from "./evaluate.js";
import { actionFromHook, installHook, localHookCommand, type HookInput } from "./hook.js";
import { diagnose } from "./doctor.js";
import { fileURLToPath } from "node:url";
import { parseAuthorities } from "./parse.js";
import { stampHeads } from "./stamp.js";
import {
  FILE_NAME,
  check,
  fileAt,
  findRoot,
  loadChanges,
  loadReads,
  recordChanges,
  resolvePaths,
  verifyRecords,
  type Paths,
} from "./store.js";

const require = createRequire(import.meta.url);

const HELP = `authorityy: say what each AI agent in a project may do, and who said so.

Usage:
  authorityy init --by "Your Name" [--agent claude-code]
      Create AUTHORITIES.md with a starter grant and record it.
  authorityy check <agent> <edit|run|use> <target> [--json]
      Ask whether an agent may do something. Logs the question.
      Exit code 0 means allowed, 1 means denied.
  authorityy hook [--agent claude-code]
      Claude Code PreToolUse hook. Reads the tool call on stdin.
  authorityy install-hook
      Add the hook to .claude/settings.json in this project.
  authorityy doctor [--agent claude-code] [--session ID] [--json]
      Inspect configuration, records, hook activity and permission risks.
  authorityy record
      Record AUTHORITIES.md if it changed. Checks do this on their own.
  authorityy history
      Who granted what, and when.
  authorityy show [--at 2026-12-07T15:00:00Z]
      Print AUTHORITIES.md as it stood at a moment.
  authorityy reads [--agent name] [--limit 20]
      Recent questions and answers from the read log.
  authorityy verify
      Check that no record was removed, reordered or edited.
  authorityy stamp [--calendar https://...]
      Stamp the newest record of each log with OpenTimestamps.
  authorityy lint
      Point out mistakes in AUTHORITIES.md.

Records live in .authorityy/ next to the file. Set AUTHORITYY_DIR to keep
them somewhere agents can't write.`;

interface Args {
  positional: string[];
  flags: Record<string, string[]>;
  bools: Set<string>;
}

const BOOL_FLAGS = new Set(["json", "help", "version"]);

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags: Record<string, string[]> = {};
  const bools = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
      if (BOOL_FLAGS.has(name)) {
        bools.add(name);
        continue;
      }
      const value = eq === -1 ? argv[++i] : a.slice(eq + 1);
      if (value === undefined) throw new Error(`--${name} needs a value.`);
      (flags[name] ??= []).push(value);
    } else if (a === "-h") {
      bools.add("help");
    } else {
      positional.push(a);
    }
  }
  return { positional, flags, bools };
}

function flag(args: Args, name: string): string | undefined {
  const v = args.flags[name];
  return v ? v[v.length - 1] : undefined;
}

function projectPaths(start = process.cwd()): Paths {
  const root = findRoot(start);
  if (!root) throw new Error(`No ${FILE_NAME} found here or in any parent folder. Run authorityy init --by YOUR_NAME first.`);
  return resolvePaths(root);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function starterFile(by: string, agent: string, now: Date): string {
  return `# Authorities

What each agent working in this project may do, and who said so.
Agents may not edit this file. authorityy records every change to it
and every time an agent checks it.

## ${agent}
may edit: src/**, test/**, docs/**
may run: npm test, npm run build, git status, git diff, git log
may not run: git push, rm
granted by: ${by}
granted: ${todayUtc(now)}
expires: ${todayUtc(addDays(now, 30))}
`;
}

function cmdInit(args: Args): number {
  const root = process.cwd();
  const file = path.join(root, FILE_NAME);
  const agent = flag(args, "agent") ?? "claude-code";
  const by = flag(args, "by")?.trim();
  if (fs.existsSync(file)) {
    console.log(`${FILE_NAME} already exists. Leaving it as it is.`);
  } else {
    if (!by || /[\r\n]/.test(by) || by.startsWith("--")) throw new Error('Name the person granting permission: authorityy init --by "Your Name". The tool cannot verify their identity.');
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(agent)) throw new Error("Use a single agent identifier containing letters, numbers, dots, underscores or hyphens.");
    fs.writeFileSync(file, starterFile(by, agent, new Date()), { flag: "wx" });
    console.log(`Created ${FILE_NAME} with a 30 day grant for ${agent}, granted by ${by}.`);
  }
  const paths = resolvePaths(root);
  const entry = recordChanges(paths);
  if (entry) console.log(`Recorded it as change #${entry.seq}.`);

  if (!process.env.AUTHORITYY_DIR) {
    const ignore = path.join(root, ".gitignore");
    const lines = [".authorityy/reads.jsonl", ".authorityy/.lock"];
    const existing = fs.existsSync(ignore) ? fs.readFileSync(ignore, "utf8") : "";
    const missing = lines.filter((l) => !existing.split(/\r?\n/).includes(l));
    if (missing.length > 0) {
      const prefix = existing === "" || existing.endsWith("\n") ? "" : "\n";
      fs.appendFileSync(ignore, prefix + "# authorityy: the read log stays on this machine\n" + missing.join("\n") + "\n");
      console.log("Kept the read log out of git (.gitignore).");
    }
  }
  console.log(`
Next:
  Edit ${FILE_NAME} so it says what you mean.
  authorityy install-hook    make Claude Code check it before every tool call
  authorityy check ${agent} edit src/index.ts`);
  return 0;
}

function describeDecisionLines(allowed: boolean, agent: string, action: Action, rule?: string, grantedBy?: string, expires?: string): string[] {
  const out = [`${allowed ? "allowed" : "denied"}: ${agent} ${action.kind} ${action.target}`];
  return out.concat(
    [rule ? `rule: ${rule}` : "", grantedBy ? `granted by ${grantedBy}${expires ? `, until ${expires}` : ""}` : ""].filter(Boolean).map((l) => "  " + l),
  );
}

function cmdCheck(args: Args): number {
  const [agent, ...rest] = args.positional;
  if (!agent || rest.length === 0) throw new Error('Usage: authorityy check <agent> <edit|run|use> <target>');
  const action = parseAction(rest.join(" "));
  const paths = projectPaths();
  const { decision, read, change } = check(paths, agent, action, { via: "cli" });
  if (args.bools.has("json")) {
    console.log(JSON.stringify({ agent, action, ...decision, read: read.seq, change: change?.seq }, null, 2));
  } else {
    if (change) console.log(`(${FILE_NAME} changed; recorded as change #${change.seq})`);
    for (const line of describeDecisionLines(decision.allowed, agent, action, decision.rule, decision.grantedBy, decision.expires)) console.log(line);
    if (!decision.allowed) console.log(`  why: ${decision.reason}`);
    console.log(`  logged as read #${read.seq}`);
  }
  return decision.allowed ? 0 : 1;
}

function cmdHook(args: Args): number {
  const agent = flag(args, "agent") ?? "claude-code";
  let input: HookInput;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("authorityy: could not read the tool call from Claude Code, so it was blocked.\n");
    return 2;
  }
  try {
    const action = actionFromHook(input);
    const cwd = path.resolve(input.cwd ?? process.cwd());
    const project = process.env.CLAUDE_PROJECT_DIR;
    const root = project ? findRoot(project) : findRoot(process.cwd()) ?? findRoot(cwd);
    if (!root) {
      process.stderr.write(
        `authorityy: no ${FILE_NAME} found, so this tool call was blocked. Create one with "npx authorityy init --by YOUR_NAME", or remove the authorityy hook from .claude/settings.json.\n`,
      );
      return 2;
    }
    const relative = path.relative(root, cwd);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Tool working directory is outside the project.");
    const { decision } = check(resolvePaths(root), agent, action, { via: "claude-code-hook", cwd, sessionId: input.session_id });
    if (decision.allowed) return 0;
    process.stderr.write(
      `authorityy: ${decision.reason}.${decision.rule ? ` (${decision.rule})` : ""} Ask a person to change ${FILE_NAME} if this should be allowed. Do not edit it yourself.\n`,
    );
    return 2;
  } catch (err) {
    process.stderr.write(`authorityy: ${(err as Error).message} The tool call was blocked.\n`);
    return 2;
  }
}

function cmdInstallHook(): number {
  const root = findRoot(process.cwd()) ?? process.cwd();
  const { file, added } = installHook(root, localHookCommand(), true);
  console.log(added ? `Added the authorityy hook to ${path.relative(process.cwd(), file) || file}.` : `The authorityy hook is already in ${file}.`);
  console.log("Start a new Claude Code session, then run authorityy doctor. Configuration alone does not prove the hook is running.");
  return 0;
}

function cmdDoctor(args: Args): number {
  const report = diagnose(process.cwd(), flag(args, "agent") ?? "claude-code", String(require("../package.json").version), flag(args, "session"));
  if (args.bools.has("json")) console.log(JSON.stringify(report, null, 2));
  else { console.log(`authorityy ${report.version}`); for (const item of report.checks) console.log(`${item.status.toUpperCase()} ${item.name}: ${item.detail}`); }
  return report.checks.some(item => item.status === "error") ? 1 : 0;
}

function cmdRecord(): number {
  const entry = recordChanges(projectPaths());
  if (!entry) {
    console.log(`${FILE_NAME} has not changed since the last record.`);
    return 0;
  }
  console.log(`Recorded change #${entry.seq}:`);
  for (const s of entry.summary) console.log(`  ${s}`);
  return 0;
}

function cmdHistory(): number {
  const changes = loadChanges(projectPaths());
  if (changes.length === 0) {
    console.log("No changes recorded yet.");
    return 0;
  }
  for (const c of changes) {
    console.log(`#${c.seq}  ${c.at.replace("T", " ").slice(0, 16)} UTC  ${c.file_sha256.slice(0, 10)}`);
    for (const s of c.summary) console.log(`     ${s}`);
  }
  return 0;
}

function cmdShow(args: Args): number {
  const at = flag(args, "at");
  const when = at ? new Date(at) : new Date();
  if (Number.isNaN(when.getTime())) throw new Error(`"${at}" is not a date or time.`);
  const found = fileAt(projectPaths(), when);
  if (!found) {
    console.log(`No version of ${FILE_NAME} was recorded by ${when.toISOString()}.`);
    return 1;
  }
  console.log(`${FILE_NAME} as of change #${found.entry.seq} (${found.entry.at}):\n`);
  process.stdout.write(found.text);
  return 0;
}

function cmdReads(args: Args): number {
  const agent = flag(args, "agent");
  const limit = Number(flag(args, "limit") ?? "20");
  let reads = loadReads(projectPaths());
  if (agent) reads = reads.filter((r) => r.agent === agent);
  const shown = reads.slice(-limit);
  if (shown.length === 0) {
    console.log("No reads logged yet.");
    return 0;
  }
  for (const r of shown) {
    console.log(`#${r.seq}  ${r.at.replace("T", " ").slice(0, 19)}  ${r.answer.padEnd(7)}  ${r.agent} ${r.action} ${r.target}`);
  }
  return 0;
}

function cmdVerify(args: Args): number {
  const report = verifyRecords(projectPaths());
  if (args.bools.has("json")) {
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  console.log(`Change history: ${report.changes.count} entries${report.changes.ok ? ", intact" : ", BROKEN"}`);
  console.log(`Read log: ${report.reads.count} entries${report.reads.ok ? ", intact" : ", BROKEN"}`);
  for (const p of report.problems) console.log(`  problem: ${p}`);
  for (const n of report.notes) console.log(`  note: ${n}`);
  return report.ok ? 0 : 1;
}

async function cmdStamp(args: Args): Promise<number> {
  const paths = projectPaths();
  const outcomes = await stampHeads(paths, { calendars: args.flags.calendar });
  let failedAll = true;
  for (const o of outcomes) {
    const label = o.chain === "changes" ? "Change history" : "Read log";
    if (o.skipped) {
      console.log(`${label}: ${o.skipped}.`);
      failedAll = false;
      continue;
    }
    if (o.saved.length > 0) failedAll = false;
    console.log(`${label} #${o.seq} (${o.digest.slice(0, 16)}...):`);
    for (const s of o.saved) console.log(`  saved ${path.join(path.relative(process.cwd(), paths.dir) || ".", s)}`);
    for (const f of o.failed) console.log(`  failed ${f}`);
  }
  if (outcomes.some((o) => o.saved.length > 0)) {
    console.log("\nProofs start out pending. In a few hours, run \"ots upgrade\" on each .ots file to add the Bitcoin attestation.");
  }
  return failedAll ? 1 : 0;
}

function cmdLint(): number {
  const paths = projectPaths();
  const parsed = parseAuthorities(fs.readFileSync(paths.file, "utf8"));
  console.log(`${parsed.grants.length} agent(s): ${parsed.grants.map((g) => g.agent).join(", ") || "none"}`);
  if (parsed.problems.length === 0) {
    console.log("No problems found.");
    return 0;
  }
  for (const p of parsed.problems) console.log(`  line ${p.line}: ${p.message}`);
  return parsed.problems.some((p) => !p.message.includes("recommended")) ? 1 : 0;
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const [command, ...rest] = args.positional;
  args.positional = rest;
  if (args.bools.has("version")) {
    console.log(require("../package.json").version);
    return 0;
  }
  if (!command || args.bools.has("help") || command === "help") {
    console.log(HELP);
    return command || args.bools.has("help") ? 0 : 1;
  }
  switch (command) {
    case "init":
      return cmdInit(args);
    case "check":
      return cmdCheck(args);
    case "hook":
      return cmdHook(args);
    case "install-hook":
      return cmdInstallHook();
    case "doctor":
      return cmdDoctor(args);
    case "record":
      return cmdRecord();
    case "history":
      return cmdHistory();
    case "show":
      return cmdShow(args);
    case "reads":
      return cmdReads(args);
    case "verify":
      return cmdVerify(args);
    case "stamp":
      return cmdStamp(args);
    case "lint":
      return cmdLint();
    default:
      throw new Error(`Unknown command "${command}". Run "authorityy help".`);
  }
}

const invokedDirectly = (() => {
  try {
    return fs.realpathSync(process.argv[1] ?? "") === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`authorityy: ${(err as Error).message}`);
      process.exit(argvIsHook() ? 2 : 3);
    },
  );
}

function argvIsHook(): boolean {
  return process.argv[2] === "hook";
}
