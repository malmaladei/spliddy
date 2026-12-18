import { Bot, ChevronRight, Download, Moon, User } from "lucide-react";
import type { ReactNode } from "react";
import { Card, NavBar, Toaster, toast } from "../components/ui";

export default function Settings() {
  return (
    <div className="pb-safe min-h-full">
      <NavBar back="/" title="Einstellungen" />
      <div className="space-y-6 px-5 pt-4">
        <Card className="divide-y divide-stone-100">
          <Row icon={<User size={18} />} tint="#0f766e" label="Profil" />
          <Row icon={<Moon size={18} />} tint="#6366f1" label="Darstellung" />
        </Card>
        <Card className="divide-y divide-stone-100">
          <Row icon={<Bot size={18} />} tint="#f59e0b" label="MCP-Zugang" hint="bald" />
          <Row icon={<Download size={18} />} tint="#64748b" label="Splid-Daten importieren" hint="bald" />
        </Card>
        <p className="px-2 text-[13px] text-stone-500">
          Tipp: In Safari auf „Teilen“ und dann „Zum Home-Bildschirm“ tippen, dann startet spliddy wie eine App.
        </p>
      </div>
      <Toaster />
    </div>
  );
}

function Row({ icon, tint, label, hint }: { icon: ReactNode; tint: string; label: string; hint?: string }) {
  return (
    <button onClick={() => toast()} className="flex w-full items-center gap-3 px-4 py-3 active:bg-stone-50">
      <span className="flex size-8 items-center justify-center rounded-lg text-white" style={{ background: tint }}>
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
      {hint && <span className="text-sm text-stone-400">{hint}</span>}
      <ChevronRight size={18} className="text-stone-300" />
    </button>
  );
}
