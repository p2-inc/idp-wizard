import { useEffect, useState } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { checkNativeRealmAccess, readNativeRoleClaims } from "@/api/native-organizations";
import { OrganizationSetupLinks } from "@/components/create-setup-link";
import { NativeAdminGate } from "@/components/native-direct-setup-gate";
import { getSetupSession } from "@/lib/setup-link";
import { fetchWithAuth } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

export const Route = createFileRoute("/start/setup")({ component: OperatorSetup });

interface RealmChoice { realm: string; displayName?: string }

function MasterRealmPicker({ initialRealm }: { initialRealm: string }) {
  const [realms, setRealms] = useState<RealmChoice[]>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      const { serverUrl } = getRuntimeConfig();
      const url = new URL(`${serverUrl}/admin/realms?briefRepresentation=true`, location.origin);
      if (url.origin !== location.origin) throw new Error();
      const claims = await readNativeRoleClaims();
      const res = await fetchWithAuth(url, { signal: abort.signal, redirect: "error" });
      if (res.status === 403) {
        if (!abort.signal.aborted) setError("You can’t list realms for SSO setup. Ask an administrator for access to the realm you need.");
        return;
      }
      if (!res.ok) throw res;
      const visible: RealmChoice[] = await res.json();
      const eligible: RealmChoice[] = [];
      for (const choice of visible) {
        if (choice.realm && (await checkNativeRealmAccess(choice.realm, claims, abort.signal)) === "allowed") {
          eligible.push(choice);
        }
      }
      if (!abort.signal.aborted) {
        setRealms(eligible);
        if (eligible.some(r => r.realm === initialRealm)) setSelected(initialRealm);
      }
    }
    void load().catch(error => {
      if (!abort.signal.aborted) setError(error instanceof Response && error.status === 401
        ? "Sign in again to continue SSO setup." : "Could not load realms. Reload to try again.");
    });
    return () => abort.abort();
  }, [initialRealm]);

  if (error) return <p role="alert">{error}</p>;
  if (!realms) return null;
  if (!realms.length) return <p role="alert">No realm is available for SSO setup with this account. Ask an administrator to check your manage-identity-providers role for the realm you need.</p>;
  return <>
    <LauncherHeader />
    <label className="block space-y-1 text-sm font-medium">Realm
      <select className="border-input bg-background block w-full rounded-md border p-2" value={selected}
        onChange={event => setSelected(event.target.value)}>
        <option value="">Select a realm</option>
        {realms.map(r => <option key={r.realm} value={r.realm}>{r.displayName || r.realm}</option>)}
      </select>
    </label>
    {selected && (
      <NativeAdminGate key={selected} selectedRealm={selected}>
        <OrganizationSetupLinks realm={selected} />
      </NativeAdminGate>
    )}
  </>;
}

function LocalOrganizationSetup({ realm }: { realm: string }) {
  return (
    <NativeAdminGate>
      <OrganizationSetupLinks realm={realm}>
        <LauncherHeader />
        <p className="text-muted-foreground text-sm">Realm <strong className="text-foreground">{realm}</strong></p>
      </OrganizationSetupLinks>
    </NativeAdminGate>
  );
}

function LauncherHeader() {
  return <h1 className="text-2xl font-semibold">SSO setup</h1>;
}

function OperatorSetup() {
  const { nativeOrganizations, authRealm, targetRealm } = getRuntimeConfig();
  if (!nativeOrganizations) return <p role="alert">This setup-link page is unavailable in this deployment.</p>;
  const setup = getSetupSession();
  if (setup) return <Navigate to="/" search={{ org_id: setup.organizationId, setup: "link" }} replace />;
  const realm = decodeURIComponent(targetRealm);
  return (
    <main className="mx-auto my-16 w-full max-w-md space-y-5 p-6">
      {authRealm === "master"
        ? <MasterRealmPicker initialRealm={realm === "master" ? "" : realm} />
        : <LocalOrganizationSetup realm={realm} />}
    </main>
  );
}
