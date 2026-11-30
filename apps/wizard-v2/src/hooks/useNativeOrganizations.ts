import { useEffect, useState } from "react";
import { createAdminClient } from "@/api/clients";
import type { OrgOption } from "@/lib/org-access";
import { getRuntimeConfig } from "@/runtime-config";

// The native Admin API pages organizations the caller may view. Keycloak checks
// manage permission for the selected organization when attaching the IdP.
export function useNativeOrganizations(enabled: boolean) {
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const { serverUrl, targetRealm: realm } = getRuntimeConfig();
    const client = createAdminClient(serverUrl);
    const abort = new AbortController();

    async function load() {
      const options: OrgOption[] = [];
      const max = 100;
      for (let first = 0; ; first += max) {
        const { data, response } = await client.GET("/admin/realms/{realm}/organizations", {
          params: { path: { realm }, query: { first, max, briefRepresentation: true } },
          signal: abort.signal,
        });
        if (!response.ok || !Array.isArray(data)) throw new Error("Organization list unavailable");
        for (const org of data) {
          if (org.enabled !== false && org.id) {
            options.push({ id: org.id, name: org.name || org.id, missingRoles: [] });
          }
        }
        if (data.length < max) break;
      }
      if (!abort.signal.aborted) {
        setOrgs(options);
        setFailed(false);
      }
    }

    load().catch(() => {
      if (!abort.signal.aborted) {
        setOrgs([]);
        setFailed(true);
      }
    });
    return () => abort.abort();
  }, [enabled]);

  return { orgs, failed };
}
