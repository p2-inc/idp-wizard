import { useEffect, useState, type ReactNode } from "react";
import { nativeOrganizationUrl } from "@/api/native-organizations";
import { useRealmIdpAccess } from "@/hooks/useRealmIdpAccess";
import { getSetupSession } from "@/lib/setup-link";
import { fetchWithAuth } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

export function NativeAccessError({ unavailable }: { unavailable: boolean }) {
  return <p role="alert" className="mx-auto my-16 text-sm">
    {unavailable ? "Setup is temporarily unavailable. Reload to try again." : "Access denied."}
  </p>;
}

interface GateProps { orgId: string | null; children: ReactNode; hideUnavailable?: boolean }

export function NativeDirectGuide({ orgId, children }: GateProps) {
  const access = useRealmIdpAccess(true);
  if (access === "loading") return null;
  if (access !== "granted") return <NativeAccessError unavailable={access === "unavailable"} />;
  return <NativeDirectSetupGate orgId={orgId}>{children}</NativeDirectSetupGate>;
}

export function NativeDirectSetupGate({ orgId, children, hideUnavailable }: GateProps) {
  if (!orgId || !getRuntimeConfig().nativeOrganizations || getSetupSession()) return children;
  return <OrganizationWriteAccess key={orgId} orgId={orgId} hideUnavailable={hideUnavailable}>{children}</OrganizationWriteAccess>;
}

// Native organization representations omit the caller's fine-grained permissions.
function OrganizationWriteAccess({ orgId, children, hideUnavailable }: GateProps & { orgId: string }) {
  const [access, setAccess] = useState<"allowed" | "denied" | "unavailable">();
  useEffect(() => {
    const abort = new AbortController();
    const { serverUrl, targetRealm } = getRuntimeConfig();
    const org = nativeOrganizationUrl(`${serverUrl}/admin`, targetRealm, orgId);
    async function check() {
      const response = await fetchWithAuth(`${org}/permissions`, { signal: abort.signal, cache: "no-store", redirect: "error" });
      if (!response.ok && ![401, 403, 404].includes(response.status)) throw new Error();
      const allowed = response.ok && (await response.json()).manageIdentityProviders === true;
      if (!abort.signal.aborted) {
        setAccess(allowed ? "allowed" : "denied");
      }
    }
    void check().catch(() => {
      if (!abort.signal.aborted) setAccess("unavailable");
    });
    return () => abort.abort();
  }, [orgId]);
  if (access === "allowed") return children;
  if (!access || hideUnavailable) return null;
  return <NativeAccessError unavailable={access === "unavailable"} />;
}
