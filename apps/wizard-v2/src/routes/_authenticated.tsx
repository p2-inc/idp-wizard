import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { allProviders, type Provider } from "@/data/providers";
import { useProviderLogo } from "@/hooks/useProviderLogo";
import { getSetupSession } from "@/lib/setup-link";
import { NativeDirectGuide } from "@/components/native-direct-setup-gate";
import { getRuntimeConfig } from "@/runtime-config";

function ProviderBadge({ provider }: { provider: Provider }) {
  const logo = useProviderLogo(provider.logo);
  return (
    <div className="flex items-center gap-2">
      <img
        src={logo}
        alt={provider.name}
        className="h-5 w-5 object-contain"
      />
      <span className="text-sm font-medium">{provider.name}</span>
    </div>
  );
}

const APP_SHELL_MAX_WIDTH = "max-w-[1440px]";

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const orgId = useRouterState({
    select: (s) => (s.location.search as { org_id?: string }).org_id,
  });
  const params = useRouterState({
    select: (s) => s.matches.at(-1)?.params as Record<string, string> | undefined,
  });

  const isHome = pathname === "/";
  const providerId = params?.providerId;
  const protocol = params?.protocol;
  const provider = providerId ? allProviders.find((p) => p.id === providerId) : null;
  const setup = getSetupSession();
  if (setup && orgId !== setup.organizationId) {
    return <p role="alert" className="p-6">This setup session is for {setup.organizationName} only.</p>;
  }

  // On wizard step pages the sidebar owns the back button and provider identity
  const showHeader = !isHome && !protocol;

  const layout = (
    <div className="flex h-screen flex-col">
      {showHeader && (
        <header className="border-border shrink-0 border-b">
          <div
            className={`mx-auto flex w-full items-center justify-between px-4 py-2 ${APP_SHELL_MAX_WIDTH}`}
          >
            <Link
              to="/"
              search={orgId ? { org_id: orgId } : {}}
              className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
              Providers
            </Link>

            {provider && <ProviderBadge provider={provider} />}
          </div>
        </header>
      )}
      <main className={`flex min-h-0 flex-1 ${protocol ? "overflow-hidden" : "overflow-auto"}`}>
        <div className={`mx-auto flex min-h-0 w-full flex-1 flex-col ${APP_SHELL_MAX_WIDTH}`}>
          <Outlet />
        </div>
      </main>
    </div>
  );
  if (provider && !setup && getRuntimeConfig().nativeOrganizations) {
    return <NativeDirectGuide orgId={orgId ?? null}>{layout}</NativeDirectGuide>;
  }
  return layout;
}
