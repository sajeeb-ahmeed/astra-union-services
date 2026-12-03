import { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";

/**
 * W-010: owner-visible notification provider health. Fetches the read-only
 * GET /owner/notification-health once: per channel (email, SMS, mobile
 * OTP) the configured provider, and whether it is the log provider — a
 * log provider records messages locally and sends nothing, so it is
 * shown as "Log only", never as live. Until the fetch resolves — or if
 * it fails — the card shows a loading dash, never a confident "ready".
 * No secrets, hosts, or message contents are ever rendered.
 */
type Channel = { provider: string | null; available: boolean; logOnly: boolean };
type Health = {
  email: Channel;
  sms: Channel;
  otp: Channel;
  readyForLive: boolean;
  warnings: string[];
};

function channelState(channel: Channel): string {
  if (!channel.available)
    return choose({ bn: "কনফিগার করা হয়নি", en: "Not configured" });
  if (channel.logOnly)
    return choose({ bn: "শুধু লগ — কিছু পাঠায় না", en: "Log only — sends nothing" });
  return choose({ bn: "চালু", en: "Live" });
}

export function NotificationHealthCard() {
  // Subscribe to language changes so choose() re-renders on switch.
  useLanguage();
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api("/owner/notification-health")
      .then((r: any) => {
        if (live) setHealth(r);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <section className="panel notification-health" aria-labelledby="notification-health-title">
      <h3 id="notification-health-title">
        {choose({ bn: "বিজ্ঞপ্তি প্রোভাইডার", en: "Notification providers" })}
      </h3>
      {health === null ? (
        <p>{failed ? choose({ bn: "প্রোভাইডারের অবস্থা লোড করা যায়নি।", en: "Provider status could not be loaded." }) : "—"}</p>
      ) : (
        <>
          <p>
            {health.readyForLive
              ? choose({ bn: "লাইভ বিজ্ঞপ্তির জন্য প্রস্তুত।", en: "Ready for live notifications." })
              : choose({ bn: "লাইভ বিজ্ঞপ্তির জন্য প্রস্তুত নয়।", en: "Not ready for live notifications." })}
          </p>
          <ul>
            <li>
              {choose({ bn: "ইমেইল", en: "Email" })}: {health.email.provider ?? "—"} —{" "}
              {channelState(health.email)}
            </li>
            <li>
              {choose({ bn: "এসএমএস", en: "SMS" })}: {health.sms.provider ?? "—"} —{" "}
              {channelState(health.sms)}
            </li>
            <li>
              {choose({ bn: "মোবাইল ওটিপি", en: "Mobile OTP" })}: {health.otp.provider ?? "—"} —{" "}
              {channelState(health.otp)}
            </li>
          </ul>
          {health.warnings.length > 0 && (
            <ul>
              {health.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          )}
          <TestEmail />
        </>
      )}
    </section>
  );
}

/** Part D #3: one test email to check the SMTP settings (owner only). */
function TestEmail() {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sent: boolean; provider: string | null; reason?: string } | null>(null);
  const [error, setError] = useState("");
  return (
    <form
      className="notification-test-email"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        setResult(null);
        api("/owner/notification-health/test-email", "POST", { to: to.trim() })
          .then((r: any) => setResult(r))
          .catch((err) => setError((err as Error).message))
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor="notification-test-email-to">
        {choose({ bn: "পরীক্ষামূলক ইমেইল পাঠান", en: "Send a test email" })}
      </label>
      <input
        id="notification-test-email-to"
        type="email"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        placeholder="owner@example.com"
        required
      />
      <button disabled={busy || !to.trim()}>{choose({ bn: "পাঠান", en: "Send" })}</button>
      {result && (
        <p role="status" className={result.sent ? "notice" : "error"}>
          {result.sent
            ? result.provider === "log"
              ? choose({ bn: "শুধু লগে লেখা হয়েছে — আসল ইমেইল যায়নি (SMTP সেট করুন)।", en: "Written to the log only — no real email was sent (set SMTP)." })
              : choose({ bn: "ইমেইল পাঠানো হয়েছে — ইনবক্স দেখুন।", en: "Email sent — check the inbox." })
            : `${choose({ bn: "পাঠানো যায়নি", en: "Not sent" })}: ${result.reason ?? "—"}`}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}
