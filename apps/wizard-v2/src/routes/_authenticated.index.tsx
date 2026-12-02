import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import Fuse from "fuse.js";
import {
  Search,
  HelpCircle,
  Building2,
  ChevronDown,
  Check,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { useProviderLogo } from "@/hooks/useProviderLogo";
import { useAppLogo } from "@/hooks/useAppLogo";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  genericProviders,
  popularProviders,
  providers,
  type Protocol,
  type Provider,
} from "@/data/providers";
import { useProtocolFilter } from "@/hooks/useProtocolFilter";
import { useWizardConfig } from "@/hooks/useWizardConfig";
import { getRuntimeConfig } from "@/runtime-config";
import { useOrgDisplayNames } from "@/hooks/useOrgDisplayNames";
import { useOrgAccess, type OrgAccess } from "@/hooks/useOrgAccess";
import { useNativeOrganizations } from "@/hooks/useNativeOrganizations";
import { getSetupSession } from "@/lib/setup-link";
import {
  defaultOrgId,
  isEligible,
  type OrgOption,
  type RealmIdpAccess,
} from "@/lib/org-access";
import { NoIdpAccessNotice } from "@/components/org-access";
import { CreateSetupLink } from "@/components/create-setup-link";
import { NativeAdminGate, NativeDirectSetupGate } from "@/components/native-direct-setup-gate";

const searchSchema = z.object({
  org_id: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/")({
  validateSearch: searchSchema,
  component: ProviderSelectorPage,
});

// ---------------------------------------------------------------------------
// Org labels
// ---------------------------------------------------------------------------
/** Prefer the org's displayName, then its name, then its id. */
function orgLabel(org: OrgOption, displayNames: Record<string, string>): string {
  return displayNames[org.id] || org.name;
}

// ---------------------------------------------------------------------------
// Protocol badges
// ---------------------------------------------------------------------------
const protocolBadgeClass: Record<Protocol, string> = {
  saml: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  oidc: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  ldap: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  oauth:
    "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300",
  scim: "bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300",
  "saml-idp-initiated":
    "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  "oidc-idp-initiated":
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
};

/** Badge text; protocols without an entry show their id. */
const protocolBadgeLabel: Partial<Record<Protocol, string>> = {
  "saml-idp-initiated": "idp-initiated",
  "oidc-idp-initiated": "idp-initiated",
};

function ProtocolBadge({ protocol }: { protocol: Protocol }) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        protocolBadgeClass[protocol],
      )}
    >
      {protocolBadgeLabel[protocol] ?? protocol}
    </span>
  );
}

