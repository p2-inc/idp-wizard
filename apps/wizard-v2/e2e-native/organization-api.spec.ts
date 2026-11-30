import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const base = process.env.KC_BASE_URL ?? "http://localhost:8080";

async function signIn(request: APIRequestContext, realm: string, username: string, password: string) {
  const login = await request.post(`${base}/realms/${realm}/protocol/openid-connect/token`, {
    form: { grant_type: "password", client_id: "admin-cli", username, password },
  });
  await expect(login).toBeOK();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

async function createRealm(request: APIRequestContext, settings: Record<string, unknown> = {}) {
  const headers = await signIn(request, "master",
    process.env.KC_ADMIN_USER ?? "admin", process.env.KC_ADMIN_PASS ?? "admin");
  const realm = `wizard-test-${randomUUID()}`;
  const realms = `${base}/admin/realms`;
  const createdRealm = await request.post(realms, {
    headers,
    data: { realm, enabled: true, organizationsEnabled: true, ...settings },
  });
  expect(createdRealm.status()).toBe(201);
  return { api: `${realms}/${realm}`, realm, headers };
}

test("links a native organization IdP and rejects a duplicate alias", async ({ request }) => {
  const descriptor = await request.get(`${base}/realms/master/wizard/keycloak.json`);
  await expect(descriptor).toBeOK();
  expect(await descriptor.json()).toMatchObject({ organizationProvider: "keycloak" });

  const { api, headers } = await createRealm(request);
  try {
    const organization = await request.post(`${api}/organizations`, {
      headers,
      data: { name: "Atlas Manufacturing", alias: "atlas" },
    });
    expect(organization.status()).toBe(201);
    const org = organization.headers().location;
    const providers = `${api}/wizard/organizations/${org.split("/").pop()}/identity-providers`;
    const data = {
      alias: "atlas-oidc",
      providerId: "oidc",
      enabled: true,
      config: { clientId: "atlas" },
    };
    expect((await request.post(providers, { headers, data })).status()).toBe(201);
    expect((await request.post(providers, { headers, data })).status()).toBe(409);
    const links = await request.get(`${org}/identity-providers`, { headers });
    await expect(links).toBeOK();
    expect(await links.json()).toEqual([
      expect.objectContaining({
        alias: data.alias,
        hideOnLogin: false,
        config: expect.objectContaining({ "kc.org.broker.login.hide-when-org-unknown": "true" }),
      }),
    ]);
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});

test("wizard writes require organization and IdP permissions, including for mappers", async ({ request }) => {
  const atlas = { id: randomUUID(), alias: "atlas", name: "Atlas Manufacturing" };
  const meridian = { id: randomUUID(), alias: "meridian", name: "Meridian Systems" };
  const password = randomUUID();
  const users = [
    { username: "atlas-admin", idpRole: "manage-identity-providers" },
    { username: "atlas-reader", idpRole: "view-identity-providers" },
  ].map(({ username, idpRole }) => ({
    id: randomUUID(), username, enabled: true, firstName: "Atlas", lastName: "Operator",
    email: `${username}@example.test`, credentials: [{ type: "password", value: password }],
    clientRoles: { "realm-management": ["view-organizations", idpRole] },
  }));
  const { api, realm, headers } = await createRealm(request, {
    adminPermissionsEnabled: true, organizations: [atlas, meridian], users,
  });
  try {
    const providers = (orgId: string) => `${api}/wizard/organizations/${orgId}/identity-providers`;
    const createProvider = (caller: typeof headers, orgId: string, alias: string) =>
      request.post(providers(orgId), {
        headers: caller, data: { alias, providerId: "oidc", enabled: true, config: { clientId: alias } },
      });
    for (const org of [atlas, meridian]) {
      expect((await createProvider(headers, org.id, org.alias)).status()).toBe(201);
    }

    // Both delegates can view both organizations, but may manage only Atlas.
    const clients = await request.get(`${api}/clients`, { headers, params: { clientId: "admin-permissions" } });
    await expect(clients).toBeOK();
    const [client] = await clients.json();
    const authz = `${api}/clients/${client.id}/authz/resource-server`;
    const policy = await request.post(`${authz}/policy/user`, { headers, data: {
      name: "Atlas delegates", users: users.map((user) => user.id),
    } });
    expect(policy.status()).toBe(201);
    const grant = await request.post(`${authz}/permission/scope`, { headers, data: {
      name: "Manage Atlas", resourceType: "Organizations", resources: [atlas.id],
      scopes: ["manage"], policies: [(await policy.json()).id],
    } });
    expect(grant.status()).toBe(201);

    const manager = await signIn(request, realm, "atlas-admin", password);
    const reader = await signIn(request, realm, "atlas-reader", password);
    const addMapper = (caller: typeof headers, orgId: string, alias: string) =>
      request.post(`${providers(orgId)}/${alias}/mappers`, { headers: caller, data: {
        name: "Department", identityProviderAlias: alias, identityProviderMapper: "oidc-user-attribute-idp-mapper",
        config: { claim: "department", "user.attribute": "department", syncMode: "IMPORT" },
      } });

    await expect(await request.get(`${providers(atlas.id)}/${atlas.alias}`, { headers: reader })).toBeOK();
    expect((await addMapper(reader, atlas.id, atlas.alias)).status()).toBe(403);
    await expect(await request.get(`${providers(meridian.id)}/${meridian.alias}`, { headers: manager })).toBeOK();
    expect((await addMapper(manager, meridian.id, meridian.alias)).status()).toBe(403);
    expect((await addMapper(manager, atlas.id, meridian.alias)).status()).toBe(404);
    expect((await addMapper(manager, atlas.id, atlas.alias)).status()).toBe(201);

    const instances = `${api}/identity-provider/instances`;
    expect((await createProvider(manager, meridian.id, "meridian-new")).status()).toBe(403);
    expect((await request.get(`${instances}/meridian-new`, { headers })).status()).toBe(404);

    async function savedMappers(alias: string) {
      const mappers = await request.get(`${instances}/${alias}/mappers`, { headers });
      await expect(mappers).toBeOK();
      return mappers.json();
    }
    expect(await savedMappers(atlas.alias)).toEqual([
      expect.objectContaining({ name: "Department", identityProviderAlias: atlas.alias }),
    ]);
    expect(await savedMappers(meridian.alias)).toEqual([]);
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});
