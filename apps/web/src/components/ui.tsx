import { Check, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useScroll,
  useTransform,
  type MotionValue,
  type PanInfo,
} from "motion/react";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";

/* ------------------------------------------------------------------ */
/* Federn, wie sie sich auf iOS anfühlen                               */
/* ------------------------------------------------------------------ */

export const spring = {
  /** Seitenwechsel: schnell, ohne Nachschwingen (wie UINavigationController). */
  push: { type: "spring", bounce: 0, duration: 0.5 },
  /** Sheets: ein Hauch Federung. */
  sheet: { type: "spring", bounce: 0.12, duration: 0.5 },
  /** Kleine Dinge: Buttons, Pillen. */
  snappy: { type: "spring", bounce: 0.25, duration: 0.35 },
} as const;

/* ------------------------------------------------------------------ */
/* Seite mit Push/Pop-Übergang, Wischen vom Rand zurück, Scroll-Kontext */
/* ------------------------------------------------------------------ */

/** Richtung des aktuellen Seitenwechsels: 1 = Push, -1 = Pop. */
export const DirCtx = createContext(1);

const PageCtx = createContext<{ scrollY: MotionValue<number>; setReceded: (v: boolean) => void } | null>(null);
export const usePage = () => useContext(PageCtx)!;
export const useMaybePage = () => useContext(PageCtx);

const pageVariants = {
  enter: (dir: number) => (dir > 0 ? { x: "100%", zIndex: 2 } : { x: "-28%", zIndex: 1 }),
  center: { x: 0, zIndex: 1 },
  exit: (dir: number) => (dir > 0 ? { x: "-28%", zIndex: 1 } : { x: "100%", zIndex: 2 }),
};
const shadeVariants = {
  enter: (dir: number) => ({ opacity: dir > 0 ? 0 : 0.12 }),
  center: { opacity: 0 },
  exit: (dir: number) => ({ opacity: dir > 0 ? 0.12 : 0 }),
};

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function Page({
  children,
  back,
  aurora,
  bottom,
}: {
  children: ReactNode;
  back?: string;
  aurora?: [string, string, string];
  /** Schwebende Glas-Leiste unten. */
  bottom?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { scrollY } = useScroll({ container: scroller });
  const [receded, setReceded] = useState(false);
  const drag = useDragControls();
  const navigate = useNavigate();
  const dir = useContext(DirCtx);
  // Im Browser hat Safari schon eine eigene Zurück-Geste, nur als installierte App selbst nachbauen.
  const edgeSwipe = !!back && isStandalone();

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (back && (info.offset.x > window.innerWidth * 0.33 || info.velocity.x > 500)) navigate(back);
  };

  return (
    <PageCtx.Provider value={{ scrollY, setReceded }}>
      <motion.div
        // Schwarz nur, solange die Seite unter einem Sheet zurückweicht (wie iOS).
        className={`fixed inset-0 overflow-hidden transition-colors duration-300 ${receded ? "bg-black" : ""}`}
        custom={dir}
        variants={pageVariants}
        initial="enter"
        animate="center"
        exit="exit"
        transition={spring.push}
        drag={edgeSwipe ? "x" : false}
        dragControls={drag}
        dragListener={false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0, right: 1 }}
        dragMomentum={false}
        onDragEnd={onDragEnd}
        style={{ boxShadow: "-10px 0 30px rgb(0 0 0 / 0.12)" }}
      >
        <motion.div
          // Nur beim Zurückweichen beschneiden (für die runden Ecken), sonst darf der Farbverlauf
          // auf breiten Bildschirmen über die schmale Spalte hinauslaufen, ohne harte Kante.
          className={`aurora absolute inset-0 mx-auto max-w-md bg-paper ${receded ? "overflow-hidden" : ""}`}
          style={{ ["--a1" as string]: aurora?.[0], ["--a2" as string]: aurora?.[1], ["--a3" as string]: aurora?.[2] } as CSSProperties}
          animate={receded ? { scale: 0.92, borderRadius: 22, y: 10 } : { scale: 1, borderRadius: 0, y: 0 }}
          transition={spring.sheet}
        >
          <div ref={scroller} className="no-scrollbar absolute inset-0 overflow-x-hidden overflow-y-auto">
            {children}
          </div>
          {bottom && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center bg-gradient-to-t from-paper/90 via-paper/40 to-transparent pt-12 pb-[max(env(safe-area-inset-bottom),16px)]">
              <div className="pointer-events-auto mb-1">{bottom}</div>
            </div>
          )}
        </motion.div>
        {/* Abdunkeln der Seite, die gerade unter die neue rutscht */}
        <motion.div
          className="pointer-events-none absolute inset-0 bg-black"
          custom={dir}
          variants={shadeVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={spring.push}
        />
        {edgeSwipe && (
          <div className="absolute inset-y-0 left-0 z-50 w-5 touch-none" onPointerDown={(e) => drag.start(e)} />
        )}
      </motion.div>
    </PageCtx.Provider>
  );
}

