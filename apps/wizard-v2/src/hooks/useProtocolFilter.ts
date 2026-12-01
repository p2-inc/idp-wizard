import { useCallback } from "react";
import type { Protocol, Provider } from "@/data/providers";
import { useWizardConfig } from "@/hooks/useWizardConfig";
import { getRuntimeConfig } from "@/runtime-config";
import { getSetupSession } from "@/lib/setup-link";

/**
 * Returns `provider` with disabled protocols removed, or `null` when none remain
 * (e.g. the generic LDAP provider while LDAP is disabled).
 */
function filterProviderProtocols(
  provider: Provider,
  isEnabled: (provider: Provider, protocol: Protocol) => boolean,
): Provider | null {
  const protocols = provider.protocols.filter(protocol => isEnabled(provider, protocol));
  if (protocols.length === 0) return null;
  if (protocols.length === provider.protocols.length) return provider;
  return { ...provider, protocols };
}

/**
 * Feature-flag-aware protocol filtering for the provider grid, protocol picker and
 * wizard route.
 */
export function useProtocolFilter() {
  const { config, loading } = useWizardConfig();
  const enableLdap = !loading && config.enableLdap;
  const enableScim = !getRuntimeConfig().nativeOrganizations;
  const setupLink = !!getSetupSession();

  const isEnabled = useCallback(
    (provider: Provider, protocol: Protocol) => {
      if (setupLink) return protocol === "saml" || (protocol === "oidc" && !provider.oidcRequiresPrivateKey);
      if (protocol === "scim") return enableScim;
      return protocol !== "ldap" || enableLdap;
    },
    [enableLdap, enableScim, setupLink],
  );

  const filterProviders = useCallback(
    (list: Provider[]): Provider[] =>
      list.flatMap((p) => filterProviderProtocols(p, isEnabled) ?? []),
    [isEnabled],
  );

  return { isEnabled, filterProviders, loading };
}
