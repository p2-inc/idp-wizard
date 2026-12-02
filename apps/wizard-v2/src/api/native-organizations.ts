import { decodeJwt } from "oidc-spa/decode-jwt";
import { fetchWithAuth, getOidc } from "@/oidc";
import type { ResourceAccess } from "@/lib/org-access";
import { getRuntimeConfig } from "@/runtime-config";

export async function readNativeRoleClaims() {
  const oidc = await getOidc();
  if (!oidc.isUserLoggedIn) throw new Error("Sign-in required.");
  const idToken = oidc.getDecodedIdToken() as { resource_access?: ResourceAccess };
  try {
    const token = decodeJwt<{ resource_access?: ResourceAccess }>(await oidc.getAccessToken());
    return [idToken.resource_access, token.resource_access];
  } catch {
    return [idToken.resource_access];
  }
}

export type NativeAccess = "allowed" | "denied" | "not-found";

export async function checkNativeRealmAccess(realm: string, claims: Array<ResourceAccess | undefined>, signal: AbortSignal): Promise<NativeAccess> {
  const { authRealm } = getRuntimeConfig();
  if (claims.some(claim => claim !== undefined)) {
    const client = authRealm === "master" ? `${realm}-realm` : "realm-management";
    return claims.some(claim => claim?.[client]?.roles?.includes("manage-identity-providers")) ? "allowed" : "denied";
  }
  return fetchNativeRealmAccess(realm, signal);
}

export async function fetchNativeRealmAccess(realm: string, signal: AbortSignal): Promise<NativeAccess> {
  const url = `${getRuntimeConfig().serverUrl}/admin/realms/${encodeURIComponent(realm)}/wizard/permissions`;
  const response = await fetchWithAuth(url, {
    signal, cache: "no-store", redirect: "error",
  });
  if (response.status === 403) return "denied";
  if (response.status === 404) return "not-found";
  if (response.status !== 204) throw response;
  return "allowed";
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

export function nativeOrganizationWriteError(orgId: string | null, endpoint: string, status: number) {
  if (!orgId || !getRuntimeConfig().nativeOrganizations) return;
  if (endpoint !== "createIdp" && endpoint !== "addMappers") return;
  if (status === 401) return "Sign in again to continue setup.";
  if (status !== 403) return;
  const action = endpoint === "createIdp" ? "add an identity provider" : "add a mapper";
  return `You don’t have permission to ${action} for this organization. Ask an administrator for access.`;
}
