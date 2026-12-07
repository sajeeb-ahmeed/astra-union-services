import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { applyPageHead } from "./seo/head.js";
import { useModalFocusTrap } from "./ui/useModalFocusTrap.js";
import "./prottoyon-admin.css";

type AccountTypeItem = {
  code: string;
  nameBn: string;
  nameEn: string;
  label: string;
  officeTypes: string[];
  role: string;
};

type Place = { code: string; nameBn: string; nameEn: string; parentCode?: string };
type OfficeOption = { id: string; slug: string; nameBn: string; nameEn: string };

const ADDRESS_TYPE_LABELS = {
  CITY_CORPORATION: { bn: "সিটি কর্পোরেশন", en: "City Corporation" },
  MUNICIPALITY: { bn: "পৌরসভা", en: "Municipality" },
  UNION: { bn: "ইউনিয়ন", en: "Union Parishad" },
} as const;

type AddressType = keyof typeof ADDRESS_TYPE_LABELS;

export function ProttoyonEmployeerRegistration() {
  const [language] = useLanguage();
  const pick = (bn: string, en: string) => choose({ bn, en });

  useEffect(() => {
    applyPageHead({
      title:
        language === "bn"
          ? "প্রত্যয়ন | প্রশাসনিক একাউন্ট নিবন্ধন"
          : "Prottoyon | Administrative Account Registration",
      description: pick(
        "প্রত্যয়ন পদ্ধতিতে প্রশাসনিক একাউন্ট তৈরী করুন (২১টি পদবি ও ঠিকানাভিত্তিক অফিস নির্বাচন)।",
        "Register an administrative account on DigitalUnion.",
      ),
      canonicalPath: "/register/employeer",
    });
  }, [language]);

  const [accountTypes, setAccountTypes] = useState<AccountTypeItem[]>([]);
  const [divisions, setDivisions] = useState<Place[]>([]);
  const [districts, setDistricts] = useState<Place[]>([]);
  const [upazilas, setUpazilas] = useState<Place[]>([]);
  const [localBodies, setLocalBodies] = useState<Place[]>([]);
  const [offices, setOffices] = useState<OfficeOption[]>([]);

  const [form, setForm] = useState({
    nameBn: "",
    nameEn: "",
    nid: "",
    mobile: "",
    accountType: "",
    addressType: "CITY_CORPORATION" as AddressType,
    divisionCode: "",
    districtCode: "",
    upazilaCode: "",
    localBodyCode: "",
    tenantId: "",
  });

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Post-submit OTP verification modal ("তথ্য জমা দেওয়ার পর আপনার মোবাইলে একটি যাচাইকরণ কোড প্রেরণ করা হবে")
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const otpModalRef = useRef<HTMLFormElement>(null);
  useModalFocusTrap(otpModalOpen, otpModalRef, () => setOtpModalOpen(false));
  const [challengeToken, setChallengeToken] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [otpError, setOtpError] = useState("");
  const [submittedRequestId, setSubmittedRequestId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<{ items: AccountTypeItem[] }>("/public/employeer/account-types"),
      api<{ items: Place[] }>("/geography/divisions"),
    ])
      .then(([typesRes, divRes]) => {
        setAccountTypes(typesRes.items ?? []);
        setDivisions(divRes.items ?? []);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    setDistricts([]);
    setUpazilas([]);
    setLocalBodies([]);
    setOffices([]);
    setForm((prev) => ({
      ...prev,
      districtCode: "",
      upazilaCode: "",
      localBodyCode: "",
      tenantId: "",
    }));
    if (!form.divisionCode) return;
    api<{ items: Place[] }>(`/geography/districts?parentCode=${encodeURIComponent(form.divisionCode)}`)
      .then((r) => setDistricts(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [form.divisionCode]);

  useEffect(() => {
    setUpazilas([]);
    setLocalBodies([]);
    setOffices([]);
    setForm((prev) => ({ ...prev, upazilaCode: "", localBodyCode: "", tenantId: "" }));
    if (!form.districtCode) return;
    api<{ items: Place[] }>(`/geography/upazilas?parentCode=${encodeURIComponent(form.districtCode)}`)
      .then((r) => setUpazilas(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [form.districtCode]);

  useEffect(() => {
    setLocalBodies([]);
    setOffices([]);
    setForm((prev) => ({ ...prev, localBodyCode: "", tenantId: "" }));
    if (!form.districtCode) return;
    const params = new URLSearchParams({
      addressType: form.addressType,
      districtCode: form.districtCode,
      ...(form.upazilaCode ? { upazilaCode: form.upazilaCode } : {}),
    });
    api<{ items: Place[] }>(`/public/employeer/local-bodies?${params.toString()}`)
      .then((r) => setLocalBodies(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [form.addressType, form.districtCode, form.upazilaCode]);

  useEffect(() => {
    setOffices([]);
    setForm((prev) => ({ ...prev, tenantId: "" }));
    if (!form.districtCode || !form.localBodyCode) return;
    const params = new URLSearchParams({
      addressType: form.addressType,
      divisionCode: form.divisionCode,
      districtCode: form.districtCode,
      ...(form.upazilaCode ? { upazilaCode: form.upazilaCode } : {}),
      localBodyCode: form.localBodyCode,
    });
    api<{ items: OfficeOption[] }>(`/public/employeer/offices?${params.toString()}`)
      .then((r) => setOffices(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [form.addressType, form.divisionCode, form.districtCode, form.upazilaCode, form.localBodyCode]);

  const placeLabel = (p: Place) => (language === "bn" ? `${p.nameBn} (${p.nameEn})` : `${p.nameEn} (${p.nameBn})`);
  const dynamicBodyLabel = ADDRESS_TYPE_LABELS[form.addressType];

  async function startRegistration(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setOtpError("");
    const nidDigits = form.nid.trim().replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/[\s-]/g, "");
    if (!/^(?:\d{10}|\d{13}|\d{17})$/.test(nidDigits)) {
      setError(pick("জাতীয় পরিচয়পত্র নম্বর ১০, ১৩ বা ১৭ ডিজিটের হতে হবে।", "NID number must be 10, 13, or 17 digits."));
      return;
    }
    const mobileDigits = form.mobile.trim().replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/[\s-]/g, "");
    if (!/^(?:\+?88)?01\d{9}$/.test(mobileDigits)) {
      setError(pick("মোবাইল নম্বর অবশ্যই ১১ ডিজিটের (01XXXXXXXXX) হতে হবে।", "Mobile number must be 11 digits (01XXXXXXXXX)."));
      return;
    }
    setBusy(true);
    try {
      const otpRes = await api<{ challengeToken: string }>("/auth/otp/signup", "POST", {
        mobile: form.mobile.trim(),
      });
      setChallengeToken(otpRes.challengeToken);
      setOtpModalOpen(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmOtpAndSubmit(e: React.FormEvent) {
    e.preventDefault();
    setOtpError("");
    setBusy(true);
    try {
      await api("/auth/otp/verify", "POST", {
        challengeToken,
        code: otpCode.trim(),
      });
      const res = await api<{ id: string; status: string }>("/public/employeer/register", "POST", {
        nameBn: form.nameBn.trim(),
        nameEn: form.nameEn.trim(),
        nid: form.nid.trim(),
        mobile: form.mobile.trim(),
        accountType: form.accountType,
        addressType: form.addressType,
        divisionCode: form.divisionCode,
        districtCode: form.districtCode,
        ...(form.upazilaCode ? { upazilaCode: form.upazilaCode } : {}),
        localBodyCode: form.localBodyCode,
        tenantId: form.tenantId,
        otpToken: challengeToken,
        ...(email.trim() ? { email: email.trim() } : {}),
        password,
      });
      setSubmittedRequestId(res.id);
      setOtpModalOpen(false);
    } catch (err) {
      setOtpError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (submittedRequestId) {
    return (
      <div className="pa-wrap">
        <div className="pa-banner">
          <div>
            <h1>{pick("প্রশাসনিক একাউন্ট আবেদন সম্পন্ন", "Administrative account request submitted")}</h1>
            <p>{pick("আবেদন যাচাইয়ের জন্য পাঠানো হয়েছে।", "Your request is pending platform verification.")}</p>
          </div>
          <a className="pa-banner-link" href="/">{pick("হোমপেজে ফিরুন", "Back to home")}</a>
        </div>
        <section className="pa-card" role="status">
          <div className="pa-card-head">
            <h2>{pick("আবেদন গৃহীত হয়েছে", "Request received")}</h2>
          </div>
          <p>
            {pick(
              `আপনার প্রশাসনিক একাউন্ট নিবন্ধন অনুরোধ (নং: ${submittedRequestId}) গৃহীত হয়েছে। প্ল্যাটফর্ম মালিক যাচাই করে অনুমোদন দিলে মোবাইল নম্বর ও পাসওয়ার্ড দিয়ে লগইন করতে পারবেন।`,
              `Your request (${submittedRequestId}) has been received. Once verified and approved by the platform owner, sign in with your mobile number and password.`,
            )}
          </p>
          <div className="pa-actions">
            <a className="pa-btn-sec" href="/login">{pick("লগইন পাতায় যান", "Go to login")}</a>
            <a className="pa-btn-primary" href="/">{pick("হোমে ফিরুন", "Back to home")}</a>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="pa-wrap">
      <div className="pa-banner">
        <div>
          <h1>{pick("প্রশাসনিক একাউন্ট তৈরী করুন", "Create an administrative account")}</h1>
          <p>
            {pick(
              "ইউনিয়ন পরিষদ, পৌরসভা ও সিটি কর্পোরেশনের ২১টি অনুমোদিত প্রশাসনিক পদবির জন্য নিবন্ধন",
              "Administrative registration across all 21 official Union, Municipality, and City Corporation account types",
            )}
          </p>
        </div>
        <div className="pa-banner-links">
          <a className="pa-banner-link" href="/register/union">
            {pick("ইউনিয়ন অন্তর্ভুক্ত করুন →", "Include Union Parishad →")}
          </a>
          <a className="pa-banner-link" href="/">
            {pick("← হোমপেজ", "← Home")}
          </a>
        </div>
      </div>

      <div className="pa-2col">
        <form className="pa-card" onSubmit={startRegistration}>
          <div className="pa-card-head">
            <h2>{pick("প্রশাসনিক একাউন্ট নিবন্ধন ফর্ম", "Administrative Account Form")}</h2>
            <span className="pa-opt">{pick("* চিহ্নিত ঘরগুলো বাধ্যতামূলক", "* indicates required")}</span>
          </div>

          <div className="pa-subcard">
            <h3>{pick("সাধারণ তথ্য", "General information")}</h3>
            <div className="pa-grid-2">
              <div className="pa-field">
                <label htmlFor="emp-name-bn">
                  {pick("নাম (বাংলায়)", "Name (in Bangla)")} <span className="pa-req">*</span>
                </label>
                <input
                  id="emp-name-bn"
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.nameBn}
                  onChange={(e) => setForm({ ...form, nameBn: e.target.value })}
                  placeholder={pick("বাংলা নাম লিখুন", "Enter Bangla name")}
                />
              </div>
              <div className="pa-field">
                <label htmlFor="emp-name-en">
                  {pick("নাম (ইংরেজিতে)", "Name (in English)")} <span className="pa-req">*</span>
                </label>
                <input
                  id="emp-name-en"
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.nameEn}
                  onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                  placeholder="Enter English name"
                />
              </div>
              <div className="pa-field">
                <label htmlFor="emp-nid">
                  {pick("জাতীয় পরিচয়পত্র নম্বর", "National ID number")} <span className="pa-req">*</span>
                </label>
                <input
                  id="emp-nid"
                  required
                  inputMode="numeric"
                  value={form.nid}
                  onChange={(e) => setForm({ ...form, nid: e.target.value })}
                  placeholder={pick("১০ / ১৩ / ১৭ ডিজিট", "10 / 13 / 17 digits")}
                />
              </div>
              <div className="pa-field">
                <label htmlFor="emp-mobile">
                  {pick("মোবাইল নম্বর", "Mobile number")} <span className="pa-req">*</span>
                </label>
                <input
                  id="emp-mobile"
                  required
                  type="tel"
                  inputMode="numeric"
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  placeholder="01XXXXXXXXX"
                />
              </div>
              <div className="pa-field pa-full">
                <label htmlFor="emp-account-type">
                  {pick("একাউন্ট ধরন", "Account type")} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-account-type"
                  required
                  value={form.accountType}
                  onChange={(e) => setForm({ ...form, accountType: e.target.value })}
                >
                  <option value="">{pick("একাউন্ট ধরন নির্বাচন করুন", "Select account type")}</option>
                  {accountTypes.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="pa-subcard">
            <h3>{pick("অফিস তথ্য", "Office information")}</h3>
            <div className="pa-grid-3">
              <div className="pa-field">
                <label htmlFor="emp-address-type">
                  {pick("ঠিকানার ধরণ", "Address type")} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-address-type"
                  required
                  value={form.addressType}
                  onChange={(e) => setForm({ ...form, addressType: e.target.value as AddressType })}
                >
                  <option value="CITY_CORPORATION">{ADDRESS_TYPE_LABELS.CITY_CORPORATION.bn}</option>
                  <option value="MUNICIPALITY">{ADDRESS_TYPE_LABELS.MUNICIPALITY.bn}</option>
                  <option value="UNION">{ADDRESS_TYPE_LABELS.UNION.bn}</option>
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="emp-division">
                  {pick("বিভাগ", "Division")} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-division"
                  required
                  value={form.divisionCode}
                  onChange={(e) => setForm({ ...form, divisionCode: e.target.value })}
                >
                  <option value="">{pick("বিভাগ নির্বাচন করুন", "Select division")}</option>
                  {divisions.map((d) => (
                    <option key={d.code} value={d.code}>
                      {placeLabel(d)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="emp-district">
                  {pick("জেলা", "District")} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-district"
                  required
                  disabled={!form.divisionCode}
                  value={form.districtCode}
                  onChange={(e) => setForm({ ...form, districtCode: e.target.value })}
                >
                  <option value="">{pick("জেলা নির্বাচন করুন", "Select district")}</option>
                  {districts.map((d) => (
                    <option key={d.code} value={d.code}>
                      {placeLabel(d)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="emp-upazila">
                  {pick("থানা / উপজেলা", "Thana / Upazila")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span>
                </label>
                <select
                  id="emp-upazila"
                  disabled={!form.districtCode}
                  value={form.upazilaCode}
                  onChange={(e) => setForm({ ...form, upazilaCode: e.target.value })}
                >
                  <option value="">
                    {form.addressType === "CITY_CORPORATION"
                      ? pick("থানা নির্বাচন করুন (ঐচ্ছিক)", "Select Thana (optional)")
                      : pick("উপজেলা নির্বাচন করুন (ঐচ্ছিক)", "Select Upazila (optional)")}
                  </option>
                  {upazilas.map((u) => (
                    <option key={u.code} value={u.code}>
                      {placeLabel(u)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="emp-local-body">
                  {pick(dynamicBodyLabel.bn, dynamicBodyLabel.en)} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-local-body"
                  required
                  disabled={!form.districtCode}
                  value={form.localBodyCode}
                  onChange={(e) => setForm({ ...form, localBodyCode: e.target.value })}
                >
                  <option value="">{pick("নির্বাচন করুন", "Select")}</option>
                  {localBodies.map((b) => (
                    <option key={b.code} value={b.code}>
                      {placeLabel(b)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="emp-office">
                  {pick("অফিস", "Office")} <span className="pa-req">*</span>
                </label>
                <select
                  id="emp-office"
                  required
                  disabled={!form.localBodyCode}
                  value={form.tenantId}
                  onChange={(e) => setForm({ ...form, tenantId: e.target.value })}
                >
                  <option value="">
                    {offices.length
                      ? pick("অফিস নির্বাচন করুন", "Select office")
                      : pick("নির্বাচন করুন", "Select (no onboarded offices)")}
                  </option>
                  {offices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {language === "bn" ? o.nameBn : o.nameEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}

          <div className="pa-actions">
            <span className="pa-opt">
              {pick("তথ্য জমা দেওয়ার পর ৬ ডিজিটের যাচাইকরণ কোড ও পাসওয়ার্ড সেট করে আবেদন সম্পন্ন করতে হবে।", "You will complete the submission on the next step by entering the 6-digit verification code and password.")}
            </span>
            <button type="submit" className="pa-btn-primary" disabled={busy}>
              {busy ? pick("অপেক্ষা করুন…", "Please wait…") : pick("নিবন্ধন করুন", "Register")}
            </button>
          </div>
        </form>

        <aside className="pa-card" aria-label={pick("নির্দেশনা", "Instructions")}>
          <div className="pa-card-head">
            <h2>{pick("নির্দেশনা", "Instructions")}</h2>
          </div>
          <ul className="pa-guide-list">
            <li><span className="pa-req">*</span> চিহ্নিত ঘরগুলো পূরণ করা <strong>বাধ্যতামূলক</strong>।</li>
            <li>থানা / উপজেলা ঘরটি <strong>ঐচ্ছিক</strong> — সরাসরি {dynamicBodyLabel.bn} ও অফিস নির্বাচন করা যাবে।</li>
            <li>মোবাইল নম্বর অবশ্যই <strong>১১ ডিজিট</strong> হতে হবে (01XXXXXXXXX)।</li>
            <li>জাতীয় পরিচয়পত্র নম্বর <strong>১০, ১৩ বা ১৭ ডিজিট</strong> হতে হবে।</li>
            <li>অনবোর্ডকৃত সক্রিয় অফিস থাকলে ঠিকানার চেইন অনুযায়ী অফিস তালিকায় প্রদর্শিত হবে।</li>
            <li><strong>তথ্য জমা দেওয়ার পর যাচাইকরণ কোড দিয়ে আবেদন সম্পন্ন করুন।</strong> এসএমএস সেবা চালু থাকলে কোড ফোনে যাবে; যাচাই ও অনুমোদনের পর একাউন্ট ব্যবহারযোগ্য হবে।</li>
          </ul>
        </aside>
      </div>

      {otpModalOpen && (
        <div
          className="pa-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emp-otp-title"
          aria-label={pick("মোবাইল যাচাইকরণ কোড দিন", "Enter verification code")}
        >
          <form className="pa-modal" ref={otpModalRef} onSubmit={confirmOtpAndSubmit}>
            <div className="pa-card-head">
              <h2 id="emp-otp-title">{pick("মোবাইল যাচাইকরণ কোড দিন", "Enter verification code")}</h2>
            </div>
            <p style={{ margin: 0, fontSize: "0.9rem" }}>
              {pick(
                `মোবাইল নম্বর ${form.mobile}-এর জন্য ইস্যুকৃত ৬ ডিজিটের যাচাইকরণ কোড এবং লগইন পাসওয়ার্ড দিন।`,
                `Enter the 6-digit verification code issued for ${form.mobile} and set your password.`,
              )}
            </p>
            <div className="pa-field">
              <label htmlFor="emp-otp-code">{pick("যাচাইকরণ কোড (৬ ডিজিট)", "Verification code")} <span className="pa-req">*</span></label>
              <input id="emp-otp-code" required value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="6-digit OTP" />
            </div>
            <div className="pa-field">
              <label htmlFor="emp-password">{pick("পাসওয়ার্ড (৬–১৮ অক্ষর)", "Password (6-18 characters)")} <span className="pa-req">*</span></label>
              <input id="emp-password" type="password" required minLength={6} maxLength={18} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="pa-field">
              <label htmlFor="emp-email">{pick("ই-মেইল (ঐচ্ছিক)", "Email (optional)")}</label>
              <input id="emp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="optional@office.gov.bd" />
            </div>
            {otpError && <p className="notice error" role="alert">{otpError}</p>}
            <div className="pa-actions">
              <button type="button" className="pa-btn-sec" onClick={() => setOtpModalOpen(false)}>
                {pick("বাতিল", "Cancel")}
              </button>
              <button type="submit" className="pa-btn-primary" disabled={busy}>
                {busy ? pick("যাচাই হচ্ছে…", "Verifying…") : pick("যাচাই ও জমা দিন", "Verify & Submit")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
