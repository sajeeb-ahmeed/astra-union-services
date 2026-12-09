/**
 * QA Fix 3 (C-3, 6 Dec 2026): issued certificates carry a SHA-256 of the
 * final PDF bytes, stored at issuance, exposed on public verify, and
 * comparable against a presented PDF (tampered copy must not match).
 * Flow modelled on cert-gates.test.ts (synthetic office + demo payload).
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import pg from "pg";

process.env.DEMO_SETTLE_ENABLED = "true";
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });

type Session = { cookie: string; csrf: string; user: any };
const sessions: Record<string, Session> = {};
let server: ReturnType<typeof app.listen>, base: string;

async function api(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : {} };
}
async function login(key: string, email: string, secret = password) {
  const response = await api("POST", "/auth/login", { email, password: secret });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  sessions[key] = {
    cookie: response.headers.get("set-cookie")!.split(";")[0],
    csrf: response.body.csrfToken,
    user: response.body.user,
  };
}

let approver: Session, citizen: Session, citizenId: string;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  const slug = `certhash-${run}`;
  await login("owner", "owner@astra.demo.test", "Demo-Phase1!");
  const created = await api(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "পরীক্ষা অফিস",
      nameEn: "Synthetic cert-hash office",
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Synthetic cert-hash admin",
      adminPassword: password,
    },
    sessions.owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const office = created.body;
  await login("admin", `admin@${slug}.test`);
  for (const role of ["approver", "finance"]) {
    const response = await api(
      "POST",
      "/admin/users",
      { email: `${role}@${slug}.test`, displayName: `Synthetic cert-hash ${role}`, password, role },
      sessions.admin,
    );
    assert.equal(response.status, 201, JSON.stringify(response.body));
    await login(role, response.body.email);
  }
  approver = sessions.approver!;
  const authorization = await api(
    "PUT",
    `/admin/authorizations/${approver.user.id}/45`,
    { active: true, authorityNote: "Synthetic cert-hash regression only" },
    sessions.admin,
  );
  assert.equal(authorization.status, 200, JSON.stringify(authorization.body));
  const email = `citizen-${run}@certhash.synthetic.test`;
  const signup = await api("POST", "/auth/signup", {
    email,
    password,
    displayName: "Synthetic cert-hash citizen",
    tenantId: office.id,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Synthetic cert-hash citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Synthetic cert-hash address",
    syntheticReference: `REF-CERTHASH-${run}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  await login("citizen", email);
  citizen = sessions.citizen!;
  citizenId = (await api("GET", "/citizens", undefined, citizen)).body.items[0].id;
  const order = await api("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, sessions.finance);
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal((await api("POST", `/billing/orders/${order.body.id}/demo-settle`, {}, sessions.finance)).status, 200);
});
after(async () => {
  await closePdfBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await admin.end();
  await pool.end();
});

test("Fix 3: issuance stores the PDF SHA-256 and verify exposes + compares it", async () => {
  delete process.env.ISSUANCE_MODE;
  const created = await api("POST", "/applications", { citizenId, serviceNo: 45, payload: getDemoPayload(45) }, citizen);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id as string;
  assert.equal((await api("POST", `/applications/${id}/transition`, { action: "submit" }, citizen)).status, 200);
  const issued = await api("POST", `/applications/${id}/transition`, { action: "approve" }, approver);
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.state, "ISSUED");
  const cert = issued.body.certificate;
  assert.ok(cert?.id, "certificate issued");
  assert.match(cert.pdfSha256 ?? "", /^[a-f0-9]{64}$/, "issuance response carries the PDF hash");

  const row = (
    await admin.query("SELECT pdf, pdf_sha256 FROM certificates WHERE id=$1", [cert.id])
  ).rows[0];
  const expected = createHash("sha256").update(row.pdf).digest("hex");
  assert.equal(row.pdf_sha256, expected, "stored hash equals SHA-256 of the final PDF bytes");
  assert.equal(cert.pdfSha256, expected);

  const verified = await api("GET", `/verify/by-number/${cert.number}`);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  // Md, 2026-12-08: hashes are not published in the public verify response.
  assert.equal(verified.body.pdfSha256, undefined, "public verify does not publish the PDF hash");
  assert.equal(verified.body.pdfEnSha256, undefined, "public verify does not publish the English PDF hash");

  const good = await api("POST", "/public/verify-pdf", {
    number: cert.number,
    pdfBase64: Buffer.from(row.pdf).toString("base64"),
  });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.match, true, "the original PDF matches");
  assert.equal(good.body.storedSha256, undefined, "verify-pdf does not hand back stored hashes");

  const tampered = Buffer.from(row.pdf);
  tampered[tampered.length - 1] = tampered[tampered.length - 1] ^ 0xff;
  const bad = await api("POST", "/public/verify-pdf", {
    number: cert.number,
    pdfBase64: tampered.toString("base64"),
  });
  assert.equal(bad.status, 200, JSON.stringify(bad.body));
  assert.equal(bad.body.match, false, "a tampered copy must not match");

  // Backfill statement from migration 110 restores a missing hash.
  await admin.query("UPDATE certificates SET pdf_sha256=NULL WHERE id=$1", [cert.id]);
  await admin.query(
    "UPDATE certificates SET pdf_sha256 = encode(sha256(pdf), 'hex') WHERE pdf IS NOT NULL AND pdf_sha256 IS NULL",
  );
  const restored = (await admin.query("SELECT pdf_sha256 FROM certificates WHERE id=$1", [cert.id])).rows[0];
  assert.equal(restored.pdf_sha256, expected, "migration backfill recomputes the hash from stored bytes");
});