function ProviderRow({
  provider,
  onSelect,
  isLast,
}: {
  provider: Provider;
  onSelect: (p: Provider) => void;
  isLast: boolean;
}) {
  return (
    <button
      onClick={() => onSelect(provider)}
      className={cn(
        "flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-accent",
        !isLast && "border-border border-b",
      )}
    >
      <div className="flex flex-1 items-center gap-3">
        <img
          src={useProviderLogo(provider.logo)}
          alt={provider.name}
          className="h-12 w-12 shrink-0 object-contain"
          title={provider.name}
        />
        <span className="text-sm font-medium">{provider.name}</span>
      </div>
      <div className="flex gap-1">
        {provider.protocols.map((p) => (
          <ProtocolBadge key={p} protocol={p} />
        ))}
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Organization picker
// ---------------------------------------------------------------------------
function PickerOption({
  title,
  subtitle,
  selected,
  monoSubtitle,
  disabledReason,
  onSelect,
}: {
  title: string;
  subtitle: string;
  selected: boolean;
  /** Render the subtitle in monospace (for ids). */
  monoSubtitle?: boolean;
  /** When set, the option is shown but cannot be chosen, with this explanation. */
  disabledReason?: string;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      disabled={!!disabledReason}
      className={cn(
        "flex items-center justify-between rounded-md px-3 py-2.5 text-left text-sm transition-colors",
        disabledReason ? "cursor-not-allowed opacity-60" : "hover:bg-accent",
        selected && "bg-accent",
      )}
    >
      <div>
        <p className="font-medium">{title}</p>
        <p
          className={cn(
            "text-muted-foreground text-xs",
            monoSubtitle && "font-mono",
          )}
        >
          {subtitle}
        </p>
        {disabledReason && (
          <p className="text-muted-foreground mt-0.5 text-xs">
            {disabledReason}
          </p>
        )}
      </div>
      {selected && <Check className="h-4 w-4 text-primary" />}
    </button>
  );
}

function OrgPicker({
  orgId,
  orgs,
  displayNames,
  realmAccess,
  open,
  onOpenChange,
  onChange,
}: {
  orgId: string | null;
  orgs: OrgOption[];
  displayNames: Record<string, string>;
  realmAccess: RealmIdpAccess;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (id: string | null) => void;
}) {
  const globalDenied = realmAccess === "denied";
  const current = orgs.find((o) => o.id === orgId);
  const currentName = orgId
    ? current
      ? orgLabel(current, displayNames)
      : orgId
    : globalDenied
      ? "Select an organization"
      : "Global (realm-wide)";

  const choose = (id: string | null) => {
    onChange(id);
    onOpenChange(false);
  };

  return (
    <div className="w-full max-w-sm">
      <button
        onClick={() => onOpenChange(true)}
        className="border-border bg-card flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm shadow-sm transition-colors hover:bg-accent"
      >
        <div className="flex items-center gap-2 truncate">
          <Building2 className="text-muted-foreground h-4 w-4 shrink-0" />
          <span className="truncate font-medium">{currentName}</span>
        </div>
        <ChevronDown className="text-muted-foreground h-4 w-4 shrink-0" />
      </button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Select Organization</DialogTitle>
          </DialogHeader>
          <div className="flex max-h-[65dvh] flex-col gap-1 overflow-y-auto py-2">
            {/* Realm-wide option — uses the Keycloak Admin API */}
            <PickerOption
              title="Global"
              subtitle="Realm-wide configuration"
              selected={!orgId}
              disabledReason={
                globalDenied
                  ? "Requires the realm roles view-identity-providers and manage-identity-providers"
                  : undefined
              }
              onSelect={() => choose(null)}
            />

            {orgs.length > 0 && <div className="border-border my-1 border-t" />}

            {orgs.map((org) => (
              <PickerOption
                key={org.id}
                title={orgLabel(org, displayNames)}
                subtitle={org.id}
                monoSubtitle
                selected={orgId === org.id}
                disabledReason={
                  isEligible(org)
                    ? undefined
                    : `Missing organization role${org.missingRoles.length > 1 ? "s" : ""}: ${org.missingRoles.join(", ")}`
                }
                onSelect={() => choose(org.id)}
              />
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Instructions dialog
// ---------------------------------------------------------------------------
function InstructionsDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button className="flex items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground">
          <HelpCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Not sure where to start?</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Getting started</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            This wizard helps you connect an external identity provider to your
            Keycloak realm.
          </p>
          <ol className="list-decimal space-y-2 pl-4">
            <li>
              <span className="font-medium text-foreground">
                Select a provider
              </span>{" "}
              — choose the identity provider your organization uses, or pick a
              generic protocol if yours isn't listed.
            </li>
            <li>
              <span className="font-medium text-foreground">
                Choose a protocol
              </span>{" "}
              — if the provider supports multiple protocols (e.g. SAML and
              OIDC), you'll be asked which to configure.
            </li>
            <li>
              <span className="font-medium text-foreground">
                Follow the steps
              </span>{" "}
              — the wizard will guide you through the configuration on both
              sides: your identity provider and Keycloak.
            </li>
          </ol>
          <p>
            {getSetupSession()
              ? "You'll need access to configure SSO at your identity provider."
              : "You'll need admin access to both your identity provider and this Keycloak realm to complete the setup."}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
function ProviderSelectorPage() {
  const setup = getSetupSession();
  const { org_id } = Route.useSearch();
  if (setup) {
    const orgs = [{ id: setup.organizationId, name: setup.organizationName, missingRoles: [] }];
    return <ProviderSelector orgs={orgs} eligibleOrgs={orgs} realmAccess="denied" />;
  }
  const { nativeOrganizations, authRealm } = getRuntimeConfig();
  if (nativeOrganizations) {
    return (
      <NativeAdminGate whenDenied={authRealm === "master" && !org_id ? <Navigate to="/start" replace /> : undefined}>
        <NativeProviderSelector />
      </NativeAdminGate>
    );
  }
  return <PhaseTwoProviderSelector />;
}

function PhaseTwoProviderSelector() {
  const access = useOrgAccess();
  return <ProviderSelector {...access} />;
}

function NativeProviderSelector() {
  const { orgs, status } = useNativeOrganizations();
  return (
    <ProviderSelector
      orgs={orgs}
      eligibleOrgs={orgs}
      realmAccess="granted"
      orgListUnavailable={status === "unavailable"}
    />
  );
}

function ProviderSelector({
  orgs, eligibleOrgs, realmAccess, orgListUnavailable,
}: OrgAccess & { orgListUnavailable?: boolean }) {
  const setup = getSetupSession();
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const { config } = useWizardConfig();
  const { filterProviders } = useProtocolFilter();
  const { nativeOrganizations: native, authRealm } = getRuntimeConfig();
  const { org_id: orgId = null } = Route.useSearch();

  const [pickerOpen, setPickerOpen] = useState(false);

  const orgDisplayNames = useOrgDisplayNames(!native && orgs.length > 0);

  // Without realm identity-provider roles, Global (the Keycloak Admin API) can only end in
  // a 403, so it must not be the silent default: the user has to be in an organization.
  const globalDenied = realmAccess === "denied";
  const needsOrg = globalDenied && !orgId;

  const { src: logoSrc, fallback: fallbackLogo } = useAppLogo();

  // Drop protocols the realm has disabled (e.g. LDAP), and providers left with none.
  const visiblePopular = useMemo(
    () => filterProviders(popularProviders),
    [filterProviders],
  );
  const visibleProviders = useMemo(
    () => filterProviders(providers),
    [filterProviders],
  );
  const visibleGeneric = useMemo(
    () => filterProviders(genericProviders),
    [filterProviders],
  );

  const fuse = useMemo(
    () =>
      new Fuse([...visiblePopular, ...visibleProviders, ...visibleGeneric], {
        keys: ["name"],
        threshold: 0.4,
      }),
    [visiblePopular, visibleProviders, visibleGeneric],
  );

  const filteredProviders = query
    ? fuse.search(query).map((r) => r.item)
    : null;

  const handleSelect = (provider: Provider) => {
    // Without realm IdP roles, a wizard started without an org would hit the admin
    // API and fail — ask for the org first.
    if (needsOrg && eligibleOrgs.length > 0) {
      setPickerOpen(true);
      return;
    }
    const search = orgId ? { org_id: orgId } : {};
    if (provider.protocols.length === 1) {
      navigate({
        to: "/wizard/$providerId/$protocol",
        params: { providerId: provider.id, protocol: provider.protocols[0] },
        search,
      });
    } else {
      navigate({
        to: "/wizard/$providerId",
        params: { providerId: provider.id },
        search,
      });
    }
  };

  const handleOrgChange = (id: string | null) => {
    navigate({
      to: "/",
      search: id ? { org_id: id } : {},
      replace: true,
    });
  };

  // Default to the user's only eligible org when Global is not an option for them.
  const autoOrgId = needsOrg
    ? defaultOrgId(
        eligibleOrgs.map((o) => o.id),
        false,
      )
    : null;
  useEffect(() => {
    if (autoOrgId) navigate({ to: "/", search: { org_id: autoOrgId }, replace: true });
  }, [autoOrgId, navigate]);

  // The picker is useful when there is an org to switch to, or when the user can't
  // configure Global and should see which orgs exist and what they lack. It waits for
  // realm access so "Global" never flashes up first.
  const showPicker =
    !setup &&
    realmAccess !== "loading" &&
    (eligibleOrgs.length > 0 || (globalDenied && orgs.length > 0));

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <ThemeToggle className="fixed bottom-4 right-4 z-10" />
      {/* Branding */}
      <div className="flex flex-col items-center gap-3">
        <img
          src={logoSrc}
          alt={config.appName ?? "Phase Two"}
          className="h-14 object-contain"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).src = fallbackLogo;
          }}
        />
        {config.appName && (
          <p className="text-sm font-medium text-foreground">
            {config.appName}
          </p>
        )}
      </div>

      {native && !setup && authRealm === "master" && (
        <Link to="/start" className="text-primary text-sm underline">Choose a realm for SSO setup</Link>
      )}
      {showPicker && (
        <OrgPicker
          orgId={orgId}
          orgs={orgs}
          displayNames={orgDisplayNames}
          realmAccess={realmAccess}
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          onChange={handleOrgChange}
        />
      )}
      {native && showPicker && (
        <CreateSetupLink key={orgId} organization={orgs.find(org => org.id === orgId)} />
      )}
      {setup && <p className="font-medium">Set up SSO for {setup.organizationName}</p>}

      {globalDenied && eligibleOrgs.length === 0 && (
        <NoIdpAccessNotice className="w-full max-w-sm" />
      )}
      {orgListUnavailable && (
        <p role="status" className="text-muted-foreground w-full max-w-sm text-center text-xs">
          Could not load organizations. Reload to try again.
        </p>
      )}
      {needsOrg && eligibleOrgs.length > 1 && (
        <p className="text-muted-foreground w-full max-w-sm text-center text-xs">
          Select the organization to configure identity providers for.
        </p>
      )}

      {/* Provider search card */}
      <NativeDirectSetupGate orgId={orgId}>
      <div className="bg-card border-border w-full max-w-sm overflow-hidden rounded-xl border shadow-md">
        <div className="border-border border-b p-3">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              placeholder="Search providers..."
              value={query}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setQuery(e.target.value)
              }
              className="pl-9"
              autoFocus
            />
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto">
          {filteredProviders ? (
            filteredProviders.length === 0 ? (
              <p className="text-muted-foreground px-3 py-6 text-center text-sm">
                No providers found.
              </p>
            ) : (
              filteredProviders.map((provider, i) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  onSelect={handleSelect}
                  isLast={i === filteredProviders.length - 1}
                />
              ))
            )
          ) : (
            <>
              <div className="text-muted-foreground px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest">
                Popular
              </div>
              {visiblePopular.map((provider) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  onSelect={handleSelect}
                  isLast={false}
                />
              ))}

              <div className="border-border border-t" />
              <div className="text-muted-foreground px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest">
                Providers
              </div>
              {visibleProviders.map((provider) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  onSelect={handleSelect}
                  isLast={false}
                />
              ))}

              <div className="border-border border-t" />
              <div className="text-muted-foreground px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest">
                Generic
              </div>
              {visibleGeneric.map((provider, i) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  onSelect={handleSelect}
                  isLast={i === visibleGeneric.length - 1}
                />
              ))}
            </>
          )}
        </div>
      </div>

      {/* Help link */}
      <div className="flex w-full max-w-sm justify-center">
        <InstructionsDialog />
      </div>
      </NativeDirectSetupGate>
    </div>
  );
}
