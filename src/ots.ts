import crypto from "node:crypto";

/**
 * A minimal OpenTimestamps client with no dependencies.
 *
 * It builds the same proof the official "ots stamp" command builds for a
 * single digest: the digest, a random 16 byte nonce appended and hashed (so
 * the calendar never sees the digest itself), then the calendar's reply.
 * The result is a standard .ots file. Upgrading it to a Bitcoin attestation
 * and checking it is left to the official client ("ots upgrade", "ots verify").
 */

export const DEFAULT_CALENDARS = ["https://a.pool.opentimestamps.org", "https://b.pool.opentimestamps.org"];

const MAGIC = Buffer.concat([
  Buffer.from([0x00]),
  Buffer.from("OpenTimestamps", "ascii"),
  Buffer.from([0x00, 0x00]),
  Buffer.from("Proof", "ascii"),
  Buffer.from([0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94]),
]);

const MAJOR_VERSION = 0x01;
const OP_SHA256 = 0x08;
const OP_APPEND = 0xf0;
const MAX_REPLY = 10_000;

export function varuint(n: number): Buffer {
  const out: number[] = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    out.push(b);
  } while (v > 0);
  return Buffer.from(out);
}

export function varbytes(b: Buffer): Buffer {
  return Buffer.concat([varuint(b.length), b]);
}

/** The message sent to a calendar: sha256(digest || nonce). */
export function commitment(digest: Buffer, nonce: Buffer): Buffer {
  return crypto.createHash("sha256").update(Buffer.concat([digest, nonce])).digest();
}

/** A detached .ots file for one digest and one calendar reply. */
export function buildOts(digest: Buffer, nonce: Buffer, calendarReply: Buffer): Buffer {
  if (digest.length !== 32) throw new Error("A sha256 digest is 32 bytes.");
  return Buffer.concat([
    MAGIC,
    Buffer.from([MAJOR_VERSION, OP_SHA256]),
    digest,
    Buffer.from([OP_APPEND]),
    varbytes(nonce),
    Buffer.from([OP_SHA256]),
    calendarReply,
  ]);
}

/** Read the digest a .ots file was made for. */
export function otsDigest(file: Buffer): Buffer {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Not an OpenTimestamps proof.");
  if (file[MAGIC.length] !== MAJOR_VERSION || file[MAGIC.length + 1] !== OP_SHA256) {
    throw new Error("Only version 1 sha256 proofs are supported.");
  }
  return file.subarray(MAGIC.length + 2, MAGIC.length + 34);
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export async function submitToCalendar(calendar: string, message: Buffer, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<Buffer> {
  const url = calendar.replace(/\/+$/, "") + "/digest";
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.opentimestamps.v1",
      "User-Agent": "authorityy",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new Uint8Array(message),
  });
  if (!res.ok) throw new Error(`${calendar} answered with status ${res.status}.`);
  const reply = Buffer.from(await res.arrayBuffer());
  if (reply.length === 0 || reply.length > MAX_REPLY) throw new Error(`${calendar} sent a reply of unexpected size (${reply.length} bytes).`);
  return reply;
}

export interface StampResult {
  calendar: string;
  ok: boolean;
  proof?: Buffer;
  error?: string;
}

/** Stamp one digest with each calendar. Each success is its own .ots proof. */
export async function stampDigest(
  digest: Buffer,
  calendars: string[] = DEFAULT_CALENDARS,
  fetchImpl?: FetchLike,
  randomBytes: (n: number) => Buffer = crypto.randomBytes,
): Promise<StampResult[]> {
  return Promise.all(
    calendars.map(async (calendar) => {
      const nonce = randomBytes(16);
      try {
        const reply = await submitToCalendar(calendar, commitment(digest, nonce), fetchImpl);
        return { calendar, ok: true, proof: buildOts(digest, nonce, reply) };
      } catch (err) {
        return { calendar, ok: false, error: (err as Error).message };
      }
    }),
  );
}
