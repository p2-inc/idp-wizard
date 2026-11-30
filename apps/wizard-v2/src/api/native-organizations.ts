import { fetchWithAuth } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

export async function checkNativeRealmAccess(realm: string, signal: AbortSignal) {
  const { serverUrl } = getRuntimeConfig();
  const url = `${serverUrl}/admin/realms/${encodeURIComponent(realm)}/wizard/permissions`;
  const response = await fetchWithAuth(url, {
    signal, cache: "no-store", redirect: "error",
  });
  if ([401, 403, 404].includes(response.status)) return false;
  if (response.status !== 204) throw new Error("Could not verify access.");
  return true;
}

/** Organization-scoped operations supplement Keycloak's standard realm Admin API. */
export function nativeOrganizationUrl(adminBase: string, realm: string, orgId: string) {
  return `${adminBase}/realms/${realm}/wizard/organizations/${encodeURIComponent(orgId)}`;
}

export function nativeOrganizationEndpoints(adminBase: string, realm: string, orgId: string) {
  const organization = nativeOrganizationUrl(adminBase, realm, orgId);
  const providers = `${organization}/identity-providers`;
  return {
    createIdp: providers,
    getIdp: (alias: string) => `${providers}/${encodeURIComponent(alias)}`,
    addMappers: (alias: string) => `${providers}/${encodeURIComponent(alias)}/mappers`,
  };
}
