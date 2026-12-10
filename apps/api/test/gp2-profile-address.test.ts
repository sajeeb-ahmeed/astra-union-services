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
  await login("staff", "staff@alpha.local.test");
});

after(async () => {
  server.close();
  await closePdfBrowser();
  await pool.end();
});

test("G-P2: citizen saves and clears village, post office and post code on /profile and /citizens reflects them", async () => {
  const saved = await req(
    "PATCH",
    "/profile",
    {
      displayName: "Alpha Citizen",
      villageBn: "বেলাব পূর্বপাড়া",
      villageEn: "Belabo Purbapara",
      postOffice: "বেলাব",
      postCode: "1640",
    },
    sessions.citizen,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.villageBn, "বেলাব পূর্বপাড়া");
  assert.equal(saved.body.villageEn, "Belabo Purbapara");
  assert.equal(saved.body.postOffice, "বেলাব");
  assert.equal(saved.body.postCode, "1640");

  const loadedProfile = await req("GET", "/profile", undefined, sessions.citizen);
  assert.equal(loadedProfile.status, 200);
  assert.equal(loadedProfile.body.villageBn, "বেলাব পূর্বপাড়া");
  assert.equal(loadedProfile.body.postOffice, "বেলাব");
  assert.equal(loadedProfile.body.postCode, "1640");

  const citizensList = await req("GET", "/citizens", undefined, sessions.citizen);
  assert.equal(citizensList.status, 200);
  const self = citizensList.body.items[0];
  assert.equal(self.villageBn, "বেলাব পূর্বপাড়া");
  assert.equal(self.villageEn, "Belabo Purbapara");
  assert.equal(self.postOffice, "বেলাব");
  assert.equal(self.postCode, "1640");

  // Clearing optional fields sets them back to null.
  const cleared = await req(
    "PATCH",
    "/profile",
    {
      displayName: "Alpha Citizen",
      villageBn: null,
      villageEn: null,
      postOffice: null,
      postCode: null,
    },
    sessions.citizen,
  );
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.villageBn, null);
  assert.equal(cleared.body.villageEn, null);
  assert.equal(cleared.body.postOffice, null);
  assert.equal(cleared.body.postCode, null);
});

test("G-P2: non-citizen account is refused citizen address parts on /profile", async () => {
  const denied = await req(
    "PATCH",
    "/profile",
    { displayName: "Alpha Staff", villageBn: "বেলাব" },
    sessions.staff,
  );
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error?.code, "CITIZEN_PROFILE_UNAVAILABLE");
});

test("r36: road/holding/thana/house + present variants round-trip on /profile and /citizens", async () => {
  const saved = await req(
    "PATCH",
    "/profile",
    {
      displayName: "Alpha Citizen",
      roadBn: "মসজিদ রোড", roadEn: "Mosque Road",
      holdingBn: "৪২", holdingEn: "42", thana: "বেলাবো",
      houseName: "করিম বাড়ি", houseKnownAs: "মেম্বার বাড়ি",
      presentVillageBn: "বর্তমান গ্রাম", presentVillageEn: "Present Village",
      presentRoadBn: "বর্তমান রোড", presentRoadEn: "Present Road",
      presentHoldingBn: "৭", presentHoldingEn: "7", presentThana: "নরসিংদী সদর",
    },
    sessions.citizen,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.roadBn, "মসজিদ রোড");
  assert.equal(saved.body.holdingEn, "42");
  assert.equal(saved.body.thana, "বেলাবো");
  assert.equal(saved.body.houseName, "করিম বাড়ি");
  assert.equal(saved.body.presentVillageBn, "বর্তমান গ্রাম");
  assert.equal(saved.body.presentThana, "নরসিংদী সদর");
  const self = (await req("GET", "/citizens", undefined, sessions.citizen)).body.items[0];
  assert.equal(self.roadEn, "Mosque Road");
  assert.equal(self.presentHoldingBn, "৭");
  assert.equal(self.houseKnownAs, "মেম্বার বাড়ি");
});
