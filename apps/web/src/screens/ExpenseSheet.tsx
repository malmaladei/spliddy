import { Check, X } from "lucide-react";
import { motion, useDragControls, useMotionValue, useTransform, type PanInfo } from "motion/react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Avatar, spring, toast } from "../components/ui";
import { ME, eur, type Group } from "../mock";

const EMOJIS = ["🛒", "🍕", "☕️", "🏠", "💡", "🚗", "🎬", "🎁", "✈️", "💊"];

/** iOS-Sheet: federt von unten herein, lässt sich am Griff nach unten wegwischen. */
export default function ExpenseSheet({ g, onClose }: { g: Group; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("🛒");
  const [payer, setPayer] = useState(ME);
  const [split, setSplit] = useState<string[]>(() => g.members.map((m) => m.id));
  const drag = useDragControls();
  const y = useMotionValue(0);
  // Hintergrund wird heller, je weiter das Sheet nach unten gezogen wird.
  const backdrop = useTransform(y, [0, 400], [1, 0]);

  const value = parseFloat(amount.replace(",", ".")) || 0;
  const per = split.length ? value / split.length : 0;

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 140 || info.velocity.y > 600) onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-50">
      <motion.div className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <motion.div className="absolute inset-0 bg-black/35" style={{ opacity: backdrop }} onClick={onClose} />
      </motion.div>
      <motion.div
        className="absolute inset-x-0 bottom-0 mx-auto flex max-w-md flex-col rounded-t-[28px] bg-paper shadow-2xl"
        style={{ y, top: "max(env(safe-area-inset-top), 24px)", marginTop: 12 }}
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={spring.sheet}
        drag="y"
        dragControls={drag}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.05, bottom: 1 }}
        onDragEnd={onDragEnd}
      >
        {/* Griff + Kopfzeile: hier anfassen zum Wegwischen */}
        <div className="touch-none" onPointerDown={(e) => drag.start(e)}>
          <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-stone-300" />
          <div className="flex items-center justify-between px-4 py-2">
            <motion.button
              whileTap={{ scale: 0.85 }}
              onClick={onClose}
              aria-label="Abbrechen"
              className="glass rounded-full p-2 text-stone-600"
            >
              <X size={18} />
            </motion.button>
            <span className="font-semibold">Neue Ausgabe</span>
            <motion.button
              whileTap={{ scale: 0.85 }}
              animate={{ scale: value ? 1 : 0.9, opacity: value ? 1 : 0.4 }}
              transition={spring.snappy}
              onClick={() => value && toast("Speichern kommt mit der API")}
              aria-label="Speichern"
              className="glass-tint rounded-full p-2 text-white"
            >
              <Check size={18} strokeWidth={2.6} />
            </motion.button>
          </div>
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto pb-[max(env(safe-area-inset-bottom),24px)]">
          <div className="px-5 pt-4 text-center">
            <div className="flex items-baseline justify-center gap-1">
              <input
                inputMode="decimal"
                placeholder="0,00"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9,.]/g, ""))}
                style={{ width: `${Math.max(amount.length, 4) + 0.5}ch` }}
                className="tabular bg-transparent text-center text-5xl font-bold outline-none placeholder:text-stone-300"
              />
              <span className="text-3xl font-bold text-stone-400">€</span>
            </div>
            <input
              placeholder="Wofür?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-3 w-full rounded-xl bg-white px-4 py-3 text-center text-[17px] outline-none"
            />
            <div className="no-scrollbar -mx-5 mt-3 flex gap-1.5 overflow-x-auto px-5 py-1">
              {EMOJIS.map((em) => (
                <motion.button
                  key={em}
                  whileTap={{ scale: 0.8 }}
                  animate={{ scale: emoji === em ? 1.1 : 1 }}
                  transition={spring.snappy}
                  onClick={() => setEmoji(em)}
                  className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-xl ${emoji === em ? "bg-brand-soft ring-2 ring-brand" : "bg-white"}`}
                >
                  {em}
                </motion.button>
              ))}
            </div>
          </div>

          <Section title="Bezahlt von">
            <div className="flex flex-wrap gap-2">
              {g.members.map((m) => (
                <motion.button
                  key={m.id}
                  whileTap={{ scale: 0.92 }}
                  onClick={() => setPayer(m.id)}
                  className="relative flex items-center gap-2 rounded-full bg-white py-1 pr-3.5 pl-1 text-sm font-medium"
                >
                  {payer === m.id && (
                    <motion.span layoutId="payer-pill" transition={spring.snappy} className="absolute inset-0 rounded-full bg-ink" />
                  )}
                  <span className="relative">
                    <Avatar p={m} size={26} />
                  </span>
                  <span className={`relative ${payer === m.id ? "text-white" : ""}`}>{m.name}</span>
                </motion.button>
              ))}
            </div>
          </Section>

          <Section title="Aufgeteilt auf">
            <div className="divide-y divide-stone-100 rounded-2xl bg-white">
              {g.members.map((m) => {
                const on = split.includes(m.id);
                return (
                  <button
                    key={m.id}
                    onClick={() => setSplit(on ? split.filter((x) => x !== m.id) : [...split, m.id])}
                    className="flex w-full items-center gap-3 px-4 py-2.5"
                  >
                    <Avatar p={m} size={30} />
                    <span className="flex-1 text-left font-medium">{m.name}</span>
                    <span className="tabular text-sm text-stone-500">{on ? eur(per) : "–"}</span>
                    <motion.span
                      animate={{ scale: on ? 1 : 0.85, backgroundColor: on ? "#0f766e" : "rgba(0,0,0,0)" }}
                      transition={spring.snappy}
                      className={`flex size-6 items-center justify-center rounded-full text-white ${on ? "" : "border-2 border-stone-300"}`}
                    >
                      {on && (
                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.snappy}>
                          <Check size={14} strokeWidth={3} />
                        </motion.span>
                      )}
                    </motion.span>
                  </button>
                );
              })}
            </div>
          </Section>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 px-5">
      <h2 className="mb-2 px-1 text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{title}</h2>
      {children}
    </section>
  );
}
