import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, tx, useLanguage } from "./i18n.js";
import { localDigits } from "./ui/fmt.js";

const toMinor = (taka: string) => Math.max(0, Math.round(Number(taka || 0) * 100));
const toTaka = (minor: number) => String((Number(minor || 0) / 100).toFixed(2)).replace(/\.00$/, "");

export function OwnerServiceFeesPanel() {
  const [lang] = useLanguage();
  const [services, setServices] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [edits, setEdits] = useState<Record<number, { bn: string; en: string; fac: string; extra: string; commPct: string }>>({});
  const [reason, setReason] = useState("");
  const [bulkBn, setBulkBn] = useState("50");
  const [bulkEn, setBulkEn] = useState("100");
  const [bulkFac, setBulkFac] = useState("15");
  const [bulkExtra, setBulkExtra] = useState("0");
  const [bulkComm, setBulkComm] = useState("0");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res: any = await api("/owner/service-fees");
      const list = res.items ?? [];
      setServices(list);
      const map: Record<number, { bn: string; en: string; fac: string; extra: string; commPct: string }> = {};
      for (const s of list) {
        map[s.serviceNo] = {
          bn: toTaka(s.feeBnMinor),
          en: toTaka(s.feeEnMinor),
          fac: toTaka(s.facilitationMinor),
          extra: toTaka(s.extraMinor),
          commPct: String((Number(s.commissionBps ?? 0) / 100).toFixed(2)).replace(/\.00$/, ""),
        };
      }
      setEdits(map);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveOne(no: number) {
    const row = edits[no];
    if (!row) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api(`/owner/service-fees/${no}`, "PUT", {
        feeBnMinor: toMinor(row.bn),
        feeEnMinor: toMinor(row.en),
        facilitationMinor: toMinor(row.fac),
        extraMinor: toMinor(row.extra),
        commissionBps: Math.min(10000, Math.max(0, Math.round(Number(row.commPct || 0) * 100))),
        reason: reason.trim().length >= 3 ? reason.trim() : "Owner tariff update",
      });
      await load();
      setMsg(choose({ bn: `সেবা #${localDigits(String(no), lang)}-এর ফি সংরক্ষিত হয়েছে।`, en: `Service #${no} tariff saved.` }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function applyBulk(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("/owner/service-fees/bulk", "POST", {
        serviceNos: "ALL",
        feeBnMinor: toMinor(bulkBn),
        feeEnMinor: toMinor(bulkEn),
        facilitationMinor: toMinor(bulkFac),
        extraMinor: toMinor(bulkExtra),
        commissionBps: Math.min(10000, Math.max(0, Math.round(Number(bulkComm || 0) * 100))),
        reason: reason.trim().length >= 3 ? reason.trim() : "Bulk tariff update across all 47 services",
      });
      await load();
      setMsg(choose({ bn: "সব ৪৭টি সেবার ফি হালনাগাদ হয়েছে।", en: "All 47 service tariffs updated." }));
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const filtered = services.filter((s) =>
    `${s.serviceNo} ${s.nameBn} ${s.nameEn}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  return (
    <section className="panel" data-testid="owner-service-fees-matrix">
      <h3>{choose({ bn: "প্রতি সেবা ফি নির্ধারণ (৪৭টি সনদ — শুধু ওনার)", en: "Per-certificate tariff schedule (47 services — Owner only)" })}</h3>
      <p className="hint">
        {choose({
          bn: "চেয়ারম্যান বা নাগরিক ফি নির্ধারণ দেখতে বা বদলাতে পারবেন না — এখান থেকে যেকোনো সময় বাংলা, ইংরেজি, সহজীকরণ ও সংযোজিত ফি পরিবর্তন করা যায়।",
          en: "Chairman and citizens cannot view or edit tariff rules — update BN, EN, facilitation, extra, and commission % here anytime.",
        })}
      </p>
      {msg && <p role="status" className="notice">{msg}</p>}
      {err && <p role="alert" className="error-summary">{err}</p>}

      <form className="form-grid" onSubmit={(e) => void applyBulk(e)} style={{ marginBottom: "1rem" }}>
        <div className="field">
          <label htmlFor="bulk-fee-bn">{choose({ bn: "বাংলা ফি (টাকা)", en: "Bangla fee (BDT)" })}</label>
          <input id="bulk-fee-bn" type="number" min={0} step="0.01" value={bulkBn} onChange={(e) => setBulkBn(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bulk-fee-en">{choose({ bn: "ইংরেজী ফি (টাকা)", en: "English fee (BDT)" })}</label>
          <input id="bulk-fee-en" type="number" min={0} step="0.01" value={bulkEn} onChange={(e) => setBulkEn(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bulk-fee-fac">{choose({ bn: "সহজীকরণ (প্রতি ভাষা)", en: "Facilitation (/lang)" })}</label>
          <input id="bulk-fee-fac" type="number" min={0} step="0.01" value={bulkFac} onChange={(e) => setBulkFac(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bulk-fee-extra">{choose({ bn: "সংযোজিত (টাকা)", en: "Extra fee (BDT)" })}</label>
          <input id="bulk-fee-extra" type="number" min={0} step="0.01" value={bulkExtra} onChange={(e) => setBulkExtra(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bulk-fee-comm">{choose({ bn: "কমিশন (%)", en: "Commission (%)" })}</label>
          <input id="bulk-fee-comm" type="number" min={0} max={100} step="0.1" value={bulkComm} onChange={(e) => setBulkComm(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="tariff-reason">{choose({ bn: "পরিবর্তনের কারণ", en: "Reason" })}</label>
          <input id="tariff-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={choose({ bn: "ঐচ্ছিক নোট", en: "Change note" })} />
        </div>
        <div className="field" style={{ alignSelf: "end" }}>
          <button type="submit" disabled={busy}>
            {choose({ bn: "সব ৪৭ সেবায় প্রয়োগ করুন", en: "Apply to all 47" })}
          </button>
        </div>
      </form>

      <div className="field" style={{ marginBottom: "0.6rem" }}>
        <label htmlFor="owner-tariff-search">{choose({ bn: "সেবা খুঁজুন", en: "Filter services" })}</label>
        <input id="owner-tariff-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="1..47 / নাগরিকত্ব / Trade..." />
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{choose({ bn: "সেবা", en: "Service" })}</th>
              <th>{choose({ bn: "বাংলা (৳)", en: "BN (৳)" })}</th>
              <th>{choose({ bn: "ইংরেজী (৳)", en: "EN (৳)" })}</th>
              <th>{choose({ bn: "সহজীকরণ (৳)", en: "Facilitation" })}</th>
              <th>{choose({ bn: "সংযোজিত (৳)", en: "Extra (৳)" })}</th>
              <th>{choose({ bn: "কমিশন %", en: "Comm %" })}</th>
              <th>{choose({ bn: "সংরক্ষণ", en: "Save" })}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((s) => {
              const e = edits[s.serviceNo] ?? { bn: "0", en: "0", fac: "15", extra: "0", commPct: "0" };
              const updateField = (k: keyof typeof e, v: string) =>
                setEdits((prev) => ({ ...prev, [s.serviceNo]: { ...e, [k]: v } }));
              return (
                <tr key={s.serviceNo} data-service-no={s.serviceNo}>
                  <td>
                    <strong>#{localDigits(String(s.serviceNo), lang)}</strong>{" "}
                    {choose({ bn: s.nameBn, en: s.nameEn })}
                    {s.customConfigured && <small> · ✓</small>}
                  </td>
                  <td><input aria-label={`svc-${s.serviceNo}-bn`} style={{ width: "75px" }} type="number" min={0} step="0.01" value={e.bn} onChange={(ev) => updateField("bn", ev.target.value)} /></td>
                  <td><input aria-label={`svc-${s.serviceNo}-en`} style={{ width: "75px" }} type="number" min={0} step="0.01" value={e.en} onChange={(ev) => updateField("en", ev.target.value)} /></td>
                  <td><input aria-label={`svc-${s.serviceNo}-fac`} style={{ width: "75px" }} type="number" min={0} step="0.01" value={e.fac} onChange={(ev) => updateField("fac", ev.target.value)} /></td>
                  <td><input aria-label={`svc-${s.serviceNo}-extra`} style={{ width: "75px" }} type="number" min={0} step="0.01" value={e.extra} onChange={(ev) => updateField("extra", ev.target.value)} /></td>
                  <td><input aria-label={`svc-${s.serviceNo}-comm`} style={{ width: "65px" }} type="number" min={0} max={100} step="0.1" value={e.commPct} onChange={(ev) => updateField("commPct", ev.target.value)} /></td>
                  <td>
                    <button type="button" className="secondary" disabled={busy} onClick={() => void saveOne(s.serviceNo)}>
                      {tx("Save")}
                    </button>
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
