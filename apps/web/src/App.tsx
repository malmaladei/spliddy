import { AnimatePresence } from "motion/react";
import { useRef } from "react";
import { Route, Routes, useLocation } from "react-router";
import { DirCtx, Spinner, Toaster } from "./components/ui";
import { useAuth } from "./queries";
import { JoinScreen, LoginLinkScreen, Welcome } from "./screens/Auth";
import EntryDetail from "./screens/EntryDetail";
import Group from "./screens/Group";
import GroupSettings, { ActivityScreen, RecurringScreen, TrashScreen } from "./screens/GroupSettings";
import Groups from "./screens/Groups";
import { QuickStart, StartShare } from "./screens/Onboarding";
import Settings, { DevicesScreen, ImportScreen, McpScreen } from "./screens/Settings";

/** Sheets (…/neu, …/bearbeiten) sind keine eigenen Seiten, sondern liegen über der Seite darunter. */
const pageKey = (path: string) => path.replace(/\/(neu|bearbeiten)$/, "") || "/";
const depth = (key: string) => (key === "/" ? 0 : key.split("/").filter(Boolean).length);

export default function App() {
  const location = useLocation();
  const key = pageKey(location.pathname);
  const auth = useAuth();

  // Richtung merken: tiefer = Push von rechts, flacher = Pop nach rechts.
  const last = useRef({ key, depth: depth(key), dir: 1 });
  if (last.current.key !== key) {
    const d = depth(key);
    last.current = { key, depth: d, dir: d >= last.current.depth ? 1 : -1 };
  }

  const open = location.pathname.startsWith("/join/") || location.pathname.startsWith("/login/");
  if (!open && !auth.data) return auth.isError ? <Welcome /> : <Spinner className="pt-40" />;
  if (!open && !auth.data?.user) return <>{auth.data?.open_signup ? <QuickStart /> : <Welcome />}<Toaster /></>;

  return (
    <>
      <DirCtx.Provider value={last.current.dir}>
        <AnimatePresence initial={false} custom={last.current.dir}>
          <Routes location={location} key={key}>
            <Route path="/" element={<Groups />} />
            <Route path="/g/:id" element={<Group />} />
            <Route path="/g/:id/neu" element={<Group />} />
            <Route path="/g/:id/e/:eid" element={<EntryDetail />} />
            <Route path="/g/:id/e/:eid/bearbeiten" element={<EntryDetail />} />
            <Route path="/g/:id/einstellungen" element={<GroupSettings />} />
            <Route path="/g/:id/einstellungen/papierkorb" element={<TrashScreen />} />
            <Route path="/g/:id/einstellungen/verlauf" element={<ActivityScreen />} />
            <Route path="/g/:id/einstellungen/wiederkehrend" element={<RecurringScreen />} />
            <Route path="/einstellungen" element={<Settings />} />
            <Route path="/einstellungen/import" element={<ImportScreen />} />
            <Route path="/einstellungen/mcp" element={<McpScreen />} />
            <Route path="/einstellungen/geraete" element={<DevicesScreen />} />
            <Route path="/start/:id/:eid" element={<StartShare />} />
            <Route path="/join/:code" element={<JoinScreen />} />
            <Route path="/login/:token" element={<LoginLinkScreen />} />
            <Route path="*" element={<Groups />} />
          </Routes>
        </AnimatePresence>
      </DirCtx.Provider>
      <Toaster />
    </>
  );
}
