// Anleitung „Zum Home-Bildschirm hinzufügen“, passend zum Browser.
import { Download, EllipsisVertical, Menu, MonitorDown, Plus, Share, SquarePlus, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Card, Sheet } from "./components/ui";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

// Chrome/Edge/Samsung feuern das Event früh, daher schon beim Laden der Seite abfangen.
let deferred: PromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as PromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    localStorage.setItem(DONE_KEY(), "1");
    emit();
  });
}
function DONE_KEY() {
  return "spliddy-install-hidden";
}
const usePrompt = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => deferred,
  );

export type Platform =
  | "ios-safari"
  | "ios-other"
  | "android-chrome"
  | "android-samsung"
  | "android-firefox"
  | "android-other"
  | "desktop-chromium"
  | "desktop-safari"
  | "unsupported";

export function detectPlatform(ua = navigator.userAgent, touch = navigator.maxTouchPoints): Platform {
  // iPadOS meldet sich als Mac, hat aber Touch.
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) ? "ios-other" : "ios-safari";
  if (/Android/.test(ua)) {
    if (/SamsungBrowser/.test(ua)) return "android-samsung";
    if (/Firefox/.test(ua)) return "android-firefox";
    if (/Chrome\//.test(ua) && !/OPR|EdgA|wv\)/.test(ua)) return "android-chrome";
    return "android-other";
  }
  if (/Edg\/|Chrome\//.test(ua) && !/OPR/.test(ua)) return "desktop-chromium";
  if (/Safari\//.test(ua) && /Version\/(1[7-9]|[2-9]\d)/.test(ua) && /Macintosh/.test(ua)) return "desktop-safari";
  return "unsupported";
}

export const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

const Key = ({ children }: { children: ReactNode }) => (
  <span className="mx-0.5 inline-flex translate-y-[3px] items-center rounded-md bg-stone-200/80 px-1.5 py-0.5 text-stone-700">{children}</span>
);

function steps(p: Platform): { title: string; steps: ReactNode[]; note?: string } {
  switch (p) {
    case "ios-safari":
      return {
        title: "iPhone und iPad (Safari)",
        steps: [
          <>Unten (iPad: oben rechts) auf Teilen <Key><Share size={15} /></Key> tippen.</>,
          <>Nach unten scrollen und <b>Zum Home-Bildschirm</b> <Key><SquarePlus size={15} /></Key> wählen.</>,
          <>Oben rechts auf <b>Hinzufügen</b> tippen.</>,
        ],
        note: "Danach startet spliddy wie eine App, im Vollbild und mit Push-Mitteilungen.",
      };
    case "ios-other":
      return {
        title: "iPhone und iPad (Chrome, Firefox, Edge)",
        steps: [
          <>Auf Teilen <Key><Share size={15} /></Key> tippen, in Chrome oben rechts neben der Adresse.</>,
          <><b>Zum Home-Bildschirm</b> wählen. Fehlt der Eintrag, unter <b>Mehr</b> nachsehen.</>,
          <>Mit <b>Hinzufügen</b> bestätigen.</>,
        ],
        note: "Klappt es nicht, den Link in Safari öffnen und dort hinzufügen.",
      };
    case "android-chrome":
      return {
        title: "Android (Chrome)",
        steps: [
          <>Oben rechts auf das Menü <Key><EllipsisVertical size={15} /></Key> tippen.</>,
          <><b>App installieren</b> oder <b>Zum Startbildschirm hinzufügen</b> wählen.</>,
          <>Mit <b>Installieren</b> bestätigen.</>,
        ],
      };
    case "android-samsung":
      return {
        title: "Android (Samsung Internet)",
        steps: [
          <>Unten rechts auf das Menü <Key><Menu size={15} /></Key> tippen.</>,
          <><b>Seite hinzufügen zu</b> und dann <b>Startbildschirm</b> wählen.</>,
          <>Mit <b>Hinzufügen</b> bestätigen.</>,
        ],
      };
    case "android-firefox":
      return {
        title: "Android (Firefox)",
        steps: [
          <>Auf das Menü <Key><EllipsisVertical size={15} /></Key> tippen.</>,
          <><b>Installieren</b> oder <b>Zum Startbildschirm hinzufügen</b> wählen.</>,
          <>Mit <b>Hinzufügen</b> bestätigen.</>,
        ],
      };
    case "android-other":
      return {
        title: "Android",
        steps: [
          <>Das Browser-Menü öffnen <Key><EllipsisVertical size={15} /></Key>.</>,
          <><b>Zum Startbildschirm hinzufügen</b> oder <b>Installieren</b> wählen.</>,
        ],
        note: "Am zuverlässigsten klappt es in Chrome.",
      };
    case "desktop-chromium":
      return {
        title: "Computer (Chrome, Edge)",
        steps: [
          <>In der Adressleiste rechts auf Installieren <Key><MonitorDown size={15} /></Key> klicken.</>,
          <>Oder im Menü <Key><EllipsisVertical size={15} /></Key> unter <b>Streamen, speichern und teilen</b> auf <b>Seite als App installieren</b>.</>,
        ],
      };
    case "desktop-safari":
      return {
        title: "Mac (Safari)",
        steps: [
          <>In der Menüleiste <b>Ablage</b> öffnen.</>,
          <><b>Zum Dock hinzufügen</b> wählen und bestätigen.</>,
        ],
      };
    default:
      return {
        title: "Dieser Browser",
        steps: [<>Dieser Browser kann Web-Apps nicht installieren. Öffne spliddy auf dem Handy in Safari (iPhone) oder Chrome (Android).</>],
      };
  }
}

/** Kompakte Karte auf der Startseite, öffnet die Anleitung. Versteckt sich, wenn spliddy schon als App läuft. */
export function InstallHint({ className = "" }: { className?: string }) {
  const prompt = usePrompt();
  const [platform] = useState(() => detectPlatform());
  const [hidden, setHidden] = useState(() => isStandalone() || localStorage.getItem(DONE_KEY()) === "1");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(display-mode: standalone)");
    const on = () => mq.matches && setHidden(true);
    mq?.addEventListener?.("change", on);
    return () => mq?.removeEventListener?.("change", on);
  }, []);
  if (hidden || (platform === "unsupported" && !prompt)) return null;

  const install = async () => {
    if (!prompt) return setOpen(true);
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === "accepted") setHidden(true);
  };
  const s = steps(platform);

  return (
    <>
      <Card className={`p-3.5 ${className}`}>
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-teal-800 text-lg shadow-sm">💸</div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] leading-tight font-semibold">{platform.startsWith("desktop") ? "Als App installieren" : "Auf den Home-Bildschirm"}</div>
            <div className="text-[13px] leading-tight text-stone-500">Startet wie eine App, auch offline</div>
          </div>
          <Button variant="soft" className="!px-4 !py-2 text-sm" onClick={prompt ? install : () => setOpen(true)}>
            {prompt ? (<><Download size={15} /> Installieren</>) : "So geht's"}
          </Button>
          <button
            aria-label="Ausblenden"
            onClick={() => {
              localStorage.setItem(DONE_KEY(), "1");
              setHidden(true);
            }}
            className="p-1 text-stone-400"
          >
            <X size={17} />
          </button>
        </div>
      </Card>
      <AnimatePresence>
        {open && (
          <Sheet key="install" title="Zum Home-Bildschirm" onClose={() => setOpen(false)}>
            <div className="px-5 pt-2 pb-10">
              <div className="mx-auto flex size-16 items-center justify-center rounded-[20px] bg-gradient-to-br from-teal-500 to-teal-800 text-3xl shadow-lg shadow-brand/30">💸</div>
              <h2 className="mt-4 text-center text-[22px] font-bold tracking-tight">{s.title}</h2>
              <ol className="mt-6 space-y-3">
                {s.steps.map((step, i) => (
                  <li key={i} className="flex gap-3 rounded-2xl bg-white p-4">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{i + 1}</span>
                    <span className="pt-0.5 text-[15px] leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
              {s.note && <p className="mt-4 px-1 text-center text-[13px] text-stone-500">{s.note}</p>}
              {prompt && (
                <Button className="mt-6 w-full" onClick={install}>
                  <Plus size={18} /> Jetzt installieren
                </Button>
              )}
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
