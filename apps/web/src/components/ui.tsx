import { ChevronLeft } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { Person } from "../mock";

export function Avatar({ p, size = 32 }: { p: Person; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-paper"
      style={{ background: p.color, width: size, height: size, fontSize: size * 0.42 }}
    >
      {p.name[0]}
    </span>
  );
}

export function NavBar({ title, back, right }: { title?: string; back?: string; right?: ReactNode }) {
  return (
    <header className="pt-safe sticky top-0 z-20 bg-paper/85 backdrop-blur-xl">
      <div className="flex h-11 items-center justify-between px-2">
        {back ? (
          <Link to={back} className="flex items-center text-brand active:opacity-50">
            <ChevronLeft size={28} strokeWidth={2.2} />
            <span className="-ml-1 text-[17px]">Zurück</span>
          </Link>
        ) : (
          <span />
        )}
        {title && <span className="absolute left-1/2 -translate-x-1/2 text-[17px] font-semibold">{title}</span>}
        <div className="flex items-center gap-1 pr-2">{right}</div>
      </div>
    </header>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white shadow-[0_1px_2px_rgba(0,0,0,.04)] ${className}`}>{children}</div>;
}

/** Kleiner Hinweis „Noch ohne Funktion“, solange es keine API gibt. */
let pushToast: (msg: string) => void = () => {};
export const toast = (msg = "Noch ohne Funktion, kommt bald") => pushToast(msg);

export function Toaster() {
  const [msg, setMsg] = useState<{ text: string; key: number } | null>(null);
  useEffect(() => {
    pushToast = (text) => setMsg({ text, key: Date.now() });
    return () => {
      pushToast = () => {};
    };
  }, []);
  if (!msg) return null;
  return (
    <div
      key={msg.key}
      className="animate-toast fixed bottom-28 left-1/2 z-50 rounded-full bg-ink/90 px-4 py-2 text-sm font-medium whitespace-nowrap text-white shadow-lg"
    >
      {msg.text}
    </div>
  );
}
