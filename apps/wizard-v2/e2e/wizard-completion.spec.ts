import path from "path";
import { fileURLToPath } from "url";
import type { Page } from "@playwright/test";
import { test, expect, mockNativeBootstrap } from "./fixtures/test";
import type { WizardPage } from "./pages/WizardPage";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Wizard completion tests.
 *
 * Tests the full UI flow for each wizard protocol (SAML/OIDC/LDAP) from the
 * provider selector through to the final "created successfully" confirmation.
 *
 * These run in mock OIDC mode (no real Keycloak login required) but the Vite
 * server is started with VITE_OIDC_ISSUER_URI so the wizard runner can resolve
 * API URLs. All Keycloak API calls are intercepted with page.route() so the
 * tests are hermetic and fast.
 *
 * Mocked endpoints:
 *   POST .../identity-provider/import-config           -> validateMetadata
 *   POST .../identity-provider/instances               -> createIdp
 *   POST .../identity-provider/instances/{id}/mappers  -> addMappers
 *   POST .../components                                 -> createComponent (LDAP)
 *   POST .../testLDAPConnection                         -> testLdapConnection
 */

const SAML_METADATA_FILE = path.join(
  __dirname,
  "fixtures",
  "test-saml-metadata.xml"
);

// Mock response bodies
const MOCK_SAML_IMPORT_CONFIG = {
  entityId: "https://test-idp.example.com",
  singleSignOnServiceUrl: "https://test-idp.example.com/sso/saml",
  singleSignOnServiceBinding:
    "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
  nameIDPolicyFormat:
    "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
  signingCertificate: "MIIBkTCB+wIJAJ==",
};

const MOCK_OIDC_IMPORT_CONFIG = {
  issuer: "https://test.auth0.com/",
  authorizationUrl: "https://test.auth0.com/authorize",
  tokenUrl: "https://test.auth0.com/oauth/token",
  userInfoUrl: "https://test.auth0.com/userinfo",
  jwksUrl: "https://test.auth0.com/.well-known/jwks.json",
};

const MOCK_IDP_CREATED = { id: "mock-idp-id", alias: "test-alias" };
const MOCK_MAPPER_CREATED = { id: "mock-mapper-id" };
const MOCK_COMPONENT_CREATED = { id: "mock-component-id" };
const MOCK_LDAP_CONNECTION_OK = { result: "Success" };

async function mockSetupLink(page: Page, alias: string) {
  await page.route("**/keycloak.json", route => route.fulfill({ json: {
    realm: "wizard", "auth-server-url": new URL(route.request().url()).origin,
    resource: "idp-wizard", organizationProvider: "keycloak",
  } }));
  await page.route("**/realms/wizard/wizard/setup/exchange", route => {
    if (route.request().postDataJSON().ticket === "replayed-ticket") return route.fulfill({ status: 401 });
    expect(route.request().postDataJSON()).toEqual({ ticket: "one-use-ticket" });
    return route.fulfill({ json: { sessionToken: "setup-session", organizationId: "atlas",
      organizationName: "Atlas Manufacturing", alias, expiresAt: Date.now() / 1000 + 600 } });
  });
}

for (const failure of ["offline", "unavailable"]) {
  test(`setup link exchange ${failure} offers recovery without replaying the ticket`, async ({ page }) => {
    await mockSetupLink(page, "sso-atlas");
    let exchanges = 0;
    await page.route("**/setup/exchange", route => {
      exchanges++;
      return failure === "offline" ? route.abort() : route.fulfill({ status: 503 });
    });
    await page.goto("/?org_id=atlas#setup=one-use-ticket");
    await expect(page.getByRole("heading", { name: "Couldn’t open SSO setup" })).toBeVisible();
    await expect(page.getByText(/reopen the original link from the sender/i)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/open your original setup link/i)).toBeVisible();
    expect(exchanges).toBe(1);
  });
}

test("opening the operator page with a customer link returns to its organization’s setup", async ({ page }) => {
  await mockSetupLink(page, "sso-atlas");
  const adminRequests: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.includes("/admin/realms")) adminRequests.push(request.url());
  });
  await page.goto("/start/setup?org_id=atlas#setup=one-use-ticket");
  await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create SSO setup link" })).toHaveCount(0);
  expect(adminRequests).toEqual([]);
});

