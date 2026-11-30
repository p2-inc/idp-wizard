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

The deployment option accepts `phasetwo` (default) or `keycloak`. Native SAML and OIDC setup requires only the wizard JAR and wizard-v2, the default frontend. The setting selects the organization store for the whole server. Provision the target organizations in Keycloak before switching an existing Phase Two deployment. Open `/realms/{realm}/wizard/` to select an organization, or pass its native ID in `?org_id={id}`. Global setup uses the Keycloak realm Admin API.

In the signed-in wizard, organization-scoped IdP writes require permission to view and manage the selected organization and the `manage-identity-providers` role. That role also grants realm-wide IdP management through Keycloak’s standard Admin API. The picker lists organizations the operator may view. After an organization is selected, the wizard checks its direct-write permission before showing the setup guides. An operator who can only issue links there still sees **Create SSO setup link**. Creating a companion client for an IdP-initiated flow requires native client creation permission. The wizard creates the IdP and associates it with the organization in a single transaction. Keycloak can show the provider after resolving the organization. For automatic email-domain redirection, choose the domain in the organization's identity-provider settings and enable **Redirect when email domain matches**.

The native wizard client uses the target realm by default. At startup and on realm creation the wizard assigns Keycloak's built-in `kc-admin-api` scope to the `idp-wizard` client as a default, including on existing clients. This supplies the Admin API token scope and audience. Keycloak authorizes each operation using the signed-in administrator's permissions. If you override the authentication realm, register the target realm's wizard redirect URI on the authentication realm's `idp-wizard` client. The Phase Two pending-validation flow and organization SCIM configuration use the Phase Two backend.

##### Share a native SSO setup link

A platform operator can invite a customer to configure one new SAML or OIDC connection for one organization. The issuer needs permission to view that organization and manage identity providers in the target realm. For a realm-local operator, grant the built-in `realm-management` client roles `view-organizations` and `manage-identity-providers`. For a master-realm operator, assign the corresponding roles on the target realm’s `{realm}-realm` client. IdP management is a realm-wide privilege. A backend issuing on behalf of customers must authorize the requester for the target organization. Recipients need no Keycloak account or role.

Bookmark **SSO setup** at `/realms/master/wizard/start` on the Keycloak frontend. On the first visit, choose **Platform sign-in** for a master account, or enter the login realm name and choose **Sign in to your realm**. This opens the named realm directly. Realm and organization lists are loaded only after sign-in. The launcher remembers the login realm in this browser. A platform operator selects a target realm after signing in. A realm-local operator goes directly to the organization selector. Choose the organization, click **Create SSO setup link**, then **Copy link**. The JAR serves the launcher with the default Keycloak themes.

The issuer page calls the Admin API on the wizard's advertised origin. If your reverse proxy exposes the Admin API only on a separate admin hostname, issue links from your backend using that hostname. Recipients open the returned link on the public frontend hostname.

A backend can also issue a link directly, using an access token authorized for the target realm's Admin API. The request takes no body.

```sh
curl --request POST --header "Authorization: Bearer $ACCESS_TOKEN" \
  "$KEYCLOAK_URL/admin/realms/$REALM/wizard/organizations/$ORG_ID/setup-links"
```

The `201 Created` JSON response contains `url` and `expiresAt` (Unix seconds). Anyone with the unredeemed link can use it. It expires after 24 hours and can be exchanged once. Opening it starts a setup session in that browser tab for up to one hour, capped by the link's original expiry. The server fixes the organization and provider alias at issuance. The session can import metadata, create its assigned provider and add supported profile mappers. It grants no access to the standard Keycloak Admin API.

Keycloak's single-use store holds the organization ID, connection ID and expiry under a hash of each random ticket or session token. The wizard returns the original link once. On stock Keycloak 26.8.2 these entries live in the `actionTokens` cache and can be lost on a full restart. Issue a fresh link if that happens. Completed identity providers and mappers persist as regular Keycloak data.

Recipients can use HTTPS directory URLs without registering customer hostnames. The recipient’s browser reads metadata URLs and submits the document to the wizard. If the directory blocks cross-origin browser reads, use the generic SAML guide to upload a metadata file or the generic OpenID Connect guide to enter endpoints manually. Broker sign-in uses Keycloak’s normal outbound connectivity. The realm must use the built-in first broker login flow to issue a link and create its provider. SAML requires a signing certificate. Delegated OIDC supports client-secret authentication and requires a JWKS endpoint. Login.gov uses private-key authentication and is available in the signed-in wizard.

To run the native Admin API integration tests against a local Keycloak with the wizard installed, export `KC_BASE_URL`, `KC_ADMIN_USER` and `KC_ADMIN_PASS` for its master administrator. From `apps/wizard-v2`, run `pnpm exec playwright test --config e2e-native`. The tests cover setup-link issuance and scope, organization linking, duplicate aliases and mapper permissions.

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
