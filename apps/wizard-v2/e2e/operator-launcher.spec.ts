import { expect, mockNativeBootstrap, test } from "./fixtures/test";

test("a mounted native wizard uses the realm name for roles and encodes its API paths once", { tag: "@mock-oidc" }, async ({ page, baseURL }) => {
  const realm = "Atlas Café";
  const segment = encodeURIComponent(realm);
  const origin = new URL(baseURL!).origin;
  const mount = `/realms/${segment}/wizard/`;
  const admin = `/admin/realms/${segment}`;
  await page.route(url => url.pathname === mount, async route => {
    const shell = await route.fetch({ url: origin + "/" });
    await route.fulfill({ response: shell, body: (await shell.text()).replace("<head>", `<head><base href="${mount}">`) });
  });
  await page.route("**/keycloak.json", route => route.fulfill({ json: { realm: "master",
    "auth-server-url": origin, resource: "idp-wizard", organizationProvider: "keycloak" } }));
  await page.addInitScript(name => {
    (globalThis as { __WIZARD_MOCK_ID_TOKEN__?: unknown }).__WIZARD_MOCK_ID_TOKEN__ = {
      resource_access: { [name + "-realm"]: { roles: ["manage-identity-providers"] } },
    };
  }, realm);
  await page.route(url => url.pathname === admin + "/organizations", route =>
    route.fulfill({ json: [{ id: "atlas", name: "Atlas Manufacturing" }] }));
  await page.route(url => url.pathname === admin + "/wizard/organizations/atlas/permissions", route =>
    route.fulfill({ json: { manageIdentityProviders: false } }));
  await page.route(url => url.pathname === admin + "/wizard/organizations/atlas/setup-links", route =>
    route.fulfill({ status: 201, json: { url: origin + mount + "?org_id=atlas#setup=ticket", expiresAt: 2000000000 } }));
  await page.goto(mount + "?org_id=atlas");
  await expect(page.getByRole("button", { name: "Create SSO setup link" })).toBeEnabled();
  await page.getByRole("button", { name: "Create SSO setup link" }).click();
  await expect(page.getByRole("dialog")).toContainText("Atlas Manufacturing");
});

test("realm sign-in navigates directly without searching for realms or organizations", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const lookups: string[] = [];
  await page.route(origin + "/keycloak.json", route => route.fulfill({ json: {
    realm: "master", "auth-server-url": origin, resource: "idp-wizard", organizationProvider: "keycloak",
  } }));
  // Stop at the destination document so this test measures only the signed-out launcher's requests.
  await page.route("**/wizard/start/setup", route => route.fulfill({ contentType: "text/html", body: "<title>Sign in</title>" }));
  await page.route(/\/(?:admin\/realms\b|realms\/[^/]+\/wizard\/keycloak\.json)/, route => {
    lookups.push(route.request().url());
    return route.fulfill({ status: 404 });
  });
  await page.goto("/start");
  const name = page.getByRole("textbox", { name: "Realm name" });
  await name.fill("missing");
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in to your realm" }).click();
  await expect(page).toHaveURL(origin + "/realms/missing/wizard/start/setup");
  await page.goBack();
  await name.fill("atlas");
  await page.getByRole("button", { name: "Sign in to your realm" }).click();
  await expect(page).toHaveURL(origin + "/realms/atlas/wizard/start/setup");
  await page.evaluate(key => localStorage.setItem(key, "atlas"), `idp-wizard:login-realm:${origin}`);
  await page.goto("/start");
  await expect(page).toHaveURL(origin + "/realms/atlas/wizard/start/setup");
  expect(lookups).toEqual([]);
});

test("the platform picker uses target realm IdP roles and resets the selected organization", { tag: "@mock-oidc" }, async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/keycloak.json", route => route.fulfill({ json: { realm: "master",
    "auth-server-url": origin, resource: "idp-wizard", organizationProvider: "keycloak" } }));
  await page.addInitScript(() => {
    (globalThis as { __WIZARD_MOCK_ID_TOKEN__?: unknown }).__WIZARD_MOCK_ID_TOKEN__ = { resource_access: {
      "master-realm": { roles: ["manage-identity-providers"] },
      "atlas-realm": { roles: ["manage-identity-providers"] },
      "meridian-realm": { roles: ["manage-identity-providers"] },
      "other-realm": { roles: ["view-realm"] },
    } };
  });
  await page.route("**/admin/realms?*", route => route.fulfill({ json: [
    { realm: "master" }, { realm: "atlas", displayName: "Atlas Workforce" }, { realm: "meridian" }, { realm: "other" },
  ] }));
  await page.route("**/organizations?*", route => {
    const realm = new URL(route.request().url()).pathname.split("/")[3];
    return route.fulfill({ json: [{ id: realm, name: realm + " organization", enabled: true }] });
  });
  await page.goto("/start/setup");
  const realm = page.getByRole("combobox", { name: "Realm", exact: true });
  await expect(realm.getByRole("option")).toHaveCount(4);
  await expect(realm.getByRole("option", { name: "master", exact: true })).toHaveCount(1);
  await realm.selectOption({ label: "Atlas Workforce" });
  const org = page.getByRole("combobox", { name: "Organization", exact: true });
  await org.selectOption("atlas");
  const create = page.getByRole("button", { name: "Create SSO setup link" });
  await expect(create).toBeEnabled();
  await realm.selectOption("meridian");
  await expect(org.getByRole("option", { name: "meridian organization" })).toHaveCount(1);
  await expect(org).toHaveValue("");
  await expect(create).toBeDisabled();
});

