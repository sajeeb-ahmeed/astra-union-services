import { choose, t, tx, useLanguage } from "./i18n.js";
import { randomUUID } from "./uuid.js";
import serviceCatalog from "./service-catalog.js";
import { formatDateTime } from "./ui/fmt.js";
import { EmptyState, applicationStatusMeta, ledgerKindMeta } from "./ui/kit.js";
import React, { useEffect, useState } from "react";
import { api, items } from "./api.js";
import {
  readCitizenDetails,
  type CitizenDetailsDraft,
} from "./CitizenDetailsFields.js";
import { OfficeIdentitySettings } from "./OfficeIdentity.js";
import { AsyncPanel, lazyWithRetry } from "./AsyncPanel.js";

const CitizenProttoyonProfile = lazyWithRetry(
  () => import("./CitizenProttoyonProfile.js"),
  (m) => m.CitizenProttoyonProfile,
);
const HelpdeskPanel = lazyWithRetry(
  () => import("./PartCImprovements.js"),
  (m) => m.HelpdeskPanel,
);

function Field({
  label,
  name,
  value,
  onChange,
  type = "text",
  required = false,
  maxLength = 150,
  minLength,
  disabled = false,
  hint,
  error,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  maxLength?: number;
  minLength?: number;
  disabled?: boolean;
  hint?: string;
  error?: string;
}) {
  return (
    <label htmlFor={name}>
      {tx(label)}
      <input
        id={name}
        name={name}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        maxLength={maxLength}
        minLength={minLength}
        disabled={disabled}
        aria-describedby={hint ? `${name}-hint` : undefined}
      />
      {hint && (
        <span className="hint" id={`${name}-hint`}>
          {tx(hint)}
        </span>
      )}
      {error && (
        <span className="error" role="alert">
          {tx(error)}
        </span>
      )}
    </label>
  );
}
export function AdditionalWorkspace({
  page,
  session,
  onOpenApplication,
  onNavigate,
  onChanged,
}: {
  page: string;
  session: any;
  /** REFINEMENT-02 P2-4: notification rows open their application. */
  onOpenApplication?: (applicationId: string) => void;
  onNavigate?: (page: string) => void;
  onChanged?: () => void;
}) {
  // FULL-UIUX-01: dates render through the shared locale formatter —
  // never the browser's own locale string.
  const [uiLanguage] = useLanguage();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [ownCitizen, setOwnCitizen] = useState<any>(null);
  const [profile, setProfile] = useState<any>({
    displayName: "",
    nameBn: "",
    phone: "",
    address: "",
    citizenNameEn: "",
    dateOfBirth: "",
    permanentAddressBn: "",
    permanentAddressEn: "",
    villageBn: "",
    villageEn: "",
    postOffice: "",
    postCode: "",
    roadBn: "",
    roadEn: "",
    holdingBn: "",
    holdingEn: "",
    thana: "",
    houseName: "",
    houseKnownAs: "",
    presentVillageBn: "",
    presentVillageEn: "",
    presentRoadBn: "",
    presentRoadEn: "",
    presentHoldingBn: "",
    presentHoldingEn: "",
    presentThana: "",
  });
  // Citizen dashboard + profile (2026-11-26): the citizen profile page is
  // ONE form over two existing endpoints. `details` is the typed draft for
  // PATCH /citizens/:id/details; `profileErrors` carries per-field errors
  // from either endpoint; `revealed` is the audited full-number view.
  const [details, setDetails] = useState<CitizenDetailsDraft | null>(null);
  useEffect(() => {
    if (ownCitizen) {
      setDetails(readCitizenDetails(ownCitizen));
    }
  }, [ownCitizen?.id]);
  const [citizens, setCitizens] = useState<any[]>([]),
    [requests, setRequests] = useState<any[]>([]),
    [citizenId, setCitizenId] = useState("");
  const [citizenSearch, setCitizenSearch] = useState("");
  const [kind, setKind] = useState("biodata"),
    [language, setLanguage] = useState("bilingual"),
    [requestKey, setRequestKey] = useState(randomUUID());
  const [printPage, setPrintPage] = useState(1),
    [printTotal, setPrintTotal] = useState(0);
  // Phase 6c: find copies by name, reference or mobile within a date range.
  const [printSearch, setPrintSearch] = useState(""),
    [printFrom, setPrintFrom] = useState(""),
    [printTo, setPrintTo] = useState("");
  const [holding, setHolding] = useState({
    number: "",
    ownerBn: "",
    ownerEn: "",
    addressBn: "",
    addressEn: "",
    annualValueMinor: "0",
  });
  const [witness, setWitness] = useState({
    deceasedNameBn: "",
    deceasedNameEn: "",
    witnessNameBn: "",
    witnessNameEn: "",
    statement: "",
  });
  const [notifications, setNotifications] = useState<any[]>([]),
    [feedback, setFeedback] = useState<any[]>([]),
    [feedbackStatus, setFeedbackStatus] = useState("");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [report, setReport] = useState<any>(null),
    [reportQuery, setReportQuery] = useState("");
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const filterQuery = () =>
    `?${new URLSearchParams({ page: String(printPage), kind, ...(printSearch.trim() ? { q: printSearch.trim() } : {}), ...(printFrom ? { from: printFrom } : {}), ...(printTo ? { to: printTo } : {}) })}`;
  async function loadPrints() {
    const r = await api(`/print-requests${filterQuery()}`);
    setRequests(items(r));
    setPrintTotal(r.total);
  }
  useEffect(() => {
    void run(async () => {
      if (page === "profile") {
        // QAFIX-01 (§4 item 13): the profile and citizen reads run in
        // parallel — they used to be sequential awaits, so the page's
        // spinner lasted the sum of both round trips.
        const [loaded, citizensResult] = await Promise.all([
          api("/profile"),
          session.user.role === "citizen"
            ? api("/citizens")
            : Promise.resolve(null),
        ]);
        // QAFIX-01: for a citizen, the Bangla name field shows the citizen
        // record's name — the one completeness and certificates read.
        if (session.user.role === "citizen" && loaded.citizenNameBn)
          loaded.nameBn = loaded.citizenNameBn;
        setProfile(loaded);
        // Phase 3a: a citizen also keeps their own personal and identity details.
        if (session.user.role === "citizen")
          setOwnCitizen(items(citizensResult)[0] ?? null);
      }
      if (page === "prints") {
        const c = items(await api("/citizens"));
        setCitizens(c);
        setCitizenId((v) => v || c[0]?.id || "");
        await loadPrints();
      }
      if (page === "notifications")
        setNotifications(items(await api("/notifications")));
      if (page === "support")
        setFeedback(
          items(
            await api(
              `/owner/feedback${feedbackStatus ? "?status=" + feedbackStatus : ""}`,
            ),
          ),
        );
      if (page === "reports") setReport(await api("/reports"));
    });
  }, [page, kind, printPage, feedbackStatus]);
  const setHoldingField = (name: string, v: string) => {
    setHolding({ ...holding, [name]: v });
    setRequestKey(randomUUID());
  };
  const setWitnessField = (name: string, v: string) => {
    setWitness({ ...witness, [name]: v });
    setRequestKey(randomUUID());
  };
  return (
    <div className="workspace-additional">
      {tx(
        error && (
          <div className="notice error" role="alert">
            {tx(error)}
          </div>
        ),
      )}
      {tx(
        message && (
          <div className="notice success" role="status">
            {tx(message)}
          </div>
        ),
      )}
      {tx(
        page === "profile" && (
          <>
            {session.user.role === "citizen" ? (
              ownCitizen && details ? (
                <AsyncPanel>
                  <CitizenProttoyonProfile
                    session={session}
                    profile={profile}
                    ownCitizen={ownCitizen}
                    details={details}
                    onProfileSaved={setProfile}
                    onCitizenSaved={(updated) => {
                      setOwnCitizen(updated);
                      setDetails(readCitizenDetails(updated));
                      onChanged?.();
                    }}
                    onOpenPermanentChange={() =>
                      onNavigate?.("permanent-address-edit")
                    }
                  />
                </AsyncPanel>
              ) : error ? (
                <section className="panel">
                  <p className="error" role="alert">
                    {error}{" "}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        void run(async () => {
                          const [loaded, citizensResult] = await Promise.all([
                            api("/profile"),
                            session.user.role === "citizen"
                              ? api("/citizens")
                              : Promise.resolve(null),
                          ]);
                          if (session.user.role === "citizen" && loaded.citizenNameBn)
                            loaded.nameBn = loaded.citizenNameBn;
                          setProfile(loaded);
                          if (session.user.role === "citizen")
                            setOwnCitizen(items(citizensResult)[0] ?? null);
                        })
                      }
                    >
                      {t("আবার চেষ্টা করুন / Try again")}
                    </button>
                  </p>
                </section>
              ) : (
                <section className="panel">
                  <p className="hint" role="status">
                    {t("Loading…")}
                  </p>
                </section>
              )
            ) : (
              <section className="panel">
                <span className="eyebrow">{t("MY ACCOUNT")}</span>
                <h2>{t("আমার প্রোফাইল / My profile")}</h2>
                <p>
                  {session.user.email}
                  {t(" · ")}
                  {tx(session.user.role)}
                </p>
                <section className="panel" data-testid="profile-identity">
                  <h3>{t("সংরক্ষিত পরিচয় / Stored identity")}</h3>
                  <dl>
                    <dt>{t("Account display name")}</dt>
                    <dd>
                      {profile.displayName?.trim() ? (
                        profile.displayName
                      ) : (
                        <em>{t("Not provided / দেওয়া নেই")}</em>
                      )}
                    </dd>
                    <dt>{t("নাম (বাংলা)")}</dt>
                    <dd>
                      {profile.nameBn?.trim() ? (
                        profile.nameBn
                      ) : (
                        <em>{t("Not provided / দেওয়া নেই")}</em>
                      )}
                    </dd>
                    <dt>{t("Email")}</dt>
                    <dd>{session.user.email}</dd>
                    <dt>{t("Role / ভূমিকা")}</dt>
                    <dd>{tx(session.user.role)}</dd>
                    <dt>{t("Office / অফিস")}</dt>
                    <dd>
                      {session.tenant
                        ? uiLanguage === "bn"
                          ? (session.tenant.nameBn ?? session.tenant.name_bn ?? "")
                          : (session.tenant.nameEn ?? session.tenant.name_en ?? "")
                        : "—"}
                    </dd>
                    <dt>{t("Mobile / মোবাইল")}</dt>
                    <dd>
                      {profile.phone?.trim() ? (
                        profile.phone
                      ) : (
                        <em>{t("Not provided / দেওয়া নেই")}</em>
                      )}
                    </dd>
                    <dt>{t("Address / ঠিকানা")}</dt>
                    <dd>
                      {profile.address?.trim() ? (
                        profile.address
                      ) : (
                        <em>{t("Not provided / দেওয়া নেই")}</em>
                      )}
                    </dd>
                  </dl>
                  <p className="hint">
                    {t(
                      "নাম, মোবাইল বা ঠিকানা যোগ করতে নিচের ফর্মটি ব্যবহার করুন। / Use the form below to add a name, mobile number or address.",
                    )}
                  </p>
                </section>
                {session.user.role === "approver" && (
                  <section className="panel" data-testid="approval-authority">
                    <h3>{t("অনুমোদনের ক্ষমতা / Approval authority")}</h3>
                    {profile.approvalAuthorizations?.length ? (
                      <>
                        <p>
                          {choose({
                            bn: `এই অ্যাকাউন্ট ${profile.approvalAuthorizations.length}টি সেবার আবেদন অনুমোদন করতে পারে।`,
                            en: `This account may approve applications for ${profile.approvalAuthorizations.length} services.`,
                          })}
                        </p>
                        <ul>
                          {profile.approvalAuthorizations.map((a: any) => {
                            const svc = (
                              serviceCatalog as readonly {
                                service_no: number;
                                name_bn: string;
                                name_en: string;
                              }[]
                            ).find(
                              (s) => s.service_no === Number(a.serviceNo),
                            );
                            return (
                              <li key={a.serviceNo}>
                                {svc
                                  ? choose({ bn: svc.name_bn, en: svc.name_en })
                                  : choose({
                                      bn: `সেবা ${a.serviceNo}`,
                                      en: `Service ${a.serviceNo}`,
                                    })}
                                {a.authorityNote ? ` — ${a.authorityNote}` : ""}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    ) : (
                      <>
                        <p>
                          {t(
                            "কোনো সেবার আবেদন অনুমোদনের ক্ষমতা এই অ্যাকাউন্টকে দেওয়া হয়নি। / No approval authority has been given to this account.",
                          )}
                        </p>
                        <p className="hint">
                          {t(
                            "ক্ষমতা যোগ করতে অফিস প্রশাসককে বলুন। / Ask the office admin to add the authority.",
                          )}
                        </p>
                      </>
                    )}
                  </section>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      const saved = await api("/profile", "PATCH", {
                        displayName: profile.displayName,
                        nameBn: profile.nameBn,
                        phone: profile.phone,
                        address: profile.address,
                      });
                      setProfile(saved);
                      setMessage("Profile saved / প্রোফাইল সংরক্ষিত হয়েছে");
                    });
                  }}
                >
                  <div className="form-grid">
                    <Field
                      label={t("Display name")}
                      name="profile-name"
                      value={profile.displayName}
                      onChange={(v) => setProfile({ ...profile, displayName: v })}
                      required
                      maxLength={120}
                    />
                    <Field
                      label={t("নাম (বাংলা)")}
                      name="profile-bn"
                      value={profile.nameBn}
                      onChange={(v) => setProfile({ ...profile, nameBn: v })}
                      maxLength={120}
                    />
                    <Field
                      label={t("Mobile (optional, 11 digits)")}
                      name="profile-phone"
                      value={profile.phone}
                      onChange={(v) => setProfile({ ...profile, phone: v })}
                      type="tel"
                      maxLength={11}
                    />
                    <Field
                      label={t("Address")}
                      name="profile-address"
                      value={profile.address}
                      onChange={(v) => setProfile({ ...profile, address: v })}
                      maxLength={1000}
                    />
                  </div>
                  <button disabled={busy}>{t("Save profile")}</button>
                </form>
              </section>
            )}
            {/* PROFILE-DYNAMIC: the chairman (and the office admin) manage the
                office identity — UP name, logo, seal, signature — from their
                own profile page, not only from the admin workspace. */}
            {(session.user.role === "approver" ||
              session.user.role === "admin") && <OfficeIdentitySettings />}
          </>
        ),
      )}
      {tx(
        page === "prints" && (
          <>
            <section className="panel">
              <span className="eyebrow">{t("PRIVATE DOCUMENT COPIES")}</span>
              <h2>{t("তথ্য প্রিন্ট / Print requests")}</h2>
              <p>
                {t(
                  "Generate a private copy from saved citizen details. Holding values and witness statements are supplied by the applicant.",
                )}
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const body: any = { kind, citizenId, language, requestKey };
                    if (kind === "holding")
                      body.holding = {
                        ...holding,
                        annualValueMinor: Number(holding.annualValueMinor),
                      };
                    if (kind === "witness") body.witness = witness;
                    const saved = await api("/print-requests", "POST", body);
                    setMessage(`Copy ready: ${saved.id}`);
                    await loadPrints();
                  });
                }}
              >
                <div className="actions">
                  <Field
                    label={t("Find applicant by name or reference")}
                    name="print-applicant-search"
                    value={citizenSearch}
                    onChange={setCitizenSearch}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const c = items(
                          await api(
                            `/citizens?q=${encodeURIComponent(citizenSearch)}`,
                          ),
                        );
                        setCitizens(c);
                        setCitizenId(c[0]?.id || "");
                        setRequestKey(randomUUID());
                      })
                    }
                  >
                    {t("Find applicant")}
                  </button>
                </div>
                <div className="form-grid">
                  <label htmlFor="print-kind">
                    {t("Copy type")}
                    <select
                      id="print-kind"
                      aria-label={t("Copy type")}
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value);
                        setPrintPage(1);
                        setRequestKey(randomUUID());
                      }}
                    >
                      <option value="biodata">
                        {t("জীবনবৃত্তান্ত / Biodata")}
                      </option>
                      <option value="holding">
                        {t("হোল্ডিং তথ্য / Holding information")}
                      </option>
                      <option value="witness">
                        {t("সাক্ষীর বক্তব্য / Witness statement")}
                      </option>
                    </select>
                  </label>
                  <label htmlFor="print-citizen">
                    {t("Applicant")}
                    <select
                      id="print-citizen"
                      aria-label={t("Applicant")}
                      value={citizenId}
                      onChange={(e) => {
                        setCitizenId(e.target.value);
                        setRequestKey(randomUUID());
                      }}
                      required
                    >
                      <option value="">{t("Select citizen")}</option>
                      {tx(
                        citizens.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nameBn}
                            {t(" · ")}
                            {c.syntheticReference}
                          </option>
                        )),
                      )}
                    </select>
                  </label>
                  <label htmlFor="print-language">
                    {t("Language")}
                    <select
                      id="print-language"
                      aria-label={t("Language")}
                      value={language}
                      onChange={(e) => {
                        setLanguage(e.target.value);
                        setRequestKey(randomUUID());
                      }}
                    >
                      <option value="bilingual">{t("বাংলা ও English")}</option>
                      <option value="bn">{t("বাংলা")}</option>
                      <option value="en">{t("English")}</option>
                    </select>
                  </label>
                </div>
                {tx(
                  kind === "holding" && (
                    <fieldset>
                      <legend>{t("Holding details")}</legend>
                      <div className="form-grid">
                        {tx(
                          Object.entries({
                            number: "Holding number",
                            ownerBn: "মালিকের নাম (বাংলা)",
                            ownerEn: "Owner name (English)",
                            addressBn: "হোল্ডিং ঠিকানা (বাংলা)",
                            addressEn: "Holding address (English)",
                            annualValueMinor:
                              "Declared annual value (paisa, 100 = BDT 1)",
                          }).map(([k, label]) => (
                            <Field
                              key={k}
                              name={`holding-${k}`}
                              label={t(label)}
                              value={(holding as any)[k]}
                              onChange={(v) => setHoldingField(k, v)}
                              type={
                                k === "annualValueMinor" ? "number" : "text"
                              }
                              required
                              maxLength={
                                k === "number"
                                  ? 80
                                  : k.startsWith("address")
                                    ? 1000
                                    : 150
                              }
                              minLength={k === "number" ? undefined : 2}
                            />
                          )),
                        )}
                      </div>
                    </fieldset>
                  ),
                )}
                {tx(
                  kind === "witness" && (
                    <fieldset>
                      <legend>
                        {t("Witness statement / সাক্ষীর বক্তব্য")}
                      </legend>
                      <div className="form-grid">
                        {tx(
                          Object.entries({
                            deceasedNameBn: "মৃত ব্যক্তির নাম (বাংলা)",
                            deceasedNameEn: "Deceased name (English)",
                            witnessNameBn: "সাক্ষীর নাম (বাংলা)",
                            witnessNameEn: "Witness name (English)",
                          }).map(([k, label]) => (
                            <Field
                              key={k}
                              name={`witness-${k}`}
                              label={t(label)}
                              value={(witness as any)[k]}
                              onChange={(v) => setWitnessField(k, v)}
                              required
                            />
                          )),
                        )}
                      </div>
                      <label htmlFor="witness-statement">
                        {t("Statement (minimum 10 characters)")}
                        <textarea
                          id="witness-statement"
                          value={witness.statement}
                          onChange={(e) =>
                            setWitnessField("statement", e.target.value)
                          }
                          required
                          minLength={10}
                          maxLength={2000}
                        />
                      </label>
                    </fieldset>
                  ),
                )}
                <button disabled={busy || !citizenId}>
                  {tx(busy ? "Generating…" : "Generate private PDF")}
                </button>
              </form>
            </section>
            <section className="panel">
              <h2>{t("Request history")}</h2>
              <form
                className="form-grid print-filters"
                onSubmit={(e) => {
                  e.preventDefault();
                  setPrintPage(1);
                  void run(loadPrints);
                }}
              >
                <label htmlFor="print-search">
                  {t("নাম, রেফারেন্স বা মোবাইল / Name, reference or mobile")}
                  <input id="print-search" value={printSearch} onChange={(e) => setPrintSearch(e.target.value)} maxLength={100} />
                </label>
                <label htmlFor="print-from">
                  {t("যে তারিখ থেকে / From date")}
                  <input id="print-from" type="date" value={printFrom} max={printTo || undefined} onChange={(e) => setPrintFrom(e.target.value)} />
                </label>
                <label htmlFor="print-to">
                  {t("যে তারিখ পর্যন্ত / To date")}
                  <input id="print-to" type="date" value={printTo} min={printFrom || undefined} onChange={(e) => setPrintTo(e.target.value)} />
                </label>
                <button className="secondary" disabled={busy}>{t("খুঁজুন / Search")}</button>
              </form>
              {tx(
                requests.length === 0 ? (
                  <EmptyState title={choose({ bn: "এই ধরনের কোনো কপি এখনো তৈরি হয়নি।", en: "No copies of this type yet." })} hint={choose({ bn: "নাগরিক বেছে নিয়ে উপরে কপি তৈরি করুন।", en: "Choose a citizen above to generate a copy." })} />
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t("Type")}</th>
                          <th>{t("নাগরিক / Citizen")}</th>
                          <th>{t("Language")}</th>
                          <th>{t("Created")}</th>
                          <th>{t("Document")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tx(
                          requests.map((r) => (
                            <tr key={r.id}>
                              <td>{choose(
                                r.kind === "biodata"
                                  ? { bn: "জীবনবৃত্তান্ত", en: "Biodata" }
                                  : r.kind === "holding"
                                    ? { bn: "হোল্ডিং তথ্য", en: "Holding information" }
                                    : r.kind === "witness"
                                      ? { bn: "সাক্ষীর বক্তব্য", en: "Witness statement" }
                                      : { bn: "নথি", en: "Document" },
                              )}</td>
                              <td>{r.citizenNameBn ? `${r.citizenNameBn} / ${r.citizenNameEn}` : "—"}</td>
                              <td>{tx(r.language)}</td>
                              <td>
                                {formatDateTime(r.createdAt, uiLanguage)}
                              </td>
                              <td>
                                <a href={r.pdfUrl} className="button secondary">
                                  {t("Download PDF")}
                                </a>
                              </td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                ),
              )}
              <div className="actions">
                <button
                  className="secondary"
                  disabled={busy || printPage === 1}
                  onClick={() => setPrintPage(printPage - 1)}
                >
                  {t("Previous")}
                </button>
                <span>
                  {t("Page ")}
                  {tx(printPage)}
                  {t(" · ")}
                  {tx(printTotal)}
                  {t(" copies")}
                </span>
                <button
                  className="secondary"
                  disabled={busy || printPage * 20 >= printTotal}
                  onClick={() => setPrintPage(printPage + 1)}
                >
                  {t("Next")}
                </button>
              </div>
            </section>
          </>
        ),
      )}
      {tx(
        page === "notifications" && (
          <section className="panel">
            <span className="eyebrow">{t("IN-APP UPDATES")}</span>
            <h2>{t("বিজ্ঞপ্তি / Notifications")}</h2>
            <p>
              {t(
                "Application and certificate updates for your permitted records.",
              )}
            </p>
            {notifications.some((n) => !n.readAt) && (
              <div className="actions" style={{ marginBottom: "0.75rem" }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api("/notifications/read-all", "POST", {});
                      dispatchEvent(new Event("astra:notifications-changed"));
                      setNotifications(items(await api("/notifications")));
                    })
                  }
                >
                  {choose({ bn: "সব পঠিত হিসেবে চিহ্নিত করুন", en: "Mark all as read" })}
                </button>
              </div>
            )}
            {tx(
              notifications.length === 0 ? (
                <EmptyState title={choose({ bn: "এখনো কোনো আপডেট নেই।", en: "No updates yet." })} hint={choose({ bn: "আবেদন বা সনদের নতুন খবর এলে এখানে দেখা যাবে।", en: "Application and certificate updates will appear here." })} />
              ) : (
                notifications.map((n) => {
                  /* P2-4: the title names the service and the outcome —
                     never a bare "status changed"; the sub-line carries
                     office + date; the whole row opens the application;
                     unread rows get an accent bar and a dot. */
                  const svc = (
                    serviceCatalog as readonly {
                      service_no: number;
                      name_bn: string;
                      name_en: string;
                    }[]
                  ).find((s) => s.service_no === Number(n.serviceNo));
                  const svcName = svc
                    ? choose({ bn: svc.name_bn, en: svc.name_en })
                    : "";
                  const knownOutcomes: Record<string, { bn: string; en: string }> = {
                    APPLICATION_SUBMITTED: { bn: "নতুন আবেদন জমা পড়েছে", en: "New application submitted" },
                    APPLICATION_RESUBMITTED: { bn: "আবেদন পুনরায় জমা পড়েছে", en: "Application resubmitted" },
                    APPLICATION_UNDER_REVIEW: { bn: "আবেদন বিবেচনাধীন রাখা হয়েছে", en: "Application marked under review" },
                    APPLICATION_REJECTED: { bn: "আবেদন প্রত্যাখ্যান করা হয়েছে", en: "Application rejected" },
                    APPLICATION_CORRECTION_REQUIRED: { bn: "আবেদনে সংশোধন প্রয়োজন", en: "Correction requested" },
                    CERTIFICATE_REVOKED: { bn: "সনদ প্রত্যাহার করা হয়েছে", en: "Certificate revoked" },
                    REVOCATION_REQUESTED: { bn: "সনদ বাতিলের অনুরোধ জমা হয়েছে", en: "Certificate revocation requested" },
                    REVOCATION_REJECTED: { bn: "সনদ বাতিলের অনুরোধ নামঞ্জুর হয়েছে", en: "Revocation request rejected" },
                    CERTIFICATE_ISSUED: { bn: "সনদ ইস্যু হয়েছে", en: "Certificate issued" },
                    // AUDIT-SA05: the API emits DEMO_CERTIFICATE_ISSUED and
                    // APPLICATION_CORRECTION_LIMIT; without labels they
                    // rendered as raw English code words in the Bangla UI.
                    DEMO_CERTIFICATE_ISSUED: { bn: "সনদ ইস্যু হয়েছে", en: "Certificate issued" },
                    APPLICATION_CORRECTION_LIMIT: { bn: "সংশোধনের সীমা শেষ হয়েছে", en: "Correction limit reached" },
                    TENANT_CREATED: { bn: "নতুন অফিস তৈরি হয়েছে", en: "Office created" },
                    TENANT_SELF_REGISTERED: { bn: "নতুন ইউনিয়ন নিবন্ধন অনুরোধ", en: "New union registration request" },
                    TENANT_VERIFIED: { bn: "অফিস যাচাই সম্পন্ন হয়েছে", en: "Office verified" },
                    TENANT_VERIFICATION_REFUSED: { bn: "অফিস যাচাই প্রত্যাখ্যাত হয়েছে", en: "Office verification refused" },
                    TENANT_BILLING_MODE_CHANGED: { bn: "অফিস বিলিং মোড পরিবর্তিত হয়েছে", en: "Office billing mode updated" },
                    CERTIFICATE_FEES_CHANGED: { bn: "সনদ ফি হালনাগাদ হয়েছে", en: "Certificate fees updated" },
                    TENANT_STATUS_UPDATED: { bn: "অফিসের অবস্থা হালনাগাদ হয়েছে", en: "Office status updated" },
                  };
                  const outcome = knownOutcomes[n.kind]
                    ? choose(knownOutcomes[n.kind])
                    : String(n.kind || "EVENT").replace(/_/g, " ");
                  const detailText =
                    typeof n.detail === "string"
                      ? n.detail
                      : n.detail && typeof n.detail === "object"
                        ? Object.entries(n.detail)
                            .slice(0, 4)
                            .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                            .join(" · ")
                        : "";
                  const officeName = session.tenant
                    ? uiLanguage === "bn"
                      ? (session.tenant.nameBn ?? session.tenant.name_bn ?? "")
                      : (session.tenant.nameEn ?? session.tenant.name_en ?? "")
                    : "";
                  const openRow =
                    n.applicationId && onOpenApplication
                      ? () => {
                          // R19: a failed mark-read must not leave the
                          // row looking read — reload the list so the
                          // unread state tells the truth.
                          if (!n.readAt)
                            void api(`/notifications/${n.id}/read`, "POST", {}).catch(
                              () =>
                                void api("/notifications")
                                  .then((r) => setNotifications(items(r)))
                                  .catch(() => undefined),
                            );
                          onOpenApplication(n.applicationId);
                        }
                      : undefined;
                  return (
                  <article
                    className={`notice${n.readAt ? "" : " notice-unread"}`}
                    key={n.id}
                    onClick={openRow}
                    style={openRow ? { cursor: "pointer" } : undefined}
                  >
                    <strong>
                      {!n.readAt && (
                        <span className="notice-dot" aria-hidden="true" />
                      )}
                      {outcome}
                      {svcName ? ` — ${svcName}` : ""}
                      {n.kind !== "APPLICATION_SUBMITTED" &&
                      n.kind !== "APPLICATION_RESUBMITTED" &&
                      n.kind !== "APPLICATION_REJECTED" &&
                      n.certificateNumber
                        ? ` · ${n.certificateNumber}`
                        : ""}
                    </strong>
                    {tx(
                      [
                        "APPLICATION_REJECTED",
                        "APPLICATION_CORRECTION_REQUIRED",
                        "CERTIFICATE_REVOKED",
                      ].includes(n.kind) && detailText ? (
                        <p>
                          {choose({ bn: "কারণ", en: "Reason" })}: {detailText}
                        </p>
                      ) : !n.applicationId && detailText ? (
                        <p>{detailText}</p>
                      ) : null,
                    )}
                    <p>
                      {officeName ? `${officeName} · ` : ""}
                      {formatDateTime(n.createdAt, uiLanguage)}
                    </p>
                    {tx(
                      n.readAt ? (
                        <small>{t("Read / পঠিত")}</small>
                      ) : (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void run(async () => {
                              await api(
                                `/notifications/${n.id}/read`,
                                "POST",
                                {},
                              );
                              dispatchEvent(new Event("astra:notifications-changed"));
                              setNotifications(
                                items(await api("/notifications")),
                              );
                            });
                          }}
                        >
                          {t("Mark read")}
                        </button>
                      ),
                    )}
                  </article>
                  );
                })
              ),
            )}
          </section>
        ),
      )}
      {tx(
        page === "reports" && (
          <section className="panel">
            <span className="eyebrow">{t("TENANT FINANCE")}</span>
            <h2>{t("প্রতিবেদন / Reports")}</h2>
            <p>
              {t(
                "Credit accounting and application counts. Date boundaries are UTC. Statutory fees remain separately unconfigured.",
              )}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const q = new URLSearchParams();
                  if (from) q.set("from", from);
                  if (to) q.set("to", to);
                  setReport(await api(`/reports?${q}`));
                  setReportQuery(q.toString());
                });
              }}
            >
              <div className="form-grid">
                <Field
                  label={t("From date")}
                  name="report-from"
                  value={from}
                  onChange={setFrom}
                  type="date"
                />
                <Field
                  label={t("To date")}
                  name="report-to"
                  value={to}
                  onChange={setTo}
                  type="date"
                />
              </div>
              <button disabled={busy}>{t("Apply date range")}</button>
            </form>
            {tx(
              !report && (
                <EmptyState
                  title={choose({
                    bn: "তারিখের পরিসর বেছে নিয়ে প্রতিবেদন তৈরি করুন।",
                    en: "Choose a date range to build the report.",
                  })}
                  hint={choose({
                    bn: "উপরের তারিখ দিয়ে “তারিখের পরিসর প্রয়োগ করুন” চাপুন।",
                    en: "Set the dates above and press “Apply date range”.",
                  })}
                />
              ),
            )}
            {tx(
              report && (
                <>
                  <div className="stats">
                    <article>
                      <h3>{tx(report.balance)}</h3>
                      <p>{t("Current credit balance")}</p>
                    </article>
                    <article>
                      <h3>{tx(report.ledger.length)}</h3>
                      <p>{t("Entries in selected range")}</p>
                    </article>
                  </div>
                  <div className="actions">
                    <a
                      className="button secondary"
                      href={`/api/v1/reports?${reportQuery}${reportQuery ? "&" : ""}format=csv`}
                    >
                      {t("Export CSV")}
                    </a>
                    <a
                      className="button secondary"
                      href={`/api/v1/reports?${reportQuery}${reportQuery ? "&" : ""}format=pdf`}
                    >
                      {t("Export PDF")}
                    </a>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t("Application state")}</th>
                          <th>{t("Count")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tx(
                          report.states.map((s: any) => (
                            <tr key={s.state}>
                              <td>{applicationStatusMeta(String(s.state)) ? choose(applicationStatusMeta(String(s.state))!) : choose({ bn: "নথিভুক্ত", en: "Recorded" })}</td>
                              <td>{tx(s.count)}</td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t("Type")}</th>
                          <th>{t("Credits")}</th>
                          <th>{t("Balance after")}</th>
                          <th>{t("Timestamp")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tx(
                          report.ledger.map((r: any) => (
                            <tr key={r.id}>
                              <td>{choose(ledgerKindMeta(r.kind))}</td>
                              <td>{tx(r.delta)}</td>
                              <td>{tx(r.balanceAfter)}</td>
                              <td>
                                {formatDateTime(r.createdAt, uiLanguage)}
                              </td>
                            </tr>
                          )),
                        )}
                      </tbody>
                    </table>
                  </div>
                  {Array.isArray(report.byService) && report.byService.length > 0 && (
                    <>
                      <h3>{choose({ bn: "সনদ ভিত্তিক প্রতিবেদন", en: "Service-wise application & issuance report" })}</h3>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>{choose({ bn: "সেবা / সনদ", en: "Service" })}</th>
                              <th>{choose({ bn: "মোট", en: "Total" })}</th>
                              <th>{choose({ bn: "অপেক্ষমাণ", en: "Pending" })}</th>
                              <th>{choose({ bn: "ইস্যুকৃত", en: "Issued" })}</th>
                              <th>{choose({ bn: "প্রত্যাখ্যাত", en: "Rejected" })}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tx(
                              report.byService.map((s: any) => (
                                <tr key={s.serviceNo}>
                                  <td>#{tx(s.serviceNo)} {choose({ bn: s.nameBn, en: s.nameEn })}</td>
                                  <td>{tx(s.totalCount)}</td>
                                  <td>{tx(s.pendingCount)}</td>
                                  <td>{tx(s.issuedCount)}</td>
                                  <td>{tx(s.rejectedCount)}</td>
                                </tr>
                              )),
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                  {Array.isArray(report.issuedCertificates) && report.issuedCertificates.length > 0 && (
                    <>
                      <h3>{choose({ bn: "সনদ প্রদান প্রতিবেদন", en: "Issued certificates log" })}</h3>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>{choose({ bn: "সনদ নম্বর", en: "Certificate #" })}</th>
                              <th>{choose({ bn: "সেবা", en: "Service" })}</th>
                              <th>{choose({ bn: "নাগরিক", en: "Citizen" })}</th>
                              <th>{choose({ bn: "ইস্যুর তারিখ", en: "Issued at" })}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tx(
                              report.issuedCertificates.map((c: any) => (
                                <tr key={c.id}>
                                  <td><code>{tx(c.number)}</code></td>
                                  <td>{choose({ bn: c.serviceNameBn, en: c.serviceNameEn })}</td>
                                  <td>{choose({ bn: c.citizenNameBn, en: c.citizenNameEn })}</td>
                                  <td>{formatDateTime(c.issuedAt, uiLanguage)}</td>
                                </tr>
                              )),
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              ),
            )}
          </section>
        ),
      )}
      {tx(
        page === "support" && (
          <>
          <section className="panel">
            <span className="eyebrow">{t("PLATFORM SUPPORT")}</span>
            <h2>{t("Feedback inbox")}</h2>
            <label htmlFor="support-status">
              {t("Status")}
              <select
                id="support-status"
                aria-label={t("Status")}
                value={feedbackStatus}
                onChange={(e) => setFeedbackStatus(e.target.value)}
              >
                <option value="">{t("All")}</option>
                <option value="OPEN">{t("Open")}</option>
                <option value="RESOLVED">{t("Resolved")}</option>
              </select>
            </label>
            {tx(
              feedback.length === 0 ? (
                <EmptyState title={choose({ bn: "এই তালিকায় কোনো অনুরোধ নেই।", en: "No requests in this view." })} hint={choose({ bn: "অবস্থা বদলে অন্য তালিকা দেখুন।", en: "Change the status filter to see other requests." })} />
              ) : (
                feedback.map((f) => (
                  <article className="notice" key={f.id}>
                    <h3>{f.subject}</h3>
                    <p>{f.message}</p>
                    <p>
                      {f.name}
                      {t(" · ")}
                      {tx(f.email || "No email")}
                      {t(" · ")}
                      {formatDateTime(f.createdAt, uiLanguage)}
                    </p>
                    <button
                      disabled={busy}
                      className="secondary"
                      onClick={() =>
                        void run(async () => {
                          await api(`/owner/feedback/${f.id}`, "PATCH", {
                            status: f.status === "OPEN" ? "RESOLVED" : "OPEN",
                          });
                          setFeedback(
                            items(
                              await api(
                                `/owner/feedback${feedbackStatus ? "?status=" + feedbackStatus : ""}`,
                              ),
                            ),
                          );
                        })
                      }
                    >
                      {tx(f.status === "OPEN" ? "Mark resolved" : "Reopen")}
                    </button>
                  </article>
                ))
              ),
            )}
          </section>
          <React.Suspense fallback={null}>
            <HelpdeskPanel />
          </React.Suspense>
        </>
        ),
      )}
    </div>
  );
}
