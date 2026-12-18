import { ChevronRight, Plus, Settings } from "lucide-react";
import { Link } from "react-router";
import { Card, NavBar, Toaster, toast } from "../components/ui";
import { ME, balances, eur, groups } from "../mock";

export default function Groups() {
  const mine = groups.map((g) => balances(g)[ME]);
  const sum = mine.reduce((a, b) => a + b, 0);

  return (
    <div className="pb-safe min-h-full">
      <NavBar
        right={
          <Link to="/einstellungen" aria-label="Einstellungen" className="p-2 text-brand active:opacity-50">
            <Settings size={22} />
          </Link>
        }
      />
      <div className="px-5">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Gruppen</h1>

        <div className="mt-4 overflow-hidden rounded-3xl bg-brand p-5 text-white">
          <div className="text-sm/5 opacity-80">Über alle Gruppen</div>
          <div className="tabular mt-1 text-3xl font-bold">{sum >= 0 ? "+" : "−"}{eur(Math.abs(sum))}</div>
          <div className="mt-1 text-sm opacity-80">{sum >= 0 ? "bekommst du insgesamt zurück" : "schuldest du insgesamt"}</div>
        </div>

        <div className="mt-6 space-y-3">
          {groups.map((g, i) => {
            const b = mine[i];
            return (
              <Link key={g.id} to={`/g/${g.id}`} className="block active:scale-[.98] transition-transform">
                <Card className="flex items-center gap-4 p-4">
                  <div className="flex size-12 items-center justify-center rounded-2xl text-2xl" style={{ background: g.tint }}>
                    {g.emoji}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[17px] font-semibold">{g.name}</div>
                    <div className="truncate text-sm text-stone-500">
                      {g.members.length} Personen
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={`tabular text-[15px] font-semibold ${Math.abs(b) < 0.005 ? "text-stone-400" : b > 0 ? "text-plus" : "text-minus"}`}>
                      {Math.abs(b) < 0.005 ? "ausgeglichen" : eur(Math.abs(b))}
                    </div>
                    {Math.abs(b) >= 0.005 && <div className="text-xs text-stone-400">{b > 0 ? "bekommst du" : "schuldest du"}</div>}
                  </div>
                  <ChevronRight size={18} className="text-stone-300" />
                </Card>
              </Link>
            );
          })}
        </div>

        <button
          onClick={() => toast()}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-stone-300 py-4 font-medium text-stone-500 active:bg-stone-100"
        >
          <Plus size={18} /> Neue Gruppe
        </button>
      </div>
      <Toaster />
    </div>
  );
}
