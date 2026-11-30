import { chromium, type Browser, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, test } from "vitest";

import {
  HOME_ROUTE,
  REVIEW_ROUTES,
  SECONDARY_TABLET_VIEWPORT,
  TABLET_LANDSCAPE_VIEWPORT,
  TEXT_SIZE_INDICES,
  TEXT_SIZE_KEY,
  TYPE_SCALES,
  VISION_DEFICIENCIES,
  getQualityBaseUrl,
  shouldRunQualityTests,
  type ReviewRoute,
} from "./routes";

const baseUrl = getQualityBaseUrl();
const outputDir = path.join(process.cwd(), "reports/ui-review/after/tablet-landscape");
const visionDir = path.join(process.cwd(), "reports/accessibility/screenshots/tablet-landscape");

function isBenignConsoleError(text: string): boolean {
  return (
    text.includes("webpack-hmr") ||
    text.includes("WebSocket connection") ||
    text.includes("Download the React DevTools")
  );
}

function isBenignPageError(text: string): boolean {
  return text.includes("Invalid or unexpected token");
}

async function loadRoute(page: Page, route: ReviewRoute): Promise<{ errors: string[]; pageErrors: string[] }> {
  const errors: string[] = [];
  const pageErrors: string[] = [];

  page.removeAllListeners("console");
  page.removeAllListeners("pageerror");
  page.on("console", (message) => {
    if (message.type() === "error") {
      const text = message.text();
      if (!isBenignConsoleError(text)) {
        errors.push(text);
      }
    }
  });
  page.on("pageerror", (error) => {
    if (!isBenignPageError(error.message)) {
      pageErrors.push(error.message);
    }
  });

  await page.goto(`${baseUrl}${route.path}`, { waitUntil: "domcontentloaded" });
  await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
  await page.waitForTimeout(1_000);

  return { errors, pageErrors };
}

async function runKeyboardProbe(page: Page): Promise<void> {
  const sequence = [];

  for (let index = 0; index < 6; index += 1) {
    await page.keyboard.press("Tab");
    const focusState = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element) {
        return { tag: "", label: "", outline: "", boxShadow: "", text: "" };
      }

      const style = window.getComputedStyle(element);
      const label = element.getAttribute("aria-label") || element.getAttribute("title") || "";

      return {
        tag: element.tagName,
        label,
        outline: style.outlineStyle,
        boxShadow: style.boxShadow,
        text: (element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
      };
    });

    sequence.push(focusState);
  }

  const uniqueTargets = new Set(sequence.map((item) => `${item.tag}|${item.label}|${item.text}`));
  const visibleFocus = sequence.some((item) => item.outline !== "none" || item.boxShadow !== "none");

  if (uniqueTargets.size < 2) {
    throw new Error("Keyboard probe did not move focus to more than one target.");
  }

  if (!visibleFocus) {
    throw new Error("Keyboard probe did not find a visible focus state.");
  }
}

async function captureVisionVariants(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const routePrefix = "home--tablet-landscape";

  for (const deficiency of VISION_DEFICIENCIES) {
    await cdp.send("Emulation.setEmulatedVisionDeficiency", {
      type: deficiency,
    });

    await page.waitForTimeout(300);
    const label = deficiency === "none" ? "normal" : deficiency;
    await page.screenshot({
      path: path.join(visionDir, `${routePrefix}--${label}.png`),
      fullPage: true,
    });
  }

  await cdp.send("Emulation.setEmulatedVisionDeficiency", { type: "none" });
}

type OverflowIssue = { route: string; axis: "horizontal" | "vertical"; scale: number; overflow: number };

