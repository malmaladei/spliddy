import { Plus, Share } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { Avatar, Card, CountUp, GlassIcon, NavBar, Page, Stagger, spring, toast, usePage } from "../components/ui";
import { ME, balances, dayLabel, eur, findGroup, person, settlements, total, type Group as G } from "../mock";
import ExpenseSheet from "./ExpenseSheet";
import Groups from "./Groups";

const TABS = [
  { id: "ausgaben", label: "Ausgaben" },
  { id: "salden", label: "Salden" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function Group() {
  const { id } = useParams();
  const g = findGroup(id);
  const navigate = useNavigate();
  if (!g) return <Groups />;

  return (
    <Page
      back="/"
      aurora={[g.tint, "#fde68a", "#99f6e4"]}
      bottom={
        <motion.button
          whileTap={{ scale: 0.93 }}
          transition={spring.snappy}
          onClick={() => navigate(`/g/${g.id}/neu`)}
          className="glass-tint flex items-center gap-2 rounded-full px-7 py-3.5 font-semibold text-white"
        >
          <Plus size={20} strokeWidth={2.6} /> Ausgabe
        </motion.button>
      }
    >
      <GroupBody g={g} />
    </Page>
  );
}

function GroupBody({ g }: { g: G }) {
  const [tab, setTab] = useState<Tab>("ausgaben");
  const location = useLocation();
  const navigate = useNavigate();
  const { setReceded } = usePage();
  const sheetOpen = location.pathname.endsWith("/neu");
  const me = balances(g)[ME];

  useEffect(() => setReceded(sheetOpen), [sheetOpen, setReceded]);

  return (
    <>
      <NavBar
        back="/"
        title={g.name}
        right={
          <GlassIcon label="Teilen" onClick={() => toast("Einladen kommt später")}>
            <Share size={18} />
          </GlassIcon>
        }
      />
      <div className="relative px-5 pb-36">
        <div className="flex items-center gap-3">
          <motion.div
            initial={{ scale: 0.6, rotate: -12, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ ...spring.snappy, delay: 0.1 }}
            className="flex size-14 items-center justify-center rounded-2xl text-3xl shadow-sm"
            style={{ background: g.tint }}
          >
            {g.emoji}
          </motion.div>
          <div className="min-w-0">
            <h1 className="truncate text-[28px] leading-tight font-bold tracking-tight">{g.name}</h1>
            <div className="mt-0.5 flex -space-x-1.5">
              {g.members.map((m, i) => (
                <motion.span key={m.id} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...spring.snappy, delay: 0.15 + i * 0.05 }}>
                  <Avatar p={m} size={22} />
                </motion.span>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Stagger i={1}>
            <Card className="p-4">
              <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">Gesamt</div>
              <div className="tabular mt-1 text-xl font-bold">
                <CountUp value={total(g)} format={eur} />
              </div>
            </Card>
          </Stagger>
          <Stagger i={2}>
            <Card className="p-4">
              <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">{me >= 0 ? "Du bekommst" : "Du schuldest"}</div>
              <div className={`tabular mt-1 text-xl font-bold ${me >= 0 ? "text-plus" : "text-minus"}`}>
                <CountUp value={Math.abs(me)} format={eur} />
              </div>
            </Card>
          </Stagger>
        </div>

        <Segmented value={tab} onChange={setTab} />

        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={tab}
            initial={{ opacity: 0, x: tab === "salden" ? 40 : -40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: tab === "salden" ? -40 : 40 }}
            transition={spring.push}
          >
            {tab === "ausgaben" ? <Expenses g={g} /> : <Balances g={g} />}
          </motion.div>
        </AnimatePresence>
      </div>

      <AnimatePresence>{sheetOpen && <ExpenseSheet key="sheet" g={g} onClose={() => navigate(`/g/${g.id}`)} />}</AnimatePresence>
    </>
  );
}

/** Segment-Control mit gleitender Pille (layoutId). */
function Segmented({ value, onChange }: { value: Tab; onChange: (t: Tab) => void }) {
  return (
    <div className="glass mt-5 grid grid-cols-2 rounded-full p-1 text-sm font-semibold">
      {TABS.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)} className="relative rounded-full py-2">
          {value === t.id && (
            <motion.span
              layoutId="segment-pill"
              transition={spring.snappy}
              className="absolute inset-0 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,.12)]"
            />
          )}
          <span className={`relative transition-colors ${value === t.id ? "text-ink" : "text-stone-500"}`}>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

function Expenses({ g }: { g: G }) {
  const sorted = [...g.expenses].sort((a, b) => b.date.localeCompare(a.date));
  const days = [...new Set(sorted.map((e) => e.date))];
  let n = 0;
  return (
    <div className="mt-4 space-y-5">
      {days.map((d) => (
        <section key={d}>
          <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{dayLabel(d)}</h2>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            {sorted
              .filter((e) => e.date === d)
              .map((e) => {
                const payer = person(g, e.paidBy);
                const share = e.split.includes(ME) ? e.amount / e.split.length : 0;
                const mineDelta = (e.paidBy === ME ? e.amount : 0) - share;
                return (
                  <motion.button
                    key={e.id}
                    onClick={() => toast()}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...spring.snappy, delay: 0.03 * n++ }}
                    whileTap={{ backgroundColor: "rgb(245 245 244)" }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <div className="flex size-10 items-center justify-center rounded-xl bg-stone-100 text-xl">{e.emoji}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{e.title}</div>
                      <div className="truncate text-[13px] text-stone-500">
                        {payer.id === ME ? "Du hast" : `${payer.name} hat`} {eur(e.amount)} bezahlt
                      </div>
                    </div>
                    <div className={`tabular text-right text-[15px] font-semibold ${mineDelta >= 0 ? "text-plus" : "text-minus"}`}>
                      {mineDelta >= 0 ? "+" : "−"}
                      {eur(Math.abs(mineDelta))}
                    </div>
                  </motion.button>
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
  const [done, setDone] = useState<number[]>([]);
  return (
    <div className="mt-4 space-y-5">
      <Card className="space-y-3 p-4">
        {g.members.map((m, i) => {
          const v = b[m.id];
          const w = (Math.abs(v) / max) * 50;
          return (
            <div key={m.id} className="flex items-center gap-3">
              <Avatar p={m} size={30} />
              <div className="w-12 text-sm font-medium">{m.name}</div>
              <div className="relative h-7 flex-1">
                <div className="absolute inset-y-0 left-1/2 w-px bg-stone-200" />
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(w, 2)}%` }}
                  transition={{ type: "spring", bounce: 0.3, duration: 0.8, delay: 0.1 + i * 0.06 }}
                  className={`absolute inset-y-1 rounded-md ${v >= 0 ? "left-1/2 bg-plus/80" : "right-1/2 bg-minus/80"}`}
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
        <Card className="overflow-hidden">
          <AnimatePresence initial={false}>
            {s.map((t, i) =>
              done.includes(i) ? null : (
                <motion.div
                  key={i}
                  exit={{ opacity: 0, height: 0, x: 60 }}
                  transition={spring.push}
                  className="flex items-center gap-3 border-b border-stone-100 px-4 py-3 last:border-0"
                >
                  <div className="flex -space-x-2">
                    <Avatar p={person(g, t.from)} size={30} />
                    <Avatar p={person(g, t.to)} size={30} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">
                      <span className="font-medium">{person(g, t.from).name}</span> zahlt an{" "}
                      <span className="font-medium">{person(g, t.to).name}</span>
                    </div>
                    <div className="tabular font-semibold">{eur(t.amount)}</div>
                  </div>
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={() => {
                      setDone([...done, i]);
                      toast("Nur Vorschau, wird nicht gespeichert");
                    }}
                    className="rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand"
                  >
                    Erledigt
                  </motion.button>
                </motion.div>
              ),
            )}
          </AnimatePresence>
          {done.length === s.length && (
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="p-6 text-center text-stone-500">
              Alles ausgeglichen 🎉
            </motion.div>
          )}
        </Card>
      </section>
    </div>
  );
}
