/**
 * Part D #2 (Md, 3 Dec 2026): a field-by-field diff of the current service
 * schemas against the owner's Prottoyon capture ("Prottoyon — All 47 Forms
 * Field Capture (Admin Blank-Form Route) — 2026-11-28"). It never claims
 * zero-diff on faith: every captured numbered field is matched by its exact
 * Bangla label and compared for presence, order, REQUIRED/OPTIONAL and the
 * option list; every schema field the capture does not list is named too.
 *
 *   npx tsx scripts/same-to-same-diff.ts <capture.md> [serviceNo ...] [--out report.md]
 *
 * Limits (reported, not hidden): the §C shared create step (address type,
 * office) and the language boxes are compared as shared blocks, and lines
 * the capture marks "not captured" cannot be compared.
 */
import fs from "node:fs";
import { getServiceSchema, type FieldDefinition } from "@astra/shared-schemas";

type CapField = { no: string; label: string; kind: string; required: boolean; options: string[]; raw: string };
type SchemaField = { id: string; label: string; type: string; required: boolean | "conditional"; options: string[]; path: string };

const norm = (s: string) =>
  s
    .normalize("NFC")
    .replace(/[*?]/g, "")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();

export function parseCapture(md: string): Map<number, { title: string; fields: CapField[]; notes: string[] }> {
  const out = new Map<number, { title: string; fields: CapField[]; notes: string[] }>();
  let current: { title: string; fields: CapField[]; notes: string[] } | null = null;
  for (const line of md.split(/\r?\n/)) {
    const head = /^###\s+(\d+)\.\s+(.+)$/.exec(line);
    if (head) {
      current = { title: head[2].trim(), fields: [], notes: [] };
      out.set(Number(head[1]), current);
      continue;
    }
    if (!current) continue;
    if (/^##\s/.test(line)) {
      current = null;
      continue;
    }
    const m = /^\s*(\d+[a-z]?)\.\s+(.+?)\s+—\s+([^—]+?)\s+—\s+(REQUIRED|OPTIONAL)(?:\s+—\s+(.*))?$/.exec(line);
    if (m) {
      const tail = m[5] ?? "";
      const opt = /options:\s*(.+?)(?:\s+—\s+|$)/.exec(tail);
      current.fields.push({
        no: m[1],
        label: norm(m[2]),
        kind: m[3].trim(),
        required: m[4] === "REQUIRED",
        options: opt
          ? opt[1]
              .split(/,\s*/)
              .map((o) => norm(o.replace(/\[[^\]]*\]/g, "")))
              .filter((o) => o && !/নির্বাচন করুন$/.test(o))
          : [],
        raw: line.trim(),
      });
    } else if (/not captured|NOT CAPTURED|not toggled/i.test(line)) current.notes.push(line.trim());
  }
  return out;
}

/**
 * Md's 30 Nov live capture (citizen route) writes each service as prose:
 *   **7 মৃত্যু প্রত্যয়ন** — Pattern A. EMPTY: label*; label*; label optional; …
 * Labels are read in order: Bangla text ending in "*" is REQUIRED, Bangla text
 * followed by "optional" is OPTIONAL. Option lists are not compared in this
 * format, and blocks the capture describes by reference ("Repeatable ওয়ারিশ
 * as svc3") are not expanded — their schema fields show up as EXTRA. A
 * "Pattern B fee page only" service has no service-specific field at all.
 */
export function parseLiveCapture(md: string): Map<number, { title: string; fields: CapField[]; notes: string[] }> {
  const out = new Map<number, { title: string; fields: CapField[]; notes: string[] }>();
  for (const line of md.split(/\r?\n/)) {
    const head = /^\*\*(\d+)\s+([^*]+?)\*\*(.*)$/.exec(line.trim());
    if (!head) continue;
    const body = head[3];
    const notes: string[] = [];
    if (/SECOND PASS|NOT CAPTURED|NOT DETERMINABLE|not reproduced/i.test(body))
      notes.push("capture marks part of this service as not fully captured (second pass)");
    if (/Pattern B fee page only/i.test(body)) notes.push("Pattern B fee page only — no service-specific field");
    const hits: Array<{ at: number; label: string; required: boolean }> = [];
    for (const m of body.matchAll(/[ঀ-৿][^;:*,.\n]*?\*/g))
      hits.push({ at: m.index ?? 0, label: m[0].slice(0, -1), required: true });
    for (const m of body.matchAll(/([ঀ-৿][^;:*,.\n]*?)\s+(?:radio\s+|select\s+|text\s+|textarea\s+|checkbox\s+)?optional/g))
      hits.push({ at: m.index ?? 0, label: m[1], required: false });
    hits.sort((a, b) => a.at - b.at);
    const fields: CapField[] = hits.map((h, i) => ({
      no: String(i + 1),
      label: norm(h.label.replace(/\s+(select|text|textarea|radio|checkbox)$/i, "")),
      kind: "",
      required: h.required,
      options: [],
      raw: h.label.trim(),
    }));
    out.set(Number(head[1]), { title: head[2].trim(), fields, notes });
  }
  return out;
}