test("without mapped roles the platform picker verifies access to each visible realm", { tag: "@mock-oidc" }, async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/keycloak.json", route => route.fulfill({ json: { realm: "master",
    "auth-server-url": origin, resource: "idp-wizard", organizationProvider: "keycloak" } }));
  await page.route("**/admin/realms?*", route => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    return route.fulfill({ json: [{ realm: "atlas" }, { realm: "other" }] });
  });
  await page.route("**/wizard/permissions", route => route.fulfill({
    status: route.request().url().includes("/realms/atlas/") ? 204 : 403,
  }));
  await page.goto("/start/setup");
  const realms = page.getByRole("combobox", { name: "Realm", exact: true });
  await expect(realms.getByRole("option")).toHaveCount(2);
  await expect(realms.getByRole("option", { name: "atlas" })).toHaveCount(1);
});

for (const realm of ["master", "atlas"]) {
  test(`an ordinary ${realm} account gets access guidance without seeing the directory`, { tag: "@mock-oidc" }, async ({ page, baseURL }) => {
    await page.route("**/keycloak.json", route => route.fulfill({ json: { realm,
      "auth-server-url": new URL(baseURL!).origin, resource: "idp-wizard", organizationProvider: "keycloak" } }));
    if (realm === "master") await page.addInitScript(() => {
      (globalThis as { __WIZARD_MOCK_ID_TOKEN__?: unknown }).__WIZARD_MOCK_ID_TOKEN__ = {
        resource_access: { "realm-management": { roles: ["manage-identity-providers"] } },
      };
    });
    await page.route("**/admin/realms?*", route => route.fulfill({ json: [{ realm: "master" }, { realm: "atlas" }] }));
    await page.route("**/wizard/permissions", route => route.fulfill({ status: 403 }));
    const orgRequests: string[] = [];
    await page.route("**/organizations?*", route => {
      orgRequests.push(route.request().url());
      return route.fulfill({ json: [{ id: "atlas", name: "Atlas Manufacturing" }] });
    });
    await page.goto("/start/setup");
    await expect(page.getByRole("alert")).toHaveText(realm === "master"
      ? "No realm is available for SSO setup with this account. Ask an administrator to check your manage-identity-providers role for the realm you need."
      : "Your account needs the manage-identity-providers role to administer SSO in this realm. Ask an administrator to grant it.");
    await expect(page.getByRole("main")).not.toContainText(/atlas/i);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    expect(await page.evaluate(key => localStorage.getItem(key), `idp-wizard:login-realm:${new URL(baseURL!).origin}`)).toBeNull();
    expect(orgRequests).toEqual([]);
  });
}

for (const [status, message] of [
  [401, "Sign in again to continue SSO setup."],
  [403, "You can’t list realms for SSO setup. Ask an administrator for access to the realm you need."],
] as const) {
  test(`a ${status} from the realm list explains how the operator can proceed`, { tag: "@mock-oidc" }, async ({ page, baseURL }) => {
    await page.route("**/keycloak.json", route => route.fulfill({ json: { realm: "master",
      "auth-server-url": new URL(baseURL!).origin, resource: "idp-wizard", organizationProvider: "keycloak" } }));
    await page.route("**/admin/realms?*", route => route.fulfill({ status }));
    await page.goto("/start/setup");
    await expect(page.getByRole("alert")).toHaveText(message);
    await expect(page.getByRole("combobox")).toHaveCount(0);
  });
}

test("the Phase Two deployment explains why the native setup-link page is unavailable", { tag: "@mock-oidc" }, async ({ page }) => {
  await page.goto("/start/setup");
  await expect(page.getByRole("alert")).toHaveText("This setup-link page is unavailable in this deployment.");
  await expect(page.getByRole("combobox")).toHaveCount(0);
});

for (const [status, message] of [
  [401, "Sign in again to continue SSO setup."],
  [404, "SSO setup is unavailable in this realm. Ask an administrator to check the wizard settings."],
  [503, "Setup is temporarily unavailable. Reload to try again."],
] as const) {
  test(`a ${status} from the permission service gives a recovery step without showing admin controls`, { tag: "@mock-oidc" }, async ({ page }) => {
    await mockNativeBootstrap(page);
    await page.route("**/wizard/permissions", route => route.fulfill({ status }));
    for (const path of ["/start/setup", "/", "/wizard/adfs/saml"]) {
      await page.goto(path);
      await expect(page.getByRole("alert")).toHaveText(message);
      await expect(page.getByRole("combobox")).toHaveCount(0);
      await expect(page.getByPlaceholder("Search providers...")).toHaveCount(0);
    }
  });
}

test("an authorized admin with an empty organization list sees an empty state", { tag: "@mock-oidc" }, async ({ page }) => {
  await mockNativeBootstrap(page);
  await page.route("**/organizations?*", route => route.fulfill({ json: [] }));
  await page.goto("/start/setup");
  await expect(page.getByRole("status")).toHaveText("No organizations are available for setup with this account.");
  await expect(page.getByRole("button", { name: "Switch account" })).toBeVisible();
  await expect(page.getByRole("combobox")).toHaveCount(0);
});
