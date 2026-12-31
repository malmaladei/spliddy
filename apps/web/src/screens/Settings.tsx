import { SecureBanner } from "./Onboarding";
import { useQuery } from "@tanstack/react-query";
import { Bell, Bot, Copy, Download, KeyRound, Link2, LogOut, Plus, Smartphone, Trash2, Upload, User } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, money, type Group } from "../api";
import { Avatar, Button, Card, Field, NavBar, Page, Row, Section, Sheet, Spinner, Stagger, Toggle, toast } from "../components/ui";
import { squareImage } from "../image";
import { forgetGroup } from "../lastGroup";
import { registerPasskey } from "../passkey";
import { currentSubscription, disablePush, enablePush, pushSupported } from "../push";
import { queryClient, useAuth } from "../queries";

const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export default function Settings() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [rename, setRename] = useState(false);
  const [push, setPush] = useState<boolean | null>(null);
  const user = auth.data?.user;

  useEffect(() => {
    currentSubscription().then((s) => setPush(!!s)).catch(() => setPush(false));
  }, []);

  const togglePush = async (on: boolean) => {
    try {
      if (on) {
        await enablePush();
        await api("/api/push/test", { method: "POST" });
      } else await disablePush();
      setPush(on);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <Page back="/" aurora={["#c7d2fe", "#99f6e4", "#fde68a"]}>
      <NavBar back="/" title="Einstellungen" />
      <div className="relative space-y-6 px-5 pb-16">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Einstellungen</h1>
        <SecureBanner />
        <Stagger i={0}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <ProfileRow />
            <Row icon={<User size={18} />} tint="#0f766e" label={user?.name ?? "Profil"} hint="Name ändern" onClick={() => setRename(true)} />
            <Row icon={<Smartphone size={18} />} tint="#0ea5e9" label="Passkeys und Geräte" onClick={() => navigate("/einstellungen/geraete")} />
            <Row icon={<Bell size={18} />} tint="#ef4444" label="Mitteilungen bei neuen Ausgaben" chevron={false}>
              {push === null ? null : <Toggle on={push} onChange={togglePush} />}
            </Row>
          </Card>
          {!pushSupported() && !isStandalone() && <p className="mt-2 px-2 text-[13px] text-stone-500">Mitteilungen gibt es auf dem iPhone nur in der installierten App (Teilen → Zum Home-Bildschirm).</p>}
        </Stagger>
        <Stagger i={1}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<Bot size={18} />} tint="#f59e0b" label="MCP-Zugang für KI-Agents" onClick={() => navigate("/einstellungen/mcp")} />
            <Row icon={<Download size={18} />} tint="#64748b" label="Splid-Daten importieren" onClick={() => navigate("/einstellungen/import")} />
          </Card>
        </Stagger>
        <Stagger i={2}>
          <Card className="overflow-hidden">
            <Row
              icon={<LogOut size={18} />}
              tint="#ef4444"
              danger
              label="Abmelden"
              onClick={async () => {
                await api("/api/auth/logout", { method: "POST" });
                forgetGroup();
                await queryClient.resetQueries();
                navigate("/");
              }}
            />
          </Card>
        </Stagger>
        {!isStandalone() && (
          <p className="px-2 text-[13px] text-stone-500">
            Tipp: In Safari auf „Teilen“ und dann „Zum Home-Bildschirm“ tippen, dann startet spliddy wie eine App, funktioniert offline und kann Mitteilungen schicken.
          </p>
        )}
      </div>
      <AnimatePresence>{rename && user && <RenameSheet key="rename" name={user.name} onClose={() => setRename(false)} />}</AnimatePresence>
    </Page>
  );
}

