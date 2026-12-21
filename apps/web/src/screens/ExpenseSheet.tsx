import { Camera, Check, Repeat } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, num, parseAmount, symbol, toFixed2, today, uuid, type Entry, type EntryIn, type Group, type Kind, type SplitMode } from "../api";
import { Avatar, Card, Pills, Section, Sheet, spring, toast } from "../components/ui";
import { queryClient, useCategories, useCreateEntry, useUpdateEntry } from "../queries";
import { compressImage } from "../image";
import { handOffKeyboard } from "../keyboard";

type Props = { g: Group; entry?: Entry; onClose: () => void; onSaved?: (id: string) => void };

const KINDS: { id: Kind; label: string }[] = [
  { id: "expense", label: "Ausgabe" },
  { id: "income", label: "Einnahme" },
  { id: "transfer", label: "Überweisung" },
];
const MODES: { id: SplitMode; label: string }[] = [
  { id: "equal", label: "Gleich" },
  { id: "shares", label: "Anteile" },
  { id: "percent", label: "%" },
  { id: "amounts", label: "Beträge" },
];

/** Eintrag anlegen oder bearbeiten. Funktioniert auch offline (wird später gesendet). */
export default function ExpenseSheet({ g, entry, onClose, onSaved }: Props) {
  const categories = useCategories().data ?? [];
  const active = g.members.filter((m) => !m.archived || entry?.parts.some((p) => p.member_id === m.id));
  const me = g.me ?? active[0]?.id;
  const create = useCreateEntry();
  const update = useUpdateEntry();

  const [kind, setKind] = useState<Kind>(entry?.kind ?? "expense");
  const [amount, setAmount] = useState(entry ? entry.amount.replace(".", ",") : "");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [category, setCategory] = useState<string | null>(entry?.category ?? null);
  const [currency, setCurrency] = useState(entry?.currency ?? g.currency);
  const [rate, setRate] = useState(entry && entry.currency !== g.currency ? entry.rate : "");
  const [date, setDate] = useState(entry?.date ?? today());
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const payersInit = entry ? entry.parts.filter((p) => num(p.paid) !== 0) : [];
  const [multiPay, setMultiPay] = useState(payersInit.length > 1);
  const [payer, setPayer] = useState(payersInit[0]?.member_id ?? me);
  const [paid, setPaid] = useState<Record<string, string>>(() =>
    Object.fromEntries(payersInit.map((p) => [p.member_id, p.paid.replace(".", ",")])),
  );
  const [mode, setMode] = useState<SplitMode>(entry?.split_mode ?? "equal");
  const [weights, setWeights] = useState<Record<string, string>>(() => {
    if (entry) {
      return Object.fromEntries(
        entry.parts.filter((p) => num(p.owed) !== 0 || p.weight).map((p) => [p.member_id, (p.weight ?? "1").replace(".", ",")]),
      );
    }
    return Object.fromEntries(active.map((m) => [m.id, "1"]));
  });
  const [transferTo, setTransferTo] = useState(entry?.kind === "transfer" ? entry.parts.find((p) => num(p.owed) !== 0)?.member_id : active.find((m) => m.id !== me)?.id);
  const [repeat, setRepeat] = useState<"" | "weekly" | "monthly" | "yearly">("");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  // Neue Ausgabe: Cursor gleich ins Betragsfeld, damit man sofort lostippen kann.
  useEffect(() => {
    if (!entry) handOffKeyboard(amountRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = parseAmount(amount);
  const isForeign = currency !== g.currency;
  const knownRate = g.currencies.find((c) => c.code === currency)?.rate;

  // Vorschau der Anteile
  const preview = useMemo(() => {
    const out: Record<string, number> = {};
    const sel = Object.entries(weights).filter(([, w]) => parseAmount(w) > 0 || (mode === "equal" && w));
    if (mode === "amounts") {
      for (const [id, w] of sel) out[id] = parseAmount(w);
      return out;
    }
    const ws = sel.map(([id, w]) => [id, mode === "equal" ? 1 : parseAmount(w)] as const);
    const sum = ws.reduce((a, [, w]) => a + w, 0);
    for (const [id, w] of ws) out[id] = sum ? (value * w) / sum : 0;
    return out;
  }, [weights, mode, value]);

  const splitSum = Object.values(preview).reduce((a, b) => a + b, 0);
  const percentSum = Object.values(weights).reduce((a, w) => a + parseAmount(w), 0);
  const paidSum = Object.values(paid).reduce((a, v) => a + parseAmount(v), 0);
  let problem = "";
  if (!value) problem = "Betrag fehlt";
  else if (kind === "transfer" && (!transferTo || transferTo === payer)) problem = "Empfänger wählen";
  else if (kind !== "transfer" && Object.keys(preview).length === 0) problem = "Mindestens eine Person";
  else if (kind !== "transfer" && mode === "percent" && Math.abs(percentSum - 100) > 0.01) problem = `Prozente ergeben ${percentSum.toLocaleString("de-DE")} statt 100`;
  else if (kind !== "transfer" && mode === "amounts" && Math.abs(splitSum - value) > 0.004) problem = `Beträge ergeben ${toFixed2(splitSum).replace(".", ",")} statt ${toFixed2(value).replace(".", ",")}`;
  else if (multiPay && kind !== "transfer" && Math.abs(paidSum - value) > 0.004) problem = `Bezahlt ergibt ${toFixed2(paidSum).replace(".", ",")} statt ${toFixed2(value).replace(".", ",")}`;
  else if (isForeign && !knownRate && !parseAmount(rate)) problem = `Kurs für ${currency} fehlt`;

  const toggleMember = (id: string) => {
    const next = { ...weights };
    if (next[id] !== undefined) delete next[id];
    else next[id] = mode === "percent" ? "0" : mode === "amounts" ? "0" : "1";
    setWeights(next);
  };

  const changeMode = (m: SplitMode) => {
    const ids = Object.keys(weights);
    if (m === "equal" || m === "shares") setWeights(Object.fromEntries(ids.map((id) => [id, "1"])));
    if (m === "percent") setWeights(Object.fromEntries(ids.map((id, i) => [id, i === 0 ? String(Math.round((100 - Math.floor(100 / ids.length) * (ids.length - 1)) * 100) / 100) : String(Math.floor(100 / ids.length))])));
    if (m === "amounts") setWeights(Object.fromEntries(ids.map((id) => [id, toFixed2(preview[id] ?? 0).replace(".", ",")])));
    setMode(m);
  };

  const fetchRate = async () => {
    try {
      const r = await api<{ rate: string }>(`/api/rates?base=${g.currency}&to=${currency}`);
      setRate(r.rate);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const save = async () => {
    if (problem) return toast(problem);
    const body: EntryIn = {
      kind,
      title: title.trim(),
      category: kind === "transfer" ? "transfer" : category,
      amount: toFixed2(value),
      currency,
      rate: isForeign && parseAmount(rate) ? String(parseAmount(rate)) : null,
      date,
      split_mode: kind === "transfer" ? "equal" : mode,
      payers:
        multiPay && kind !== "transfer"
          ? Object.entries(paid).filter(([, v]) => parseAmount(v)).map(([id, v]) => ({ member_id: id, amount: toFixed2(parseAmount(v)) }))
          : [{ member_id: payer! }],
      split:
        kind === "transfer"
          ? [{ member_id: transferTo!, weight: "1" }]
          : Object.entries(weights)
              .filter(([, w]) => mode === "equal" || parseAmount(w) > 0)
              .map(([id, w]) => ({ member_id: id, weight: mode === "equal" ? "1" : String(parseAmount(w)) })),
      notes: notes.trim() || null,
    };

    if (repeat && !entry) {
      try {
        await api(`/api/groups/${g.id}/recurring`, {
          method: "POST",
          json: { template: { ...body, date: undefined }, frequency: repeat, start_date: date },
        });
        queryClient.invalidateQueries({ queryKey: ["group", g.id] });
        toast("Wiederkehrend angelegt");
        onClose();
      } catch (e) {
        toast((e as Error).message);
      }
      return;
    }

    const id = entry?.id ?? uuid();
    const upload = async () => {
      if (!photo) return;
      const fd = new FormData();
      fd.append("file", photo, "beleg.jpg");
      try {
        await api(`/api/entries/${id}/receipts`, { method: "POST", body: fd });
        queryClient.invalidateQueries({ queryKey: ["entry", id] });
      } catch {
        toast("Beleg konnte nicht hochgeladen werden");
      }
    };
    if (entry) {
      update.mutate({ groupId: g.id, id, body }, { onSuccess: upload, onError: (e) => toast(e.message) });
    } else {
      create.mutate({ groupId: g.id, body: { ...body, id } }, { onSuccess: upload, onError: (e) => toast(e.message) });
      if (!navigator.onLine) toast("Offline gespeichert, wird später gesendet");
    }
    onSaved?.(id);
    onClose();
  };

  const sheetTitle = entry ? "Bearbeiten" : kind === "transfer" ? "Neue Überweisung" : kind === "income" ? "Neue Einnahme" : "Neue Ausgabe";

  return (
    <Sheet title={sheetTitle} onClose={onClose} onSave={save} saveDisabled={!!problem}>
      <div className="px-5 pt-2">
        <Pills id="kind" value={kind} options={KINDS} onChange={setKind} />
        <div className="mt-5 flex items-baseline justify-center gap-1">
          <input
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            ref={amountRef}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9,.]/g, ""))}
            style={{ width: `${Math.max(amount.length, 4) + 0.5}ch` }}
            className="tabular bg-transparent text-center text-5xl font-bold outline-none placeholder:text-stone-300"
          />
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="appearance-none bg-transparent text-3xl font-bold text-stone-400 outline-none"
            aria-label="Währung"
          >
            {[g.currency, ...g.currencies.map((c) => c.code), ...["EUR", "CHF", "USD", "GBP", "NOK", "SEK", "DKK", "PLN", "CZK"].filter((c) => c !== g.currency && !g.currencies.some((x) => x.code === c))].map((c) => (
              <option key={c} value={c}>
                {symbol(c)}
              </option>
            ))}
          </select>
        </div>
        {isForeign && (
          <div className="mt-2 flex items-center justify-center gap-2 text-sm text-stone-500">
            <span>1 {currency} =</span>
            <input
              inputMode="decimal"
              value={rate}
              placeholder={knownRate ?? "Kurs"}
              onChange={(e) => setRate(e.target.value.replace(/[^0-9,.]/g, ""))}
              className="w-24 rounded-lg bg-white px-2 py-1 text-center outline-none"
            />
            <span>{g.currency}</span>
            <button onClick={fetchRate} className="font-semibold text-brand">
              aktuell
            </button>
          </div>
        )}
        <input
          placeholder={kind === "transfer" ? "Notiz, z. B. Ausgleich" : "Wofür?"}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-4 w-full rounded-xl bg-white px-4 py-3 text-center text-[17px] outline-none"
        />
        {kind !== "transfer" && (
          <div className="no-scrollbar -mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5 py-1">
            <CatButton on={category === null} onClick={() => setCategory(null)} emoji="✨" label="Auto" />
            {categories
              .filter((c) => c.id !== "transfer")
              .map((c) => (
                <CatButton key={c.id} on={category === c.id} onClick={() => setCategory(c.id)} emoji={c.emoji} label={c.name} />
              ))}
          </div>
        )}
      </div>

      <Section title={kind === "transfer" ? "Von" : kind === "income" ? "Erhalten von" : "Bezahlt von"} className="px-5"
        action={kind !== "transfer" && active.length > 1 ? (
          <button onClick={() => setMultiPay(!multiPay)} className="text-[13px] font-semibold text-brand">{multiPay ? "Eine Person" : "Mehrere"}</button>
        ) : undefined}
      >
        {multiPay && kind !== "transfer" ? (
          <Card className="divide-y divide-stone-100">
            {active.map((m) => (
              <div key={m.id} className="flex items-center gap-3 px-4 py-2">
                <Avatar p={m} size={28} />
                <span className="flex-1 font-medium">{m.name}</span>
                <input
                  inputMode="decimal"
                  placeholder="0,00"
                  value={paid[m.id] ?? ""}
                  onChange={(e) => setPaid({ ...paid, [m.id]: e.target.value.replace(/[^0-9,.]/g, "") })}
                  className="tabular w-24 rounded-lg bg-stone-100 px-2 py-1.5 text-right outline-none"
                />
              </div>
            ))}
          </Card>
        ) : (
          <PersonPicker members={active} value={payer} onChange={setPayer} id="payer" />
        )}
      </Section>

      {kind === "transfer" ? (
        <Section title="An" className="px-5">
          <PersonPicker members={active.filter((m) => m.id !== payer)} value={transferTo} onChange={setTransferTo} id="to" />
        </Section>
      ) : (
        <Section title="Aufgeteilt auf" className="px-5">
          <Pills id="mode" value={mode} options={MODES} onChange={changeMode} />
          <Card className="mt-2 divide-y divide-stone-100">
            {active.map((m) => {
              const on = weights[m.id] !== undefined;
              return (
                <div key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                  <button onClick={() => toggleMember(m.id)} className="flex flex-1 items-center gap-3 text-left">
                    <motion.span
                      animate={{ scale: on ? 1 : 0.85, backgroundColor: on ? "#0f766e" : "rgba(0,0,0,0)" }}
                      transition={spring.snappy}
                      className={`flex size-6 shrink-0 items-center justify-center rounded-full text-white ${on ? "" : "border-2 border-stone-300"}`}
                    >
                      {on && <Check size={14} strokeWidth={3} />}
                    </motion.span>
                    <Avatar p={m} size={28} />
                    <span className="font-medium">{m.name}</span>
                  </button>
                  {on && mode !== "equal" && (
                    <input
                      inputMode="decimal"
                      value={weights[m.id]}
                      onChange={(e) => setWeights({ ...weights, [m.id]: e.target.value.replace(/[^0-9,.]/g, "") })}
                      className="tabular w-16 rounded-lg bg-stone-100 px-2 py-1 text-right outline-none"
                      aria-label={`Anteil ${m.name}`}
                    />
                  )}
                  <span className="tabular w-20 text-right text-sm text-stone-500">{on ? `${toFixed2(preview[m.id] ?? 0).replace(".", ",")} ${symbol(currency)}` : "–"}</span>
                </div>
              );
            })}
          </Card>
        </Section>
      )}

      <Section title="Details" className="px-5">
        <Card className="divide-y divide-stone-100">
          <label className="flex items-center justify-between px-4 py-3">
            <span>Datum</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value || today())} className="bg-transparent text-right text-stone-600 outline-none" />
          </label>
          {!entry && (
            <label className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex items-center gap-2">
                <Repeat size={16} className="text-stone-400" /> Wiederholen
              </span>
              <select value={repeat} onChange={(e) => setRepeat(e.target.value as typeof repeat)} className="bg-transparent text-right text-stone-600 outline-none">
                <option value="">Nie</option>
                <option value="weekly">Wöchentlich</option>
                <option value="monthly">Monatlich</option>
                <option value="yearly">Jährlich</option>
              </select>
            </label>
          )}
          {!repeat && (
            <button onClick={() => fileRef.current?.click()} className="flex w-full items-center justify-between px-4 py-3">
              <span className="flex items-center gap-2">
                <Camera size={16} className="text-stone-400" /> Beleg
              </span>
              <span className="text-stone-500">{photo ? "1 Foto ✓" : entry?.receipts.length ? `${entry.receipts.length} vorhanden, hinzufügen` : "Foto hinzufügen"}</span>
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setPhoto(f.type.startsWith("image/") ? await compressImage(f) : f);
            }}
          />
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notiz"
            rows={2}
            className="block w-full resize-none bg-transparent px-4 py-3 outline-none placeholder:text-stone-400"
          />
        </Card>
        {problem && value > 0 && <p className="mt-2 px-2 text-[13px] text-minus">{problem}</p>}
        {photo && !navigator.onLine && <p className="mt-2 px-2 text-[13px] text-stone-500">Belege brauchen eine Verbindung und werden nicht offline gespeichert.</p>}
      </Section>
    </Sheet>
  );
}