test("an expired customer session asks the sender for a new link during setup and after refresh", async ({ page, wizard }) => {
  await mockSetupLink(page, "sso-atlas");
  await page.goto("/wizard/auth0/saml?org_id=atlas#setup=one-use-ticket");
  await wizard.clickNext();
  await wizard.uploadFile(/Metadata File/i, SAML_METADATA_FILE);
  await page.clock.setFixedTime(new Date(Date.now() + 11 * 60 * 1000));
  await wizard.submitForm(/Validate File/i);
  await wizard.waitForError("You can’t continue setup with this link. Ask the sender for a new one.");
  await page.reload();
  await expect(page.getByText("Your setup session has expired. Ask the sender for a new link.")).toBeVisible();
});

test("setup links omit Login.gov from search and direct routes", { tag: "@mock-oidc" }, async ({ page }) => {
  await page.route("**/keycloak.json", route => route.fulfill({ json: {
    realm: "wizard", "auth-server-url": new URL(route.request().url()).origin, resource: "idp-wizard",
  } }));
  await page.route("**/wizard/config.json", route => route.fulfill({ json: {} }));
  await page.goto("/wizard/logingov/oidc");
  await page.getByRole("heading", { name: "Register an Application" }).waitFor();

  await mockSetupLink(page, "atlas-oidc");
  await page.goto("/wizard/logingov/oidc?org_id=atlas#setup=one-use-ticket");
  await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toBeVisible();
  await page.getByPlaceholder("Search providers...").fill("Login.gov");
  await expect(page.getByRole("button", { name: /Login\.gov/i })).toHaveCount(0);
  await page.goto("/wizard/logingov?org_id=atlas&setup=link");
  await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toBeVisible();
});

test("a URL-only SAML setup guide directs the recipient to the generic metadata upload", async ({ page, wizard }) => {
  const metadata = "https://directory.atlas.example/metadata";
  await mockSetupLink(page, "atlas-saml");
  await page.route(metadata, route => route.abort());
  await page.route("**/wizard/setup/identity-providers/import-config", route => {
    expect(route.request().headers()["x-wizard-session"]).toBe("setup-session");
    return route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG });
  });
  await page.goto("/wizard/entraid/saml?org_id=atlas#setup=one-use-ticket");
  await wizard.clickNext();
  await wizard.fillTextField("Metadata URL", metadata);
  await wizard.submitForm("Validate URL");
  await wizard.waitForError(/SAML under Generic.*Metadata File/);
  await wizard.goHome();
  await page.getByRole("button", { name: /^SAML\b/ }).click();
  await wizard.clickNext();
  await page.getByRole("tab", { name: "Metadata File" }).click();
  await wizard.uploadFile("Metadata File", SAML_METADATA_FILE);
  await wizard.submitForm("Validate File");
  await expect(wizard.nextButton).toBeEnabled();
});

// ── SAML wizard ─────────────────────────────────────────────────────────────

/** Walks the Auth0 SAML wizard up to (but not through) the confirmation step. */
async function goToSamlConfirmation(
  page: import("@playwright/test").Page,
  wizard: import("./pages/WizardPage").WizardPage,
  url = "/wizard/auth0/saml",
) {
  await page.goto(url);
  await wizard.waitForStep(/Create a SAML Application/i);
  await wizard.clickNext();
  await wizard.waitForStep(/Upload Identity Provider Metadata/i);
  await wizard.uploadFile(/Metadata File/i, SAML_METADATA_FILE);
  await wizard.submitForm(/Validate File/i);
  await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
  await wizard.clickNext();
  await wizard.waitForStep(/Configure Attribute Mapping/i);
  await wizard.clickNext();
  await wizard.waitForStep(/Configure User Access/i);
  await wizard.clickNext();
  await wizard.waitForStep(/Confirmation/i);
}

test.describe("Instruction text formatting", () => {
  test("renders **bold** UI labels as <strong> without literal asterisks", async ({
    page,
    wizard,
  }) => {
    await page.goto("/wizard/auth0/saml");
    await wizard.waitForStep(/Create a SAML Application/i);

    // "In the Auth0 Dashboard, go to **Applications** and select **Create Application**."
    await expect(
      page.locator("strong", { hasText: /^Create Application$/ }),
    ).toBeVisible();
    await expect(page.getByText("**", { exact: false })).toHaveCount(0);
  });
});

