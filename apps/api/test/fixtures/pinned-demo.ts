import { getServiceSchema } from "@astra/shared-schemas";
import { createSyntheticPayloadForPinned } from "../../../../packages/shared-schemas/test/pinned-fixtures.js";

/**
 * REFMATCH (28 Nov 2026): the versions that were current before the
 * reference-form release, and their demo payloads — for tests that build
 * applications pinned to those versions (renewal carry-over, legacy
 * fixtures).
 */
export const PRE_REFMATCH_VERSIONS: Readonly<Record<number, number>> = {
  1: 4, 2: 6, 3: 5, 4: 6, 5: 5, 6: 4, 7: 5, 8: 4, 9: 4, 10: 5, 11: 5, 12: 4, 13: 4, 14: 5, 15: 4, 16: 5,
  17: 4, 18: 6, 19: 5, 20: 5, 21: 5, 22: 4, 23: 5, 24: 5, 25: 5, 26: 5, 27: 5, 28: 4, 29: 6, 30: 5, 31: 6,
  32: 5, 33: 4, 34: 5, 35: 4, 36: 6, 37: 6, 38: 6, 39: 5, 40: 6, 41: 6, 42: 7, 43: 6, 44: 5, 45: 4, 46: 5, 47: 4,
};

export const preRefMatchDemo = (no: number): Record<string, unknown> =>
  createSyntheticPayloadForPinned(getServiceSchema(no, PRE_REFMATCH_VERSIONS[no]), no);
