import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { ThemeProvider } from "./components/theme-provider";
import { OperatorSignIn } from "./components/operator-sign-in";
import { initOidc } from "./oidc";
import { getBasepath, loadRuntimeConfig } from "./runtime-config";
import { getSetupSession, initializeSetupSession, takeSetupTicket } from "./lib/setup-link";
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
    await initializeSetupSession(config, ticket);
    const signIn = !getSetupSession() && config.nativeOrganizations &&
      window.location.pathname.replace(/\/$/, "") === config.basepath.replace(/\/$/, "") + "/start";
    if (!getSetupSession() && !signIn) await initOidc(config);
    return signIn;
  })
  .then((signIn) => {
    createRoot(rootElement).render(
      <StrictMode>
        <ThemeProvider defaultTheme="system" storageKey="wizard-theme">
          {signIn ? <OperatorSignIn /> : <RouterProvider router={router} />}
        </ThemeProvider>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    console.error("Wizard startup failed", error);
    renderFatal(error instanceof Error ? error.message : String(error));
  });