test.describe("SAML wizard — Auth0", () => {
  test.beforeEach(async ({ page }) => {
    // Intercept Keycloak admin API calls
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG })
    );
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 201, json: MOCK_IDP_CREATED })
    );
    await page.route("**/identity-provider/instances/*/mappers", (route) =>
      route.fulfill({ status: 201, json: MOCK_MAPPER_CREATED })
    );
  });

  test("completes the full SAML flow", async ({ page, wizard }) => {
    await page.goto("/wizard/auth0/saml");

    // Step 1 — Create SAML Application (copy blocks, no user input needed)
    await wizard.waitForStep(/Create a SAML Application/i);
    await expect(page.getByText("ACS URL", { exact: true })).toBeVisible();
    await expect(page.getByText("Entity ID", { exact: true })).toBeVisible();
    await wizard.clickNext();

    // Step 2 — Upload Identity Provider Metadata
    await wizard.waitForStep(/Upload Identity Provider Metadata/i);
    await wizard.uploadFile(/Metadata File/i, SAML_METADATA_FILE);
    await wizard.submitForm(/Validate File/i);
    await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
    await wizard.clickNext();

    // Step 3 — Configure Attribute Mapping (display-only)
    await wizard.waitForStep(/Configure Attribute Mapping/i);
    await expect(page.getByText("username", { exact: true })).toBeVisible();
    await wizard.clickNext();

    // Step 4 — Configure User Access (display-only)
    await wizard.waitForStep(/Configure User Access/i);
    await wizard.clickNext();

    // Step 5 — Confirmation
    await wizard.waitForStep(/Confirmation/i);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await wizard.waitForSuccess(/SAML Identity Provider created successfully/i);
  });

  test("offers a test-login link when the new IdP is pending validation", async ({
    page,
    wizard,
  }) => {
    // GET of the created IdP reports it as awaiting validation
    await page.route(/\/identity-provider\/instances\/[^/]+$/, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              alias: "test-alias",
              config: { "home.idp.discovery.validationPending": "true" },
            },
          })
        : route.fallback(),
    );
    await goToSamlConfirmation(page, wizard);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await wizard.waitForSuccess(/SAML Identity Provider created successfully/i);

    const link = page.getByRole("link", { name: /Test your login/i });
    await expect(link).toBeVisible();
    const href = new URL((await link.getAttribute("href"))!);
    expect(href.pathname).toMatch(/\/protocol\/openid-connect\/auth$/);
    expect(href.searchParams.get("client_id")).toBe("idp-tester");
    expect(href.searchParams.get("kc_idp_hint")).toMatch(/^auth0-saml-/);
  });

  test("defaults the IdP display name to the wizard title", async ({
    page,
    wizard,
  }) => {
    await goToSamlConfirmation(page, wizard);

    const displayName = page.getByLabel("Display name");
    await expect(displayName).toHaveValue("Auth0 SAML");

    const createRequest = page.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        /\/identity-provider\/instances$/.test(new URL(req.url()).pathname),
    );
    await wizard.confirm(/Create SAML Identity Provider/i);
    const body = (await createRequest).postDataJSON();
    expect(body.displayName).toBe("Auth0 SAML");
    expect(body.alias).toMatch(/^auth0-saml-/);
    await wizard.waitForSuccess(/SAML Identity Provider created successfully/i);
    await expect(displayName).toBeDisabled();
  });

  test("sends an edited display name, falling back to the alias when blank", async ({
    page,
    wizard,
  }) => {
    await goToSamlConfirmation(page, wizard);

    const displayName = page.getByLabel("Display name");
    await displayName.fill("  Acme Okta SSO  ");
    let createRequest = page.waitForRequest((req) =>
      /\/identity-provider\/instances$/.test(new URL(req.url()).pathname),
    );
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 409, json: {} }),
    );
    await wizard.confirm(/Create SAML Identity Provider/i);
    expect((await createRequest).postDataJSON().displayName).toBe(
      "Acme Okta SSO",
    );

    // Creation failed, so the field is still editable; a blank value must not
    // produce an IdP with an empty name.
    await displayName.fill("");
    createRequest = page.waitForRequest((req) =>
      /\/identity-provider\/instances$/.test(new URL(req.url()).pathname),
    );
    await wizard.confirm(/Create SAML Identity Provider/i);
    const body = (await createRequest).postDataJSON();
    expect(body.displayName).toBe(body.alias);
  });

  test("back navigation returns to previous step", async ({ page, wizard }) => {
    await page.goto("/wizard/auth0/saml");
    await wizard.waitForStep(/Create a SAML Application/i);
    await wizard.clickNext();
    await wizard.waitForStep(/Upload Identity Provider Metadata/i);
    await wizard.clickBack();
    await wizard.waitForStep(/Create a SAML Application/i);
  });

  test("next is disabled until metadata is validated", async ({
    page,
    wizard,
  }) => {
    await page.goto("/wizard/auth0/saml");
    await wizard.clickNext();
    await wizard.waitForStep(/Upload Identity Provider Metadata/i);
    // Next should be disabled or absent before validation
    await expect(wizard.nextButton).toBeDisabled();
  });
});

