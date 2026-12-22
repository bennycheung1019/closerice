// React 19 calls the returned cleanup when the dialog is removed. Each nested
// dialog (including the portalled district chooser) owns its own Tab cycle.
export function dialogFocus(dialog: HTMLElement | null) {
  if (!dialog) return;
  const opener = document.activeElement;
  if (!dialog.contains(opener)) {
    dialog.tabIndex = -1;
    dialog.focus({ preventScroll: true });
  }
  function cycle(event: KeyboardEvent) {
    if (event.key !== "Tab") return;
    const items = [...dialog!.querySelectorAll<HTMLElement>(
      "button:enabled, a[href], input:enabled, textarea:enabled, select:enabled, summary, [tabindex='0']"
    )].filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  }
  dialog.addEventListener("keydown", cycle);
  return () => {
    dialog.removeEventListener("keydown", cycle);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  };
}
