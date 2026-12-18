import { ChevronLeft } from "lucide-react";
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
import type { Person } from "../mock";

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
          className="aurora absolute inset-0 mx-auto max-w-md overflow-hidden bg-paper"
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
  const titleOpacity = useTransform(scrollY, [36, 64], [0, 1]);
  const titleY = useTransform(scrollY, [36, 64], [6, 0]);

  return (
    <motion.header style={{ backgroundColor: bg }} className="glass-bar pt-safe sticky top-0 z-20">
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
      <motion.div style={{ opacity: line }} className="h-px bg-black/10" />
    </motion.header>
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

export function Avatar({ p, size = 32 }: { p: Person; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-paper"
      style={{ background: p.color, width: size, height: size, fontSize: size * 0.42 }}
    >
      {p.name[0]}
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
export const toast = (msg = "Noch ohne Funktion, kommt bald") => pushToast(msg);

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
