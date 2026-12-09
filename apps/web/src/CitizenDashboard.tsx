import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, recordName, tx, useLanguage } from "./i18n.js";
import { CategoryIcon, categoryTintClass } from "./service-categories.js";
import { localDigits } from "./ui/fmt.js";
import "./citizen-dashboard.css";

/**
 * Prottoyon-parity Citizen Dashboard (`/dashboard`):
 * - Welcome strip: `ড্যাশবোর্ডে স্বাগতম - [নাম]` (no completeness %, no stat cards)
 * - Main: `আবেদন করুন` + 47-service icon-card grid (no in-grid search/categories)
 *   clicking a card opens the `আবেদন করুন` modal with covered office info -> Apply flow
 * - Right rail: `জরুরী প্রয়োজনে` panel with static national emergency helplines
 */
const HELPLINES = [
  {
    number: "999",
    bnNumber: "৯৯৯",
    bnTitle: "জাতীয় জরুরী সেবা",
    enTitle: "National emergency service",
    bnDesc: "পুলিশ, ফায়ার সার্ভিস ও অ্যাম্বুলেন্স",
    enDesc: "Police, fire service and ambulance",
  },
  {
    number: "109",
    bnNumber: "১০৯",
    bnTitle: "নারী ও শিশু নির্যাতন প্রতিরোধ",
    enTitle: "Women and child helpline",
    bnDesc: "২৪ ঘণ্টা হেল্পলাইন",
    enDesc: "24-hour helpline",
  },
  {
    number: "333",
    bnNumber: "৩৩৩",
    bnTitle: "সরকারি তথ্য ও সেবা",
    enTitle: "Government info & service",
    bnDesc: "দুর্যোগ ও নাগরিক সহায়তা",
    enDesc: "Disaster and citizen support",
  },
  {
    number: "16263",
    bnNumber: "১৬২৬৩",
    bnTitle: "স্বাস্থ্য বাতায়ন",
    enTitle: "Health Batayan",
    bnDesc: "সরকারি চিকিৎসা পরামর্শ",
    enDesc: "Government medical advice",
  },
] as const;

