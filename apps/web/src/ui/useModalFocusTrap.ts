import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared accessible modal behavior:
 * - Closes on Escape (unless blocked by caller)
 * - Traps Tab / Shift+Tab focus inside dialog container while open
 * - Moves initial focus inside the modal and restores focus on close
 *
 * R30 (BUG-8): the previous version re-ran its effect on EVERY render
 * of the caller — `onClose` was an inline arrow, so it was a new
 * function identity each render and a dependency of the effect — and
 * the effect cleanup restored the pre-open focus on every re-run. In
 * the AI chat that yanked focus out of the textarea on every keystroke
 * (the cleanup focused the launcher button, then the re-run's rAF
 * focused items[0], the theme-toggle button), so Enter never reached
 * the input. Three fixes, all in this hook:
 *   1. `onClose` lives in a ref and is NOT an effect dependency — the
 *      effect now runs only when `open` toggles (or the container
 *      changes), never on a keystroke re-render.
 *   2. Focus is restored ONLY on a genuine close (open -> false, or
 *      unmount while open) — never in the re-run cleanup.
 *   3. Initial focus prefers an element marked `data-autofocus`
 *      (the AI chat input) over items[0].
 */
export function useModalFocusTrap(
  open: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose?: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const prevFocusedRef = useRef<HTMLElement | null>(null);

  // Genuine-close restore: capture the pre-open element on the open
  // transition, restore it on the close transition. Runs only when
  // `open` changes, so typing inside the dialog never touches it.
  useEffect(() => {
    if (open) {
      prevFocusedRef.current =
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    } else {
      const prev = prevFocusedRef.current;
      prevFocusedRef.current = null;
      if (prev && document.contains(prev)) prev.focus();
    }
  }, [open]);

  // Unmount while open (dialogs that conditionally render): the close
  // transition above never runs, so restore here instead. After a
  // genuine close the ref is already null, so this is a no-op then.
  useEffect(
    () => () => {
      const prev = prevFocusedRef.current;
      prevFocusedRef.current = null;
      if (prev && document.contains(prev)) prev.focus();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const getFocusable = (): HTMLElement[] => {
      const root = containerRef.current;
      if (!root) return [];
      return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el.getClientRects().length > 0,
      );
    };

    const raf = window.requestAnimationFrame(() => {
      const root = containerRef.current;
      if (!root) return;
      if (root.contains(document.activeElement)) return;
      // The dialog's primary input (AI chat textarea) carries
      // data-autofocus — it wins over the first focusable control.
      const autofocus = root.querySelector<HTMLElement>("[data-autofocus]");
      if (autofocus) {
        autofocus.focus();
        return;
      }
      const items = getFocusable();
      if (items.length > 0) {
        items[0].focus();
      } else {
        if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
        root.focus();
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (onCloseRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (e.key !== "Tab") return;
      const items = getFocusable();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !containerRef.current?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !containerRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      // Deliberately NO focus restore here (BUG-8): this cleanup also
      // runs when the effect re-runs while the dialog stays open.
      // Restoration lives in the open-transition effect above.
    };
  }, [open, containerRef]);
}
