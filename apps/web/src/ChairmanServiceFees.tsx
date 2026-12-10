import { useEffect, useState } from "react";
import { api, ApiError } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { localDigits } from "./ui/fmt.js";
import { taka } from "./ServicePriceList.js";
import {
  formatMinorAsTaka,
  parseTakaToMinor,
} from "./OrderPolicySettings.js";

/**
 * R30 live-QA bugfix (FEE MODEL, Md's decision 2026-12-08) — the
 * chairman's per-service fee-setting page.
 *
 * The chairman (role "approver") of a union sets that union's SERVICE
 * fee per service, from the chairman's profile — this page, in the
 * signed-in workspace, chairman-only. The owner's SYSTEM fee is a
 * separate value set from the owner dashboard; the citizen's total
 * payable is service fee + system fee, and this page says so without
 * showing (or setting) the system fee. If the chairman has not set a
 * fee for a service, citizens see "fee not published yet" — never a
 * hardcoded fallback.
 *
 * Contract (apps/api/src/chairman-fees.ts, migration 115):
 *   GET /chairman/services/fees — all 47, own union only
 *   GET /chairman/services/:no/fee — one service
 *   PUT /chairman/services/:no/fee { feeMinor 0..10_000_000,
 *     charterDays 1..365 | null, reason 8..500 } — upsert
 * The API takes the tenant from the session, never from the request,
 * so a chairman can only ever set fees for his own union. Every set
 * is audited server-side (CHAIRMAN_SERVICE_FEE_SET).
 * Deliberately NOT the admin fee-policies page (WorkspaceApp
 * "fee-policies" is role==="admin" and publishes order policies) —
 * this is the chairman's own path, with its own guard.
 */

type StoredFee = {
  feeMinor: number;
  charterDays: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
} | null;

type EffectiveFee = {
  published: boolean;
  feeMinor: number | null;
  charterDays: number | null;
  source: "chairman" | "policy_bridge" | null;
};

type ChairmanFeeItem = {
  serviceNo: number;
  nameBn: string;
  nameEn: string;
  stored: StoredFee;
  effective: EffectiveFee;
};

/** The chairman API's fee cap: 10_000_000 minor = ৳100,000. */
const MAX_FEE_MINOR = 10_000_000;

type Draft = {
  feeTaka: string;
  charterDays: string;
  reason: string;
  saving: boolean;
  message: string;
  error: string;
};

const blankDraft = (item: ChairmanFeeItem): Draft => ({
  // R36: show the CURRENT effective fee as the input value (stored, else
  // the policy-bridge fee citizens actually pay) — never an empty box
  // with an example placeholder hiding the live amount.
  feeTaka:
    item.stored != null
      ? formatMinorAsTaka(item.stored.feeMinor)
      : item.effective.feeMinor != null
        ? formatMinorAsTaka(item.effective.feeMinor)
        : "",
  charterDays:
    item.stored?.charterDays != null
      ? String(item.stored.charterDays)
      : item.effective.charterDays != null
        ? String(item.effective.charterDays)
        : "",
  reason: "",
  saving: false,
  message: "",
  error: "",
});

