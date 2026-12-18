// Gast-Onboarding: ohne Konto sofort eine erste Ausgabe eintragen, erst danach teilen und einladen.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Share, ShieldCheck, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, money, parseAmount, today, toFixed2, uuid, type Entry, type Group, type User } from "../api";
import { Button, Card, Field, Page, Spinner, spring, toast } from "../components/ui";
import { loginWithPasskey, passkeysSupported, registerPasskey } from "../passkey";
import { queryClient, useAuth } from "../queries";
import { shareInvite } from "./Group";

/** Startseite ohne Konto: Betrag und Titel, Speichern. Konto und Gruppe entstehen im Hintergrund. */
export function QuickStart() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const value = parseAmount(amount);

  const save = async () => {
    if (!value) return toast("Betrag fehlt");
    setBusy(true);
    try {
      await api<{ user: User }>("/api/auth/guest", { method: "POST", json: {} });
      const g = await api<Group>("/api/groups", { method: "POST", json: { name: "Meine Ausgaben", emoji: "💸" } });
      const me = g.me ?? g.members[0].id;
      const id = uuid();
      await api<Entry>(`/api/groups/${g.id}/entries`, {
        method: "POST",
        json: {
          id,
          title: title.trim(),
          amount: toFixed2(value),
          date: today(),
          split_mode: "equal",
          payers: [{ member_id: me }],
          split: [{ member_id: me, weight: "1" }],
        },
      });
      navigate(`/start/${g.id}/${id}`, { replace: true });
      await qc.resetQueries();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  const login = async () => {
    try {
      await loginWithPasskey();
      await qc.resetQueries();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <Page aurora={["#99f6e4", "#fde68a", "#c7d2fe"]}>
      <div className="flex min-h-full flex-col px-6 pt-[max(env(safe-area-inset-top),56px)] pb-16">
        <div className="text-center">
          <div className="text-[15px] font-semibold tracking-tight text-brand">💸 spliddy</div>
          <h1 className="mt-2 text-[28px] leading-tight font-bold tracking-tight">Was hast du ausgegeben?</h1>
          <p className="mt-1 text-stone-500">Trag es einfach ein. Teilen kannst du gleich danach.</p>
        </div>

        <Card className="mt-8 px-5 pt-6 pb-5">
          <div className="flex items-baseline justify-center gap-1">
            <input
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              autoFocus
              aria-label="Betrag"
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9,.]/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && save()}
              style={{ width: `${Math.max(amount.length, 4) + 0.5}ch` }}
              className="tabular bg-transparent text-center text-5xl font-bold outline-none placeholder:text-stone-300"
            />
            <span className="text-3xl font-bold text-stone-400">€</span>
          </div>
          <input
            placeholder="Wofür? z. B. Pizza"
            value={title}
            aria-label="Wofür"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            className="mt-5 w-full rounded-xl bg-stone-100 px-4 py-3 text-center text-[17px] outline-none"
          />
        </Card>

        <Button className="mt-5 w-full" disabled={!value} loading={busy} onClick={save}>
          <Check size={18} /> Speichern
        </Button>

        <div className="mt-auto pt-12 text-center text-[13px] text-stone-500">
          Du hast schon ein Konto?{" "}
          <button className="font-semibold text-brand" onClick={login}>
            Mit Passkey anmelden
          </button>
        </div>
      </div>
    </Page>
  );
}

