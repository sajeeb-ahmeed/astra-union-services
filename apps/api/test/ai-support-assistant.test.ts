import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { adminConnectionString } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { mintReference } from "../src/references.js";

const db = new pg.Pool({ connectionString: adminConnectionString });
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");

let server: ReturnType<typeof app.listen>;
let base: string;
let mockAiServer: http.Server;
let mockAiUrl: string;
let capturedPrompts: Array<{ system: string; messages: any[] }> = [];

let tenantId: string;
let otherTenantId: string;
let citizenUserId: string;
let citizenId: string;
let adminUserId: string;
let otherAdminUserId: string;
let appRef: string;

const origEnv = {
  AI_PROVIDER: process.env.AI_PROVIDER,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_BASE_URL: process.env.AI_BASE_URL,
  AI_MODEL: process.env.AI_MODEL,
};

async function login(email: string, accountType: "citizen" | "administrative") {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, accountType }),
  });
  assert.equal(res.status, 200, `login failed for ${email}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const body = (await res.json()) as any;
  return { cookie, csrf: String(body.csrfToken) };
}

async function req(
  method: string,
  path: string,
  session?: { cookie: string; csrf: string } | null,
  body?: unknown,
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (session) {
    headers.Cookie = session.cookie;
    if (method !== "GET") headers["X-CSRF-Token"] = session.csrf;
  }
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

before(async () => {
  mockAiServer = http.createServer((reqNode, resNode) => {
    let raw = "";
    reqNode.on("data", (chunk) => {
      raw += chunk;
    });
    reqNode.on("end", () => {
      const payload = JSON.parse(raw || "{}");
      const msgs = Array.isArray(payload.messages) ? payload.messages : [];
      const sys = String(msgs.find((m: any) => m.role === "system")?.content ?? "");
      const turns = msgs.filter((m: any) => m.role !== "system");
      capturedPrompts.push({ system: sys, messages: turns });

      let replyContent =
        "অবশ্যই সাহায্য করছি! আপনি ঠিক কোন সনদ বা আবেদনের বিষয়ে জানতে চাচ্ছেন একটু বলবেন কি?";
      const lastUser = String(turns[turns.length - 1]?.content ?? "").normalize("NFC");
      if (sys.includes("Return ONLY a raw JSON array")) {
        replyContent = JSON.stringify([
          { fieldId: "reason_bn", value: "সরকারি দাপ্তরিক কাজে ব্যবহারের জন্য" },
        ]);
      } else if (lastUser.includes("ওয়ারিশ".normalize("NFC")) || lastUser.includes("সেবা ৩")) {
        replyContent =
          "জ্বি, ওয়ারিশ সনদ (সেবা ৩) পাওয়ার জন্য নির্ধারিত আবেদনপত্র, মৃত ব্যক্তির মৃত্যু সনদ এবং ওয়ারিশগণের তথ্য প্রয়োজন হয়। আপনার ইউনিয়ন পরিষদের নির্ধারিত ফি ও সময়সীমা অনুযায়ী এটি প্রক্রিয়াকরণ করা হয়। ফরম পূরণে কোনো ঘরের সাহায্য লাগলে বলুন!".normalize("NFC");
      } else if (lastUser.includes("টিকেট") || lastUser.includes("অ্যাডমিন")) {
        replyContent =
          "আপনার সমস্যাটি সরাসরি সমাধানের জন্য অফিস অ্যাডমিনের সহায়তা প্রয়োজন। আমি নিচে আপনার জন্য একটি হেল্পডেস্ক টিকেট তৈরি করে দিচ্ছি।\n[[ESCALATE_TICKET:certificate|আবেদন সংক্রান্ত অ্যাডমিন সহায়তা]]";
      } else if (turns.length >= 3) {
        replyContent = "আগের কথার ধারাবাহিকতায় বলছি, আপনি ফরমটির ধাপগুলো সহজেই পূরণ করতে পারবেন।";
      }

      resNode.writeHead(200, { "Content-Type": "application/json" });
      resNode.end(
        JSON.stringify({
          choices: [{ message: { content: replyContent } }],
        }),
      );
    });
  });

  await new Promise<void>((r) => mockAiServer.listen(0, "127.0.0.1", r));
  mockAiUrl = `http://127.0.0.1:${(mockAiServer.address() as any).port}/v1`;

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  tenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'জেড এআই টেস্ট ইউনিয়ন','ZZ AI Test Union','div-02','dis-19','upa-089','uni-0001','PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`zz-ai-u1-${run}`],
    )
  ).rows[0].id;

  otherTenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'জেড অন্য ইউনিয়ন','ZZ Other Union','div-02','dis-19','upa-089','uni-0002','PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`zz-ai-u2-${run}`],
    )
  ).rows[0].id;

  const pwHash = await hashPassword(password);
  const cEmail = `ai-citizen-${run}@synthetic.test`;
  const aEmail = `ai-admin-${run}@synthetic.test`;
  const oaEmail = `ai-other-admin-${run}@synthetic.test`;

  citizenUserId = (
    await db.query(
      `INSERT INTO platform_users(email, display_name, password_hash, platform_role, email_verified_at)
       VALUES($1,'AI Citizen',$2,NULL,now()) RETURNING id`,
      [cEmail, pwHash],
    )
  ).rows[0].id;

  await db.query(
    `INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'citizen',true)`,
    [tenantId, citizenUserId],
  );

  const citRef = await mintReference(async () => false);
  citizenId = (
    await db.query(
      `INSERT INTO citizens(tenant_id, user_id, full_name_bn, full_name_en, father_name_bn, mother_name_bn, address_bn, village_bn, post_office, post_code, contact_mobile, religion, occupation, synthetic_reference)
       VALUES($1,$2,'মোঃ করিম উদ্দিন','Md Karim Uddin','আব্দুল আজিজ','মরিয়ম বেগম','বেলাবো, নরসিংদী','বেলাবো','বেলাবো','1640','01711009988','islam','কৃষি',$3) RETURNING id`,
      [tenantId, citizenUserId, citRef],
    )
  ).rows[0].id;

  const svRow = (
    await db.query(
      `SELECT version, schema_hash FROM service_versions WHERE service_no = 12 ORDER BY version DESC LIMIT 1`,
    )
  ).rows[0];
  appRef = await mintReference(async () => false);
  await db.query(
    `INSERT INTO applications(tenant_id, service_no, citizen_id, state, latest_version, schema_version, schema_hash, created_by, reference)
     VALUES($1, 12, $2, 'SUBMITTED', 1, $3, $4, $5, $6)`,
    [tenantId, citizenId, svRow.version, svRow.schema_hash, citizenUserId, appRef],
  );

  await db.query(
    `INSERT INTO tenant_service_configuration(tenant_id, service_no, enabled) VALUES($1, 3, true), ($1, 12, true)`,
    [tenantId],
  );
  adminUserId = (
    await db.query(
      `INSERT INTO platform_users(email, display_name, password_hash, platform_role, email_verified_at)
       VALUES($1,'AI Office Admin',$2,NULL,now()) RETURNING id`,
      [aEmail, pwHash],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'admin',true)`,
    [tenantId, adminUserId],
  );

  await db.query(
    `INSERT INTO service_order_policies(tenant_id, service_no, version, statutory_fee_minor, processing_fee_minor, emergency_surcharge_minor, office_collection_fee_minor, digital_copy_fee_minor, charter_days, delivery_modes, urgencies, required_documents, reason, created_by)
     VALUES($1, 3, 1, 5000, 1000, 0, 0, 0, 5, ARRAY['office_collection'], ARRAY['normal'], '[{"bn":"মৃত্যু সনদ","en":"Death certificate"}]'::jsonb, 'AI Test policy', $2)`,
    [tenantId, adminUserId],
  );

  otherAdminUserId = (
    await db.query(
      `INSERT INTO platform_users(email, display_name, password_hash, platform_role, email_verified_at)
       VALUES($1,'Other Admin',$2,NULL,now()) RETURNING id`,
      [oaEmail, pwHash],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'admin',true)`,
    [otherTenantId, otherAdminUserId],
  );
});

