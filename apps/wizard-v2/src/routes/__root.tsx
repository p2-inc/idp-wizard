import { createRootRoute, Outlet, retainSearchParams } from "@tanstack/react-router";
import { z } from "zod";
import { TanStackRouterDevtools } from "@tanstack/router-devtools";
import { OidcInitializationGate } from "../oidc";
import { getSetupSession } from "@/lib/setup-link";

export const Route = createRootRoute({
  validateSearch: z.object({ setup: z.literal("link").optional() }),
  search: { middlewares: [retainSearchParams(["setup"])] },
  component: () => getSetupSession() ? <Outlet /> : (
    <OidcInitializationGate>
      <Outlet />
      {import.meta.env.DEV && <TanStackRouterDevtools />}
    </OidcInitializationGate>
  ),
});
