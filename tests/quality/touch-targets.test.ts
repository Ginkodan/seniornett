import { chromium, type Browser, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  REVIEW_ROUTES,
  TABLET_LANDSCAPE_VIEWPORT,
  getQualityBaseUrl,
  shouldRunQualityTests,
} from "./routes";

/**
 * Can every control be hit, and does a disabled one look disabled?
 *
 * Two gates, deliberately set at different heights:
 *
 * - **44px fails.** It is the floor below which a control is not reliably
 *   reachable at all.
 * - **44-64px is reported, not failed.** `--tap` (4rem) is the senior-facing
 *   target and the right thing to aim for, but gating there would fail dozens
 *   of components that the guide itself exempts -- the top bar chrome, for one
 *   -- and the predictable result of a test that fails on day one is somebody
 *   deleting the test.
 *
 * Skips are recorded with a reason rather than dropped. Two things are never
 * treated as a skip: being outside the viewport (the kiosk scrolls, so an
 * offscreen control is still a control), and `opacity: 0` (which is how a
 * control hides while staying in the hit-testing tree -- the worst case, not
 * an exemption).
 */

const baseUrl = getQualityBaseUrl();
const outputDir = path.join(process.cwd(), "reports/ui-review/touch-targets");

const HARD_FLOOR = 44;
const SENIOR_TARGET = 64;

type Target = {
  route: string;
  state: string;
  width: number;
  height: number;
  smallest: number;
  tag: string;
  classes: string;
  label: string;
};

type Skip = { route: string; state: string; reason: string; tag: string };

type Measurement = { targets: Target[]; skips: Skip[] };

const INTERACTIVE =
  'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="link"], [role="switch"], [tabindex]:not([tabindex="-1"])';

async function measure(page: Page, route: string, state: string): Promise<Measurement> {
  return page.evaluate(
    ([selector, routeName, stateName]) => {
      const targets: Array<Record<string, unknown>> = [];
      const skips: Array<Record<string, unknown>> = [];

      for (const element of document.querySelectorAll(selector as string)) {
        const styles = getComputedStyle(element);
        const describe = () => ({
          route: routeName,
          state: stateName,
          tag: element.tagName.toLowerCase(),
        });

        // display:none and visibility:hidden remove an element from hit
        // testing entirely, so it is genuinely not a target. opacity:0 does
        // not, and is not skipped.
        if (styles.display === "none" || styles.visibility === "hidden") {
          skips.push({ ...describe(), reason: "not rendered" });
          continue;
        }

        const rects = [...element.getClientRects()];
        if (!rects.length) {
          skips.push({ ...describe(), reason: "no client rects" });
          continue;
        }

        // A wrapped inline link is reachable by its largest line box, so that
        // is what gets measured rather than the union of its fragments.
        const largest = rects.reduce((best, rect) =>
          best.width * best.height >= rect.width * rect.height ? best : rect,
        );
        const width = Math.round(largest.width);
        const height = Math.round(largest.height);
        if (width === 0 || height === 0) {
          skips.push({ ...describe(), reason: "zero-sized box" });
          continue;
        }

        targets.push({
          ...describe(),
          width,
          height,
          smallest: Math.min(width, height),
          classes: element.className?.toString?.().slice(0, 80) ?? "",
          label: (element.getAttribute("aria-label") || element.textContent || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 48),
        });
      }

      return { targets, skips } as unknown as Measurement;
    },
    [INTERACTIVE, route, state] as const,
  );
}

/**
 * Does `disabled` change anything a person can see?
 *
 * The control is cloned, the attribute stripped from the clone, and the two
 * computed styles compared -- with `cursor` excluded. That exclusion is the
 * assertion: `cursor: not-allowed` is the thing that looks like a disabled
 * style and renders nothing on a touchscreen.
 */
async function checkDisabledVisibility(page: Page, route: string) {
  return page.evaluate((routeName) => {
    const IGNORED = new Set(["cursor"]);
    const results: Array<{ route: string; label: string; differing: string[] }> = [];

    for (const element of document.querySelectorAll("button[disabled], input[disabled], textarea[disabled]")) {
      const clone = element.cloneNode(true) as HTMLElement;
      clone.removeAttribute("disabled");
      clone.setAttribute("data-disabled-probe", "true");
      element.parentElement?.insertBefore(clone, element);

      const off = getComputedStyle(element);
      const on = getComputedStyle(clone);
      const differing: string[] = [];
      for (const property of off) {
        if (IGNORED.has(property)) continue;
        if (off.getPropertyValue(property) !== on.getPropertyValue(property)) differing.push(property);
      }
      clone.remove();

      results.push({
        route: routeName,
        label: (element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 48),
        differing,
      });
    }

    return results;
  }, route);
}

/**
 * Adjacency, reported and never gated.
 *
 * WCAG 2.5.8 treats spacing as an *exception* that rescues small targets, not
 * as a requirement of its own, so flush neighbours are not a failure. The one
 * thing worth knowing is which flush pairs have no visible edge between them,
 * because that is where a tap lands on the wrong one -- and the intentionally
 * flush text-size control has an edge, so it would correctly pass even if this
 * were ever promoted to a gate.
 */