/** Nach der ersten Ausgabe: mit wem teilen, dann einladen. */
export function StartShare() {
  const { id, eid } = useParams();
  const navigate = useNavigate();
  const auth = useAuth();
  const group = useQuery({ queryKey: ["group", id], queryFn: () => api<Group>(`/api/groups/${id}`) });
  const entry = useQuery({ queryKey: ["entry", eid], queryFn: () => api<Entry>(`/api/entries/${eid}`) });
  const [step, setStep] = useState<"share" | "invite">("share");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [g, setG] = useState<Group | null>(null);
  const done = () => navigate(`/g/${id}`, { replace: true });

  if (!group.data || !entry.data) return <Page><Spinner className="pt-40" /></Page>;
  const e = entry.data;
  const other = name.trim();

  const share = async () => {
    if (!other) return;
    setBusy(true);
    try {
      const base = group.data;
      const me = base.me ?? base.members[0].id;
      const them = await api<{ id: string }>(`/api/groups/${id}/members`, { method: "POST", json: { name: other } });
      await api(`/api/entries/${eid}`, {
        method: "PUT",
        json: {
          kind: e.kind,
          title: e.title,
          category: e.category,
          amount: e.amount,
          currency: e.currency,
          date: e.date,
          split_mode: "equal",
          payers: [{ member_id: me }],
          split: [{ member_id: me, weight: "1" }, { member_id: them.id, weight: "1" }],
          notes: e.notes,
        },
      });
      const myName = auth.data?.user?.name ?? "Ich";
      const renamed = await api<Group>(`/api/groups/${id}`, { method: "PATCH", json: { name: `${myName} & ${other}`, emoji: "👥" } });
      setG(renamed);
      queryClient.invalidateQueries();
      setStep("invite");
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page aurora={["#99f6e4", "#fde68a", "#c7d2fe"]}>
      <div className="flex min-h-full flex-col px-6 pt-[max(env(safe-area-inset-top),56px)] pb-16">
        <motion.div initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.sheet} className="mx-auto flex size-16 items-center justify-center rounded-full bg-plus text-white shadow-lg shadow-plus/30">
          <Check size={32} strokeWidth={3} />
        </motion.div>
        <p className="mt-4 text-center text-stone-500">Gespeichert</p>
        <div className="text-center text-[22px] font-bold tracking-tight">
          {e.emoji} {e.title || "Ausgabe"} · {money(e.amount, e.currency)}
        </div>

        <AnimatePresence mode="wait">
          {step === "share" ? (
            <motion.div key="share" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring.snappy} className="mt-10">
              <h1 className="text-center text-[26px] leading-tight font-bold tracking-tight">Mit wem teilst du das?</h1>
              <p className="mt-1 text-center text-stone-500">Ein Name reicht. Die Ausgabe wird dann halbe-halbe geteilt.</p>
              <Field className="mt-6 text-center" value={name} onChange={setName} placeholder="z. B. Leonie" autoFocus />
              <Button className="mt-4 w-full" disabled={!other} loading={busy} onClick={share}>
                Teilen
              </Button>
              <button onClick={done} className="mt-4 w-full text-center text-[15px] font-semibold text-stone-500">
                Nur für mich, später teilen
              </button>
            </motion.div>
          ) : (
            <motion.div key="invite" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.snappy} className="mt-10">
              <h1 className="text-center text-[26px] leading-tight font-bold tracking-tight">{other} einladen</h1>
              <p className="mt-1 text-center text-stone-500">
                Schick {other} den Link. {other} tippt auf „{other}“ und ist sofort dabei, ganz ohne Konto.
              </p>
              <Button className="mt-6 w-full" onClick={() => g && shareInvite(g)}>
                <Share size={18} /> Link teilen
              </Button>
              <Button variant="glass" className="mt-3 w-full" onClick={done}>
                Zur Gruppe
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Page>
  );
}

const SNOOZE = "spliddy-secure-snooze";

/** Hinweis für Gäste: Passkey anlegen, damit nichts verloren geht. Das Gast-Konto wird dabei zum echten Konto. */
export function SecureBanner({ className = "" }: { className?: string }) {
  const auth = useAuth();
  const qc = useQueryClient();
  const user = auth.data?.user;
  const [name, setName] = useState(user?.name === "Ich" ? "" : (user?.name ?? ""));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => Number(localStorage.getItem(SNOOZE) ?? 0) > Date.now());
  if (!user?.guest || hidden || !passkeysSupported()) return null;
  const needsName = user.name === "Ich";

  const secure = async () => {
    setBusy(true);
    try {
      if (needsName && name.trim()) await api("/api/auth/me", { method: "PATCH", json: { name: name.trim() } });
      await registerPasskey({});
      await qc.resetQueries();
      toast("Gesichert. Dein Konto ist jetzt mit Passkey geschützt.");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const haveAccount = async () => {
    try {
      await loginWithPasskey();
      await qc.resetQueries();
      toast("Angemeldet, deine Gruppen sind übernommen");
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <Card className={`p-3.5 ${className}`}>
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
          <ShieldCheck size={19} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] leading-tight font-semibold">Konto sichern</div>
          <div className="text-[13px] leading-tight text-stone-500">Mit Passkey, damit nichts verloren geht</div>
        </div>
        {!open && (
          <Button variant="soft" className="!px-4 !py-2 text-sm" loading={busy} onClick={() => (needsName ? setOpen(true) : secure())}>
            Sichern
          </Button>
        )}
        <button
          aria-label="Später"
          onClick={() => {
            localStorage.setItem(SNOOZE, String(Date.now() + 86400_000));
            setHidden(true);
          }}
          className="p-1 text-stone-400"
        >
          <X size={17} />
        </button>
      </div>
      {open && (
        <div className="mt-3">
          <Field className="ring-1 ring-stone-200" value={name} onChange={setName} placeholder="Dein Name" autoFocus />
          <Button className="mt-3 w-full" loading={busy} disabled={!name.trim()} onClick={secure}>
            <KeyRound size={17} /> Passkey anlegen
          </Button>
          <button className="mt-2 w-full text-center text-[13px] font-semibold text-stone-500" onClick={haveAccount}>
            Ich habe schon ein Konto
          </button>
        </div>
      )}
    </Card>
  );
}
