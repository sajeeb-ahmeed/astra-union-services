import React, { useEffect, useRef, useState } from "react";
import { serviceCatalog } from "@astra/shared-schemas";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { applyPageHead } from "./seo/head.js";
import { IMAGE_ACCEPT, readImageUpload } from "./photo-upload.js";
import { useModalFocusTrap } from "./ui/useModalFocusTrap.js";
import "./prottoyon-admin.css";

type Place = { code: string; nameBn: string; nameEn: string; parentCode?: string };
type ImagePayload = { mimeType: "image/png" | "image/jpeg"; base64: string; preview: string; name: string };
type ServiceFeeRow = {
  serviceNo: number;
  nameBn: string;
  nameEn: string;
  enabled: boolean;
  feeBn: number;
  feeEn: number;
  charterDays: number;
};

// 41 Bangladesh commercial/state banks for Prottoyon Step 4 Bank Mode
const BANGLADESH_BANKS = [
  "সোনালী ব্যাংক পিএলসি (Sonali Bank PLC)",
  "জনতা ব্যাংক পিএলসি (Janata Bank PLC)",
  "অগ্রণী ব্যাংক পিএলসি (Agrani Bank PLC)",
  "রূপালী ব্যাংক পিএলসি (Rupali Bank PLC)",
  "বাংলাদেশ কৃষি ব্যাংক (Bangladesh Krishi Bank)",
  "রাজশাহী কৃষি উন্নয়ন ব্যাংক (RAKUB)",
  "বেসিক ব্যাংক পিএলসি (BASIC Bank PLC)",
  "বাংলাদেশ ডেভেলপমেন্ট ব্যাংক পিএলসি (BDBL)",
  "ডাচ-বাংলা ব্যাংক পিএলসি (Dutch-Bangla Bank PLC)",
  "ব্র্যাক ব্যাংক পিএলসি (BRAC Bank PLC)",
  "ইসলামী ব্যাংক বাংলাদেশ পিএলসি (Islami Bank Bangladesh PLC)",
  "সিটি ব্যাংক পিএলসি (The City Bank PLC)",
  "ইস্টার্ন ব্যাংক পিএলসি (Eastern Bank PLC)",
  "প্রাইম ব্যাংক পিএলসি (Prime Bank PLC)",
  "পুবালী ব্যাংক পিএলসি (Pubali Bank PLC)",
  "উত্তরা ব্যাংক পিএলসি (Uttara Bank PLC)",
  "ন্যাশনাল ব্যাংক পিএলসি (National Bank PLC)",
  "আইএফআইসি ব্যাংক পিএলসি (IFIC Bank PLC)",
  "ইউনাইটেড কমার্শিয়াল ব্যাংক পিএলসি (UCB PLC)",
  "মিউচুয়াল ট্রাস্ট ব্যাংক পিএলসি (Mutual Trust Bank PLC)",
  "ট্রাস্ট ব্যাংক পিএলসি (Trust Bank PLC)",
  "ব্যাংক এশিয়া পিএলসি (Bank Asia PLC)",
  "ঢাকা ব্যাংক পিএলসি (Dhaka Bank PLC)",
  "এক্সিম ব্যাংক পিএলসি (EXIM Bank PLC)",
  "ফার্স্ট সিকিউরিটি ইসলামী ব্যাংক পিএলসি",
  "আল-আরাফাহ ইসলামী ব্যাংক পিএলসি",
  "সোশ্যাল ইসলামী ব্যাংক পিএলসি",
  "শাহজালাল ইসলামী ব্যাংক পিএলসি",
  "যমুনা ব্যাংক পিএলসি (Jamuna Bank PLC)",
  "মার্কেন্টাইল ব্যাংক পিএলসি (Mercantile Bank PLC)",
  "ওয়ান ব্যাংক পিএলসি (ONE Bank PLC)",
  "প্রিমিয়ার ব্যাংক পিএলসি (Premier Bank PLC)",
  "সাউথইস্ট ব্যাংক পিএলসি (Southeast Bank PLC)",
  "স্ট্যান্ডার্ড ব্যাংক পিএলসি (Standard Bank PLC)",
  "এনসিসি ব্যাংক পিএলসি (NCC Bank PLC)",
  "এবি ব্যাংক পিএলসি (AB Bank PLC)",
  "এনআরবি ব্যাংক পিএলসি (NRB Bank PLC)",
  "এনআরবিসি ব্যাংক পিএলসি (NRBC Bank PLC)",
  "মিডল্যান্ড ব্যাংক পিএলসি (Midland Bank PLC)",
  "মধুমতি ব্যাংক পিএলসি (Modhumoti Bank PLC)",
  "মেঘনা ব্যাংক পিএলসি (Meghna Bank PLC)",
] as const;

