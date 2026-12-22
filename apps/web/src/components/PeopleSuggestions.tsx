import { Plus } from "lucide-react";
import { motion } from "motion/react";
import type { KnownPerson } from "../api";
import { Avatar, spring } from "./ui";

/** Bekannte Personen aus gemeinsamen Gruppen zum Antippen. */
export function PeopleSuggestions({ people, onPick, className = "" }: { people: KnownPerson[]; onPick: (p: KnownPerson) => void; className?: string }) {
  if (people.length === 0) return null;
  return (
    <div className={`no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 py-1 ${className}`}>
      {people.map((p) => (
        <motion.button
          key={p.user_id ?? p.name}
          whileTap={{ scale: 0.94 }}
          transition={spring.snappy}
          onClick={() => onPick(p)}
          aria-label={`${p.name} hinzufügen`}
          className="flex shrink-0 items-center gap-2 rounded-full bg-white py-1.5 pr-3 pl-1.5 text-[15px] font-semibold shadow-sm"
        >
          <Avatar p={p} size={28} />
          {p.name}
          <Plus size={16} strokeWidth={2.6} className="text-brand" />
        </motion.button>
      ))}
    </div>
  );
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
