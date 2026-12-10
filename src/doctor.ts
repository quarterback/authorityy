import fs from "node:fs";
import path from "node:path";
import { findRoot, resolvePaths, loadReads, verifyRecords } from "./store.js";
import { parseAuthorities } from "./parse.js";
import { todayUtc } from "./evaluate.js";
export type Diagnostic = { name: string; status: "ok" | "warning" | "error"; detail: string };

export function diagnose(cwd: string, agent: string, version: string, session?: string) {
  const checks: Diagnostic[] = [];
  const add = (name: string, status: Diagnostic["status"], detail: string) => checks.push({name,status,detail});
  const root = findRoot(cwd);
  if (!root) { add("permissions","error",'No AUTHORITIES.md found. Run authorityy init --by "Your Name".'); return {version, checks}; }
  const paths = resolvePaths(root);
  const parsed = parseAuthorities(fs.readFileSync(paths.file,"utf8"));
  const errors = parsed.problems.filter(p=>!p.message.includes("recommended"));
  add("permissions",errors.length?"error":"ok",errors.length?errors.map(p=>p.message).join("; "):paths.file);
  const grant = parsed.grants.find(g=>g.agent===agent);
  const today = todayUtc(new Date());
  if (!grant?.grantedBy || parsed.duplicates.includes(agent) || (grant.granted && grant.granted>today) || (grant.expires && grant.expires<today)) add("grant","error","Missing, ambiguous, expired or not-yet-effective grant for "+agent);
  else add("grant",grant.expires?"ok":"warning",agent+"; granted by "+grant.grantedBy+(grant.expires?"; expires "+grant.expires:"; no expiry"));
  if (grant?.mayRun.some(r=>/^(?:\*|python[0-9.]*|node|npm|npx|sed|perl|ruby|make|git)(?:\s|$)/.test(r))) add("shell effects","warning","Allowed programs may write files or launch other programs. Use a filesystem sandbox or OS permissions; command checks cannot constrain their effects.");
  const settings=path.join(root,".claude","settings.json");
  try {
    const doc=JSON.parse(fs.readFileSync(settings,"utf8"));
    const hooks=(Array.isArray(doc.hooks?.PreToolUse)?doc.hooks.PreToolUse:[]).flatMap((m:any)=>Array.isArray(m.hooks)?m.hooks:[]);
    const commands=hooks.map((h:any)=>h.command).filter((s:unknown):s is string=>typeof s==="string"&&s.includes("authorityy hook"));
    add("hook configuration",commands.length?"ok":"warning",commands.length?"Configured in "+settings:"No authorityy hook configured");
    if(commands.some((s:string)=>s.includes("npx "))) add("hook launcher","warning","Uses npx on each call. Install a local or global copy and run authorityy install-hook again.");
  } catch(error) { add("hook configuration",fs.existsSync(settings)?"error":"warning",fs.existsSync(settings)?"Cannot read hook settings":"No project hook settings"); }
  try {
    const report=verifyRecords(paths);
    add("record integrity",report.ok?"ok":"error",report.ok?"Stored chains pass verification":report.problems.join("; "));
    const reads=loadReads(paths).filter(r=>r.via==="claude-code-hook"&&r.agent===agent);
    const relevant=session?reads.filter(r=>r.session_id===session):reads;
    const last=relevant.at(-1);
    add("hook activity",last?"ok":"warning",last?("Last recorded hook check: "+last.at+(session?" in requested session":"; not proof of current session")):"No matching hook checks recorded. Start a new session and make a harmless tool call.");
  } catch(error) {add("records","error",String(error));}
  const rel=path.relative(root,paths.dir);
  add("record storage","warning",(!rel.startsWith("..")&&!path.isAbsolute(rel)?"Inside project: ":"External location: ")+paths.dir+". Verify the agent cannot write to this location.");
  return {version,checks};
}
