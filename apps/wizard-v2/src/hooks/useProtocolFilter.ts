import { useCallback } from "react";
import type { Protocol, Provider } from "@/data/providers";
import { useWizardConfig } from "@/hooks/useWizardConfig";
import { getRuntimeConfig } from "@/runtime-config";

interface ProtocolFlags {
  enableLdap: boolean;
  enableScim: boolean;
}

/**
 * Whether a protocol is allowed by the realm's wizard config.
 *
 * LDAP has a realm flag. The SCIM setup flow currently uses Phase Two's
 * organization configuration API.
 */
export function isProtocolEnabled(
  protocol: Protocol,
  config: ProtocolFlags,
): boolean {
  if (protocol === "ldap") return config.enableLdap;
  if (protocol === "scim") return config.enableScim;
  return true;
}

/**
 * Returns `provider` with disabled protocols removed, or `null` when none remain
 * (e.g. the generic LDAP provider while LDAP is disabled).
 */
export function filterProviderProtocols(
  provider: Provider,
  config: ProtocolFlags,
): Provider | null {
  const protocols = provider.protocols.filter((p) =>
    isProtocolEnabled(p, config),
  );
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

  const isEnabled = useCallback(
    (protocol: Protocol) => isProtocolEnabled(protocol, { enableLdap, enableScim }),
    [enableLdap, enableScim],
  );

  const filterProviders = useCallback(
    (list: Provider[]): Provider[] =>
      list.flatMap((p) => filterProviderProtocols(p, { enableLdap, enableScim }) ?? []),
    [enableLdap, enableScim],
  );

  return { isEnabled, filterProviders, loading };
}
