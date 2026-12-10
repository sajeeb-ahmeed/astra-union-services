import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { formatDate, localDigits } from "./ui/fmt.js";

/**
 * Part B (Md, 3 Dec 2026), owner only: the citizen's platform fee per union
 * (overrides of the global fee) and the coupon / subscription codes that
 * reduce it. Price order: union override → per-service fee → global fee
 * (৳15 per language until the owner sets one); a code then takes its
 * discount. Every control here calls the API; nothing is decorative.
 */
const label = (bn: string, en: string) => choose({ bn, en });
const taka = (minor: number) =>
  choose({
    bn: `৳${localDigits(String(minor / 100), "bn")}`,
    en: `৳${(minor / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`,
  });
const toMinor = (text: string) => Math.round(Number(text) * 100);
const validTaka = (text: string) =>
  text.trim() !== "" && Number.isFinite(Number(text)) && Number(text) >= 0 && Number(text) <= 100000;

type Office = { tenantId: string; slug: string; nameBn: string; nameEn: string };
type Override = Office & { feeBnMinor: number; feeEnMinor: number; platformEnabled: boolean; updatedAt: string };
type Summary = {
  defaultMinor: number;
  global: { configured: boolean; feeBnMinor: number; feeEnMinor: number };
  overrides: Override[];
  offices: Office[];
};

