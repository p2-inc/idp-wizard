# Identity Provider and Directory Sync setup wizards for Keycloak

<!-- phasetwo:banner:start - managed by p2-inc/shared-github-actions, edit there -->
[![build](https://img.shields.io/github/actions/workflow/status/p2-inc/idp-wizard/ci.yml?branch=main&label=build)](https://github.com/p2-inc/idp-wizard/actions/workflows/ci.yml) [![Maven Central](https://img.shields.io/maven-central/v/io.phasetwo/phasetwo-idp-wizard?label=maven%20central)](https://central.sonatype.com/artifact/io.phasetwo/phasetwo-idp-wizard) [![license](https://img.shields.io/badge/license-ELv2-blue)](COPYING) [![docs](https://img.shields.io/badge/docs-phasetwo.io-blue)](https://phasetwo.io/docs/sso/wizards/)

📚 [Documentation](https://phasetwo.io/docs/sso/wizards/) • 🚀 [Hosted Keycloak](https://dash.phasetwo.io/?utm_source=github&utm_medium=readme&utm_campaign=idp-wizard) • 🤖 [Keycloak Skills](https://github.com/p2-inc/keycloak-skills) • 💬 [Support](mailto:support@phasetwo.io)

> [!TIP]
> **Run this in our cloud, no setup needed.** Phase Two hosts Keycloak with this extension and the rest of ours built in. [Try it free with your own cluster →](https://dash.phasetwo.io/?utm_source=github&utm_medium=readme&utm_campaign=idp-wizard)
>
> **Using a coding agent?** Add the Phase Two Keycloak skills ([launch post](https://phasetwo.io/blog/keycloak-skills-mcp-launch)) to Claude Code, Cursor or Codex so your agent can set up passwordless login, SSO, organizations and clusters for you:
>
> ```sh
> # Install the skills (connects to our hosted MCP server)
> claude plugin marketplace add p2-inc/keycloak-skills
> claude plugin install phasetwo@keycloak-skills
> # Or connect to the MCP server directly
> claude mcp add --transport http keycloak https://mcp.phasetwo.io/mcp
> ```
<!-- phasetwo:banner:end -->

Phase Two SSO and Directory Sync setup wizards for on-prem onboarding and enterprise SaaS self-management. This application uses the [Keycloak Admin API](https://www.keycloak.org/docs-api/latest/rest-api/index.html) and the [Phase Two Organizations API](https://phasetwo.io/api/phase-two-admin-rest-api) to provide wizards for onboarding customer Identity Providers. The goal of these wizards is to make the complex and error-prone process of connecting a vendor identity system easier, without exposing customers to the Keycloak UI.

In addition to providing support for Identity Providers using OIDC and SAML, the wizards also support Directory Synchronization protocols (aka "User Federation" in Keycloak) such as LDAP.

![youtube-video-gif](https://github.com/p2-inc/idp-wizard/assets/244253/e9b421c0-b487-4c07-9eed-87ea89fc574b)

## Repository structure

This is a pnpm workspace monorepo. The frontend apps live under `apps/`, the Java Keycloak SPI extension lives under `ext/`, and the Maven build at the root packages everything into a deployable JAR.

```
idp-wizard/
├── apps/
│   ├── wizard-v1/              # Original PatternFly + webpack app (legacy; opt-in via `v1`)
│   └── wizard-v2/              # Vite + Tailwind + shadcn + TanStack Router app (default)
│       ├── docker/             # Dev Keycloak setup with pre-configured realm and client
│       ├── public/             # Static assets (favicons, logos, provider images, wizard screenshots)
│       ├── src/                # Application source
│       └── wizards/            # Declarative JSON wizard definitions
├── ext/                        # Java Keycloak SPI extension
├── pom.xml                     # Maven build — packages both frontends into a Keycloak JAR
└── pnpm-workspace.yaml
```

### wizard-v1

The original implementation. Each identity provider has its own set of per-step React components built on PatternFly 4. Still shipped in the JAR and served to realms that set `_providerConfig.wizard.version` to `v1`.

### wizard-v2

The rewrite, and the default frontend. Wizards are defined declaratively as JSON files (see `apps/wizard-v2/wizards/`) and rendered by a generic runtime engine, eliminating the need for per-provider component trees. Built with Vite, Tailwind CSS, shadcn/ui, TanStack Router, and oidc-spa for authentication. See [apps/wizard-v2/README.md](apps/wizard-v2/README.md) for full details.

## Quick start

The easiest way to get started is our [Docker image](https://quay.io/repository/phasetwo/phasetwo-keycloak?tab=info). Documentation and examples for using it are in the [phasetwo-containers](https://github.com/p2-inc/phasetwo-containers) repo. The most recent version of this extension is included.

## Configuration

There are some reasonable defaults used for the configuration, but the behavior of the wizards depends on a few variables, stored as Realm attributes.

| Realm attribute key                             | Default     | Description                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `_providerConfig.wizard.apiMode`                | `onprem`    | `onprem` or `cloud`. `onprem` uses the Keycloak Admin APIs to set up an Identity Provider, so the user must have the correct `realm-management` roles. `cloud` uses the Phase Two Organizations API, so the user must have membership in an organization with the correct organization roles. A "picker" will be shown to the user if they have both and/or roles in more than one organization. |
| `_providerConfig.wizard.auth-realm-override`    | realm name  | Override the realm used in the generated `keycloak.json`. If unset, the wizard uses the current realm name.                                                                                                                                                                                                                                                                                      |
| `_providerConfig.wizard.emailAsUsername`        | `false`     | When building Identity Provider mappers, should the IdP email address be mapped to the Keycloak `username` field.                                                                                                                                                                                                                                                                                |
| `_providerConfig.wizard.enableDashboard`        | `true`      | wizard-v1 only: show a minimal dashboard with the state of the setup.                                                                                                                                                                                                                                                                                                                            |
| `_providerConfig.wizard.enableDirectorySync`    | `true`      | Not currently used.                                                                                                                                                                                                                                                                                                                                                                              |
| `_providerConfig.wizard.enableGroupMapping`     | `true`      | Currently does nothing.                                                                                                                                                                                                                                                                                                                                                                          |
| `_providerConfig.wizard.enableIdentityProvider` | `true`      | Not currently used.                                                                                                                                                                                                                                                                                                                                                                              |
| `_providerConfig.wizard.enableLdap`             | `true`      | Allow LDAP config.                                                                                                                                                                                                                                                                                                                                                                               |
| `_providerConfig.wizard.enableScim`             | `true`      | Allow SCIM config. (not currently used)                                                                                                                                                                                                                                                                                                                                                          |
| `_providerConfig.wizard.trustEmail`             | `false`     | Toggle _trust email_ in the IdP config.                                                                                                                                                                                                                                                                                                                                                          |
| `_providerConfig.wizard.usernameMapperImport`   | `true`      | When building Identity Provider mappers, use `IMPORT` sync mode for the username attribute instead of `INHERIT`.                                                                                                                                                                                                                                                                                 |
| `_providerConfig.wizard.version`                | `v2`        | Which wizard frontend to serve: `v2` (default) or `v1`. Both ship in the JAR, so switching is a realm attribute change rather than a redeploy. Set it to `v1` to opt a realm out of the new wizard. An install-wide default can be set with `--spi-realm-restapi-extension-wizard-default-version`; the realm attribute wins where both are set.                                                    |
| `_providerConfig.assets.logo.url`               | _none_      | URL for logo override. Inherited from `keycloak-orgs` config so we can use the same logo.                                                                                                                                                                                                                                                                                                        |
| `_providerConfig.wizard.appName`                | `Phase Two` | App name to appear in the HTML title.                                                                                                                                                                                                                                                                                                                                                            |

## Choosing a wizard version

Both frontends are built into the same JAR, under `theme/wizard/login/resources/v1` and `.../v2`, and the extension decides which to serve per request. Nothing about the route, the `idp-wizard` client, or its redirect URIs changes between them, so upgrading the extension needs no client or GitOps changes.

Resolution is most specific first:

1. the `_providerConfig.wizard.version` realm attribute, if set;
2. the server default, `--spi-realm-restapi-extension-wizard-default-version=v1|v2`;
3. the built-in default (`v2`).

An unrecognized value logs a warning and falls back rather than failing the request, so a typo degrades to a working wizard.

To move one realm back to the old wizard, set the attribute through the admin REST API. A `PUT` that includes `attributes` replaces the realm's whole attributes map, so fetch the realm, merge the attribute, and put it back:

```sh
# where {realm} is the realm being configured
curl -s -H "Authorization: Bearer $TOKEN" "$KC_URL/admin/realms/{realm}" \
  | jq '.attributes["_providerConfig.wizard.version"] = "v1"' \
  | curl -s -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
      -d @- "$KC_URL/admin/realms/{realm}"
```

Delete the attribute the same way to return the realm to the server default. [docs/testing-wizard-v2.md](docs/testing-wizard-v2.md) has a full walkthrough and a manual test plan for both versions.

## Building and installing

This uses the `frontend-maven-plugin` to build **both** frontend apps and package them as a single JAR that can be installed as a Keycloak extension. Run `mvn package` from the repo root, which produces a JAR in `target/`. Place it in the `providers/` directory of your Keycloak distribution.

Both apps are built on every `mvn package` and land under `theme/wizard/login/resources/v1` and `.../v2` in the JAR. Which one a realm gets is decided at request time — see [Choosing a wizard version](#choosing-a-wizard-version).

### Dependencies

The wizard uses Phase Two Organizations by default.

- [keycloak-orgs](https://github.com/p2-inc/keycloak-orgs)
- [keycloak-scim](https://github.com/p2-inc/keycloak-scim) (not currently used or required)

#### Native Keycloak Organizations (wizard-v2)

Install the wizard JAR on Keycloak 26.8.2 and enable Organizations in the target realm. Set the following environment variable in your Keycloak deployment. The wizard reads it when Keycloak starts.

```dotenv
KC_SPI_REALM_RESTAPI_EXTENSION__WIZARD__ORGANIZATION_PROVIDER=keycloak
```

This server-wide setting accepts `phasetwo` (default) or `keycloak`. Native organization setup requires wizard-v2. The v1 organization workflow requires the Phase Two backend. Provision native organizations before switching an existing Phase Two deployment. Native mode assigns the built-in `kc-admin-api` scope to the `idp-wizard` client in new and existing realms. If you override the authentication realm, register the target realm's wizard redirect URI on the authentication realm's client.

For direct setup, open `/realms/{realm}/wizard/`. Choose Global for a realm-wide provider or select an organization (also available via `?org_id={id}`). Organization setup requires permission to view and manage that organization and to manage realm identity providers. Keycloak creates the provider and links it to the organization in one transaction. Manage mappers for a provider shared by multiple organizations in the realm's identity provider settings. For email-domain redirection, enable **Redirect when email domain matches** for the provider in the organization's settings. IdP-initiated flows that create a companion client also require permission to create clients. Organization SCIM and pending validation use the Phase Two backend.

##### Share a native SSO setup link

Open `/realms/{realm}/wizard/start` using the name of your sign-in realm. A realm-local operator goes directly to that realm’s organizations. An operator signed into `master` opens `/realms/master/wizard/start` and chooses a realm where they can manage SSO. Select the organization, then **Create SSO setup link** and **Copy link**. Keycloak prompts for sign-in if needed.

Issuing a link requires permission to view the organization and `manage-identity-providers`. The built-in `view-organizations` and `manage-identity-providers` client roles are sufficient. Assign them on `realm-management` for a realm-local user, or `{realm}-realm` for a master user. The latter permission grants realm-wide IdP management through Keycloak's standard Admin API. The customer needs only the link and can configure one new SAML or client-secret OIDC provider and its profile mappers for that organization.

A backend can issue the same link with an authorized Admin API token. Authorize the requester for the target organization before issuing on their behalf. Use this endpoint on the admin hostname if the frontend host cannot reach the Admin API.

```sh
curl --request POST --header "Authorization: Bearer $ACCESS_TOKEN" \
  "$KEYCLOAK_URL/admin/realms/$REALM/wizard/organizations/$ORG_ID/setup-links"
```

The `201 Created` response contains `url` and `expiresAt` (Unix seconds). The link is redeemable once within 24 hours. The resulting tab session lasts up to one hour, capped by the link expiry. The organization and provider alias are fixed at issuance. Keycloak stores temporary grants under hashed credentials in its single-use store. A full restart on stock Keycloak 26.8.2 can clear these grants from the `actionTokens` cache. Saved providers and mappers persist.

Delegated setup requires the built-in first broker login flow, a signing certificate for SAML, and a JWKS endpoint for OIDC. The recipient's browser fetches HTTPS metadata. If the directory blocks cross-origin reads, use the generic SAML file upload or enter endpoints manually in the generic OIDC guide.

To run the native integration tests, set `KC_BASE_URL`, `KC_ADMIN_USER`, and `KC_ADMIN_PASS` for a test instance with the wizard installed. Run `pnpm exec playwright test --config e2e-native` from `apps/wizard-v2`.

> :information_source: How the two wizard versions differ, and how the default is chosen, is documented in [apps/wizard-v2/README.md](apps/wizard-v2/README.md#choosing-between-wizard-v1-and-wizard-v2).

### Compatibility

Although it has been developed and working since Keycloak 14.0.0, the extensions are currently known to work with Keycloak > 23.0.0. Additionally, because of the fast pace of breaking changes since Keycloak "X" (Quarkus version), we don't make any guarantee that this will work with any version other than it is packaged with in the [Docker image](https://quay.io/repository/phasetwo/phasetwo-keycloak?tab=tags).

## Vendors

The legacy wizard-v1 frontend supports the following vendors. wizard-v2, the default, covers all of them and more; see [Wizard implementation status](#wizard-implementation-status-wizard-v2) below.

| Vendor     | SAML               | OIDC               | LDAP               | SCIM | Other |
| ---------- | ------------------ | ------------------ | ------------------ | ---- | ----- |
| ADFS       | :white_check_mark: |                    |                    |      |       |
| AWS        | :white_check_mark: |                    |                    |      |       |
| Auth0      | :white_check_mark: | :white_check_mark: |                    |      |       |
| Cloudflare | :white_check_mark: |                    |                    |      |       |
| CyberArk   | :white_check_mark: |                    |                    |      |       |
| Duo        | :white_check_mark: |                    |                    |      |       |
| Entra Id   | :white_check_mark: |                    |                    |      |       |
| Generic    | :white_check_mark: | :white_check_mark: | :white_check_mark: |      |       |
| Google     | :white_check_mark: |                    |                    |      |       |
| JumpCloud  | :white_check_mark: |                    |                    |      |       |
| LastPass   | :white_check_mark: |                    |                    |      |       |
| Okta       | :white_check_mark: |                    | :white_check_mark: |      |       |
| OneLogin   | :white_check_mark: |                    |                    |      |       |
| Oracle     | :white_check_mark: |                    |                    |      |       |
| PingOne    | :white_check_mark: |                    |                    |      |       |
| Salesforce | :white_check_mark: | :white_check_mark: |                    |      |       |

## Wizard implementation status (wizard-v2)

The table below tracks the review state of each wizard in the [wizard-v2](apps/wizard-v2/) app. Each wizard is a declarative JSON definition rendered by the generic runtime engine, so "implemented" means a `wizards/{provider}/{protocol}.json` file exists and renders end-to-end.

**Status legend**

| Status                       | Meaning                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| :white_check_mark: Supported    | Reviewed and/or implemented and working.                                                          |
| :hammer_and_wrench: In progress | Wizard actively being built.                                                                      |
| :warning: Experimental          | Implemented but not yet validated — no test account available (invite-only, paid, or region-locked). |
| :white_circle: Not started      | Wizard not yet built.                                                                             |

| Provider             | Protocol | Status                          |
| -------------------- | -------- | ------------------------------- |
| LastPass             | SAML     | :white_check_mark: Supported    |
| miniOrange           | SAML     | :white_check_mark: Supported    |
| OneLogin             | SAML     | :white_check_mark: Supported    |
| PingOne              | SAML     | :white_check_mark: Supported    |
| Salesforce           | SAML     | :white_check_mark: Supported    |
| VMware               | SAML     | :white_check_mark: Supported    |
| Xero                 | OAuth    | :white_check_mark: Supported    |
| Google               | SAML     | :white_check_mark: Supported    |
| JumpCloud            | SAML     | :white_check_mark: Supported    |
| GitLab               | OAuth    | :white_check_mark: Supported    |
| Duo                  | SAML     | :white_check_mark: Supported    |
| Google               | OIDC     | :white_check_mark: Supported    |
| Discord              | OAuth    | :white_check_mark: Supported    |
| Okta                 | SAML     | :white_check_mark: Supported    |
| Okta                 | OIDC     | :white_check_mark: Supported    |
| Generic              | SAML     | :white_check_mark: Supported    |
| Slack                | OAuth    | :white_check_mark: Supported    |
| Auth0                | SAML     | :white_check_mark: Supported    |
| Cloudflare           | SAML     | :white_check_mark: Supported    |
| Google               | OAuth    | :white_check_mark: Supported    |
| Vercel Marketplace   | OAuth    | :white_check_mark: Supported    |
| Generic              | OIDC     | :white_check_mark: Supported    |
| Generic              | LDAP     | :white_check_mark: Supported    |
| Generic              | SCIM     | :hammer_and_wrench: In progress |
| GitHub               | OAuth    | :white_check_mark: Supported    |
| Vercel Integration   | OAuth    | :white_check_mark: Supported    |
| Okta                 | LDAP     | :white_check_mark: Supported    |
| Okta                 | SCIM     | :hammer_and_wrench: In progress |
| LinkedIn             | OAuth    | :white_check_mark: Supported    |
| Bitbucket            | OAuth    | :white_check_mark: Supported    |
| CAS                  | SAML     | :white_check_mark: Supported    |
| ClassLink            | SAML     | :white_check_mark: Supported    |
| Clever               | OIDC     | :white_check_mark: Supported    |
| CyberArk             | SAML     | :white_check_mark: Supported    |
| Keycloak             | SAML     | :white_check_mark: Supported    |
| ADFS                 | SAML     | :white_check_mark: Supported    |
| ADP                  | OIDC     | :warning: Experimental          |
| Apple                | OAuth    | :white_check_mark: Supported    |
| Entra ID (Azure)     | SAML     | :white_check_mark: Supported    |
| Entra ID             | OIDC     | :white_check_mark: Supported    |
| Entra ID             | SCIM     | :hammer_and_wrench: In progress |
| Intuit               | OAuth    | :white_check_mark: Supported    |
| Login.gov            | OIDC     | :warning: Experimental          |
| Magic Link           | —        | :white_circle: Not started      |
| Microsoft (social)   | OAuth    | :warning: Experimental          |
| NetIQ                | SAML     | :white_check_mark: Supported    |
| Oracle               | SAML     | :white_check_mark: Supported    |
| PingFederate         | SAML     | :white_check_mark: Supported    |
| Rippling             | SAML     | :warning: Experimental          |
| Shibboleth           | SAML     | :white_check_mark: Supported    |
| SimpleSAMLphp        | SAML     | :white_check_mark: Supported    |
| Salesforce           | OIDC     | :white_check_mark: Supported    |
| AWS                  | SAML     | :white_check_mark: Supported    |

> :bulb: **Microsoft vs. Entra ID:** the **Entra ID** wizards broker enterprise SSO (and SCIM) against an organization's Azure AD / Entra tenant — this is the workforce identity path. **Microsoft (social)** is a separate social-login connector for personal Microsoft accounts (Outlook, Xbox, etc.) using Keycloak's built-in `microsoft` broker. Use Entra ID for enterprise SSO; use Microsoft only if you need consumer Microsoft sign-in.

## Contributing

> :moneybag: :dollar: A $250US bounty will be paid for each complete and accepted vendor wizard that has been labeled with [bounty](https://github.com/p2-inc/idp-wizard/labels/bounty). Please file a PR with your implementation and reference the issue to be considered for the bounty. Acceptance of PRs is at the sole discretion of Phase Two, Inc.

Note: By submitting any code, documentation, or other materials submitted to this repository by pull request, you are immediately granting Phase Two, Inc. the copyright and an exclusive, perpetual, unlimited license to use it in this and any derivative works.

### Working with the code

#### Prerequisites

Install the workspace dependencies once from the repo root (the pinned pnpm version is set by `packageManager` in `package.json`; enable it with `corepack enable`):

```bash
pnpm install
```

#### wizard-v2 (default)

Start the dev Keycloak (Phase Two image on `http://localhost:8080/auth`, with a pre-configured `wizard` realm) and the Vite dev server:

```bash
cp apps/wizard-v2/.env.local.sample apps/wizard-v2/.env.local
docker compose -f apps/wizard-v2/docker/docker-compose.yml up -d
pnpm --filter wizard-v2 dev
```

Open `http://localhost:5173` and log in as `wizard` / `password` (a test user that exists only in the local Docker realm). See [apps/wizard-v2/README.md](apps/wizard-v2/README.md) for full setup instructions, and its [Testing](apps/wizard-v2/README.md#testing) section for the Playwright suites.

#### wizard-v1 (legacy)

Run the Phase Two Keycloak distribution, create a realm, and in the `idp-wizard` client configuration update the redirect URI to `http://localhost:9090/*` and add `http://localhost:9090` to Web Origins. Download the client's `keycloak.json` and place it in `apps/wizard-v1/src/keycloak.json`.

The router base path is detected at runtime from the URL (`getBasePath()` in [routes.tsx](./apps/wizard-v1/src/app/routes.tsx)) and falls back to `/auth/realms/:realm/wizard`. If your Keycloak does not use the `/auth` relative path, also update `auth-server-url` in [keycloak.json](./apps/wizard-v1/src/keycloak.json).

```bash
cd apps/wizard-v1
pnpm start:dev
```

#### Full extension in a container

To build the JAR (both frontends) and run it in a local Phase Two Keycloak container on `http://localhost:8080/auth` (local-only admin console login `admin` / `admin`):

```bash
mvn clean package
docker compose up --build
```

The root `Dockerfile` replaces the idp-wizard JAR bundled in the Phase Two image with the one from `target/`.

### Code formatting

The build enforces Google Java formatting standards via [Spotless](https://github.com/diffplug/spotless). Use `mvn spotless:check` to verify formatting and `mvn spotless:apply` to fix it.

To enforce formatting automatically before every push, install the provided git pre-push hook:

```
mvn spotless:install-git-pre-push-hook
```

When you push, the hook runs `spotless:check`. If violations are found, it automatically runs `spotless:apply`, aborts the push, and lets you review and commit the formatted files before retrying.

## License

The extensions herein are used in the [Phase Two](https://phasetwo.io) cloud offering, and are released here as part of its commitment to making its [core extensions](https://phasetwo.io/docs/introduction/open-source) open source. Please consult the [license](COPYING) for information regarding use.

We've changed the license of our core extensions from the AGPL v3 to the [Elastic License v2](https://github.com/elastic/elasticsearch/blob/main/licenses/ELASTIC-LICENSE-2.0.txt).

- Our blog post on the subject https://phasetwo.io/blog/licensing-change/
- An attempt at a clarification https://github.com/p2-inc/keycloak-orgs/issues/81#issuecomment-1554683102

---

All other documentation, source code and other files in this repository are Copyright 2024 Phase Two, Inc.