export function ChairmanServiceFees() {
  const [language] = useLanguage();
  const [items, setItems] = useState<ChairmanFeeItem[] | null>(null);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});

  useEffect(() => {
    let active = true;
    api<{ items: ChairmanFeeItem[] }>("/chairman/services/fees")
      .then((result) => {
        if (!active) return;
        const list = Array.isArray(result.items) ? result.items : [];
        setItems(list);
        setDrafts(Object.fromEntries(list.map((i) => [i.serviceNo, blankDraft(i)])));
        setError("");
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof ApiError
              ? e.message
              : (e as Error).message,
          );
      });
    return () => {
      active = false;
    };
  }, []);

  const setDraft = (no: number, patch: Partial<Draft>) =>
    setDrafts((prev) => {
      // Rows only render after the list loads, so a draft always exists;
      // an unknown service number is ignored rather than crashing.
      if (!prev[no]) return prev;
      return { ...prev, [no]: { ...prev[no], ...patch } };
    });

  async function save(item: ChairmanFeeItem) {
    const draft = drafts[item.serviceNo] ?? blankDraft(item);
    setDraft(item.serviceNo, { saving: true, message: "", error: "" });
    try {
      const feeMinor = parseTakaToMinor(draft.feeTaka);
      if (feeMinor > MAX_FEE_MINOR)
        throw new RangeError("AMOUNT_RANGE");
      const daysText = draft.charterDays.trim();
      let charterDays: number | null = null;
      if (daysText !== "") {
        charterDays = Number.parseInt(daysText, 10);
        if (!/^\d+$/.test(daysText) || charterDays < 1 || charterDays > 365)
          throw new RangeError("DAYS_RANGE");
      }
      const reason = draft.reason.trim();
      if (reason.length < 8 || reason.length > 500)
        throw new RangeError("REASON_LENGTH");
      const saved = await api<ChairmanFeeItem>(
        `/chairman/services/${item.serviceNo}/fee`,
        "PUT",
        { feeMinor, charterDays, reason },
      );
      setItems((prev) =>
        prev == null
          ? prev
          : prev.map((i) => (i.serviceNo === item.serviceNo ? saved : i)),
      );
      setDraft(item.serviceNo, {
        saving: false,
        message: choose({
          bn: "সেবার ফি প্রকাশিত হয়েছে।",
          en: "Service fee published.",
        }),
        error: "",
        reason: "",
      });
    } catch (e) {
      const code = e instanceof RangeError ? e.message : "";
      setDraft(item.serviceNo, {
        saving: false,
        message: "",
        error:
          code === "AMOUNT_FORMAT"
            ? choose({
                bn: "টাকার অঙ্ক সঠিকভাবে লিখুন (যেমন ২০০ বা ২০০.৫০)।",
                en: "Enter the amount correctly (e.g. 200 or 200.50).",
              })
            : code === "AMOUNT_RANGE"
              ? choose({
                  bn: "ফি ০ থেকে ১,০০,০০০ টাকার মধ্যে হতে হবে।",
                  en: "The fee must be between ৳0 and ৳100,000.",
                })
              : code === "DAYS_RANGE"
                ? choose({
                    bn: "সেবা প্রদানের সময় ১ থেকে ৩৬৫ দিনের মধ্যে হতে হবে (খালি রাখা যায়)।",
                    en: "Service time must be 1–365 days (or left blank).",
                  })
                : code === "REASON_LENGTH"
                  ? choose({
                      bn: "পরিবর্তনের কারণ ৮ থেকে ৫০০ অক্ষরের মধ্যে লিখুন।",
                      en: "Write the reason for the change in 8–500 characters.",
                    })
                  : e instanceof ApiError
                    ? e.message
                    : (e as Error).message,
      });
    }
  }

  return (
    <section className="panel" aria-labelledby="chairman-fees-heading">
      <h2 id="chairman-fees-heading">
        {choose({ bn: "সেবার ফি নির্ধারণ", en: "Set service fees" })}
      </h2>
      <p>
        {choose({
          bn: "আপনার ইউনিয়নের প্রতিটি সেবার ফি এখান থেকে নির্ধারণ করুন। নাগরিক মোট যা দেবে তা হলো এই সেবা ফি + মালিকের নির্ধারিত সিস্টেম ফি। সিস্টেম ফি এখানে বদলানো যায় না — সেটি মালিকের ড্যাশবোর্ড থেকে নির্ধারিত হয়। কোনো সেবার ফি নির্ধারণ না করা থাকলে নাগরিক দেখবে ফি এখনও প্রকাশ করা হয়নি।",
          en: "Set your union's fee for each service here. What a citizen pays in total is this service fee + the owner's system fee. The system fee cannot be changed here — the owner sets it from the owner dashboard. Until you set a fee for a service, citizens see that the fee is not published yet.",
        })}
      </p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {items === null && !error && (
        <p role="status">
          {choose({ bn: "সেবার ফি লোড হচ্ছে…", en: "Loading service fees…" })}
        </p>
      )}
      {items !== null && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{choose({ bn: "সেবা", en: "Service" })}</th>
                <th scope="col">{choose({ bn: "বর্তমান অবস্থা", en: "Current state" })}</th>
                <th scope="col">{choose({ bn: "সেবা ফি (টাকা)", en: "Service fee (BDT)" })}</th>
                <th scope="col">{choose({ bn: "সেবা প্রদানের সময় (দিন)", en: "Service time (days)" })}</th>
                <th scope="col">{choose({ bn: "পরিবর্তনের কারণ", en: "Reason for change" })}</th>
                <th scope="col">{choose({ bn: "সংরক্ষণ", en: "Save" })}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const draft = drafts[item.serviceNo] ?? blankDraft(item);
                const eff = item.effective;
                return (
                  <tr key={item.serviceNo}>
                    <th scope="row">
                      {choose({ bn: item.nameBn, en: item.nameEn })}
                    </th>
                    <td>
                      {!eff.published ? (
                        choose({
                          bn: "ফি এখনও প্রকাশ করা হয়নি",
                          en: "Fee not published yet",
                        })
                      ) : (
                        <>
                          {choose({ bn: "সেবা ফি ", en: "Service fee " })}
                          {taka(eff.feeMinor!)}
                          {eff.charterDays != null &&
                            ` · ${choose({ bn: `${localDigits(String(eff.charterDays), language)} দিন`, en: `${eff.charterDays} days` })}`}
                          {eff.source === "policy_bridge" &&
                            ` · ${choose({ bn: "অফিসের নীতি থেকে", en: "from the office policy" })}`}
                          {eff.source === "chairman" &&
                            ` · ${choose({ bn: "চেয়ারম্যান নির্ধারিত", en: "set by the Chairman" })}`}
                        </>
                      )}
                      {item.stored != null && (
                        <div>
                          <small>
                            {choose({
                              bn: "আপনার নির্ধারিত ফি: ",
                              en: "Your set fee: ",
                            })}
                            {taka(item.stored.feeMinor)}
                          </small>
                        </div>
                      )}
                    </td>
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={choose({
                          bn: `${item.nameBn} — সেবা ফি (টাকা)`,
                          en: `${item.nameEn} — service fee (BDT)`,
                        })}
                        value={draft.feeTaka}
                        onChange={(e) =>
                          setDraft(item.serviceNo, { feeTaka: e.target.value })
                        }
                        placeholder={choose({ bn: "যেমন ২০০", en: "e.g. 200" })}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={choose({
                          bn: `${item.nameBn} — সেবা প্রদানের সময় (দিন)`,
                          en: `${item.nameEn} — service time (days)`,
                        })}
                        value={draft.charterDays}
                        onChange={(e) =>
                          setDraft(item.serviceNo, { charterDays: e.target.value })
                        }
                        placeholder={choose({ bn: "খালি রাখা যায়", en: "Optional" })}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        aria-label={choose({
                          bn: `${item.nameBn} — পরিবর্তনের কারণ`,
                          en: `${item.nameEn} — reason for change`,
                        })}
                        value={draft.reason}
                        onChange={(e) =>
                          setDraft(item.serviceNo, { reason: e.target.value })
                        }
                        placeholder={choose({
                          bn: "কমপক্ষে ৮ অক্ষর",
                          en: "At least 8 characters",
                        })}
                      />
                      {draft.message && (
                        <div role="status">
                          <small>{draft.message}</small>
                        </div>
                      )}
                      {draft.error && (
                        <div role="alert">
                          <small>{draft.error}</small>
                        </div>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={draft.saving}
                        onClick={() => void save(item)}
                      >
                        {draft.saving
                          ? "…"
                          : choose({ bn: "সংরক্ষণ", en: "Save" })}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
