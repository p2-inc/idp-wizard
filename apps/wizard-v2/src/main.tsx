import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { ThemeProvider } from "./components/theme-provider";
import { OperatorSignIn } from "./components/operator-sign-in";
import { initOidc } from "./oidc";
import { getBasepath, loadRuntimeConfig } from "./runtime-config";
import { initializeSetupSession, takeSetupTicket } from "./lib/setup-link";
import "./index.css";

// The SPI serves the app under /realms/{realm}/wizard/, so client-side routing has to
// be told where the app root is. Derived synchronously from <base href> to keep the
// router at module scope (TanStack's module augmentation needs `typeof router`).
const ticket = takeSetupTicket();
const router = createRouter({ routeTree, basepath: getBasepath() });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById("root")!;

function renderFatal(message: string) {
  const setup = new URLSearchParams(window.location.search).get("setup");
  createRoot(rootElement).render(
    <div style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>
        {setup === "link" || setup === "pending" ? "Couldn’t open SSO setup" : "Wizard failed to start"}
      </h1>
      <p style={{ color: "#666" }}>{message}</p>
    </div>,
  );
}

// Configuration is resolved from the server before anything renders. Failing loudly
// here is deliberate: the previous build-time-env approach failed silently and left
// the wizard running against defaults with no indication anything was wrong.
loadRuntimeConfig()
  .then(async (config) => {
    const setup = await initializeSetupSession(config, ticket);
    if (!setup) {
      const path = window.location.pathname.replace(/\/$/, "");
      if (config.nativeOrganizations && path === config.basepath.replace(/\/$/, "") + "/start") {
        return <OperatorSignIn />;
      }
      await initOidc(config);
    }
    return <RouterProvider router={router} />;
  })
  .then((app) => {
    createRoot(rootElement).render(
      <StrictMode>
        <ThemeProvider defaultTheme="system" storageKey="wizard-theme">
          {app}
        </ThemeProvider>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    console.error("Wizard startup failed", error);
    renderFatal(error instanceof Error ? error.message : String(error));
  });