export function CitizenDashboard({
  citizen,
  catalog,
  displayName,
  tenantName,
  onNavigate,
  onOpenTask,
  onStartService,
}: {
  citizen: any;
  applications: any[];
  catalog: any[];
  geographyRequired: boolean;
  displayName: string;
  loaded: boolean;
  tenantName?: { bn: string; en: string };
  displayReference: (a: any) => string;
  onNavigate: (page: string) => void;
  onOpenTask: (state?: string) => void;
  onOpenApplication: (id: string) => void;
  onStartService: (serviceNo: number) => void;
}) {
  const [language] = useLanguage();
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [coverage, setCoverage] = useState<any>(null);
  const [modalService, setModalService] = useState<any | null>(null);
  useEffect(() => {
    if (!modalService) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalService(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalService]);

  useEffect(() => {
    if (!citizen?.id) return;
    let active = true;
    api(`/citizens/${citizen.id}/office-coverage`)
      .then((r) => {
        if (active) setCoverage(r);
      })
      .catch(() => {
        if (active) setCoverage(null);
      });
    return () => {
      active = false;
    };
  }, [citizen?.id]);

  useEffect(() => {
    let active = true;
    api("/applications/counts")
      .then((r) => {
        if (active) setCounts(r?.counts ?? {});
      })
      .catch(() => {
        if (active) setCounts({});
      });
    return () => {
      active = false;
    };
  }, []);

  const name =
    (language === "bn" ? citizen?.nameBn : citizen?.nameEn) ||
    citizen?.nameBn ||
    citizen?.nameEn ||
    displayName ||
    "";

  const activeOfficeLabel = coverage?.office
    ? choose({ bn: coverage.office.nameBn, en: coverage.office.nameEn })
    : tenantName
      ? choose(tenantName)
      : choose({ bn: "আপনার ইউনিয়ন পরিষদ", en: "Your union parishad" });

  return (
    <section
      className="citizen-dashboard"
      aria-label={choose({ bn: "নাগরিক ড্যাশবোর্ড", en: "Citizen dashboard" })}
    >
      <div className="cd-welcome-banner">
        <div>
          <h2>
            {choose({ bn: "ড্যাশবোর্ডে স্বাগতম", en: "Welcome to dashboard" })}
            {name ? ` - ${name}` : ""}
          </h2>
          <p>
            {choose({
              bn: "আওতাধীন ইউনিয়ন অফিস থেকে প্রদত্ত ৪৭টি নাগরিক সনদ ও সেবা এখান থেকে আবেদন করুন",
              en: "Apply for 47 union parishad certificates and civic services from your covered office",
            })}
          </p>
        </div>
        <div className="cd-office-pill">
          <span>{choose({ bn: "আওতাধীন অফিস", en: "Covered office" })}</span>
          <strong>{tx(activeOfficeLabel)}</strong>
        </div>
      </div>

      {coverage?.status === "uncovered" && (
        <div className="citizen-correction-card" role="status">
          <div>
            <strong>
              {choose({
                bn: "আপনার ইউনিয়ন এখনো সেবার আওতায় আসেনি",
                en: "Your union is not yet covered by our services",
              })}
            </strong>
            <p>
              {choose({
                bn: "আপনার প্রোফাইল ঠিক আছে। আপনার ইউনিয়নের অফিস চালু হলেই এখান থেকে আবেদন করা যাবে।",
                en: "Your profile is fine. You will be able to apply here once your union's office goes live.",
              })}
            </p>
          </div>
        </div>
      )}

      {coverage?.status === "office_mismatch" && coverage.office && (
        <div className="citizen-correction-card" role="status">
          <div>
            <strong>
              {choose({
                bn: `আপনার ঠিকানার ইউনিয়ন ${coverage.office.nameBn}-এর আওতায় পড়ে`,
                en: `Your address union is served by ${coverage.office.nameEn}`,
              })}
            </strong>
            <p>
              {choose({
                bn: "নতুন আবেদন ওই অফিসে হবে। আগের আবেদন ও সনদ আগের অফিসেই থাকবে।",
                en: "New applications belong to that office. Earlier applications and certificates stay with their original office.",
              })}
            </p>
          </div>
        </div>
      )}

      {counts && (counts.CORRECTION_REQUIRED ?? 0) > 0 && (
        <div className="citizen-correction-card">
          <div>
            <strong>
              {choose({ bn: "সংশোধন প্রয়োজন", en: "Correction needed" })}
              {" · "}
              {localDigits(String(counts.CORRECTION_REQUIRED), language)}
            </strong>
            <p>
              {choose({
                bn: "অফিস একটি আবেদনে সংশোধন চেয়েছে। কারণ পড়ে ঠিক করে আবার জমা দিন।",
                en: "The office asked for a correction on an application. Read the reason, fix it and resubmit.",
              })}
            </p>
          </div>
          <button type="button" onClick={() => onOpenTask("CORRECTION_REQUIRED")}>
            {choose({ bn: "আবেদনগুলো দেখুন", en: "View applications" })}
          </button>
        </div>
      )}

      <div className="cd-prottoyon-grid">
        <div className="panel cd-services-panel">
          <div className="cd-panel-head">
            <div>
              <h3>{choose({ bn: "আবেদন করুন", en: "Apply for a certificate" })}</h3>
              <p className="hint">
                {choose({
                  bn: "প্রয়োজনীয় সেবা কার্ডে ক্লিক করে সরাসরি আবেদন শুরু করুন (মোট ৪৭টি সেবা)",
                  en: "Select a service card below to start your application (47 services)",
                })}
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              onClick={() => onOpenTask("")}
            >
              {choose({ bn: "আবেদন সমূহ দেখুন →", en: "View applications →" })}
            </button>
          </div>

          <div className="cd-service-grid" data-testid="citizen-service-grid">
            {catalog.map((svc) => (
              <button
                key={svc.service_no}
                type="button"
                className="cd-svc-card svc-card"
                data-service={svc.service_no}
                onClick={() => setModalService(svc)}
              >
                <span className={`cd-svc-icon ${categoryTintClass(svc.category_en || "")}`} aria-hidden="true">
                  <CategoryIcon category={svc.category_en || ""} />
                </span>
                <span className="cd-svc-title">{tx(recordName(svc))}</span>
                <span className="cd-svc-no">
                  {choose({ bn: "সেবা", en: "Service" })} #
                  {localDigits(String(svc.service_no), language)}
                </span>
              </button>
            ))}
          </div>
        </div>

        <aside className="panel cd-emergency-rail" aria-label={choose({ bn: "জরুরী প্রয়োজনে", en: "Emergency helplines" })}>
          <div className="cd-emergency-head">
            <h3>{choose({ bn: "জরুরী প্রয়োজনে", en: "In case of emergency" })}</h3>
            <p className="hint">
              {choose({
                bn: "জাতীয় জরুরী হেল্পলাইন নম্বরসমূহ (২৪/৭)",
                en: "National emergency helpline numbers (24/7)",
              })}
            </p>
          </div>
          <div className="cd-helpline-list">
            {HELPLINES.map((h) => (
              <a key={h.number} className="cd-helpline-item" href={`tel:${h.number}`}>
                <div>
                  <strong>{choose({ bn: h.bnTitle, en: h.enTitle })}</strong>
                  <span>{choose({ bn: h.bnDesc, en: h.enDesc })}</span>
                </div>
                <span className="cd-helpline-badge">
                  {language === "bn" ? h.bnNumber : h.number}
                </span>
              </a>
            ))}
          </div>
          <button
            type="button"
            className="secondary cd-emergency-more"
            onClick={() => onNavigate("emergency")}
          >
            {choose({ bn: "সকল জরুরী যোগাযোগ →", en: "All emergency contacts →" })}
          </button>
        </aside>
      </div>

      {modalService && (
        <div
          className="cd-modal-backdrop"
          role="presentation"
          onClick={() => setModalService(null)}
        >
          <div
            className="cd-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cd-apply-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cd-modal-head">
              <h3 id="cd-apply-modal-title">
                {choose({ bn: "আবেদন করুন", en: "Apply for certificate" })}
              </h3>
              <button
                type="button"
                className="text-button"
                aria-label={choose({ bn: "বন্ধ করুন", en: "Close" })}
                onClick={() => setModalService(null)}
              >
                ✕
              </button>
            </div>
            <div className="cd-modal-body">
              <div className="cd-modal-service-box">
                <span className={`cd-svc-icon ${categoryTintClass(modalService.category_en || "")}`} aria-hidden="true">
                  <CategoryIcon category={modalService.category_en || ""} />
                </span>
                <div>
                  <strong>{tx(recordName(modalService))}</strong>
                  <p className="hint">
                    {choose({
                      bn: `সেবা #${localDigits(String(modalService.service_no), "bn")} · বর্তমান ঠিকানার আওতাধীন অফিস: ${tx(activeOfficeLabel)}`,
                      en: `Service #${modalService.service_no} · Covered current-address office: ${tx(activeOfficeLabel)}`,
                    })}
                  </p>
                </div>
              </div>
              <p className="hint">
                {choose({
                  bn: "আবেদন ফরমে আপনার প্রোফাইল থেকে তথ্য স্বয়ংক্রিয়ভাবে পূরণ হবে এবং পরবর্তী ধাপে ভাষা ও ফি সারসংক্ষেপ দেখা যাবে।",
                  en: "Your profile information will prefill the form, followed by language selection and the fee summary step.",
                })}
              </p>
            </div>
            <div className="cd-modal-foot">
              <button
                type="button"
                className="secondary"
                onClick={() => setModalService(null)}
              >
                {choose({ bn: "বাতিল", en: "Cancel" })}
              </button>
              <button
                type="button"
                onClick={() => {
                  const no = Number(modalService.service_no);
                  setModalService(null);
                  onStartService(no);
                }}
              >
                {choose({ bn: "আবেদন শুরু করুন →", en: "Proceed to apply →" })}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
