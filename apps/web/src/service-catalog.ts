/**
 * B-004: the single importer of public-service-catalog.json.
 *
 * Six modules used to import the catalog JSON directly, each with
 * `with { type: "json" }` (required by tsc under module NodeNext,
 * TS1543). The production build still warned
 * INCONSISTENT_IMPORT_ATTRIBUTES: Vite's vite:build-import-analysis
 * plugin strips import attributes from the static imports of any file
 * that contains a dynamic import() — it removes `with {...}` so the
 * bundled output carries no attributes. PublicHome.tsx (dynamic
 * import("./PublicPortal.js")) and PublicPortal.tsx (lazy UserGuide /
 * WitnessGenerator / faq.json) therefore reached Rollup with no
 * attributes, while the other four importers kept theirs, and Rollup
 * warned for every later importer.
 *
 * Routing the catalog through this one module — which itself contains
 * no dynamic import, so its attributes survive the transform — makes
 * the import graph consistent by construction: exactly one JSON
 * importer exists, so no second importer can disagree. All web
 * consumers import the catalog from here, as a plain TS module.
 */
import serviceCatalog from "./public-service-catalog.json" with { type: "json" };

export default serviceCatalog;

/** Banglish (Roman-script Bangla) search aliases per service_no — citizens
 *  type "nagorikotto sonod", "warish", "trade licence" etc. (audit D-BUG-2). */
export const SERVICE_BANGLISH_ALIASES: Record<number, string> = {
  1: "holding tax", 2: "paribarik sonod family", 3: "warish oyarish sonod",
  4: "uttoradhikar sonod", 5: "khomota orpon prottayon", 6: "notun biddut songjog",
  7: "mrittu prottayon", 8: "rohinga noy", 9: "voter tothyo jachai",
  10: "bekarotto sonod", 11: "jatiyota sonod", 12: "nagorikotto nagorik sonod",
  13: "punobibaho sonod", 14: "bhumihin sonod", 15: "notun voter",
  16: "bidhoba prottayon", 17: "peshagoto sonod", 18: "somprodai sonod",
  19: "obhibhabok sommoti", 20: "muktijoddha prottayon", 21: "krishi prottayon",
  22: "obibahito sonod", 23: "barshik aay income sonod", 24: "etim sonod",
  25: "bibahito prottayon", 26: "joutuk bihin bibaho", 27: "passport prottayon",
  28: "jibito bekti prottayon", 29: "mashik aay income sonod",
  30: "arthik soccholota sonod", 31: "obibahito obosthay mrittu",
  32: "arthik osoccholota sonod", 33: "nid jatiyo porichoy songshodhon",
  34: "nisshontan prottayon", 35: "charitrik sonod", 36: "onapotti sonod noc",
  37: "voter elaka sthanantor", 38: "protibondhi sonod", 39: "eki bekti prottayon",
  40: "upojati sonod", 41: "premises licence license", 42: "trade licence license",
  43: "bad pora voter talika", 44: "punobibaho na howa", 45: "sthayi basinda sonod",
  46: "janbahon licence license", 47: "bibidho sonod",
};

export function serviceSearchText(s: {
  service_no: number;
  name_bn: string;
  name_en: string;
}): string {
  return `${s.service_no} ${s.name_bn} ${s.name_en} ${SERVICE_BANGLISH_ALIASES[s.service_no] ?? ""} sonod shonod prottayon protyayon`
    .toLowerCase()
    .normalize("NFC");
}
