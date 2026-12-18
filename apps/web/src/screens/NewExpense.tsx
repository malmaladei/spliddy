import { Check, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { Avatar, Toaster, toast } from "../components/ui";
import { ME, eur, findGroup } from "../mock";
import Groups from "./Groups";

const EMOJIS = ["🛒", "🍕", "☕️", "🏠", "💡", "🚗", "🎬", "🎁", "✈️", "💊"];

export default function NewExpense() {
  const { id } = useParams();
  const nav = useNavigate();
  const g = findGroup(id);
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("🛒");
  const [payer, setPayer] = useState(ME);
  const [split, setSplit] = useState<string[]>(() => g?.members.map((m) => m.id) ?? []);
  if (!g) return <Groups />;

  const value = parseFloat(amount.replace(",", ".")) || 0;
  const per = split.length ? value / split.length : 0;
  const close = () => nav(`/g/${g.id}`);

  return (
    <div className="fixed inset-0 z-40 flex flex-col">
      <div className="animate-fade absolute inset-0 bg-black/30" onClick={close} />
      <div className="animate-sheet pb-safe relative mx-auto mt-[max(env(safe-area-inset-top),24px)] flex w-full max-w-md flex-1 flex-col overflow-y-auto rounded-t-3xl bg-paper">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-stone-300" />
        <div className="flex items-center justify-between px-4 py-2">
          <button onClick={close} aria-label="Abbrechen" className="rounded-full bg-stone-200/80 p-1.5 text-stone-600">
            <X size={18} />
          </button>
          <span className="font-semibold">Neue Ausgabe</span>
          <button
            onClick={() => toast("Speichern kommt mit der API")}
            aria-label="Speichern"
            className="rounded-full bg-brand p-1.5 text-white disabled:opacity-40"
            disabled={!value}
          >
            <Check size={18} strokeWidth={2.6} />
          </button>
        </div>

        <div className="px-5 pt-4 text-center">
          <div className="flex items-baseline justify-center gap-1">
            <input
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9,.]/g, ""))}
              style={{ width: `${Math.max(amount.length, 4) + 0.5}ch` }}
              className="tabular bg-transparent text-center text-5xl font-bold outline-none placeholder:text-stone-300"
              autoFocus
            />
            <span className="text-3xl font-bold text-stone-400">€</span>
          </div>
          <input
            placeholder="Wofür?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-3 w-full rounded-xl bg-white px-4 py-3 text-center text-[17px] outline-none"
          />
          <div className="-mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5">
            {EMOJIS.map((em) => (
              <button
                key={em}
                onClick={() => setEmoji(em)}
                className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-xl ${emoji === em ? "bg-brand-soft ring-2 ring-brand" : "bg-white"}`}
              >
                {em}
              </button>
            ))}
          </div>
        </div>

        <Section title="Bezahlt von">
          <div className="flex flex-wrap gap-2">
            {g.members.map((m) => (
              <button
                key={m.id}
                onClick={() => setPayer(m.id)}
                className={`flex items-center gap-2 rounded-full py-1 pr-3.5 pl-1 text-sm font-medium ${payer === m.id ? "bg-ink text-white" : "bg-white"}`}
              >
                <Avatar p={m} size={26} /> {m.name}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Aufgeteilt auf">
          <div className="divide-y divide-stone-100 rounded-2xl bg-white">
            {g.members.map((m) => {
              const on = split.includes(m.id);
              return (
                <button
                  key={m.id}
                  onClick={() => setSplit(on ? split.filter((x) => x !== m.id) : [...split, m.id])}
                  className="flex w-full items-center gap-3 px-4 py-2.5"
                >
                  <Avatar p={m} size={30} />
                  <span className="flex-1 text-left font-medium">{m.name}</span>
                  <span className="tabular text-sm text-stone-500">{on ? eur(per) : "–"}</span>
                  <span className={`flex size-6 items-center justify-center rounded-full ${on ? "bg-brand text-white" : "border-2 border-stone-300"}`}>
                    {on && <Check size={14} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
        <div className="h-8" />
      </div>
      <Toaster />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 px-5">
      <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{title}</h2>
      {children}
    </section>
  );
}
