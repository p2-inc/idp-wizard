import { expect, mockNativeBootstrap, test } from "./fixtures/test";

test.beforeEach(async ({ page }) => {
  await mockNativeBootstrap(page);
  await page.addInitScript(() => {
    (globalThis as { __WIZARD_MOCK_ID_TOKEN__?: unknown }).__WIZARD_MOCK_ID_TOKEN__ = {
      resource_access: { "realm-management": { roles: ["manage-identity-providers", "view-organizations"] } },
    };
  });
  await page.route("**/admin/realms/wizard/organizations?*", route => route.fulfill({ json: [
    { id: "retired", name: "Atlas Archive", enabled: false },
    { id: "atlas", name: "Atlas Manufacturing", enabled: true },
  ] }));
});

test("the operator selects an enabled organization once and creates its setup link", { tag: "@mock-oidc" }, async ({ page }) => {
  const link = "https://sso.example.org/realms/wizard/wizard/#setup=example";
  await page.route("**/wizard/organizations/atlas/permissions", route =>
    route.fulfill({ json: { manageIdentityProviders: false } }));
  await page.route("**/wizard/organizations/atlas/setup-links", route => {
    expect(route.request().method()).toBe("POST");
    return route.fulfill({ status: 201, json: { url: link, expiresAt: 1893456000 } });
  });
  await page.goto("/");
  const create = page.getByRole("button", { name: "Create SSO setup link" });
  await expect(create).toBeDisabled();
  await page.getByRole("button", { name: "Global (realm-wide)" }).click();
  await expect(page.getByRole("button", { name: /Atlas Archive/ })).toHaveCount(0);
  await Promise.all([
    page.waitForResponse("**/wizard/organizations/atlas/permissions"),
    page.getByRole("button", { name: /Atlas Manufacturing/ }).click(),
  ]);
  await create.click();
  const result = page.getByRole("dialog", { name: "SSO setup link for Atlas Manufacturing" });
  await expect(result.getByRole("textbox", { name: "Setup link" })).toHaveValue(link);
  await expect(result.getByRole("button", { name: "Copy link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(result).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByPlaceholder("Search providers...")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Not sure where to start?" })).toHaveCount(0);
});

test("copy feedback reflects the most recent clipboard attempt", { tag: "@mock-oidc" }, async ({ page }) => {
  await page.addInitScript(() => {
    let attempts = 0;
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText() {
        if (++attempts !== 2) throw new Error("Clipboard unavailable");
      },
    } });
  });
  await page.route("**/wizard/organizations/atlas/setup-links", route =>
    route.fulfill({ status: 201, json: { url: "https://sso.example.org/#setup=example", expiresAt: 1893456000 } }));
  await page.goto("/?org_id=atlas");
  await page.getByRole("button", { name: "Create SSO setup link" }).click();
  const dialog = page.getByRole("dialog");
  const copy = dialog.getByRole("button", { name: "Copy link", exact: true });
  await copy.click();
  await expect(dialog.getByRole("alert")).toContainText("copy it manually");
  await copy.click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Copied", exact: true }).click();
  await expect(copy).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("copy it manually");
});

test("a direct guide checks the selected organization's write permission before showing setup", { tag: "@mock-oidc" }, async ({ page }) => {
  await page.route("**/wizard/organizations/atlas/permissions", route =>
    route.fulfill({ json: { manageIdentityProviders: false } }));
  await page.goto("/wizard/adfs/saml?org_id=atlas");
  await expect(page.getByRole("alert")).toHaveText("You can’t configure identity providers for this organization. Ask an administrator for access.");
  await expect(page.getByRole("button", { name: /^Next/ })).toHaveCount(0);
  await expect(page).toHaveURL(/org_id=atlas$/);
});

for (const [status, notice] of [
  [401, "Sign in again to create a setup link."],
  [403, "You don’t have permission to create a setup link for this organization. Ask an administrator to check your manage-identity-providers role and your access to view this organization."],
] as const) {
  test(`a ${status} explains why the operator cannot issue a link`, { tag: "@mock-oidc" }, async ({ page }) => {
    await page.route("**/wizard/organizations/atlas/setup-links", route => route.fulfill({ status }));
    await page.goto("/?org_id=atlas");
    await page.getByRole("button", { name: "Create SSO setup link" }).click();
    await expect(page.getByRole("alert")).toHaveText(notice);
    await expect(page.getByRole("textbox", { name: "Setup link" })).toHaveCount(0);
  });
}

test("the issuer sees the realm's setup prerequisite when a link cannot be created", { tag: "@mock-oidc" }, async ({ page }) => {
  const errorMessage = "Delegated setup requires the built-in first broker login flow.";
  await page.route("**/wizard/organizations/atlas/setup-links", route =>
    route.fulfill({ status: 409, json: { errorMessage } }));
  await page.goto("/?org_id=atlas");
  await page.getByRole("button", { name: "Create SSO setup link" }).click();
  await expect(page.getByRole("alert")).toHaveText(errorMessage);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a failed link request lets the issuer try again", { tag: "@mock-oidc" }, async ({ page }) => {
  await page.route("**/wizard/organizations/atlas/setup-links", route => route.abort());
  await page.goto("/?org_id=atlas");
  const create = page.getByRole("button", { name: "Create SSO setup link" });
  await create.click();
  await expect(page.getByRole("alert")).toHaveText("Could not create the setup link. Try again.");
  await expect(create).toBeEnabled();
});
