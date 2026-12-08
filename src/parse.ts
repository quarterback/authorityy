/**
 * Parser for AUTHORITIES.md.
 *
 * The format is deliberately small. Each agent gets a level two heading, and
 * each line under it is "key: value". List values are comma separated.
 *
 *   ## claude-code
 *   may edit: src/**, test/**
 *   may run: npm test, npm run build
 *   may not run: git push
 *   granted by: Ron Bronson
 *   granted: 2026-12-07
 *   expires: 2027-01-07
 */

export interface Grant {
  agent: string;
  line: number;
  mayEdit: string[];
  mayRun: string[];
  mayUse: string[];
  mayNotEdit: string[];
  mayNotRun: string[];
  mayNotUse: string[];
  /** True when the section has at least one "may use" line. */
  limitsTools: boolean;
  grantedBy?: string;
  granted?: string;
  expires?: string;
  notes: string[];
}

export interface Problem {
  line: number;
  message: string;
}

export interface ParseResult {
  grants: Grant[];
  problems: Problem[];
  /** Agents that appear in more than one section. Checks for them are denied. */
  duplicates: string[];
}

type ListKey = "mayEdit" | "mayRun" | "mayUse" | "mayNotEdit" | "mayNotRun" | "mayNotUse";
type TextKey = "grantedBy" | "granted" | "expires";

const LIST_KEYS: Record<string, ListKey> = {
  "may edit": "mayEdit",
  "may run": "mayRun",
  "may use": "mayUse",
  "may not edit": "mayNotEdit",
  "may not run": "mayNotRun",
  "may not use": "mayNotUse",
};

const TEXT_KEYS: Record<string, TextKey> = {
  "granted by": "grantedBy",
  granted: "granted",
  expires: "expires",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function emptyGrant(agent: string, line: number): Grant {
  return {
    agent,
    line,
    mayEdit: [],
    mayRun: [],
    mayUse: [],
    mayNotEdit: [],
    mayNotRun: [],
    mayNotUse: [],
    limitsTools: false,
    notes: [],
  };
}

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function parseAuthorities(text: string): ParseResult {
  const grants: Grant[] = [];
  const problems: Problem[] = [];
  const seen = new Map<string, number>();
  const duplicates = new Set<string>();
  let current: Grant | null = null;
  let inComment = false;

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    let line = raw.trim();

    // HTML comments are allowed for notes to humans.
    if (inComment) {
      if (line.includes("-->")) inComment = false;
      return;
    }
    if (line.startsWith("<!--")) {
      if (!line.includes("-->")) inComment = true;
      return;
    }
    if (line === "") return;

    if (line.startsWith("## ")) {
      const agent = line.slice(3).trim();
      if (agent === "") {
        problems.push({ line: lineNo, message: "An agent heading needs a name." });
        current = null;
        return;
      }
      if (seen.has(agent)) {
        duplicates.add(agent);
        problems.push({
          line: lineNo,
          message: `"${agent}" is already listed on line ${seen.get(agent)}. Checks for this agent are denied until there is one section.`,
        });
      } else {
        seen.set(agent, lineNo);
      }
      current = emptyGrant(agent, lineNo);
      grants.push(current);
      return;
    }

    // Titles and other headings are for people.
    if (line.startsWith("#")) return;

    // Allow list bullets in front of key lines.
    if (line.startsWith("- ") || line.startsWith("* ")) line = line.slice(2).trim();

    const colon = line.indexOf(":");
    if (colon === -1) {
      if (current) {
        problems.push({ line: lineNo, message: `Line is not "key: value": ${raw.trim()}` });
      }
      // Prose before the first agent heading is fine.
      return;
    }

    const key = line.slice(0, colon).trim().toLowerCase().replace(/\s+/g, " ");
    const value = line.slice(colon + 1).trim();

    if (!current) {
      if (key in LIST_KEYS || key in TEXT_KEYS || key === "note") {
        problems.push({
          line: lineNo,
          message: `"${key}" appears before any agent heading. Put it under "## agent-name".`,
        });
      }
      return;
    }

    if (key in LIST_KEYS) {
      const field = LIST_KEYS[key];
      current[field].push(...splitList(value));
      if (field === "mayUse") current.limitsTools = true;
      return;
    }
    if (key in TEXT_KEYS) {
      const field = TEXT_KEYS[key];
      if (current[field] !== undefined) {
        problems.push({ line: lineNo, message: `"${key}" is set twice for ${current.agent}. The first value is kept.` });
        return;
      }
      if ((field === "granted" || field === "expires") && !DATE.test(value)) {
        problems.push({ line: lineNo, message: `"${key}" should be a date like 2026-12-07, got "${value}".` });
      }
      current[field] = value;
      return;
    }
    if (key === "note") {
      current.notes.push(value);
      return;
    }
    problems.push({ line: lineNo, message: `Unknown key "${key}" for ${current.agent}.` });
  });

  for (const g of grants) {
    if (!g.grantedBy) {
      problems.push({ line: g.line, message: `${g.agent} has no "granted by" line. Checks for it are denied.` });
    }
    if (!g.expires) {
      problems.push({ line: g.line, message: `${g.agent} has no "expires" date. Grants without an end date are allowed, but an end date is recommended.` });
    }
  }

  return { grants, problems, duplicates: [...duplicates] };
}
