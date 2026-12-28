import { Archive, ArchiveRestore, Coins, Copy, FileDown, KeyRound, Merge, FileSpreadsheet, History, LogOut, Pencil, RefreshCw, Repeat, Share, Trash2, UserCheck, UserPlus } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, memberMap, money, type Group, type KnownPerson, type Member } from "../api";
import { PeopleSuggestions, sameName } from "../components/PeopleSuggestions";
import { Avatar, Button, Card, Empty, Field, NavBar, Page, Pills, Row, Section, Sheet, Spinner, Toggle, toast } from "../components/ui";
import { forgetGroup } from "../lastGroup";
import { queryClient, useAction, useAuth, useActivity, useEntries, useGroup, usePeople, useRecurring } from "../queries";
import { fmtDateTime } from "./EntryDetail";
import { shareInvite } from "./Group";

const EMOJIS = ["🏡", "💑", "✈️", "⛵️", "🏔️", "🎉", "🍽️", "🏖️", "🚗", "🎓", "💍", "🧾", "👥", "🐾"];
const TINTS = ["#ccfbf1", "#dbeafe", "#fce7f3", "#fef3c7", "#ede9fe", "#dcfce7", "#ffe4e6", "#e0f2fe"];
const COLORS = ["#0f766e", "#f59e0b", "#8b5cf6", "#ec4899", "#0ea5e9", "#ef4444", "#22c55e", "#6366f1", "#14b8a6", "#f97316"];

function useGroupPage() {
  const { id } = useParams();
  const g = useGroup(id).data;
  return { id: id!, g };
}

const refresh = (id: string) => {
  queryClient.invalidateQueries({ queryKey: ["group", id] });
  queryClient.invalidateQueries({ queryKey: ["people"] });
  queryClient.invalidateQueries({ queryKey: ["groups"] });
};

