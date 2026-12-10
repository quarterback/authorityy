import fs from "node:fs";
import path from "node:path";
import { appendLinked, readJsonl, sha256Hex, verifyChain, withLock, type ChainCheck, type Linked } from "./chain.js";
import { evaluate, type Action, type Decision } from "./evaluate.js";
import { parseAuthorities, type Grant } from "./parse.js";

export const FILE_NAME = "AUTHORITIES.md";

export interface Paths {
  root: string;
  file: string;
  dir: string;
  changes: string;
  reads: string;
  snapshots: string;
  stamps: string;
  stampIndex: string;
}

export interface ChangeEntry extends Linked {
  type: "change";
  at: string;
  file_sha256: string;
  summary: string[];
}

export interface ReadEntry extends Linked {
  type: "read";
  at: string;
  agent: string;
  action: string;
  target: string;
  answer: "allowed" | "denied";
  reason: string;
  rule?: string;
  file_sha256: string;
  via?: string;
  session_id?: string;
}

/** Walk up from start until a folder holds AUTHORITIES.md. */
export function findRoot(start: string): string | null {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, FILE_NAME))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Where the records live. By default ".authorityy" next to the file. Set
 * AUTHORITYY_DIR to keep them somewhere agents can't write.
 */
export function resolvePaths(root: string, dirOverride?: string): Paths {
  const configured = dirOverride ?? process.env.AUTHORITYY_DIR;
  const dir = configured ? path.resolve(root, configured) : path.join(root, ".authorityy");
  return {
    root,
    file: path.join(root, FILE_NAME),
    dir,
    changes: path.join(dir, "changes.jsonl"),
    reads: path.join(dir, "reads.jsonl"),
    snapshots: path.join(dir, "snapshots"),
    stamps: path.join(dir, "stamps"),
    stampIndex: path.join(dir, "stamps.jsonl"),
  };
}

/** Project relative paths that agents may never edit. */
export function protectedPaths(paths: Paths): string[] {
  const out = [FILE_NAME, ".claude/settings.json", ".claude/settings.local.json"];
  const rel = path.relative(paths.root, paths.dir);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) out.push(rel.split(path.sep).join("/"));
  return out;
}

function grantKey(g: Grant): string {
  return JSON.stringify([g.mayEdit, g.mayRun, g.mayUse, g.mayNotEdit, g.mayNotRun, g.mayNotUse, g.grantedBy, g.granted, g.expires]);
}

/** Plain words for what changed between two versions of the file. */
export function describeChange(before: string | null, after: string): string[] {
  const next = parseAuthorities(after).grants;
  if (before === null) {
    return next.length === 0 ? ["file created with no agents"] : next.map((g) => describeGrant("granted", g));
  }
  const prev = parseAuthorities(before).grants;
  const out: string[] = [];
  for (const g of next) {
    const old = prev.find((p) => p.agent === g.agent);
    if (!old) out.push(describeGrant("granted", g));
    else if (grantKey(old) !== grantKey(g)) out.push(describeGrant("changed", g));
  }
  for (const p of prev) {
    if (!next.find((g) => g.agent === p.agent)) out.push(`removed ${p.agent}`);
  }
  if (out.length === 0) out.push("wording changed; no authority changed");
  return out;
}

function describeGrant(verb: string, g: Grant): string {
  const by = g.grantedBy ? ` by ${g.grantedBy}` : "";
  const until = g.expires ? `, until ${g.expires}` : "";
  return `${verb} ${g.agent}${by}${until}`;
}

/** Record the file if it changed since the last entry. Call inside withLock. */
function syncUnlocked(paths: Paths, now: Date): { text: string; sha: string; entry?: ChangeEntry } {
  const text = fs.readFileSync(paths.file, "utf8");
  const sha = sha256Hex(text);
  const changes = readJsonl<ChangeEntry>(paths.changes);
  const last = changes[changes.length - 1];
  if (last && last.file_sha256 === sha) return { text, sha };
  let before: string | null = null;
  if (last) {
    const snap = path.join(paths.snapshots, `${last.file_sha256}.md`);
    before = fs.existsSync(snap) ? fs.readFileSync(snap, "utf8") : null;
  }
  fs.mkdirSync(paths.snapshots, { recursive: true });
  fs.writeFileSync(path.join(paths.snapshots, `${sha}.md`), text);
  const entry = appendLinked(paths.changes, {
    type: "change",
    at: now.toISOString(),
    file_sha256: sha,
    summary: describeChange(before, text),
  }) as ChangeEntry;
  return { text, sha, entry };
}

export function recordChanges(paths: Paths, now = new Date()): ChangeEntry | undefined {
  return withLock(paths.dir, () => syncUnlocked(paths, now).entry);
}

export interface CheckResult {
  decision: Decision;
  read: ReadEntry;
  change?: ChangeEntry;
}

/**
 * The one way to ask "may this agent do this?". It records any change to the
 * file first, answers from the file as it is now, and logs the question.
 */