// ── Metadata validation errors ──────────────────────────────────────────────

test.describe("SAML metadata validation errors — Auth0", () => {
  async function validateWith(
    page: Page,
    wizard: WizardPage,
  ) {
    await page.goto("/wizard/auth0/saml");
    await wizard.waitForStep(/Create a SAML Application/i);
    await wizard.clickNext();
    await wizard.waitForStep(/Upload Identity Provider Metadata/i);
    await wizard.uploadFile(/Metadata File/i, SAML_METADATA_FILE);
    await wizard.submitForm(/Validate File/i);
  }

  test("403 shows a permission error instead of the file hint", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ status: 403, json: { error: "unknown_error" } })
    );
    await validateWith(page, wizard);
    await expect(
      page.getByText(
        /don't have permission to manage identity providers for this realm/i
      )
    ).toBeVisible();
    await expect(page.getByText(/manage-identity-providers/)).toBeVisible();
    await expect(page.getByText(/Check the file/i)).toHaveCount(0);
    await expect(wizard.nextButton).toBeDisabled();
  });

  test("4xx with a server message shows that message", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({
        status: 400,
        json: { errorMessage: "Invalid SAML metadata: missing IDPSSODescriptor" },
      })
    );
    await validateWith(page, wizard);
    await expect(
      page.getByText("Invalid SAML metadata: missing IDPSSODescriptor")
    ).toBeVisible();
  });

  test("5xx falls back to the wizard's error message", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ status: 500, body: "<html>Internal error</html>" })
    );
    await validateWith(page, wizard);
    await expect(
      page.getByText("Validation failed. Check the file and try again.")
    ).toBeVisible();
  });

  test("network failure shows a retry message", async ({ page, wizard }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.abort("connectionrefused")
    );
    await validateWith(page, wizard);
    await expect(page.getByText(/Could not reach the server/i)).toBeVisible();
  });
});

// ── IdP creation errors ─────────────────────────────────────────────────────

test.describe("SAML IdP creation errors — Auth0", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG })
    );
  });

  test("409 says the identity provider already exists", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({
        status: 409,
        json: { errorMessage: "Identity Provider auth0-saml-x already exists" },
      })
    );
    await goToSamlConfirmation(page, wizard);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await expect(
      page.getByText(
        /identity provider with this alias already exists in this realm/i
      )
    ).toBeVisible();
    await expect(page.getByText(/permission/i)).toHaveCount(0);
  });

  test("403 shows a permission error, not an already-exists error", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 403, json: { error: "HTTP 403 Forbidden" } })
    );
    await goToSamlConfirmation(page, wizard);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await expect(
      page.getByText(
        /don't have permission to manage identity providers for this realm/i
      )
    ).toBeVisible();
    await expect(page.getByText(/already/i)).toHaveCount(0);
  });

  for (const denied of ["provider", "mapper"]) {
    test(`native organization ${denied} 403 identifies the denied action`, { tag: "@mock-oidc" }, async ({ page, wizard }) => {
      await mockNativeBootstrap(page);
      const providers = "**/wizard/organizations/native-acme/identity-providers";
      await page.route(providers, (route) =>
        route.fulfill({ status: denied === "provider" ? 403 : 201, json: {} }));
      await page.route(`${providers}/*`, (route) => route.fulfill({ json: {} }));
      await page.route(`${providers}/*/mappers`, (route) =>
        route.fulfill({ status: 403, json: {} }));
      await goToSamlConfirmation(page, wizard, "/wizard/auth0/saml?org_id=native-acme");
      await wizard.confirm(/Create SAML Identity Provider/i);
      const action = denied === "provider" ? "add an identity provider" : "add a mapper";
      await expect(page.getByText(`You don’t have permission to ${action} for this organization. Ask an administrator for access.`)).toBeVisible();
    });
  }

  test("5xx falls back to the wizard's error message", async ({
    page,
    wizard,
  }) => {
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 500, body: "<html>Internal error</html>" })
    );
    await goToSamlConfirmation(page, wizard);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await expect(
      page.getByText("Error creating Identity Provider. Please try again.")
    ).toBeVisible();
    await expect(page.getByText(/already/i)).toHaveCount(0);
  });
});

// ── OIDC wizard ─────────────────────────────────────────────────────────────

