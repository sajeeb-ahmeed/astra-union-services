import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";

// W-024: "bilingual" is a legitimate certificate language — the form
// offers it, and issuance renders both language versions under one
// number, so the panel must represent it instead of silently falling
// back to displaying "bn" while the prop stays "bilingual".
export type OrderPreferences = {
  addressBasis: "registered_profile";
  certificateLanguage: "bn" | "en" | "bilingual";
  deliveryMode: "office_collection" | "digital_copy";
  urgency: "normal" | "urgent";
};
export type OrderInput = {
  policyVersion: number;
  preferences: OrderPreferences;
  couponCode?: string;
};
export type OrderQuote = OrderInput & {
  couponCode?: string | null;
  discountMinor?: number;
  currency: "BDT";
  components: { code: string; amountMinor: number }[];
  totalMinor: number;
  paymentStatus: string;
};
export type IntakeOrderState = {
  context: string;
  ready: boolean;
  configured: boolean;
  order?: OrderInput;
  // W-006: the accepted quote's BDT total, for the review step's pre-submit
  // fee disclosure. The state deliberately carries only the OrderInput
  // subset (policyVersion/preferences/couponCode) for the create call —
  // the total is display data, kept separate so it can never leak into it.
  quoteTotalMinor?: number;
};
const label = (bn: string, en: string) => choose({ bn, en });

/**
 * QAFIX-01 (§4 item 4): the fee-settings answer for a service is fetched
 * once per session and shared — the flow prefetches it while the citizen
 * fills the form, so entering the fee step resolves immediately instead
 * of spinning on a cold request. A failed fetch is evicted so the step's
 * own retry can try again; the server re-reads the policy for the quote
 * and at application creation regardless.
 */
