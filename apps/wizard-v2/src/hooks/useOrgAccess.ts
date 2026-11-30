import { useMemo } from "react";
import { useOidc } from "@/oidc";
import { useRealmIdpAccess } from "@/hooks/useRealmIdpAccess";
import { useNativeOrganizations } from "@/hooks/useNativeOrganizations";
import {
  isEligible,
  listOrgOptions,
  type OrgClaims,
  type OrgOption,
  type RealmIdpAccess,
} from "@/lib/org-access";

export interface OrgAccess {
  /** Phase Two claimed organizations or organizations visible to the native admin API. */
  orgs: OrgOption[];
  /** Organizations whose identity providers the user can configure. */
  eligibleOrgs: OrgOption[];
  /** Whether the user can configure realm-wide (Global) identity providers. */
  realmAccess: RealmIdpAccess;
  nativeListFailed: boolean;
}

/** Where the signed-in user may configure identity providers. See `lib/org-access.ts`. */
export function useOrgAccess(native: boolean, loadNativeList = false): OrgAccess {
  const oidc = useOidc();
  const orgClaims = (
    oidc.decodedIdToken as { organizations?: OrgClaims } | undefined
  )?.organizations;

  const claimedOrgs = useMemo(() => listOrgOptions(orgClaims), [orgClaims]);
  const realmAccess = useRealmIdpAccess(native);
  const nativeList = useNativeOrganizations(
    native && loadNativeList && (realmAccess === "granted" || realmAccess === "unknown"),
  );
  const orgs = native ? nativeList.orgs : claimedOrgs;
  const eligibleOrgs = useMemo(() => orgs.filter(isEligible), [orgs]);

  return { orgs, eligibleOrgs, realmAccess, nativeListFailed: native && nativeList.failed };
}
