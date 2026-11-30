import { useEffect, useState } from "react";
import { createAdminClient } from "@/api/clients";
import type { OrgOption } from "@/lib/org-access";
import { getRuntimeConfig } from "@/runtime-config";

// The native Admin API pages organizations the caller may view. Keycloak checks
// manage permission for the selected organization when attaching the IdP.
export function useNativeOrganizations(enabled: boolean, realm?: string) {
  const [orgs, setOrgs] = useState<OrgOption[]>();
  const [failure, setFailure] = useState<"denied" | "unavailable">();

  useEffect(() => {
    if (!enabled) return;
    const { serverUrl, targetRealm } = getRuntimeConfig();
    const realmName = realm ?? decodeURIComponent(targetRealm);
    const client = createAdminClient(serverUrl);
    const abort = new AbortController();

    async function load() {
      const options: OrgOption[] = [];
      const max = 100;
      for (let first = 0; ; first += max) {
        const { data, response } = await client.GET("/admin/realms/{realm}/organizations", {
          params: { path: { realm: realmName }, query: { first, max, briefRepresentation: true } },
          signal: abort.signal,
        });
        if (!response.ok || !Array.isArray(data)) throw response;
        for (const org of data) {
          if (org.enabled !== false && org.id) {
            options.push({ id: org.id, name: org.name || org.id, missingRoles: [] });
          }
        }
        if (data.length < max) break;
      }
      if (!abort.signal.aborted) {
        setOrgs(options);
        setFailure(undefined);
      }
    }

    load().catch(error => {
      if (!abort.signal.aborted) {
        setOrgs([]);
        setFailure(error instanceof Response && [401, 403, 404].includes(error.status) ? "denied" : "unavailable");
      }
    });
    return () => abort.abort();
  }, [enabled, realm]);

  return { orgs: orgs ?? [], failed: !!failure, denied: failure === "denied", loading: enabled && !orgs && !failure };
}