function ProfileRow() {
  const auth = useAuth();
  const user = auth.data?.user;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const upload = async (f: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", await squareImage(f), "avatar.jpg");
      await api("/api/auth/me/avatar", { method: "PUT", body: fd });
      await queryClient.invalidateQueries();
      toast("Foto gespeichert");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-4 px-4 py-4">
      <button onClick={() => fileRef.current?.click()} className="relative" aria-label="Foto ändern">
        <Avatar p={{ name: user.name, color: "#0f766e", avatar: user.avatar }} size={64} />
        {busy && <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/30"><Spinner className="!py-0 text-white" /></span>}
      </button>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[17px] font-semibold">{user.name}</div>
        <div className="flex gap-3 text-sm font-semibold text-brand">
          <button onClick={() => fileRef.current?.click()}>{user.avatar ? "Foto ändern" : "Foto hinzufügen"}</button>
          {user.avatar && (
            <button
              className="text-stone-400"
              onClick={async () => {
                await api("/api/auth/me/avatar", { method: "DELETE" });
                await queryClient.invalidateQueries();
              }}
            >
              Entfernen
            </button>
          )}
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
    </div>
  );
}

function RenameSheet({ name, onClose }: { name: string; onClose: () => void }) {
  const [value, setValue] = useState(name);
  return (
    <Sheet
      title="Name"
      onClose={onClose}
      saveDisabled={!value.trim()}
      onSave={async () => {
        await api("/api/auth/me", { method: "PATCH", json: { name: value.trim() } });
        queryClient.invalidateQueries({ queryKey: ["auth"] });
        onClose();
      }}
    >
      <div className="px-5 pt-3">
        <Field value={value} onChange={setValue} autoFocus />
        <p className="mt-2 px-2 text-[13px] text-stone-500">Dein Name in Gruppen änderst du in den Gruppeneinstellungen.</p>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */

type Passkey = { id: string; name: string; created_at: string; last_used_at: string | null };

export function DevicesScreen() {
  const keys = useQuery({ queryKey: ["passkeys"], queryFn: () => api<Passkey[]>("/api/auth/passkeys") });
  const [link, setLink] = useState<string | null>(null);
  const reload = () => queryClient.invalidateQueries({ queryKey: ["passkeys"] });
  return (
    <Page back="/einstellungen">
      <NavBar back="/einstellungen" title="Passkeys" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Passkeys</h1>
        <Section title="Deine Passkeys">
          {keys.isPending ? (
            <Spinner />
          ) : (
            <Card className="divide-y divide-stone-100 overflow-hidden">
              {keys.data?.map((k) => (
                <Row
                  key={k.id}
                  icon={<KeyRound size={17} />}
                  tint="#0f766e"
                  label={k.name}
                  hint={k.last_used_at ? `zuletzt ${new Date(k.last_used_at).toLocaleDateString("de-DE")}` : `seit ${new Date(k.created_at).toLocaleDateString("de-DE")}`}
                >
                  {(keys.data?.length ?? 0) > 1 && (
                    <button
                      aria-label="Löschen"
                      className="p-1 text-minus"
                      onClick={async () => {
                        if (!confirm(`Passkey „${k.name}“ löschen?`)) return;
                        await api(`/api/auth/passkeys/${k.id}`, { method: "DELETE" });
                        reload();
                      }}
                    >
                      <Trash2 size={17} />
                    </button>
                  )}
                </Row>
              ))}
            </Card>
          )}
          <p className="mt-2 px-2 text-[13px] text-stone-500">Passkeys im iCloud-Schlüsselbund sind automatisch auf all deinen Apple-Geräten verfügbar.</p>
        </Section>
        <Section title="Weiteres Gerät">
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row
              icon={<Plus size={17} />}
              tint="#0ea5e9"
              label="Passkey auf diesem Gerät hinzufügen"
              onClick={async () => {
                try {
                  await registerPasskey({});
                  reload();
                  toast("Passkey hinzugefügt");
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
            />
            <Row
              icon={<Link2 size={17} />}
              tint="#8b5cf6"
              label="Login-Link für ein anderes Gerät"
              onClick={async () => {
                const r = await api<{ token: string }>("/api/auth/login-link", { method: "POST" });
                setLink(`${location.origin}/login/${r.token}`);
              }}
            />
          </Card>
          {link && (
            <Card className="mt-3 p-4">
              <div className="text-sm text-stone-500">15 Minuten gültig, nur einmal verwendbar. Auf dem neuen Gerät öffnen:</div>
              <div className="mt-2 font-mono text-[13px] break-all">{link}</div>
              <Button variant="soft" className="mt-3 w-full" onClick={async () => { await navigator.clipboard.writeText(link); toast("Kopiert"); }}>
                <Copy size={16} /> Kopieren
              </Button>
            </Card>
          )}
        </Section>
      </div>
    </Page>
  );
}

/* ------------------------------------------------------------------ */

type Token = { id: string; name: string; created_at: string; last_used_at: string | null };

export function McpScreen() {
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => api<Token[]>("/api/auth/tokens") });
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const url = `${location.origin}/mcp`;
  const reload = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast("Kopiert");
  };
  return (
    <Page back="/einstellungen">
      <NavBar back="/einstellungen" title="KI-Agents" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">MCP für KI-Agents</h1>
        <p className="mt-2 text-[15px] text-stone-600">
          Über MCP (Model Context Protocol) können KI-Agents wie Claude, ChatGPT, Cursor oder eigene Agents Ausgaben eintragen, ändern und Fragen beantworten wie „Was haben wir im Dezember für Essen ausgegeben?“ oder „Wer schuldet wem wie viel?“. Am besten ein Token pro Agent anlegen, dann lässt es sich einzeln widerrufen.
        </p>
        <Section title="Neues Token">
          <div className="flex gap-2">
            <Field value={name} onChange={setName} placeholder="Name des Agents, z. B. Claude Desktop" />
            <Button
              disabled={!name.trim()}
              onClick={async () => {
                const r = await api<{ token: string }>("/api/auth/tokens", { method: "POST", json: { name: name.trim() } });
                setFresh(r.token);
                reload();
              }}
            >
              Erzeugen
            </Button>
          </div>
        </Section>
        {fresh && (
          <Card className="mt-3 space-y-3 p-4">
            <div className="text-sm font-semibold text-minus">Nur jetzt sichtbar, gleich kopieren.</div>
            <div>
              <div className="text-[13px] text-stone-500">MCP-Server-URL mit Token, für Clients ohne eigene Header (z. B. Connectors in Claude.ai oder ChatGPT)</div>
              <div className="mt-1 font-mono text-[12px] break-all">{`${url}/${fresh}`}</div>
              <Button variant="soft" className="mt-2 w-full" onClick={() => copy(`${url}/${fresh}`)}>
                <Copy size={16} /> URL mit Token kopieren
              </Button>
            </div>
            <div>
              <div className="text-[13px] text-stone-500">Oder mit Header (Streamable HTTP), etwa in Cursor, Claude Code oder eigenen Agents:</div>
              <div className="mt-1 rounded-lg bg-stone-100 p-2 font-mono text-[11px] break-all whitespace-pre-wrap">{`URL: ${url}\nAuthorization: Bearer ${fresh}`}</div>
              <Button variant="soft" className="mt-2 w-full" onClick={() => copy(fresh)}>
                <Copy size={16} /> Nur Token kopieren
              </Button>
              <div className="mt-2 text-[12px] text-stone-500">
                Beispiel mcp.json:{" "}
                <span className="font-mono break-all">{`{"mcpServers": {"spliddy": {"url": "${url}", "headers": {"Authorization": "Bearer ${fresh}"}}}}`}</span>
              </div>
            </div>
          </Card>
        )}
        <Section title="Aktive Tokens">
          {tokens.isPending ? (
            <Spinner />
          ) : !tokens.data?.length ? (
            <Card className="p-4 text-center text-stone-500">Noch keine</Card>
          ) : (
            <Card className="divide-y divide-stone-100 overflow-hidden">
              {tokens.data.map((t) => (
                <Row key={t.id} icon={<Bot size={17} />} tint="#f59e0b" label={t.name} hint={t.last_used_at ? `zuletzt ${new Date(t.last_used_at).toLocaleDateString("de-DE")}` : "unbenutzt"}>
                  <button
                    aria-label="Widerrufen"
                    className="p-1 text-minus"
                    onClick={async () => {
                      if (!confirm(`Token „${t.name}“ widerrufen?`)) return;
                      await api(`/api/auth/tokens/${t.id}`, { method: "DELETE" });
                      reload();
                    }}
                  >
                    <Trash2 size={17} />
                  </button>
                </Row>
              ))}
            </Card>
          )}
        </Section>
      </div>
    </Page>
  );
}

/* ------------------------------------------------------------------ */

type Preview = {
  name: string;
  members: string[];
  currency: string;
  currencies: { symbol: string; code: string; rate: string }[];
  entries: number;
  first_date: string;
  last_date: string;
  expected_balances: Record<string, string>;
};

export function ImportScreen() {
  const navigate = useNavigate();
  const auth = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [me, setMe] = useState<string>("");
  const [busy, setBusy] = useState<"" | "preview" | "import">("");

  const pick = async (f: File) => {
    setFile(f);
    setPreview(null);
    setBusy("preview");
    try {
      const fd = new FormData();
      fd.append("file", f);
      const p = await api<Preview>("/api/import/splid/preview", { method: "POST", body: fd });
      setPreview(p);
      const name = auth.data?.user?.name.toLowerCase();
      setMe(p.members.find((m) => m.toLowerCase() === name) ?? "");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const run = async () => {
    if (!file) return;
    setBusy("import");
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (me) fd.append("me", me);
      const r = await api<{ group: Group; imported: number }>("/api/import/splid", { method: "POST", body: fd });
      queryClient.invalidateQueries({ queryKey: ["groups"] });
      toast(`${r.imported} Einträge importiert`);
      navigate(`/g/${r.group.id}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Page back="/einstellungen">
      <NavBar back="/einstellungen" title="Import" />
      <div className="relative px-5 pb-20">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Aus Splid importieren</h1>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-[15px] text-stone-600">
          <li>In Splid die Gruppe öffnen</li>
          <li>Oben rechts auf „…“ → „Exportieren“ → „Zusammenfassung (PDF)“</li>
          <li>Die PDF hier auswählen</li>
        </ol>
        <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
        <Button className="mt-5 w-full" loading={busy === "preview"} onClick={() => fileRef.current?.click()}>
          <Upload size={18} /> {file ? "Andere PDF wählen" : "PDF auswählen"}
        </Button>
        {busy === "preview" && <p className="mt-2 text-center text-[13px] text-stone-500">Lese die PDF, das dauert bei vielen Einträgen ein paar Sekunden…</p>}

        {preview && (
          <>
            <Section title="Gefunden">
              <Card className="divide-y divide-stone-100">
                <Row label="Gruppe" hint={preview.name} />
                <Row label="Einträge" hint={preview.entries.toLocaleString("de-DE")} />
                <Row label="Zeitraum" hint={`${new Date(preview.first_date).toLocaleDateString("de-DE")} – ${new Date(preview.last_date).toLocaleDateString("de-DE")}`} />
                <Row label="Währungen" hint={[preview.currency, ...preview.currencies.map((c) => c.code)].join(", ")} />
                {Object.entries(preview.expected_balances).map(([m, v]) => (
                  <Row key={m} label={`Saldo ${m}`} hint={money(v, preview.currency)} />
                ))}
              </Card>
            </Section>
            <Section title="Wer bist du davon?">
              <Card className="divide-y divide-stone-100 overflow-hidden">
                {preview.members.map((m, i) => (
                  <button key={m} onClick={() => setMe(m)} className="flex w-full items-center gap-3 px-4 py-3">
                    <Avatar p={{ name: m, color: ["#0f766e", "#f59e0b", "#8b5cf6", "#ec4899"][i % 4] }} size={30} />
                    <span className="flex-1 text-left font-medium">{m}</span>
                    <span className={`size-5 rounded-full border-2 ${me === m ? "border-brand bg-brand" : "border-stone-300"}`} />
                  </button>
                ))}
              </Card>
            </Section>
            <Button className="mt-6 w-full" disabled={!me} loading={busy === "import"} onClick={run}>
              Als neue Gruppe importieren
            </Button>
            <p className="mt-2 px-2 text-center text-[13px] text-stone-500">Die anderen Personen können sich danach per Einladungslink mit ihrem Namen verbinden.</p>
          </>
        )}
      </div>
    </Page>
  );
}
