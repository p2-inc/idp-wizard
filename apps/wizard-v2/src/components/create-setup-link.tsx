import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useNativeOrganizations } from "@/hooks/useNativeOrganizations";
import type { OrgOption } from "@/lib/org-access";
import { extractServerMessage } from "@/lib/http-error";
import { fetchWithAuth } from "@/oidc";
import { getRuntimeConfig } from "@/runtime-config";

const directoryErrors = {
  "signed-out": "Sign in again to select an organization.",
  denied: "You can’t select an organization. Ask an administrator for access to view organizations in this realm.",
  "not-found": "The organization directory is unavailable in this realm. Ask an administrator to check the realm settings.",
  unavailable: "Could not load organizations. Reload to try again.",
};

export function OrganizationSetupLinks({ realm, children }: { realm: string; children?: ReactNode }) {
  const { orgs, status } = useNativeOrganizations(realm);
  const [id, setId] = useState("");
  if (status === "loading") return null;
  if (status !== "ready") return <p role="alert">{directoryErrors[status]}</p>;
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
        if (res.status === 401) setError("Sign in again to create a setup link.");
        else if (res.status === 403) setError("You don’t have permission to create a setup link for this organization. Ask an administrator to check your manage-identity-providers role and your access to view this organization.");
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