test.describe("OIDC wizard — Auth0", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ json: MOCK_OIDC_IMPORT_CONFIG })
    );
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 201, json: MOCK_IDP_CREATED })
    );
  });

  test("completes the full OIDC flow", async ({ page, wizard }) => {
    await page.goto("/wizard/auth0/oidc");

    // Step 1 — Create Application (informational)
    await wizard.waitForStep(/Create an Application/i);
    await wizard.clickNext();

    // Step 2 — Domain & Credentials
    await wizard.waitForStep(/Domain & Credentials/i);
    await wizard.fillTextField(/Auth0 Domain/i, "test.auth0.com");
    await wizard.fillTextField(/Client ID/i, "mock-client-id");
    await wizard.fillTextField(/Client Secret/i, "mock-client-secret");
    await wizard.submitForm(/Verify & Save/i);
    await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
    await wizard.clickNext();

    // Step 3 — Configure Redirect URI (copy block)
    await wizard.waitForStep(/Configure Redirect URI/i);
    await expect(page.getByText("Redirect URI", { exact: true })).toBeVisible();
    await wizard.clickNext();

    // Step 4 — Confirmation
    await wizard.waitForStep(/Confirmation/i);
    await wizard.confirm(/Create.*Identity Provider/i);
    await wizard.waitForSuccess(/Identity Provider created successfully/i);
  });

  test("manual OIDC setup sends the issuer and signing keys for the assigned link", async ({ page, wizard }) => {
    const alias = "atlas-oidc";
    const providers = "**/wizard/setup/identity-providers";
    const issuer = "https://directory.atlas.example";
    await mockSetupLink(page, alias);
    await page.route(providers + "/import-config", route => {
      expect(route.request().postDataJSON()).toMatchObject({ issuer, jwksUrl: issuer + "/keys" });
      return route.fulfill({ json: { ...MOCK_OIDC_IMPORT_CONFIG, issuer, jwksUrl: issuer + "/keys" } });
    });
    await page.route(providers, route => {
      expect(route.request().headers()["x-wizard-session"]).toBe("setup-session");
      expect(route.request().postDataJSON()).toMatchObject({
        alias, providerId: "oidc", config: { issuer, jwksUrl: issuer + "/keys", clientId: "web" },
      });
      if (route.request().postDataJSON().displayName === "Changed name")
        return route.fulfill({ status: 409, json: { errorMessage: "The connection already exists with different settings." } });
      return route.fulfill({ status: 201 });
    });
    await page.goto("/wizard/openid/oidc?org_id=atlas#setup=one-use-ticket");
    await expect(page.getByText(new RegExp(`/broker/${alias}/endpoint`))).toBeVisible();
    await wizard.clickNext();
    await page.getByRole("tab", { name: "Manual Configuration" }).click();
    await wizard.fillTextField("Authorization URL", issuer + "/authorize");
    await wizard.fillTextField("Token URL", issuer + "/token");
    await wizard.fillTextField("Issuer", issuer);
    await wizard.fillTextField("Signing keys URL (JWKS)", issuer + "/keys");
    await wizard.submitForm("Save Configuration");
    await wizard.clickNext();
    await wizard.fillTextField("Client ID", "web");
    await wizard.fillTextField("Client Secret", "fixture-secret");
    await wizard.submitForm("Save Credentials");
    await wizard.clickNext();
    await wizard.clickNext();
    const displayName = page.getByLabel("Display name");
    await displayName.fill("Changed name");
    await wizard.confirm("Create OIDC Identity Provider");
    await wizard.waitForError("The connection already exists with different settings.");
    await displayName.fill("Generic OpenID Connect");
    await wizard.confirm("Create OIDC Identity Provider");
    await wizard.waitForSuccess(/created successfully/i);
  });

  test("a setup link imports discovery from the browser without sending its session to the directory", async ({ page, wizard }) => {
    const discovery = "https://directory.atlas.example/.well-known/openid-configuration";
    await mockSetupLink(page, "atlas-oidc");
    let oversized = true;
    await page.route(discovery, async route => {
      const headers = await route.request().allHeaders();
      for (const key of ["authorization", "cookie", "referer", "x-wizard-session"]) expect(headers[key]).toBeUndefined();
      return route.fulfill({ body: oversized ? "x".repeat(1024 * 1024 + 1) : '{"issuer":"https://directory.atlas.example"}',
        headers: { "access-control-allow-origin": "*" } });
    });
    let uploads = 0;
    await page.route("**/wizard/setup/identity-providers/import-config", route => {
      uploads++;
      expect(route.request().headers()["x-wizard-session"]).toBe("setup-session");
      expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
      expect(route.request().postData()).toContain('{"issuer":"https://directory.atlas.example"}');
      return route.fulfill({ json: MOCK_OIDC_IMPORT_CONFIG });
    });
    await page.goto("/wizard/openid/oidc?org_id=atlas#setup=one-use-ticket");
    await wizard.clickNext();
    await page.getByRole("textbox", { name: /Discovery URL/ }).fill(discovery);
    await wizard.submitForm("Fetch Configuration");
    await wizard.waitForError(/Use the generic OpenID guide to enter endpoints manually/);
    expect(uploads).toBe(0);
    oversized = false;
    await wizard.submitForm("Fetch Configuration");
    await expect(wizard.nextButton).toBeEnabled();
    expect(uploads).toBe(1);
  });
});