async function reportAdjacency(page: Page, route: string) {
  return page.evaluate((routeName) => {
    const flush: Array<{ route: string; a: string; b: string; gap: number; sharedEdge: boolean }> = [];
    const elements = [...document.querySelectorAll("button, a[href], [role='button']")];

    for (let i = 0; i < elements.length; i += 1) {
      for (let j = i + 1; j < elements.length; j += 1) {
        const a = elements[i].getBoundingClientRect();
        const b = elements[j].getBoundingClientRect();
        if (!a.width || !b.width) continue;
        const verticallyOverlapping = a.top < b.bottom && b.top < a.bottom;
        if (!verticallyOverlapping) continue;
        const gap = Math.max(b.left - a.right, a.left - b.right);
        if (gap < 0 || gap > 4) continue;

        // An edge is visible if either side draws it: the right element's
        // left border, or the left element's right border.
        const bIsRight = b.left >= a.right;
        const rightElement = bIsRight ? elements[j] : elements[i];
        const leftElement = bIsRight ? elements[i] : elements[j];
        const sharedEdge =
          Number.parseFloat(getComputedStyle(rightElement).borderLeftWidth) > 0 ||
          Number.parseFloat(getComputedStyle(leftElement).borderRightWidth) > 0;

        flush.push({
          route: routeName,
          a: (elements[i].textContent || "").trim().slice(0, 24),
          b: (elements[j].textContent || "").trim().slice(0, 24),
          gap: Math.round(gap * 10) / 10,
          sharedEdge,
        });
      }
    }
    return flush;
  }, route);
}

describe.skipIf(!shouldRunQualityTests())("quality: touch targets", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
    await mkdir(outputDir, { recursive: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  test(
    "every control is reachable, and a disabled one looks disabled",
    async () => {
      const targets: Target[] = [];
      const skips: Skip[] = [];
      const disabledChecks: Array<{ route: string; label: string; differing: string[] }> = [];
      const adjacency: Array<{ route: string; a: string; b: string; gap: number; sharedEdge: boolean }> = [];
      const unreachableRoutes: string[] = [];
      const probeNotes: string[] = [];

      const page = await browser.newPage({ viewport: TABLET_LANDSCAPE_VIEWPORT });

      // ---- Layer A: every route in its landing state -------------------
      for (const route of REVIEW_ROUTES) {
        try {
          await page.goto(`${baseUrl}${route.path}`, { waitUntil: "domcontentloaded" });
          await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
          await page.waitForTimeout(1_200);
        } catch {
          unreachableRoutes.push(route.path);
          continue;
        }

        const measured = await measure(page, route.path, "landing");
        targets.push(...measured.targets);
        skips.push(...measured.skips);
        disabledChecks.push(...(await checkDisabledVisibility(page, route.path)));
        adjacency.push(...(await reportAdjacency(page, route.path)));
      }

      // ---- Layer B: controls that only exist behind a state ------------
      // /karte's route panel is deterministic: a local button toggles it.
      try {
        await page.goto(`${baseUrl}/karte`, { waitUntil: "domcontentloaded" });
        await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
        await page.waitForTimeout(1_200);
        const routeToggle = page.locator(".map-mode-btn.route").first();
        if (await routeToggle.count()) {
          await routeToggle.click();
          await page.waitForTimeout(900);
          const measured = await measure(page, "/karte", "route-panel-open");
          targets.push(...measured.targets);
          skips.push(...measured.skips);
        } else {
          probeNotes.push("/karte route panel: toggle not found, state not covered");
        }
      } catch {
        probeNotes.push("/karte route panel: probe failed, state not covered");
      }

      // /sbb's detail panel sits behind a Next server action that page.route()
      // cannot fixture, so this probe drives the real search. It therefore
      // depends on live timetable data: when none comes back the state is
      // simply not covered, and that is recorded rather than passed over.
      try {
        await page.goto(`${baseUrl}/sbb`, { waitUntil: "domcontentloaded" });
        await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
        await page.waitForTimeout(1_500);
        await page.getByLabel("Von").fill("Bern");
        await page.waitForTimeout(1_800);
        await page.getByLabel("Nach").fill("Zürich");
        await page.waitForTimeout(1_800);
        await page.getByRole("button", { name: /Verbindungen suchen/ }).click();
        await page.waitForTimeout(7_000);

        if (await page.locator(".sbb-connection-card").count()) {
          await page.locator(".sbb-connection-card").first().click();
          await page.waitForTimeout(1_500);
          const measured = await measure(page, "/sbb", "connection-detail-open");
          targets.push(...measured.targets);
          skips.push(...measured.skips);
        } else {
          probeNotes.push("/sbb connection detail: no live results, state not covered");
        }
      } catch {
        probeNotes.push("/sbb connection detail: probe failed, state not covered");
      }

      await page.close();

      const failures = targets.filter((target) => target.smallest < HARD_FLOOR);
      const belowSeniorTarget = targets.filter(
        (target) => target.smallest >= HARD_FLOOR && target.smallest < SENIOR_TARGET,
      );
      const invisiblyDisabled = disabledChecks.filter((check) => check.differing.length === 0);

      await writeFile(
        path.join(outputDir, "summary.json"),
        JSON.stringify(
          {
            baseUrl,
            viewport: TABLET_LANDSCAPE_VIEWPORT,
            gates: { failsBelow: HARD_FLOOR, reportsBelow: SENIOR_TARGET },
            measured: targets.length,
            failures,
            belowSeniorTarget,
            skips,
            disabledControlsChecked: disabledChecks.length,
            invisiblyDisabled,
            flushNeighbours: adjacency,
            unreachableRoutes,
            probeNotes,
          },
          null,
          2,
        ),
        "utf8",
      );

      // A route that would not load is a hole in the crawl, not a pass.
      expect(unreachableRoutes).toEqual([]);
      // Guards against the whole crawl silently measuring nothing.
      expect(targets.length).toBeGreaterThan(50);
      expect(failures).toEqual([]);

      // /sbb and /lexikon each ship a control disabled at rest, so no
      // synthetic state is needed -- and requiring a positive count keeps the
      // check below from passing because it found nothing to look at.
      expect(disabledChecks.length).toBeGreaterThan(0);
      expect(invisiblyDisabled).toEqual([]);
    },
    420_000,
  );
});