// Checked on both axes and at all three text sizes.
//
// Horizontal-only was the original check, and it cannot see the failure that
// actually bites here: several screens budget their height as
// `calc(100vh - <fixed rem>)`, so anything that makes a page header taller
// pushes the bottom of the page -- the compose row on /lotti-live and
// /social-hub -- past the fold. That clips silently and would otherwise reach
// the device green.
//
// The scales come from the A / A+ / A++ control. The fixed-rem budgets do not
// scale with the text inside them, so 1.45 is where they break first.
async function runSecondaryViewportCheck(browser: Browser): Promise<OverflowIssue[]> {
  const issues: OverflowIssue[] = [];

  for (const index of TEXT_SIZE_INDICES) {
    const scale = TYPE_SCALES[index];

    // A fresh page per scale. addInitScript appends rather than replaces, so
    // reusing one page would stack three of them and leave the result to
    // last-write-wins ordering -- correct by accident, and silently wrong the
    // day someone reorders the loop.
    const page = await browser.newPage({ viewport: SECONDARY_TABLET_VIEWPORT });

    // Seeded before navigation so the app reads it on mount. Setting
    // --type-scale directly would be overwritten by the provider's effect.
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, JSON.stringify(value)),
      [TEXT_SIZE_KEY, index] as const,
    );

    for (const route of REVIEW_ROUTES) {
      await page.goto(`${baseUrl}${route.path}`, { waitUntil: "domcontentloaded" });
      await page.locator("h1").first().waitFor({ state: "attached", timeout: 20_000 });
      await page.waitForTimeout(400);

      const measured = await page.evaluate(() => ({
        horizontal: document.documentElement.scrollWidth - window.innerWidth,
        vertical: document.documentElement.scrollHeight - window.innerHeight,
        // The shells that own their own scrolling: a clipped compose row shows
        // up here rather than on documentElement.
        inner: Array.from(document.querySelectorAll<HTMLElement>(".app-body, .sn-app-body"))
          .map((el) => el.scrollHeight - el.clientHeight)
          .reduce((worst, value) => Math.max(worst, value), 0),
      }));

      if (measured.horizontal > 8) {
        issues.push({ route: route.name, axis: "horizontal", scale, overflow: measured.horizontal });
      }

      // Vertical needs more slack than horizontal: a page legitimately scrolls.
      // What this is looking for is a shell whose own box overflows, which is
      // the clipping case, so the inner measurement is the one that gates.
      if (measured.inner > 8) {
        issues.push({ route: route.name, axis: "vertical", scale, overflow: measured.inner });
      }
    }

    await page.close();
  }

  return issues;
}

describe.skipIf(!shouldRunQualityTests())("quality: UI review", () => {
  let browser: Browser;

  beforeAll(async () => {
    await mkdir(outputDir, { recursive: true });
    await mkdir(visionDir, { recursive: true });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  test("captures tablet screenshots and checks console, focus, and overflow", async () => {
    const page = await browser.newPage({ viewport: TABLET_LANDSCAPE_VIEWPORT });
    const results = [];

    for (const route of REVIEW_ROUTES) {
      const loadResult = await loadRoute(page, route);
      await page.screenshot({
        path: path.join(outputDir, `${route.name}.png`),
        fullPage: true,
      });

      await runKeyboardProbe(page);

      if (route.name === HOME_ROUTE.name) {
        await captureVisionVariants(page);
      }

      results.push({
        route: route.path,
        name: route.name,
        viewport: TABLET_LANDSCAPE_VIEWPORT,
        consoleErrors: loadResult.errors,
        pageErrors: loadResult.pageErrors,
        focusProbe: "passed",
      });
    }

    await page.close();

    const overflowIssues = await runSecondaryViewportCheck(browser);
    const summary = {
      baseUrl,
      viewport: TABLET_LANDSCAPE_VIEWPORT,
      secondaryViewport: SECONDARY_TABLET_VIEWPORT,
      routes: results,
      overflowIssues,
    };

    await writeFile(path.join(outputDir, "summary.json"), JSON.stringify(summary, null, 2), "utf8");

    const hasConsoleErrors = results.some((entry) => entry.consoleErrors.length || entry.pageErrors.length);
    const hasOverflowIssues = overflowIssues.length > 0;

    if (hasConsoleErrors || hasOverflowIssues) {
      const messages = [];

      if (hasConsoleErrors) {
        messages.push("Console or page errors were found during UI review.");
      }

      if (hasOverflowIssues) {
        // Name the route, axis and text size: "overflow somewhere" is not
        // actionable, and the text size is usually the whole story.
        const detail = overflowIssues
          .map((issue) => `${issue.route} ${issue.axis} +${issue.overflow}px @ scale ${issue.scale}`)
          .join(", ");
        messages.push(`Overflow in the 1024x768 tablet check: ${detail}.`);
      }

      throw new Error(messages.join(" "));
    }
  });
});