const orderOptionsCache = new Map<number, Promise<any>>();
export function prefetchOrderOptions(serviceNo: number): Promise<any> {
  let pending = orderOptionsCache.get(serviceNo);
  if (!pending) {
    pending = api(`/services/${serviceNo}/order-options`);
    pending.catch(() => orderOptionsCache.delete(serviceNo));
    orderOptionsCache.set(serviceNo, pending);
  }
  return pending;
}
export function money(minor: number) {
  return (minor / 100).toLocaleString(choose({ bn: "bn-BD", en: "en-BD" }), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
function componentLabel(code: string) {
  return (
    (
      {
        statutory_fee: label("সরকারি সেবার ফি", "Statutory service fee"),
        processing_fee: label("প্রসেসিং ফি", "Processing fee"),
        emergency_surcharge: label(
          "জরুরি সেবার অতিরিক্ত ফি",
          "Urgent service surcharge",
        ),
        delivery_fee: label("সনদ সরবরাহের ফি", "Delivery fee"),
        coupon_discount: label("কুপন ছাড়", "Coupon discount"),
      } as Record<string, string>
    )[code] ?? code
  );
}
export function OrderSummary({ order }: { order: OrderQuote }) {
  useLanguage();
  return (
    <section
      className="order-summary"
      aria-label={label("আবেদনের ফি বিবরণ", "Application fee breakdown")}
    >
      <h3>{label("আবেদনের ফি বিবরণ", "Application fee breakdown")}</h3>
      <p>
        {label("ফি নীতির সংস্করণ", "Fee policy version")} {order.policyVersion}{" "}
        ·{" "}
        {order.preferences.certificateLanguage === "bn"
          ? label("বাংলা সনদ", "Bangla certificate")
          : order.preferences.certificateLanguage === "bilingual"
            ? label("দ্বিভাষিক সনদ (বাংলা ও ইংরেজি)", "Bilingual certificate (Bangla and English)")
            : label("ইংরেজি সনদ", "English certificate")}
      </p>
      <p>
        {order.preferences.deliveryMode === "office_collection"
          ? label("অফিস থেকে সংগ্রহ", "Office collection")
          : label("ডিজিটাল কপি", "Digital copy")}{" "}
        ·{" "}
        {order.preferences.urgency === "urgent"
          ? label("জরুরি", "Urgent")
          : label("সাধারণ", "Normal")}
      </p>
      <dl className="fee-breakdown">
        {order.components.map((part) => (
          <div key={part.code}>
            <dt>{componentLabel(part.code)}</dt>
            <dd>{money(part.amountMinor)} ৳</dd>
          </div>
        ))}
        <div className="fee-total">
          <dt>{label("মোট নির্ধারিত ফি", "Total assessed fee")}</dt>
          <dd>{money(order.totalMinor)} ৳</dd>
        </div>
      </dl>
      <p className="hint">
        {label(
          "এটি ফি নির্ধারণের হিসাব; পরিশোধের রসিদ নয়।",
          "This is a fee assessment, not a payment receipt.",
        )}
      </p>
      {order.totalMinor > 0 && (
        <p className="notice">
          {label(
            "ফি পরিশোধ সার্ভারে যাচাই না হওয়া পর্যন্ত এই আবেদনের সনদ ইস্যু করা যাবে না। আবেদন অনুমোদনের পরে চালু থাকা গেটওয়েতে পরিশোধ করা যাবে।",
            "This application's certificate cannot be issued until verified fee settlement. An available gateway can collect payment after application approval.",
          )}
        </p>
      )}
    </section>
  );
}

export function ApplicationOrder({
  serviceNo,
  context,
  certificateLanguage,
  officeName,
  address,
  hideWallet = false,
  onLanguageChange,
  onChange,
  onGatewayChange,
}: {
  serviceNo: number;
  context: string;
  certificateLanguage?: string;
  officeName: string;
  address: string;
  hideWallet?: boolean;
  onLanguageChange: (language: "bn" | "en" | "bilingual") => void;
  onChange: (state: IntakeOrderState) => void;
  onGatewayChange?: (gateway: "sonali" | "sslcommerz" | "manual" | "wallet" | "") => void;
}) {
  useLanguage();
  const [policy, setPolicy] = useState<any>(null);
  const [feePreview, setFeePreview] = useState<any>(null);
  const [paymentGateway, setPaymentGateway] = useState<"sonali" | "sslcommerz" | "manual" | "wallet" | "">("manual");
  const [showServiceInfo, setShowServiceInfo] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [deliveryMode, setDeliveryMode] =
    useState<OrderPreferences["deliveryMode"]>("office_collection");
  const [urgency, setUrgency] = useState<OrderPreferences["urgency"]>("normal");
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  // Phase 4b: an optional office coupon code, applied when the fees are reviewed.
  const [coupon, setCoupon] = useState("");
  // FORM-UX: Bangla is the default certificate language (the product is
  // Bangla-first and both language versions issue under one number), so
  // preselect it instead of forcing an extra decision on every application.
  // The citizen can still switch to English in the same step.
  // An order is issued in exactly one language (bn or en). A form value the
  // order cannot carry — e.g. the trade form's "bilingual" document language
  // (QAFIX-08) — must not dead-end this step: the select would have no
  // matching option and "Review fees" would stay disabled with no way out.
  // R13-UI: the order therefore works with its own effective language
  // (bn unless the form chose en) and NEVER writes that back into the form
  // answer — the earlier auto-normalisation overwrote the citizen's
  // "bilingual" (দ্বিভাষিক) choice with "bn" on entering this step, so the
  // review screen showed বাংলা for a bilingual selection. Only an explicit
  // change in the select below syncs to the form (onLanguageChange).
  // W-024 (Phase 4): "bilingual" is now a legitimate order language
  // (orders.ts accepts bn | en | bilingual), so the effective language
  // carries it through instead of collapsing it to "bn"; any other or
  // missing value still falls back to "bn" so the step never dead-ends.
  const effectiveLanguage: OrderPreferences["certificateLanguage"] =
    certificateLanguage === "en" || certificateLanguage === "bilingual"
      ? certificateLanguage
      : "bn";
  const requestEpoch = useRef(0);
  const currentPreferences = JSON.stringify({
    certificateLanguage: effectiveLanguage,
    deliveryMode,
    urgency,
    coupon: coupon.trim().toUpperCase(),
  });
  const latestPreferences = useRef(currentPreferences);
  latestPreferences.current = currentPreferences;
  useEffect(() => {
    let active = true;
    setLoaded(false);
    setError("");
    setQuote(null);
    setAccepted(false);
    prefetchOrderOptions(serviceNo)
      .then((result) => {
        if (!active) return;
        setPolicy(result.configured ? result.policy : null);
        if (result.configured) {
          setDeliveryMode(result.policy.deliveryModes[0]);
          setUrgency(result.policy.urgencies[0]);
        }
        setLoaded(true);
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      });
    return () => {
      active = false;
      requestEpoch.current++;
    };
  }, [serviceNo, context, retry]);
  useEffect(() => {
    requestEpoch.current++;
    setQuote(null);
    setAccepted(false);
    setBusy(false);
  }, [currentPreferences]);
  useEffect(() => {
    onChange({
      context,
      configured: !!policy,
      ready: loaded && (!policy || (!!quote && accepted)),
      ...(quote && accepted
        ? {
            order: {
              policyVersion: quote.policyVersion,
              preferences: quote.preferences,
              ...(quote.couponCode ? { couponCode: quote.couponCode } : {}),
            },
            quoteTotalMinor: quote.totalMinor,
          }
        : {}),
    });
  }, [context, loaded, policy, quote, accepted, onChange]);

  if (!loaded)
    return (
      <section
        className="order-panel"
        aria-label={label("সনদের পছন্দ ও ফি", "Certificate options and fees")}
      >
        <p role={error ? "alert" : "status"}>
          {error ||
            label(
              "অফিসের ফি সেটিংস লোড হচ্ছে…",
              "Loading office fee settings…",
            )}
        </p>
        {error && (
          <button
            type="button"
            className="secondary"
            onClick={() => setRetry(retry + 1)}
          >
            {label("আবার চেষ্টা করুন", "Retry fee settings")}
          </button>
        )}
      </section>
    );
  if (!policy)
    return (
      <p className="hint">
        {label(
          "এই অফিসে এই সেবার ফি নীতি প্রকাশ করা হয়নি। বর্তমান আবেদন প্রক্রিয়ায় কোনো ফি পরিশোধের দাবি করা হবে না।",
          "This office has not published a fee policy for this service, so no fee payment is recorded.",
        )}
      </p>
    );

  return (
    <section
      className="order-panel"
      aria-label={label("সনদের পছন্দ ও ফি", "Certificate options and fees")}
    >
      <h3>{label("সনদের পছন্দ ও ফি", "Certificate options and fees")}</h3>
      <p>
        <strong>{label("নির্ধারিত অফিস", "Issuing office")}: </strong>
        {officeName}
      </p>
      <p>
        <strong>{label("নিবন্ধিত ঠিকানা", "Registered address")}: </strong>
        {address}
      </p>
      <p className="hint">
        {label(
          "এই আবেদন নির্বাচিত নাগরিকের নিবন্ধিত ঠিকানা ও বর্তমান অফিসের জন্য।",
          "This application uses the selected citizen's registered address and current office.",
        )}
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="order-language">
            {label("নথির ভাষা", "Document language")}
          </label>
          <select
            id="order-language"
            value={effectiveLanguage}
            onChange={(e) =>
              onLanguageChange(
                e.target.value as "bn" | "en" | "bilingual",
              )
            }
          >
            <option value="" disabled>
              {label("ভাষা নির্বাচন করুন", "Choose language")}
            </option>
            <option value="bn">{label("বাংলা", "Bangla")}</option>
            <option value="en">{label("ইংরেজি", "English")}</option>
            <option value="bilingual">
              {label("দ্বিভাষিক (বাংলা ও ইংরেজি)", "Bilingual (Bangla and English)")}
            </option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="order-delivery">
            {label("সনদ সংগ্রহের মাধ্যম", "Certificate delivery")}
          </label>
          <select
            id="order-delivery"
            value={deliveryMode}
            onChange={(e) =>
              setDeliveryMode(
                e.target.value as OrderPreferences["deliveryMode"],
              )
            }
          >
            {policy.deliveryModes.map((mode: string) => (
              <option key={mode} value={mode}>
                {mode === "office_collection"
                  ? label("অফিস থেকে সংগ্রহ", "Office collection")
                  : label("ডিজিটাল কপি", "Digital copy")}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="order-urgency">
            {label("প্রয়োজনীয়তার মাত্রা", "Service urgency")}
          </label>
          <select
            id="order-urgency"
            value={urgency}
            onChange={(e) =>
              setUrgency(e.target.value as OrderPreferences["urgency"])
            }
          >
            {policy.urgencies.map((mode: string) => (
              <option key={mode} value={mode}>
                {mode === "normal"
                  ? label("সাধারণ", "Normal")
                  : label("জরুরি", "Urgent")}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.6rem" }}>
        <span>{label("সনদের ভাষা (দ্রুত পছন্দ):", "Certificate language (quick toggle):")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={certificateLanguage !== "en"}
          className={certificateLanguage !== "en" ? "" : "secondary"}
          onClick={() => {
            const nextBn = certificateLanguage === "en";
            const nextEn = certificateLanguage === "en" || certificateLanguage === "bilingual";
            onLanguageChange(nextBn && nextEn ? "bilingual" : nextBn ? "bn" : "en");
          }}
        >
          {certificateLanguage !== "en" ? "✓ " : ""}{label("বাংলা", "Bangla")}
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={certificateLanguage === "en" || certificateLanguage === "bilingual"}
          className={certificateLanguage === "en" || certificateLanguage === "bilingual" ? "" : "secondary"}
          onClick={() => {
            const nextEn = !(certificateLanguage === "en" || certificateLanguage === "bilingual");
            const nextBn = certificateLanguage !== "en";
            onLanguageChange(nextBn && nextEn ? "bilingual" : nextEn ? "en" : "bn");
          }}
        >
          {(certificateLanguage === "en" || certificateLanguage === "bilingual") ? "✓ " : ""}{label("ইংরেজী", "English")}
        </button>
        <button
          type="button"
          className="text-button"
          onClick={async () => {
            setShowServiceInfo(!showServiceInfo);
            if (!feePreview) {
              try {
                setFeePreview(await api(`/services/${serviceNo}/fee-preview`));
              } catch {
                // Keep UI resilient
              }
            }
          }}
        >
          {label("সেবার তথ্য ও প্রয়োজনীয় নথি", "Service info & attachments")}
        </button>
        <a className="text-button" href="#/profile">
          {label("তথ্য হালনাগাদ করুন", "Update profile info")}
        </a>
      </div>
      {showServiceInfo && (
        <div className="notice" style={{ marginBottom: "0.75rem" }}>
          <strong>{label("প্রয়োজনীয় কাগজপত্র ও ফি তথ্য", "Required documents & fee summary")}</strong>
          <ul>
            {((policy?.requiredDocuments || feePreview?.orderPolicy?.requiredDocuments || []) as Array<{ bn?: string; en?: string }>).map((doc, idx) => (
              <li key={idx}>{label(doc.bn || doc.en || "", doc.en || doc.bn || "")}</li>
            ))}
            {(!policy?.requiredDocuments?.length && !feePreview?.orderPolicy?.requiredDocuments?.length) && (
              <li>{label("জাতীয় পরিচয়পত্র / জন্ম নিবন্ধন ও প্রযোজ্য প্রমাণপত্র", "NID / Birth registration and supporting documents")}</li>
            )}
          </ul>
          {(feePreview?.breakdowns || feePreview?.certificateFee) && (() => {
            const activeLang = (certificateLanguage === "en" || certificateLanguage === "bilingual" ? certificateLanguage : "bn") as "bn" | "en" | "bilingual";
            const b = feePreview?.breakdowns?.[activeLang];
            return (
              <p className="hint">
                {b
                  ? label(
                      `ফি বিবরণ — অফিস ফি: ৳${money(b.baseFeeMinor)}, সহজীকরণ ফি: ৳${money(b.facilitationTotalMinor)}, সংযোজিত: ৳${money(b.extraMinor)}, মোট: ৳${money(b.totalMinor)}`,
                      `Fee breakdown — Office fee: ৳${money(b.baseFeeMinor)}, Facilitation: ৳${money(b.facilitationTotalMinor)}, Extra: ৳${money(b.extraMinor)}, Total: ৳${money(b.totalMinor)}`,
                    )
                  : label(
                      `প্ল্যাটফর্ম সনদ ফি — বাংলা: ৳${money(feePreview.certificateFee.feeBnMinor)}, ইংরেজী: ৳${money(feePreview.certificateFee.feeEnMinor)}`,
                      `Certificate fee — Bangla: ৳${money(feePreview.certificateFee.feeBnMinor)}, English: ৳${money(feePreview.certificateFee.feeEnMinor)}`,
                    )}
                {!hideWallet && feePreview.walletBalanceMinor != null && (
                  <> · {label(`প্রশাসনিক ওয়ালেট: ৳${money(feePreview.walletBalanceMinor)}`, `Wallet: ৳${money(feePreview.walletBalanceMinor)}`)}</>
                )}
              </p>
            );
          })()}
        </div>
      )}
      <div className="field coupon-field">
        <label htmlFor="order-coupon">
          {label("কুপন কোড (ঐচ্ছিক)", "Coupon code (optional)")}
        </label>
        <input
          id="order-coupon"
          value={coupon}
          maxLength={32}
          autoComplete="off"
          onChange={(e) => setCoupon(e.target.value)}
        />
      </div>
      <div className="field" style={{ marginBottom: "0.6rem" }}>
        <label htmlFor="order-payment-gateway">
          {label("ফি পরিশোধের মাধ্যম", "Payment gateway")}
        </label>
        <select
          id="order-payment-gateway"
          value={paymentGateway}
          onChange={(e) => {
            const gw = e.target.value as any;
            setPaymentGateway(gw);
            onGatewayChange?.(gw);
          }}
        >
          <option value="manual">{label("ম্যানুয়াল / অফলাইন পরিশোধ", "Manual / offline payment")}</option>
          <option value="sonali">{label("সোনালী ব্যাংক (Sonali Bank)", "Sonali Bank")}</option>
          <option value="sslcommerz">SSLCommerz</option>
          <option value="bkash">{label("বিকাশ (bKash)", "bKash")}</option>
          <option value="card">{label("কার্ড (Visa / MasterCard)", "Card")}</option>
          {!hideWallet && (
            <option value="wallet">{label("প্রশাসনিক ওয়ালেট (অফিস)", "Proshashonik wallet (office)")}</option>
          )}
        </select>
      </div>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={async () => {
          const epoch = ++requestEpoch.current;
          const expectedPreferences = currentPreferences;
          setBusy(true);
          setError("");
          setQuote(null);
          setAccepted(false);
          try {
            const next = await api(
              `/services/${serviceNo}/order-quote`,
              "POST",
              {
                preferences: {
                  addressBasis: "registered_profile",
                  certificateLanguage: effectiveLanguage,
                  deliveryMode,
                  urgency,
                },
                ...(coupon.trim() ? { couponCode: coupon.trim() } : {}),
              },
            );
            if (
              epoch === requestEpoch.current &&
              latestPreferences.current === expectedPreferences
            )
              setQuote(next);
          } catch (e) {
            if (epoch === requestEpoch.current) setError((e as Error).message);
          } finally {
            if (epoch === requestEpoch.current) setBusy(false);
          }
        }}
      >
        {busy
          ? label("হিসাব করা হচ্ছে…", "Calculating…")
          : label("ফি দেখুন", "Review fees")}
      </button>
      {error && (
        <p role="alert" className="error-summary">
          {error}
        </p>
      )}
      {quote && (
        <>
          <OrderSummary order={quote} />
          <label className="checkbox">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            {label(
              "আমি সনদের পছন্দ ও ফি বিবরণ যাচাই করেছি।",
              "I have reviewed the certificate options and fee breakdown.",
            )}
          </label>
        </>
      )}
    </section>
  );
}