export default function GroupSettings() {
  const { id, g } = useGroupPage();
  const navigate = useNavigate();
  const [editName, setEditName] = useState(false);
  const [member, setMember] = useState<Member | "new" | null>(null);
  const [currency, setCurrency] = useState<{ code: string; rate: string } | null>(null);
  const back = `/g/${id}`;
  const patch = useAction((body: Partial<Group>) => api(`/api/groups/${id}`, { method: "PATCH", json: body }), [["group", id], ["groups"]]);

  if (!g) return <Page back={back}><NavBar back={back} /><Spinner className="pt-32" /></Page>;
  const inviteUrl = `${location.origin}/join/${g.invite_code}`;

  const download = (kind: "csv" | "pdf") => {
    const a = document.createElement("a");
    a.href = `/api/groups/${id}/export.${kind}`;
    a.download = `${g.name}.${kind}`;
    a.click();
  };

  return (
    <Page back={back} aurora={[g.color, "#c7d2fe", "#fde68a"]}>
      <NavBar back={back} title="Gruppe" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Gruppe</h1>

        <Section>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<span className="text-lg">{g.emoji}</span>} tint={g.color} label={g.name} hint="Ändern" onClick={() => setEditName(true)} />
            <div className="py-2">
              {/* Innenabstand, damit der Auswahlring (ring-offset) nicht abgeschnitten wird */}
              <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-1.5">
                {TINTS.map((t) => (
                  <button key={t} aria-label={`Farbe ${t}`} onClick={() => patch.mutate({ color: t })} className={`size-8 shrink-0 rounded-full ${g.color === t ? "ring-2 ring-brand ring-offset-2" : ""}`} style={{ background: t }} />
                ))}
              </div>
            </div>
          </Card>
        </Section>

        <Section title="Ausgaben-Anzeige">
          <Pills
            id="period"
            value={g.period ?? "month"}
            onChange={async (period) => {
              await api(`/api/groups/${id}/me`, { method: "PATCH", json: { period } });
              refresh(id);
            }}
            options={[
              { id: "month", label: "Dieser Monat" },
              { id: "year", label: "Dieses Jahr" },
              { id: "all", label: "Gesamt" },
            ]}
          />
          <p className="mt-2 px-2 text-[13px] text-stone-500">Welchen Zeitraum die Ausgaben-Kachel oben in der Gruppe zeigt. Gilt nur für dich.</p>
        </Section>

        <Section title="Mitglieder" action={<button onClick={() => setMember("new")} className="flex items-center gap-1 text-[13px] font-semibold text-brand"><UserPlus size={14} /> Hinzufügen</button>}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            {g.members.map((m) => (
              <Row
                key={m.id}
                icon={<Avatar p={m} size={32} />}
                tint="transparent"
                label={<span className={m.archived ? "text-stone-400 line-through" : ""}>{m.name}{m.id === g.me ? " (du)" : ""}</span>}
                hint={m.user_id ? "mit Konto" : "ohne Konto"}
                onClick={() => setMember(m)}
              />
            ))}
          </Card>
        </Section>

        <Section title="Einladen">
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <div className="truncate px-4 py-3 font-mono text-[13px] text-stone-500">{inviteUrl}</div>
            <Row icon={<Share size={17} />} tint="#0f766e" label="Link teilen" onClick={() => shareInvite(g)} />
            <Row icon={<Copy size={17} />} tint="#0ea5e9" label="Link kopieren" onClick={async () => { await navigator.clipboard.writeText(inviteUrl); toast("Kopiert"); }} />
            <Row
              icon={<RefreshCw size={17} />}
              tint="#64748b"
              label="Neuen Link erzeugen"
              onClick={async () => {
                if (!confirm("Der alte Link funktioniert dann nicht mehr. Fortfahren?")) return;
                await api(`/api/groups/${id}/invite/reset`, { method: "POST" });
                refresh(id);
              }}
            />
          </Card>
          <p className="mt-2 px-2 text-[13px] text-stone-500">Wer den Link öffnet, wählt seinen Namen in der Gruppe und legt einen Passkey an.</p>
        </Section>

        <Section title="Währungen" action={<button onClick={() => setCurrency({ code: "", rate: "" })} className="text-[13px] font-semibold text-brand">Hinzufügen</button>}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<Coins size={17} />} tint="#f59e0b" label={`Gruppenwährung ${g.currency}`} chevron={false} />
            {g.currencies.map((c) => (
              <Row key={c.code} label={`1 ${c.code} = ${Number(c.rate).toLocaleString("de-DE", { maximumFractionDigits: 6 })} ${g.currency}`} onClick={() => setCurrency(c)} />
            ))}
          </Card>
          <p className="mt-2 px-2 text-[13px] text-stone-500">Standardkurse für Ausgaben in Fremdwährung, etwa im Urlaub. Pro Ausgabe lässt sich der Kurs auch einzeln anpassen.</p>
        </Section>

        <Section title="Mehr">
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<Repeat size={17} />} tint="#8b5cf6" label="Wiederkehrende Einträge" onClick={() => navigate(`/g/${id}/einstellungen/wiederkehrend`)} />
            <Row icon={<History size={17} />} tint="#0ea5e9" label="Verlauf" onClick={() => navigate(`/g/${id}/einstellungen/verlauf`)} />
            <Row icon={<Trash2 size={17} />} tint="#64748b" label="Papierkorb" onClick={() => navigate(`/g/${id}/einstellungen/papierkorb`)} />
            <Row icon={<FileDown size={17} />} tint="#ef4444" label="Als PDF exportieren" onClick={() => download("pdf")} />
            <Row icon={<FileSpreadsheet size={17} />} tint="#22c55e" label="Als CSV exportieren" onClick={() => download("csv")} />
          </Card>
        </Section>

        <Section>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row
              icon={<LogOut size={17} />}
              tint="#ef4444"
              danger
              label="Gruppe verlassen"
              onClick={async () => {
                if (!confirm("Gruppe verlassen? Du siehst sie dann nicht mehr, bis dich jemand neu einlädt.")) return;
                await api(`/api/groups/${id}/leave`, { method: "POST" });
                queryClient.invalidateQueries({ queryKey: ["groups"] });
                forgetGroup();
                navigate("/");
              }}
            />
            <Row
              icon={<Trash2 size={17} />}
              tint="#ef4444"
              danger
              label="Gruppe löschen"
              onClick={async () => {
                if (prompt(`Zum Löschen den Gruppennamen „${g.name}“ eingeben:`) !== g.name) return;
                await api(`/api/groups/${id}`, { method: "DELETE" });
                queryClient.invalidateQueries({ queryKey: ["groups"] });
                forgetGroup();
                navigate("/");
              }}
            />
          </Card>
        </Section>
      </div>

      <AnimatePresence>
        {editName && <EditGroupSheet key="edit" g={g} onClose={() => setEditName(false)} />}
        {member && <MemberSheet key="member" g={g} member={member === "new" ? null : member} onClose={() => setMember(null)} />}
        {currency && <CurrencySheet key="cur" g={g} current={currency} onClose={() => setCurrency(null)} />}
      </AnimatePresence>
    </Page>
  );
}

