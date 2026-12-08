import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { choose } from "./i18n.js";

/**
 * H6: Owner-verified facts store for Sohayika AI.
 * Grounding priority is: owner-verified facts first -> live DB -> LLM text.
 */
const lbl = (bn: string, en: string) => choose({ bn, en });

interface VerifiedFact {
  id: string;
  topic: string;
  bnText: string;
  enText: string;
  banglishText: string;
  enabled: boolean;
  sortOrder: number;
  updatedAt: string;
}

export function OwnerAiVerifiedFacts() {
  const [facts, setFacts] = useState<VerifiedFact[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ bnText: "", enText: "", banglishText: "", sortOrder: 100 });
  const [newForm, setNewForm] = useState({ topic: "", bnText: "", enText: "", banglishText: "", sortOrder: 100 });
  const [confirmDelete, setConfirmDelete] = useState<VerifiedFact | null>(null);

  const load = () => {
    setLoading(true);
    return api<{ facts: VerifiedFact[] }>("/owner/ai-verified-facts")
      .then((res) => setFacts(res.facts ?? []))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    void load();
  }, []);

  const runAction = (p: Promise<unknown>, okMsg: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    p.then(() => {
      setMessage(okMsg);
      return load();
    })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };

  const canCreate = newForm.topic.trim().length >= 2 && newForm.bnText.trim().length >= 2 && newForm.enText.trim().length >= 2;

  return (
    <section className="panel" aria-labelledby="owner-ai-facts-title" data-testid="owner-ai-verified-facts">
      <h3 id="owner-ai-facts-title">{lbl("AI যাচাইকৃত তথ্যভাণ্ডার (Verified Facts)", "AI Verified Facts Store")}</h3>
      <p className="hint">
        {lbl(
          "সহায়িকা AI প্রথমে এখানকার সক্রিয় যাচাইকৃত তথ্য ব্যবহার করে (তারপর লাইভ ডাটাবেস, শেষে মডেল)। অফিসের সময়, হটলাইন/হোয়াটসঅ্যাপ, ফি নীতি ও যাচাই তথ্য এখান থেকে যোগ বা হালনাগাদ করুন।",
          "Sohayika AI prioritizes enabled facts here ahead of live DB context and model prose. Manage verified office hours, hotline/WhatsApp, fee policy, and verification guidance.",
        )}
      </p>

      {error && (
        <div className="status-banner error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="status-banner ok" role="status">
          {message}
        </div>
      )}

      {loading && facts.length === 0 ? (
        <p className="hint" role="status">
          {lbl("যাচাইকৃত তথ্য লোড হচ্ছে…", "Loading verified facts…")}
        </p>
      ) : (
        <div className="table-wrap" style={{ maxHeight: "none" }}>
          <table>
            <thead>
              <tr>
                <th>{lbl("বিষয় (Topic)", "Topic")}</th>
                <th>{lbl("বাংলা তথ্য", "Bangla Text")}</th>
                <th>{lbl("ইংরেজি তথ্য", "English Text")}</th>
                <th>{lbl("অবস্থা", "Status")}</th>
                <th>{lbl("কাজ", "Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {facts.map((f) => (
                <tr key={f.id} data-testid={`ai-fact-row-${f.topic}`}>
                  <td>
                    <code>{f.topic}</code>
                  </td>
                  <td>
                    {editingId === f.id ? (
                      <textarea
                        rows={2}
                        value={editDraft.bnText}
                        onChange={(e) => setEditDraft((d) => ({ ...d, bnText: e.target.value }))}
                        data-testid={`ai-fact-edit-bn-${f.topic}`}
                      />
                    ) : (
                      f.bnText
                    )}
                  </td>
                  <td>
                    {editingId === f.id ? (
                      <div style={{ display: "grid", gap: 4 }}>
                        <textarea
                          rows={2}
                          value={editDraft.enText}
                          onChange={(e) => setEditDraft((d) => ({ ...d, enText: e.target.value }))}
                          data-testid={`ai-fact-edit-en-${f.topic}`}
                        />
                        <input
                          type="text"
                          placeholder={lbl("Banglish (ঐচ্ছিক)", "Banglish (optional)")}
                          value={editDraft.banglishText}
                          onChange={(e) => setEditDraft((d) => ({ ...d, banglishText: e.target.value }))}
                        />
                      </div>
                    ) : (
                      f.enText
                    )}
                  </td>
                  <td>
                    <span className={`status-pill ${f.enabled ? "ok" : "muted"}`}>
                      {f.enabled ? lbl("সক্রিয়", "Enabled") : lbl("বন্ধ", "Disabled")}
                    </span>
                  </td>
                  <td>
                    <div className="row-actions" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {editingId === f.id ? (
                        <>
                          <button
                            type="button"
                            className="btn small"
                            disabled={busy}
                            data-testid={`ai-fact-save-${f.topic}`}
                            onClick={() => {
                              setEditingId(null);
                              runAction(
                                api(`/owner/ai-verified-facts/${f.id}`, "PUT", editDraft),
                                lbl("যাচাইকৃত তথ্য হালনাগাদ হয়েছে।", "Verified fact updated."),
                              );
                            }}
                          >
                            {lbl("সংরক্ষণ", "Save")}
                          </button>
                          <button type="button" className="btn secondary small" onClick={() => setEditingId(null)}>
                            {lbl("বাতিল", "Cancel")}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn secondary small"
                            disabled={busy}
                            data-testid={`ai-fact-edit-${f.topic}`}
                            onClick={() => {
                              setEditingId(f.id);
                              setEditDraft({
                                bnText: f.bnText,
                                enText: f.enText,
                                banglishText: f.banglishText ?? "",
                                sortOrder: f.sortOrder,
                              });
                            }}
                          >
                            {lbl("সম্পাদনা", "Edit")}
                          </button>
                          <button
                            type="button"
                            className="btn secondary small"
                            disabled={busy}
                            data-testid={`ai-fact-toggle-${f.topic}`}
                            onClick={() =>
                              runAction(
                                api(`/owner/ai-verified-facts/${f.id}`, "PATCH", { enabled: !f.enabled }),
                                f.enabled ? lbl("তথ্য বন্ধ করা হয়েছে।", "Fact disabled.") : lbl("তথ্য চালু করা হয়েছে।", "Fact enabled."),
                              )
                            }
                          >
                            {f.enabled ? lbl("বন্ধ করুন", "Disable") : lbl("চালু করুন", "Enable")}
                          </button>
                          <button
                            type="button"
                            className="btn secondary small"
                            disabled={busy}
                            onClick={() => setConfirmDelete(f)}
                          >
                            {lbl("মুছুন", "Delete")}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        style={{ marginTop: 18, display: "grid", gap: 10 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!canCreate || busy) return;
          runAction(
            api("/owner/ai-verified-facts", "POST", {
              topic: newForm.topic.trim(),
              bnText: newForm.bnText.trim(),
              enText: newForm.enText.trim(),
              banglishText: newForm.banglishText.trim(),
              sortOrder: Number(newForm.sortOrder) || 100,
            }).then(() => setNewForm({ topic: "", bnText: "", enText: "", banglishText: "", sortOrder: 100 })),
            lbl("নতুন যাচাইকৃত তথ্য যোগ হয়েছে।", "Verified fact added."),
          );
        }}
      >
        <strong>{lbl("নতুন যাচাইকৃত তথ্য যোগ করুন", "Add a verified fact")}</strong>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
          <input
            type="text"
            placeholder="topic_slug (e.g. emergency_help)"
            value={newForm.topic}
            onChange={(e) => setNewForm((f) => ({ ...f, topic: e.target.value }))}
            data-testid="ai-fact-new-topic"
          />
          <input
            type="text"
            placeholder={lbl("বাংলা যাচাইকৃত তথ্য", "Verified Bangla text")}
            value={newForm.bnText}
            onChange={(e) => setNewForm((f) => ({ ...f, bnText: e.target.value }))}
            data-testid="ai-fact-new-bn"
          />
          <input
            type="text"
            placeholder={lbl("ইংরেজি যাচাইকৃত তথ্য", "Verified English text")}
            value={newForm.enText}
            onChange={(e) => setNewForm((f) => ({ ...f, enText: e.target.value }))}
            data-testid="ai-fact-new-en"
          />
        </div>
        <div>
          <button type="submit" className="btn" disabled={!canCreate || busy} data-testid="ai-fact-add-btn">
            {lbl("তথ্য যোগ করুন", "Add Verified Fact")}
          </button>
        </div>
      </form>

      {confirmDelete && (
        <ConfirmDialog
          open={true}
          danger={true}
          title={{ bn: "যাচাইকৃত তথ্য মুছবেন?", en: "Delete verified fact?" }}
          message={{
            bn: `"${confirmDelete.topic}" তথ্যটি মুছে ফেলা হলে সহায়তা চ্যাট এটি আর ব্যবহার করবে না।`,
            en: `Delete verified fact "${confirmDelete.topic}"?`,
          }}
          confirmLabel={{ bn: "মুছে ফেলুন", en: "Delete" }}
          onConfirm={() => {
            const target = confirmDelete;
            setConfirmDelete(null);
            runAction(
              api(`/owner/ai-verified-facts/${target.id}`, "DELETE"),
              lbl("তথ্য মুছে ফেলা হয়েছে।", "Verified fact deleted."),
            );
          }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </section>
  );
}
