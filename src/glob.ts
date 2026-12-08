/**
 * Small glob matcher for project relative paths.
 *
 *   **   any number of folders
 *   *    anything inside one folder
 *   ?    one character
 *
 * A pattern with no glob characters matches that exact path or anything
 * inside it, so "docs" covers "docs/a.md". A trailing slash means the same.
 */

const GLOB_CHARS = /[*?]/;

function escape(ch: string): string {
  return /[.+^${}()|[\]\\]/.test(ch) ? "\\" + ch : ch;
}

export function globToRegExp(pattern: string): RegExp {
  let p = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  if (p.endsWith("/")) p += "**";
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === "*") {
      if (p[i + 1] === "*") {
        // "**/" matches zero or more folders; "**" alone matches anything.
        if (p[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escape(ch);
    }
  }
  return new RegExp("^" + out + "$");
}

export function matchPath(pattern: string, relPath: string): boolean {
  const target = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const p = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  if (p === "*" || p === "**") return true;
  if (!GLOB_CHARS.test(p)) {
    const bare = p.replace(/\/+$/, "");
    return target === bare || target.startsWith(bare + "/");
  }
  return globToRegExp(p).test(target);
}