export function check(paths: Paths, agent: string, action: Action, opts: { now?: Date; via?: string; cwd?: string; sessionId?: string } = {}): CheckResult {
  const now = opts.now ?? new Date();
  if (!fs.existsSync(paths.file)) {
    throw new Error(`No ${FILE_NAME} found in ${paths.root}. Run "authorityy init" to create one.`);
  }
  return withLock(paths.dir, () => {
    const { text, sha, entry } = syncUnlocked(paths, now);
    const parsed = parseAuthorities(text);
    const decision = evaluate(parsed, agent, action, { root: paths.root, now, protectedPaths: protectedPaths(paths), cwd: opts.cwd });
    const read = appendLinked(paths.reads, {
      type: "read",
      at: now.toISOString(),
      agent,
      action: action.kind,
      target: action.target,
      answer: decision.allowed ? "allowed" : "denied",
      reason: decision.reason,
      rule: decision.rule,
      file_sha256: sha,
      via: opts.via,
      ...(typeof opts.sessionId === "string" && opts.sessionId ? { session_id: opts.sessionId } : {}),
    }) as ReadEntry;
    return { decision, read, change: entry };
  });
}

export function loadChanges(paths: Paths): ChangeEntry[] {
  return readJsonl<ChangeEntry>(paths.changes);
}

export function loadReads(paths: Paths): ReadEntry[] {
  return readJsonl<ReadEntry>(paths.reads);
}

/** The file as it stood at a moment, from the recorded snapshots. */
export function fileAt(paths: Paths, when: Date): { entry: ChangeEntry; text: string } | null {
  const changes = loadChanges(paths).filter((c) => new Date(c.at).getTime() <= when.getTime());
  const entry = changes[changes.length - 1];
  if (!entry) return null;
  const snap = path.join(paths.snapshots, `${entry.file_sha256}.md`);
  if (!fs.existsSync(snap)) throw new Error(`The snapshot for change #${entry.seq} is missing.`);
  return { entry, text: fs.readFileSync(snap, "utf8") };
}

export interface VerifyReport {
  ok: boolean;
  changes: ChainCheck;
  reads: ChainCheck;
  problems: string[];
  notes: string[];
}

export function verifyRecords(paths: Paths): VerifyReport {
  const changes = loadChanges(paths);
  const reads = loadReads(paths);
  const changeCheck = verifyChain(changes as unknown as Array<Record<string, unknown>>, "change history");
  const readCheck = verifyChain(reads as unknown as Array<Record<string, unknown>>, "read log");
  const problems = [...changeCheck.problems, ...readCheck.problems];
  const notes: string[] = [];

  const known = new Set<string>();
  for (const c of changes) {
    known.add(c.file_sha256);
    const snap = path.join(paths.snapshots, `${c.file_sha256}.md`);
    if (!fs.existsSync(snap)) problems.push(`The snapshot for change #${c.seq} is missing.`);
    else if (sha256Hex(fs.readFileSync(snap, "utf8")) !== c.file_sha256) problems.push(`The snapshot for change #${c.seq} was edited.`);
  }
  for (const r of reads) {
    if (!known.has(r.file_sha256)) problems.push(`Read #${r.seq} was answered from a version of the file that is not in the change history.`);
  }

  if (fs.existsSync(paths.file)) {
    const sha = sha256Hex(fs.readFileSync(paths.file, "utf8"));
    const last = changes[changes.length - 1];
    if (!last) notes.push(`${FILE_NAME} has not been recorded yet. Run "authorityy record".`);
    else if (last.file_sha256 !== sha) notes.push(`${FILE_NAME} changed since the last record. The next check records it, or run "authorityy record".`);
  } else {
    notes.push(`${FILE_NAME} is missing.`);
  }

  const stamps = readJsonl<StampRecord>(paths.stampIndex);
  for (const s of stamps) {
    if (s.chain === "reads" && reads.length === 0) {
      notes.push(`Stamp ${s.file} covers the read log, which is not on this machine (it stays out of git by default).`);
      continue;
    }
    const file = path.join(paths.dir, s.file);
    if (!fs.existsSync(file)) {
      problems.push(`Stamp ${s.file} is listed but missing.`);
      continue;
    }
    const chain = s.chain === "changes" ? changes : reads;
    const entry = chain.find((e) => e.seq === s.seq);
    if (!entry || entry.hash !== s.digest) problems.push(`Stamp ${s.file} does not match ${s.chain} entry #${s.seq}.`);
  }
  if (stamps.length > 0) {
    notes.push(`${stamps.length} OpenTimestamps proof(s) on file. Check them against Bitcoin with the ots client, as the README shows.`);
  }

  return { ok: problems.length === 0, changes: changeCheck, reads: readCheck, problems, notes };
}

export interface StampRecord {
  at: string;
  chain: "changes" | "reads";
  seq: number;
  digest: string;
  calendar: string;
  file: string;
}
