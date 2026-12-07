import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { localDigits, formatDateTime } from "./ui/fmt.js";
import { alertText } from "./OwnerOperations.js";

/**
 * W-020: platform health for the System Owner — read-only indicators.
 * Database latency + migration status, scanner heartbeat + queue,
 * SMS/email/OTP/payment provider status, backup and maintenance state,
 * and system alerts. Nothing here changes configuration: backup and
 * maintenance are reported as absent because no mechanism exists in
 * the product (see the API response notes), never shown as healthy.
 */
const PROVIDER_NAMES: Record<string, { bn: string; en: string }> = {
  log: { bn: "লগ (পরীক্ষামূলক)", en: "Log (test)" },
  smtp: { bn: "ইমেইল সার্ভার (SMTP)", en: "Mail server (SMTP)" },
  http: { bn: "ওয়েব গেটওয়ে (HTTP)", en: "Web gateway (HTTP)" },
  none: { bn: "নেই", en: "None" },
  disabled: { bn: "নিষ্ক্রিয়", en: "Disabled" },
  console: { bn: "কনসোল লগ", en: "Console log" },
};
const ENV_NAMES: Record<string, { bn: string; en: string }> = {
  production: { bn: "প্রোডাকশন", en: "Production" },
  development: { bn: "ডেভেলপমেন্ট", en: "Development" },
  test: { bn: "টেস্ট", en: "Test" },
};
function friendlyProvider(raw: unknown): string {
  const key = String(raw ?? "").trim().toLowerCase();
  if (!key) return "—";
  if (PROVIDER_NAMES[key]) return choose(PROVIDER_NAMES[key]);
  return choose({ bn: "কনফিগার করা প্রোভাইডার", en: "Configured provider" });
}
function providerLine(p: any, label: { bn: string; en: string }) {
  if (!p) return null;
  const state = !p.available
    ? choose({ bn: "কনফিগার করা হয়নি", en: "Not configured" })
    : p.logOnly
      ? choose({ bn: "শুধু লগ — কিছু পাঠানো হচ্ছে না", en: "Log only — sends nothing" })
      : choose({ bn: "চালু", en: "Live" });
  return (
    <li>
      <strong>{choose(label)}</strong>: {friendlyProvider(p.provider)} · {state}
    </li>
  );
}

