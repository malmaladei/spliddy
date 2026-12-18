import { Plus, Share } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Avatar, Card, NavBar, Toaster, toast } from "../components/ui";
import { ME, balances, dayLabel, eur, findGroup, person, settlements, total, type Group as G } from "../mock";
import Groups from "./Groups";

export default function Group() {
  const { id } = useParams();
  const g = findGroup(id);
  const [tab, setTab] = useState<"ausgaben" | "salden">("ausgaben");
  if (!g) return <Groups />;
  const me = balances(g)[ME];

  return (
    <div className="pb-safe min-h-full pb-28">
      <NavBar
        back="/"
        right={
          <button onClick={() => toast("Einladen kommt später")} aria-label="Teilen" className="p-2 text-brand active:opacity-50">
            <Share size={21} />
          </button>
        }
      />
      <div className="px-5">
        <div className="flex items-center gap-3">
          <div className="flex size-14 items-center justify-center rounded-2xl text-3xl" style={{ background: g.tint }}>
            {g.emoji}
          </div>
          <div>
            <h1 className="text-[28px] leading-tight font-bold tracking-tight">{g.name}</h1>
            <div className="mt-0.5 flex -space-x-1.5">
              {g.members.map((m) => (
                <Avatar key={m.id} p={m} size={22} />
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Card className="p-4">
            <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">Gesamt</div>
            <div className="tabular mt-1 text-xl font-bold">{eur(total(g))}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">{me >= 0 ? "Du bekommst" : "Du schuldest"}</div>
            <div className={`tabular mt-1 text-xl font-bold ${me >= 0 ? "text-plus" : "text-minus"}`}>{eur(Math.abs(me))}</div>
          </Card>
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-stone-200/70 p-0.5 text-sm font-semibold">
          {(["ausgaben", "salden"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-[10px] py-1.5 transition-all ${tab === t ? "bg-white shadow-sm" : "text-stone-500"}`}
            >
              {t === "ausgaben" ? "Ausgaben" : "Salden"}
            </button>
          ))}
        </div>

        {tab === "ausgaben" ? <Expenses g={g} /> : <Balances g={g} />}
      </div>

      <Link
        to={`/g/${g.id}/neu`}
        className="fixed bottom-[max(env(safe-area-inset-bottom),16px)] left-1/2 z-30 mb-2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-brand px-6 py-3.5 font-semibold text-white shadow-xl shadow-brand/30 active:scale-95 transition-transform"
      >
        <Plus size={20} strokeWidth={2.6} /> Ausgabe
      </Link>
      <Toaster />
    </div>
  );
}

function Expenses({ g }: { g: G }) {
  const sorted = [...g.expenses].sort((a, b) => b.date.localeCompare(a.date));
  const days = [...new Set(sorted.map((e) => e.date))];
  return (
    <div className="animate-fade mt-4 space-y-5">
      {days.map((d) => (
        <section key={d}>
          <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{dayLabel(d)}</h2>
          <Card className="divide-y divide-stone-100">
            {sorted
              .filter((e) => e.date === d)
              .map((e) => {
                const payer = person(g, e.paidBy);
                const share = e.split.includes(ME) ? e.amount / e.split.length : 0;
                const mineDelta = (e.paidBy === ME ? e.amount : 0) - share;
                return (
                  <button key={e.id} onClick={() => toast()} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-stone-50">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-stone-100 text-xl">{e.emoji}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{e.title}</div>
                      <div className="text-[13px] text-stone-500">
                        {payer.id === ME ? "Du hast" : `${payer.name} hat`} {eur(e.amount)} bezahlt
                      </div>
                    </div>
                    <div className={`tabular text-right text-[15px] font-semibold ${mineDelta >= 0 ? "text-plus" : "text-minus"}`}>
                      {mineDelta >= 0 ? "+" : "−"}
                      {eur(Math.abs(mineDelta))}
                    </div>
                  </button>
                );
              })}
          </Card>
        </section>
      ))}
    </div>
  );
}

function Balances({ g }: { g: G }) {
  const b = balances(g);
  const max = Math.max(...Object.values(b).map(Math.abs), 1);
  const s = settlements(g);
  return (
    <div className="animate-fade mt-4 space-y-5">
      <Card className="space-y-3 p-4">
        {g.members.map((m) => {
          const v = b[m.id];
          const w = (Math.abs(v) / max) * 50;
          return (
            <div key={m.id} className="flex items-center gap-3">
              <Avatar p={m} size={30} />
              <div className="w-12 text-sm font-medium">{m.name}</div>
              <div className="relative h-7 flex-1">
                <div className="absolute inset-y-0 left-1/2 w-px bg-stone-200" />
                <div
                  className={`absolute inset-y-1 rounded-md ${v >= 0 ? "left-1/2 bg-plus/80" : "right-1/2 bg-minus/80"}`}
                  style={{ width: `${w}%` }}
                />
              </div>
              <div className={`tabular w-24 text-right text-sm font-semibold ${v >= 0 ? "text-plus" : "text-minus"}`}>
                {v >= 0 ? "+" : "−"}
                {eur(Math.abs(v))}
              </div>
            </div>
          );
        })}
      </Card>

      <section>
        <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">So wird ausgeglichen</h2>
        {s.length === 0 ? (
          <Card className="p-6 text-center text-stone-500">Alles ausgeglichen 🎉</Card>
        ) : (
          <Card className="divide-y divide-stone-100">
            {s.map((t, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <div className="flex -space-x-2">
                  <Avatar p={person(g, t.from)} size={30} />
                  <Avatar p={person(g, t.to)} size={30} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">
                    <span className="font-medium">{person(g, t.from).name}</span> zahlt an <span className="font-medium">{person(g, t.to).name}</span>
                  </div>
                  <div className="tabular font-semibold">{eur(t.amount)}</div>
                </div>
                <button onClick={() => toast()} className="rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand active:opacity-60">
                  Erledigt
                </button>
              </div>
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}
