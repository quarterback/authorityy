import fs from "node:fs";
import path from "node:path";
import { readJsonl, withLock } from "./chain.js";
import { DEFAULT_CALENDARS, stampDigest, type FetchLike } from "./ots.js";
import { loadChanges, loadReads, type Paths, type StampRecord } from "./store.js";

export interface StampOutcome {
  chain: "changes" | "reads";
  seq: number;
  digest: string;
  saved: string[];
  failed: string[];
  skipped?: string;
}

function calendarName(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9.]+/g, "_").replace(/_+$/, "");
}

/**
 * Stamp the newest entry of each log. The newest entry's hash covers every
 * entry before it, so one stamp proves the whole history existed by then.
 */
export async function stampHeads(
  paths: Paths,
  opts: { calendars?: string[]; fetchImpl?: FetchLike; now?: Date } = {},
): Promise<StampOutcome[]> {
  const now = opts.now ?? new Date();
  const calendars = opts.calendars ?? DEFAULT_CALENDARS;
  const already = readJsonl<StampRecord>(paths.stampIndex);
  const heads: Array<{ chain: "changes" | "reads"; seq: number; hash: string } | { chain: "changes" | "reads"; empty: true }> = [];
  for (const chain of ["changes", "reads"] as const) {
    const entries = chain === "changes" ? loadChanges(paths) : loadReads(paths);
    const last = entries[entries.length - 1];
    heads.push(last ? { chain, seq: last.seq, hash: last.hash } : { chain, empty: true });
  }

  const outcomes: StampOutcome[] = [];
  for (const head of heads) {
    if ("empty" in head) {
      outcomes.push({ chain: head.chain, seq: 0, digest: "", saved: [], failed: [], skipped: "nothing recorded yet" });
      continue;
    }
    if (already.some((s) => s.chain === head.chain && s.digest === head.hash)) {
      outcomes.push({ chain: head.chain, seq: head.seq, digest: head.hash, saved: [], failed: [], skipped: "already stamped" });
      continue;
    }
    const results = await stampDigest(Buffer.from(head.hash, "hex"), calendars, opts.fetchImpl);
    const saved: string[] = [];
    const failed: string[] = [];
    withLock(paths.dir, () => {
      fs.mkdirSync(paths.stamps, { recursive: true });
      for (const r of results) {
        if (!r.ok || !r.proof) {
          failed.push(`${r.calendar}: ${r.error}`);
          continue;
        }
        const rel = path.join("stamps", `${head.chain}-${head.seq}.${calendarName(r.calendar)}.ots`);
        fs.writeFileSync(path.join(paths.dir, rel), r.proof);
        const record: StampRecord = {
          at: now.toISOString(),
          chain: head.chain,
          seq: head.seq,
          digest: head.hash,
          calendar: r.calendar,
          file: rel.split(path.sep).join("/"),
        };
        fs.appendFileSync(paths.stampIndex, JSON.stringify(record) + "\n");
        saved.push(rel);
      }
    });
    outcomes.push({ chain: head.chain, seq: head.seq, digest: head.hash, saved, failed });
  }
  return outcomes;
}
