import { useEffect, useState, type ReactNode } from "react";
import { checkNativeRealmAccess, fetchNativeRealmAccess, nativeOrganizationUrl, readNativeRoleClaims, type NativeAccess } from "@/api/native-organizations";
import { getSetupSession } from "@/lib/setup-link";
import { fetchWithAuth, useOidc } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

async function canConfigure(orgId: string | undefined, signal: AbortSignal): Promise<NativeAccess> {
  const { serverUrl, targetRealm } = getRuntimeConfig();
  if (!orgId) {
    const claims = await readNativeRoleClaims();
    return checkNativeRealmAccess(decodeURIComponent(targetRealm), claims, signal);
  }

  const org = nativeOrganizationUrl(`${serverUrl}/admin`, targetRealm, orgId);
  const response = await fetchWithAuth(`${org}/permissions`, { signal, cache: "no-store", redirect: "error" });
  if (response.status === 403 || response.status === 404) return "denied";
  if (!response.ok) throw response;
  return (await response.json()).manageIdentityProviders === true ? "allowed" : "denied";
}

interface AccessProps {
  orgId?: string;
  selectedRealm?: string;
  children: ReactNode;
  hideNotice?: boolean;
  whenDenied?: ReactNode;
}

function AccessGate({ orgId, selectedRealm, children, hideNotice, whenDenied }: AccessProps) {
  const { decodedIdToken } = useOidc();
  const [access, setAccess] = useState<NativeAccess | "signed-out" | "unavailable">();
  useEffect(() => {
    const abort = new AbortController();
    const permission = selectedRealm
      ? fetchNativeRealmAccess(selectedRealm, abort.signal)
      : canConfigure(orgId, abort.signal);
    permission.then(
      result => {
        if (!abort.signal.aborted) setAccess(result);
      },
      error => {
        if (!abort.signal.aborted) setAccess(error instanceof Response && error.status === 401 ? "signed-out" : "unavailable");
      },
    );
    return () => abort.abort();
  }, [orgId, selectedRealm, decodedIdToken]);

  if (access === "allowed") return children;
  if (!access || hideNotice) return null;
  if (access === "denied" && whenDenied) return whenDenied;
  const messages = {
    denied: orgId
      ? "You can’t configure identity providers for this organization. Ask an administrator for access."
      : "Your account needs the manage-identity-providers role to administer SSO in this realm. Ask an administrator to grant it.",
    "signed-out": "Sign in again to continue SSO setup.",
    "not-found": "SSO setup is unavailable in this realm. Ask an administrator to check the wizard settings.",
    unavailable: "Setup is temporarily unavailable. Reload to try again.",
  };
  return <p role="alert" className="mx-auto my-16 text-sm">{messages[access]}</p>;
}

export function NativeAdminGate({ orgId, selectedRealm, children, whenDenied }: Omit<AccessProps, "hideNotice">) {
  return (
    <AccessGate selectedRealm={selectedRealm} whenDenied={whenDenied}>
      {orgId ? <AccessGate key={orgId} orgId={orgId}>{children}</AccessGate> : children}
    </AccessGate>
  );
}

export function NativeDirectSetupGate({ orgId, children }: { orgId: string | null; children: ReactNode }) {
  if (!orgId || !getRuntimeConfig().nativeOrganizations || getSetupSession()) return children;
  return <AccessGate key={orgId} orgId={orgId} hideNotice>{children}</AccessGate>;
}
