import React, { useCallback, useEffect, useState } from "react";
import { api, items } from "./api.js";
import { choose, t, tx, useLanguage } from "./i18n.js";
import {
  GeographyFields,
  emptyGeography,
  geographyPayload,
  type GeographyValue,
} from "./GeographyFields.js";
import { formatDate, localDigits } from "./ui/fmt.js";
import "./citizen-prottoyon-profile.css";

const HELPLINES = [
  {
    number: "999",
    bnNumber: "৯৯৯",
    bnTitle: "জাতীয় জরুরী সেবা",
    enTitle: "National emergency service",
    bnDesc: "পুলিশ, ফায়ার সার্ভিস ও অ্যাম্বুলেন্স (টোল-ফ্রি, ২৪/৭)",
    enDesc: "Police, fire service & ambulance (Toll-free, 24/7)",
  },
  {
    number: "109",
    bnNumber: "১০৯",
    bnTitle: "নারী ও শিশু নির্যাতন প্রতিরোধ",
    enTitle: "Women & child protection helpline",
    bnDesc: "মহিলা ও শিশু বিষয়ক মন্ত্রণালয় হেল্পলাইন",
    enDesc: "Ministry of Women and Children Affairs helpline",
  },
  {
    number: "333",
    bnNumber: "৩৩৩",
    bnTitle: "সরকারি তথ্য ও সেবা",
    enTitle: "National information & civic helpline",
    bnDesc: "সরকারি সেবা তথ্য, সামাজিক সমস্যা ও দুর্যোগ সহায়তা",
    enDesc: "Government information, social support & disaster help",
  },
  {
    number: "16263",
    bnNumber: "১৬২৬৩",
    bnTitle: "স্বাস্থ্য বাতায়ন",
    enTitle: "Shastho Batayan (Health helpline)",
    bnDesc: "স্বাস্থ্য অধিদপ্তরের ২৪ ঘণ্টা চিকিৎসক পরামর্শ",
    enDesc: "24/7 DGHS government medical consultation",
  },
] as const;

