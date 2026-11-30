import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { allProviders, type Protocol } from "@/data/providers";
import { useProviderLogo } from "@/hooks/useProviderLogo";
import { useProtocolFilter } from "@/hooks/useProtocolFilter";

const searchSchema = z.object({
  org_id: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/wizard/$providerId/")({
  validateSearch: searchSchema,
  component: ProtocolPicker,
});

const protocolLabels: Record<Protocol, { label: string; description: string }> = {
  saml: {
    label: "SAML",
    description: "Security Assertion Markup Language — XML-based federation standard.",
  },
  "saml-idp-initiated": {
    label: "SAML (IdP-initiated)",
    description: "Users start sign-in from their identity provider's app dashboard and land in your application.",
  },
  oidc: {
    label: "OIDC",
    description: "OpenID Connect — OAuth 2.0 identity layer, JSON-based, commonly used for modern apps.",
  },
  "oidc-idp-initiated": {
    label: "OIDC (IdP-initiated)",
    description: "Users start sign-in from their identity provider's app dashboard; Keycloak signs them in through OpenID Connect and sends them to your application.",
  },
  ldap: {
    label: "LDAP",
    description: "Lightweight Directory Access Protocol — directory sync and authentication.",
  },
  oauth: {
    label: "OAuth / Social Login",
    description: "OAuth 2.0 social identity provider — simplified setup for common platforms.",
  },
  scim: {
    label: "SCIM Provisioning",
    description: "SCIM 2.0 inbound user and group provisioning — push directory changes from your IdP into Keycloak.",
  },
};

function ProtocolPicker() {
  const { providerId } = Route.useParams();
  const { org_id: orgId } = Route.useSearch();
  const navigate = useNavigate();
  const provider = allProviders.find((p) => p.id === providerId)!;
  const logo = useProviderLogo(provider.logo);
  const { isEnabled, loading } = useProtocolFilter();
  const protocols = provider.protocols.filter(protocol => isEnabled(providerId, protocol));

  // Every protocol this provider offers is disabled for the realm (e.g. the
  // generic LDAP provider with enableLdap=false) — nothing to pick.
  if (!loading && protocols.length === 0) {
    return <Navigate to="/" search={orgId ? { org_id: orgId } : {}} replace />;
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 py-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <img
          src={logo}
          alt={provider.name}
          className="h-16 max-w-[200px] object-contain"
        />
        <h1 className="text-2xl font-semibold">{provider.name}</h1>
        <p className="text-muted-foreground text-sm">
          Choose a protocol to configure.
        </p>
      </div>

      <div className="border-border bg-card overflow-hidden rounded-lg border shadow-sm">
        {protocols.map((protocol, i) => {
          const meta = protocolLabels[protocol];
          return (
            <button
              key={protocol}
              onClick={() =>
                navigate({
                  to: "/wizard/$providerId/$protocol",
                  params: { providerId, protocol },
                  search: orgId ? { org_id: orgId } : {},
                })
              }
              className={[
                "flex w-full flex-col gap-1 px-4 py-4 text-left transition-colors hover:bg-accent",
                i !== protocols.length - 1 ? "border-border border-b" : "",
              ].join(" ")}
            >
              <span className="text-sm font-medium">{meta.label}</span>
              <span className="text-muted-foreground text-xs">{meta.description}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
