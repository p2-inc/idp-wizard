/** Organization-scoped operations supplement Keycloak's standard realm Admin API. */
export function nativeOrganizationEndpoints(adminBase: string, realm: string, orgId: string) {
  const organization = `${adminBase}/realms/${realm}/wizard/organizations/${encodeURIComponent(orgId)}`;
  const providers = `${organization}/identity-providers`;
  return {
    createIdp: providers,
    getIdp: (alias: string) => `${providers}/${encodeURIComponent(alias)}`,
    addMappers: (alias: string) => `${providers}/${encodeURIComponent(alias)}/mappers`,
  };
}