/* ------------------------------------------------------------------ */
/* Navigationsleiste: wird beim Scrollen zu Glas, Titel blendet ein     */
/* ------------------------------------------------------------------ */

export function NavBar({ title, back, right }: { title?: string; back?: string; right?: ReactNode }) {
  const { scrollY } = usePage();
  const bg = useTransform(scrollY, [0, 40], ["rgba(246,244,239,0)", "rgba(246,244,239,0.72)"]);
  const line = useTransform(scrollY, [20, 60], [0, 1]);
  const glass = useTransform(scrollY, [0, 40], [0, 1]);
  const titleOpacity = useTransform(scrollY, [36, 64], [0, 1]);
  const titleY = useTransform(scrollY, [36, 64], [6, 0]);

  return (
    <header className="pt-safe sticky top-0 z-20">
      {/* Glas erst beim Scrollen einblenden: ein Unschärfe-Filter ganz oben würde sonst den
          Farbverlauf an der Unterkante der Leiste sichtbar abschneiden. */}
      <motion.div aria-hidden style={{ backgroundColor: bg, opacity: glass }} className="glass-bar pointer-events-none absolute inset-0" />
      <div className="relative flex h-11 items-center justify-between px-2">
        {back ? (
          <Link to={back} className="flex items-center text-brand active:opacity-40">
            <ChevronLeft size={28} strokeWidth={2.2} />
            <span className="-ml-1 text-[17px]">Zurück</span>
          </Link>
        ) : (
          <span />
        )}
        {title && (
          <motion.span
            style={{ opacity: titleOpacity, y: titleY }}
            className="absolute left-1/2 max-w-[60%] -translate-x-1/2 truncate text-[17px] font-semibold"
          >
            {title}
          </motion.span>
        )}
        <div className="flex items-center gap-1 pr-1">{right}</div>
      </div>
      <motion.div style={{ opacity: line }} className="relative h-px bg-black/10" />
    </header>
  );
}

