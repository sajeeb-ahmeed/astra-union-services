import React, { useEffect, useState } from "react";
import { choose, useLanguage } from "./i18n.js";
import { api, items } from "./api.js";
import { ServicePriceList, taka } from "./ServicePriceList.js";
import { localDigits } from "./ui/fmt.js";
import { servicePath } from "./seo/service-seo.js";
import { FEE_HONESTY } from "./seo/blog-articles.js";
import {
  loadServiceOfficeSummaries,
  type ServiceOfficeSummary,
} from "./service-office-summary.js";
import serviceCatalog from "./service-catalog.js";

/**
 * SEO-R1: the /fees chart. Every number here is live office-published
 * data — the per-service ranges come from the same aggregate endpoint
 * the catalog cards use (GET /services/summaries), and the per-office
 * table is the office's own published price list. Services and offices
 * that have not published a fee say so plainly; nothing is estimated.
 */
export function FeesPage({
  onOpenService,
}: {
  onOpenService: (no: number) => void;
}) {
  const [language] = useLanguage();
  const [summaries, setSummaries] = useState<Map<number, ServiceOfficeSummary> | null>(null);
  const [offices, setOffices] = useState<any[]>([]);
  const [officeSlug, setOfficeSlug] = useState("");
  const [officeDetail, setOfficeDetail] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void loadServiceOfficeSummaries().then((map) => {
      if (active) setSummaries(map);
    });
    void (async () => {
      try {
        const result = await api("/offices?pageSize=100");
        if (active) setOffices(items(result));
      } catch {
        /* The chart above still renders from summaries; the picker just stays empty. */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!officeSlug) {
      setOfficeDetail(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const detail = await api(`/offices/${encodeURIComponent(officeSlug)}`);
        if (active) {
          setOfficeDetail(detail);
          setError("");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    })();
    return () => {
      active = false;
    };
  }, [officeSlug]);

  const feeText = (row: ServiceOfficeSummary | undefined) => {
    if (!row)
      return choose({
        bn: "অফিস এখনও ফি প্রকাশ করেনি",
        en: "Fee not yet published by the office",
      });
    return row.feeMinMinor === row.feeMaxMinor
      ? taka(row.feeMinMinor)
      : `${taka(row.feeMinMinor)} – ${taka(row.feeMaxMinor)}`;
  };
  const daysText = (row: ServiceOfficeSummary | undefined) => {
    if (!row || row.daysMin == null) return "—";
    const min = row.daysMin;
    const max = row.daysMax ?? min;
    const days = (n: number) => localDigits(String(n), language);
    return min === max
      ? choose({ bn: `${days(min)} দিন`, en: `${min} days` })
      : choose({
          bn: `${days(min)}–${days(max)} দিন`,
          en: `${min}–${max} days`,
        });
  };

  return (
    <section className="panel fees-page">
      <h1>{choose({ bn: "সনদ ফি চার্ট", en: "Certificate fee chart" })}</h1>
      <p>{choose(FEE_HONESTY)}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{choose({ bn: "সেবা", en: "Service" })}</th>
              <th scope="col">{choose({ bn: "প্রকাশিত ফি", en: "Published fee" })}</th>
              <th scope="col">{choose({ bn: "সেবা প্রদানের সময়", en: "Service time" })}</th>
            </tr>
          </thead>
          <tbody>
            {(serviceCatalog as any[]).map((s) => {
              const row = summaries?.get(s.service_no);
              return (
                <tr key={s.service_no}>
                  <th scope="row">
                    <a
                      href={servicePath(s.service_no)}
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenService(s.service_no);
                      }}
                    >
                      {choose({ bn: s.name_bn, en: s.name_en })}
                    </a>
                  </th>
                  <td>{summaries === null ? "…" : feeText(row)}</td>
                  <td>{daysText(row)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        {choose({
          bn: "প্রতিটি সেবার পেজে অফিস অনুযায়ী ফি, জরুরি সার্ভিস, বিতরণ ফি ও প্রয়োজনীয় কাগজপত্র দেখা যায়।",
          en: "Each service page shows the fee, urgent surcharge, delivery charges and required documents per office.",
        })}
      </p>
      {offices.length > 0 && (
        <section className="fees-office-picker">
          <h2>{choose({ bn: "অফিস অনুযায়ী ফি দেখুন", en: "See fees by office" })}</h2>
          <label htmlFor="fees-office-select">
            {choose({ bn: "অফিস বেছে নিন", en: "Choose an office" })}
            <select
              id="fees-office-select"
              value={officeSlug}
              onChange={(e) => setOfficeSlug(e.target.value)}
            >
              <option value="">
                {choose({ bn: "অফিস বেছে নিন…", en: "Choose an office…" })}
              </option>
              {offices.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {choose({ bn: o.nameBn ?? o.name_bn, en: o.nameEn ?? o.name_en })}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {officeDetail?.services && (
            <ServicePriceList services={officeDetail.services} />
          )}
        </section>
      )}
    </section>
  );
}
