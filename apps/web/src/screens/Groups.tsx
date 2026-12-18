import { ChevronRight, Plus, Settings } from "lucide-react";
import { motion } from "motion/react";
import { Link, useNavigate } from "react-router";
import { Card, CountUp, GlassIcon, NavBar, Page, Stagger, spring, toast } from "../components/ui";
import { ME, balances, eur, groups } from "../mock";

const MotionLink = motion.create(Link);
const signed = (n: number) => (n >= 0 ? "+" : "−") + eur(Math.abs(n));

export default function Groups() {
  const navigate = useNavigate();
  const mine = groups.map((g) => balances(g)[ME]);
  const sum = mine.reduce((a, b) => a + b, 0);

  return (
    <Page
      aurora={["#99f6e4", "#fde68a", "#c7d2fe"]}
      bottom={
        <motion.button
          whileTap={{ scale: 0.94 }}
          transition={spring.snappy}
          onClick={() => toast()}
          className="glass flex items-center gap-2 rounded-full px-6 py-3.5 font-semibold text-brand"
        >
          <Plus size={20} strokeWidth={2.6} /> Neue Gruppe
        </motion.button>
      }
    >
      <NavBar
        title="Gruppen"
        right={
          <GlassIcon label="Einstellungen" onClick={() => navigate("/einstellungen")}>
            <Settings size={19} />
          </GlassIcon>
        }
      />
      <div className="relative px-5 pb-36">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Gruppen</h1>

        <Stagger i={0}>
          <div className="relative mt-4 overflow-hidden rounded-3xl bg-gradient-to-br from-teal-600 via-brand to-teal-900 p-5 text-white shadow-xl shadow-brand/25">
            {/* Lichtreflex wie auf einer Wallet-Karte */}
            <div className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full bg-white/15 blur-2xl" />
            <div className="pointer-events-none absolute inset-0 rounded-3xl ring-1 ring-white/20 ring-inset" />
            <div className="text-sm/5 opacity-80">Über alle Gruppen</div>
            <div className="tabular mt-1 text-3xl font-bold">
              <CountUp value={sum} format={signed} />
            </div>
            <div className="mt-1 text-sm opacity-80">{sum >= 0 ? "bekommst du insgesamt zurück" : "schuldest du insgesamt"}</div>
          </div>
        </Stagger>

        <div className="mt-6 space-y-3">
          {groups.map((g, i) => {
            const b = mine[i];
            const even = Math.abs(b) < 0.005;
            return (
              <Stagger key={g.id} i={i + 1}>
                <MotionLink to={`/g/${g.id}`} className="block" whileTap={{ scale: 0.97 }} transition={spring.snappy}>
                  <Card className="flex items-center gap-4 p-4">
                    <div className="flex size-12 items-center justify-center rounded-2xl text-2xl" style={{ background: g.tint }}>
                      {g.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[17px] font-semibold">{g.name}</div>
                      <div className="truncate text-sm text-stone-500">{g.members.length} Personen</div>
                    </div>
                    <div className="text-right">
                      <div className={`tabular text-[15px] font-semibold ${even ? "text-stone-400" : b > 0 ? "text-plus" : "text-minus"}`}>
                        {even ? "ausgeglichen" : eur(Math.abs(b))}
                      </div>
                      {!even && <div className="text-xs text-stone-400">{b > 0 ? "bekommst du" : "schuldest du"}</div>}
                    </div>
                    <ChevronRight size={18} className="text-stone-300" />
                  </Card>
                </MotionLink>
              </Stagger>
            );
          })}
        </div>
      </div>

    </Page>
  );
}