/** Runder Glas-Knopf für die Navigationsleiste (wie in iOS 26). */
export function GlassIcon({ children, onClick, label }: { children: ReactNode; onClick?: () => void; label: string }) {
  return (
    <motion.button
      aria-label={label}
      onClick={onClick}
      whileTap={{ scale: 0.88 }}
      transition={spring.snappy}
      className="glass flex size-9 items-center justify-center rounded-full text-brand"
    >
      {children}
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* Bausteine                                                           */
/* ------------------------------------------------------------------ */

export type Person = { name: string; color: string; avatar?: string | null };

export function Avatar({ p, size = 32 }: { p: Person; size?: number }) {
  if (p?.avatar) {
    return (
      <img
        src={p.avatar}
        alt={p.name}
        className="inline-block shrink-0 rounded-full object-cover ring-2 ring-paper"
        style={{ width: size, height: size, background: p.color }}
      />
    );
  }
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-paper"
      style={{ background: p.color, width: size, height: size, fontSize: size * 0.42 }}
    >
      {(p.name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`rounded-2xl bg-white/90 shadow-[0_1px_2px_rgba(0,0,0,.04),0_4px_16px_rgba(0,0,0,.03)] ${className}`} style={style}>
      {children}
    </div>
  );
}

/** Elemente nacheinander hereinfedern lassen (nur beim ersten Erscheinen). */
export function Stagger({ i, children, className }: { i: number; children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.snappy, delay: 0.04 * i }}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* Toast „Noch ohne Funktion“                                          */
/* ------------------------------------------------------------------ */

let pushToast: (msg: string) => void = () => {};
export const toast = (msg: string) => pushToast(msg);

export function Toaster() {
  const [msg, setMsg] = useState<{ text: string; key: number } | null>(null);
  useEffect(() => {
    pushToast = (text) => setMsg({ text, key: Date.now() });
    return () => {
      pushToast = () => {};
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2000);
    return () => clearTimeout(t);
  }, [msg]);
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),12px)] z-[100] flex justify-center">
      <AnimatePresence>
        {msg && (
          <motion.div
            key={msg.key}
            initial={{ opacity: 0, y: -30, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            transition={spring.snappy}
            className="glass mt-1 rounded-full px-4 py-2.5 text-sm font-medium whitespace-nowrap"
          >
            {msg.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

/** Zahl, die beim Erscheinen von 0 hochzählt (wie in Wallet). */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const controls = animate(0, value, {
      duration: 0.9,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        if (ref.current) ref.current.textContent = format(v);
      },
    });
    return () => controls.stop();
  }, [value, format]);
  return <span ref={ref}>{format(0)}</span>;
}

/* ------------------------------------------------------------------ */
/* Sheet: federt von unten herein, am Griff wegwischbar                */
/* ------------------------------------------------------------------ */

export function Sheet({
  title,
  onClose,
  onSave,
  saveDisabled,
  saving,
  children,
}: {
  title: string;
  onClose: () => void;
  onSave?: () => void;
  saveDisabled?: boolean;
  saving?: boolean;
  children: ReactNode;
}) {
  const drag = useDragControls();
  const page = useMaybePage();
  useEffect(() => {
    page?.setReceded(true);
    return () => page?.setReceded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 140 || info.velocity.y > 600) onClose();
  };
  return createPortal(
    <div className="fixed inset-0 z-50">
      <motion.div className="absolute inset-0 bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div
        className="absolute inset-x-0 bottom-0 mx-auto flex max-w-md flex-col rounded-t-[28px] bg-paper shadow-2xl"
        style={{ top: "max(env(safe-area-inset-top), 24px)", marginTop: 12 }}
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
        <div className="touch-none" onPointerDown={(e) => drag.start(e)}>
          <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-stone-300" />
          <div className="flex items-center justify-between px-4 py-2">
            <motion.button whileTap={{ scale: 0.85 }} onClick={onClose} aria-label="Abbrechen" className="glass rounded-full p-2 text-stone-600">
              <X size={18} />
            </motion.button>
            <span className="font-semibold">{title}</span>
            {onSave ? (
              <motion.button
                whileTap={{ scale: 0.85 }}
                animate={{ scale: saveDisabled ? 0.9 : 1, opacity: saveDisabled ? 0.4 : 1 }}
                transition={spring.snappy}
                onClick={() => !saveDisabled && !saving && onSave()}
                aria-label="Speichern"
                className="glass-tint rounded-full p-2 text-white"
              >
                {saving ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} strokeWidth={2.6} />}
              </motion.button>
            ) : (
              <span className="w-9" />
            )}
          </div>
        </div>
        <div className="no-scrollbar flex-1 overflow-y-auto pb-[max(env(safe-area-inset-bottom),24px)]">{children}</div>
      </motion.div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Kleine Bausteine für Formulare und Listen                           */
/* ------------------------------------------------------------------ */

export function Section({ title, children, className = "", action }: { title?: string; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={`mt-6 ${className}`}>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold tracking-wide text-stone-500 uppercase">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Row({
  icon,
  tint,
  label,
  hint,
  onClick,
  danger,
  chevron = true,
  children,
}: {
  icon?: ReactNode;
  tint?: string;
  label: ReactNode;
  hint?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  chevron?: boolean;
  children?: ReactNode;
}) {
  const Comp = onClick ? motion.button : motion.div;
  return (
    <Comp
      onClick={onClick}
      whileTap={onClick ? { backgroundColor: "rgb(245 245 244)" } : undefined}
      className="flex w-full items-center gap-3 px-4 py-3 text-left"
    >
      {icon && (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: tint ?? "#64748b" }}>
          {icon}
        </span>
      )}
      <span className={`min-w-0 flex-1 truncate ${danger ? "text-minus" : ""}`}>{label}</span>
      {hint && <span className="shrink-0 text-sm text-stone-400">{hint}</span>}
      {children}
      {onClick && chevron && <ChevronRight size={18} className="shrink-0 text-stone-300" />}
    </Comp>
  );
}

