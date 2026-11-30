import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

/**
 * Rules about the stylesheets that can be checked without a browser.
 *
 * These run on a plain `npm test`, which is the point: the browser-driven
 * quality suite needs a server on a URL, so anything it alone can catch gets
 * caught late or not at all.
 */

function findCss(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...findCss(relative));
    else if (entry.name.endsWith(".css")) out.push(relative);
  }
  return out;
}

const CSS_FILES = findCss("src").map((relative) => ({
  relative,
  source: readFileSync(path.join(process.cwd(), relative), "utf8"),
}));

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

type Rule = { selector: string; body: string; line: number };

function rules(file: { relative: string; source: string }): Rule[] {
  const stripped = stripComments(file.source);
  const found: Rule[] = [];
  // Flat scan: these stylesheets nest only inside @media, and a declaration
  // block never contains a brace, so a non-greedy body is enough.
  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim();
    if (!selector || selector.startsWith("@")) continue;
    found.push({
      selector,
      body: match[2],
      line: stripped.slice(0, match.index).split("\n").length,
    });
  }
  return found;
}

function declarations(body: string): string[] {
  return body
    .split(";")
    .map((part) => part.split(":")[0]?.trim())
    .filter((name): name is string => Boolean(name) && !name.startsWith("/*"));
}

describe("stylesheet rules", () => {
  /**
   * A disabled control has to look disabled.
   *
   * `cursor: not-allowed` is the trap this exists for: it is the obvious thing
   * to write, it reads as if the job is done, and on a touchscreen it renders
   * nothing at all. Every correctly-guarded button in the app is pixel-identical
   * to an enabled one until something visual says otherwise.
   */
  const NON_VISUAL = new Set(["cursor", "pointer-events", "user-select", "-webkit-user-select", "touch-action"]);

  test("every :disabled rule changes something a person can see", () => {
    const offenders: string[] = [];

    for (const file of CSS_FILES) {
      for (const rule of rules(file)) {
        if (!/:disabled|aria-disabled/.test(rule.selector)) continue;
        const names = declarations(rule.body);
        if (!names.length) continue;
        if (names.every((name) => NON_VISUAL.has(name))) {
          offenders.push(`${file.relative}:${rule.line} — ${rule.selector} sets only ${names.join(", ")}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test("a :disabled rule exists at all", () => {
    const withDisabled = CSS_FILES.filter((file) => /:disabled/.test(stripComments(file.source)));
    // Guards the test above against passing vacuously if the rules are deleted.
    expect(withDisabled.length).toBeGreaterThan(0);
  });

  /**
   * `.btn` written bare inside a CSS module is a module-*local* class: it is
   * compiled to a hash and matches nothing. Two rules in messaging-social sat
   * dead this way for as long as they existed, and the call buttons were 60px
   * where the rule asked for 72. It looks correct in review, which is exactly
   * why it needs a test rather than a convention.
   */
  test("no :global() selector descends into an unwrapped local class", () => {
    const offenders: string[] = [];

    for (const file of CSS_FILES) {
      if (!file.relative.endsWith(".module.css")) continue;
      for (const rule of rules(file)) {
        for (const part of rule.selector.split(",")) {
          const trimmed = part.trim();
          if (!trimmed.includes(":global(")) continue;
          // Everything after the last :global(...) group. A bare `.name` there
          // is local, and so never matches the global markup it was aimed at.
          const tail = trimmed.slice(trimmed.lastIndexOf(":global(")).replace(/^:global\([^)]*\)/, "");
          const local = tail.match(/(?:^|[\s>+~])\.([A-Za-z][\w-]*)/);
          if (local && local[1] !== "scope") {
            offenders.push(`${file.relative}:${rule.line} — "${trimmed}" targets local .${local[1]}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
