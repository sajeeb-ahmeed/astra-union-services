import React from "react";
import { choose } from "./i18n.js";

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: { bn: string; en: string };
  message: { bn: string; en: string };
  confirmLabel?: { bn: string; en: string };
  cancelLabel?: { bn: string; en: string };
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(15, 23, 42, 0.56)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="app-confirm-title"
        aria-describedby="app-confirm-desc"
        style={{
          background: "#ffffff",
          color: "#111827",
          borderRadius: "10px",
          border: "1px solid #d1d5db",
          boxShadow: "0 18px 40px rgba(0,0,0,0.22)",
          maxWidth: "440px",
          width: "100%",
          maxHeight: "calc(100vh - 32px)",
          overflowY: "auto",
          overscrollBehavior: "contain",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        <h3 id="app-confirm-title" style={{ margin: 0, fontSize: "1.1rem" }}>
          {choose(title)}
        </h3>
        <p id="app-confirm-desc" style={{ margin: 0, fontSize: "0.94rem", color: "#374151" }}>
          {choose(message)}
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "6px" }}>
          <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
            {choose(cancelLabel ?? { bn: "বাতিল", en: "Cancel" })}
          </button>
          <button
            type="button"
            className={danger ? "danger" : undefined}
            data-testid="confirm-dialog-accept"
            disabled={busy}
            onClick={onConfirm}
          >
            {choose(confirmLabel ?? { bn: "নিশ্চিত করুন", en: "Confirm" })}
          </button>
        </div>
      </div>
    </div>
  );
}