// ── LDAP wizard ─────────────────────────────────────────────────────────────

test.describe("LDAP wizard — Okta", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/testLDAPConnection", (route) =>
      route.fulfill({ json: MOCK_LDAP_CONNECTION_OK })
    );
    await page.route("**/components", (route) =>
      route.fulfill({ status: 201, json: MOCK_COMPONENT_CREATED })
    );
  });

  test("completes the full LDAP flow", async ({ page, wizard }) => {
    await page.goto("/wizard/okta/ldap");

    // Step 1 — LDAP Server Config + connection test
    await wizard.waitForStep(/Enable LDAP Interface/i);
    await wizard.fillTextField(/LDAP Host/i, "test-org.ldap.okta.com");
    await wizard.fillTextField(/SSL Port/i, "636");
    await wizard.fillTextField(/Base DN/i, "dc=test-org,dc=okta,dc=com");
    await wizard.fillTextField(/Users DN/i, "ou=users,dc=test-org,dc=okta,dc=com");
    await wizard.submitForm(/Test Connection/i);
    await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
    await wizard.clickNext();

    // Step 2 — Bind Credentials + auth test
    await wizard.waitForStep(/LDAP Authentication/i);
    await wizard.fillTextField(/Bind DN/i, "uid=admin,dc=test-org,dc=okta,dc=com");
    await wizard.fillTextField(/Bind Password/i, "mock-password");
    await wizard.submitForm(/Test Authentication/i);
    await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
    await wizard.clickNext();

    // Step 3 — Confirmation
    await wizard.waitForStep(/Confirmation/i);
    await wizard.confirm(/Create LDAP User Federation/i);
    await wizard.waitForSuccess(/LDAP User Federation created successfully/i);
  });
});

// ── Generic SAML wizard ──────────────────────────────────────────────────────

test.describe("Generic SAML wizard", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG })
    );
    await page.route("**/identity-provider/instances", (route) =>
      route.fulfill({ status: 201, json: MOCK_IDP_CREATED })
    );
    await page.route("**/identity-provider/instances/*/mappers", (route) =>
      route.fulfill({ status: 201, json: MOCK_MAPPER_CREATED })
    );
  });

  test("navigates to generic SAML from provider selector", async ({
    providerSelector,
    wizard,
    page,
  }) => {
    await providerSelector.goto();
    // The generic SAML row is named "SAML" under the "Generic" heading; anchor
    // the match so provider rows that merely carry a "saml" badge don't match.
    await providerSelector.selectProvider(/^SAML\b/);
    // Generic SAML offers SP- and IdP-initiated setup, so the picker shows first.
    await expect(page).toHaveURL(/\/wizard\/saml(\?|$)/);
    await wizard.selectProtocol(/^SAML Security Assertion/i);
    await expect(page).toHaveURL(/\/wizard\/saml\/saml(\?|$)/);
    await wizard.waitForStep(/.+/); // any step title = wizard rendered
  });
});

// ── hideOnLogin (#290) and showInAccountConsole (#326) depend on IdP scope ───

