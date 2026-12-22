import { ChevronRight, CloudOff, Plus, Settings, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, money, num, signedMoney, type Group, type KnownPerson } from "../api";
import { SecureBanner } from "./Onboarding";
import { InstallHint } from "../install";
import { PeopleSuggestions, sameName } from "../components/PeopleSuggestions";
import { Avatar, Card, CountUp, Empty, Field, GlassIcon, NavBar, Page, Section, Sheet, Spinner, Stagger, spring, toast } from "../components/ui";
import { useAction, useAuth, useGroups, usePendingCount, usePeople } from "../queries";

const MotionLink = motion.create(Link);
const GROUP_EMOJIS = ["🏡", "💑", "✈️", "⛵️", "🏔️", "🎉", "🍽️", "🏖️", "🚗", "🎓", "💍", "🧾"];
const CURRENCIES = ["EUR", "CHF", "USD", "GBP", "NOK", "SEK", "DKK", "PLN", "CZK", "HUF", "JPY"];

export default function Groups() {
  const groups = useGroups();
  const auth = useAuth();
  const navigate = useNavigate();
  const pending = usePendingCount();
  const [creating, setCreating] = useState(false);
  const list = groups.data ?? [];
  // Gesamtsaldo nur über Gruppen in Euro sinnvoll aufsummierbar.
  const main = list[0]?.currency ?? "EUR";
  const sum = list.filter((g) => g.currency === main).reduce((a, g) => a + num(g.my_balance), 0);

  return (
    <Page
      aurora={["#99f6e4", "#fde68a", "#c7d2fe"]}
      bottom={
        <motion.button
          whileTap={{ scale: 0.94 }}
          transition={spring.snappy}
          onClick={() => setCreating(true)}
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
        <div className="flex items-end justify-between">
          <h1 className="text-[34px] leading-tight font-bold tracking-tight">Gruppen</h1>
          {pending > 0 && (
            <span className="glass mb-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-stone-600">
              <CloudOff size={13} /> {pending} noch nicht gesendet
            </span>
          )}
        </div>

        <SecureBanner className="mt-4" />
        <InstallHint className="mt-4" />
        {list.length > 0 && (
          <Stagger i={0}>
            <div className="relative mt-4 overflow-hidden rounded-3xl bg-gradient-to-br from-teal-600 via-brand to-teal-900 p-5 text-white shadow-xl shadow-brand/25">
              {/* Lichtfleck als Verlauf statt blur(): Safari malt beim Hochzählen der Zahl sonst ein Rechteck hinein. */}
              <div className="pointer-events-none absolute -top-20 -right-16 size-64 rounded-full" style={{ background: "radial-gradient(closest-side, rgb(255 255 255 / 0.16), rgb(255 255 255 / 0))" }} />
              <div className="pointer-events-none absolute inset-0 rounded-3xl ring-1 ring-white/20 ring-inset" />
              <div className="text-sm/5 opacity-80">Hallo {auth.data?.user?.name}, über alle Gruppen</div>
              <div className="tabular mt-1 text-3xl font-bold">
                <CountUp value={sum} format={(n) => signedMoney(n, main)} />
              </div>
              <div className="mt-1 text-sm opacity-80">
                {Math.abs(sum) < 0.005 ? "alles ausgeglichen" : sum > 0 ? "bekommst du insgesamt zurück" : "schuldest du insgesamt"}
              </div>
            </div>
          </Stagger>
        )}

        {groups.isPending ? (
          <Spinner />
        ) : list.length === 0 ? (
          <Empty emoji="👋" title="Noch keine Gruppe" text="Lege eine Gruppe an, etwa für den Alltag zu zweit oder den nächsten Urlaub. Oder importiere eure Splid-Daten in den Einstellungen." />
        ) : (
          <div className="mt-6 space-y-3">
            {list.map((g, i) => (
              <GroupCard key={g.id} g={g} i={i} />
            ))}
          </div>
        )}
      </div>
      <AnimatePresence>{creating && <NewGroupSheet key="new" onClose={() => setCreating(false)} />}</AnimatePresence>
    </Page>
  );
}

function GroupCard({ g, i }: { g: Group; i: number }) {
  const b = num(g.my_balance);
  const even = Math.abs(b) < 0.005;
  return (
    <Stagger i={i + 1}>
      <MotionLink to={`/g/${g.id}`} className="block" whileTap={{ scale: 0.97 }} transition={spring.snappy}>
        <Card className="flex items-center gap-4 p-4">
          <div className="flex size-12 items-center justify-center rounded-2xl text-2xl" style={{ background: g.color }}>
            {g.emoji}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[17px] font-semibold">{g.name}</div>
            <div className="truncate text-sm text-stone-500">
              {g.members.filter((m) => !m.archived).length} Personen · {money(g.total ?? 0, g.currency)}
            </div>
          </div>
          <div className="text-right">
            <div className={`tabular text-[15px] font-semibold ${even ? "text-stone-400" : b > 0 ? "text-plus" : "text-minus"}`}>
              {even ? "ausgeglichen" : money(Math.abs(b), g.currency)}
            </div>
            {!even && <div className="text-xs text-stone-400">{b > 0 ? "bekommst du" : "schuldest du"}</div>}
          </div>
          <ChevronRight size={18} className="text-stone-300" />
        </Card>
      </MotionLink>
    </Stagger>
  );
}

type Draft = { name: string; known?: KnownPerson };

function NewGroupSheet({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🏡");
  const [currency, setCurrency] = useState("EUR");
  const [members, setMembers] = useState<Draft[]>([{ name: "" }]);
  const people = usePeople().data ?? [];
  const suggestions = people.filter((p) => !members.some((m) => (p.user_id ? m.known?.user_id === p.user_id : sameName(m.name, p.name))));
  const pick = (p: KnownPerson) => {
    const draft = { name: p.name, known: p };
    // Schon getippter gleicher Name wird übernommen statt verdoppelt.
    const typed = members.findIndex((m) => !m.known && sameName(m.name, p.name));
    if (typed >= 0) setMembers(members.map((m, i) => (i === typed ? draft : m)));
    else setMembers([...members.filter((m) => m.name.trim()), draft, { name: "" }]);
  };
  const create = useAction(
    () =>
      api<Group>("/api/groups", {
        method: "POST",
        json: { name: name.trim(), emoji, currency, members: members.filter((m) => m.name.trim()).map((m) => ({ name: m.name.trim(), user_id: m.known?.user_id })) },
      }),
    [["groups"], ["people"]],
  );
  const save = () =>
    create.mutate(undefined, {
      onSuccess: (g) => {
        onClose();
        navigate(`/g/${g.id}`);
      },
      onError: (e) => toast(e.message),
    });

  return (
    <Sheet title="Neue Gruppe" onClose={onClose} onSave={save} saveDisabled={!name.trim()} saving={create.isPending}>
      <div className="px-5 pt-3">
        <div className="mx-auto flex size-20 items-center justify-center rounded-[26px] bg-white text-4xl shadow-sm">{emoji}</div>
        <div className="no-scrollbar -mx-5 mt-4 flex gap-1.5 overflow-x-auto px-5 py-1">
          {GROUP_EMOJIS.map((em) => (
            <motion.button
              key={em}
              whileTap={{ scale: 0.8 }}
              onClick={() => setEmoji(em)}
              className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-xl ${emoji === em ? "bg-brand-soft ring-2 ring-brand" : "bg-white"}`}
            >
              {em}
            </motion.button>
          ))}
        </div>
        <Field className="mt-4" value={name} onChange={setName} placeholder="Name, z. B. Alltag" autoFocus />

        <Section title="Währung">
          <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">
            {CURRENCIES.map((c) => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${currency === c ? "bg-ink text-white" : "bg-white"}`}
              >
                {c}
              </button>
            ))}
          </div>
        </Section>

        <Section title="Weitere Personen">
          <PeopleSuggestions people={suggestions} onPick={pick} className="mb-2" />
          <Card className="divide-y divide-stone-100 overflow-hidden">
            {members.map((m, i) => (
              <div key={i} className="flex items-center gap-2 pr-2">
                {m.known && <span className="-mr-2 flex pl-4"><Avatar p={m.known} size={28} /></span>}
                <input
                  value={m.name}
                  placeholder={i === 0 ? "Name, z. B. Leonie" : "Name"}
                  onChange={(e) => {
                    const next = [...members];
                    next[i] = { name: e.target.value }; // von Hand geändert: keine bekannte Person mehr
                    if (i === members.length - 1 && e.target.value) next.push({ name: "" });
                    setMembers(next);
                  }}
                  className="min-w-0 flex-1 bg-transparent px-4 py-3 outline-none"
                />
                {m.known?.user_id && <span className="shrink-0 text-[13px] text-stone-400">mit Konto</span>}
                {m.name && (
                  <button onClick={() => setMembers(members.filter((_, j) => j !== i))} className="p-1 text-stone-400" aria-label="Entfernen">
                    <X size={16} />
                  </button>
                )}
              </div>
            ))}
          </Card>
          <p className="mt-2 px-2 text-[13px] text-stone-500">Du bist automatisch dabei. Personen „mit Konto“ sehen die Gruppe sofort. Alle anderen brauchen kein Konto und können sich später per Einladungslink verbinden.</p>
        </Section>
      </div>
    </Sheet>
  );
}
