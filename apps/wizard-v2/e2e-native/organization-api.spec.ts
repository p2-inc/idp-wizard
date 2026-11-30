import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("links a native organization IdP and rejects a duplicate alias", async ({ request }) => {
  const base = process.env.KC_BASE_URL ?? "http://localhost:8080";
  const descriptor = await request.get(`${base}/realms/master/wizard/keycloak.json`);
  await expect(descriptor).toBeOK();
  expect(await descriptor.json()).toMatchObject({ organizationProvider: "keycloak" });

  const login = await request.post(`${base}/realms/master/protocol/openid-connect/token`, {
    form: {
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KC_ADMIN_USER ?? "admin",
      password: process.env.KC_ADMIN_PASS ?? "admin",
    },
  });
  await expect(login).toBeOK();
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` };
  const realm = `wizard-test-${randomUUID()}`;
  const realms = `${base}/admin/realms`;
  const createdRealm = await request.post(realms, {
    headers,
    data: { realm, enabled: true, organizationsEnabled: true },
  });
  expect(createdRealm.status()).toBe(201);
  try {
    const api = `${realms}/${realm}`;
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
    expect((await request.delete(`${realms}/${realm}`, { headers })).status()).toBe(204);
  }
});
