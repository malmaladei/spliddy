import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./index.css";
import "./install";
import { openLastGroup } from "./lastGroup";
import { persister, queryClient } from "./queries";

registerSW({ immediate: true });
openLastGroup();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: 1000 * 60 * 60 * 24 * 7,
        buster: "1",
        dehydrateOptions: { shouldDehydrateMutation: (m) => m.state.isPaused || m.state.status === "pending" },
      }}
      onSuccess={() => {
        // Offline erfasste Änderungen nach dem Start nachsenden.
        queryClient.resumePausedMutations().then(() => queryClient.invalidateQueries());
      }}
    >
      <BrowserRouter>
        {/* Respektiert „Bewegung reduzieren“ in den iOS-Einstellungen. */}
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </BrowserRouter>
    </PersistQueryClientProvider>
  </StrictMode>,
);
