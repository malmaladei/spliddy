import { Pencil, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { createPortal } from "react-dom";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { api, effectFor, memberMap, money, num, signedMoney } from "../api";
import { Avatar, Button, Card, Empty, GlassIcon, NavBar, Page, Section, Spinner, toast } from "../components/ui";
import { queryClient, useCategories, useDeleteEntry, useEntry, useGroup, useHistory } from "../queries";
import ExpenseSheet from "./ExpenseSheet";

const ACTIONS: Record<string, string> = {
  created: "angelegt",
  updated: "geändert",
  deleted: "gelöscht",
  restored: "wiederhergestellt",
  imported: "aus Splid importiert",
};
const MODES: Record<string, string> = { equal: "gleichmäßig", shares: "nach Anteilen", percent: "nach Prozent", amounts: "nach Beträgen" };

export const fmtDateTime = (s: string) =>
  new Date(s).toLocaleString("de-DE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function EntryDetail() {
  const { id, eid } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const g = useGroup(id).data;
  const entry = useEntry(eid);
  const history = useHistory(eid);
  const categories = useCategories().data ?? [];
  const del = useDeleteEntry();
  const [photo, setPhoto] = useState<string | null>(null);
  const back = `/g/${id}`;
  const editing = location.pathname.endsWith("/bearbeiten");

  if (!g || !entry.data) {
    return (
      <Page back={back}>
        <NavBar back={back} />
        {entry.isError ? <Empty emoji="🤷" title="Eintrag nicht gefunden" /> : <Spinner className="pt-32" />}
      </Page>
    );
  }
  const e = entry.data;
  const members = memberMap(g);
  const mine = effectFor(e, g.me);
  const cat = categories.find((c) => c.id === e.category);
  const foreign = e.currency !== g.currency;
  const remove = () => {
    if (!confirm("Eintrag in den Papierkorb legen?")) return;
    del.mutate({ groupId: g.id, id: e.id }, { onError: (err) => toast(err.message) });
    toast("In den Papierkorb gelegt");
    navigate(back);
  };

  return (
    <Page back={back} aurora={[g.color, "#fde68a", "#c7d2fe"]}>
      <NavBar
        back={back}
        title={e.title}
        right={
          !e.deleted_at && (
            <GlassIcon label="Bearbeiten" onClick={() => navigate(`/g/${g.id}/e/${e.id}/bearbeiten`)}>
              <Pencil size={17} />
            </GlassIcon>
          )
        }
      />
      <div className="relative px-5 pb-20">
        <div className="flex flex-col items-center pt-2 text-center">
          <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex size-16 items-center justify-center rounded-2xl bg-white text-4xl shadow-sm">
            {e.emoji}
          </motion.div>
          <h1 className="mt-3 text-[26px] leading-tight font-bold tracking-tight">{e.title || (e.kind === "transfer" ? "Überweisung" : "Ohne Titel")}</h1>
          <div className="tabular mt-1 text-3xl font-bold">{money(e.amount, e.currency)}</div>
          {foreign && (
            <div className="text-sm text-stone-500">
              = {money(e.amount_group, g.currency)} · Kurs {num(e.rate).toLocaleString("de-DE", { maximumFractionDigits: 6 })}
            </div>
          )}
          <div className="mt-2 text-sm text-stone-500">
            {new Date(e.date + "T12:00").toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            {e.kind !== "transfer" && cat && ` · ${cat.emoji} ${cat.name}`}
            {e.kind === "income" && " · Einnahme"}
          </div>
          {e.deleted_at && <div className="mt-2 rounded-full bg-minus/10 px-3 py-1 text-sm font-semibold text-minus">Im Papierkorb</div>}
          {g.me && Math.abs(mine) > 0.004 && (
            <div className={`mt-3 rounded-full px-3 py-1 text-sm font-semibold ${mine > 0 ? "bg-plus/10 text-plus" : "bg-minus/10 text-minus"}`}>
              Für dich {signedMoney(mine, g.currency)}
            </div>
          )}
        </div>

        <Section title={e.kind === "transfer" ? "Überweisung" : `Aufteilung ${MODES[e.split_mode] ?? ""}`}>
          <Card className="divide-y divide-stone-100">
            {e.parts.map((p) => (
              <div key={p.member_id} className="flex items-center gap-3 px-4 py-2.5">
                <Avatar p={members[p.member_id]} size={28} />
                <span className="flex-1 font-medium">{members[p.member_id]?.name}</span>
                <div className="text-right text-sm">
                  {num(p.paid) !== 0 && (
                    <div className="text-plus">
                      {e.kind === "transfer" ? "zahlt" : e.kind === "income" ? "erhalten" : "bezahlt"} {money(p.paid, e.currency)}
                    </div>
                  )}
                  {num(p.owed) !== 0 && (
                    <div className="text-stone-500">
                      {e.kind === "transfer" ? "bekommt" : "Anteil"} {money(p.owed, e.currency)}
                      {e.split_mode === "shares" && p.weight ? ` (${num(p.weight)}×)` : e.split_mode === "percent" && p.weight ? ` (${num(p.weight)} %)` : ""}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </Section>

        {e.notes && (
          <Section title="Notiz">
            <Card className="p-4 whitespace-pre-wrap">{e.notes}</Card>
          </Section>
        )}

        {e.receipts.length > 0 && (
          <Section title="Belege">
            <div className="flex flex-wrap gap-2">
              {e.receipts.map((r) =>
                r.content_type.startsWith("image/") ? (
                  <div key={r.id} className="relative">
                    <button onClick={() => setPhoto(`/api/receipts/${r.id}`)}>
                      <img src={`/api/receipts/${r.id}`} alt="Beleg" className="size-24 rounded-xl object-cover shadow-sm" />
                    </button>
                    <button
                      aria-label="Beleg löschen"
                      onClick={async () => {
                        if (!confirm("Beleg löschen?")) return;
                        await api(`/api/receipts/${r.id}`, { method: "DELETE" });
                        queryClient.invalidateQueries({ queryKey: ["entry", e.id] });
                      }}
                      className="absolute -top-1.5 -right-1.5 rounded-full bg-white p-1 text-stone-500 shadow"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <a key={r.id} href={`/api/receipts/${r.id}`} target="_blank" className="flex size-24 items-center justify-center rounded-xl bg-white text-sm font-semibold text-brand shadow-sm">
                    PDF
                  </a>
                ),
              )}
            </div>
          </Section>
        )}

        <Section title="Verlauf">
          <Card className="divide-y divide-stone-100">
            {(history.data ?? []).map((h, i) => (
              <div key={i} className="px-4 py-2.5 text-sm">
                <span className="font-medium">{h.user ?? "Jemand"}</span> hat {ACTIONS[h.action] ?? h.action}
                <div className="text-[13px] text-stone-500">
                  {fmtDateTime(h.at)}
                  {h.action === "updated" && i > 0 && <Diff before={history.data![i - 1].snapshot} after={h.snapshot} currency={e.currency} />}
                </div>
              </div>
            ))}
            {e.recurring_id && <div className="px-4 py-2.5 text-sm text-stone-500">🔁 Aus einem wiederkehrenden Eintrag</div>}
          </Card>
        </Section>

        {!e.deleted_at && (
          <Button variant="danger" className="mt-8 w-full" onClick={remove}>
            <Trash2 size={18} /> Löschen
          </Button>
        )}
      </div>

      <AnimatePresence>{editing && <ExpenseSheet key="edit" g={g} entry={e} onClose={() => navigate(`/g/${g.id}/e/${e.id}`, { replace: true })} />}</AnimatePresence>
      {photo &&
        createPortal(
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-4" onClick={() => setPhoto(null)}>
            <img src={photo} alt="Beleg" className="max-h-full max-w-full rounded-lg" />
          </motion.div>,
          document.body,
        )}
    </Page>
  );
}

function Diff({ before, after, currency }: { before: { title: string; amount: string; date: string }; after: { title: string; amount: string; date: string }; currency: string }) {
  const changes: string[] = [];
  if (before.title !== after.title) changes.push(`Titel „${before.title}“ → „${after.title}“`);
  if (before.amount !== after.amount) changes.push(`Betrag ${money(before.amount, currency)} → ${money(after.amount, currency)}`);
  if (before.date !== after.date) changes.push(`Datum ${before.date} → ${after.date}`);
  if (!changes.length) return null;
  return <div>{changes.join(" · ")}</div>;
}