export function OwnerPlatformHealth() {
  const [language] = useLanguage();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/platform-health")
      .then(setData)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (error)
    return (
      <p className="notice error" role="alert">
        {error}
      </p>
    );
  if (!data) return null;
  const d = data;
  const scannerTone =
    d.scanner.status === "ok" ? "ok" : d.scanner.status === "stale" ? "warn" : "bad";
  return (
    <section className="panel owner-platform-health" aria-labelledby="platform-health-title">
      <h3 id="platform-health-title">
        {choose({ bn: "প্ল্যাটফর্মের স্বাস্থ্য", en: "Platform health" })}
      </h3>
      <p className="hint">
        {choose({
          bn: "শুধু দেখার জন্য — এই পৃষ্ঠা থেকে কোনো সেটিং বদলানো যায় না।",
          en: "Read-only — no setting can be changed from this page.",
        })}
      </p>
      {d.alerts.length === 0 ? (
        <p className="notice" role="status" data-testid="platform-health-ok">
          {choose({ bn: "সব ঠিক আছে — কোনো সতর্কতা নেই।", en: "All clear — no alerts." })}
        </p>
      ) : (
        <ul className="operations-alerts">
          {d.alerts.map((a: any) => (
            <li
              key={a.code}
              className={a.severity === "critical" ? "error" : "notice"}
              role={a.severity === "critical" ? "alert" : "status"}
            >
              {alertText(a)}
            </li>
          ))}
        </ul>
      )}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">{choose({ bn: "ডাটাবেস", en: "Database" })}</div>
          <div className="kpi-value">
            {localDigits(String(d.database.latencyMs), language)} ms
          </div>
          <div className="kpi-caption">
            {choose({
              bn: `${localDigits(String(d.database.migrationsApplied), language)}টি মাইগ্রেশন · সর্বশেষ ${d.database.latestMigration ?? "—"}`,
              en: `${d.database.migrationsApplied} migrations · latest ${d.database.latestMigration ?? "—"}`,
            })}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{choose({ bn: "স্ক্যানার", en: "Scanner" })}</div>
          <div className="kpi-value">
            {scannerTone === "ok"
              ? choose({ bn: "চালু", en: "Running" })
              : scannerTone === "warn"
                ? choose({ bn: "সাড়া মিলছে না", en: "No recent heartbeat" })
                : choose({ bn: "বন্ধ", en: "Offline" })}
          </div>
          <div className="kpi-caption">
            {choose({
              bn: `অপেক্ষায় ${localDigits(String(d.scanner.waiting + d.scanner.scanning), language)} · ত্রুটি ${localDigits(String(d.scanner.errors), language)} · শেষ সাড়া ${d.scanner.heartbeatMinutesAgo == null ? "—" : `${localDigits(String(d.scanner.heartbeatMinutesAgo), language)} মিনিট আগে`}`,
              en: `Waiting ${d.scanner.waiting + d.scanner.scanning} · errors ${d.scanner.errors} · last heartbeat ${d.scanner.heartbeatMinutesAgo == null ? "—" : `${d.scanner.heartbeatMinutesAgo} min ago`}`,
            })}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{choose({ bn: "অ্যাপ সংস্করণ", en: "App version" })}</div>
          <div className="kpi-value">
            {d.app?.version && d.app.version !== "unknown"
              ? localDigits(String(d.app.version), language)
              : "—"}
          </div>
          <div className="kpi-caption">
            {choose({
              bn: `নোড ${localDigits(String(d.app.node ?? "—"), language)} · ${ENV_NAMES[String(d.app.environment ?? "").toLowerCase()] ? choose(ENV_NAMES[String(d.app.environment).toLowerCase()]) : d.app.environment ?? "—"}`,
              en: `Node ${d.app.node ?? "—"} · ${ENV_NAMES[String(d.app.environment ?? "").toLowerCase()]?.en ?? d.app.environment ?? "—"}`,
            })}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{choose({ bn: "ব্যাকআপ", en: "Backup" })}</div>
          <div className="kpi-value">
            {d.backup?.inProductAvailable
              ? choose({ bn: "সেটিংসে উপলব্ধ", en: "Available in Settings" })
              : choose({ bn: "সার্ভার-স্তরীয়", en: "Server-level" })}
          </div>
          <div className="kpi-caption">
            {choose({
              bn: "সেটিংস ট্যাবে JSON ব্যাকআপ ও পুনরুদ্ধার চালু আছে; পূর্ণ ডাটাবেস ডাম্প অপারেটর কর্তৃক পরিচালিত।",
              en: "Office JSON backup/restore is available in Settings; full DB dumps are operator-run.",
            })}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{choose({ bn: "রক্ষণাবেক্ষণ মোড", en: "Maintenance mode" })}</div>
          <div className="kpi-value">
            {d.maintenance?.enabled
              ? choose({ bn: "চালু", en: "Enabled" })
              : choose({ bn: "বন্ধ", en: "Off" })}
          </div>
          <div className="kpi-caption">
            {d.maintenance?.enabled
              ? d.maintenance?.note ||
                choose({ bn: "সেটিংস থেকে বন্ধ করা যায়।", en: "Controlled in Settings." })
              : choose({
                  bn: "স্বাভাবিক সেবা চালু · সেটিংস থেকে চালু/বন্ধ করা যায়।",
                  en: "Normal service active · Toggle in Settings.",
                })}
          </div>
        </div>
      </div>
      <h4>{choose({ bn: "প্রোভাইডার", en: "Providers" })}</h4>
      <ul>
        {providerLine(d.providers.email, { bn: "ইমেইল", en: "Email" })}
        {providerLine(d.providers.sms, { bn: "এসএমএস", en: "SMS" })}
        {providerLine(d.providers.otp, { bn: "মোবাইল ওটিপি", en: "Mobile OTP" })}
        <li>
          <strong>{choose({ bn: "পেমেন্ট", en: "Payment" })}</strong>:{" "}
          {choose({
            bn: `${localDigits(String(d.providers.payment.officesConfigured), language)}টি অফিসে মার্চেন্ট কনফিগার করা · মোট ${localDigits(String(d.providers.payment.merchantsTotal), language)}টি · bKash এনভায়রনমেন্ট ${d.providers.payment.bkashEnvConfigured ? "চালু" : "বন্ধ"}`,
            en: `${d.providers.payment.officesConfigured} office(s) with a merchant configured · ${d.providers.payment.merchantsTotal} total · bKash env ${d.providers.payment.bkashEnvConfigured ? "on" : "off"}`,
          })}
        </li>
      </ul>
      <h4>{choose({ bn: "অপেক্ষমাণ সারি", en: "Pending queues" })}</h4>
      <ul>
        <li>
          {choose({ bn: "রিচার্জ", en: "Recharges" })}: {localDigits(String(d.queues.rechargesPending), language)}
        </li>
        <li>
          {choose({ bn: "অফিস অ্যাকাউন্ট অনুরোধ", en: "Office account requests" })}:{" "}
          {localDigits(String(d.queues.officeAccountRequestsPending), language)}
        </li>
        <li>
          {choose({ bn: "অফিস অন্তর্ভুক্তির অনুরোধ", en: "Office inclusion requests" })}:{" "}
          {localDigits(String(d.queues.officeInclusionRequestsOpen), language)}
        </li>
        <li>
          {choose({ bn: "ফেরতের সিদ্ধান্তের অপেক্ষায়", en: "Refunds awaiting decision" })}:{" "}
          {localDigits(String(d.queues.refundsAwaitingDecision), language)}
        </li>
        <li>
          {choose({ bn: "চলমান ফেরত", en: "Refunds in progress" })}:{" "}
          {localDigits(String(d.queues.refundsInProgress), language)}
        </li>
      </ul>
      <p className="hint">
        {choose({
          bn: "যাচাই করা হয়েছে",
          en: "Checked at",
        })}{" "}
        {formatDateTime(d.checkedAt, language)}
      </p>
    </section>
  );
}
