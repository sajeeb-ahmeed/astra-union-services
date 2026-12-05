import React from "react";
import { useIssuanceMode, type IssuanceMode } from "./mode.js";

/**
 * F-008: the mode honesty system was dead code — IssuanceModeProvider
 * wrapped the app but nothing read the mode. The banner renders only
 * when the deployment is proven to be a demonstration (mode === "DEMO"):
 * nothing in OFFICIAL mode, nothing while the mode is unknown (a
 * production deployment must never flash demo text, and a demo must
 * never hide its notices once the mode is known — see mode.tsx).
 *
 * Wording follows the Stage 1 demo wording (demo-notice.ts): the same
 * "not an official certificate" line the certificates carry, scoped to
 * the site. This is NOT the F-009 "not a government website" footer
 * statement — that wording and placement is an owner decision.
 */
export function DemoBanner(_props: { mode: IssuanceMode }) {
  // Md (5 Dec 2026): no demo or non-government wording anywhere in the
  // system — the banner never renders, in any mode.
  return null;
}

export function DemoModeBanner() {
  return <DemoBanner mode={useIssuanceMode()} />;
}
