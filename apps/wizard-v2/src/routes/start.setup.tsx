import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { decodeJwt } from "oidc-spa/decode-jwt";
import { checkNativeRealmAccess } from "@/api/native-organizations";
import { OrganizationSetupLinks } from "@/components/create-setup-link";
import { NativeAccessError } from "@/components/native-direct-setup-gate";
import { rememberLoginRealm } from "@/lib/operator-login";
import { Button } from "@/components/ui/button";
import { useRealmIdpAccess } from "@/hooks/useRealmIdpAccess";
import { realmIdpAccess, type ResourceAccess } from "@/lib/org-access";
import { getSetupSession } from "@/lib/setup-link";
import { fetchWithAuth, getOidc } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

export const Route = createFileRoute("/start/setup")({ component: OperatorSetup });

interface RealmChoice { realm: string; displayName?: string }

function MasterRealmPicker() {
  const [realms, setRealms] = useState<RealmChoice[]>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      const { serverUrl, authRealm } = getRuntimeConfig();
      const url = new URL(`${serverUrl}/admin/realms?briefRepresentation=true`, location.origin);
      if (url.origin !== location.origin) throw new Error();
      const oidc = await getOidc();
      if (!oidc.isUserLoggedIn) throw new Error();
      const res = await fetchWithAuth(url, { signal: abort.signal, redirect: "error" });
      if (res.status === 401 || res.status === 403) {
        if (!abort.signal.aborted) setRealms([]);
        return;
      }
      if (!res.ok) throw new Error();
      const visible: RealmChoice[] = await res.json();
      const idAccess = (oidc.getDecodedIdToken() as { resource_access?: ResourceAccess }).resource_access;
      let access: ResourceAccess | undefined;
      try {
        access = decodeJwt<{ resource_access?: ResourceAccess }>(await oidc.getAccessToken()).resource_access;
      } catch { /* For opaque access tokens use any roles mapped into the ID token. */ }
      const claims = [access, idAccess];
      const eligible: RealmChoice[] = [];
      for (const choice of visible) {
        const role = realmIdpAccess(claims, authRealm, choice.realm, true);
        if (!choice.realm || role === "denied") continue;
        if (role === "granted" || await checkNativeRealmAccess(choice.realm, abort.signal)) {
          eligible.push(choice);
        }
      }
      if (!abort.signal.aborted) setRealms(eligible);
    }
    void load().catch(() => {
      if (!abort.signal.aborted) setError("Could not load realms. Reload to try again.");
    });
    return () => abort.abort();
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!realms) return null;
  if (!realms.length) return <p role="alert">Access denied.</p>;
  return <>
    <LauncherHeader />
    <label className="block space-y-1 text-sm font-medium">Realm
      <select className="border-input bg-background block w-full rounded-md border p-2" value={selected}
        onChange={event => setSelected(event.target.value)}>
        <option value="">Select a realm</option>
        {realms.map(r => <option key={r.realm} value={r.realm}>{r.displayName || r.realm}</option>)}
      </select>
    </label>
    {selected && <OrganizationSetupLinks key={selected} realm={selected} />}
  </>;
}

function LocalOrganizationSetup({ realm }: { realm: string }) {
  const access = useRealmIdpAccess(true);
  if (access === "loading") return null;
  if (access !== "granted") return <NativeAccessError unavailable={access === "unavailable"} />;
  return <OrganizationSetupLinks realm={realm}>
    <LauncherHeader />
    <p className="text-muted-foreground text-sm">Realm <strong className="text-foreground">{realm}</strong></p>
  </OrganizationSetupLinks>;
}

function LauncherHeader() {
  const { basepath, targetRealm } = getRuntimeConfig();
  useEffect(() => { rememberLoginRealm(decodeURIComponent(targetRealm)); }, [targetRealm]);
  return <header className="flex items-center justify-between gap-3">
    <h1 className="text-2xl font-semibold">SSO setup</h1>
    <Button variant="link" onClick={async () => {
      rememberLoginRealm(null);
      const oidc = await getOidc();
      if (oidc.isUserLoggedIn) await oidc.logout({ redirectTo: "specific url", url: basepath + "start" });
    }}>Switch account</Button>
  </header>;
}

function OperatorSetup() {
  const { nativeOrganizations, authRealm, targetRealm } = getRuntimeConfig();
  if (!nativeOrganizations || getSetupSession()) return <p role="alert">Access denied.</p>;
  const platform = authRealm === "master" && targetRealm === "master";
  return (
    <main className="mx-auto my-16 w-full max-w-md space-y-5 p-6">
      {platform ? <MasterRealmPicker /> : <LocalOrganizationSetup realm={decodeURIComponent(targetRealm)} />}
    </main>
  );
}