function CatButton({ on, onClick, emoji, label }: { on: boolean; onClick: () => void; emoji: string; label: string }) {
  return (
    <motion.button
      whileTap={{ scale: 0.85 }}
      onClick={onClick}
      className={`flex shrink-0 flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 ${on ? "bg-brand-soft ring-2 ring-brand" : "bg-white"}`}
    >
      <span className="text-xl">{emoji}</span>
      <span className="max-w-16 truncate text-[10px] text-stone-500">{label}</span>
    </motion.button>
  );
}

function PersonPicker({ members, value, onChange, id }: { members: Group["members"]; value?: string; onChange: (id: string) => void; id: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {members.map((m) => (
        <motion.button
          key={m.id}
          whileTap={{ scale: 0.92 }}
          onClick={() => onChange(m.id)}
          className="relative flex items-center gap-2 rounded-full bg-white py-1 pr-3.5 pl-1 text-sm font-medium"
        >
          {value === m.id && <motion.span layoutId={`person-${id}`} transition={spring.snappy} className="absolute inset-0 rounded-full bg-ink" />}
          <span className="relative">
            <Avatar p={m} size={26} />
          </span>
          <span className={`relative ${value === m.id ? "text-white" : ""}`}>{m.name}</span>
        </motion.button>
      ))}
    </div>
  );
}