function flatten(fields: readonly FieldDefinition[], path = ""): SchemaField[] {
  const out: SchemaField[] = [];
  for (const f of fields) {
    if (f.type !== "repeatable")
      out.push({
        id: f.id,
        label: norm(f.label.bn),
        type: f.type,
        required: f.requiredWhen ? "conditional" : Boolean(f.constraints?.required),
        options: (f.options ?? []).filter((o) => !/নির্বাচন করুন$/.test(o.label.bn)).map((o) => norm(o.label.bn)),
        path: path + f.id,
      });
    if (f.children) out.push(...flatten(f.children, `${path}${f.id}[].`));
  }
  return out;
}

const SHARED = new Set(["address_source", "language_bn", "language_en", "office_id"].map((s) => s));

export function diffService(no: number, cap: { title: string; fields: CapField[]; notes: string[] }) {
  const schema = getServiceSchema(no);
  const fields = schema.sections.flatMap((s) => flatten(s.fields));
  const findings: string[] = [];
  const used = new Set<string>();
  let lastIndex = -1;
  for (const c of cap.fields) {
    const hits = fields.filter((f) => f.label === c.label && !used.has(f.path));
    const f = hits[0];
    if (!f) {
      findings.push(`MISSING  ${c.no}. «${c.label}» (${c.required ? "REQUIRED" : "OPTIONAL"}) — not in schema v${schema.version}`);
      continue;
    }
    used.add(f.path);
    const idx = fields.indexOf(f);
    if (idx < lastIndex) findings.push(`ORDER    ${c.no}. «${c.label}» appears earlier in the schema than the capture's order`);
    lastIndex = Math.max(lastIndex, idx);
    if (f.required !== "conditional" && f.required !== c.required)
      findings.push(
        `REQUIRED ${c.no}. «${c.label}» capture=${c.required ? "REQUIRED" : "OPTIONAL"} schema=${f.required ? "required" : "optional"} (${f.path})`,
      );
    if (c.options.length) {
      const missing = c.options.filter((o) => !f.options.includes(o));
      const extra = f.options.filter((o) => !c.options.includes(o));
      // An option label may itself contain ", " (e.g. "যৌথ বীমা, আনুতোষিক ও
      // অবসর ভাতা"), which the comma-separated capture cannot tell apart —
      // fall back to comparing the joined lists.
      const joinedSame = c.options.join(", ") === f.options.join(", ");
      const sameSet = (!missing.length && !extra.length) || joinedSame;
      if (!sameSet)
        findings.push(
          `OPTIONS  ${c.no}. «${c.label}» missing=[${missing.join(" | ")}] extra=[${extra.join(" | ")}] (${f.path})`,
        );
      else if (!joinedSame)
        findings.push(`OPTORDER ${c.no}. «${c.label}» same options, different order (${f.path})`);
    }
  }
  for (const f of fields)
    if (!used.has(f.path) && !SHARED.has(f.id))
      findings.push(`EXTRA    ${f.path} «${f.label}» (${f.type}, ${f.required === "conditional" ? "conditionally required" : f.required ? "required" : "optional"}) — not in the capture`);
  return { no, version: schema.version, title: cap.title, captured: cap.fields.length, notes: cap.notes, findings };
}

const isMain = process.argv[1] && /same-to-same-diff\.ts$/.test(process.argv[1].replace(/\\/g, "/"));
if (isMain) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  const outFile = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
  const [file, ...nos] = args;
  if (!file) throw Error("usage: tsx scripts/same-to-same-diff.ts <capture.md> [serviceNo ...] [--out report.md]");
  const md = fs.readFileSync(file, "utf8");
  // The 28 Nov admin capture uses "### N." headings; the 30 Nov live capture is prose.
  const admin = parseCapture(md);
  const capture = admin.size ? admin : parseLiveCapture(md);
  const wanted = nos.length ? nos.map(Number) : [...capture.keys()];
  const lines: string[] = [];
  for (const no of wanted) {
    const cap = capture.get(no);
    if (!cap) {
      lines.push(`## ${no}: not in the capture`);
      continue;
    }
    const r = diffService(no, cap);
    lines.push(`## ${no}. ${r.title} — schema v${r.version}, ${r.captured} captured fields, ${r.findings.length} difference(s)`);
    for (const n of r.notes) lines.push(`- NOTE (capture): ${n}`);
    if (!r.findings.length) lines.push("- No difference in the captured numbered fields.");
    for (const f of r.findings) lines.push(`- ${f}`);
    lines.push("");
  }
  const text = lines.join("\n");
  if (outFile) fs.writeFileSync(outFile, text);
  console.log(text);
}
