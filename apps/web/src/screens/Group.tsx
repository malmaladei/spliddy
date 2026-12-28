import { ArrowRight, CloudOff, Plus, Search, Settings2, Share, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { api, dayLabel, effectFor, memberMap, money, monthLabel, num, signedMoney, today, uuid, type Entry, type Group as G } from "../api";
import { SecureBanner } from "./Onboarding";
import { Avatar, Card, CountUp, Empty, GlassIcon, NavBar, Page, Pills, Section, Spinner, Stagger, spring, toast } from "../components/ui";
import {
  previewEntry,
  useAction,
  useBalances,
  useCategories,
  useEntries,
  useGroup,
  usePendingEntries,
  useStats,
  type EntryFilters,
} from "../queries";
import ExpenseSheet from "./ExpenseSheet";
import { primeKeyboard } from "../keyboard";
import { forgetGroup, lastGroup, rememberGroup } from "../lastGroup";

const TABS = [
  { id: "ausgaben", label: "Ausgaben" },
  { id: "salden", label: "Salden" },
  { id: "statistik", label: "Statistik" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export async function shareInvite(g: G) {
  const url = `${location.origin}/join/${g.invite_code}`;
  try {
    if (navigator.share) await navigator.share({ title: `${g.emoji} ${g.name}`, text: `Komm in die Gruppe „${g.name}“ bei spliddy`, url });
    else {
      await navigator.clipboard.writeText(url);
      toast("Einladungslink kopiert");
    }
  } catch {
    /* abgebrochen */
  }
}

export default function Group() {
  const { id } = useParams();
  const group = useGroup(id);
  const navigate = useNavigate();
  const g = group.data;

  // Gemerkte Gruppe gibt es nicht mehr (woanders gelöscht oder verlassen): zurück zur Übersicht.
  const status = (group.error as { status?: number } | null)?.status;
  const gone = status === 403 || status === 404;
  useEffect(() => {
    if (!gone || lastGroup() !== id) return;
    forgetGroup();
    toast("Diese Gruppe gibt es nicht mehr");
    navigate("/", { replace: true });
  }, [gone, id, navigate]);

  if (!g) {
    return (
      <Page back="/">
        <NavBar back="/" />
        {group.isError ? <Empty emoji="🤷" title="Gruppe nicht gefunden" /> : <Spinner className="pt-32" />}
      </Page>
    );
  }

  return (
    <Page
      back="/"
      aurora={[g.color, "#fde68a", "#99f6e4"]}
      bottom={
        <motion.button
          whileTap={{ scale: 0.93 }}
          transition={spring.snappy}
          onClick={() => {
            primeKeyboard();
            navigate(`/g/${g.id}/neu`);
          }}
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
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem(`tab-${g.id}`) as Tab) || "ausgaben");
  const location = useLocation();
  const navigate = useNavigate();
  const balances = useBalances(g.id);
  const sheetOpen = location.pathname.endsWith("/neu");
  const mine = num(balances.data?.balances.find((b) => b.member_id === g.me)?.balance ?? g.my_balance);
  const period = g.period ?? "month";
  const now = new Date();
  const periodStats = useStats(g.id, period === "all" ? {} : { from: period === "month" ? `${ym(now)}-01` : `${now.getFullYear()}-01-01` });
  const total = period === "all" ? num(balances.data?.total ?? g.total) : num(periodStats.data?.total);
  const totalLabel = period === "all" ? "Gesamt" : period === "month" ? now.toLocaleDateString("de-DE", { month: "long" }) : String(now.getFullYear());
  const members = g.members.filter((m) => !m.archived);

  useEffect(() => sessionStorage.setItem(`tab-${g.id}`, tab), [g.id, tab]);
  useEffect(() => rememberGroup(g.id), [g.id]);

  return (
    <>
      <NavBar
        back="/"
        title={g.name}
        right={
          <>
            <GlassIcon label="Einladen" onClick={() => shareInvite(g)}>
              <Share size={18} />
            </GlassIcon>
            <GlassIcon label="Gruppeneinstellungen" onClick={() => navigate(`/g/${g.id}/einstellungen`)}>
              <Settings2 size={18} />
            </GlassIcon>
          </>
        }
      />
      <div className="relative px-5 pb-36">
        <div className="flex items-center gap-3">
          <motion.div
            initial={{ scale: 0.6, rotate: -12, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ ...spring.snappy, delay: 0.1 }}
            className="flex size-14 items-center justify-center rounded-2xl text-3xl shadow-sm"
            style={{ background: g.color }}
          >
            {g.emoji}
          </motion.div>
          <div className="min-w-0">
            <h1 className="truncate text-[28px] leading-tight font-bold tracking-tight">{g.name}</h1>
            <div className="mt-0.5 flex -space-x-1.5">
              {members.map((m, i) => (
                <motion.span key={m.id} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...spring.snappy, delay: 0.15 + i * 0.05 }}>
                  <Avatar p={m} size={22} />
                </motion.span>
              ))}
            </div>
          </div>
        </div>

        <SecureBanner className="mt-5" />
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Stagger i={1}>
            <Card className="p-4">
              <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">{totalLabel}</div>
              <div className="tabular mt-1 text-xl font-bold">
                <CountUp value={total} format={(n) => money(n, g.currency)} />
              </div>
            </Card>
          </Stagger>
          <Stagger i={2}>
            <Card className="p-4">
              <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">
                {Math.abs(mine) < 0.005 ? "Ausgeglichen" : mine > 0 ? "Du bekommst" : "Du schuldest"}
              </div>
              <div className={`tabular mt-1 text-xl font-bold ${Math.abs(mine) < 0.005 ? "" : mine > 0 ? "text-plus" : "text-minus"}`}>
                <CountUp value={Math.abs(mine)} format={(n) => money(n, g.currency)} />
              </div>
            </Card>
          </Stagger>
        </div>

        <div className="mt-5">
          <Pills id="group-tab" value={tab} options={[...TABS]} onChange={setTab} />
        </div>

        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.snappy}>
            {tab === "ausgaben" ? <Expenses g={g} /> : tab === "salden" ? <Balances g={g} /> : <Statistics g={g} />}
          </motion.div>
        </AnimatePresence>
      </div>

      <AnimatePresence>{sheetOpen && <ExpenseSheet key="sheet" g={g} onClose={() => navigate(`/g/${g.id}`, { replace: true })} />}</AnimatePresence>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Ausgaben-Liste mit Suche und Filtern                                */
/* ------------------------------------------------------------------ */

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Expenses({ g }: { g: G }) {
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [member, setMember] = useState("");
  const [month, setMonth] = useState("");
  const dq = useDebounced(q);
  const filters: EntryFilters = useMemo(() => {
    const f: EntryFilters = { q: dq || undefined, category: category || undefined, member: member || undefined };
    if (month) {
      const [y, m] = month.split("-").map(Number);
      f.from = `${month}-01`;
      f.to = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
    }
    return f;
  }, [dq, category, member, month]);
  const filtered = !!(filters.q || filters.category || filters.member || filters.from);
  const entries = useEntries(g.id, filters);
  const pending = usePendingEntries(g.id);
  const categories = useCategories().data ?? [];
  const members = memberMap(g);

  const list = useMemo(() => {
    const server = entries.data?.pages.flatMap((p) => p.entries) ?? [];
    const deleted = new Set(pending.deletes.map((d) => d.id));
    const updated = new Map(pending.updates.map((u) => [u.id, u.body]));
    const created = filtered ? [] : pending.creates.filter((c) => !server.some((e) => e.id === c.body.id)).map((c) => previewEntry(g, c.body, c.body.id));
    const merged = [...created, ...server.filter((e) => !deleted.has(e.id)).map((e) => (updated.has(e.id) ? previewEntry(g, updated.get(e.id)!, e.id) : e))];
    return merged.sort((a, b) => b.date.localeCompare(a.date));
  }, [entries.data, pending.creates, pending.deletes, pending.updates, filtered, g]);

  const days = useMemo(() => {
    const out: { day: string; items: Entry[] }[] = [];
    for (const e of list) {
      if (out.at(-1)?.day !== e.date) out.push({ day: e.date, items: [] });
      out.at(-1)!.items.push(e);
    }
    return out;
  }, [list]);

  // Automatisch nachladen, wenn das Ende sichtbar wird.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver((es) => {
      if (es[0].isIntersecting && entries.hasNextPage && !entries.isFetchingNextPage) entries.fetchNextPage();
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [entries]);

  const months = useMemo(() => {
    const out: string[] = [];
    const d = new Date();
    for (let i = 0; i < 24; i++) {
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
      d.setMonth(d.getMonth() - 1);
    }
    return out;
  }, []);

  const total = entries.data?.pages[0]?.total ?? 0;
  const sum = list.filter((e) => e.kind === "expense").reduce((a, e) => a + num(e.amount_group), 0);

  return (
    <div className="mt-4 space-y-5">
      <div className="flex gap-2">
        <div className="glass flex flex-1 items-center gap-2 rounded-full px-3.5 py-2">
          <Search size={16} className="text-stone-400" />
          <input
            value={q}
            onFocus={() => setSearching(true)}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Suchen"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-stone-400"
          />
          {(q || searching) && (
            <button
              aria-label="Suche schließen"
              onClick={() => {
                setQ("");
                setCategory("");
                setMember("");
                setMonth("");
                setSearching(false);
              }}
            >
              <X size={16} className="text-stone-400" />
            </button>
          )}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {(searching || filtered) && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="-mt-2 space-y-2 overflow-hidden">
            <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">
              <select value={month} onChange={(e) => setMonth(e.target.value)} className={`rounded-full px-3 py-1.5 text-sm font-semibold outline-none ${month ? "bg-ink text-white" : "bg-white"}`}>
                <option value="">Alle Monate</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {new Date(m + "-15").toLocaleDateString("de-DE", { month: "long", year: "numeric" })}
                  </option>
                ))}
              </select>
              {g.members.map((m) => (
                <button key={m.id} onClick={() => setMember(member === m.id ? "" : m.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold ${member === m.id ? "bg-ink text-white" : "bg-white"}`}>
                  {m.name}
                </button>
              ))}
            </div>
            <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">
              {categories.map((c) => (
                <button key={c.id} onClick={() => setCategory(category === c.id ? "" : c.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold ${category === c.id ? "bg-ink text-white" : "bg-white"}`}>
                  {c.emoji} {c.name}
                </button>
              ))}
            </div>
            {filtered && entries.data && (
              <div className="px-1 text-sm text-stone-500">
                {total} Treffer · Ausgaben {money(sum, g.currency)}
                {entries.hasNextPage ? " (geladene)" : ""}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {entries.isPending && !list.length ? (
        <Spinner />
      ) : list.length === 0 ? (
        filtered ? <Empty emoji="🔍" title="Nichts gefunden" /> : <Empty emoji="🧾" title="Noch keine Ausgaben" text="Tippe unten auf „Ausgabe“, um loszulegen." />
      ) : (
        days.map(({ day, items }, di) => (
          <section key={day}>
            <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{dayLabel(day)}</h2>
            <Card className="divide-y divide-stone-100 overflow-hidden">
              {items.map((e, i) => (
                <EntryRow key={e.id} e={e} g={g} members={members} delay={di < 3 ? 0.03 * i : 0} />
              ))}
            </Card>
          </section>
        ))
      )}
      <div ref={sentinel} />
      {entries.isFetchingNextPage && <Spinner className="py-4" />}
    </div>
  );
}

function EntryRow({ e, g, members, delay }: { e: Entry; g: G; members: Record<string, G["members"][number]>; delay: number }) {
  const navigate = useNavigate();
  const mine = effectFor(e, g.me);
  const payers = e.parts.filter((p) => num(p.paid) !== 0);
  const payerName = (id: string) => (id === g.me ? "Du" : members[id]?.name ?? "?");
  let subtitle: string;
  if (e.kind === "transfer") {
    const to = e.parts.find((p) => num(p.owed) !== 0);
    subtitle = `${payerName(payers[0]?.member_id)} → ${to ? payerName(to.member_id) : "?"}`;
  } else {
    const who = payers.length > 1 ? `${payers.length} Personen` : payerName(payers[0]?.member_id);
    const verb = e.kind === "income" ? "erhalten" : "bezahlt";
    subtitle = `${who} ${who === "Du" ? "hast" : payers.length > 1 ? "haben" : "hat"} ${money(e.amount, e.currency)} ${verb}`;
  }
  return (
    <motion.button
      onClick={() => !e.pending && navigate(`/g/${g.id}/e/${e.id}`)}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: e.pending ? 0.6 : 1, y: 0 }}
      transition={{ ...spring.snappy, delay }}
      whileTap={{ backgroundColor: "rgb(245 245 244)" }}
      className="flex w-full items-center gap-3 px-4 py-3 text-left"
    >
      <div className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-xl">
        {e.emoji}
        {e.pending && (
          <span className="absolute -right-1 -bottom-1 rounded-full bg-white p-0.5 text-stone-500 shadow">
            <CloudOff size={11} />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{e.title || (e.kind === "transfer" ? "Überweisung" : "Ohne Titel")}</div>
        <div className="truncate text-[13px] text-stone-500">{subtitle}</div>
      </div>
      <div className={`tabular text-right text-[15px] font-semibold ${Math.abs(mine) < 0.005 ? "text-stone-400" : mine > 0 ? "text-plus" : "text-minus"}`}>
        {Math.abs(mine) < 0.005 ? "–" : signedMoney(mine, g.currency)}
      </div>
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* Salden und Ausgleich                                                */
/* ------------------------------------------------------------------ */

function Balances({ g }: { g: G }) {
  const bal = useBalances(g.id);
  const members = memberMap(g);
  const settle = useAction(
    (s: { from: string; to: string; amount: string }) =>
      api(`/api/groups/${g.id}/settle`, { method: "POST", json: { id: uuid(), from_member: s.from, to_member: s.to, amount: s.amount, date: today() } }),
    [["group", g.id], ["groups"]],
  );
  if (!bal.data) return <Spinner />;
  const rows = bal.data.balances.filter((b) => !members[b.member_id]?.archived || Math.abs(num(b.balance)) > 0.004);
  const max = Math.max(...rows.map((b) => Math.abs(num(b.balance))), 1);
  const s = bal.data.settlements;

  return (
    <div className="mt-4 space-y-5">
      <Card className="space-y-3 p-4">
        {rows.map((b, i) => {
          const v = num(b.balance);
          const m = members[b.member_id];
          const w = (Math.abs(v) / max) * 50;
          return (
            <div key={b.member_id} className="flex items-center gap-3">
              <Avatar p={m} size={30} />
              <div className="w-16 truncate text-sm font-medium">{m.id === g.me ? "Du" : m.name}</div>
              <div className="relative h-7 flex-1">
                <div className="absolute inset-y-0 left-1/2 w-px bg-stone-200" />
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(w, 1)}%` }}
                  transition={{ type: "spring", bounce: 0.3, duration: 0.8, delay: 0.1 + i * 0.06 }}
                  className={`absolute inset-y-1 rounded-md ${v >= 0 ? "left-1/2 bg-plus/80" : "right-1/2 bg-minus/80"}`}
                />
              </div>
              <div className={`tabular w-24 text-right text-sm font-semibold ${Math.abs(v) < 0.005 ? "text-stone-400" : v > 0 ? "text-plus" : "text-minus"}`}>
                {signedMoney(v, g.currency)}
              </div>
            </div>
          );
        })}
      </Card>

      <Section title="So wird ausgeglichen" className="!mt-5">
        <Card className="overflow-hidden">
          <AnimatePresence initial={false}>
            {s.map((t) => (
              <motion.div
                key={`${t.from}-${t.to}`}
                exit={{ opacity: 0, height: 0, x: 60 }}
                transition={spring.push}
                className="flex items-center gap-3 border-b border-stone-100 px-4 py-3 last:border-0"
              >
                <div className="flex items-center -space-x-1">
                  <Avatar p={members[t.from]} size={30} />
                  <ArrowRight size={14} className="relative z-10 mx-0.5 text-stone-400" />
                  <Avatar p={members[t.to]} size={30} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">
                    <span className="font-medium">{t.from === g.me ? "Du" : members[t.from].name}</span> {t.from === g.me ? "zahlst" : "zahlt"} an{" "}
                    <span className="font-medium">{t.to === g.me ? "dich" : members[t.to].name}</span>
                  </div>
                  <div className="tabular font-semibold">{money(t.amount, g.currency)}</div>
                </div>
                <motion.button
                  whileTap={{ scale: 0.9 }}
                  disabled={settle.isPending}
                  onClick={() =>
                    settle.mutate(t, {
                      onSuccess: () => toast("Als erledigt eingetragen"),
                      onError: (e) => toast(e.message),
                    })
                  }
                  className="rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand disabled:opacity-50"
                >
                  Erledigt
                </motion.button>
              </motion.div>
            ))}
          </AnimatePresence>
          {s.length === 0 && (
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="p-6 text-center text-stone-500">
              Alles ausgeglichen 🎉
            </motion.div>
          )}
        </Card>
        {s.length > 0 && <p className="mt-2 px-2 text-[13px] text-stone-500">„Erledigt“ trägt die Zahlung als Überweisung ein. Ein Teilbetrag geht über „Ausgabe“ → „Überweisung“.</p>}
      </Section>

      <Section title="Ausgaben je Person" className="!mt-5">
        <Card className="divide-y divide-stone-100">
          {rows.map((b) => (
            <div key={b.member_id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <Avatar p={members[b.member_id]} size={24} />
              <span className="flex-1 font-medium">{members[b.member_id].name}</span>
              <span className="text-stone-500">
                bezahlt <span className="tabular font-semibold text-ink">{money(b.paid, g.currency)}</span>
              </span>
              <span className="text-stone-500">
                Anteil <span className="tabular font-semibold text-ink">{money(b.spent, g.currency)}</span>
              </span>
            </div>
          ))}
        </Card>
      </Section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Statistik                                                           */
/* ------------------------------------------------------------------ */

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const iso = (d: Date) => `${ym(d)}-${String(d.getDate()).padStart(2, "0")}`;

function periodRange(p: string): { from?: string; to?: string } {
  const now = new Date();
  if (p === "month") return { from: `${ym(now)}-01` };
  if (p === "last") {
    const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const e = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: iso(s), to: iso(e) };
  }
  if (p === "year") return { from: `${now.getFullYear()}-01-01` };
  if (p === "12m") return { from: iso(new Date(now.getFullYear(), now.getMonth() - 11, 1)) };
  return {};
}

function Statistics({ g }: { g: G }) {
  const [period, setPeriod] = useState("12m");
  const [onlyMine, setOnlyMine] = useState(false);
  const range = periodRange(period);
  const stats = useStats(g.id, { ...range, member: onlyMine && g.me ? g.me : undefined });
  const [hover, setHover] = useState<number | null>(null);
  const members = memberMap(g);
  const data = stats.data;
  const maxCat = Math.max(...(data?.by_category.map((c) => num(c.amount)) ?? [1]), 1);
  const months = data?.by_month.slice(-12) ?? [];
  const maxMonth = Math.max(...months.map((m) => num(m.amount)), 1);

  return (
    <div className="mt-4 space-y-4">
      <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">
        {[
          ["month", "Dieser Monat"],
          ["last", "Letzter Monat"],
          ["12m", "12 Monate"],
          ["year", "Dieses Jahr"],
          ["all", "Alles"],
        ].map(([id, label]) => (
          <button key={id} onClick={() => setPeriod(id)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold ${period === id ? "bg-ink text-white" : "bg-white"}`}>
            {label}
          </button>
        ))}
      </div>
      {g.me && (
        <Pills
          id="stat-scope"
          value={onlyMine ? "mine" : "all"}
          onChange={(v) => setOnlyMine(v === "mine")}
          options={[
            { id: "all", label: "Gesamte Gruppe" },
            { id: "mine", label: "Nur mein Anteil" },
          ]}
        />
      )}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <Card className="p-4">
            <div className="text-xs font-medium tracking-wide text-stone-500 uppercase">Ausgaben</div>
            <div className="tabular mt-1 text-3xl font-bold">{money(data.total, g.currency)}</div>
            {months.length > 1 && (
              <div className="text-sm text-stone-500">
                ⌀ {money(months.reduce((a, m) => a + num(m.amount), 0) / months.length, g.currency)} pro Monat
              </div>
            )}
          </Card>

          {months.length > 1 && (
            <Card className="p-4">
              <div className="mb-3 flex items-baseline justify-between">
                <span className="text-[13px] font-semibold tracking-wide text-stone-500 uppercase">Pro Monat</span>
                <span className="tabular text-sm text-stone-600">
                  {hover !== null ? `${monthLabel(months[hover].month)}: ${money(months[hover].amount, g.currency)}` : ""}
                </span>
              </div>
              <div className="flex h-36 items-end gap-[2px]" onPointerLeave={() => setHover(null)} role="img" aria-label="Ausgaben pro Monat">
                {months.map((m, i) => (
                  <div
                    key={m.month}
                    className="flex h-full flex-1 cursor-pointer flex-col justify-end"
                    onPointerEnter={() => setHover(i)}
                    onClick={() => setHover(i)}
                    title={`${monthLabel(m.month)}: ${money(m.amount, g.currency)}`}
                  >
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: `${(num(m.amount) / maxMonth) * 100}%` }}
                      transition={{ ...spring.snappy, delay: i * 0.02 }}
                      className={`min-h-[2px] rounded-t-[4px] ${hover === i ? "bg-teal-900" : "bg-brand"}`}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex gap-[2px] text-[10px] text-stone-400">
                {months.map((m, i) => (
                  <div key={m.month} className="flex-1 truncate text-center">
                    {i % Math.ceil(months.length / 6) === 0 ? monthLabel(m.month) : ""}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-3 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">Nach Kategorie</div>
            {data.by_category.length === 0 && <div className="py-4 text-center text-stone-400">Keine Ausgaben im Zeitraum</div>}
            <div className="space-y-3">
              {data.by_category.map((c, i) => (
                <div key={c.category}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span>
                      {c.emoji} {c.name} <span className="text-stone-400">· {c.count}</span>
                    </span>
                    <span className="tabular font-semibold">{money(c.amount, g.currency)}</span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${(num(c.amount) / maxCat) * 100}%` }}
                      transition={{ ...spring.snappy, delay: i * 0.03 }}
                      className="h-full rounded-full bg-brand"
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {!onlyMine && data.by_member.length > 1 && (
            <Card className="p-4">
              <div className="mb-2 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">Anteile je Person</div>
              {data.by_member.map((m) => (
                <div key={m.member_id} className="flex items-center gap-3 py-1.5 text-sm">
                  <Avatar p={members[m.member_id]} size={24} />
                  <span className="flex-1">{members[m.member_id]?.name}</span>
                  <span className="tabular font-semibold">{money(m.amount, g.currency)}</span>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