export function CitizenEmergencyPage() {
  const [language] = useLanguage();
  return (
    <div className="cp-wrap" data-testid="citizen-emergency-page">
      <section className="panel">
        <div className="cp-tab-head">
          <div>
            <h3>{choose({ bn: "জরুরী যোগাযোগ", en: "Emergency contacts" })}</h3>
            <p className="hint">
              {choose({
                bn: "বাংলাদেশ সরকারের অনুমোদিত ২৪/৭ জরুরী সেবা নম্বরসমূহ — সরাসরি কল করতে নম্বরে ট্যাপ করুন।",
                en: "Official 24/7 national emergency helplines — tap any card to call.",
              })}
            </p>
          </div>
        </div>
        <div className="cp-emergency-grid">
          {HELPLINES.map((h) => (
            <a className="cp-emergency-card" key={h.number} href={`tel:${h.number}`}>
              <div>
                <strong style={{ display: "block", fontSize: 16 }}>
                  {choose({ bn: h.bnTitle, en: h.enTitle })}
                </strong>
                <p className="hint" style={{ margin: "4px 0 0" }}>
                  {choose({ bn: h.bnDesc, en: h.enDesc })}
                </p>
              </div>
              <span className="cp-emergency-num">
                {language === "bn" ? h.bnNumber : h.number}
              </span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

export function CitizenPermanentAddressChangePage({
  citizenId,
  onBackToProfile,
}: {
  citizenId?: string;
  onBackToProfile: () => void;
}) {
  const [language] = useLanguage();
  const [geo, setGeo] = useState<GeographyValue>(emptyGeography);
  const [thana, setThana] = useState("");
  const [postOffice, setPostOffice] = useState("");
  const [addressBn, setAddressBn] = useState("");
  const [requests, setRequests] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(
    async (pageNo = page) => {
      if (!citizenId) return;
      const r = await api(
        `/citizens/${citizenId}/permanent-address-requests?page=${pageNo}&pageSize=10`,
      );
      setRequests(items(r));
      setTotal(r?.total ?? 0);
    },
    [citizenId, page],
  );

  useEffect(() => {
    void load(page).catch(() => {});
  }, [load, page]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!citizenId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = geographyPayload(geo);
      await api(`/citizens/${citizenId}/permanent-address-requests`, "POST", {
        divisionCode: payload.divisionCode || null,
        districtCode: payload.districtCode || null,
        upazilaCode: payload.upazilaCode || null,
        unionCode: payload.unionCode || null,
        wardCode: payload.wardCode || null,
        thana: thana.trim() || null,
        postOffice: postOffice.trim() || null,
        addressBn: addressBn.trim(),
      });
      setMessage(
        choose({
          bn: "স্থায়ী ঠিকানা পরিবর্তনের অনুরোধ জমা দেওয়া হয়েছে।",
          en: "Permanent address change request submitted.",
        }),
      );
      setGeo(emptyGeography());
      setThana("");
      setPostOffice("");
      setAddressBn("");
      setPage(1);
      await load(1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 10));

  return (
    <div className="cp-wrap" data-testid="permanent-address-change-page">
      <section className="panel">
        <div className="cp-tab-head">
          <div>
            <h3>
              {choose({
                bn: "স্থায়ী ঠিকানা পরিবর্তনের অনুরোধ",
                en: "Request permanent address change",
              })}
            </h3>
            <p className="hint">
              {choose({
                bn: "নতুন স্থায়ী ঠিকানার বিবরণ পূরণ করে অনুরোধ পাঠান (অফিস যাচাইয়ের পর হালনাগাদ হবে)।",
                en: "Submit your proposed permanent address for office verification.",
              })}
            </p>
          </div>
          <button type="button" className="secondary" onClick={onBackToProfile}>
            ← {choose({ bn: "প্রোফাইলে ফিরুন", en: "Back to profile" })}
          </button>
        </div>

        {error && (
          <p className="error" role="alert">
            {tx(error)}
          </p>
        )}
        {message && (
          <p className="status" role="status">
            {tx(message)}
          </p>
        )}

        <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
          <GeographyFields
            prefix="perm-change-geo"
            value={geo}
            onChange={setGeo}
            through="ward"
            legend={choose({
              bn: "বিভাগ, জেলা, উপজেলা, ইউনিয়ন/পৌরসভা ও ওয়ার্ড নং",
              en: "Division, district, upazila, union/municipality & ward no.",
            })}
            required
          />
          <div className="form-grid">
            <label htmlFor="perm-change-thana">
              {choose({ bn: "থানা", en: "Thana" })}
              <input
                id="perm-change-thana"
                value={thana}
                onChange={(e) => setThana(e.target.value)}
                maxLength={120}
              />
            </label>
            <label htmlFor="perm-change-post">
              {choose({ bn: "ডাকঘর *", en: "Post office *" })}
              <input
                id="perm-change-post"
                value={postOffice}
                onChange={(e) => setPostOffice(e.target.value)}
                required
                maxLength={120}
              />
            </label>
            <label htmlFor="perm-change-address">
              {choose({ bn: "গ্রাম / রাস্তা *", en: "Village / road *" })}
              <input
                id="perm-change-address"
                value={addressBn}
                onChange={(e) => setAddressBn(e.target.value)}
                required
                minLength={4}
                maxLength={500}
              />
            </label>
          </div>
          <div>
            <button type="submit" disabled={busy || !citizenId}>
              {busy
                ? t("Submitting…")
                : choose({ bn: "অনুরোধ জমা দিন", en: "Submit change request" })}
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="cp-tab-head">
          <h3>
            {choose({
              bn: "পূর্ববর্তী পরিবর্তনের অনুরোধসমূহ",
              en: "Previous change requests",
            })}
          </h3>
        </div>
        <div className="cp-table-wrap">
          <table className="cp-table">
            <thead>
              <tr>
                <th>{choose({ bn: "গ্রাম/রাস্তা", en: "Village/Road" })}</th>
                <th>{choose({ bn: "ডাকঘর ও থানা", en: "Post office & thana" })}</th>
                <th>{choose({ bn: "তারিখ", en: "Date" })}</th>
                <th>{choose({ bn: "অবস্থা", en: "Status" })}</th>
              </tr>
            </thead>
            <tbody>
              {requests.length === 0 ? (
                <tr>
                  <td colSpan={4} className="hint">
                    {choose({
                      bn: "কোনো পরিবর্তন অনুরোধ পাওয়া যায়নি।",
                      en: "No permanent address change requests found.",
                    })}
                  </td>
                </tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id}>
                    <td>{r.addressBn}</td>
                    <td>{[r.postOffice, r.thana].filter(Boolean).join(", ") || "—"}</td>
                    <td>{formatDate(r.createdAt, language)}</td>
                    <td>
                      <span className="cp-status-badge">{r.status}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="cp-pager">
            <span>
              {choose({
                bn: `পৃষ্ঠা ${localDigits(String(page), "bn")} / ${localDigits(String(totalPages), "bn")}`,
                en: `Page ${page} / ${totalPages}`,
              })}
            </span>
            <div className="cp-pager-btns">
              <button
                type="button"
                className="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {choose({ bn: "পরবর্তী", en: "Next" })}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function CitizenBiodataListPage({
  session,
  profile,
  ownCitizen,
  onOpenPrintPage,
}: {
  session: any;
  profile: any;
  ownCitizen: any;
  onOpenPrintPage: () => void;
}) {
  const [language] = useLanguage();
  const [rows, setRows] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (p = page) => {
    setLoading(true);
    try {
      const r = await api(`/print-requests?kind=biodata&page=${p}`);
      setRows(items(r));
      setTotal(r?.total ?? 0);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load(page);
  }, [load, page]);

  const totalPages = Math.max(1, Math.ceil(total / 20));
  const email = profile?.contactEmail || session?.user?.email || "—";
  const mobile = ownCitizen?.contactMobile || profile?.phone || "—";

  return (
    <div className="cp-wrap" data-testid="biodata-list-page">
      <section className="panel">
        <div className="cp-tab-head">
          <div>
            <h3>
              {choose({
                bn: "জীবন বৃত্তান্ত প্রিন্টের আবেদন",
                en: "Biodata print requests",
              })}
            </h3>
            <p className="hint">
              {choose({
                bn: "তৈরিকৃত জীবন বৃত্তান্ত PDF তালিকা।",
                en: "List of your generated biodata PDF requests.",
              })}
            </p>
          </div>
          <button type="button" onClick={onOpenPrintPage}>
            {choose({ bn: "জীবন বৃত্তান্ত প্রিন্ট করুন", en: "Create biodata print" })}
          </button>
        </div>

        <div className="cp-table-wrap">
          <table className="cp-table">
            <thead>
              <tr>
                <th>{choose({ bn: "নাম", en: "Name" })}</th>
                <th>{choose({ bn: "ইমেইল", en: "Email" })}</th>
                <th>{choose({ bn: "মোবাইল", en: "Mobile" })}</th>
                <th>{choose({ bn: "কর্ম", en: "Action" })}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="hint">
                    {t("Loading…")}
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="hint">
                    {choose({
                      bn: "কোনো জীবন বৃত্তান্ত প্রিন্ট আবেদন এখনো তৈরি হয়নি।",
                      en: "No biodata print requests found.",
                    })}
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {language === "bn"
                        ? r.citizenNameBn || ownCitizen?.nameBn || "—"
                        : r.citizenNameEn || ownCitizen?.nameEn || "—"}
                    </td>
                    <td>{email}</td>
                    <td>{mobile}</td>
                    <td>
                      <a className="button secondary" href={r.pdfUrl} target="_blank" rel="noreferrer">
                        {choose({ bn: "PDF ডাউনলোড", en: "Download PDF" })}
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="cp-pager">
            <span>
              {choose({
                bn: `পৃষ্ঠা ${localDigits(String(page), "bn")} / ${localDigits(String(totalPages), "bn")}`,
                en: `Page ${page} / ${totalPages}`,
              })}
            </span>
            <div className="cp-pager-btns">
              <button
                type="button"
                className="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {choose({ bn: "পরবর্তী", en: "Next" })}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function CitizenHoldingInformationPage({
  citizenId,
  onOpenPrintPage,
}: {
  citizenId?: string;
  onOpenPrintPage: () => void;
}) {
  const [language] = useLanguage();
  const [rows, setRows] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (p = page) => {
    setLoading(true);
    try {
      const r = await api(`/print-requests?kind=holding&page=${p}`);
      setRows(items(r));
      setTotal(r?.total ?? 0);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load(page);
  }, [load, page]);

  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="cp-wrap" data-testid="holding-information-page">
      <section className="panel">
        <div className="cp-tab-head">
          <div>
            <h3>
              {choose({ bn: "হোল্ডিংয়ের আবেদন", en: "Holding applications" })}
            </h3>
            <p className="hint">
              {choose({
                bn: "আপনার হোল্ডিং তথ্যের তালিকা ও কপি।",
                en: "Your holding records and printable copies.",
              })}
            </p>
          </div>
          {citizenId && (
            <button type="button" onClick={onOpenPrintPage}>
              + {choose({ bn: "নতুন হোল্ডিং কপি", en: "New holding copy" })}
            </button>
          )}
        </div>

        <div className="cp-table-wrap">
          <table className="cp-table">
            <thead>
              <tr>
                <th>{choose({ bn: "তারিখ", en: "Date" })}</th>
                <th>{choose({ bn: "নাগরিকের নাম", en: "Citizen name" })}</th>
                <th>{choose({ bn: "ভাষা", en: "Language" })}</th>
                <th>{choose({ bn: "কর্ম", en: "Action" })}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="hint">
                    {t("Loading…")}
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="hint">
                    {choose({
                      bn: "কোনো হোল্ডিংয়ের তথ্য পাওয়া যায়নি।",
                      en: "No holding applications found.",
                    })}
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.createdAt, language)}</td>
                    <td>
                      {language === "bn" ? r.citizenNameBn || "—" : r.citizenNameEn || "—"}
                    </td>
                    <td>{r.language === "en" ? choose({ bn: "ইংরেজি", en: "English" }) : r.language === "bilingual" ? choose({ bn: "দ্বিভাষিক", en: "Bilingual" }) : choose({ bn: "বাংলা", en: "Bangla" })}</td>
                    <td>
                      <a className="button secondary" href={r.pdfUrl} target="_blank" rel="noreferrer">
                        {choose({ bn: "PDF ডাউনলোড", en: "Download PDF" })}
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="cp-pager">
            <span>
              {choose({
                bn: `পৃষ্ঠা ${localDigits(String(page), "bn")} / ${localDigits(String(totalPages), "bn")}`,
                en: `Page ${page} / ${totalPages}`,
              })}
            </span>
            <div className="cp-pager-btns">
              <button
                type="button"
                className="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {choose({ bn: "পূর্ববর্তী", en: "Previous" })}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                {choose({ bn: "পরবর্তী", en: "Next" })}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