function EditGroupSheet({ g, onClose }: { g: Group; onClose: () => void }) {
  const [name, setName] = useState(g.name);
  const [emoji, setEmoji] = useState(g.emoji);
  const save = useAction(() => api(`/api/groups/${g.id}`, { method: "PATCH", json: { name: name.trim(), emoji } }), [["group", g.id], ["groups"]]);
  return (
    <Sheet title="Gruppe bearbeiten" onClose={onClose} saveDisabled={!name.trim()} saving={save.isPending} onSave={() => save.mutate(undefined, { onSuccess: onClose, onError: (e) => toast(e.message) })}>
      <div className="px-5 pt-3">
        <div className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">
          {EMOJIS.map((em) => (
            <button key={em} onClick={() => setEmoji(em)} className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-xl ${emoji === em ? "bg-brand-soft ring-2 ring-brand" : "bg-white"}`}>
              {em}
            </button>
          ))}
        </div>
        <Field className="mt-4" value={name} onChange={setName} placeholder="Name" />
      </div>
    </Sheet>
  );
}

/** Anmelde-Link für eine Person, deren Passkey nach einem Domainwechsel nicht mehr passt. */
function LoginLinkButton({ g, member }: { g: Group; member: Member }) {
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>(`/api/groups/${g.id}/members/${member.id}/login-link`, { method: "POST" });
      const url = `${location.origin}/login/${token}`;
      try {
        if (navigator.share) await navigator.share({ title: "spliddy", text: `Hier kannst du dich bei spliddy wieder anmelden (24 Stunden gültig):`, url });
        else {
          await navigator.clipboard.writeText(url);
          toast("Anmelde-Link kopiert, 24 Stunden gültig");
        }
      } catch {
        /* Teilen abgebrochen */
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="soft" className="w-full" loading={busy} onClick={create}>
        <KeyRound size={18} /> Anmelde-Link für {member.name}
      </Button>
      <p className="px-2 pb-2 text-center text-[13px] text-stone-500">
        Falls {member.name} sich hier nicht mehr anmelden kann, etwa nach einem Domainwechsel. Der Link legt einen neuen Passkey an.
      </p>
    </>
  );
}

function MemberSheet({ g, member, onClose }: { g: Group; member: Member | null; onClose: () => void }) {
  const myId = useAuth().data?.user?.id;
  const [known, setKnown] = useState<KnownPerson | null>(null);
  const people = usePeople().data ?? [];
  // Mit Konto: noch nicht verbunden. Ohne Konto: Name kommt in der Gruppe noch nicht vor.
  const suggestions = member
    ? []
    : people.filter((p) => p !== known && !g.members.some((m) => (p.user_id ? m.user_id === p.user_id : sameName(m.name, p.name))));
  const existing = known?.user_id ? g.members.find((m) => !m.user_id && sameName(m.name, known.name)) : undefined;
  const [merging, setMerging] = useState(false);
  const [name, setName] = useState(member?.name ?? "");
  const [color, setColor] = useState(member?.color ?? COLORS[g.members.length % COLORS.length]);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      refresh(g.id);
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(() =>
      member
        ? api(`/api/groups/${g.id}/members/${member.id}`, { method: "PATCH", json: { name: name.trim(), color } })
        : api(`/api/groups/${g.id}/members`, { method: "POST", json: { name: name.trim(), color, user_id: known?.user_id } }),
    );
  return (
    <Sheet title={member ? "Person bearbeiten" : "Person hinzufügen"} onClose={onClose} onSave={save} saving={busy} saveDisabled={!name.trim()}>
      <div className="px-5 pt-3">
        <div className="flex justify-center">
          <Avatar p={{ name: name || "?", color, avatar: known?.avatar }} size={72} />
        </div>
        <PeopleSuggestions people={suggestions} onPick={(p) => { setKnown(p); setName(p.name); }} className="mt-4" />
        <Field className="mt-4" value={name} onChange={(v) => { setName(v); setKnown(null); }} placeholder="Name" autoFocus={!member} />
        {known?.user_id && (
          <p className="mt-2 px-2 text-[13px] text-stone-500">
            {existing
              ? `„${existing.name}“ ist schon ohne Konto in der Gruppe und wird jetzt mit dem Konto verbunden. Alle Einträge bleiben erhalten.`
              : `${known.name} hat ein Konto und sieht die Gruppe sofort, ohne Einladungslink.`}
          </p>
        )}
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {COLORS.map((c) => (
            <button key={c} aria-label={`Farbe ${c}`} onClick={() => setColor(c)} className={`size-8 rounded-full ${color === c ? "ring-2 ring-ink ring-offset-2" : ""}`} style={{ background: c }} />
          ))}
        </div>
        {member && (
          <div className="mt-8 space-y-2">
            {!member.user_id && (
              <Button variant="soft" className="w-full" onClick={() => run(() => api(`/api/groups/${g.id}/members/${member.id}/claim`, { method: "POST" }))}>
                <UserCheck size={18} /> Das bin ich
              </Button>
            )}
            {member.user_id && member.user_id !== myId && <LoginLinkButton g={g} member={member} />}
            {g.members.length > 1 && (
              <Button variant="glass" className="w-full" onClick={() => setMerging(!merging)}>
                <Merge size={18} /> Zusammenführen mit …
              </Button>
            )}
            {merging && (
              <Card className="divide-y divide-stone-100 overflow-hidden">
                {g.members.filter((x) => x.id !== member.id).map((x) => (
                  <button
                    key={x.id}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                    onClick={() =>
                      confirm(`${member.name} in ${x.name} zusammenführen? Alle Ausgaben von ${member.name} gehören danach ${x.name}.`) &&
                      run(() => api(`/api/groups/${g.id}/members/${member.id}/merge`, { method: "POST", json: { into: x.id } }))
                    }
                  >
                    <Avatar p={x} size={30} />
                    <span className="flex-1 font-medium">{x.name}</span>
                    <span className="text-[13px] text-stone-400">{x.user_id ? "mit Konto" : "ohne Konto"}</span>
                  </button>
                ))}
                <p className="px-4 py-3 text-[13px] text-stone-500">Doppelt drin? Egal in welche Richtung: Ausgaben und Salden werden addiert, verbunden bleibt das zuletzt benutzte Konto.</p>
              </Card>
            )}
            <Button variant="glass" className="w-full" onClick={() => run(() => api(`/api/groups/${g.id}/members/${member.id}`, { method: "PATCH", json: { archived: !member.archived } }))}>
              {member.archived ? <><ArchiveRestore size={18} /> Wieder aktivieren</> : <><Archive size={18} /> Archivieren</>}
            </Button>
            <Button variant="danger" className="w-full" onClick={() => confirm(`${member.name} entfernen?`) && run(() => api(`/api/groups/${g.id}/members/${member.id}`, { method: "DELETE" }))}>
              <Trash2 size={18} /> Entfernen
            </Button>
            <p className="px-2 text-center text-[13px] text-stone-500">Wer schon in Einträgen vorkommt, kann nur archiviert werden. Archivierte Personen tauchen bei neuen Ausgaben nicht mehr auf.</p>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function CurrencySheet({ g, current, onClose }: { g: Group; current: { code: string; rate: string }; onClose: () => void }) {
  const [code, setCode] = useState(current.code);
  const [rate, setRate] = useState(current.rate ? String(Number(current.rate)).replace(".", ",") : "");
  const [busy, setBusy] = useState(false);
  const rateNum = parseFloat(rate.replace(",", "."));
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/groups/${g.id}/currencies`, { method: "PUT", json: { code: code.toUpperCase(), rate: String(rateNum) } });
      refresh(g.id);
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const fetchRate = async () => {
    try {
      const r = await api<{ rate: string }>(`/api/rates?base=${g.currency}&to=${code}`);
      setRate(String(Number(r.rate)).replace(".", ","));
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <Sheet title="Währung" onClose={onClose} onSave={save} saving={busy} saveDisabled={code.length !== 3 || !(rateNum > 0)}>
      <div className="space-y-3 px-5 pt-3">
        <Field value={code} onChange={(v) => setCode(v.toUpperCase().slice(0, 3))} placeholder="Code, z. B. CHF" autoFocus={!current.code} />
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-stone-500">1 {code || "…"} =</span>
          <Field value={rate} onChange={(v) => setRate(v.replace(/[^0-9,.]/g, ""))} inputMode="decimal" placeholder="Kurs" />
          <span className="shrink-0 text-stone-500">{g.currency}</span>
        </div>
        <Button variant="soft" className="w-full" disabled={code.length !== 3} onClick={fetchRate}>
          Aktuellen EZB-Kurs holen
        </Button>
        {current.code && (
          <Button
            variant="danger"
            className="w-full"
            onClick={async () => {
              await api(`/api/groups/${g.id}/currencies/${current.code}`, { method: "DELETE" });
              refresh(g.id);
              onClose();
            }}
          >
            <Trash2 size={18} /> Entfernen
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */

export function TrashScreen() {
  const { id, g } = useGroupPage();
  const back = `/g/${id}/einstellungen`;
  const entries = useEntries(id, { trash: true });
  const list = entries.data?.pages.flatMap((p) => p.entries) ?? [];
  const act = async (eid: string, purge: boolean) => {
    try {
      if (purge) {
        if (!confirm("Endgültig löschen? Das lässt sich nicht rückgängig machen.")) return;
        await api(`/api/entries/${eid}?purge=true`, { method: "DELETE" });
      } else await api(`/api/entries/${eid}/restore`, { method: "POST" });
      refresh(id);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <Page back={back}>
      <NavBar back={back} title="Papierkorb" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Papierkorb</h1>
        {entries.isPending ? (
          <Spinner />
        ) : list.length === 0 ? (
          <Empty emoji="🗑️" title="Leer" text="Gelöschte Einträge landen hier und lassen sich wiederherstellen." />
        ) : (
          <Card className="mt-4 divide-y divide-stone-100 overflow-hidden">
            {list.map((e) => (
              <div key={e.id} className="flex items-center gap-3 px-4 py-3">
                <span className="text-xl">{e.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{e.title || "Ohne Titel"}</div>
                  <div className="text-[13px] text-stone-500">
                    {money(e.amount, e.currency)} · {new Date(e.date).toLocaleDateString("de-DE")}
                  </div>
                </div>
                <button onClick={() => act(e.id, false)} className="rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand">
                  Zurück
                </button>
                <button onClick={() => act(e.id, true)} aria-label="Endgültig löschen" className="p-1 text-minus">
                  <Trash2 size={18} />
                </button>
              </div>
            ))}
          </Card>
        )}
        {g && null}
      </div>
    </Page>
  );
}

const VERBS: Record<string, string> = { created: "hat angelegt", updated: "hat geändert", deleted: "hat gelöscht", restored: "hat wiederhergestellt", imported: "hat importiert" };

export function ActivityScreen() {
  const { id } = useGroupPage();
  const navigate = useNavigate();
  const back = `/g/${id}/einstellungen`;
  const activity = useActivity(id);
  return (
    <Page back={back}>
      <NavBar back={back} title="Verlauf" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Verlauf</h1>
        {activity.isPending ? (
          <Spinner />
        ) : !activity.data?.length ? (
          <Empty emoji="🕰️" title="Noch nichts passiert" />
        ) : (
          <Card className="mt-4 divide-y divide-stone-100 overflow-hidden">
            {activity.data.map((a, i) => (
              <button key={i} onClick={() => navigate(`/g/${id}/e/${a.entry_id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <span className="text-xl">{a.emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">
                    <span className="font-medium">{a.user ?? "Jemand"}</span> {VERBS[a.action] ?? a.action}: {a.title || "Ohne Titel"}
                  </div>
                  <div className="text-[13px] text-stone-500">
                    {money(a.amount, a.currency)} · {fmtDateTime(a.at)}
                  </div>
                </div>
              </button>
            ))}
          </Card>
        )}
      </div>
    </Page>
  );
}

const FREQ: Record<string, string> = { weekly: "wöchentlich", monthly: "monatlich", yearly: "jährlich" };

export function RecurringScreen() {
  const { id, g } = useGroupPage();
  const back = `/g/${id}/einstellungen`;
  const rec = useRecurring(id);
  const members = g ? memberMap(g) : {};
  const toggle = async (rid: string, body: object) => {
    try {
      await api(`/api/recurring/${rid}`, { method: "PUT", json: body });
      refresh(id);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <Page back={back}>
      <NavBar back={back} title="Wiederkehrend" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Wiederkehrend</h1>
        {rec.isPending ? (
          <Spinner />
        ) : !rec.data?.length ? (
          <Empty emoji="🔁" title="Keine wiederkehrenden Einträge" text="Beim Anlegen einer Ausgabe unter „Details“ → „Wiederholen“ wählen, etwa für Miete oder Abos." />
        ) : (
          <Card className="mt-4 divide-y divide-stone-100 overflow-hidden">
            {rec.data.map((r) => {
              const payer = r.template.payers[0]?.member_id;
              return (
                <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.template.title || "Ohne Titel"}</div>
                    <div className="text-[13px] text-stone-500">
                      {money(r.template.amount, r.template.currency ?? g?.currency)} {FREQ[r.frequency]} · {members[payer]?.name} zahlt
                      <br />
                      {r.active ? `nächstes Mal ${new Date(r.next_date).toLocaleDateString("de-DE")}` : "pausiert"}
                    </div>
                  </div>
                  <Toggle on={r.active} onChange={(on) => toggle(r.id, { template: r.template, frequency: r.frequency, interval: r.interval, start_date: r.start_date, end_date: r.end_date, active: on })} />
                  <button
                    aria-label="Löschen"
                    className="p-1 text-minus"
                    onClick={async () => {
                      if (!confirm("Wiederkehrenden Eintrag löschen? Bereits angelegte Ausgaben bleiben.")) return;
                      await api(`/api/recurring/${r.id}`, { method: "DELETE" });
                      refresh(id);
                    }}
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              );
            })}
          </Card>
        )}
        <p className="mt-3 px-2 text-[13px] text-stone-500">
          <Pencil size={12} className="inline" /> Fällige Einträge werden automatisch angelegt, auch rückwirkend, wenn der Start in der Vergangenheit liegt.
        </p>
      </div>
    </Page>
  );
}
