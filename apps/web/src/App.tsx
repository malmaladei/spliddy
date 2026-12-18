import { AnimatePresence } from "motion/react";
import { useRef } from "react";
import { Route, Routes, useLocation } from "react-router";
import { DirCtx, Toaster } from "./components/ui";
import Group from "./screens/Group";
import Groups from "./screens/Groups";
import Settings from "./screens/Settings";

/** Seiten-Schlüssel: /g/:id/neu ist ein Sheet über /g/:id, keine eigene Seite. */
const pageKey = (path: string) => path.replace(/\/neu$/, "") || "/";
const depth = (key: string) => (key === "/" ? 0 : key.split("/").filter(Boolean).length > 0 ? 1 : 0);

export default function App() {
  const location = useLocation();
  const key = pageKey(location.pathname);

  // Richtung merken: tiefer = Push von rechts, flacher = Pop nach rechts.
  const last = useRef({ key, depth: depth(key), dir: 1 });
  if (last.current.key !== key) {
    const d = depth(key);
    last.current = { key, depth: d, dir: d >= last.current.depth ? 1 : -1 };
  }

  return (
    <>
      <DirCtx.Provider value={last.current.dir}>
      <AnimatePresence initial={false} custom={last.current.dir}>
        <Routes location={location} key={key}>
          <Route path="/" element={<Groups />} />
          <Route path="/g/:id/*" element={<Group />} />
          <Route path="/einstellungen" element={<Settings />} />
          <Route path="*" element={<Groups />} />
        </Routes>
      </AnimatePresence>
      </DirCtx.Provider>
      <Toaster />
    </>
  );
}
