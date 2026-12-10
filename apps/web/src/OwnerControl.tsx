import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { localDigits } from "./ui/fmt.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { OrderPolicySettings } from "./OrderPolicySettings.js";
import { ownerRoleLabel } from "./OwnerUi.js";
import serviceCatalog from "./service-catalog.js";

/**
 * R19 owner-dashboard control surfaces (Md decisions 29 Nov 2026):
 * point prices, office users (incl. reviewer), union-wise backup,
 * feedback inbox, public-data purge. Every endpoint behind these is
 * owner-only on the API; this file only renders for the owner.
 */

const label = (bn: string, en: string) => choose({ bn, en });

function PanelError({ error, onRetry }: { error: string; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {error}{" "}
      {onRetry && (
        <button type="button" className="text-button" onClick={onRetry}>
          {label("আবার চেষ্টা করুন", "Try again")}
        </button>
      )}
    </p>
  );
}

// --- Point prices -------------------------------------------------------------

export function OwnerPointPrices() {
  const [language] = useLanguage();
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, { price: string; reason: string }>>({});
  const load = () =>
    api("/owner/point-prices")
      .then((r) => {
        setItems(r.items ?? []);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const publish = async (item: any) => {
    const draft = drafts[item.serviceNo] ?? { price: "", reason: "" };
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api(`/owner/point-prices/${item.serviceNo}`, "POST", {
        expectedVersion: item.version,
        priceMinor: Math.round(Number(draft.price) * 100),
        reason: draft.reason.trim(),
      });
      setMessage(label("নতুন দাম প্রকাশিত হয়েছে।", "New price published."));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel owner-point-prices">
      <h3>{label("সেবার পয়েন্ট-মূল্য", "Service point prices")}</h3>
      <p className="hint">
        {label(
          "প্রতিটি সেবার বর্তমান পয়েন্ট-মূল্য (টাকায়)। নতুন দাম দিলে নতুন সংস্করণ তৈরি হয় — পুরনো সংস্করণ বদলায় না।",
          "The current point price of each service (in taka). Publishing creates a new version; old versions never change.",
        )}
      </p>
      <PanelError error={error} onRetry={() => void load()} />
      {message && (
        <p className="working" role="status">
          {message}
        </p>
      )}
      {/* Collapsed by default: two 47-row pricing tables stacked open
          make the section unwieldy (and intercept each other's clicks). */}
      <details>
        <summary>{label("সব সেবার দাম দেখুন / বদলান", "Show / change all service prices")}</summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{label("সেবা", "Service")}</th>
              <th>{label("বর্তমান মূল্য (৳)", "Current price (৳)")}</th>
              <th>{label("নতুন মূল্য (৳)", "New price (৳)")}</th>
              <th>{label("কারণ", "Reason")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const draft = drafts[item.serviceNo] ?? { price: "", reason: "" };
              const set = (patch: Partial<typeof draft>) =>
                setDrafts((d) => ({ ...d, [item.serviceNo]: { ...draft, ...patch } }));
              return (
                <tr key={item.serviceNo}>
                  <td>
                    {localDigits(String(item.serviceNo), language)}. {label(item.nameBn, item.nameEn)}
                  </td>
                  <td>{localDigits((item.priceMinor / 100).toFixed(2), language)}</td>
                  <td>
                    <input
                      inputMode="decimal"
                      value={draft.price}
                      onChange={(e) => set({ price: e.target.value })}
                      aria-label={label("নতুন পয়েন্ট-মূল্য", "New point price")}
                    />
                  </td>
                  <td>
                    <input
                      value={draft.reason}
                      onChange={(e) => set({ reason: e.target.value })}
                      aria-label={label("পয়েন্ট-মূল্যের কারণ", "Reason for the point price")}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || !draft.price || draft.reason.trim().length < 3}
                      onClick={() => void publish(item)}
                    >
                      {label("দাম প্রকাশ করুন", "Publish price")}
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

// --- Office users (incl. reviewer) -------------------------------------------

const OFFICE_ROLES = [
  ["admin", "অ্যাডমিন", "Admin"],
  ["approver", "চেয়ারম্যান (অনুমোদনকারী)", "Chairman (approver)"],
  ["reviewer", "রিভিউয়ার", "Reviewer"],
  ["staff", "স্টাফ", "Staff"],
  ["finance", "ফাইন্যান্স", "Finance"],
] as const;

export function OwnerOfficeUsers({ tenants }: { tenants: any[] }) {
  useLanguage();
  const [tenantId, setTenantId] = useState("");
  const [users, setUsers] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState<any | null>(null);
  const [form, setForm] = useState({ email: "", displayName: "", password: "", role: "reviewer" });
  const load = (id: string) =>
    api(`/owner/tenants/${id}/users`)
      .then((r) => {
        setUsers(r.items ?? []);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    if (!tenantId && tenants.length) setTenantId(tenants[0].id);
  }, [tenants, tenantId]);
  useEffect(() => {
    if (tenantId) void load(tenantId);
  }, [tenantId]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel owner-office-users">
      <h3>{label("অফিসের ব্যবহারকারী", "Office users")}</h3>
      <p className="hint">
        {label(
          "যেকোনো অফিসে ব্যবহারকারী যোগ করুন বা বদলান — রিভিউয়ারও এখান থেকে যোগ করা যায়।",
          "Add or change users of any office — reviewers are added here too.",
        )}
      </p>
      <label>
        {label("অফিস", "Office")}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {label(t.nameBn ?? t.name_bn ?? "", t.nameEn ?? t.name_en ?? t.slug ?? "")}
            </option>
          ))}
        </select>
      </label>
      <PanelError error={error} onRetry={() => tenantId && void load(tenantId)} />
      {message && (
        <p className="working" role="status">
          {message}
        </p>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{label("নাম", "Name")}</th>
              <th>{label("ইমেইল", "Email")}</th>
              <th>{label("ভূমিকা", "Role")}</th>
              <th>{label("অবস্থা", "Status")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.displayName}</td>
                <td>{u.email}</td>
                <td>
                  <select
                    value={u.role}
                    disabled={busy}
                    onChange={(e) =>
                      void run(async () => {
                        await api(`/owner/tenants/${tenantId}/users/${u.id}`, "PATCH", {
                          role: e.target.value,
                        });
                        await load(tenantId);
                      })
                    }
                  >
                    {OFFICE_ROLES.map(([value, bn, en]) => (
                      <option key={value} value={value}>
                        {label(bn, en)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{u.active ? label("সক্রিয়", "Active") : label("বন্ধ", "Inactive")}</td>
                <td>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      if (u.active) {
                        setConfirmDeactivate(u);
                      } else {
                        void run(async () => {
                          await api(`/owner/tenants/${tenantId}/users/${u.id}`, "PATCH", {
                            active: true,
                          });
                          await load(tenantId);
                        });
                      }
                    }}
                  >
                    {u.active ? label("বন্ধ করুন", "Deactivate") : label("চালু করুন", "Activate")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{label("নতুন ব্যবহারকারী", "New user")}</h4>
      <div className="form-grid">
        <label>
          {label("নাম", "Name")}
          <input
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
          />
        </label>
        <label>
          {label("ইমেইল", "Email")}
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          {label("পাসওয়ার্ড (৬–১৮ অক্ষর)", "Password (6–18 characters)")}
          <input
            type="password"
            autoComplete="new-password"
            name="new-user-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <label>
          {label("ভূমিকা", "Role")}
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {OFFICE_ROLES.map(([value, bn, en]) => (
              <option key={value} value={value}>
                {label(bn, en)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        type="button"
        disabled={busy || !tenantId || !form.email || !form.displayName || form.password.length < 6}
        onClick={() =>
          void run(async () => {
            await api(`/owner/tenants/${tenantId}/users`, "POST", form);
            setForm({ email: "", displayName: "", password: "", role: "reviewer" });
            setMessage(label("ব্যবহারকারী যোগ হয়েছে।", "User added."));
            await load(tenantId);
          })
        }
      >
        {label("ব্যবহারকারী যোগ করুন", "Add user")}
      </button>
      <ConfirmDialog
        open={Boolean(confirmDeactivate)}
        danger
        busy={busy}
        title={{ bn: "ব্যবহারকারী বন্ধ করবেন?", en: "Deactivate user account?" }}
        message={{
          bn: `${confirmDeactivate?.displayName ?? ""} (${confirmDeactivate?.email ?? ""}) বন্ধ করলে তিনি আর এই অফিসে লগইন করতে পারবেন না।`,
          en: `Deactivating ${confirmDeactivate?.displayName ?? ""} (${confirmDeactivate?.email ?? ""}) revokes their office access until re-activated.`,
        }}
        confirmLabel={{ bn: "বন্ধ করুন", en: "Deactivate" }}
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => {
          const target = confirmDeactivate;
          setConfirmDeactivate(null);
          if (!target) return;
          void run(async () => {
            await api(`/owner/tenants/${tenantId}/users/${target.id}`, "PATCH", {
              active: false,
            });
            await load(tenantId);
          });
        }}
      />
    </section>
  );
}

// --- Union-wise backup --------------------------------------------------------

export function OwnerBackup({ tenants }: { tenants: any[] }) {
  useLanguage();
  const [tenantId, setTenantId] = useState("");
  const [scope, setScope] = useState("both");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!tenantId && tenants.length) setTenantId(tenants[0].id);
  }, [tenants, tenantId]);
  const importFile = async (file: File) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const parsed = JSON.parse(await file.text());
      const result: any = await api(`/owner/tenants/${tenantId}/backup/import`, "POST", {
        citizens: Array.isArray(parsed.citizens) ? parsed.citizens : [],
        applications: Array.isArray(parsed.applications) ? parsed.applications : [],
      });
      setMessage(
        label(
          `ইমপোর্ট সম্পন্ন: নাগরিক নতুন ${result.citizensCreated}, হালনাগাদ ${result.citizensUpdated}; আবেদন নতুন খসড়া ${result.applicationsCreated}, বাদ ${result.applicationsSkipped}।`,
          `Import done: citizens created ${result.citizensCreated}, updated ${result.citizensUpdated}; applications created as drafts ${result.applicationsCreated}, skipped ${result.applicationsSkipped}.`,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel owner-backup">
      <h3>{label("ইউনিয়নভিত্তিক ব্যাকআপ", "Union-wise backup")}</h3>
      <p className="hint">
        {label(
          "একটি অফিসের নাগরিক ও আবেদনের তথ্য ফাইলে নামান বা ফাইল থেকে ফেরত আনুন। ছবি, নথি ও এনক্রিপ্ট করা এনআইডি/জন্ম নিবন্ধন ব্যাকআপে থাকে না। ইমপোর্ট করা আবেদন নতুন খসড়া হিসেবে আসে — পুরনো আবেদন বদলায় না।",
          "Download one office's citizens and applications to a file, or import them back from a file. Photos, documents and encrypted NID/birth-registration values are not in the backup. Imported applications arrive as new drafts — existing applications are never overwritten.",
        )}
      </p>
      <label>
        {label("অফিস", "Office")}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {label(t.nameBn ?? t.name_bn ?? "", t.nameEn ?? t.name_en ?? t.slug ?? "")}
            </option>
          ))}
        </select>
      </label>
      <label>
        {label("কী নামাবেন", "What to export")}
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="both">{label("নাগরিক + আবেদন", "Citizens + applications")}</option>
          <option value="citizens">{label("শুধু নাগরিক", "Citizens only")}</option>
          <option value="applications">{label("শুধু আবেদন", "Applications only")}</option>
        </select>
      </label>
      <div className="actions">
        <a
          className="button"
          href={tenantId ? `/api/v1/owner/tenants/${tenantId}/backup/export?scope=${scope}` : undefined}
          aria-disabled={!tenantId}
        >
          {label("ব্যাকআপ ফাইল নামান", "Download backup file")}
        </a>
        <label className="button secondary">
          {label("ব্যাকআপ ফাইল ইমপোর্ট করুন", "Import backup file")}
          <input
            type="file"
            accept="application/json"
            hidden
            disabled={busy || !tenantId}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importFile(file);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <PanelError error={error} />
      {message && (
        <p className="working" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

// --- Public-data purge --------------------------------------------------------

export function OwnerPublicDataPurge() {
  useLanguage();
  const [report, setReport] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError("");
    try {
      setReport(await api("/owner/public-data/purge", "POST", { dryRun }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel owner-public-data-purge">
      <h3>{label("পুরনো পাবলিক তথ্য পরিষ্কার", "Old public data cleanup")}</h3>
      <p className="hint">
        {label(
          "নীতি অনুযায়ী: ৯০ দিনের বেশি আগে সমাধান হওয়া সহায়তা-অনুরোধ, ২ বছরের পুরনো অনুরোধ এবং ১২ মাসের পুরনো সাবস্ক্রিপশন-আগ্রহ মুছে ফেলা যায়। আগে “শুধু হিসাব দেখুন” দিয়ে দেখে নিন।",
          "Per policy: support requests resolved over 90 days ago, requests older than 2 years, and subscription interests older than 12 months may be deleted. Check the counts first.",
        )}
      </p>
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void run(true)}>
          {label("শুধু হিসাব দেখুন", "Check counts only")}
        </button>
        <button type="button" className="danger" disabled={busy} onClick={() => setConfirmPurge(true)}>
          {label("এখন মুছে ফেলুন", "Delete now")}
        </button>
      </div>
      <ConfirmDialog
        open={confirmPurge}
        danger
        busy={busy}
        title={{ bn: "পুরনো পাবলিক তথ্য মুছে ফেলবেন?", en: "Delete expired public records?" }}
        message={{
          bn: "এই কাজটি স্থায়ী এবং ফিরিয়ে আনা যাবে না। নির্ধারিত সময়ের পুরনো সহায়তা-অনুরোধ ও সাবস্ক্রিপশন-আগ্রহ স্থায়ীভাবে মুছে যাবে।",
          en: "This permanent action cannot be undone. Expired support requests and subscription leads will be permanently deleted.",
        }}
        confirmLabel={{ bn: "হ্যাঁ, মুছে ফেলুন", en: "Yes, delete permanently" }}
        onCancel={() => setConfirmPurge(false)}
        onConfirm={() => {
          setConfirmPurge(false);
          void run(false);
        }}
      />
      <PanelError error={error} />
      {report && (
        <p role="status">
          {report.dryRun
            ? label(
                `মোছার যোগ্য: সহায়তা-অনুরোধ ${report.eligible.supportRequests}, সাবস্ক্রিপশন-আগ্রহ ${report.eligible.subscriptions}। কিছু মোছা হয়নি।`,
                `Eligible: support requests ${report.eligible.supportRequests}, subscription interests ${report.eligible.subscriptions}. Nothing was deleted.`,
              )
            : label(
                `মোছা হয়েছে: সহায়তা-অনুরোধ ${report.purged.supportRequests}, সাবস্ক্রিপশন-আগ্রহ ${report.purged.subscriptions}।`,
                `Deleted: support requests ${report.purged.supportRequests}, subscription interests ${report.purged.subscriptions}.`,
              )}
        </p>
      )}
    </section>
  );
}

// --- Platform gateway status ---------------------------------------------------

export function OwnerGatewayStatus() {
  useLanguage();
  const [status, setStatus] = useState<any>(null);
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/gateway-status")
      .then((r) => {
        setStatus(r);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const line = (name: string, value: any) => (
    <p>
      {name}:{" "}
      <strong>
        {!value
          ? label("সেট করা হয়নি", "Not configured")
          : value.available
            ? label("চালু আছে", "Active")
            : value.configured
              ? label("সেট করা আছে, চালু নয়", "Configured, not active")
              : label("সেট করা হয়নি", "Not configured")}
      </strong>
      {value?.environment ? ` · ${value.environment}` : ""}
    </p>
  );
  return (
    <section className="panel owner-gateway-status">
      <h3>{label("প্ল্যাটফর্ম পেমেন্ট গেটওয়ে", "Platform payment gateway")}</h3>
      <p className="hint">
        {label(
          "অনলাইন চেকআউট তৈরি আছে — সার্ভার ও নির্ধারিত গেটওয়ে অফিসের মার্চেন্ট সেটিংস সম্পূর্ণ ও চালু হলেই স্বয়ংক্রিয়ভাবে সক্রিয় হবে। ততদিন ম্যানুয়াল নিষ্পত্তি চলবে।",
          "Online checkout is built and ready — it activates once the server gateway office and its merchant credentials are configured and switched on. Until then, manual settlement applies.",
        )}
      </p>
      <PanelError error={error} onRetry={() => void load()} />
      {status && (
        <>
          <p>
            {label("গেটওয়ে অফিস নির্ধারিত", "Gateway office set")}:{" "}
            <strong>
              {status.platformGatewayTenantConfigured
                ? label("হ্যাঁ", "Yes")
                : label("না", "No")}
            </strong>
          </p>
          {line("bKash", status.bkash)}
          {line("SSLCommerz", status.sslcommerz)}
        </>
      )}
    </section>
  );
}

// --- Office detail (control centre) -------------------------------------------

export function OwnerOfficeDetail({ tenants }: { tenants: any[] }) {
  const [language] = useLanguage();
  const [tenantId, setTenantId] = useState("");
  const [detail, setDetail] = useState<any>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [platformFees, setPlatformFees] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState({ nameBn: "", nameEn: "" });
  const load = async (id: string) => {
    try {
      const [d, p, sf] = await Promise.all([
        api(`/owner/tenants/${id}/detail`),
        api(`/owner/tenants/${id}/order-policies`),
        api("/owner/service-fees").catch(() => ({ items: [] })),
      ]);
      setDetail(d);
      setPolicies(p.items ?? []);
      setPlatformFees(sf?.items ?? []);
      setNames({ nameBn: d.tenant.nameBn ?? "", nameEn: d.tenant.nameEn ?? "" });
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (!tenantId && tenants.length) setTenantId(tenants[0].id);
  }, [tenants, tenantId]);
  useEffect(() => {
    if (tenantId) void load(tenantId);
  }, [tenantId]);
  const saveNames = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api(`/owner/tenants/${tenantId}`, "PATCH", names);
      setMessage(label("অফিসের নাম হালনাগাদ হয়েছে।", "Office names updated."));
      await load(tenantId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const assetState = (kind: string) => {
    const row = (detail?.certificateAssets ?? []).find((a: any) => a.kind === kind);
    if (!row) return label("নেই", "Missing");
    return row.action === "REMOVED" ? label("সরানো হয়েছে", "Removed") : label("আছে", "Present");
  };
  return (
    <section className="panel owner-office-detail">
      <h3>{label("অফিসের বিস্তারিত", "Office detail")}</h3>
      <label>
        {label("অফিস", "Office")}
        <select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {label(t.nameBn ?? t.name_bn ?? "", t.nameEn ?? t.name_en ?? t.slug ?? "")}
            </option>
          ))}
        </select>
      </label>
      <PanelError error={error} onRetry={() => tenantId && void load(tenantId)} />
      {message && (
        <p className="working" role="status">
          {message}
        </p>
      )}
      {detail && (
        <>
          <div className="stats">
            <div className="stat">
              <span>{label("অবস্থা", "Status")}</span>
              <strong>
                {detail.tenant.status === "ACTIVE"
                  ? label("সক্রিয়", "Active")
                  : label("স্থগিত", "Suspended")}
              </strong>
              <small>
                {label("যাচাই", "Verification")}:{" "}
                {detail.tenant.verificationStatus === "VERIFIED"
                  ? label("যাচাইকৃত", "Verified")
                  : detail.tenant.verificationStatus === "REJECTED"
                    ? label("প্রত্যাখ্যাত", "Rejected")
                    : detail.tenant.verificationStatus === "PENDING"
                      ? label("অপেক্ষমাণ", "Pending")
                      : "—"}{" "}
                · {label("বিলিং মোড", "Billing mode")}:{" "}
                {detail.tenant.billingMode === "PER_CERTIFICATE"
                  ? label("প্রতি সনদ", "Per certificate")
                  : detail.tenant.billingMode === "SUBMIT_CREDIT"
                    ? label("জমার সময় ক্রেডিট", "Credit at submit")
                    : "—"}
              </small>
            </div>
            <div className="stat">
              <span>{label("ক্রেডিট ব্যালান্স", "Credit balance")}</span>
              <strong>{localDigits(String(detail.balance ?? 0), language)}</strong>
              <small>
                {detail.subscription
                  ? `${detail.subscription.planName ?? detail.subscription.planId} · ${
                      detail.subscription.status === "ACTIVE"
                        ? label("সক্রিয়", "Active")
                        : detail.subscription.status === "EXPIRED"
                          ? label("মেয়াদোত্তীর্ণ", "Expired")
                          : label("স্থগিত/বাতিল", "Inactive")
                    }`
                  : label("সাবস্ক্রিপশন নেই", "No subscription")}
              </small>
            </div>
            <div className="stat">
              <span>{label("নাগরিক / আবেদন / সনদ", "Citizens / applications / certificates")}</span>
              <strong>
                {localDigits(String(detail.counts.citizens), language)} /{" "}
                {localDigits(String(detail.counts.applications), language)} /{" "}
                {localDigits(String(detail.counts.certificates), language)}
              </strong>
              <small>
                {label("সিদ্ধান্তের অপেক্ষায়", "Awaiting decision")}:{" "}
                {localDigits(String(detail.counts.awaitingDecision), language)}
              </small>
            </div>
            <div className="stat">
              <span>{label("সনদের ছবি", "Certificate images")}</span>
              <strong>
                {label("লোগো", "Logo")}: {assetState("LOGO")} · {label("সিল", "Seal")}: {assetState("SEAL")} ·{" "}
                {label("স্বাক্ষর", "Signature")}: {assetState("SIGNATURE")}
              </strong>
              <small>
                {(detail.usersByRole ?? [])
                  .map(
                    (u: any) =>
                      `${ownerRoleLabel(u.role)}: ${localDigits(String(u.active), language)}/${localDigits(String(u.n), language)}`,
                  )
                  .join(" · ") || "—"}
              </small>
            </div>
          </div>
          <div className="form-grid">
            <label>
              {label("নাম বদলান (বাংলা)", "Rename office (Bangla)")}
              <input value={names.nameBn} onChange={(e) => setNames({ ...names, nameBn: e.target.value })} />
            </label>
            <label>
              {label("নাম বদলান (ইংরেজি)", "Rename office (English)")}
              <input value={names.nameEn} onChange={(e) => setNames({ ...names, nameEn: e.target.value })} />
            </label>
          </div>
          <button type="button" disabled={busy || names.nameBn.length < 2 || names.nameEn.length < 2} onClick={() => void saveNames()}>
            {label("নাম সংরক্ষণ করুন", "Save names")}
          </button>
          <h4>{label("সেবার ফি-নীতি (বর্তমান)", "Service fee policies (current)")}</h4>
          {!policies.length && !platformFees.length && (
            <p className="hint">{label("কোনো ফি-নীতি সেট করা হয়নি।", "No fee policies configured.")}</p>
          )}
          {!!policies.length && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{label("সেবা", "Service")}</th>
                    <th>{label("সরকারি ফি (৳)", "Statutory (৳)")}</th>
                    <th>{label("প্রসেসিং (৳)", "Processing (৳)")}</th>
                    <th>{label("জরুরি (৳)", "Emergency (৳)")}</th>
                    <th>{label("ডেলিভারি (৳)", "Delivery (৳)")}</th>
                    <th>{label("সনদ-দিন", "Charter days")}</th>
                  </tr>
                </thead>
                <tbody>
                  {policies.map((p) => (
                    <tr key={p.serviceNo}>
                      <td>
                        {localDigits(String(p.serviceNo), language)}. {label(p.nameBn, p.nameEn)}
                      </td>
                      <td>{localDigits((p.statutoryFeeMinor / 100).toFixed(2), language)}</td>
                      <td>{localDigits((p.processingFeeMinor / 100).toFixed(2), language)}</td>
                      <td>{localDigits((p.emergencySurchargeMinor / 100).toFixed(2), language)}</td>
                      <td>
                        {localDigits((p.officeCollectionFeeMinor / 100).toFixed(2), language)} /{" "}
                        {localDigits((p.digitalCopyFeeMinor / 100).toFixed(2), language)}
                      </td>
                      <td>{p.charterDays != null ? localDigits(String(p.charterDays), language) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!policies.length && !!platformFees.length && (
            <>
              <p className="hint">
                {label(
                  `এই অফিসের আলাদা ফি-নীতি নেই — প্ল্যাটফর্মের সক্রিয় ${localDigits(String(platformFees.length), "bn")}টি সেবার ফি-নীতি প্রযোজ্য রয়েছে:`,
                  `No office-specific overrides — platform active fee schedule (${platformFees.length} services) applies:`,
                )}
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{label("সেবা", "Service")}</th>
                      <th>{label("বাংলা ফি (৳)", "Bangla fee (৳)")}</th>
                      <th>{label("ইংরেজি ফি (৳)", "English fee (৳)")}</th>
                      <th>{label("সহজীকরণ (৳)", "Facilitation (৳)")}</th>
                      <th>{label("সংযোজিত (৳)", "Extra (৳)")}</th>
                      <th>{label("কমিশন", "Commission")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {platformFees.map((p) => (
                      <tr key={p.serviceNo}>
                        <td>
                          {localDigits(String(p.serviceNo), language)}. {label(p.nameBn, p.nameEn)}
                        </td>
                        <td>{localDigits((Number(p.feeBnMinor || 0) / 100).toFixed(2), language)}</td>
                        <td>{localDigits((Number(p.feeEnMinor || 0) / 100).toFixed(2), language)}</td>
                        <td>{localDigits((Number(p.facilitationMinor || 0) / 100).toFixed(2), language)}</td>
                        <td>{localDigits((Number(p.extraMinor || 0) / 100).toFixed(2), language)}</td>
                        <td>{localDigits((Number(p.commissionBps || 0) / 100).toFixed(1), language)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div style={{ marginTop: "1.25rem" }}>
            <OrderPolicySettings
              services={[...serviceCatalog]}
              ownerTenantId={tenantId}
              onPublished={() => void load(tenantId)}
            />
          </div>
        </>
      )}
    </section>
  );
}
