import { Bot, ChevronRight, Download, Moon, User } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Card, NavBar, Page, Stagger, toast } from "../components/ui";

export default function Settings() {
  return (
    <Page back="/" aurora={["#c7d2fe", "#99f6e4", "#fde68a"]}>
      <NavBar back="/" title="Einstellungen" />
      <div className="relative space-y-6 px-5 pb-16">
        <h1 className="text-[34px] leading-tight font-bold tracking-tight">Einstellungen</h1>
        <Stagger i={0}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<User size={18} />} tint="#0f766e" label="Profil" />
            <Row icon={<Moon size={18} />} tint="#6366f1" label="Darstellung" />
          </Card>
        </Stagger>
        <Stagger i={1}>
          <Card className="divide-y divide-stone-100 overflow-hidden">
            <Row icon={<Bot size={18} />} tint="#f59e0b" label="MCP-Zugang" hint="bald" />
            <Row icon={<Download size={18} />} tint="#64748b" label="Splid-Daten importieren" hint="bald" />
          </Card>
        </Stagger>
        <p className="px-2 text-[13px] text-stone-500">
          Tipp: In Safari auf „Teilen“ und dann „Zum Home-Bildschirm“ tippen, dann startet spliddy wie eine App. Dort kannst du auch vom linken Rand nach rechts wischen, um zurückzugehen.
        </p>
      </div>
    </Page>
  );
}

function Row({ icon, tint, label, hint }: { icon: ReactNode; tint: string; label: string; hint?: string }) {
  return (
    <motion.button
      onClick={() => toast()}
      whileTap={{ backgroundColor: "rgb(245 245 244)" }}
      className="flex w-full items-center gap-3 px-4 py-3"
    >
      <span className="flex size-8 items-center justify-center rounded-lg text-white" style={{ background: tint }}>
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
      {hint && <span className="text-sm text-stone-400">{hint}</span>}
      <ChevronRight size={18} className="text-stone-300" />
    </motion.button>
  );
}
