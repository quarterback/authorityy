import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Append only logs where every entry carries the hash of the one before it.
 * Removing or rewriting any entry breaks every link after it.
 */

export const GENESIS = "0".repeat(64);

export interface Linked {
  seq: number;
  prev: string;
  hash: string;
}

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/** JSON with sorted keys, so the same entry always hashes the same way. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical(obj[k])).join(",") + "}";
}

export function entryHash(entry: Record<string, unknown>): string {
  const { hash: _drop, ...rest } = entry;
  return sha256Hex(canonical(rest));
}

export function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, "utf8");
  const out: T[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      throw new Error(`${file} line ${i + 1} is not valid JSON. The log may have been edited by hand.`);
    }
  });
  return out;
}

/** Append one entry. Call this inside withLock. */
export function appendLinked<T extends Record<string, unknown>>(file: string, body: T): T & Linked {
  const existing = readJsonl<Linked>(file);
  const last = existing[existing.length - 1];
  const draft = { ...body, seq: last ? last.seq + 1 : 1, prev: last ? last.hash : GENESIS } as Record<string, unknown>;
  const entry = { ...draft, hash: entryHash(draft) } as T & Linked;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
  return entry;
}

export interface ChainCheck {
  ok: boolean;
  count: number;
  problems: string[];
  head?: string;
}

export function verifyChain(entries: Array<Record<string, unknown>>, label: string): ChainCheck {
  const problems: string[] = [];
  let prev = GENESIS;
  entries.forEach((e, i) => {
    const where = `${label} entry ${i + 1}`;
    if (e.seq !== i + 1) problems.push(`${where} has number ${String(e.seq)}; expected ${i + 1}. An entry was removed or reordered.`);
    if (e.prev !== prev) problems.push(`${where} does not point at the entry before it. The history was changed.`);
    const expected = entryHash(e);
    if (e.hash !== expected) problems.push(`${where} does not match its own fingerprint. Its contents were edited.`);
    prev = String(e.hash);
  });
  const last = entries[entries.length - 1];
  return { ok: problems.length === 0, count: entries.length, problems, head: last ? String(last.hash) : undefined };
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * A folder based lock, so hooks that run at the same moment can't fork the
 * chain. A lock older than 30 seconds is treated as left behind and cleared.
 */
export function withLock<T>(dir: string, fn: () => T): T {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, ".lock");
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      try {
        const age = Date.now() - fs.statSync(lock).mtimeMs;
        if (age > 30_000) {
          fs.rmSync(lock, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - started > 10_000) throw new Error(`Timed out waiting for the lock at ${lock}.`);
      sleep(20);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}