test.describe("hideOnLogin and showInAccountConsole follow IdP scope", () => {
  // Drives the Auth0 SAML wizard to the confirm step and submits it.
  async function completeAuth0Saml(
    page: Page,
    wizard: WizardPage,
    url: string,
  ) {
    await page.goto(url);
    await wizard.waitForStep(/Create a SAML Application/i);
    await wizard.clickNext();
    await wizard.waitForStep(/Upload Identity Provider Metadata/i);
    await wizard.uploadFile(/Metadata File/i, SAML_METADATA_FILE);
    await wizard.submitForm(/Validate File/i);
    await expect(wizard.nextButton).toBeEnabled({ timeout: 5_000 });
    await wizard.clickNext();
    await wizard.waitForStep(/Configure Attribute Mapping/i);
    await wizard.clickNext();
    await wizard.waitForStep(/Configure User Access/i);
    await wizard.clickNext();
    await wizard.waitForStep(/Confirmation/i);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await wizard.waitForSuccess(/SAML Identity Provider created successfully/i);
  }

  test("realm-wide IdP is created with hideOnLogin=false and no showInAccountConsole", async ({
    page,
    wizard,
  }) => {
    let createBody: Record<string, unknown> | null = null;
    await page.route("**/identity-provider/import-config", (route) =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG })
    );
    await page.route("**/identity-provider/instances", (route) => {
      createBody = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: MOCK_IDP_CREATED });
    });
    await page.route("**/identity-provider/instances/*/mappers", (route) =>
      route.fulfill({ status: 201, json: MOCK_MAPPER_CREATED })
    );

    await completeAuth0Saml(page, wizard, "/wizard/auth0/saml");

    expect(createBody).not.toBeNull();
    expect(createBody!.hideOnLogin).toBe(false);
    // Realm-wide IdPs keep Keycloak's default (ALWAYS).
    expect(createBody!.config).not.toHaveProperty("showInAccountConsole");
  });

  test("native organization SAML uses realm metadata import and scoped provider writes", { tag: "@mock-oidc" }, async ({
    page, wizard,
  }) => {
    const orgId = "native-acme";
    await mockNativeBootstrap(page);
    // Optional realm settings may be unavailable without changing the API backend.
    await page.route("**/wizard/config.json", route => route.fulfill({ status: 503 }));
    await page.addInitScript(() => {
      Object.assign(globalThis, { __WIZARD_MOCK_ID_TOKEN__: {
        resource_access: { "realm-management": { roles: ["manage-identity-providers"] } },
      } });
    });
    await page.route("**/identity-provider/import-config", route =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG }));
    const scoped = `**/wizard/organizations/${orgId}/identity-providers`;
    const operations: string[] = [];
    await page.route(scoped, route => {
      expect(route.request().method()).toBe("POST");
      operations.push("create");
      return route.fulfill({ status: 201, json: MOCK_IDP_CREATED });
    });
    await page.route(`${scoped}/*`, route => route.fulfill({ json: MOCK_IDP_CREATED }));
    await page.route(`${scoped}/*/mappers`, route => {
      operations.push("mapper");
      return route.fulfill({ status: 201, json: MOCK_MAPPER_CREATED });
    });

    await completeAuth0Saml(page, wizard, `/wizard/auth0/saml?org_id=${orgId}`);
    expect(operations[0]).toBe("create");
    await expect.poll(() => operations.includes("mapper")).toBe(true);
  });

  test("a native setup link exchanges once and completes its assigned connection after a mapper retry", { tag: "@mock-oidc" }, async ({ page, wizard }) => {
    const org = "atlas";
    const alias = "atlas-assigned";
    const setup = "**/realms/wizard/wizard/setup";
    const exchanged: string[] = [];
    const mappers = new Set<string>();
    let failMapper = true;
    const unexpected: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/setup/exchange")) exchanged.push(request.postDataJSON().ticket);
      if (path.includes("/admin/") || path.includes("/protocol/openid-connect/")) unexpected.push(path);
      if (request.headers()["x-wizard-session"] && !path.startsWith("/realms/wizard/wizard/setup/identity-providers"))
        unexpected.push(path);
    });
    await mockSetupLink(page, alias);
    await page.route(`${setup}/identity-providers**`, route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      expect(request.headers()["x-wizard-session"]).toBe("setup-session");
      expect(request.headers().authorization).toBeUndefined();
      if (path.endsWith("/import-config")) return route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG });
      if (request.method() === "GET") return route.fulfill({ json: { alias } });
      if (path.endsWith("/mappers")) {
        expect(path).toContain(`/${alias}/`);
        const name = request.postDataJSON().name;
        if (failMapper && mappers.size === 1) {
          failMapper = false;
          return route.fulfill({ status: 503 });
        }
        mappers.add(name);
      } else {
        expect(request.postDataJSON().alias).toBe(alias);
      }
      return route.fulfill({ status: 201, json: {} });
    });
    await page.goto(`/?org_id=${org}#setup=one-use-ticket`);
    await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    const atlasUrl = page.url();
    await page.goto("/?org_id=atlas#setup=replayed-ticket");
    await expect(page.getByText(/This setup link is invalid, expired, or already opened/)).toBeVisible();
    await page.reload();
    await expect(page.getByText(/open your original setup link/i)).toBeVisible();
    await page.goto(atlasUrl);
    await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toBeVisible();
    await page.getByPlaceholder("Search providers...").fill("Auth0");
    await page.getByRole("button", { name: /Auth0/ }).click();
    await page.getByRole("button", { name: /^SAML / }).click();
    await wizard.waitForStep(/Create a SAML Application/i);
    expect(new URL(page.url()).searchParams.get("setup")).toBe("link");
    await goToSamlConfirmation(page, wizard, page.url());
    await wizard.confirm(/Create SAML Identity Provider/i);
    await wizard.waitForError(/try this step again in this tab/i);
    await expect(page.getByText(/SAML Identity Provider created successfully/i)).toHaveCount(0);
    await wizard.confirm(/Create SAML Identity Provider/i);
    await wizard.waitForSuccess(/SAML Identity Provider created successfully/i);
    expect(mappers.size).toBe(4);
    expect(exchanged).toEqual(["one-use-ticket", "replayed-ticket"]);
    expect(unexpected).toEqual([]);
    const operatorRequest = page.waitForRequest(request => request.url().includes("/admin/realms/"));
    await page.goto(`/?org_id=${org}`);
    expect((await operatorRequest).headers().authorization).toMatch(/^Bearer /);
    await expect(page.getByText("Set up SSO for Atlas Manufacturing")).toHaveCount(0);
  });

  test("org-scoped IdP is created with hideOnLogin=true and showInAccountConsole=WHEN_LINKED", async ({
    page,
    wizard,
  }) => {
    const orgId = "test-org-id";
    let createBody: Record<string, unknown> | null = null;
    await page.route(`**/orgs/${orgId}/idps/import-config`, (route) =>
      route.fulfill({ json: MOCK_SAML_IMPORT_CONFIG })
    );
    await page.route(`**/orgs/${orgId}/idps`, (route) => {
      createBody = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: MOCK_IDP_CREATED });
    });
    await page.route(`**/orgs/${orgId}/idps/*/mappers`, (route) =>
      route.fulfill({ status: 201, json: MOCK_MAPPER_CREATED })
    );

    await completeAuth0Saml(page, wizard, `/wizard/auth0/saml?org_id=${orgId}`);

    expect(createBody).not.toBeNull();
    expect(createBody!.hideOnLogin).toBe(true);
    // Only users linked to the org's IdP see it in the account console.
    expect(createBody!.config).toMatchObject({
      ...MOCK_SAML_IMPORT_CONFIG,
      showInAccountConsole: "WHEN_LINKED",
    });
  });
});