function makeReferenceId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `OL${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${Math.floor(10 + Math.random() * 89)}`;
}

async function readUploadImage(file: File | undefined): Promise<ImagePayload | null> {
  if (!file) return null;
  const loaded = await readImageUpload(file, {
    typeError: "শুধু JPG, JPEG বা PNG ছবি আপলোড করা যাবে। / Only JPG, JPEG or PNG images are supported.",
    sizeError: "ছবির আকার ৮ বাইট থেকে ২ MB-এর মধ্যে হতে হবে। / Image must be between 8 bytes and 2 MB.",
    readError: "ফাইল পড়া যায়নি। / Failed to read file.",
  });
  return {
    ...loaded,
    name: file.name,
  };
}

export function ProttoyonUnionWizard() {
  const [language] = useLanguage();
  const pick = (bn: string, en: string) => choose({ bn, en });

  useEffect(() => {
    applyPageHead({
      title:
        language === "bn"
          ? "প্রত্যয়ন | ইউনিয়ন আওতাভুক্তকরনের আবেদন"
          : "Prottoyon | Union Inclusion Application",
      description: pick(
        "৪ ধাপের উইজার্ডের মাধ্যমে আপনার ইউনিয়ন পরিষদকে ডিজিটাল ইউনিয়নে অন্তর্ভুক্ত করুন।",
        "Register your Union Parishad through the 4-step inclusion wizard.",
      ),
      canonicalPath: "/register/union",
    });
  }, [language]);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [districts, setDistricts] = useState<Place[]>([]);
  const [upazilas, setUpazilas] = useState<Place[]>([]);
  const [unions, setUnions] = useState<Place[]>([]);

  // Step 1
  const [districtCode, setDistrictCode] = useState("");
  const [upazilaCode, setUpazilaCode] = useState("");
  const [unionCode, setUnionCode] = useState("");
  const [logo, setLogo] = useState<ImagePayload | null>(null);
  const [watermark, setWatermark] = useState<ImagePayload | null>(null);

  // Step 2 (Chairman only per Capture #2 + A4 Model Lock)
  const [chairman, setChairman] = useState({
    accountType: "up_chairman" as const,
    nameBn: "",
    nameEn: "",
    mobile: "",
    email: "",
    nid: "",
  });
  const [nidPhoto, setNidPhoto] = useState<ImagePayload | null>(null);
  const [photo, setPhoto] = useState<ImagePayload | null>(null);

  // Step 3 (47 services + fees + citizen charter)
  const [services, setServices] = useState<ServiceFeeRow[]>(() =>
    serviceCatalog.map((s) => ({
      serviceNo: s.service_no,
      nameBn: s.name_bn,
      nameEn: s.name_en,
      enabled: false,
      feeBn: 0,
      feeEn: 0,
      charterDays: 0,
    })),
  );

  // Step 4 (Bank / bKash / Rocket)
  const [bankInfo, setBankInfo] = useState({
    payoutMethod: "bank" as "bank" | "bkash" | "rocket",
    recipientName: "",
    email: "",
    mobile: "",
    accountName: "",
    bankName: BANGLADESH_BANKS[0] as string,
    branchName: "",
    bankAccountNo: "",
    routingNo: "",
    pointsNumber: "",
    referenceId: makeReferenceId(),
  });

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // OTP + password verification dialog upon clicking সম্পূর্ণ করুন
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const otpModalRef = useRef<HTMLFormElement>(null);
  useModalFocusTrap(otpModalOpen, otpModalRef, () => setOtpModalOpen(false));
  const [challengeToken, setChallengeToken] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [password, setPassword] = useState("");
  const [otpError, setOtpError] = useState("");
  const [createdResult, setCreatedResult] = useState<null | {
    id: string;
    slug: string;
    nameBn: string;
    nameEn: string;
    chairmanMobile: string;
    chairmanEmail: string | null;
    referenceId: string;
    verificationStatus: string;
  }>(null);

  useEffect(() => {
    api<{ items: Place[] }>("/public/geo/districts")
      .then((r) => setDistricts(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    setUpazilas([]);
    setUnions([]);
    setUpazilaCode("");
    setUnionCode("");
    if (!districtCode) return;
    api<{ items: Place[] }>(`/geography/upazilas?parentCode=${encodeURIComponent(districtCode)}`)
      .then((r) => setUpazilas(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [districtCode]);

  useEffect(() => {
    setUnions([]);
    setUnionCode("");
    if (!upazilaCode) return;
    api<{ items: Place[] }>(`/geography/unions?parentCode=${encodeURIComponent(upazilaCode)}`)
      .then((r) => setUnions(r.items ?? []))
      .catch((e) => setError((e as Error).message));
  }, [upazilaCode]);

  const placeLabel = (p: Place) => (language === "bn" ? `${p.nameBn} (${p.nameEn})` : `${p.nameEn} (${p.nameBn})`);
  const allChecked = services.every((s) => s.enabled);

  function toggleAllServices(checked: boolean) {
    setServices((prev) =>
      prev.map((row) => ({
        ...row,
        enabled: checked,
        ...(checked ? {} : { feeBn: 0, feeEn: 0, charterDays: 0 }),
      })),
    );
  }

  function updateServiceRow(serviceNo: number, patch: Partial<ServiceFeeRow>) {
    setServices((prev) =>
      prev.map((row) => {
        if (row.serviceNo !== serviceNo) return row;
        const next = { ...row, ...patch };
        if (patch.enabled === false) {
          next.feeBn = 0;
          next.feeEn = 0;
          next.charterDays = 0;
        }
        return next;
      }),
    );
  }

  async function handleFileSelect(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (v: ImagePayload | null) => void,
  ) {
    setError("");
    try {
      setter(await readUploadImage(e.target.files?.[0]));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function validateBeforeFinish(): boolean {
    if (!districtCode || !upazilaCode || !unionCode) {
      setStep(1);
      setError(pick("ধাপ ১: জেলা, থানা/উপজেলা এবং ইউনিয়ন নির্বাচন করুন।", "Step 1: Select District, Upazila, and Union."));
      return false;
    }
    if (!chairman.nameBn.trim() || !chairman.nameEn.trim() || !chairman.mobile.trim() || !chairman.nid.trim()) {
      setStep(2);
      setError(pick("ধাপ ২: চেয়ারম্যানের নাম (বাংলা/ইংরেজি), মোবাইল এবং NID দিন।", "Step 2: Fill Chairman name, mobile, and NID."));
      return false;
    }
    if (!services.some((s) => s.enabled)) {
      setStep(3);
      setError(pick("ধাপ ৩: কমপক্ষে একটি সনদ/সেবা নির্বাচন করুন।", "Step 3: Select at least one service."));
      return false;
    }
    if (bankInfo.payoutMethod !== "bank" && !bankInfo.pointsNumber.trim()) {
      setStep(4);
      setError(pick("ধাপ ৪: বিকাশ/রকেটের জন্য পয়েন্টস নম্বর দিন।", "Step 4: Enter Points Number for bKash/Rocket."));
      return false;
    }
    return true;
  }

  async function beginFinish() {
    setError("");
    setOtpError("");
    if (!validateBeforeFinish()) return;
    setBusy(true);
    try {
      const otp = await api<{ challengeToken: string }>("/auth/otp/signup", "POST", {
        mobile: chairman.mobile.trim(),
      });
      setChallengeToken(otp.challengeToken);
      setOtpModalOpen(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitUnionWizard(e: React.FormEvent) {
    e.preventDefault();
    setOtpError("");
    setBusy(true);
    try {
      await api("/auth/otp/verify", "POST", {
        challengeToken,
        code: otpCode.trim(),
      });
      const result = await api<{
        id: string;
        slug: string;
        nameBn: string;
        nameEn: string;
        chairmanMobile: string;
        chairmanEmail: string | null;
        referenceId: string;
        verificationStatus: string;
      }>("/public/union/register", "POST", {
        districtCode,
        upazilaCode,
        unionCode,
        ...(logo ? { logo: { mimeType: logo.mimeType, base64: logo.base64 } } : {}),
        ...(watermark ? { watermark: { mimeType: watermark.mimeType, base64: watermark.base64 } } : {}),
        chairman: {
          accountType: "up_chairman",
          nameBn: chairman.nameBn.trim(),
          nameEn: chairman.nameEn.trim(),
          mobile: chairman.mobile.trim(),
          ...(chairman.email.trim() ? { email: chairman.email.trim() } : {}),
          nid: chairman.nid.trim(),
          password,
          otpToken: challengeToken,
          ...(nidPhoto ? { nidPhoto: { mimeType: nidPhoto.mimeType, base64: nidPhoto.base64 } } : {}),
          ...(photo ? { photo: { mimeType: photo.mimeType, base64: photo.base64 } } : {}),
        },
        services: services.map((s) => ({
          serviceNo: s.serviceNo,
          enabled: s.enabled,
          feeBn: Number(s.feeBn) || 0,
          feeEn: Number(s.feeEn) || 0,
          charterDays: Math.max(0, Math.round(Number(s.charterDays) || 0)),
        })),
        bankInfo,
      });
      setCreatedResult(result);
      setOtpModalOpen(false);
    } catch (err) {
      setOtpError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (createdResult) {
    return (
      <div className="pa-wrap">
        <div className="pa-banner">
          <div>
            <h1>{pick("ইউনিয়ন আওতাভুক্তকরনের আবেদন সম্পন্ন", "Union Inclusion Completed")}</h1>
            <p>{createdResult.nameBn} ({createdResult.nameEn})</p>
          </div>
          <a className="pa-banner-link" href="/login">{pick("চেয়ারম্যান লগইন →", "Chairman Login →")}</a>
        </div>
        <section className="pa-card" role="status">
          <div className="pa-card-head">
            <h2>{pick("ইউনিয়ন ও চেয়ারম্যান একাউন্ট তৈরি হয়েছে", "Union & Chairman Account Created")}</h2>
          </div>
          <p>
            {pick(
              `অফিস কোড: ${createdResult.slug} · রেফারেন্স আইডি: ${createdResult.referenceId}। এই ইউনিয়নের জন্য শুধুমাত্র একটি প্রশাসনিক একাউন্ট (ইউনিয়ন চেয়ারম্যান) তৈরি হয়েছে।`,
              `Office slug: ${createdResult.slug} · Reference ID: ${createdResult.referenceId}. One Chairman administrative account has been created for this union.`,
            )}
          </p>
          <ul>
            <li><strong>{pick("চেয়ারম্যান লগইন মোবাইল:", "Chairman login mobile:")}</strong> {createdResult.chairmanMobile}</li>
            {createdResult.chairmanEmail && <li><strong>{pick("ই-মেইল:", "Email:")}</strong> {createdResult.chairmanEmail}</li>}
            <li><strong>{pick("অফিস যাচাই অবস্থা:", "Office verification status:")}</strong> {createdResult.verificationStatus}</li>
          </ul>
          <div className="pa-actions">
            <a className="pa-btn-sec" href="/">{pick("হোমে ফিরুন", "Back to home")}</a>
            <a className="pa-btn-primary" href="/login">{pick("চেয়ারম্যান হিসেবে লগইন করুন →", "Sign in as Chairman →")}</a>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="pa-wrap">
      <div className="pa-banner">
        <div>
          <h1>{pick("ইউনিয়ন আওতাভুক্তকরনের আবেদন", "Union Parishad Inclusion Application")}</h1>
          <p>
            {pick(
              "৪ ধাপের আবেদন সম্পন্ন করুন — প্রতিটি ধাপের ট্যাবে সরাসরি ক্লিক করে তথ্য পূরণ ও যাচাই করা যাবে",
              "Complete the 4-step inclusion wizard — click any step tab directly to review or fill details",
            )}
          </p>
        </div>
        <div className="pa-banner-links">
          <a className="pa-banner-link" href="/register/employeer">
            {pick("প্রশাসনিক একাউন্ট খুলুন →", "Admin Account →")}
          </a>
          <a className="pa-banner-link" href="/">{pick("← হোমপেজ", "← Home")}</a>
        </div>
      </div>

      <div className="pa-wiz-tabs" role="tablist" aria-label={pick("ইউনিয়ন অন্তর্ভুক্তি ধাপসমূহ", "Union inclusion steps")}>
        {[
          { id: 1 as const, bn: "১. ইউনিয়নের তথ্য", en: "1. Union Info" },
          { id: 2 as const, bn: "২. প্রশাসনিক তথ্য", en: "2. Administrative Info" },
          { id: 3 as const, bn: "৩. সেবা সমূহ এবং সেবা খরচ", en: "3. Services & Fees" },
          { id: 4 as const, bn: "৪. ব্যাংক তথ্য (ঐচ্ছিক)", en: "4. Bank Info (Optional)" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={step === t.id}
            className={`pa-wiz-tab${step > t.id ? " done" : ""}`}
            onClick={() => setStep(t.id)}
          >
            {pick(t.bn, t.en)}
          </button>
        ))}
      </div>

      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}

      <section className="pa-card">
        {step === 1 && (
          <>
            <div className="pa-card-head">
              <h2>{pick("ধাপ ১: ইউনিয়নের তথ্য", "Step 1: Union Information")}</h2>
            </div>
            <div className="pa-grid-3">
              <div className="pa-field">
                <label htmlFor="u-district">{pick("জেলা", "District")} <span className="pa-req">*</span></label>
                <select id="u-district" value={districtCode} onChange={(e) => setDistrictCode(e.target.value)}>
                  <option value="">{pick("জেলা নির্বাচন করুন (৬৪ জেলা)", "Select District (64 districts)")}</option>
                  {districts.map((d) => (
                    <option key={d.code} value={d.code}>{placeLabel(d)}</option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="u-upazila">{pick("থানা / উপজেলা", "Thana / Upazila")} <span className="pa-req">*</span></label>
                <select id="u-upazila" disabled={!districtCode} value={upazilaCode} onChange={(e) => setUpazilaCode(e.target.value)}>
                  <option value="">{pick("উপজেলা নির্বাচন করুন", "Select Upazila")}</option>
                  {upazilas.map((u) => (
                    <option key={u.code} value={u.code}>{placeLabel(u)}</option>
                  ))}
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="u-union">{pick("ইউনিয়ন", "Union")} <span className="pa-req">*</span></label>
                <select id="u-union" disabled={!upazilaCode} value={unionCode} onChange={(e) => setUnionCode(e.target.value)}>
                  <option value="">{pick("ইউনিয়ন নির্বাচন করুন", "Select Union")}</option>
                  {unions.map((u) => (
                    <option key={u.code} value={u.code}>{placeLabel(u)}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pa-grid-2" style={{ marginTop: 14 }}>
              <div className="pa-field">
                <label htmlFor="u-logo">{pick("ইউনিয়নের লোগো", "Union logo")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span></label>
                <div className="pa-upload-row">
                  <input id="u-logo" type="file" accept={IMAGE_ACCEPT} onChange={(e) => void handleFileSelect(e, setLogo)} />
                  {logo && <img className="pa-thumb" src={logo.preview} alt="Logo preview" />}
                </div>
              </div>
              <div className="pa-field">
                <label htmlFor="u-watermark">{pick("লোগোর জলছাপ (সনদে ব্যবহারের জন্য)", "Logo watermark (for certificates)")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span></label>
                <div className="pa-upload-row">
                  <input id="u-watermark" type="file" accept={IMAGE_ACCEPT} onChange={(e) => void handleFileSelect(e, setWatermark)} />
                  {watermark && <img className="pa-thumb" src={watermark.preview} alt="Watermark preview" />}
                </div>
              </div>
            </div>

            <div className="pa-actions">
              <span />
              <button type="button" className="pa-btn-primary" onClick={() => setStep(2)}>
                {pick("পরবর্তী →", "Next →")}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="pa-card-head">
              <h2>{pick("ধাপ ২: প্রশাসনিক তথ্য", "Step 2: Administrative Information")}</h2>
              <span className="pa-opt">{pick("প্রতি ইউনিয়নে শুধুমাত্র ১টি প্রশাসনিক একাউন্ট (চেয়ারম্যান)", "Single administrative account per union (Chairman)")}</span>
            </div>
            <div className="pa-grid-2">
              <div className="pa-field pa-full">
                <label htmlFor="uc-account-type">{pick("একাউন্ট ধরণ", "Account type")} <span className="pa-req">*</span></label>
                <select id="uc-account-type" value={chairman.accountType} onChange={() => {}}>
                  <option value="up_chairman">ইউনিয়ন চেয়ারম্যান</option>
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="uc-name-bn">{pick("নাম (বাংলায়)", "Name (in Bangla)")} <span className="pa-req">*</span></label>
                <input id="uc-name-bn" required value={chairman.nameBn} onChange={(e) => setChairman({ ...chairman, nameBn: e.target.value })} />
              </div>
              <div className="pa-field">
                <label htmlFor="uc-name-en">{pick("নাম (ইংরেজিতে)", "Name (in English)")} <span className="pa-req">*</span></label>
                <input id="uc-name-en" required value={chairman.nameEn} onChange={(e) => setChairman({ ...chairman, nameEn: e.target.value })} />
              </div>
              <div className="pa-field">
                <label htmlFor="uc-mobile">{pick("মোবাইল নম্বর", "Mobile number")} <span className="pa-req">*</span></label>
                <input id="uc-mobile" required inputMode="numeric" value={chairman.mobile} onChange={(e) => setChairman({ ...chairman, mobile: e.target.value })} placeholder="01XXXXXXXXX" />
              </div>
              <div className="pa-field">
                <label htmlFor="uc-email">{pick("ই-মেইল", "Email")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span></label>
                <input id="uc-email" type="email" value={chairman.email} onChange={(e) => setChairman({ ...chairman, email: e.target.value })} />
              </div>
              <div className="pa-field pa-full">
                <label htmlFor="uc-nid">{pick("জাতীয় পরিচয়পত্র নম্বর", "National ID number")} <span className="pa-req">*</span></label>
                <input id="uc-nid" required inputMode="numeric" value={chairman.nid} onChange={(e) => setChairman({ ...chairman, nid: e.target.value })} placeholder="10 / 13 / 17 digits" />
              </div>
              <div className="pa-field">
                <label htmlFor="uc-nid-photo">{pick("জাতীয় পরিচয়পত্রের ছবি", "NID image")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span></label>
                <div className="pa-upload-row">
                  <input id="uc-nid-photo" type="file" accept={IMAGE_ACCEPT} onChange={(e) => void handleFileSelect(e, setNidPhoto)} />
                  {nidPhoto && <img className="pa-thumb" src={nidPhoto.preview} alt="NID preview" />}
                </div>
              </div>
              <div className="pa-field">
                <label htmlFor="uc-photo">{pick("ছবি", "Photo")} <span className="pa-opt">{pick("(ঐচ্ছিক)", "(optional)")}</span></label>
                <div className="pa-upload-row">
                  <input id="uc-photo" type="file" accept={IMAGE_ACCEPT} onChange={(e) => void handleFileSelect(e, setPhoto)} />
                  {photo && <img className="pa-thumb" src={photo.preview} alt="Photo preview" />}
                </div>
              </div>
            </div>
            <div className="pa-actions">
              <button type="button" className="pa-btn-sec" onClick={() => setStep(1)}>{pick("← পূর্ববর্তী", "← Previous")}</button>
              <button type="button" className="pa-btn-primary" onClick={() => setStep(3)}>{pick("পরবর্তী →", "Next →")}</button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="pa-card-head">
              <h2>{pick("ধাপ ৩: সেবা সমূহ এবং সেবা খরচ", "Step 3: Services and Service Fees")}</h2>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 700, cursor: "pointer" }}>
                <input
                  id="u-master-services"
                  type="checkbox"
                  checked={allChecked}
                  onChange={(e) => toggleAllServices(e.target.checked)}
                />
                {pick("সকল সনদ", "All certificates")} ({services.filter((s) => s.enabled).length}/47)
              </label>
            </div>
            <div className="pa-svc-table-wrap">
              <table className="pa-svc-table">
                <thead>
                  <tr>
                    <th>{pick("নির্বাচন ও সনদের নাম", "Select & Certificate")}</th>
                    <th>{pick("বাংলা মূল্য (টাকা)", "Bangla Fee (BDT)")}</th>
                    <th>{pick("ইংরেজি মূল্য (টাকা)", "English Fee (BDT)")}</th>
                    <th>{pick("সিটিজেন চার্টার (দিন)", "Citizen Charter (Days)")}</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((s) => (
                    <tr key={s.serviceNo}>
                      <td>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={s.enabled}
                            onChange={(e) => updateServiceRow(s.serviceNo, { enabled: e.target.checked })}
                          />
                          <span>#{s.serviceNo} · {language === "bn" ? s.nameBn : s.nameEn}</span>
                        </label>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          readOnly={!s.enabled}
                          aria-label={`বাংলা মূল্য সেবা ${s.serviceNo}`}
                          value={s.enabled ? s.feeBn : 0}
                          onChange={(e) => updateServiceRow(s.serviceNo, { feeBn: Number(e.target.value) })}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          readOnly={!s.enabled}
                          aria-label={`ইংরেজি মূল্য সেবা ${s.serviceNo}`}
                          value={s.enabled ? s.feeEn : 0}
                          onChange={(e) => updateServiceRow(s.serviceNo, { feeEn: Number(e.target.value) })}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={365}
                          readOnly={!s.enabled}
                          aria-label={`সিটিজেন চার্টার সেবা ${s.serviceNo}`}
                          value={s.enabled ? s.charterDays : 0}
                          onChange={(e) => updateServiceRow(s.serviceNo, { charterDays: Number(e.target.value) })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pa-actions">
              <button type="button" className="pa-btn-sec" onClick={() => setStep(2)}>{pick("← পূর্ববর্তী", "← Previous")}</button>
              <button type="button" className="pa-btn-primary" onClick={() => setStep(4)}>{pick("পরবর্তী →", "Next →")}</button>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <div className="pa-card-head">
              <h2>{pick("ধাপ ৪: ব্যাংক তথ্য (ঐচ্ছিক)", "Step 4: Bank Information (Optional)")}</h2>
            </div>
            <div className="pa-grid-2">
              <div className="pa-field">
                <label htmlFor="ub-method">{pick("বিতরণের মাধ্যম", "Disbursement method")}</label>
                <select
                  id="ub-method"
                  value={bankInfo.payoutMethod}
                  onChange={(e) => setBankInfo({ ...bankInfo, payoutMethod: e.target.value as "bank" | "bkash" | "rocket" })}
                >
                  <option value="bank">ব্যাংক</option>
                  <option value="bkash">বিকাশ</option>
                  <option value="rocket">রকেট</option>
                </select>
              </div>
              <div className="pa-field">
                <label htmlFor="ub-ref">{pick("রেফারেন্স আইডি", "Reference ID")}</label>
                <input id="ub-ref" readOnly value={bankInfo.referenceId} />
              </div>
              <div className="pa-field">
                <label htmlFor="ub-recipient">{pick("হিসাব গ্রহীতা", "Account recipient")}</label>
                <input id="ub-recipient" value={bankInfo.recipientName} onChange={(e) => setBankInfo({ ...bankInfo, recipientName: e.target.value })} />
              </div>
              <div className="pa-field">
                <label htmlFor="ub-email">{pick("ইমেইল ঠিকানা", "Email address")}</label>
                <input id="ub-email" type="email" value={bankInfo.email} onChange={(e) => setBankInfo({ ...bankInfo, email: e.target.value })} />
              </div>
              <div className="pa-field">
                <label htmlFor="ub-mobile">{pick("মোবাইল নম্বর", "Mobile number")}</label>
                <input id="ub-mobile" value={bankInfo.mobile} onChange={(e) => setBankInfo({ ...bankInfo, mobile: e.target.value })} />
              </div>
              <div className="pa-field">
                <label htmlFor="ub-acc-name">{pick("একাউন্টের নাম", "Account name")}</label>
                <input id="ub-acc-name" value={bankInfo.accountName} onChange={(e) => setBankInfo({ ...bankInfo, accountName: e.target.value })} />
              </div>

              {bankInfo.payoutMethod === "bank" ? (
                <>
                  <div className="pa-field">
                    <label htmlFor="ub-bank-no">{pick("ব্যাংক একাউন্ট নম্বর", "Bank account number")}</label>
                    <input id="ub-bank-no" value={bankInfo.bankAccountNo} onChange={(e) => setBankInfo({ ...bankInfo, bankAccountNo: e.target.value })} />
                  </div>
                  <div className="pa-field">
                    <label htmlFor="ub-branch">{pick("ব্রাঞ্চ নাম", "Branch name")}</label>
                    <input id="ub-branch" value={bankInfo.branchName} onChange={(e) => setBankInfo({ ...bankInfo, branchName: e.target.value })} />
                  </div>
                  <div className="pa-field">
                    <label htmlFor="ub-bank">{pick("ব্যাংক", "Bank")}</label>
                    <select id="ub-bank" value={bankInfo.bankName} onChange={(e) => setBankInfo({ ...bankInfo, bankName: e.target.value })}>
                      {BANGLADESH_BANKS.map((bank) => (
                        <option key={bank} value={bank}>{bank}</option>
                      ))}
                    </select>
                  </div>
                  <div className="pa-field">
                    <label htmlFor="ub-routing">{pick("রাউটিং নম্বর", "Routing number")}</label>
                    <input id="ub-routing" value={bankInfo.routingNo} onChange={(e) => setBankInfo({ ...bankInfo, routingNo: e.target.value })} />
                  </div>
                </>
              ) : (
                <div className="pa-field pa-full">
                  <label htmlFor="ub-points">{pick("পয়েন্টস নম্বর", "Points number")} <span className="pa-req">*</span></label>
                  <input id="ub-points" required value={bankInfo.pointsNumber} onChange={(e) => setBankInfo({ ...bankInfo, pointsNumber: e.target.value })} />
                </div>
              )}
            </div>
            <div className="pa-actions">
              <button type="button" className="pa-btn-sec" onClick={() => setStep(3)}>{pick("← পূর্ববর্তী", "← Previous")}</button>
              <button type="button" className="pa-btn-primary" disabled={busy} onClick={() => void beginFinish()}>
                {busy ? pick("প্রক্রিয়াধীন…", "Processing…") : pick("সম্পূর্ণ করুন", "Complete")}
              </button>
            </div>
          </>
        )}
      </section>

      {otpModalOpen && (
        <div
          className="pa-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="union-otp-title"
          aria-label={pick("চেয়ারম্যান মোবাইল যাচাই ও পাসওয়ার্ড সেট", "Verify Chairman Mobile & Set Password")}
        >
          <form className="pa-modal" ref={otpModalRef} onSubmit={submitUnionWizard}>
            <div className="pa-card-head">
              <h2 id="union-otp-title">{pick("চেয়ারম্যান মোবাইল যাচাই ও পাসওয়ার্ড সেট", "Verify Chairman Mobile & Set Password")}</h2>
            </div>
            <p style={{ margin: 0, fontSize: "0.9rem" }}>
              {pick(
                `চেয়ারম্যানের মোবাইল নম্বর ${chairman.mobile}-এর জন্য ৬ ডিজিটের যাচাইকরণ কোড এবং লগইন পাসওয়ার্ড দিন।`,
                `Enter the 6-digit verification code for ${chairman.mobile} and set the Chairman login password.`,
              )}
            </p>
            <div className="pa-field">
              <label htmlFor="u-otp-code">{pick("যাচাইকরণ কোড (৬ ডিজিট)", "Verification code")} <span className="pa-req">*</span></label>
              <input id="u-otp-code" required value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="6-digit OTP" />
            </div>
            <div className="pa-field">
              <label htmlFor="u-password">{pick("পাসওয়ার্ড (৬–১৮ অক্ষর)", "Password (6-18 characters)")} <span className="pa-req">*</span></label>
              <input id="u-password" type="password" required minLength={6} maxLength={18} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {otpError && <p className="notice error" role="alert">{otpError}</p>}
            <div className="pa-actions">
              <button type="button" className="pa-btn-sec" onClick={() => setOtpModalOpen(false)}>{pick("বাতিল", "Cancel")}</button>
              <button type="submit" className="pa-btn-primary" disabled={busy}>
                {busy ? pick("জমা হচ্ছে…", "Submitting…") : pick("নিশ্চিত ও সম্পন্ন করুন", "Verify & Complete")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
