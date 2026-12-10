import type { Page } from "playwright";

/**
 * r36 profile gate (Md-ordered): a citizen whose profile lacks the
 * certificate-printing facts (both-script name, date of birth, permanent
 * address, father's/mother's names, village, post office, ward where the
 * office uses geography) is asked for exactly the missing items inline
 * before the service form. Browser tests that drive the apply flow for a
 * citizen created before/without those facts complete the card the way a
 * citizen/staff member would, instead of weakening the gate.
 *
 * No-op when the card is not shown (profile already complete). Waits
 * briefly for either the card or the service form so callers can invoke it
 * right after advancing to the form step.
 */
const VALUES: Record<string, string> = {
  "pc-nameBn": "পরীক্ষার নাগরিক",
  "pc-nameEn": "Browser Test Citizen",
  "pc-dateOfBirth": "1990-01-15",
  "pc-addressBn": "পরীক্ষার গ্রাম, পরীক্ষার ইউনিয়ন",
  "pc-addressEn": "Test Village, Test Union",
  "pc-fatherNameBn": "পরীক্ষার পিতা",
  "pc-fatherNameEn": "Test Father",
  "pc-motherNameBn": "পরীক্ষার মাতা",
  "pc-motherNameEn": "Test Mother",
  "pc-villageBn": "পরীক্ষার গ্রাম",
  "pc-villageEn": "Test Village",
  "pc-postOffice": "পরীক্ষার ডাকঘর",
};

export async function completeProfileCardIfPresent(page: Page): Promise<boolean> {
  const card = page.locator(".du-profile-completion");
  const form = page.getByTestId("service-application-form");
  // The form step renders one or the other; give it a moment to settle.
  for (let i = 0; i < 40; i++) {
    if (await card.isVisible().catch(() => false)) break;
    if (await form.isVisible().catch(() => false)) return false;
    await page.waitForTimeout(250);
  }
  if (!(await card.isVisible().catch(() => false))) return false;
  for (const [id, value] of Object.entries(VALUES)) {
    const field = page.locator(`#${id}`);
    if ((await field.count()) && !(await field.inputValue()).trim())
      await field.fill(value);
  }
  const ward = page.locator("#pc-geo-ward");
  if ((await ward.count()) && !(await ward.inputValue())) {
    const first = await ward.locator("option").nth(1).getAttribute("value");
    if (first) await ward.selectOption(first);
  }
  await page
    .getByRole("button", { name: /Save and continue to the form|সংরক্ষণ করে আবেদন চালিয়ে যান/ })
    .click();
  await card.waitFor({ state: "detached", timeout: 15000 });
  return true;
}