function UnionOverrides({ summary, reload }: { summary: Summary; reload: () => void }) {
  const [tenantId, setTenantId] = useState("");
  const [bn, setBn] = useState("");
  const [en, setEn] = useState("");
  const [reason, setReason] = useState("");
  const [platformOn, setPlatformOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const name = (o: Office) => label(o.nameBn, o.nameEn);
  const ok = tenantId && (!platformOn || (validTaka(bn) && validTaka(en))) && reason.trim().length >= 3;
  const act = (p: Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    p.then(() => {
      setMessage(done);
      setReason("");
      reload();
    })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <section className="panel" aria-labelledby="owner-union-fees-title" data-testid="owner-union-fees">
      <h3 id="owner-union-fees-title">{label("ইউনিয়নভিত্তিক প্ল্যাটফর্ম ফি", "Platform fee per union")}</h3>
      <p className="hint">
        {label(
          `কোনো ইউনিয়নের জন্য আলাদা ফি দিলে সেখানে সেটিই প্রযোজ্য; না দিলে সাধারণ ফি (এখন বাংলা ${taka(summary.global.feeBnMinor)}, ইংরেজি ${taka(summary.global.feeEnMinor)} প্রতি সনদ)।`,
          `A union with its own fee pays that; every other union pays the global fee (now Bangla ${taka(summary.global.feeBnMinor)}, English ${taka(summary.global.feeEnMinor)} per certificate).`,
        )}
      </p>
      {summary.overrides.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{label("ইউনিয়ন", "Union")}</th>
                <th>{label("বাংলা", "Bangla")}</th>
                <th>{label("ইংরেজি", "English")}</th>
                <th>{label("দুটোই", "Both")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {summary.overrides.map((o) => (
                <tr key={o.tenantId}>
                  <td>{name(o)}</td>
                  {o.platformEnabled ? (
                    <>
                      <td>{taka(o.feeBnMinor)}</td>
                      <td>{taka(o.feeEnMinor)}</td>
                      <td>{taka(o.feeBnMinor + o.feeEnMinor)}</td>
                    </>
                  ) : (
                    <td colSpan={3}>{label("এই ইউনিয়নে বন্ধ", "Off for this union")}</td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || reason.trim().length < 3}
                      title={label("নিচে কারণ লিখে মুছুন", "Write a reason below, then remove")}
                      onClick={() =>
                        act(
                          api(`/owner/platform-fees/unions/${o.tenantId}`, "DELETE", { reason: reason.trim() }),
                          label("ইউনিয়নের আলাদা ফি মুছে সাধারণ ফি চালু হয়েছে।", "Override removed; the union pays the global fee."),
                        )
                      }
                    >
                      {label("সাধারণ ফিতে ফেরান", "Use global fee")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hint">{label("এখনো কোনো ইউনিয়নের আলাদা ফি নেই।", "No union has its own fee yet.")}</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          act(
            api(`/owner/platform-fees/unions/${tenantId}`, "PUT", {
              feeBnMinor: platformOn ? toMinor(bn) : 0,
              feeEnMinor: platformOn ? toMinor(en) : 0,
              platformEnabled: platformOn,
              reason: reason.trim(),
            }),
            label("ইউনিয়নের ফি সংরক্ষিত হয়েছে।", "Union fee saved."),
          );
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="union-fee-office">{label("ইউনিয়ন", "Union")}</label>
            <select id="union-fee-office" value={tenantId} onChange={(e) => {
              const id = e.target.value;
              setTenantId(id);
              // R36: prefill the union's CURRENT fee (its override, else
              // the global fee) as the input value, not a blank box.
              const ov = summary.overrides.find((o) => o.tenantId === id);
              setBn(String((ov ? ov.feeBnMinor : summary.global.feeBnMinor) / 100));
              setEn(String((ov ? ov.feeEnMinor : summary.global.feeEnMinor) / 100));
              setPlatformOn(ov ? ov.platformEnabled : true);
            }} required>
              <option value="">{label("নির্বাচন করুন", "Choose")}</option>
              {summary.offices.map((o) => (
                <option key={o.tenantId} value={o.tenantId}>
                  {name(o)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="union-fee-bn">{label("বাংলা সনদ (টাকা)", "Bangla certificate (taka)")}</label>
            <input id="union-fee-bn" inputMode="decimal" value={bn} onChange={(e) => setBn(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="union-fee-en">{label("ইংরেজি সনদ (টাকা)", "English certificate (taka)")}</label>
            <input id="union-fee-en" inputMode="decimal" value={en} onChange={(e) => setEn(e.target.value)} required />
          </div>
        </div>
        <label className="checkbox-line">
          <input type="checkbox" checked={platformOn} onChange={(e) => setPlatformOn(e.target.checked)} />{" "}
          {label("এই ইউনিয়নে এই ফি চালু", "This fee is on for this union")}
        </label>
        <label htmlFor="union-fee-reason">{label("কারণ (সংরক্ষণ বা মুছতে লাগবে)", "Reason (needed to save or remove)")}</label>
        <input id="union-fee-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        <button disabled={busy || !ok}>{label("ইউনিয়নের ফি সংরক্ষণ", "Save union fee")}</button>
      </form>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type Code = {
  code: string;
  kind: "COUPON" | "SUBSCRIPTION";
  discountKind: "percent" | "fixed" | "free";
  discountValue: number;
  tenantId: string | null;
  officeNameBn: string | null;
  officeNameEn: string | null;
  serviceNo: number | null;
  validUntil: string | null;
  maxUses: number | null;
  active: boolean;
  uses: number;
  discountTotalMinor: number;
};

function FeeCodes({ offices }: { offices: Office[] }) {
  const [language] = useLanguage();
  const [items, setItems] = useState<Code[]>([]);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"COUPON" | "SUBSCRIPTION">("COUPON");
  const [discountKind, setDiscountKind] = useState<"percent" | "fixed" | "free">("percent");
  const [value, setValue] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [serviceNo, setServiceNo] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/fee-codes")
      .then((r) => setItems(r.items))
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const effectiveDiscountKind = kind === "SUBSCRIPTION" ? "free" : discountKind;
  const describe = (c: Code) =>
    c.discountKind === "free"
      ? label("ফ্রি", "Free")
      : c.discountKind === "percent"
        ? `${localDigits(String(c.discountValue), language)}%`
        : taka(c.discountValue);
  const valueOk =
    effectiveDiscountKind === "free" ||
    (effectiveDiscountKind === "percent"
      ? Number(value) >= 1 && Number(value) <= 100
      : validTaka(value) && Number(value) > 0);
  const ok = /^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/.test(code.trim()) && valueOk;
  return (
    <section className="panel" aria-labelledby="owner-fee-codes-title" data-testid="owner-fee-codes">
      <h3 id="owner-fee-codes-title">{label("কুপন ও সাবস্ক্রিপশন কোড", "Coupons & subscription codes")}</h3>
      <p className="hint">
        {label(
          "নাগরিক বা অফিস আবেদন জমার সময় কোডটি দিলে প্ল্যাটফর্ম ফি থেকে ছাড় পায়। সাবস্ক্রিপশন কোড সবসময় ফ্রি ব্যবহার।",
          "A citizen or office enters the code when submitting to reduce the platform fee. A subscription code is always free use.",
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setMessage("");
          api("/owner/fee-codes", "POST", {
            code: code.trim(),
            kind,
            discountKind: effectiveDiscountKind,
            discountValue:
              effectiveDiscountKind === "free" ? 0 : effectiveDiscountKind === "percent" ? Number(value) : toMinor(value),
            tenantId: tenantId || null,
            serviceNo: serviceNo ? Number(serviceNo) : null,
            validUntil: validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : null,
            maxUses: maxUses ? Number(maxUses) : null,
          })
            .then(() => {
              setMessage(label("কোড তৈরি হয়েছে।", "Code created."));
              setCode("");
              setValue("");
              void load();
            })
            .catch((err) => setError((err as Error).message))
            .finally(() => setBusy(false));
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="fee-code">{label("কোড", "Code")}</label>
            <input id="fee-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={32} required />
          </div>
          <div className="field">
            <label htmlFor="fee-code-kind">{label("ধরন", "Type")}</label>
            <select id="fee-code-kind" value={kind} onChange={(e) => setKind(e.target.value as any)}>
              <option value="COUPON">{label("কুপন (ছাড়)", "Coupon (discount)")}</option>
              <option value="SUBSCRIPTION">{label("সাবস্ক্রিপশন (ফ্রি ব্যবহার)", "Subscription (free use)")}</option>
            </select>
          </div>
          {kind === "COUPON" && (
            <div className="field">
              <label htmlFor="fee-code-discount">{label("ছাড়", "Discount")}</label>
              <select id="fee-code-discount" value={discountKind} onChange={(e) => setDiscountKind(e.target.value as any)}>
                <option value="percent">{label("শতাংশ (%)", "Percent (%)")}</option>
                <option value="fixed">{label("নির্দিষ্ট টাকা", "Fixed taka")}</option>
                <option value="free">{label("সম্পূর্ণ ফ্রি", "Fully free")}</option>
              </select>
            </div>
          )}
          {effectiveDiscountKind !== "free" && (
            <div className="field">
              <label htmlFor="fee-code-value">
                {effectiveDiscountKind === "percent" ? label("শতাংশ", "Percent") : label("টাকা", "Taka")}
              </label>
              <input id="fee-code-value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required />
            </div>
          )}
          <div className="field">
            <label htmlFor="fee-code-office">{label("শুধু এই ইউনিয়ন (ঐচ্ছিক)", "Only this union (optional)")}</label>
            <select id="fee-code-office" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">{label("সব ইউনিয়ন", "All unions")}</option>
              {offices.map((o) => (
                <option key={o.tenantId} value={o.tenantId}>
                  {label(o.nameBn, o.nameEn)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fee-code-service">{label("শুধু এই সেবা নং (ঐচ্ছিক)", "Only service no. (optional)")}</label>
            <input id="fee-code-service" inputMode="numeric" value={serviceNo} onChange={(e) => setServiceNo(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="fee-code-until">{label("শেষ তারিখ (ঐচ্ছিক)", "Valid until (optional)")}</label>
            <input id="fee-code-until" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="fee-code-max">{label("সর্বোচ্চ ব্যবহার (ঐচ্ছিক)", "Max uses (optional)")}</label>
            <input id="fee-code-max" inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
          </div>
        </div>
        <button disabled={busy || !ok}>{label("কোড তৈরি করুন", "Create code")}</button>
      </form>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {items.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{label("কোড", "Code")}</th>
                <th>{label("ধরন", "Type")}</th>
                <th>{label("ছাড়", "Discount")}</th>
                <th>{label("সীমা", "Scope")}</th>
                <th>{label("ব্যবহার", "Used")}</th>
                <th>{label("অবস্থা", "Status")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.code}>
                  <td>
                    <code>{c.code}</code>
                  </td>
                  <td>{c.kind === "SUBSCRIPTION" ? label("সাবস্ক্রিপশন", "Subscription") : label("কুপন", "Coupon")}</td>
                  <td>{describe(c)}</td>
                  <td>
                    {[
                      c.officeNameBn ? label(c.officeNameBn, c.officeNameEn ?? c.officeNameBn) : label("সব ইউনিয়ন", "All unions"),
                      c.serviceNo ? label(`সেবা ${localDigits(String(c.serviceNo), language)}`, `Service ${c.serviceNo}`) : "",
                      c.validUntil ? `≤ ${formatDate(c.validUntil, language)}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </td>
                  <td>
                    {localDigits(String(c.uses), language)}
                    {c.maxUses ? ` / ${localDigits(String(c.maxUses), language)}` : ""}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        setError("");
                        api(`/owner/fee-codes/${encodeURIComponent(c.code)}`, "PATCH", { active: !c.active })
                          .then(() => load())
                          .catch((e) => setError((e as Error).message))
                          .finally(() => setBusy(false));
                      }}
                    >
                      {c.active ? label("চালু — বন্ধ করুন", "On — turn off") : label("বন্ধ — চালু করুন", "Off — turn on")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type Charges = {
  platform: { enabled: boolean; labelBn: string; labelEn: string };
  office: { enabled: boolean; defaultCredits: number; defaultConfigured: boolean; labelBn: string; labelEn: string };
  officeOverrides: Array<{ tenantId: string; nameBn: string; nameEn: string; enabled: boolean; priceCredits: number | null }>;
};

/** Add-on 3 (Md, 3 Dec 2026): both charges, fully owner-managed, with distinct names. */
function ChargeSettingsPanel({ offices }: { offices: Office[] }) {
  const [c, setC] = useState<Charges | null>(null);
  const [draft, setDraft] = useState<Charges | null>(null);
  const [reason, setReason] = useState("");
  const [ovTenant, setOvTenant] = useState("");
  const [ovOn, setOvOn] = useState(true);
  const [ovCredits, setOvCredits] = useState("");
  const [ovReason, setOvReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/charge-settings")
      .then((r: Charges) => {
        setC(r);
        setDraft(r);
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const act = (p: Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    p.then(() => {
      setMessage(done);
      return load();
    })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  if (!draft || !c) return error ? <p className="error" role="alert">{error}</p> : null;
  const same =
    draft.platform.labelBn.trim() === draft.office.labelBn.trim() || draft.platform.labelEn.trim() === draft.office.labelEn.trim();
  return (
    <section className="panel" aria-labelledby="owner-charges-title" data-testid="owner-charge-settings">
      <h3 id="owner-charges-title">{label("দুটি চার্জ — চালু/বন্ধ, পরিমাণ ও নাম", "Both charges — on/off, amount and name")}</h3>
      <p className="hint">
        {label(
          "নাগরিক ফি ধাপে ও AI উত্তরে এই নামগুলোই দেখাবে; দুটির নাম আলাদা হতে হবে। পরিবর্তন সাথে সাথে সব জায়গায় প্রযোজ্য।",
          "The fee step and the AI show exactly these names; the two names must differ. Changes apply everywhere at once.",
        )}
      </p>
      <div className="form-grid">
        <fieldset className="charge-card">
          <legend>{label("নাগরিকের প্ল্যাটফর্ম ফি", "Citizen platform fee")}</legend>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={draft.platform.enabled}
              onChange={(e) => setDraft({ ...draft, platform: { ...draft.platform, enabled: e.target.checked } })}
            />{" "}
            {label("চালু", "On")}
          </label>
          <label htmlFor="ch-p-bn">{label("নাম (বাংলা)", "Name (Bangla)")}</label>
          <input id="ch-p-bn" value={draft.platform.labelBn} onChange={(e) => setDraft({ ...draft, platform: { ...draft.platform, labelBn: e.target.value } })} />
          <label htmlFor="ch-p-en">{label("নাম (ইংরেজি)", "Name (English)")}</label>
          <input id="ch-p-en" value={draft.platform.labelEn} onChange={(e) => setDraft({ ...draft, platform: { ...draft.platform, labelEn: e.target.value } })} />
          <p className="hint">{label("পরিমাণ: উপরের \"প্রতি সনদের প্ল্যাটফর্ম ফি\" ও ইউনিয়নভিত্তিক ফি থেকে।", "Amount: from \"Platform fee per certificate\" above and the per-union fees.")}</p>
        </fieldset>
        <fieldset className="charge-card">
          <legend>{label("অফিসের ক্রেডিট চার্জ", "Office credit charge")}</legend>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={draft.office.enabled}
              onChange={(e) => setDraft({ ...draft, office: { ...draft.office, enabled: e.target.checked } })}
            />{" "}
            {label("চালু", "On")}
          </label>
          <label htmlFor="ch-o-cr">{label("সাধারণ পরিমাণ (ক্রেডিট / আবেদন)", "Global amount (credits / application)")}</label>
          <input
            id="ch-o-cr"
            inputMode="numeric"
            value={String(draft.office.defaultCredits)}
            onChange={(e) => setDraft({ ...draft, office: { ...draft.office, defaultCredits: Number(e.target.value.replace(/\D/g, "") || 0) } })}
          />
          <label htmlFor="ch-o-bn">{label("নাম (বাংলা)", "Name (Bangla)")}</label>
          <input id="ch-o-bn" value={draft.office.labelBn} onChange={(e) => setDraft({ ...draft, office: { ...draft.office, labelBn: e.target.value } })} />
          <label htmlFor="ch-o-en">{label("নাম (ইংরেজি)", "Name (English)")}</label>
          <input id="ch-o-en" value={draft.office.labelEn} onChange={(e) => setDraft({ ...draft, office: { ...draft.office, labelEn: e.target.value } })} />
          <p className="hint">{label("কোনো সেবার আলাদা ক্রেডিট মূল্য (মূল্য নির্ধারণ) থাকলে সেটি আগে।", "A service's own credit price (Pricing) comes first.")}</p>
        </fieldset>
      </div>
      {same && (
        <p className="error" role="alert">
          {label("দুটি চার্জের নাম একই — আলাদা নাম দিন।", "Both charges have the same name — give them different names.")}
        </p>
      )}
      <label htmlFor="ch-reason">{label("কারণ", "Reason")}</label>
      <input id="ch-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      <button
        type="button"
        disabled={busy || same || reason.trim().length < 3}
        onClick={() =>
          act(
            api("/owner/charge-settings", "PUT", {
              platform: { enabled: draft.platform.enabled, labelBn: draft.platform.labelBn, labelEn: draft.platform.labelEn },
              office: {
                enabled: draft.office.enabled,
                defaultCredits: draft.office.defaultCredits,
                labelBn: draft.office.labelBn,
                labelEn: draft.office.labelEn,
              },
              reason: reason.trim(),
            }).then(() => setReason("")),
            label("চার্জের সেটিং সংরক্ষিত।", "Charge settings saved."),
          )
        }
      >
        {label("সংরক্ষণ করুন", "Save")}
      </button>

      <h4>{label("ইউনিয়নভিত্তিক অফিস ক্রেডিট", "Office credit per union")}</h4>
      {c.officeOverrides.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{label("ইউনিয়ন", "Union")}</th>
              <th>{label("অবস্থা", "Status")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {c.officeOverrides.map((o) => (
              <tr key={o.tenantId}>
                <td>{label(o.nameBn, o.nameEn)}</td>
                <td>
                  {!o.enabled
                    ? label("বন্ধ", "Off")
                    : o.priceCredits === null
                      ? label("সাধারণ মূল্য", "Global price")
                      : label(`${o.priceCredits} ক্রেডিট`, `${o.priceCredits} credit(s)`)}
                </td>
                <td>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || ovReason.trim().length < 3}
                    title={label("নিচে কারণ লিখে সরান", "Write a reason below, then remove")}
                    onClick={() =>
                      act(
                        api(`/owner/office-credit/unions/${o.tenantId}`, "DELETE", { reason: ovReason.trim() }),
                        label("সাধারণ সেটিংয়ে ফেরানো হয়েছে।", "Back to the global setting."),
                      )
                    }
                  >
                    {label("সাধারণে ফেরান", "Use global")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="hint">{label("কোনো ইউনিয়নের আলাদা সেটিং নেই।", "No union has its own setting.")}</p>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="ov-office">{label("ইউনিয়ন", "Union")}</label>
          <select id="ov-office" value={ovTenant} onChange={(e) => setOvTenant(e.target.value)}>
            <option value="">{label("নির্বাচন করুন", "Choose")}</option>
            {offices.map((o) => (
              <option key={o.tenantId} value={o.tenantId}>
                {label(o.nameBn, o.nameEn)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ov-credits">{label("ক্রেডিট (খালি = সাধারণ মূল্য)", "Credits (empty = global price)")}</label>
          <input id="ov-credits" inputMode="numeric" value={ovCredits} disabled={!ovOn} onChange={(e) => setOvCredits(e.target.value.replace(/\D/g, ""))} />
        </div>
      </div>
      <label className="checkbox-line">
        <input type="checkbox" checked={ovOn} onChange={(e) => setOvOn(e.target.checked)} /> {label("এই ইউনিয়নে চালু", "On for this union")}
      </label>
      <label htmlFor="ov-reason">{label("কারণ", "Reason")}</label>
      <input id="ov-reason" value={ovReason} maxLength={500} onChange={(e) => setOvReason(e.target.value)} />
      <button
        type="button"
        disabled={busy || !ovTenant || ovReason.trim().length < 3}
        onClick={() =>
          act(
            api(`/owner/office-credit/unions/${ovTenant}`, "PUT", {
              enabled: ovOn,
              priceCredits: ovOn && ovCredits !== "" ? Number(ovCredits) : null,
              reason: ovReason.trim(),
            }).then(() => setOvReason("")),
            label("ইউনিয়নের সেটিং সংরক্ষিত।", "Union setting saved."),
          )
        }
      >
        {label("ইউনিয়নের সেটিং সংরক্ষণ", "Save union setting")}
      </button>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function OwnerPlatformFees() {
  useLanguage();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/platform-fees")
      .then(setSummary)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!summary) return null;
  return (
    <>
      {!summary.global.configured && (
        <p className="notice" role="status">
          {label(
            `সাধারণ ফি এখনো আলাদা করে নির্ধারণ করা হয়নি — নাগরিকরা ডিফল্ট ${taka(summary.defaultMinor)} প্রতি সনদ দিচ্ছেন।`,
            `No global fee has been set yet — citizens pay the default ${taka(summary.defaultMinor)} per certificate.`,
          )}
        </p>
      )}
      <ChargeSettingsPanel offices={summary.offices} />
      <UnionOverrides summary={summary} reload={load} />
      <FeeCodes offices={summary.offices} />
    </>
  );
}
