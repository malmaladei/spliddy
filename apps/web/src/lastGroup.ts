// Die zuletzt geöffnete Gruppe merken (pro Gerät), damit die App beim nächsten Öffnen direkt dort startet.

const KEY = "last-group";
const LAUNCHED = "launched";

export const lastGroup = () => localStorage.getItem(KEY);
export const rememberGroup = (id: string) => localStorage.setItem(KEY, id);
export const forgetGroup = () => localStorage.removeItem(KEY);

/**
 * Vor dem ersten Rendern aufrufen. Nur beim echten Start auf „/“, nicht beim Neuladen: sessionStorage
 * überlebt ein Neuladen (z. B. durch ein Update), aber nicht das Schließen der App.
 */
export function openLastGroup() {
  const launched = sessionStorage.getItem(LAUNCHED);
  sessionStorage.setItem(LAUNCHED, "1");
  const id = lastGroup();
  if (launched || !id || location.pathname !== "/") return;
  // Die Übersicht bleibt im Verlauf darunter liegen, damit „Zurück“ dorthin führt statt aus der App heraus.
  history.pushState(null, "", `/g/${id}`);
}