// ── Provider selector -> wizard navigation ───────────────────────────────────

test.describe("all providers load their wizards", () => {
  const singleProtocolProviders: Array<{ id: string; protocol: string }> = [
    { id: "adfs", protocol: "saml" },
    { id: "aws", protocol: "saml" },
    { id: "cloudflare", protocol: "saml" },
    { id: "cyberark", protocol: "saml" },
    { id: "duo", protocol: "saml" },
    { id: "google", protocol: "saml" },
    { id: "jumpcloud", protocol: "saml" },
    { id: "lastpass", protocol: "saml" },
    { id: "entraid", protocol: "saml" },
    { id: "onelogin", protocol: "saml" },
    { id: "oracle", protocol: "saml" },
    { id: "pingone", protocol: "saml" },
    { id: "saml", protocol: "saml" },
    { id: "saml", protocol: "saml-idp-initiated" },
    { id: "openid", protocol: "oidc" },
    { id: "ldap", protocol: "ldap" },
  ];

  for (const { id, protocol } of singleProtocolProviders) {
    test(`${id}/${protocol} wizard loads without error`, async ({
      page,
      wizard,
    }) => {
      await page.goto(`/wizard/${id}/${protocol}`);
      // The wizard runner should render a heading — any step title is enough
      await wizard.waitForStep(/.+/);
      // No uncaught errors (Playwright fails on uncaught exceptions by default)
    });
  }

  const multiProtocolProviders = [
    { id: "auth0", protocols: ["saml", "oidc"] },
    { id: "okta", protocols: ["saml", "ldap"] },
    { id: "salesforce", protocols: ["saml", "oidc"] },
  ];

  for (const { id, protocols } of multiProtocolProviders) {
    for (const protocol of protocols) {
      test(`${id}/${protocol} wizard loads without error`, async ({
        page,
        wizard,
      }) => {
        await page.goto(`/wizard/${id}/${protocol}`);
        await wizard.waitForStep(/.+/);
      });
    }
  }
});
