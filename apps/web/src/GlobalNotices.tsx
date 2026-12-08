import { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { formatDate, localDigits } from "./ui/fmt.js";
import "./global-notices.css";

/**
 * Phase 3E (§3.8 + §3.7): the portal-wide surfaces of the owner's global notices
 * and public coupons.
 *
 * GlobalNoticeBanner renders the notices the owner has live right now
 * (GET /global-notices) as a banner strip; it renders nothing when there are
 * none, so the portal is unchanged until the owner publishes one. It is mounted
 * in the public shell, the citizen portal and the signed-in workspace, per the
 * plan: "shown as a portal-wide banner (homepage + dashboards)".
 *
 * PublicOffers renders the coupons the owner chose to make public
 * (GET /public/coupons) as an offers section on the homepage. Hidden coupons are
 * never listed — they work only for an office that knows the code.
 */
type GlobalNotice = {
  id: string;
  titleBn: string;
  titleEn: string;
  bodyBn: string;
  bodyEn: string;
  linkUrl: string | null;
};
type PublicCoupon = {
  code: string;
  discountKind: "percent" | "fixed";
  discountValue: number;
  appliesTo: "subscription" | "topup" | "both";
  planId: string | null;
  validUntil: string | null;
};

export function GlobalNoticeBanner() {
  const [language] = useLanguage();
  const [notices, setNotices] = useState<GlobalNotice[]>([]);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    api("/global-notices")
      .then((r) => {
        if (!active) return;
        setNotices(Array.isArray(r?.items) ? r.items : []);
        setFailed(false);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [reloadKey]);
  // R19/F7: a failed banner load is visible (small, muted) with a retry —
  // never a silent empty strip.
  if (failed && !notices.length)
    return (
      <div className="du-global-notices" role="region" aria-label={choose({ bn: "ঘোষণা", en: "Announcements" })}>
        <article className="du-global-notice">
          <span>{choose({ bn: "ঘোষণাগুলো লোড করা যায়নি।", en: "Announcements could not be loaded." })}</span>
          <button type="button" className="text-button" onClick={() => setReloadKey((k) => k + 1)}>
            {choose({ bn: "আবার চেষ্টা করুন", en: "Try again" })}
          </button>
        </article>
      </div>
    );
  if (!notices.length) return null;
  // Part 2 Z1: notices that read identically (same title, text and link in the
  // current language) show once, with a count —
  // distinct notices are never hidden.
  const groups: Array<{ n: GlobalNotice; count: number }> = [];
  for (const n of notices) {
    const shown = (x: GlobalNotice) => `${choose({ bn: x.titleBn, en: x.titleEn })}|${choose({ bn: x.bodyBn, en: x.bodyEn })}|${x.linkUrl ?? ""}`;
    const same = groups.find((g) => shown(g.n) === shown(n));
    if (same) same.count += 1;
    else groups.push({ n, count: 1 });
  }
  return (
    <div className="du-global-notices" role="region" aria-label={choose({ bn: "ঘোষণা", en: "Announcements" })}>
      {groups.map(({ n, count }) => (
        <article className="du-global-notice" key={n.id}>
          <strong>{choose({ bn: n.titleBn, en: n.titleEn })}</strong>
          {count > 1 ? <span className="du-global-notice-count">×{localDigits(count, language)}</span> : null}
          <span>{choose({ bn: n.bodyBn, en: n.bodyEn })}</span>
          {n.linkUrl && (
            <a href={n.linkUrl} target="_blank" rel="noreferrer">
              {choose({ bn: "বিস্তারিত", en: "Details" })}
            </a>
          )}
        </article>
      ))}
    </div>
  );
}

export function PublicOffers() {
  const [language] = useLanguage();
  const [offers, setOffers] = useState<PublicCoupon[]>([]);
  useEffect(() => {
    let active = true;
    api("/public/coupons")
      .then((r) => active && setOffers(Array.isArray(r?.items) ? r.items : []))
      .catch(() => active && setOffers([]));
    return () => {
      active = false;
    };
  }, []);
  if (!offers.length) return null;
  const scope = (o: PublicCoupon) =>
    o.appliesTo === "subscription"
      ? choose({ bn: "সাবস্ক্রিপশন কেনায়", en: "On subscription purchases" })
      : o.appliesTo === "topup"
        ? choose({ bn: "ক্রেডিট টপ-আপে", en: "On credit top-ups" })
        : choose({ bn: "সাবস্ক্রিপশন ও টপ-আপে", en: "On subscriptions and top-ups" });
  return (
    <section className="du-public-offers" aria-label={choose({ bn: "অফার", en: "Offers" })}>
      <h2>{choose({ bn: "অফিসগুলোর জন্য অফার", en: "Offers for offices" })}</h2>
      <div className="du-public-offer-list">
        {offers.map((o) => (
          <article className="du-public-offer" key={o.code}>
            <code>{o.code}</code>
            <strong>
              {o.discountKind === "percent"
                ? choose({ bn: `${o.discountValue}% ছাড়`, en: `${o.discountValue}% off` })
                : choose({
                    bn: `৳${(o.discountValue / 100).toLocaleString("en-IN")} ছাড়`,
                    en: `BDT ${(o.discountValue / 100).toLocaleString("en-IN")} off`,
                  })}
            </strong>
            <span>{scope(o)}</span>
            {o.validUntil && (
              <span>
                {choose({ bn: "মেয়াদ", en: "Valid until" })}:{" "}
                {/* R30 (MINOR 7h): long month name in the reader's locale
                    — "৫ জানুয়ারি ২০২৭", never the ambiguous ০৫/০১/২০২৭. */}
                {formatDate(o.validUntil, language)}
              </span>
            )}
          </article>
        ))}
      </div>
      <p>
        {choose({
          bn: "অফিসের বিলিং প্যানেল থেকে অর্ডারের সময় কোডটি ব্যবহার করুন।",
          en: "Use the code when ordering from your office billing panel.",
        })}
      </p>
    </section>
  );
}
