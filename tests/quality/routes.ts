import type { ViewportSize } from "@playwright/test";

export type ReviewRoute = {
  name: string;
  path: string;
};

export const REVIEW_ROUTES: ReviewRoute[] = [
  { name: "home", path: "/" },
  { name: "social-hub", path: "/social-hub" },
  { name: "news", path: "/news" },
  { name: "lotti-live", path: "/lotti-live" },
  { name: "audio", path: "/audio" },
  { name: "sbb", path: "/sbb" },
  { name: "lexikon", path: "/lexikon" },
  { name: "karte", path: "/karte" },
  { name: "video", path: "/video" },
  { name: "notfall", path: "/notfall" },
  { name: "kontakt-hinzufuegen", path: "/kontakt-hinzufuegen" },
];

export const HOME_ROUTE = REVIEW_ROUTES[0];
export const TABLET_LANDSCAPE_VIEWPORT: ViewportSize = { width: 1180, height: 820 };
export const SECONDARY_TABLET_VIEWPORT: ViewportSize = { width: 1024, height: 768 };
// The three sizes the A / A+ / A++ control offers (app-provider.tsx:119).
// Note the default is index 1, i.e. scale 1.2 -- the middle size, not 1.0.
// Several layouts subtract fixed rem from 100vh, so they are tightest at 1.45;
// anything that grows a page header has to be checked at all three.
export const TEXT_SIZE_KEY = "seniornett-text-size-v1";
export const TEXT_SIZE_INDICES = [0, 1, 2] as const;
export const TYPE_SCALES: Record<(typeof TEXT_SIZE_INDICES)[number], number> = {
  0: 1,
  1: 1.2,
  2: 1.45,
};

export const VISION_DEFICIENCIES = [
  "none",
  "protanopia",
  "deuteranopia",
  "tritanopia",
  "achromatopsia",
  "reducedContrast",
  "blurredVision",
] as const;

export function getQualityBaseUrl(): string {
  return (
    process.env.QUALITY_BASE_URL ||
    process.env.UI_REVIEW_BASE_URL ||
    process.env.A11Y_BASE_URL ||
    process.env.VISUAL_BASE_URL ||
    "http://127.0.0.1:3000"
  );
}

export function shouldRunQualityTests(): boolean {
  return process.env.RUN_QUALITY_TESTS === "true";
}
