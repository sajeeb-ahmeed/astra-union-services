import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { ownerAuditActionLabel, ownerRoleLabel, ownerStateLabel } from "./OwnerUi.js";
import { localDigits, formatDateTime } from "./ui/fmt.js";

const label = (bn: string, en: string) => choose({ bn, en });

function Msg({ message, error }: { message: string; error: string }) {
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="working" role="status">
          {message}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// 1. Overview Hub: Live Counters, Global Search, Cross-Tenant View,
//    Certificate Emergency Cancel/Revoke, Money Report, Commission %, CSV/PDF
// ---------------------------------------------------------------------------

export function OwnerCommandHub() {
  const [language] = useLanguage();
  const [counters, setCounters] = useState<any>(null);
  const [searchQ, setSearchQ] = useState("");
  const [searchRes, setSearchRes] = useState<any>(null);
  const [viewKind, setViewKind] = useState<"applications" | "citizens" | "certificates">("applications");
  const [viewQ, setViewQ] = useState("");
  const [viewRows, setViewRows] = useState<any[]>([]);
  const [revokeReason, setRevokeReason] = useState("জরুরি প্রশাসনিক বাতিলকরণ");
  const [money, setMoney] = useState<any>(null);
  const [commissionInput, setCommissionInput] = useState("5");
  const [commissionReason, setCommissionReason] = useState("প্ল্যাটফর্ম কমিশন নীতি হালনাগাদ");
  const [applyAllComm, setApplyAllComm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const loadAll = async () => {
    try {
      const [c, m, v] = await Promise.all([
        api("/owner/live-counters"),
        api("/owner/money-report"),
        api(`/owner/view?kind=${viewKind}&limit=25`),
      ]);
      setCounters(c);
      setMoney(m);
      setCommissionInput(String((Number(m?.defaultCommissionBps ?? 500) / 100).toFixed(2)));
      setViewRows(v.items ?? []);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      api("/owner/live-counters").then(setCounters).catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadView = async (kind = viewKind, q = viewQ) => {
    try {
      const r = await api(`/owner/view?kind=${kind}&q=${encodeURIComponent(q)}&limit=30`);
      setViewRows(r.items ?? []);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQ.trim()) return;
    setBusy(true);
    try {
      const r = await api(`/owner/global-search?q=${encodeURIComponent(searchQ.trim())}`);
      setSearchRes(r);
      setErr("");
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revokeCertificate = async (certId: string) => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/certificates/${certId}/revoke`, "POST", {
        reason: revokeReason.trim() || "Owner emergency revoke",
      });
      setMsg(label("সনদ বাতিল (Revoke) সম্পন্ন হয়েছে।", "Certificate revoked."));
      await loadView("certificates", viewQ);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveCommission = async () => {
    const pct = Number(commissionInput);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setErr(label("কমিশন ০ থেকে ১০০%-এর মধ্যে হতে হবে।", "Commission % must be between 0 and 100."));
      return;
    }
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/commission", "PUT", {
        defaultBps: Math.round(pct * 100),
        applyToAllServices: applyAllComm,
        reason: commissionReason.trim() || "Commission updated",
      });
      setMsg(label("কমিশন হার সংরক্ষণ হয়েছে।", "Commission rate saved."));
      await loadAll();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const fmtTk = (minor: unknown) =>
    `৳${localDigits((Number(minor ?? 0) / 100).toFixed(2), language)}`;

  return (
    <section className="panel" data-testid="owner-command-hub">
      <h3>{label("লাইভ কাউন্টার, গ্লোবাল সার্চ ও আর্থিক প্রতিবেদন", "Live counters, global search & financial reports")}</h3>
      <Msg message={msg} error={err} />

      {counters && (
        <div className="kpi-grid" data-testid="owner-live-counters">
          <div className="kpi-card">
            <div className="kpi-label">{label("সক্রিয় সেশন", "Active sessions")}</div>
            <div className="kpi-value">{localDigits(String(counters.activeSessions ?? 0), language)}</div>
            <div className="kpi-caption">{label("সক্রিয় ইউজার", "Active users")}: {localDigits(String(counters.activeUsers ?? 0), language)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{label("আজকের আবেদন / সনদ", "Today apps / issued")}</div>
            <div className="kpi-value">
              {localDigits(String(counters.todayApplications ?? 0), language)} / {localDigits(String(counters.todayCertificates ?? 0), language)}
            </div>
            <div className="kpi-caption">{label("অপেক্ষমাণ আবেদন", "Pending")}: {localDigits(String(counters.pendingApplications ?? 0), language)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{label("মোট আবেদন ফি সংগ্রহ", "Apply revenue")}</div>
            <div className="kpi-value">{fmtTk(counters.applyPaymentsTotalMinor)}</div>
            <div className="kpi-caption">{label("প্ল্যাটফর্ম কমিশন", "Commission")}: {fmtTk(counters.totalCommissionMinor)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">{label("সক্রিয় ইউনিয়ন", "Active unions")}</div>
            <div className="kpi-value">
              {localDigits(String(counters.activeUnions ?? 0), language)} / {localDigits(String(counters.totalUnions ?? 0), language)}
            </div>
            <div className="kpi-caption">{label("রিচার্জ অপেক্ষমাণ", "Pending topups")}: {localDigits(String(counters.pendingRecharges ?? 0), language)}</div>
          </div>
        </div>
      )}

      <div style={{ marginTop: "1rem", display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
        <form onSubmit={(e) => void runSearch(e)} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="search"
            data-testid="owner-global-search-input"
            placeholder={label("ইউনিয়ন, ইউজার, সনদ নম্বর বা আবেদন খুঁজুন…", "Search union, user, certificate or application…")}
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
          />
          <button type="submit" disabled={busy || !searchQ.trim()} data-testid="owner-global-search-btn">
            {label("গ্লোবাল সার্চ", "Global search")}
          </button>
        </form>
        <button type="button" className="secondary" onClick={() => void loadAll()}>
          {label("রিফ্রেশ", "Refresh")}
        </button>
        <a className="button secondary" href="/api/v1/owner/reports/export?type=money&format=csv" download>
          {label("Excel (CSV) ডাউনলোড", "Export Excel (CSV)")}
        </a>
        <a className="button secondary" href="/api/v1/owner/reports/export?type=money&format=pdf" download>
          {label("PDF রিপোর্ট", "Export PDF")}
        </a>
      </div>

      {searchRes && (
        <div className="panel" style={{ marginTop: "0.75rem" }} data-testid="owner-global-search-results">
          <h4>{label("গ্লোবাল সার্চ ফলাফল", "Global search results")}</h4>
          <p className="hint">
            {label("ইউনিয়ন", "Unions")}: {(searchRes.tenants ?? []).length} ·{" "}
            {label("ইউজার", "Users")}: {(searchRes.users ?? []).length} ·{" "}
            {label("আবেদন", "Applications")}: {(searchRes.applications ?? []).length} ·{" "}
            {label("সনদ", "Certificates")}: {(searchRes.certificates ?? []).length} ·{" "}
            {label("নাগরিক", "Citizens")}: {(searchRes.citizens ?? []).length}
          </p>
          {(searchRes.tenants ?? []).map((t: any) => (
            <div key={t.id}>🏛️ {t.nameBn} ({t.slug}) — <strong>{t.status}</strong></div>
          ))}
          {(searchRes.users ?? []).map((u: any) => (
            <div key={u.id}>👤 {u.displayName} ({u.email}) — <strong>{u.platformRole}</strong></div>
          ))}
          {(searchRes.certificates ?? []).map((c: any) => (
            <div key={c.id}>📄 {c.number} ({c.tenantSlug}) — <strong>{c.status}</strong></div>
          ))}
        </div>
      )}

      {money && (
        <details open style={{ marginTop: "1rem" }} data-testid="owner-money-report">
          <summary><strong>{label("আর্থিক ও কমিশন প্রতিবেদন (Money Report)", "Money & commission report")}</strong></summary>
          <div className="kpi-grid" style={{ marginTop: "0.5rem" }}>
            <div className="kpi-card">
              <div className="kpi-label">{label("অনুমোদিত রিচার্জ", "Approved recharges")}</div>
              <div className="kpi-value">{fmtTk(money.recharges?.approvedMinor)}</div>
              <div className="kpi-caption">{label("অপেক্ষমাণ", "Pending")}: {fmtTk(money.recharges?.pendingMinor)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{label("আবেদন ফি (মোট / কমিশন)", "Apply total / commission")}</div>
              <div className="kpi-value">{fmtTk(money.applyPayments?.totalMinor)}</div>
              <div className="kpi-caption">{label("কমিশন", "Commission")}: {fmtTk(money.applyPayments?.commissionMinor)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{label("রিফান্ড / উত্তোলন", "Refunds / withdrawals")}</div>
              <div className="kpi-value">{fmtTk(money.refunds?.settledMinor)}</div>
              <div className="kpi-caption">{label("অনুমোদিত উত্তোলন", "Approved payouts")}: {fmtTk(money.withdrawals?.approvedMinor)}</div>
            </div>
          </div>
          <div className="form-grid" style={{ marginTop: "0.75rem" }}>
            <label>
              {label("প্ল্যাটফর্ম কমিশন (%)", "Default commission (%)")}
              <input value={commissionInput} onChange={(e) => setCommissionInput(e.target.value)} />
            </label>
            <label>
              {label("কারণ", "Reason")}
              <input value={commissionReason} onChange={(e) => setCommissionReason(e.target.value)} />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <input type="checkbox" checked={applyAllComm} onChange={(e) => setApplyAllComm(e.target.checked)} />
              {label("সব ৪৭ সেবায় প্রয়োগ করুন", "Apply to all 47 services")}
            </label>
          </div>
          <button type="button" disabled={busy} onClick={() => void saveCommission()}>
            {label("কমিশন সংরক্ষণ", "Save commission")}
          </button>
        </details>
      )}

      <details style={{ marginTop: "1rem" }} data-testid="owner-cross-tenant-view">
        <summary><strong>{label("ক্রস-টেন্যান্ট রেকর্ড ভিউ ও সনদ নিয়ন্ত্রণ (View & Revoke)", "Cross-tenant record view & certificate control")}</strong></summary>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
          <select value={viewKind} onChange={(e) => { const k = e.target.value as any; setViewKind(k); void loadView(k, viewQ); }}>
            <option value="applications">{label("আবেদন", "Applications")}</option>
            <option value="certificates">{label("সনদ (বাতিল সহ)", "Certificates (incl. Revoke)")}</option>
            <option value="citizens">{label("নাগরিক", "Citizens")}</option>
          </select>
          <input value={viewQ} onChange={(e) => setViewQ(e.target.value)} placeholder={label("রেফারেন্স / নাম…", "Reference / name…")} />
          <button type="button" className="secondary" onClick={() => void loadView(viewKind, viewQ)}>{label("খুঁজুন", "Filter")}</button>
          {viewKind === "certificates" && (
            <input value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} placeholder={label("বাতিলের কারণ", "Revoke reason")} />
          )}
        </div>
        <div className="table-wrap" style={{ marginTop: "0.5rem" }}>
          <table>
            <thead>
              <tr>
                <th>{label("রেফারেন্স / নম্বর", "Ref / Number")}</th>
                <th>{label("অফিস", "Office")}</th>
                <th>{label("বিবরণ", "Summary")}</th>
                <th>{label("কার্যক্রম", "Action")}</th>
              </tr>
            </thead>
            <tbody>
              {viewRows.map((row: any) => (
                <tr key={row.id}>
                  <td>{row.number ?? row.reference ?? row.syntheticReference}</td>
                  <td>{row.tenantNameEn ?? row.tenantSlug}</td>
                  <td>{row.citizenNameBn ?? row.fullNameBn ?? ownerStateLabel(row.state ?? row.status)}</td>
                  <td>
                    {viewKind === "certificates" && row.status === "ISSUED" && (
                      <button type="button" className="secondary" disabled={busy} onClick={() => void revokeCertificate(row.id)}>
                        {label("বাতিল (Revoke)", "Revoke")}
                      </button>
                    )}
                    {viewKind === "certificates" && row.status === "REVOKED" && label("বাতিলকৃত", "Revoked")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. Service On/Off (Global & Per-Union) + Citizen Charter Delivery Days
// ---------------------------------------------------------------------------

export function OwnerServiceControlPanel({ tenants }: { tenants: any[] }) {
  const [language] = useLanguage();
  const [tenantId, setTenantId] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [charterDraft, setCharterDraft] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async (tid = tenantId) => {
    try {
      const r = await api(`/owner/services/controls${tid ? `?tenantId=${tid}` : ""}`);
      setItems(r.items ?? []);
      setCharterDraft(
        Object.fromEntries(
          (r.items ?? []).map((x: any) => [x.serviceNo, String(x.effectiveCharterDays ?? 7)]),
        ),
      );
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load(tenantId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const updateService = async (serviceNo: number, enabled: boolean, charterDays?: number) => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/services/${serviceNo}/control`, "PUT", {
        ...(tenantId ? { tenantId } : {}),
        enabled,
        ...(charterDays ? { charterDays } : {}),
        reason: tenantId ? "ইউনিয়ন সেবা নিয়ন্ত্রণ হালনাগাদ" : "গ্লোবাল সেবা নিয়ন্ত্রণ হালনাগাদ",
      });
      setMsg(label("সেবা নিয়ন্ত্রণ ও সনদ-দিন সংরক্ষণ হয়েছে।", "Service control and charter days updated."));
      await load(tenantId);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" data-testid="owner-service-controls">
      <h3>{label("সেবা চালু/বন্ধ ও নাগরিক সনদ-দিন (Global & Per-Union)", "Service On/Off & delivery charter days")}</h3>
      <Msg message={msg} error={err} />
      <label>
        {label("স্কোপ (সব ইউনিয়ন অথবা নির্দিষ্ট অফিস)", "Scope (Global or specific union)")}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} data-testid="service-control-scope">
          <option value="">{label("গ্লোবাল (সব ইউনিয়ন)", "Global (all unions)")}</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {label(t.nameBn ?? t.slug, t.nameEn ?? t.slug)}
            </option>
          ))}
        </select>
      </label>
      <details style={{ marginTop: "0.75rem" }}>
        <summary>{label("৪৭টি সেবার চালু/বন্ধ ও ডেলিভারি দিন দেখুন", "Show all 47 services toggle & charter days")}</summary>
        <div className="table-wrap" style={{ marginTop: "0.5rem" }}>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{label("সেবা", "Service")}</th>
                <th>{label("অবস্থা", "Status")}</th>
                <th>{label("ডেলিভারি দিন", "Charter days")}</th>
                <th>{label("সংরক্ষণ", "Save")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => {
                const enabled = tenantId ? (s.unionEnabled ?? s.globalEnabled) : s.globalEnabled;
                return (
                  <tr key={s.serviceNo}>
                    <td>{localDigits(String(s.serviceNo), language)}</td>
                    <td>{label(s.nameBn, s.nameEn)}</td>
                    <td>{enabled ? label("চালু", "ON") : label("বন্ধ", "OFF")}</td>
                    <td>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        style={{ width: "4.5rem" }}
                        value={charterDraft[s.serviceNo] ?? "7"}
                        onChange={(e) => setCharterDraft({ ...charterDraft, [s.serviceNo]: e.target.value })}
                      />
                    </td>
                    <td style={{ display: "flex", gap: "0.4rem" }}>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => void updateService(s.serviceNo, !enabled, Number(charterDraft[s.serviceNo] ?? 7))}
                      >
                        {enabled ? label("বন্ধ করুন", "Turn OFF") : label("চালু করুন", "Turn ON")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateService(s.serviceNo, enabled, Number(charterDraft[s.serviceNo] ?? 7))}
                      >
                        {label("দিন সংরক্ষণ", "Save days")}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. Global User Control (Create, Hold/Resume/Block/Approve, Password Reset,
//    Proshashonik ID Control & Service Permissions)
// ---------------------------------------------------------------------------

export function OwnerUserControlPanel({ tenants }: { tenants: any[] }) {
  const [language] = useLanguage();
  const [users, setUsers] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [newUser, setNewUser] = useState({
    email: "",
    displayName: "",
    password: "",
    platformRole: "standard" as "standard" | "owner",
    tenantId: "",
    officeRole: "staff" as "staff" | "admin" | "reviewer" | "approver" | "citizen",
    reason: "ওনার ড্যাশবোর্ড থেকে তৈরি অ্যাকাউন্ট",
  });
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetPwd, setResetPwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      const p = new URLSearchParams({
        ...(query.trim() ? { q: query.trim() } : {}),
        ...(roleFilter ? { role: roleFilter } : {}),
        limit: "80",
      });
      const r = await api(`/owner/users?${p}`);
      setUsers(r.items ?? []);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
    if (!newUser.tenantId && tenants.length) {
      setNewUser((u) => ({ ...u, tenantId: tenants[0].id }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenants]);

  const act = async (userId: string, action: "hold" | "resume" | "block" | "approve") => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/users/${userId}/control`, "PATCH", {
        action,
        reason: `Owner user control: ${action}`,
      });
      setMsg(label("অ্যাকাউন্টের অবস্থা হালনাগাদ হয়েছে।", "Account status updated."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/users", "POST", {
        email: newUser.email.trim(),
        displayName: newUser.displayName.trim(),
        password: newUser.password,
        platformRole: newUser.platformRole,
        ...(newUser.platformRole === "standard"
          ? { tenantId: newUser.tenantId, officeRole: newUser.officeRole }
          : {}),
        reason: newUser.reason.trim() || "Owner created user",
      });
      setNewUser((u) => ({ ...u, email: "", displayName: "", password: "" }));
      setMsg(label("নতুন ইউজার তৈরি হয়েছে।", "User account created."));
      await load();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (userId: string) => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/users/${userId}/reset-password`, "POST", {
        newPassword: resetPwd,
        reason: "Owner password reset",
      });
      setResetTarget(null);
      setResetPwd("");
      setMsg(label("পাসওয়ার্ড রিসেট সম্পন্ন ও পূর্বের সেশন বাতিল হয়েছে।", "Password reset and sessions cleared."));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" data-testid="owner-user-control">
      <h3>{label("গ্লোবাল ইউজার ও প্রশাসনিক আইডি নিয়ন্ত্রণ (Hold/Resume/Block/Reset)", "User & Proshashonik ID control")}</h3>
      <Msg message={msg} error={err} />

      <details style={{ marginBottom: "0.75rem" }}>
        <summary><strong>{label("+ নতুন ইউজার / কর্মকর্তা তৈরি করুন", "+ Create user / officer account")}</strong></summary>
        <form onSubmit={(e) => void createUser(e)} className="form-grid" style={{ marginTop: "0.5rem" }}>
          <label>{label("নাম", "Name")}<input required value={newUser.displayName} onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })} /></label>
          <label>{label("ইমেইল", "Email")}<input type="email" required value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} /></label>
          <label>{label("পাসওয়ার্ড (১০+ অক্ষর)", "Password (10+ chars)")}<input type="password" autoComplete="new-password" name="new-user-password" required minLength={10} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} /></label>
          <label>{label("অফিস", "Office")}
            <select value={newUser.tenantId} onChange={(e) => setNewUser({ ...newUser, tenantId: e.target.value })}>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.nameEn || t.slug}</option>)}
            </select>
          </label>
          <label>{label("ভূমিকা", "Role")}
            <select value={newUser.officeRole} onChange={(e) => setNewUser({ ...newUser, officeRole: e.target.value as any })}>
              <option value="staff">{ownerRoleLabel("staff")}</option>
              <option value="admin">{ownerRoleLabel("admin")}</option>
              <option value="reviewer">{ownerRoleLabel("reviewer")}</option>
              <option value="approver">{ownerRoleLabel("approver")}</option>
              <option value="finance">{ownerRoleLabel("finance")}</option>
              <option value="citizen">{ownerRoleLabel("citizen")}</option>
            </select>
          </label>
          <button type="submit" disabled={busy}>{label("অ্যাকাউন্ট তৈরি", "Create user")}</button>
        </form>
      </details>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={label("নাম বা ইমেইল…", "Name or email…")} />
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">{label("সব ভূমিকা", "All roles")}</option>
          <option value="staff">{ownerRoleLabel("staff")}</option>
          <option value="approver">{ownerRoleLabel("approver")}</option>
          <option value="reviewer">{ownerRoleLabel("reviewer")}</option>
          <option value="admin">{ownerRoleLabel("admin")}</option>
          <option value="finance">{ownerRoleLabel("finance")}</option>
          <option value="citizen">{ownerRoleLabel("citizen")}</option>
        </select>
        <button type="button" className="secondary" onClick={() => void load()}>{label("খুঁজুন", "Filter")}</button>
        <a className="button secondary" href="/api/v1/owner/reports/export?type=users&format=csv" download>
          {label("ইউজার CSV", "Users CSV")}
        </a>
      </div>

      <details style={{ marginTop: "0.5rem" }}>
        <summary><strong>{label("সকল ইউজার তালিকা ও হোল্ড/রিসেট নিয়ন্ত্রণ", "Users directory & hold/reset controls")} ({localDigits(String(users.length), language)})</strong></summary>
        <div className="table-wrap" style={{ marginTop: "0.5rem" }}>
          <table>
            <thead>
              <tr>
                <th>{label("নাম ও ইমেইল", "User")}</th>
                <th>{label("অফিস ও ভূমিকা", "Office & role")}</th>
                <th>{label("অবস্থা", "Status")}</th>
                <th>{label("নিয়ন্ত্রণ", "Controls")}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.displayName}<br /><small>{u.email}</small></td>
                  <td>{u.tenantNameEn ?? ownerRoleLabel(u.platformRole)} · <strong>{ownerRoleLabel(u.officeRole ?? u.platformRole)}</strong></td>
                  <td>{u.active ? label("সক্রিয়", "Active") : label("হোল্ড/স্থগিত", "Held/Blocked")}</td>
                  <td style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                    {u.active ? (
                      <button type="button" className="secondary" disabled={busy} onClick={() => void act(u.id, "hold")}>
                        {label("হোল্ড", "Hold")}
                      </button>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => void act(u.id, "resume")}>
                        {label("রিজিউম", "Resume")}
                      </button>
                    )}
                    <button type="button" className="secondary" disabled={busy} onClick={() => { setResetTarget(u.id); setResetPwd(""); }}>
                      {label("পাসওয়ার্ড রিসেট", "Reset pwd")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {resetTarget && (
        <div className="panel" style={{ marginTop: "0.75rem" }}>
          <label>
            {label("নতুন পাসওয়ার্ড (কমপক্ষে ১০ অক্ষর)", "New password (min 10 chars)")}
            <input type="password" autoComplete="new-password" name="reset-password" value={resetPwd} onChange={(e) => setResetPwd(e.target.value)} />
          </label>
          <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
            <button type="button" disabled={busy || resetPwd.length < 10} onClick={() => void submitReset(resetTarget)}>
              {label("রিসেট নিশ্চিত", "Confirm reset")}
            </button>
            <button type="button" className="secondary" onClick={() => setResetTarget(null)}>
              {label("বাতিল", "Cancel")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. Full Audit Log Explorer + Excel/PDF Export
// ---------------------------------------------------------------------------

const AUDIT_META_LABELS: Record<string, { bn: string; en: string }> = {
  reason: { bn: "কারণ", en: "Reason" },
  number: { bn: "সনদ নম্বর", en: "Certificate number" },
  email: { bn: "ইমেইল", en: "Email" },
  role: { bn: "ভূমিকা", en: "Role" },
  tenantId: { bn: "অফিস", en: "Office" },
  userId: { bn: "ব্যবহারকারী", en: "User" },
  serviceNo: { bn: "সেবা নম্বর", en: "Service no." },
  amountMinor: { bn: "পরিমাণ (পয়সা)", en: "Amount (poisha)" },
  ip: { bn: "আইপি", en: "IP" },
};
function auditMetaText(metadata: any): string {
  if (!metadata || typeof metadata !== "object") return "—";
  const parts = Object.entries(metadata)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .slice(0, 6)
    .map(([k, v]) => {
      const name = AUDIT_META_LABELS[k] ? label(AUDIT_META_LABELS[k].bn, AUDIT_META_LABELS[k].en) : k.replace(/_/g, " ");
      const value = typeof v === "boolean" ? (v ? label("হ্যাঁ", "Yes") : label("না", "No")) : typeof v === "object" ? JSON.stringify(v) : String(v);
      return `${name}: ${value}`;
    });
  return parts.length ? parts.join(" · ") : "—";
}

export function OwnerAuditExplorer() {
  const [language] = useLanguage();
  const [logs, setLogs] = useState<any[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      // R36: fetch unfiltered and match locally against the Bangla/English
      // action labels the owner actually sees (the API filters by raw code,
      // so a Bangla filter could never match).
      const r = await api(`/owner/audit-logs?limit=200`);
      setLogs(r.items ?? []);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const needle = actionFilter.trim().toLowerCase();
  const visibleLogs = needle
    ? logs.filter((row) =>
        [row.action, ownerAuditActionLabel(row.action), row.actorRole, ownerRoleLabel(row.actorRole), auditMetaText(row.metadata)]
          .join(" ")
          .toLowerCase()
          .includes(needle),
      )
    : logs;

  return (
    <section className="panel" data-testid="owner-audit-explorer">
      <h3>{label("পূর্ণ নিরাপত্তা ও নিয়ন্ত্রণ অডিট লগ", "Security & owner control audit explorer")}</h3>
      {err && <p className="error" role="alert">{err}</p>}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
        <input value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} placeholder={label("বাংলা/English লেবেল বা কোড দিয়ে খুঁজুন…", "Search by Bangla/English label or code…")} aria-label={label("অডিট ফিল্টার", "Audit filter")} />
        <button type="button" className="secondary" onClick={() => void load()}>{label("রিফ্রেশ", "Refresh")}</button>
        <a className="button secondary" href="/api/v1/owner/reports/export?type=audit&format=csv" download>{label("অডিট CSV", "Export CSV")}</a>
        <a className="button secondary" href="/api/v1/owner/reports/export?type=audit&format=pdf" download>{label("অডিট PDF", "Export PDF")}</a>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{label("সময়", "Time")}</th>
              <th>{label("অ্যাকশন", "Action")}</th>
              <th>{label("ভূমিকা", "Actor role")}</th>
              <th>{label("বিবরণ", "Metadata")}</th>
            </tr>
          </thead>
          <tbody>
              {visibleLogs.map((row) => (
              <tr key={row.id}>
                <td>{formatDateTime(row.createdAt, language)}</td>
                <td>{ownerAuditActionLabel(row.action)}</td>
                <td>{ownerRoleLabel(row.actorRole)}</td>
                <td>
                  <small>{auditMetaText(row.metadata)}</small>
                  {row.metadata && Object.keys(row.metadata).length ? (
                    <details>
                      <summary><small>{label("কাঁচা তথ্য", "Raw data")}</small></summary>
                      <small><code>{JSON.stringify(row.metadata)}</code></small>
                    </details>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 5. Settings Extension: Notification Control + Templates, Maintenance + Banner + Logo,
//    Full Backup + Restore, Security Limits + IP Blocklist + Active Sessions
// ---------------------------------------------------------------------------

export function OwnerPlatformControlSettings() {
  useLanguage();
  const [notif, setNotif] = useState<any>(null);
  const [sys, setSys] = useState<any>(null);
  const [sec, setSec] = useState<any>(null);
  const [newIp, setNewIp] = useState("");
  const [newIpReason, setNewIpReason] = useState("সন্দেহজনক অনুরোধ ব্লক");
  const [restoreJson, setRestoreJson] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      const [n, sy, se] = await Promise.all([
        api("/owner/notifications/settings"),
        api("/owner/system-settings"),
        api("/owner/security/settings"),
      ]);
      setNotif(n);
      setSys(sy);
      setSec(se);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const smsOn = notif?.channels?.find((c: any) => c.channel === "sms")?.enabled ?? true;
  const emailOn = notif?.channels?.find((c: any) => c.channel === "email")?.enabled ?? true;

  const toggleChannel = async (channel: "sms" | "email", nextVal: boolean) => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/notifications/settings", "PUT", {
        ...(channel === "sms" ? { smsEnabled: nextVal } : { emailEnabled: nextVal }),
        reason: `Owner toggled ${channel} notifications`,
      });
      setMsg(label("নোটিফিকেশন চ্যানেল আপডেট হয়েছে।", "Notification channel updated."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveSystem = async () => {
    if (!sys) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/system-settings", "PUT", {
        maintenance: sys.maintenance,
        banner: sys.banner,
        reason: "Owner updated maintenance / banner",
      });
      setMsg(label("সিস্টেম সেটিংস ও মেইনটেন্যান্স সংরক্ষণ হয়েছে।", "System & maintenance settings saved."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveSecurity = async () => {
    if (!sec) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/security/settings", "PUT", {
        maxLoginAttempts: Number(sec.limits.maxLoginAttempts),
        lockMinutes: Number(sec.limits.lockMinutes),
        maxSessionsPerUser: Number(sec.limits.maxSessionsPerUser),
        reason: "Owner updated security thresholds",
      });
      setMsg(label("নিরাপত্তা সীমা সংরক্ষণ হয়েছে।", "Security thresholds saved."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addBlockedIp = async () => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/security/blocked-ips", "POST", {
        ip: newIp.trim(),
        reason: newIpReason.trim() || "Blocked by owner",
      });
      setNewIp("");
      setMsg(label("আইপি ব্লক তালিকাভুক্ত হয়েছে।", "IP address blocked."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const unblockIp = async (ip: string) => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/security/blocked-ips/${encodeURIComponent(ip)}`, "DELETE");
      setMsg(label("আইপি আনব্লক হয়েছে।", "IP unblocked."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const restoreBackup = async () => {
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const parsed = JSON.parse(restoreJson);
      await api("/owner/backup/full/restore", "POST", {
        format: parsed.format,
        sha256: parsed.sha256,
        data: parsed.data,
        reason: "Owner verified backup restore",
      });
      setMsg(label("পূর্ণ ব্যাকআপ যাচাইকৃতভাবে রিস্টোর হয়েছে।", "Full backup restored and verified."));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" data-testid="owner-platform-controls-settings">
      <h3>{label("সিস্টেম, নোটিফিকেশন, ব্যাকআপ/রিস্টোর ও নিরাপত্তা", "Maintenance, notifications, full backup & security")}</h3>
      <Msg message={msg} error={err} />

      {notif && (
        <div className="panel" style={{ marginTop: "0.75rem" }}>
          <h4>{label("নোটিফিকেশন নিয়ন্ত্রণ (SMS / Email)", "Notification control")}</h4>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
            <button type="button" className="secondary" disabled={busy} onClick={() => void toggleChannel("sms", !smsOn)}>
              SMS: {smsOn ? label("চালু (বন্ধ করুন)", "ON (Turn OFF)") : label("বন্ধ (চালু করুন)", "OFF (Turn ON)")}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void toggleChannel("email", !emailOn)}>
              Email: {emailOn ? label("চালু (বন্ধ করুন)", "ON (Turn OFF)") : label("বন্ধ (চালু করুন)", "OFF (Turn ON)")}
            </button>
          </div>
        </div>
      )}

      {sys && (
        <div className="panel" style={{ marginTop: "0.75rem" }} data-testid="owner-maintenance-panel">
          <h4>{label("রক্ষণাবেক্ষণ মোড ও জরুরি ব্যানার", "Maintenance mode & notice banner")}</h4>
          <div className="form-grid">
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <input
                type="checkbox"
                checked={Boolean(sys.maintenance?.enabled)}
                onChange={(e) => setSys({ ...sys, maintenance: { ...sys.maintenance, enabled: e.target.checked } })}
              />
              {label("মেইনটেন্যান্স মোড চালু করুন", "Enable maintenance mode")}
            </label>
            <label>
              {label("মেইনটেন্যান্স বার্তা (বাংলা)", "Maintenance message (BN)")}
              <input value={sys.maintenance?.messageBn ?? ""} onChange={(e) => setSys({ ...sys, maintenance: { ...sys.maintenance, messageBn: e.target.value } })} />
            </label>
            <label>
              {label("ব্যানার বার্তা (বাংলা)", "Banner notice (BN)")}
              <input value={sys.banner?.textBn ?? ""} onChange={(e) => setSys({ ...sys, banner: { ...sys.banner, enabled: Boolean(e.target.value.trim()), textBn: e.target.value, textEn: e.target.value } })} />
            </label>
          </div>
          <button type="button" disabled={busy} onClick={() => void saveSystem()}>
            {label("সিস্টেম সেটিংস সংরক্ষণ", "Save system settings")}
          </button>
        </div>
      )}

      <div className="panel" style={{ marginTop: "0.75rem" }}>
        <h4>{label("পূর্ণ ব্যাকআপ ও রিস্টোর (Checksum Verified)", "Full backup & verified restore")}</h4>
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.5rem" }}>
          <a className="button secondary" href="/api/v1/owner/backup/full" download>
            {label("পূর্ণ ব্যাকআপ (JSON) ডাউনলোড", "Download full backup JSON")}
          </a>
        </div>
        <textarea
          rows={3}
          placeholder={label("রিস্টোর করার জন্য পূর্ণ ব্যাকআপ JSON এখানে পেস্ট করুন…", "Paste full backup JSON here to restore…")}
          value={restoreJson}
          onChange={(e) => setRestoreJson(e.target.value)}
        />
        <button type="button" disabled={busy || !restoreJson.trim()} onClick={() => void restoreBackup()} style={{ marginTop: "0.4rem" }}>
          {label("ব্যাকআপ রিস্টোর করুন", "Restore backup")}
        </button>
      </div>

      {sec && (
        <div className="panel" style={{ marginTop: "0.75rem" }} data-testid="owner-security-panel">
          <h4>{label("নিরাপত্তা নিয়ন্ত্রণ (Login limit / Session limit / IP Block)", "Security controls")}</h4>
          <div className="form-grid">
            <label>
              {label("লগইন চেষ্টা সীমা", "Max login attempts")}
              <input type="number" min={3} max={50} value={sec.limits.maxLoginAttempts} onChange={(e) => setSec({ ...sec, limits: { ...sec.limits, maxLoginAttempts: e.target.value } })} />
            </label>
            <label>
              {label("সর্বোচ্চ সক্রিয় সেশন/ইউজার (০ = সীমাহীন)", "Max sessions per user (0 = unlimited)")}
              <input type="number" min={0} max={50} value={sec.limits.maxSessionsPerUser} onChange={(e) => setSec({ ...sec, limits: { ...sec.limits, maxSessionsPerUser: e.target.value } })} />
            </label>
          </div>
          <button type="button" disabled={busy} onClick={() => void saveSecurity()}>
            {label("নিরাপত্তা সীমা সংরক্ষণ", "Save security limits")}
          </button>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
            <input value={newIp} onChange={(e) => setNewIp(e.target.value)} placeholder="203.0.113.45" />
            <input value={newIpReason} onChange={(e) => setNewIpReason(e.target.value)} placeholder={label("কারণ", "Reason")} />
            <button type="button" className="secondary" disabled={busy || !newIp.trim()} onClick={() => void addBlockedIp()}>
              {label("আইপি ব্লক", "Block IP")}
            </button>
          </div>
          {(sec.blockedIps ?? []).length > 0 && (
            <ul style={{ marginTop: "0.5rem" }}>
              {(sec.blockedIps ?? []).map((b: any) => (
                <li key={b.ip}>
                  <code>{b.ip}</code> — {b.reason}{" "}
                  <button type="button" className="text-button" onClick={() => void unblockIp(b.ip)}>
                    {label("আনব্লক", "Unblock")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
