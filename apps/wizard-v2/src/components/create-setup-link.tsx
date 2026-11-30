import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useNativeOrganizations } from "@/hooks/useNativeOrganizations";
import type { OrgOption } from "@/lib/org-access";
import { extractServerMessage } from "@/lib/http-error";
import { fetchWithAuth } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

export function OrganizationSetupLinks({ realm, children }: { realm: string; children?: ReactNode }) {
  const { orgs, failed, loading, denied } = useNativeOrganizations(true, realm);
  const [id, setId] = useState("");
  if (loading) return null;
  if (denied) return <p role="alert">Access denied.</p>;
  if (failed) return <p role="alert">Could not load organizations. Reload to try again.</p>;
  if (!orgs.length) return <>{children}<p role="status">No organizations are available for setup with this account.</p></>;
  return (
    <div className="space-y-4">
      {children}
      <label className="block space-y-1 text-sm font-medium">
        <span>Organization</span>
        <select className="border-input bg-background w-full rounded-md border px-3 py-2"
          value={id} onChange={event => setId(event.target.value)}>
          <option value="">Choose an organization</option>
          {orgs.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>
      <CreateSetupLink key={id} realm={realm} organization={orgs.find(org => org.id === id)} />
    </div>
  );
}

export function CreateSetupLink({ organization, realm = decodeURIComponent(getRuntimeConfig().targetRealm) }: {
  organization?: OrgOption;
  realm?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState<{ url: string; expiresAt: number; organization: string }>();
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function create() {
    if (!organization || busy) return;
    setBusy(true);
    setError("");
    const failure = "Could not create the setup link. Try again.";
    try {
      const { serverUrl } = getRuntimeConfig();
      const url = `${serverUrl}/admin/realms/${encodeURIComponent(realm)}/wizard/organizations/${encodeURIComponent(organization.id)}/setup-links`;
      const res = await fetchWithAuth(url, { method: "POST" });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) setError("Access denied.");
        else if (res.status === 404) setError("This organization is unavailable. Reload and select an organization.");
        else if (res.status === 409) setError(extractServerMessage(await res.json().catch(() => null)) || failure);
        else setError(failure);
        return;
      }
      setCopyStatus("idle");
      setLink({ ...await res.json(), organization: organization.name });
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button disabled={!organization || busy} onClick={create}>
        {busy ? "Creating…" : "Create SSO setup link"}
      </Button>
      {!link && error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      <Dialog open={!!link} onOpenChange={open => { if (!open) { setLink(undefined); setError(""); } }}>
        {link && <DialogContent>
          <DialogHeader>
            <DialogTitle>SSO setup link for {link.organization}</DialogTitle>
            <DialogDescription>Share this link with the person configuring SSO for this organization.</DialogDescription>
          </DialogHeader>
          <label className="space-y-1 text-sm font-medium">Setup link
            <Input readOnly value={link.url} onFocus={event => event.target.select()} />
          </label>
          <p className="text-muted-foreground text-sm">Expires {new Date(link.expiresAt * 1000).toLocaleString()}.</p>
          <Button onClick={async () => {
            try {
              await navigator.clipboard.writeText(link.url);
              setCopyStatus("copied");
            } catch {
              setCopyStatus("failed");
            }
          }}>{copyStatus === "copied" ? "Copied" : "Copy link"}</Button>
          {copyStatus === "failed" && <p role="alert">Select the setup link and copy it manually.</p>}
        </DialogContent>}
      </Dialog>
    </div>
  );
}
