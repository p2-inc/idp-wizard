import { useEffect, useState } from "react";
import { decodeJwt } from "oidc-spa/decode-jwt";
import { getOidc, useOidc } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";
import { checkNativeRealmAccess } from "@/api/native-organizations";
import {
  realmIdpAccess,
  type RealmIdpAccess,
  type ResourceAccess,
} from "@/lib/org-access";

/**
 * Whether the signed-in user holds the realm-management IdP roles needed for
 * Global (realm-wide) mode. See `realmIdpAccess` in `lib/org-access.ts`.
 *
 * Keycloak puts client roles in the access token's `resource_access` claim (and in the
 * ID token only when a mapper is configured to), so both are checked. `"loading"` until
 * the access token has been read; `"unknown"` when neither token says anything.
 */
export function useRealmIdpAccess(native = false): RealmIdpAccess {
  const oidc = useOidc();
  const idTokenResourceAccess = (
    oidc.decodedIdToken as { resource_access?: ResourceAccess } | undefined
  )?.resource_access;

  const [access, setAccess] = useState<RealmIdpAccess>("loading");

  useEffect(() => {
    const abort = new AbortController();
    const { authRealm, targetRealm } = getRuntimeConfig();

    (async () => {
      // Native tokens can omit client-role claims; Keycloak's API still enforces the roles.
      let accessTokenResourceAccess: ResourceAccess | undefined;
      try {
        const loggedIn = await getOidc();
        if (loggedIn.isUserLoggedIn) {
          accessTokenResourceAccess =
            decodeJwt<{ resource_access?: ResourceAccess }>(
              await loggedIn.getAccessToken(),
            ).resource_access ?? (native ? undefined : {});
        }
      } catch {
        // Opaque or undecodable token (e.g. the mock adapter) — rely on the ID token.
      }
      const realmName = native ? decodeURIComponent(targetRealm) : targetRealm;
      let result: RealmIdpAccess = realmIdpAccess([accessTokenResourceAccess, idTokenResourceAccess], authRealm, realmName, native);
      if (native && result === "unknown") {
        try {
          result = await checkNativeRealmAccess(realmName, abort.signal) ? "granted" : "denied";
        } catch {
          result = "unavailable";
        }
      }
      if (!abort.signal.aborted) setAccess(result);
    })();

    return () => {
      abort.abort();
    };
  }, [idTokenResourceAccess, native]);

  return access;
}
