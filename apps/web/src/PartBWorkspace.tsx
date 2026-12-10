import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, tx, useLanguage, type Language } from "./i18n.js";
import { formatDateTime, localDigits } from "./ui/fmt.js";

const taka = (minor: number | null | undefined, lang: Language) =>
  `৳${localDigits((Number(minor ?? 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), lang)}`;

/** Part B #3: Verify citizen by Mobile / NID / Birth Reg / Reference before office application. */
export function CitizenVerifyCard({
  onSelectForApply,
}: {
  onSelectForApply: (citizen: any) => void;
}) {
  const [lang] = useLanguage();
  const [kind, setKind] = useState<"mobile" | "nid" | "birth_reg" | "reference">("mobile");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<any[] | null>(null);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (value.trim().length < 3) {
      setError(choose({ bn: "কমপক্ষে ৩ অক্ষর লিখুন।", en: "Enter at least 3 characters." }));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res: any = await api(
        `/citizens/verify?kind=${encodeURIComponent(kind)}&value=${encodeURIComponent(value.trim())}`,
      );
      setResults(res.items ?? []);
    } catch (err) {
      setError((err as Error).message);
      setResults(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" data-testid="citizen-verify-panel">
      <h2>{choose({ bn: "নাগরিক যাচাই ও দ্রুত আবেদন", en: "Verify citizen & apply" })}</h2>
      <p className="hint">
        {choose({
          bn: "মোবাইল, এনআইডি, জন্ম নিবন্ধন বা রেফারেন্স নম্বর দিয়ে নাগরিক যাচাই করে সরাসরি আবেদন শুরু করুন।",
          en: "Verify a citizen by mobile, NID, birth registration, or reference to start an application on their behalf.",
        })}
      </p>
      <form className="form-grid" onSubmit={(e) => void verify(e)}>
        <div className="field">
          <label htmlFor="verify-kind">{choose({ bn: "যাচাইয়ের ধরন", en: "Identifier type" })}</label>
          <select
            id="verify-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as any)}
          >
            <option value="mobile">{choose({ bn: "মোবাইল নম্বর", en: "Mobile number" })}</option>
            <option value="nid">{choose({ bn: "জাতীয় পরিচয়পত্র (NID)", en: "NID number" })}</option>
            <option value="birth_reg">{choose({ bn: "জন্ম নিবন্ধন নম্বর", en: "Birth registration" })}</option>
            <option value="reference">{choose({ bn: "নাগরিক রেফারেন্স", en: "Citizen reference" })}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="verify-value">{choose({ bn: "নম্বর লিখুন", en: "Enter value" })}</label>
          <input
            id="verify-value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={choose({ bn: "যেমন: 017XXXXXXXX", en: "e.g. 017XXXXXXXX" })}
          />
        </div>
        <div className="field" style={{ alignSelf: "end" }}>
          <button type="submit" disabled={busy}>
            {busy ? choose({ bn: "যাচাই হচ্ছে…", en: "Verifying…" }) : choose({ bn: "যাচাই করুন", en: "Verify citizen" })}
          </button>
        </div>
      </form>
      {error && <p role="alert" className="error-summary">{error}</p>}
      {results !== null && (
        results.length === 0 ? (
          <p className="notice">
            {choose({
              bn: "কোনো নিবন্ধিত নাগরিক পাওয়া যায়নি — নিচের 'নতুন নাগরিক নিবন্ধন' ফর্ম থেকে নাগরিক তৈরি করুন।",
              en: "No matching citizen found — create the citizen using the registration form below.",
            })}
          </p>
        ) : (
          <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
            <table>
              <thead>
                <tr>
                  <th>{choose({ bn: "নাম", en: "Name" })}</th>
                  <th>{choose({ bn: "মোবাইল / রেফারেন্স", en: "Mobile / Ref" })}</th>
                  <th>{choose({ bn: "প্রোফাইল", en: "Completeness" })}</th>
                  <th>{choose({ bn: "কার্যক্রম", en: "Action" })}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{tx(c.nameBn || c.name_bn)}</strong>
                      <div><small>{tx(c.nameEn || c.name_en)}</small></div>
                    </td>
                    <td>
                      <div>{tx(c.contactMobile || "—")}</div>
                      <code>{tx(c.syntheticReference || c.synthetic_reference)}</code>
                    </td>
                    <td>{localDigits(String(c.profileCompleteness ?? 0), lang)}%</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => onSelectForApply(c)}
                      >
                        {choose({ bn: "আবেদন শুরু করুন", en: "Start application" })}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}

/** Part B #2: Proshashonik Wallet — balance, topup (10-500+), withdrawal (> 3,000), ledger. */
export function ProshashonikWalletPage({ role }: { role: string }) {
  const [lang] = useLanguage();
  const [wallet, setWallet] = useState<any>(null);
  const [topups, setTopups] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [amountBdt, setAmountBdt] = useState("100");
  const [gateway, setGateway] = useState<"sonali" | "sslcommerz" | "bank" | "manual">("sonali");
  const [refNo, setRefNo] = useState("");
  const [wAmount, setWAmount] = useState("3500");
  const [wTitle, setWTitle] = useState("");
  const [wNumber, setWNumber] = useState("");
  const [wBank, setWBank] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [w, t, wd]: any[] = await Promise.all([
        api("/wallet/points"),
        api("/wallet/points/topups"),
        ["admin", "finance", "approver"].includes(role)
          ? api("/wallet/points/withdrawals")
          : Promise.resolve({ items: [] }),
      ]);
      setWallet(w);
      setTopups(t.items ?? []);
      setWithdrawals(wd.items ?? []);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [role]);

  useEffect(() => {
    void load();
  }, [load]);

  async function requestTopup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api("/wallet/points/topups", "POST", {
        amountBdt: Number(amountBdt),
        gateway,
        ...(refNo.trim() ? { referenceNo: refNo.trim() } : {}),
      });
      setRefNo("");
      await load();
      setMsg(
        choose({
          bn: "রিচার্জ অনুরোধ পাঠানো হয়েছে — মালিক অনুমোদন করলে ব্যালেন্স যোগ হবে।",
          en: "Recharge request submitted — balance updates after owner approval.",
        }),
      );
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestWithdraw(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api("/wallet/points/withdrawals", "POST", {
        amountBdt: Number(wAmount),
        accountTitle: wTitle.trim(),
        accountNumber: wNumber.trim(),
        bankName: wBank.trim(),
      });
      setWTitle("");
      setWNumber("");
      setWBank("");
      await load();
      setMsg(
        choose({
          bn: "উত্তোলন অনুরোধ জমা হয়েছে — পরিমাণ হোল্ড করা হয়েছে।",
          en: "Withdrawal request submitted and amount held.",
        }),
      );
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="proshashonik-wallet-page">
      <section className="panel">
        <div className="stats">
          <div className="stat">
            <span>{choose({ bn: "প্রশাসনিক ওয়ালেট ব্যালেন্স", en: "PROSHASHONIK WALLET BALANCE" })}</span>
            <strong>{taka(wallet?.balanceMinor ?? 0, lang)}</strong>
            <small>{choose({ bn: "১ পয়েন্ট = ১ টাকা", en: "1 point = 1 BDT" })}</small>
          </div>
          <div className="stat">
            <span>{choose({ bn: "অপেক্ষমাণ রিচার্জ", en: "PENDING RECHARGES" })}</span>
            <strong>{localDigits(String(topups.filter((x) => x.status === "PENDING").length), lang)}</strong>
          </div>
        </div>
        {msg && <p role="status" className="notice">{msg}</p>}
        {err && <p role="alert" className="error-summary">{err}</p>}
      </section>

      <section className="panel">
        <h2>{choose({ bn: "পয়েন্ট রিচার্জ অনুরোধ (৳১০ – ৳৫০০+)", en: "Request wallet recharge (৳10–৳500+)" })}</h2>
        <div className="actions" style={{ marginBottom: "0.75rem" }}>
          {["10", "50", "100", "250", "500"].map((v) => (
            <button
              key={v}
              type="button"
              className={amountBdt === v ? "" : "secondary"}
              onClick={() => setAmountBdt(v)}
            >
              ৳{localDigits(v, lang)}
            </button>
          ))}
        </div>
        <form className="form-grid" onSubmit={(e) => void requestTopup(e)}>
          <div className="field">
            <label htmlFor="wallet-topup-amount">{choose({ bn: "পরিমাণ (টাকা)", en: "Amount (BDT)" })}</label>
            <input
              id="wallet-topup-amount"
              type="number"
              min={10}
              max={500000}
              value={amountBdt}
              onChange={(e) => setAmountBdt(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="wallet-topup-gw">{choose({ bn: "পেমেন্ট মাধ্যম", en: "Payment method" })}</label>
            <select id="wallet-topup-gw" value={gateway} onChange={(e) => setGateway(e.target.value as any)}>
              <option value="sonali">{choose({ bn: "সোনালী ব্যাংক", en: "Sonali Bank" })}</option>
              <option value="sslcommerz">SSLCommerz</option>
              <option value="bank">{choose({ bn: "ব্যাংক চালান", en: "Bank deposit" })}</option>
              <option value="manual">{choose({ bn: "ম্যানুয়াল যাচাই", en: "Manual verification" })}</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="wallet-topup-ref">{choose({ bn: "রেফারেন্স / ট্রানজেকশন নম্বর", en: "Reference / Trx ID" })}</label>
            <input id="wallet-topup-ref" value={refNo} onChange={(e) => setRefNo(e.target.value)} />
          </div>
          <div className="field" style={{ alignSelf: "end" }}>
            <button type="submit" disabled={busy}>
              {choose({ bn: "রিচার্জ অনুরোধ পাঠান", en: "Submit recharge request" })}
            </button>
          </div>
        </form>
        {topups.length > 0 && (
          <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
            <table>
              <thead>
                <tr>
                  <th>{choose({ bn: "পরিমাণ", en: "Amount" })}</th>
                  <th>{choose({ bn: "মাধ্যম", en: "Method" })}</th>
                  <th>{choose({ bn: "অবস্থা", en: "Status" })}</th>
                  <th>{choose({ bn: "তারিখ", en: "Date" })}</th>
                </tr>
              </thead>
              <tbody>
                {topups.map((t) => (
                  <tr key={t.id}>
                    <td>{taka(t.amountMinor, lang)}</td>
                    <td>{tx(t.paymentMethod || t.gateway)}</td>
                    <td>{tx(t.status)}{t.decisionNote ? ` — ${t.decisionNote}` : ""}</td>
                    <td>{formatDateTime(t.createdAt, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* R36: wallet history — the ledger the API already returns,
          rendered as a readable movement list. */}
      <section className="panel" data-testid="wallet-history">
        <h2>{choose({ bn: "ওয়ালেট ইতিহাস", en: "Wallet history" })}</h2>
        {(wallet?.ledger ?? []).length === 0 ? (
          <p>{choose({ bn: "এখনো কোনো লেনদেন নেই।", en: "No transactions yet." })}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{choose({ bn: "তারিখ", en: "Date" })}</th>
                  <th>{choose({ bn: "ধরন", en: "Type" })}</th>
                  <th>{choose({ bn: "কারণ", en: "Reason" })}</th>
                  <th>{choose({ bn: "পরিমাণ", en: "Amount" })}</th>
                  <th>{choose({ bn: "ব্যালান্স", en: "Balance after" })}</th>
                </tr>
              </thead>
              <tbody>
                {(wallet.ledger as any[]).map((row) => (
                  <tr key={row.id}>
                    <td>{formatDateTime(row.createdAt, lang)}</td>
                    <td>{tx(row.kind)}</td>
                    <td>{row.reason || "—"}</td>
                    <td>{row.deltaMinor < 0 ? "−" : "+"}{taka(Math.abs(row.deltaMinor), lang)}</td>
                    <td>{taka(row.balanceAfterMinor, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {["admin", "approver"].includes(role) && (
        <section className="panel">
          <h2>{choose({ bn: "ওয়ালেট উত্তোলন (৳৩,০০০-এর বেশি)", en: "Wallet withdrawal (over ৳3,000)" })}</h2>
          <form className="form-grid" onSubmit={(e) => void requestWithdraw(e)}>
            <div className="field">
              <label htmlFor="withdraw-amount">{choose({ bn: "পরিমাণ (> ৳৩,০০০)", en: "Amount (> ৳3,000)" })}</label>
              <input
                id="withdraw-amount"
                type="number"
                min={3001}
                value={wAmount}
                onChange={(e) => setWAmount(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="withdraw-title">{choose({ bn: "অ্যাকাউন্টের নাম", en: "Account title" })}</label>
              <input id="withdraw-title" value={wTitle} onChange={(e) => setWTitle(e.target.value)} required minLength={3} />
            </div>
            <div className="field">
              <label htmlFor="withdraw-no">{choose({ bn: "অ্যাকাউন্ট / মোবাইল নম্বর", en: "Account number" })}</label>
              <input id="withdraw-no" value={wNumber} onChange={(e) => setWNumber(e.target.value)} required minLength={5} />
            </div>
            <div className="field">
              <label htmlFor="withdraw-bank">{choose({ bn: "ব্যাংক / শাখার নাম", en: "Bank / branch" })}</label>
              <input id="withdraw-bank" value={wBank} onChange={(e) => setWBank(e.target.value)} required minLength={2} />
            </div>
            <div className="field" style={{ alignSelf: "end" }}>
              <button type="submit" disabled={busy}>
                {choose({ bn: "উত্তোলন অনুরোধ দিন", en: "Request withdrawal" })}
              </button>
            </div>
          </form>
          {withdrawals.length > 0 && (
            <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
              <table>
                <thead>
                  <tr>
                    <th>{choose({ bn: "পরিমাণ", en: "Amount" })}</th>
                    <th>{choose({ bn: "ব্যাংক ও অ্যাকাউন্ট", en: "Account" })}</th>
                    <th>{choose({ bn: "অবস্থা", en: "Status" })}</th>
                  </tr>
                </thead>
                <tbody>
                  {withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td>{taka(w.amountMinor, lang)}</td>
                      <td>{tx(`${w.bankName || w.payoutMethod} · ${w.accountNumber}`)}</td>
                      <td>{tx(w.status)}{w.decisionNote ? ` — ${w.decisionNote}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Part B #2: Owner top-up & withdrawal approval queues. */
export function OwnerWalletQueues() {
  const [lang] = useLanguage();
  const [topups, setTopups] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [t, w]: any[] = await Promise.all([
        api("/owner/wallet-topups?status=PENDING"),
        api("/owner/wallet-withdrawals?status=PENDING"),
      ]);
      setTopups(t.items ?? []);
      setWithdrawals(w.items ?? []);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(kind: "topup" | "withdrawal", id: string, decision: "approve" | "reject") {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const path = kind === "topup" ? `/owner/wallet-topups/${id}/decide` : `/owner/wallet-withdrawals/${id}/decide`;
      await api(path, "POST", {
        decision,
        ...(decision === "reject" ? { reason: (reasons[id] || "প্রত্যাখ্যাত / Rejected by owner").trim() } : {}),
      });
      await load();
      setMsg(choose({ bn: "সিদ্ধান্ত সংরক্ষিত হয়েছে।", en: "Decision saved." }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" data-testid="owner-wallet-queues">
      <h3>{choose({ bn: "ওয়ালেট রিচার্জ ও উত্তোলন অনুমোদন", en: "Wallet top-up & withdrawal approvals" })}</h3>
      {msg && <p role="status" className="notice">{msg}</p>}
      {err && <p role="alert" className="error-summary">{err}</p>}
      <h4>{choose({ bn: "অপেক্ষমাণ রিচার্জ", en: "Pending top-ups" })} ({topups.length})</h4>
      {topups.length === 0 ? (
        <p className="hint">{choose({ bn: "কোনো অপেক্ষমাণ রিচার্জ নেই।", en: "No pending top-ups." })}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{choose({ bn: "অফিস", en: "Office" })}</th>
                <th>{choose({ bn: "পরিমাণ", en: "Amount" })}</th>
                <th>{choose({ bn: "কারণ (প্রত্যাখ্যানে)", en: "Reason (on reject)" })}</th>
                <th>{choose({ bn: "সিদ্ধান্ত", en: "Action" })}</th>
              </tr>
            </thead>
            <tbody>
              {topups.map((r) => (
                <tr key={r.id}>
                  <td>{tx(r.officeNameBn || r.officeNameEn || r.officeSlug)}</td>
                  <td>{taka(r.amountMinor, lang)} ({tx(r.paymentMethod)})</td>
                  <td>
                    <input
                      aria-label={`topup-reason-${r.id}`}
                      value={reasons[r.id] ?? ""}
                      onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })}
                    />
                  </td>
                  <td>
                    <div className="actions">
                      <button type="button" disabled={busy} onClick={() => void decide("topup", r.id, "approve")}>
                        {choose({ bn: "অনুমোদন", en: "Approve" })}
                      </button>
                      <button type="button" className="danger" disabled={busy} onClick={() => void decide("topup", r.id, "reject")}>
                        {choose({ bn: "প্রত্যাখ্যান", en: "Reject" })}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h4 style={{ marginTop: "1rem" }}>{choose({ bn: "অপেক্ষমাণ উত্তোলন (> ৳৩,০০০)", en: "Pending withdrawals (> ৳3,000)" })} ({withdrawals.length})</h4>
      {withdrawals.length === 0 ? (
        <p className="hint">{choose({ bn: "কোনো অপেক্ষমাণ উত্তোলন নেই।", en: "No pending withdrawals." })}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{choose({ bn: "অফিস", en: "Office" })}</th>
                <th>{choose({ bn: "পরিমাণ ও ব্যাংক", en: "Amount & bank" })}</th>
                <th>{choose({ bn: "কারণ (প্রত্যাখ্যানে)", en: "Reason (on reject)" })}</th>
                <th>{choose({ bn: "সিদ্ধান্ত", en: "Action" })}</th>
              </tr>
            </thead>
            <tbody>
              {withdrawals.map((r) => (
                <tr key={r.id}>
                  <td>{tx(r.officeNameBn || r.officeNameEn || r.officeSlug)}</td>
                  <td>{taka(r.amountMinor, lang)} — {tx(`${r.bankName || r.payoutMethod} (${r.accountNumber})`)}</td>
                  <td>
                    <input
                      aria-label={`withdraw-reason-${r.id}`}
                      value={reasons[r.id] ?? ""}
                      onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })}
                    />
                  </td>
                  <td>
                    <div className="actions">
                      <button type="button" disabled={busy} onClick={() => void decide("withdrawal", r.id, "approve")}>
                        {choose({ bn: "অনুমোদন", en: "Approve" })}
                      </button>
                      <button type="button" className="danger" disabled={busy} onClick={() => void decide("withdrawal", r.id, "reject")}>
                        {choose({ bn: "প্রত্যাখ্যান ও রিফান্ড", en: "Reject & refund" })}
                      </button>
                    </div>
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

/** Part B #9 & #10: ট্রেড লাইসেন্স তথ্য প্রদান ও নবায়ন তালিকা. */
export function TradeLicensesPage({ onOpenApplication }: { onOpenApplication: (id: string) => void }) {
  const [lang] = useLanguage();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState("");

  const load = useCallback(async (query: string) => {
    try {
      const res: any = await api(`/trade-licenses${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`);
      setRows(res.items ?? []);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load(q);
  }, [load, q]);

  return (
    <section className="panel" data-testid="trade-licenses-page">
      <h2>{choose({ bn: "ট্রেড লাইসেন্স তথ্য প্রদান ও তালিকা", en: "Trade license information & registry" })}</h2>
      <div className="field">
        <label htmlFor="tl-search">{choose({ bn: "প্রতিষ্ঠান, মালিক বা লাইসেন্স নম্বর খুঁজুন", en: "Search business, owner, or license #" })}</label>
        <input id="tl-search" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {err && <p role="alert" className="error-summary">{err}</p>}
      {rows.length === 0 ? (
        <p className="hint">{choose({ bn: "কোনো ট্রেড লাইসেন্স পাওয়া যায়নি।", en: "No trade licenses found." })}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{choose({ bn: "প্রতিষ্ঠান ও মালিক", en: "Business & owner" })}</th>
                <th>{choose({ bn: "লাইসেন্স / আবেদন নম্বর", en: "License / Ref" })}</th>
                <th>{choose({ bn: "অবস্থা ও তারিখ", en: "Status & date" })}</th>
                <th>{choose({ bn: "কার্যক্রম", en: "Actions" })}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.applicationId}>
                  <td>
                    <strong>{tx(r.businessNameBn || r.businessNameEn || r.citizenNameBn)}</strong>
                    <div><small>{tx(r.citizenNameBn)} ({tx(r.citizenNameEn)})</small></div>
                  </td>
                  <td>
                    <code>{tx(r.certificateNumber || r.applicationReference)}</code>
                  </td>
                  <td>
                    {tx(r.certificateStatus || r.state)}
                    {r.issuedAt ? <div><small>{formatDateTime(r.issuedAt, lang)}</small></div> : null}
                  </td>
                  <td>
                    <button type="button" className="secondary" onClick={() => onOpenApplication(r.applicationId)}>
                      {r.canRenew
                        ? choose({ bn: "বিস্তারিত / নবায়ন", en: "Open / Renew" })
                        : choose({ bn: "বিস্তারিত দেখুন", en: "Open details" })}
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

/** Part B #14: Chairman / Admin approves pending Employer / UDC account requests in their union. */
export function OfficeUserApprovalsPage() {
  const [lang] = useLanguage();
  const [status, setStatus] = useState<"PENDING" | "APPROVED" | "REJECTED">("PENDING");
  const [rows, setRows] = useState<any[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res: any = await api(`/office/account-requests?status=${status}`);
      setRows(res.items ?? []);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api(`/office/account-requests/${id}/decision`, "POST", {
        decision,
        ...(decision === "reject" ? { reason: (reasons[id] || "যোগ্যতা নিশ্চিত হয়নি / Request rejected").trim() } : {}),
      });
      await load();
      setMsg(choose({ bn: "ইউজার অনুমোদনের সিদ্ধান্ত সংরক্ষিত হয়েছে।", en: "Account request decision saved." }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" data-testid="office-user-approvals-page">
      <h2>{choose({ bn: "প্রশাসনিক ইউজার অনুমোদন", en: "Office user approvals" })}</h2>
      <div className="actions" style={{ marginBottom: "0.75rem" }}>
        {(["PENDING", "APPROVED", "REJECTED"] as const).map((s) => (
          <button key={s} type="button" className={status === s ? "" : "secondary"} onClick={() => setStatus(s)}>
            {tx(s)}
          </button>
        ))}
      </div>
      {msg && <p role="status" className="notice">{msg}</p>}
      {err && <p role="alert" className="error-summary">{err}</p>}
      {rows.length === 0 ? (
        <p className="hint">{choose({ bn: "কোনো ইউজার অনুরোধ নেই।", en: "No office user requests found." })}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{choose({ bn: "নাম ও যোগাযোগ", en: "Name & contact" })}</th>
                <th>{choose({ bn: "পদের ধরন", en: "Account type" })}</th>
                <th>{choose({ bn: "তারিখ", en: "Requested" })}</th>
                {status === "PENDING" && <th>{choose({ bn: "সিদ্ধান্ত", en: "Action" })}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{tx(r.nameBn || r.displayName)}</strong>
                    <div><small>{tx(r.email)}</small></div>
                  </td>
                  <td>{choose({ bn: r.accountLabelBn || r.accountType, en: r.accountLabelEn || r.accountType })}</td>
                  <td>{formatDateTime(r.createdAt, lang)}</td>
                  {status === "PENDING" && (
                    <td>
                      <input
                        aria-label={`user-reject-reason-${r.id}`}
                        placeholder={choose({ bn: "প্রত্যাখ্যানের কারণ (৮+ অক্ষর)", en: "Reject reason (8+ chars)" })}
                        value={reasons[r.id] ?? ""}
                        onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })}
                        style={{ marginBottom: "0.4rem" }}
                      />
                      <div className="actions">
                        <button type="button" disabled={busy} onClick={() => void decide(r.id, "approve")}>
                          {choose({ bn: "অনুমোদন", en: "Approve" })}
                        </button>
                        <button type="button" className="danger" disabled={busy} onClick={() => void decide(r.id, "reject")}>
                          {choose({ bn: "প্রত্যাখ্যান", en: "Reject" })}
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Part B #8, #12, #17: Certificate Download Center + Batil (Revocation) Requests & Chairman Queue. */
export function CertificatesDownloadsAndRevocation({
  role,
  onOpenApplication,
}: {
  role: string;
  onOpenApplication: (id: string) => void;
}) {
  const [lang] = useLanguage();
  const [issued, setIssued] = useState<any[]>([]);
  const [revocations, setRevocations] = useState<any[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [apps, revs]: any[] = await Promise.all([
        api("/applications?state=ISSUED&pageSize=100"),
        api("/revocation-requests"),
      ]);
      setIssued(apps.items ?? []);
      setRevocations(revs.items ?? []);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function requestRevoke(certId: string) {
    const reason = (reasons[certId] ?? "").trim();
    if (reason.length < 5) {
      setErr(choose({ bn: "বাতিলের কারণ কমপক্ষে ৫ অক্ষরের হতে হবে।", en: "Revocation reason must be at least 5 characters." }));
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api(`/certificates/${certId}/revocation-requests`, "POST", { reason });
      setReasons({ ...reasons, [certId]: "" });
      await load();
      setMsg(choose({ bn: "সনদ বাতিলের অনুরোধ জমা হয়েছে।", en: "Certificate revocation request submitted." }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function decideRevoke(id: string, decision: "approve" | "reject") {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api(`/revocation-requests/${id}/decide`, "POST", {
        decision,
        ...(decision === "reject" ? { reason: (reasons[id] || "অনুরোধ নামঞ্জুর / Request rejected").trim() } : {}),
      });
      await load();
      setMsg(choose({ bn: "বাতিল অনুরোধের সিদ্ধান্ত সম্পন্ন হয়েছে।", en: "Revocation request decided." }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="certificates-center-page">
      <section className="panel">
        <h2>{choose({ bn: "প্রস্তুত ও ডাউনলোডযোগ্য সনদসমূহ", en: "Ready & downloadable certificates" })}</h2>
        {msg && <p role="status" className="notice">{msg}</p>}
        {err && <p role="alert" className="error-summary">{err}</p>}
        {issued.length === 0 ? (
          <p className="hint">{choose({ bn: "এখনো কোনো ইস্যুকৃত সনদ নেই।", en: "No issued certificates yet." })}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{choose({ bn: "সেবা ও রেফারেন্স", en: "Service & reference" })}</th>
                  <th>{choose({ bn: "সনদ ডাউনলোড ও প্রিন্ট", en: "Downloads & prints" })}</th>
                  <th>{choose({ bn: "সনদ বাতিলের অনুরোধ", en: "Request revocation" })}</th>
                </tr>
              </thead>
              <tbody>
                {issued.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{tx(a.serviceNameBn || a.serviceNameEn || `Service #${a.serviceNo}`)}</strong>
                      <div><code>{tx(a.certificate?.number || a.reference)}</code></div>
                    </td>
                    <td>
                      <div className="actions">
                        {a.certificate?.id && (
                          <>
                            <a className="button bangla-pdf-button" href={`/api/v1/certificates/${a.certificate.id}/pdf`} target="_blank" rel="noreferrer">
                              {choose({ bn: "বাংলা সনদ", en: "Bangla PDF" })}
                            </a>
                            <a className="button secondary" href={`/api/v1/certificates/${a.certificate.id}/pdf?lang=en`} target="_blank" rel="noreferrer">
                              {choose({ bn: "English PDF", en: "English PDF" })}
                            </a>
                          </>
                        )}
                        <a className="button secondary" href={`/api/v1/applications/${a.id}/application-copy.pdf`} target="_blank" rel="noreferrer">
                          {choose({ bn: "আবেদন কপি", en: "App copy" })}
                        </a>
                        <a className="button secondary" href={`/api/v1/applications/${a.id}/challan.pdf`} target="_blank" rel="noreferrer">
                          {choose({ bn: "চালান", en: "Challan" })}
                        </a>
                        <button type="button" className="secondary" onClick={() => onOpenApplication(a.id)}>
                          {choose({ bn: "বিস্তারিত / নবায়ন", en: "Open / Renew" })}
                        </button>
                      </div>
                    </td>
                    <td>
                      {a.certificate?.id && a.certificate?.status !== "REVOKED" ? (
                        <div className="actions">
                          <input
                            aria-label={`revoke-req-${a.certificate.id}`}
                            placeholder={choose({ bn: "বাতিলের কারণ", en: "Revocation reason" })}
                            value={reasons[a.certificate.id] ?? ""}
                            onChange={(e) => setReasons({ ...reasons, [a.certificate.id]: e.target.value })}
                          />
                          <button type="button" className="danger" disabled={busy} onClick={() => void requestRevoke(a.certificate.id)}>
                            {choose({ bn: "বাতিলের অনুরোধ", en: "Request cancel" })}
                          </button>
                        </div>
                      ) : (
                        <span className="status">{choose({ bn: "বাতিলকৃত", en: "Revoked" })}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" data-testid="revocation-requests-panel">
        <h2>{choose({ bn: "সনদ বাতিল অনুরোধ তালিকা", en: "Certificate revocation requests" })}</h2>
        {revocations.length === 0 ? (
          <p className="hint">{choose({ bn: "কোনো বাতিল অনুরোধ নেই।", en: "No revocation requests." })}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{choose({ bn: "সনদ ও সেবা", en: "Certificate" })}</th>
                  <th>{choose({ bn: "কারণ", en: "Reason" })}</th>
                  <th>{choose({ bn: "অবস্থা", en: "Status" })}</th>
                  {role === "approver" && <th>{choose({ bn: "সিদ্ধান্ত", en: "Decision" })}</th>}
                </tr>
              </thead>
              <tbody>
                {revocations.map((rr) => (
                  <tr key={rr.id}>
                    <td>
                      <code>{tx(rr.certificateNumber)}</code>
                      <div><small>{tx(rr.serviceNameBn || rr.serviceNameEn)} — {tx(rr.citizenNameBn)}</small></div>
                    </td>
                    <td>{tx(rr.reason)}{rr.decisionNote ? <div><small>{tx(rr.decisionNote)}</small></div> : null}</td>
                    <td>{tx(rr.status)} · {formatDateTime(rr.createdAt, lang)}</td>
                    {role === "approver" && (
                      <td>
                        {rr.status === "PENDING" ? (
                          <div className="actions">
                            <input
                              aria-label={`rev-decide-reason-${rr.id}`}
                              placeholder={choose({ bn: "মন্তব্য / কারণ", en: "Reason" })}
                              value={reasons[rr.id] ?? ""}
                              onChange={(e) => setReasons({ ...reasons, [rr.id]: e.target.value })}
                            />
                            <button type="button" disabled={busy} onClick={() => void decideRevoke(rr.id, "approve")}>
                              {choose({ bn: "বাতিল অনুমোদন", en: "Approve revoke" })}
                            </button>
                            <button type="button" className="danger" disabled={busy} onClick={() => void decideRevoke(rr.id, "reject")}>
                              {choose({ bn: "নামঞ্জুর", en: "Reject" })}
                            </button>
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