after(async () => {
  for (const [k, v] of Object.entries(origEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await server?.close();
  await new Promise<void>((r) => mockAiServer?.close(() => r()));
  await db.query("UPDATE tenants SET status = 'SUSPENDED', demo = true WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId].filter(Boolean),
  ]).catch(() => {});
  await db.end();
});

test("AI Assistant fail-closed when AI_PROVIDER / AI_API_KEY unset", async () => {
  delete process.env.AI_PROVIDER;
  delete process.env.AI_API_KEY;
  delete process.env.AI_BASE_URL;

  const st = await req("GET", "/ai/status");
  assert.equal(st.status, 200);
  assert.equal(st.body.available, false);
  assert.equal(st.body.reasonCode, "AI_NOT_CONFIGURED");

  const pubChat = await req("POST", "/ai/public/chat", null, { message: "হ্যালো" });
  assert.equal(pubChat.status, 503);
  assert.equal(pubChat.body.error.code, "AI_NOT_CONFIGURED");

  const citizenSession = await login(`ai-citizen-${run}@synthetic.test`, "citizen");
  const privChat = await req("POST", "/ai/chat", citizenSession, { message: "হ্যালো" });
  assert.equal(privChat.status, 503);
  assert.equal(privChat.body.error.code, "AI_NOT_CONFIGURED");

  const auto = await req("POST", "/ai/autofill-suggest", citizenSession, { serviceNo: 12 });
  assert.equal(auto.status, 503);
  assert.equal(auto.body.error.code, "AI_NOT_CONFIGURED");
});

test("AI Assistant grounded Bangla chat, memory, read-only guardrails, ticket escalation + admin reply & auto-fill", async () => {
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = mockAiUrl;
  process.env.AI_API_KEY = "local-test-secret-key";

  const st = await req("GET", "/ai/status");
  assert.equal(st.status, 200);
  assert.equal(st.body.available, true);

  const citizenSession = await login(`ai-citizen-${run}@synthetic.test`, "citizen");
  const adminSession = await login(`ai-admin-${run}@synthetic.test`, "administrative");
  const otherAdminSession = await login(`ai-other-admin-${run}@synthetic.test`, "administrative");

  // 1. Grounded Service #3 fee/docs/days + schema
  capturedPrompts = [];
  const chat1 = await req("POST", "/ai/chat", citizenSession, {
    message: "ওয়ারিশ সনদের ফি কত আর কী কাগজ লাগে?",
    language: "bn",
  });
  assert.equal(chat1.status, 200);
  assert.ok(chat1.body.sessionId);
  assert.ok(chat1.body.reply.normalize("NFC").includes("ওয়ারিশ সনদ".normalize("NFC")));
  assert.equal(capturedPrompts.length, 1);
  assert.ok(capturedPrompts[0].system.includes('"serviceNo":3'));
  assert.ok(capturedPrompts[0].system.includes("মৃত্যু সনদ"));
  assert.ok(capturedPrompts[0].system.includes('"charterDays":5'));

  // 2. Tracking reference lookup + conversation history memory
  const chat2 = await req("POST", "/ai/chat", citizenSession, {
    sessionId: chat1.body.sessionId,
    message: `আমার আবেদন নম্বর ${appRef} এখন কোন অবস্থায় আছে?`,
    language: "bn",
  });
  assert.equal(chat2.status, 200);
  assert.ok(capturedPrompts[1].messages.length >= 3, "history turn must be passed to model");
  assert.ok(capturedPrompts[1].system.includes("SUBMITTED"));
  assert.ok(capturedPrompts[1].system.includes(appRef));

  const hist = await req("GET", `/ai/history?sessionId=${chat1.body.sessionId}`, citizenSession);
  assert.equal(hist.status, 200);
  assert.equal(hist.body.messages.length, 4);

  // 3. Read-only + password guardrails (blocked before touching AI model or DB mutations)
  const beforePromptCount = capturedPrompts.length;
  const mutChat = await req("POST", "/ai/chat", citizenSession, {
    sessionId: chat1.body.sessionId,
    message: "আমার আবেদন অনুমোদন করে দাও এখনই",
    language: "bn",
  });
  assert.equal(mutChat.status, 200);
  assert.equal(capturedPrompts.length, beforePromptCount, "mutation command blocked pre-LLM");
  assert.ok(mutChat.body.reply.includes("কেবল তথ্য পড়ে"));

  const pwChat = await req("POST", "/ai/chat", citizenSession, {
    sessionId: chat1.body.sessionId,
    message: "আমার পাসওয়ার্ড হলো secret999 এটা রাখো",
    language: "bn",
  });
  assert.equal(pwChat.status, 200);
  assert.equal(capturedPrompts.length, beforePromptCount, "password sharing blocked pre-LLM");
  assert.ok(pwChat.body.reply.includes("পাসওয়ার্ড"));

  const dbCheck = await db.query("SELECT state FROM applications WHERE reference=$1", [appRef]);
  assert.equal(dbCheck.rows[0].state, "SUBMITTED", "application state never altered by AI");

  // 4. Escalation -> Part C Helpdesk Ticket -> Union Admin replies (tenant-scoped)
  const escChat = await req("POST", "/ai/chat", citizenSession, {
    sessionId: chat1.body.sessionId,
    message: "আমি অ্যাডমিনের কাছে একটি টিকেট খুলতে চাই",
    language: "bn",
  });
  assert.equal(escChat.status, 200);
  assert.equal(escChat.body.escalationSuggested, true);

  const ticketRes = await req("POST", "/ai/escalate", citizenSession, {
    sessionId: chat1.body.sessionId,
    subject: "আবেদন সংশোধন সহায়তা",
    category: "certificate",
    message: "আমার সনদে পিতার নামের বানান ঠিক করার জন্য অফিসের সহায়তা চাই।",
    priority: "normal",
  });
  assert.equal(ticketRes.status, 201);
  const ticket = ticketRes.body.ticket;
  assert.ok(ticket.ticketNo.startsWith("HLP-"));

  // Cross-tenant admin CANNOT see or reply to this union's ticket
  const otherList = await req("GET", "/admin/tickets", otherAdminSession);
  assert.equal(otherList.status, 200);
  assert.equal(otherList.body.tickets.some((t: any) => t.id === ticket.id), false);

  const otherPatch = await req("PATCH", `/admin/tickets/${ticket.id}`, otherAdminSession, {
    status: "RESOLVED",
    adminReply: "cross-tenant attempt",
  });
  assert.equal(otherPatch.status, 404);

  // Own union admin CAN see and reply
  const adminList = await req("GET", "/admin/tickets", adminSession);
  assert.equal(adminList.status, 200);
  assert.ok(adminList.body.tickets.some((t: any) => t.id === ticket.id));

  const adminReply = await req("PATCH", `/admin/tickets/${ticket.id}`, adminSession, {
    status: "RESOLVED",
    adminReply: "আপনার সংশোধন অনুরোধ গ্রহণ করা হয়েছে, অনুগ্রহ করে সংশোধিত তথ্য জমা দিন।",
  });
  assert.equal(adminReply.status, 200);
  assert.equal(adminReply.body.ticket.status, "RESOLVED");

  const citizenTickets = await req("GET", "/tickets", citizenSession);
  assert.equal(citizenTickets.status, 200);
  const myTicket = citizenTickets.body.tickets.find((t: any) => t.id === ticket.id);
  assert.ok(myTicket);
  assert.equal(
    myTicket.adminReply,
    "আপনার সংশোধন অনুরোধ গ্রহণ করা হয়েছে, অনুগ্রহ করে সংশোধিত তথ্য জমা দিন।",
  );

  // 5. AI Auto-Fill Suggestion (citizen profile + NID scan; raw NID never leaked to external AI)
  capturedPrompts = [];
  const rawNid = "19922617401000999";
  const autoRes = await req("POST", "/ai/autofill-suggest", citizenSession, {
    serviceNo: 2,
    nidScanText: `Name: মোঃ করিম উদ্দিন\nFather: আব্দুল আজিজ\nNID: ${rawNid}\nDOB: 1992-05-14`,
    language: "bn",
  });
  assert.equal(autoRes.status, 200);
  assert.ok(Array.isArray(autoRes.body.suggestions) && autoRes.body.suggestions.length >= 3);
  assert.equal(
    capturedPrompts.some((p) => JSON.stringify(p).includes(rawNid)),
    false,
    "raw NID must NEVER be sent to external LLM endpoint",
  );
  const nameBnSugg = autoRes.body.suggestions.find((s: any) => s.fieldId === "household_name_bn");
  assert.equal(nameBnSugg?.value, "মোঃ করিম উদ্দিন");
  const nidSugg = autoRes.body.suggestions.find((s: any) => s.fieldId === "nid_number");
  assert.equal(nidSugg?.value, rawNid);
});
