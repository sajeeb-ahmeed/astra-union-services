import React from "react";
import { choose, useLanguage } from "./i18n.js";

const bnDigits = (value: string) => value.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
/** Taka from integer minor units, without floating-point arithmetic; Bangla digits in Bangla. */
export function taka(minor: number) {
  const text = `৳${Math.trunc(minor / 100).toLocaleString("en-IN")}${minor % 100 ? `.${String(minor % 100).padStart(2, "0")}` : ""}`;
  return choose({ bn: bnDigits(text), en: text });
}

/**
 * Phase 4a: an office's public service price list, from its current published fee policies. The base fee is
 * the statutory fee plus processing; urgent surcharge, delivery fees and the citizen-charter time are shown
 * where the office offers them. Phase 6: the office's published required documents ride under the service
 * name. Services without a published policy say so instead of showing a price.
 */
export function ServicePriceList({ services }: { services: any[] }) {
  const [language] = useLanguage();
  const priced = services.filter((s) => s.enabled !== false);
  if (!priced.length) return null;
  return (
    <section className="price-list" aria-labelledby="price-list-title">
      <h3 id="price-list-title">{choose({ bn: "সেবার মূল্য তালিকা", en: "Service price list" })}</h3>
      {/* R30 (BUG-1): scope label — this list is ONE office's own prices,
          not the cross-office range on the chart above. */}
      <p>
        {choose({
          bn: "এই অফিসের নিজস্ব ফি। প্রতিটি সেবায় সেবা ফি ও সিস্টেম ফির ভাঙনসহ মোট প্রদেয় দেখানো আছে।",
          en: "This office's own prices. Every service shows its service-fee + system-fee breakdown with the total payable.",
        })}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{choose({ bn: "সেবা", en: "Service" })}</th>
              <th scope="col">{choose({ bn: "ফি (মোট প্রদেয়)", en: "Fee (total payable)" })}</th>
              <th scope="col">{choose({ bn: "জরুরি (অতিরিক্ত)", en: "Urgent (extra)" })}</th>
              <th scope="col">{choose({ bn: "বিতরণ", en: "Delivery" })}</th>
              <th scope="col">{choose({ bn: "সেবা প্রদানের সময়", en: "Service time" })}</th>
            </tr>
          </thead>
          <tbody>
            {priced.map((s) => {
              const name = choose({ bn: s.nameBn ?? s.name_bn, en: s.nameEn ?? s.name_en });
              // R30 (BUG-1): the resolver's feePublished is authoritative
              // when present — a chairman-set fee with no order policy
              // still counts as published. policyVersion==null stays the
              // fallback for older response shapes.
              const unpublished =
                s.feePublished === false || (s.feePublished == null && s.policyVersion == null);
              if (unpublished)
                return (
                  <tr key={s.serviceNo}>
                    <th scope="row">{name}</th>
                    <td colSpan={4}>
                      {choose({ bn: "অফিস এখনও ফি প্রকাশ করেনি", en: "Fee not yet published by the office" })}
                    </td>
                  </tr>
                );
              // R30 (BUG-1): the fee cell shows the breakdown — chairman
              // service fee + owner system fee = total payable — from the
              // resolver-enriched office detail. The legacy policy legs
              // (statutory + processing) are only the fallback when the
              // enriched fields are absent.
              const serviceFeeMinor =
                s.serviceFeeMinor != null
                  ? Number(s.serviceFeeMinor)
                  : Number(s.statutoryFeeMinor ?? 0) + Number(s.processingFeeMinor ?? 0);
              const hasSystem =
                s.systemFeeBnMinor != null && s.systemFeeEnMinor != null;
              const systemFeeMinor = hasSystem
                ? Number(language === "bn" ? s.systemFeeBnMinor : s.systemFeeEnMinor)
                : null;
              const totalFeeMinor =
                s.totalFeeBnMinor != null && s.totalFeeEnMinor != null
                  ? Number(language === "bn" ? s.totalFeeBnMinor : s.totalFeeEnMinor)
                  : systemFeeMinor != null
                    ? serviceFeeMinor + systemFeeMinor
                    : null;
              const feeCell =
                totalFeeMinor != null
                  ? choose({
                      bn: `সেবা ফি ${taka(serviceFeeMinor)} + সিস্টেম ফি ${taka(systemFeeMinor!)} = মোট ${taka(totalFeeMinor)}`,
                      en: `Service fee ${taka(serviceFeeMinor)} + system fee ${taka(systemFeeMinor!)} = total ${taka(totalFeeMinor)}`,
                    })
                  : taka(serviceFeeMinor);
              // The resolver's charter days prefer the chairman's value
              // over the policy's; the policy value is the fallback.
              const charterDays =
                s.feeCharterDays != null ? Number(s.feeCharterDays) : s.charterDays;
              const delivery = ((s.deliveryModes ?? []) as string[])
                .map((mode) =>
                  mode === "office_collection"
                    ? `${choose({ bn: "অফিস থেকে সংগ্রহ", en: "Office collection" })} ${taka(s.officeCollectionFeeMinor)}`
                    : `${choose({ bn: "ডিজিটাল কপি", en: "Digital copy" })} ${taka(s.digitalCopyFeeMinor)}`,
                )
                .join(" · ");
              return (
                <tr key={s.serviceNo}>
                  <th scope="row">
                    {name}
                    {(s.requiredDocuments?.length ?? 0) > 0 && (
                      <>
                        <br />
                        <small>
                          {choose({ bn: "প্রয়োজনীয় কাগজপত্র: ", en: "Required documents: " })}
                          {(s.requiredDocuments as Array<{ bn: string; en: string }>)
                            .map((doc) => choose(doc))
                            .join(" · ")}
                        </small>
                      </>
                    )}
                  </th>
                  <td>{feeCell}</td>
                  <td>
                    {((s.urgencies ?? []) as string[]).includes("urgent")
                      ? taka(s.emergencySurchargeMinor)
                      : choose({ bn: "প্রযোজ্য নয়", en: "Not offered" })}
                  </td>
                  <td>{delivery}</td>
                  <td>
                    {charterDays
                      ? choose({ bn: `${bnDigits(String(charterDays))} দিন`, en: `${charterDays} days` })
                      : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
