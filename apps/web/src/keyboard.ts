/**
 * iOS öffnet die Tastatur nur, wenn focus() direkt im Tipp-Handler passiert. Das Sheet
 * für eine neue Ausgabe wird aber erst nach der Navigation (Transition) und während der
 * Einflug-Animation gerendert, dann ignoriert Safari das autoFocus.
 *
 * Trick: Beim Tippen sofort ein unsichtbares Ersatzfeld fokussieren, damit die Tastatur
 * aufgeht. Sobald das echte Feld da ist, wandert der Fokus dorthin und die Tastatur bleibt offen.
 */
let proxy: HTMLInputElement | null = null;

export function primeKeyboard(inputMode: "decimal" | "text" = "decimal") {
  releaseKeyboard();
  const el = document.createElement("input");
  el.inputMode = inputMode;
  el.setAttribute("aria-hidden", "true");
  el.tabIndex = -1;
  // Im Bild und mit 16px Schrift, sonst zoomt bzw. ignoriert iOS den Fokus; aber unsichtbar.
  Object.assign(el.style, { position: "fixed", top: "0", left: "0", width: "1px", height: "1px", opacity: "0", fontSize: "16px", pointerEvents: "none" });
  document.body.appendChild(el);
  el.focus({ preventScroll: true });
  proxy = el;
  // Falls das echte Feld nie kommt, nicht ewig herumliegen lassen.
  setTimeout(() => {
    if (proxy === el) releaseKeyboard();
  }, 1500);
}

/** Fokus ins echte Feld legen und das Ersatzfeld wieder entfernen. */
export function handOffKeyboard(target: HTMLInputElement | null) {
  target?.focus({ preventScroll: true });
  releaseKeyboard();
}

function releaseKeyboard() {
  if (!proxy) return;
  const el = proxy;
  proxy = null;
  if (document.activeElement === el) el.blur();
  el.remove();
}
