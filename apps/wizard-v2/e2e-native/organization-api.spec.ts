import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const base = process.env.KC_BASE_URL ?? "http://localhost:8080";

async function signIn(request: APIRequestContext, realm: string, username: string, password: string) {
  const login = await request.post(`${base}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token`, {
    form: { grant_type: "password", client_id: "admin-cli", username, password },
  });
  await expect(login).toBeOK();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

async function createRealm(request: APIRequestContext, settings: Record<string, unknown> = {}) {
  const headers = await signIn(request, "master",
    process.env.KC_ADMIN_USER ?? "admin", process.env.KC_ADMIN_PASS ?? "admin");
  const realm = typeof settings.realm === "string" ? settings.realm : `wizard-test-${randomUUID()}`;
  const realms = `${base}/admin/realms`;
  const createdRealm = await request.post(realms, {
    headers,
    data: { realm, enabled: true, organizationsEnabled: true, ...settings },
  });
  expect(createdRealm.status()).toBe(201);
  return { api: `${realms}/${encodeURIComponent(realm)}`, realm, headers };
}

async function browserBase(request: APIRequestContext) {
  const discovery = await request.get(`${base}/realms/master/.well-known/openid-configuration`);
  await expect(discovery).toBeOK();
  return new URL("../../", (await discovery.json()).issuer + "/");
}

test("the realm wizard opens that realm’s login when signed out", async ({ page, request }) => {
  const server = await browserBase(request);
  const { api, realm, headers } = await createRealm(request);
  try {
    await page.goto(new URL(`realms/${realm}/wizard/start`, server).href);
    await expect(page.locator("#username")).toBeVisible();
    expect(new URL(page.url()).pathname).toContain(`/realms/${realm}/`);
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});

test("the master wizard issues a link in another realm with the console closed", async ({ context, page, request }) => {
  const server = await browserBase(request);
  const organization = { id: randomUUID(), alias: "atlas", name: "Atlas Manufacturing" };
  const { api, realm, headers } = await createRealm(request, { organizations: [organization] });
  try {
    const consoleUrl = new URL("admin/master/console/", server);
    await page.goto(consoleUrl.href);
    await page.locator("#username").fill(process.env.KC_ADMIN_USER ?? "admin");
    if (!await page.locator("#password").isVisible()) await page.locator("#kc-login").click();
    await page.locator("#password").fill(process.env.KC_ADMIN_PASS ?? "admin");
    await page.locator("#kc-login").click();
    await expect(page).toHaveURL(url => url.pathname === consoleUrl.pathname);
    await page.close();

    const wizard = await context.newPage();
    await wizard.goto(new URL("realms/master/wizard/start", server).href);
    await wizard.getByRole("combobox", { name: "Realm", exact: true }).selectOption(realm);
    await wizard.getByRole("combobox", { name: "Organization", exact: true }).selectOption(organization.id);
    const issueUrl = new URL(`admin/realms/${realm}/wizard/organizations/${organization.id}/setup-links`, server);
    const issued = wizard.waitForResponse(response =>
      response.request().method() === "POST" && response.url() === issueUrl.href);
    await wizard.getByRole("button", { name: "Create SSO setup link" }).click();
    expect((await issued).status()).toBe(201);
    await expect(wizard.getByRole("dialog")).toContainText(organization.name);
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});

test("an IdP manager can issue a one-connection invitation for a native organization", async ({ request }) => {
  const atlas = { id: randomUUID(), alias: "atlas", name: "Atlas Manufacturing" };
  const meridian = { id: randomUUID(), alias: "meridian", name: "Meridian Systems" };
  const password = randomUUID();
  const { api, realm, headers } = await createRealm(request, {
    realm: `Atlas Café ${randomUUID()}`,
    adminEventsEnabled: true,
    organizations: [atlas, meridian],
    users: Object.entries({
      issuer: ["manage-identity-providers", "view-organizations"],
      "idp-manager": ["manage-identity-providers"],
      "org-reader": ["view-organizations"],
    }).map(([username, roles]) => ({
      username, enabled: true, firstName: "Avery", lastName: "Chen", email: `${username}@example.test`,
      credentials: [{ type: "password", value: password }],
      clientRoles: { "realm-management": roles },
    })),
  });
  try {
    const realmUrl = `${base}/realms/${encodeURIComponent(realm)}`;
    const discovery = await request.get(`${realmUrl}/.well-known/openid-configuration`);
    const { issuer: issuerUrl } = await discovery.json();
    const login = await request.get(`${realmUrl}/protocol/openid-connect/auth`, { params: {
      client_id: "idp-wizard", response_type: "code", scope: "openid",
      redirect_uri: new URL(issuerUrl + "/wizard/start/setup").href,
    } });
    expect(login.status()).toBe(200);
    const issuer = await signIn(request, realm, "issuer", password);
    const issueUrl = `${api}/wizard/organizations/${atlas.id}/setup-links`;
    const setup = `${realmUrl}/wizard/setup`;
    const permissions = `${api}/wizard/permissions`;
    expect((await request.get(permissions, { headers: issuer })).status()).toBe(204);
    for (const username of ["idp-manager", "org-reader"]) {
      const restricted = await signIn(request, realm, username, password);
      expect((await request.get(permissions, { headers: restricted })).status()).toBe(
        username === "idp-manager" ? 204 : 403);
      expect((await request.post(issueUrl, { headers: restricted })).status()).toBe(403);
    }
    expect((await request.get(`${api}/organizations/${atlas.id}`, { headers: issuer })).status()).toBe(200);
    expect((await request.post(issueUrl, { headers })).status()).toBe(201);
    const other = await createRealm(request);
    try {
      const otherUrl = `${other.api}/wizard/organizations/${atlas.id}/setup-links`;
      expect((await request.post(otherUrl, { headers: issuer })).status()).toBe(403);
      expect((await request.post(otherUrl, { headers })).status()).toBe(404);
    } finally {
      expect((await request.delete(other.api, { headers })).status()).toBe(204);
    }

    async function redeem() {
      const issued = await request.post(issueUrl, { headers: issuer });
      expect(issued.status()).toBe(201);
      const { url, expiresAt } = await issued.json();
      expect(expiresAt).toBeGreaterThan(Date.now() / 1000);
      const ticket = new URLSearchParams(new URL(url).hash.slice(1)).get("setup");
      expect(Boolean(ticket)).toBe(true);
      const exchange = () => request.post(`${setup}/exchange`, { data: { ticket } });
      const result = await exchange();
      expect(result.status()).toBe(200);
      expect((await exchange()).status()).toBe(401);
      const session = await result.json();
      expect(session.organizationId).toBe(atlas.id);
      expect(session.organizationName).toBe(atlas.name);
      expect(Boolean(session.alias && session.sessionToken)).toBe(true);
      return { alias: session.alias as string, headers: { "X-Wizard-Session": String(session.sessionToken) } };
    }

    const link = await redeem();
    const another = await redeem();
    expect(another.alias).not.toBe(link.alias);
    const providers = `${setup}/identity-providers`;
    const directory = "https://directory.atlas.example";
    const urlImport = await request.post(`${providers}/import-config`, {
      headers: link.headers, data: { providerId: "oidc", fromUrl: directory },
    });
    expect(urlImport.status()).toBe(400);
    const data = { alias: link.alias, providerId: "oidc", displayName: "Atlas Workforce",
      config: { clientId: "workforce", clientSecret: randomUUID(), issuer: directory,
        authorizationUrl: directory + "/authorize", tokenUrl: directory + "/token", jwksUrl: directory + "/keys" } };
    expect((await request.post(providers, { data })).status()).toBe(401);
    expect((await request.post(providers, {
      headers: link.headers, data: { ...data, alias: another.alias },
    })).status()).toBe(400);
    expect((await request.post(providers, { headers: link.headers, data: {
      ...data, config: { ...data.config, clientAuthMethod: "private_key_jwt",
        clientSecret: "-----BEGIN PRIVATE KEY-----\ntest-only\n-----END PRIVATE KEY-----" },
    } })).status()).toBe(400);
    expect((await request.post(providers, { headers: link.headers, data })).status()).toBe(201);
    expect((await request.post(providers, { headers: link.headers, data })).status()).toBe(204);
    expect((await request.post(providers, { headers: link.headers, data: {
      ...data, config: { ...data.config, clientSecret: randomUUID() },
    } })).status()).toBe(409);
    const read = await request.get(`${providers}/${link.alias}`, { headers: link.headers });
    expect(read.status()).toBe(200);
    const brief = await read.json();
    expect(brief.alias).toBe(link.alias);
    expect(brief.config?.clientSecret).toBeUndefined();
    expect((await request.get(`${providers}/${link.alias}`, { headers: another.headers })).status()).toBe(404);
    const mapper = { name: "First name", identityProviderAlias: link.alias,
      identityProviderMapper: "oidc-user-attribute-idp-mapper", config: { claim: "given_name", "user.attribute": "firstName" } };
    const mappers = `${providers}/${link.alias}/mappers`;
    expect((await request.post(mappers, { data: mapper, headers: another.headers })).status()).toBe(404);
    expect((await request.post(mappers, { data: mapper, headers: link.headers })).status()).toBe(201);
    expect((await request.post(mappers, { data: mapper, headers: link.headers })).status()).toBe(204);
    expect((await request.post(mappers, { data: { ...mapper, config: {
      ...mapper.config, claim: "preferred_username",
    } }, headers: link.headers })).status()).toBe(409);
    expect((await request.get(`${api}/identity-provider/instances`, { headers: link.headers })).status()).toBe(401);

    for (const org of [atlas, meridian]) {
      const list = await request.get(`${api}/organizations/${org.id}/identity-providers`, { headers });
      expect(list.status()).toBe(200);
      expect((await list.json()).map((idp: { alias: string }) => idp.alias)).toEqual(org === atlas ? [link.alias] : []);
    }
    const audit = await request.get(`${api}/admin-events`, { headers });
    await expect(audit).toBeOK();
    const events: { details?: { setupConnectionId?: string }; resourceType: string; authDetails: { userId?: string } }[] = await audit.json();
    const matching = events.filter(event => event.details?.setupConnectionId === link.alias.slice(4));
    expect(matching.find(event => event.resourceType === "WIZARD_SETUP_LINK")?.authDetails.userId).toBeTruthy();
    for (const type of ["IDENTITY_PROVIDER", "IDENTITY_PROVIDER_MAPPER"]) {
      const writes = matching.filter(event => event.resourceType === type);
      expect(writes).toHaveLength(1);
      expect(writes[0].authDetails.userId).toBeFalsy();
    }
    expect((await request.delete(`${api}/identity-provider/instances/${link.alias}`, { headers })).status()).toBe(204);
    expect((await request.post(providers, { headers: link.headers, data })).status()).toBe(409);

    // Changing the realm flow prevents new invitations and writes from an existing session.
    const flow = "Atlas first broker login";
    expect((await request.post(`${api}/authentication/flows/first%20broker%20login/copy`, {
      headers, data: { newName: flow },
    })).status()).toBe(201);
    expect((await request.put(api, { headers, data: { firstBrokerLoginFlow: flow } })).status()).toBe(204);
    const unavailable = await request.post(issueUrl, { headers: issuer });
    expect(unavailable.status()).toBe(409);
    expect(await unavailable.json()).toEqual({ errorMessage: "Delegated setup requires the built-in first broker login flow." });
    expect((await request.post(providers, { headers: another.headers, data: {
      ...data, alias: another.alias,
    } })).status()).toBe(409);

    expect((await request.put(`${api}/organizations/${atlas.id}`, {
      headers, data: { ...atlas, enabled: false },
    })).status()).toBe(204);
    expect((await request.post(providers, { headers: another.headers, data: {
      ...data, alias: another.alias,
    } })).status()).toBe(404);
    expect((await request.post(issueUrl, { headers: issuer })).status()).toBe(404);
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});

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
    const legacy = await request.put(api, { headers, data: { attributes: { "_providerConfig.wizard.version": "v1" } } });
    expect(legacy.status()).toBe(204);
    await expect(await request.get(`${org}/identity-providers`, { headers })).toBeOK();
    expect((await request.get(`${providers}/${data.alias}`, { headers })).status()).toBe(404);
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
    async function canConfigure(caller: typeof headers, orgId: string) {
      const result = await request.get(`${api}/wizard/organizations/${orgId}/permissions`, { headers: caller });
      await expect(result).toBeOK();
      return (await result.json()).manageIdentityProviders;
    }
    expect(await canConfigure(manager, atlas.id)).toBe(true);
    expect(await canConfigure(manager, meridian.id)).toBe(false);
    expect(await canConfigure(reader, atlas.id)).toBe(false);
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

    await test.step("the provider alias selects the intended mapper target", async () => {
      const atlasProvider = await request.get(`${providers(atlas.id)}/${atlas.alias}`, { headers });
      await expect(atlasProvider).toBeOK();
      const siblingAlias: string = (await atlasProvider.json()).internalId;
      expect(siblingAlias).toEqual(expect.any(String));
      expect((await createProvider(headers, atlas.id, siblingAlias)).status()).toBe(201);

      const sibling = await request.get(`${providers(atlas.id)}/${siblingAlias}`, { headers });
      await expect(sibling).toBeOK();
      const { internalId, alias } = await sibling.json();
      expect(alias).toBe(siblingAlias);
      expect(internalId).not.toBe(siblingAlias);
      expect((await addMapper(headers, atlas.id, alias)).status()).toBe(201);
      expect(await savedMappers(internalId)).toEqual([
        expect.objectContaining({ name: "Department", identityProviderAlias: alias }),
      ]);
      expect(await savedMappers(atlas.alias)).toHaveLength(1);
    });

    await test.step("the organization endpoint declines mapper changes to a shared provider", async () => {
      const link = await request.post(`${api}/organizations/${atlas.id}/identity-providers`, {
        headers: { ...headers, "Content-Type": "application/json" }, data: JSON.stringify(meridian.alias),
      });
      expect(link.status()).toBe(204);
      expect((await addMapper(headers, atlas.id, meridian.alias)).status()).toBe(409);
      expect(await savedMappers(meridian.alias)).toEqual([]);
    });
  } finally {
    expect((await request.delete(api, { headers })).status()).toBe(204);
  }
});
