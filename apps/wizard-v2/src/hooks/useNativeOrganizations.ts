import { useEffect, useState } from "react";
import { createAdminClient } from "@/api/clients";
import type { OrgOption } from "@/lib/org-access";
import { getRuntimeConfig } from "@/runtime-config";

interface OrganizationList {
  status: "loading" | "ready" | "signed-out" | "denied" | "not-found" | "unavailable";
  orgs: OrgOption[];
}

export function useNativeOrganizations(realm = decodeURIComponent(getRuntimeConfig().targetRealm)) {
  const [list, setList] = useState<OrganizationList>({ status: "loading", orgs: [] });

  useEffect(() => {
    const client = createAdminClient(getRuntimeConfig().serverUrl);
    const abort = new AbortController();

    async function load() {
      const options: OrgOption[] = [];
      const max = 100;
      for (let first = 0; ; first += max) {
        const { data, response } = await client.GET("/admin/realms/{realm}/organizations", {
          params: { path: { realm }, query: { first, max, briefRepresentation: true } },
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
      if (!abort.signal.aborted) setList({ status: "ready", orgs: options });
    }

    void load().catch(error => {
      if (abort.signal.aborted) return;
      const code = error instanceof Response ? error.status : undefined;
      let status: OrganizationList["status"] = "unavailable";
      if (code === 401) status = "signed-out";
      if (code === 403) status = "denied";
      if (code === 404) status = "not-found";
      setList({ status, orgs: [] });
    });
    return () => abort.abort();
  }, [realm]);

  return list;
}
