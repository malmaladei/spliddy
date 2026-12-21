import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { api, type Group } from "../api";
import { Avatar, Button, Card, Empty, Field, Page, Spinner, spring, toast } from "../components/ui";
import { loginWithPasskey, passkeysSupported, registerPasskey } from "../passkey";
import { useAuth } from "../queries";

function Logo() {
  return (
    <motion.div
      initial={{ scale: 0.6, rotate: -10, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={spring.sheet}
      className="mx-auto flex size-20 items-center justify-center rounded-[26px] bg-gradient-to-br from-teal-500 to-teal-800 text-4xl shadow-xl shadow-brand/30"
    >
      💸
    </motion.div>
  );
}

export function Welcome() {
  const qc = useQueryClient();
  const auth = useAuth();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const setup = auth.data?.setup;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await qc.resetQueries();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page aurora={["#99f6e4", "#fde68a", "#c7d2fe"]}>
      <div className="flex min-h-full flex-col justify-center px-6 py-16">
        <Logo />
        <h1 className="mt-6 text-center text-[34px] font-bold tracking-tight">spliddy</h1>
        <p className="mt-1 text-center text-stone-500">Gemeinsame Ausgaben fair aufteilen</p>
        {!passkeysSupported() && (
          <p className="mt-6 rounded-2xl bg-minus/10 p-4 text-sm text-minus">Dieser Browser kann keine Passkeys. Bitte Safari oder Chrome in aktueller Version nutzen.</p>
        )}
        <div className="mt-10 space-y-3">
          {setup ? (
            <>
              <p className="px-1 text-sm text-stone-500">Willkommen! Lege das erste Konto an. Danach kommen weitere Personen nur per Einladungslink dazu.</p>
              <Field value={name} onChange={setName} placeholder="Dein Name" autoFocus />
              <Button className="w-full" disabled={!name.trim()} loading={busy} onClick={() => run(() => registerPasskey({ name: name.trim() }))}>
                <KeyRound size={18} /> Konto mit Passkey anlegen
              </Button>
            </>
          ) : (
            <>
              <Button className="w-full" loading={busy} onClick={() => run(loginWithPasskey)}>
                <KeyRound size={18} /> Mit Passkey anmelden
              </Button>
              <p className="px-2 pt-2 text-center text-[13px] text-stone-500">
                Neu hier? Lass dir einen Einladungslink zu einer Gruppe schicken. Auf einem neuen Gerät: in den Einstellungen eines angemeldeten Geräts einen Login-Link erzeugen.
              </p>
            </>
          )}
        </div>
      </div>
    </Page>
  );
}

type InviteInfo = {
  group: Pick<Group, "id" | "name" | "emoji" | "color">;
  members: { id: string; name: string; color: string; taken: boolean }[];
  joined: boolean;
};

export function JoinScreen() {
  const { code } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const auth = useAuth();
  const info = useQuery({ queryKey: ["invite", code], queryFn: () => api<InviteInfo>(`/api/invites/${code}`), retry: false });
  // undefined = noch nichts gewählt: dann die gleichnamige Person ohne Konto vorschlagen.
  const [picked, setPick] = useState<string | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const user = auth.data?.user;

  if (info.isPending || auth.isPending) return <Page><Spinner className="pt-40" /></Page>;
  if (info.isError) return <Page><Empty emoji="🔗" title="Einladung ungültig" text="Der Link ist abgelaufen oder wurde zurückgesetzt." /></Page>;
  const { group, members, joined } = info.data;
  if (joined) return <Navigate to={`/g/${group.id}`} replace />;
  const free = members.filter((m) => !m.taken);
  const sameName = user ? free.find((m) => m.name.trim().toLowerCase() === user.name.trim().toLowerCase()) : undefined;
  const pick = picked === undefined ? (sameName?.id ?? null) : picked;
  const chosen = members.find((m) => m.id === pick);
  const finalName = chosen?.name ?? name.trim();

  const join = async () => {
    setBusy(true);
    try {
      if (!user) {
        // Ohne Konto sofort als Gast beitreten. Den Passkey bietet die App später an.
        await api("/api/auth/guest", { method: "POST", json: { name: finalName, invite: code } });
      }
      const g = await api<Group>(`/api/invites/${code}/join`, { method: "POST", json: { member_id: pick } });
      await qc.resetQueries();
      navigate(`/g/${g.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page aurora={[group.color, "#fde68a", "#99f6e4"]}>
      <div className="px-6 pt-[max(env(safe-area-inset-top),48px)] pb-16">
        <div className="mx-auto flex size-20 items-center justify-center rounded-[26px] text-4xl shadow-lg" style={{ background: group.color }}>
          {group.emoji}
        </div>
        <p className="mt-6 text-center text-stone-500">Du bist eingeladen zu</p>
        <h1 className="text-center text-[30px] font-bold tracking-tight">{group.name}</h1>

        <h2 className="mt-8 mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">Wer bist du?</h2>
        <Card className="divide-y divide-stone-100 overflow-hidden">
          {free.map((m) => (
            <button key={m.id} onClick={() => setPick(m.id)} className="flex w-full items-center gap-3 px-4 py-3">
              <Avatar p={m} size={30} />
              <span className="flex-1 text-left font-medium">{m.name}</span>
              <span className={`size-5 rounded-full border-2 ${pick === m.id ? "border-brand bg-brand" : "border-stone-300"}`} />
            </button>
          ))}
          <button onClick={() => setPick(null)} className="flex w-full items-center gap-3 px-4 py-3">
            <span className="flex size-[30px] items-center justify-center rounded-full bg-stone-200 text-stone-500">+</span>
            <span className="flex-1 text-left font-medium">{free.length ? "Jemand anderes" : "Neu dazukommen"}</span>
            <span className={`size-5 rounded-full border-2 ${pick === null ? "border-brand bg-brand" : "border-stone-300"}`} />
          </button>
        </Card>
        {pick === null && !user && <Field className="mt-3" value={name} onChange={setName} placeholder="Dein Name" />}

        <Button className="mt-6 w-full" loading={busy} disabled={!user && !finalName} onClick={join}>
          {user ? `Als ${chosen?.name ?? user.name} beitreten` : `Als ${finalName || "…"} beitreten`}
        </Button>
        {!user && (
          <p className="mt-3 px-2 text-center text-[13px] text-stone-500">
            Du hast schon ein Konto? <button className="font-semibold text-brand" onClick={async () => { try { await loginWithPasskey(); await qc.resetQueries(); } catch (e) { toast((e as Error).message); } }}>Erst anmelden</button>
          </p>
        )}
      </div>
    </Page>
  );
}

export function LoginLinkScreen() {
  const { token } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["login-link", token], queryFn: () => api<{ name: string }>(`/api/auth/login-link/${token}`), retry: false });
  const [busy, setBusy] = useState(false);
  if (info.isPending) return <Page><Spinner className="pt-40" /></Page>;
  if (info.isError) return <Page><Empty emoji="⌛️" title="Link abgelaufen" text="Erzeuge auf einem angemeldeten Gerät einen neuen Login-Link." /></Page>;
  return (
    <Page aurora={["#c7d2fe", "#99f6e4", "#fde68a"]}>
      <div className="flex min-h-full flex-col justify-center px-6 py-16">
        <Logo />
        <h1 className="mt-6 text-center text-[28px] font-bold tracking-tight">Hallo {info.data.name}</h1>
        <p className="mt-2 text-center text-stone-500">Lege auf diesem Gerät einen Passkey an, dann bist du hier angemeldet.</p>
        <Button
          className="mt-8 w-full"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await registerPasskey({ login_link: token });
              await qc.resetQueries();
              navigate("/", { replace: true });
            } catch (e) {
              toast((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <KeyRound size={18} /> Passkey anlegen
        </Button>
      </div>
    </Page>
  );
}
