import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/app.js";
import { pool } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";

process.env.NODE_ENV = "test";
let server: ReturnType<typeof app.listen>, base: string;
type Session = { cookie: string; csrf: string };
const sessions: Record<string, Session> = {};

async function req(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}

async function login(name: string, email: string) {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "Demo-Phase1!" }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  sessions[name] = {
    cookie: r.headers.get("set-cookie")!.split(";")[0],
    csrf: json.csrfToken,
  };
}

before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  await login("citizen", "citizen@alpha.local.test");
  await login("betaCitizen", "citizen@beta.local.test");
});

after(async () => {
  server.close();
  await closePdfBrowser();
  await pool.end();
});

test("Prottoyon citizen profile API: Tab 1/2 extended fields, Tab 3 change request, Tab 4 educations CRUD, Tab 5 work CRUD & isolation", async () => {
  const meCitizens = await req("GET", "/citizens", undefined, sessions.citizen);
  assert.equal(meCitizens.status, 200);
  const citizenId = meCitizens.body.items[0].id as string;

  // Tab 1 & Tab 2 extended fields on /profile
  const savedProfile = await req(
    "PATCH",
    "/profile",
    {
      displayName: "Karim Uddin",
      birthPlaceBn: "সাভার, ঢাকা",
      birthPlaceEn: "Savar, Dhaka",
      religion: "islam",
      weightKg: 68.5,
      heightCm: 171,
      contactEmail: "karim@example.test",
      presentAddressType: "MUNICIPALITY",
      presentPostOffice: "সাভার",
      presentPostCode: "1340",
      presentOwnershipType: "owner",
    },
    sessions.citizen,
  );
  assert.equal(savedProfile.status, 200, JSON.stringify(savedProfile.body));
  assert.equal(savedProfile.body.religion, "islam");
  assert.equal(savedProfile.body.presentAddressType, "MUNICIPALITY");
  assert.equal(savedProfile.body.presentOwnershipType, "owner");

  const loaded = await req("GET", "/profile", undefined, sessions.citizen);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.birthPlaceBn, "সাভার, ঢাকা");
  assert.equal(loaded.body.weightKg, 68.5);
  assert.equal(loaded.body.presentPostCode, "1340");

  // Revert extended profile columns cleanly
  await req(
    "PATCH",
    "/profile",
    {
      displayName: "alpha citizen",
      birthPlaceBn: null,
      birthPlaceEn: null,
      religion: null,
      weightKg: null,
      heightCm: null,
      contactEmail: null,
      presentAddressType: "UNION",
      presentPostOffice: null,
      presentPostCode: null,
      presentOwnershipType: null,
    },
    sessions.citizen,
  );

  // Tab 4 Education CRUD + pagination
  const eduCreated = await req(
    "POST",
    `/citizens/${citizenId}/educations`,
    {
      examName: "SSC",
      boardUniversity: "Dhaka",
      passingYear: "2011",
      regNo: "880011",
      rollNo: "100200",
      result: "GPA 5.00",
    },
    sessions.citizen,
  );
  assert.equal(eduCreated.status, 201, JSON.stringify(eduCreated.body));
  const eduId = eduCreated.body.id as string;

  const eduList = await req(
    "GET",
    `/citizens/${citizenId}/educations?page=1&pageSize=10`,
    undefined,
    sessions.citizen,
  );
  assert.equal(eduList.status, 200);
  assert.ok(eduList.body.items.some((r: any) => r.id === eduId && r.examName === "SSC"));

  // Cross-tenant citizen cannot read/modify Alpha citizen educations
  const forbiddenEdu = await req(
    "GET",
    `/citizens/${citizenId}/educations`,
    undefined,
    sessions.betaCitizen,
  );
  assert.equal(forbiddenEdu.status, 404);

  const eduUpdated = await req(
    "PATCH",
    `/citizens/${citizenId}/educations/${eduId}`,
    {
      examName: "HSC",
      boardUniversity: "Dhaka",
      passingYear: "2013",
      regNo: "880012",
      rollNo: "200300",
      result: "GPA 4.80",
    },
    sessions.citizen,
  );
  assert.equal(eduUpdated.status, 200);
  assert.equal(eduUpdated.body.examName, "HSC");

  const eduDeleted = await req(
    "DELETE",
    `/citizens/${citizenId}/educations/${eduId}`,
    undefined,
    sessions.citizen,
  );
  assert.equal(eduDeleted.status, 200);

  // Tab 5 Work History CRUD
  const workCreated = await req(
    "POST",
    `/citizens/${citizenId}/work-history`,
    {
      organizationName: "Sobuj Bangla Textile",
      designation: "Accountant",
      joiningDate: "2019-03-15",
      jobStatus: "Active",
    },
    sessions.citizen,
  );
  assert.equal(workCreated.status, 201, JSON.stringify(workCreated.body));
  const workId = workCreated.body.id as string;

  const workList = await req(
    "GET",
    `/citizens/${citizenId}/work-history?page=1&pageSize=10`,
    undefined,
    sessions.citizen,
  );
  assert.equal(workList.status, 200);
  assert.ok(workList.body.items.some((r: any) => r.id === workId));

  const workDeleted = await req(
    "DELETE",
    `/citizens/${citizenId}/work-history/${workId}`,
    undefined,
    sessions.citizen,
  );
  assert.equal(workDeleted.status, 200);

  // Tab 3 Permanent address change request
  const permReq = await req(
    "POST",
    `/citizens/${citizenId}/permanent-address-requests`,
    {
      thana: "Savar",
      postOffice: "Savar",
      addressBn: "নতুন স্থায়ী ঠিকানা, সাভার",
    },
    sessions.citizen,
  );
  assert.equal(permReq.status, 201, JSON.stringify(permReq.body));
  assert.equal(permReq.body.status, "PENDING");
  const permList = await req(
    "GET",
    `/citizens/${citizenId}/permanent-address-requests?page=1&pageSize=5`,
    undefined,
    sessions.citizen,
  );
  assert.equal(permList.status, 200);
  assert.ok(permList.body.items.some((r: any) => r.id === permReq.body.id));
});