export function Field({
  value,
  onChange,
  placeholder,
  type = "text",
  inputMode,
  className = "",
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  inputMode?: "decimal" | "text" | "numeric";
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <input
      value={value}
      type={type}
      inputMode={inputMode}
      autoFocus={autoFocus}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full rounded-xl bg-white px-4 py-3 text-[17px] outline-none placeholder:text-stone-400 ${className}`}
    />
  );
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  loading,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "glass" | "danger" | "soft";
  disabled?: boolean;
  loading?: boolean;
  className?: string;
}) {
  const styles = {
    primary: "glass-tint text-white",
    glass: "glass text-brand",
    danger: "bg-minus/10 text-minus",
    soft: "bg-brand-soft text-brand",
  }[variant];
  return (
    <motion.button
      whileTap={{ scale: 0.95 }}
      transition={spring.snappy}
      disabled={disabled || loading}
      onClick={onClick}
      className={`flex items-center justify-center gap-2 rounded-full px-5 py-3 font-semibold disabled:opacity-40 ${styles} ${className}`}
    >
      {loading && <Loader2 size={18} className="animate-spin" />}
      {children}
    </motion.button>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <div className={`flex justify-center py-10 text-stone-400 ${className}`}>
      <Loader2 className="animate-spin" />
    </div>
  );
}

export function Empty({ emoji, title, text, children }: { emoji: string; title: string; text?: string; children?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center px-6 py-12 text-center">
      <div className="text-5xl">{emoji}</div>
      <div className="mt-3 text-lg font-semibold">{title}</div>
      {text && <p className="mt-1 text-sm text-stone-500">{text}</p>}
      {children && <div className="mt-4">{children}</div>}
    </motion.div>
  );
}

/** Auswahl als Pillen (wie Segment-Control, aber mehrzeilig möglich). */
export function Pills<T extends string>({
  value,
  options,
  onChange,
  id,
}: {
  value: T;
  options: { id: T; label: ReactNode }[];
  onChange: (v: T) => void;
  id: string;
}) {
  return (
    <div className="glass flex rounded-full p-1 text-sm font-semibold">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)} className="relative flex-1 rounded-full px-2 py-1.5">
          {value === o.id && (
            <motion.span layoutId={`pill-${id}`} transition={spring.snappy} className="absolute inset-0 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,.12)]" />
          )}
          <span className={`relative whitespace-nowrap transition-colors ${value === o.id ? "text-ink" : "text-stone-500"}`}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
      className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors ${on ? "bg-plus" : "bg-stone-300"}`}
    >
      <motion.span
        layout
        transition={spring.snappy}
        className="absolute top-[2px] size-[27px] rounded-full bg-white shadow"
        style={{ left: on ? 22 : 2 }}
      />
    </button>
  );
}
