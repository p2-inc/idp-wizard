/**
 * Action executor for wizard JSON actions.
 *
 * Reads an action definition from the wizard JSON, resolves template variables,
 * makes the appropriate API call via fetchWithAuth, then dispatches reducer
 * actions and chains follow-up actions.
 *
 * Feature-flag middleware is applied automatically:
 *   - trustEmail    → injects trustEmail:true into createIdp body
 *   - hideOnLogin   → set on createIdp body from scope (org-scoped vs realm-wide)
 *   - showInAccountConsole → defaults to WHEN_LINKED on org-scoped createIdp config
 *   - emailAsUsername → adds idpUsername mapper, remaps username to email attr
 *   - usernameMapperImport → sets username mapper syncMode to IMPORT
 */
import type {
  WizardAction as JsonAction,
  HttpAction,
  SaveFormAction,
  EndpointSlot,
} from "./types";
import type {
  WizardAction as ReducerAction,
  WizardState,
  WizardEndpoints,
} from "@/context/WizardContext";
import { wizardReducer } from "@/context/WizardContext";
import type { OrgsClient, AdminClient } from "@/api/clients";
import type { WizardConfig } from "@/hooks/useWizardConfig";
import { resolveValue, resolveTemplate, buildTemplateContext } from "./resolveTemplate";
import { clearAlias } from "@/lib/alias";
import { resolveIdpTestLink } from "@/lib/idp-test-link";
import { fetchWithAuth } from "@/oidc";
import { nativeOrganizationWriteError } from "@/api/native-organizations";
import { getSetupSession, setupSessionError } from "@/lib/setup-link";
import {
  describeHttpError,
  idpConflictMessage,
  NETWORK_ERROR_MESSAGE,
  type ErrorScope,
} from "@/lib/http-error";

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface ExecuteActionParams {
  actionKey: string;
  action: JsonAction;
  allActions: Record<string, JsonAction>;
  state: WizardState;
  dispatch: React.Dispatch<ReducerAction>;
  orgsClient: OrgsClient;
  adminClient: AdminClient;
  apiMode: "cloud" | "onprem";
  realm: string;
  orgId: string | null;
  api: {
    entityId: string;
    ssoUrl: (alias: string) => string;
    samlMetadata: string;
    adminLinkSaml: (alias: string) => string;
    adminLinkOidc: (alias: string) => string;
    adminLinkSocial: (alias: string, providerId: string) => string;
    scimEndpoint: string;
    testLoginUrl: (alias: string) => string;
    endpoints: WizardEndpoints;
  };
  formValues?: Record<string, unknown>;
  aliasSessionKey: string;
  config: WizardConfig;
  idpProviderId?: string;
}

export interface ExecuteActionResult {
  ok: boolean;
  message?: string;
}

// ---------------------------------------------------------------------------
// Body resolution
// ---------------------------------------------------------------------------

/**
 * Resolves all template values in a body object.
 *
 * Supports:
 *   - String values: "{{token}}" → raw value or interpolated string
 *   - Nested objects: recursed
 *   - Arrays: each element resolved
 *   - "$spread" key: resolved value is spread into the parent object
 *     (explicit keys take precedence over spread keys)
 */
export function resolveBody(
  body: Record<string, unknown>,
  ctx: Record<string, unknown>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  let spreadObj: Record<string, unknown> | null = null;

  for (const [k, v] of Object.entries(body)) {
    if (k === "$spread") {
      if (typeof v === "string") {
        const val = resolveValue(v, ctx);
        if (val && typeof val === "object" && !Array.isArray(val)) {
          spreadObj = val as Record<string, unknown>;
        }
      }
      continue;
    }

    if (typeof v === "string") {
      resolved[k] = resolveValue(v, ctx);
    } else if (Array.isArray(v)) {
      resolved[k] = v.map((item) => {
        if (typeof item === "string") return resolveValue(item, ctx);
        if (item && typeof item === "object")
          return resolveBody(item as Record<string, unknown>, ctx);
        return item;
      });
    } else if (v !== null && typeof v === "object") {
      resolved[k] = resolveBody(v as Record<string, unknown>, ctx);
    } else {
      resolved[k] = v;
    }
  }

  return spreadObj ? { ...spreadObj, ...resolved } : resolved;
}

// ---------------------------------------------------------------------------
// Endpoint resolution
// ---------------------------------------------------------------------------

function resolveEndpoint(
  name: EndpointSlot,
  endpoints: WizardEndpoints,
  state: WizardState,
): string {
  switch (name) {
    case "importConfig":
      return endpoints.importConfig;
    case "createIdp":
      return endpoints.createIdp;
    case "addMappers":
      return endpoints.addMappers(state.alias);
    case "createClient":
      return endpoints.createClient;
    case "testLdapConnection":
      return endpoints.testLdapConnection;
    case "createComponent":
      return endpoints.createComponent;
    case "triggerSync": {
      const id = (state.metadata?.id as string) ?? "";
      return endpoints.triggerSync(id);
    }
    case "getOrgConfig":
      return endpoints.getOrgConfig;
    case "setOrgScim":
      return endpoints.setOrgScim;
    default:
      return "";
  }
}

/** Endpoints that require the "manage-identity-providers" role. */
const IDP_ENDPOINTS: ReadonlySet<EndpointSlot> = new Set([
  "importConfig",
  "createIdp",
  "addMappers",
]);

/** Role named in the permission error when an action is forbidden. */
function requiredRoleFor(
  endpoint: EndpointSlot,
  scope: ErrorScope,
): string | undefined {
  if (IDP_ENDPOINTS.has(endpoint)) return "manage-identity-providers";
  // Organization setup creates the client through the orgs API, which checks
  // the same role as identity provider creation; realm-wide uses the admin API.
  if (endpoint === "createClient") {
    return scope === "organization" ? "manage-identity-providers" : "manage-clients";
  }
  return undefined;
}

/** Whether a request URL targets the org-scoped (Phase Two orgs) API. */
function errorScopeFor(url: string, orgId: string | null): ErrorScope {
  return orgId && url.includes(`/orgs/${orgId}/`) ? "organization" : "realm";
}

// ---------------------------------------------------------------------------
// Feature-flag middleware
// ---------------------------------------------------------------------------

/** Adds trustEmail to createIdp body when the realm flag is set. */
function applyTrustEmail(
  body: Record<string, unknown>,
  config: WizardConfig,
): Record<string, unknown> {
  if (!config.trustEmail) return body;
  return { ...body, trustEmail: true };
}

/**
 * Sets hideOnLogin on the createIdp body according to the IdP's scope.
 *
 * Org-scoped IdPs are reached through home-IdP discovery, so they are hidden
 * from the login page. Realm-wide IdPs have no discovery domain, so hiding
 * them would leave them reachable only via kc_idp_hint — they must be shown.
 * This overrides whatever the wizard JSON declares.
 */
function applyHideOnLogin(
  body: Record<string, unknown>,
  orgScoped: boolean,
): Record<string, unknown> {
  return { ...body, hideOnLogin: orgScoped };
}

/**
 * Defaults config.showInAccountConsole to WHEN_LINKED for org-scoped IdPs.
 *
 * Keycloak's default is ALWAYS, which lists every organization's IdP in the
 * account console (and the Phase Two admin portal) for every user. An org's
 * IdP is only relevant to users already linked to it. A value the wizard JSON
 * sets explicitly is kept, and realm-wide IdPs keep Keycloak's default.
 */
function applyShowInAccountConsole(
  body: Record<string, unknown>,
  orgScoped: boolean,
): Record<string, unknown> {
  if (!orgScoped) return body;
  const config =
    body.config && typeof body.config === "object" && !Array.isArray(body.config)
      ? (body.config as Record<string, unknown>)
      : {};
  return {
    ...body,
    config: { showInAccountConsole: "WHEN_LINKED", ...config },
  };
}

/**
 * When emailAsUsername is enabled:
 *   1. Adds an idpUsername mapper that preserves the original username mapping
 *   2. Remaps the "username" mapper to use the email attribute instead
 */
function applyEmailAsUsername(
  items: Record<string, unknown>[],
  config: WizardConfig,
): Record<string, unknown>[] {
  if (!config.emailAsUsername) return items;

  const userIdx = items.findIndex((m) => m.userAttribute === "username");
  const emailIdx = items.findIndex((m) => m.userAttribute === "email");
  if (userIdx < 0 || emailIdx < 0) return items;

  const originalUsername = items[userIdx];
  const emailItem = items[emailIdx];

  const idpUsername = { ...originalUsername, userAttribute: "idpUsername" };

  const modified = [...items];
  modified[userIdx] = {
    ...originalUsername,
    attributeName: emailItem.attributeName,
    friendlyName: emailItem.friendlyName,
  };

  return [idpUsername, ...modified];
}

/**
 * When usernameMapperImport is enabled, the username mapper's syncMode
 * is changed from INHERIT to IMPORT so the username is only written on
 * first login.
 */
function applyUsernameMapperImport(
  resolvedBody: Record<string, unknown>,
  item: Record<string, unknown>,
  config: WizardConfig,
): Record<string, unknown> {
  if (!config.usernameMapperImport) return resolvedBody;
  if (item.userAttribute !== "username") return resolvedBody;

  const bodyConfig = resolvedBody.config as Record<string, unknown> | undefined;
  if (bodyConfig) {
    return {
      ...resolvedBody,
      config: { ...bodyConfig, syncMode: "IMPORT" },
    };
  }
  return resolvedBody;
}

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------

class NetworkError extends Error {
  constructor(cause: unknown) {
    super("Network request failed", { cause });
    this.name = "NetworkError";
  }
}

/** Methods that fetch() refuses to send with a body. */
const BODILESS_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * Whether a response body has every field in `match`, compared by strict
 * equality. Used by `expectResponse` to check values such as feature flags.
 */
function responseMatches(data: unknown, match: Record<string, unknown>): boolean {
  if (data === null || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  return Object.entries(match).every(([k, v]) => record[k] === v);
}

async function execHttp(
  url: string,
  method: string,
  contentType: "json" | "multipart",
  body: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const options: RequestInit = { method };

  if (BODILESS_METHODS.has(method.toUpperCase())) {
    // No body and no Content-Type: fetch() throws a TypeError for a GET or
    // HEAD request that has a body, whatever the body contains.
  } else if (contentType === "multipart") {
    const formData = new FormData();
    for (const [k, v] of Object.entries(body)) {
      if (v instanceof File) {
        formData.append(k, v);
      } else if (v != null) {
        formData.append(k, String(v));
      }
    }
    options.body = formData;
    // Don't set Content-Type — browser sets it with the boundary
  } else {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetchWithAuth(url, options);
  } catch (err) {
    // fetch() rejects only when no response was received (offline, DNS, CORS)
    throw new NetworkError(err);
  }

  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  return { ok: response.ok, status: response.status, data };
}

// ---------------------------------------------------------------------------
// Main executor
// ---------------------------------------------------------------------------

export async function executeAction(
  params: ExecuteActionParams,
): Promise<ExecuteActionResult> {
  const {
    action,
    state: initialState,
    dispatch,
    aliasSessionKey,
    allActions,
    config,
    formValues,
  } = params;

  // Local state copy — tracks dispatched changes so chained actions see them.
  // We apply reducer updates locally AND dispatch to React so the UI stays in
  // sync while the executor continues its work.
  let currentState = { ...initialState };

  function localDispatch(a: ReducerAction) {
    dispatch(a);
    currentState = wizardReducer(currentState, a);
  }

  // Persist current form values into state so subsequent actions can reference
  // them via {{state.formValues.fieldName}}
  if (formValues && Object.keys(formValues).length > 0) {
    localDispatch({ type: "SAVE_FORM_VALUES", values: formValues });
  }

  // --- clearAlias --------------------------------------------------------
  if ("type" in action && action.type === "clearAlias") {
    clearAlias(aliasSessionKey);
    return { ok: true };
  }

  // --- saveForm ----------------------------------------------------------
  if ("type" in action && action.type === "saveForm") {
    const saveAction = action as SaveFormAction;

    if (saveAction.set) {
      const ctx = buildTemplateContext({
        alias: currentState.alias,
        api: params.api,
        idpProviderId: params.idpProviderId,
        state: currentState,
        formValues: currentState.formValues,
      });
      const values: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(saveAction.set)) {
        values[k] = resolveTemplate(v, ctx);
      }
      localDispatch({ type: "SAVE_FORM_VALUES", values });
    }

    if (saveAction.dispatch) {
      for (const d of saveAction.dispatch) {
        localDispatch({ type: d } as ReducerAction);
      }
    }

    return { ok: true };
  }

  // --- generateSecret ----------------------------------------------------
  if ("type" in action && action.type === "generateSecret") {
    const genAction = action as {
      type: "generateSecret";
      fieldId: string;
      bytes?: number;
      then?: string[];
    };
    const bytes = genAction.bytes ?? 32;
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    // base64url encoding (URL-safe, no padding) — suitable for Bearer tokens
    let bin = "";
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    const value = btoa(bin)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    localDispatch({ type: "SAVE_FORM_VALUES", values: { [genAction.fieldId]: value } });

    // Chain follow-up actions — typically the HTTP write that needs the secret
    if (genAction.then) {
      for (const nextKey of genAction.then) {
        const nextAction = allActions[nextKey];
        if (!nextAction) {
          console.warn(`executeAction: unknown chained action "${nextKey}"`);
          continue;
        }
        const chainResult = await executeAction({
          ...params,
          actionKey: nextKey,
          action: nextAction,
          state: currentState,
          formValues: undefined,
        });
        if (!chainResult.ok) return chainResult;
      }
    }

    return { ok: true };
  }

  // --- HTTP action -------------------------------------------------------
  const httpAction = action as HttpAction;

  try {
    const url = resolveEndpoint(
      httpAction.endpoint,
      params.api.endpoints,
      currentState,
    );

    if (!url) {
      localDispatch({
        type: "SUBMIT_ERROR",
        error: `Unknown endpoint: ${httpAction.endpoint}`,
      });
      return { ok: false, message: `Unknown endpoint: ${httpAction.endpoint}` };
    }

    // Build the foreach item list. When there's no foreach, we execute once
    // with an empty item context.
    let foreachItems: Record<string, unknown>[] = httpAction.foreach
      ? httpAction.foreach.map((item) => ({ ...item }))
      : [{}];

    // Feature flag: emailAsUsername — modify mapper list before iteration
    if (httpAction.foreach && httpAction.endpoint === "addMappers") {
      foreachItems = applyEmailAsUsername(foreachItems, config);
    }

    let lastResponse: unknown = null;

    for (const item of foreachItems) {
      // Build template context for this iteration
      const ctx = buildTemplateContext({
        alias: currentState.alias,
        api: params.api,
        idpProviderId: params.idpProviderId,
        state: currentState,
        formValues: currentState.formValues,
        foreachItem: httpAction.foreach ? item : undefined,
      });

      let resolvedBody = resolveBody(httpAction.body, ctx);

      // Feature flag: trustEmail on createIdp
      if (httpAction.endpoint === "createIdp") {
        resolvedBody = applyTrustEmail(resolvedBody, config);
        // Mirrors the endpoint selection in useWizardApi: the Orgs API is used
        // only when in cloud mode with an org_id; otherwise the IdP is realm-wide.
        const orgScoped = params.apiMode === "cloud" && !!params.orgId;
        resolvedBody = applyHideOnLogin(resolvedBody, orgScoped);
        resolvedBody = applyShowInAccountConsole(resolvedBody, orgScoped);
      }

      // Feature flag: usernameMapperImport on mapper creation
      if (httpAction.foreach && httpAction.endpoint === "addMappers") {
        resolvedBody = applyUsernameMapperImport(resolvedBody, item, config);
      }

      const result = await execHttp(
        url,
        httpAction.method,
        httpAction.contentType,
        resolvedBody,
      );

      const allowed = httpAction.allowStatuses?.includes(result.status) ?? false;
      if (!result.ok && !allowed) {
        const scope = errorScopeFor(url, params.orgId);
        const nativeError = getSetupSession()
          ? setupSessionError(result.status, result.data)
          : nativeOrganizationWriteError(params.orgId, httpAction.endpoint, result.status);
        const errorMsg = nativeError ?? describeHttpError({
          status: result.status,
          data: result.data,
          fallback: httpAction.messages?.error,
          scope,
          requiredRole: requiredRoleFor(httpAction.endpoint, scope),
          conflictMessage:
            httpAction.endpoint === "createIdp"
              ? idpConflictMessage(scope)
              : undefined,
        });
        localDispatch({ type: "SUBMIT_ERROR", error: errorMsg });
        return { ok: false, message: errorMsg };
      }

      if (
        httpAction.expectResponse &&
        !responseMatches(result.data, httpAction.expectResponse.match)
      ) {
        const errorMsg = httpAction.expectResponse.message;
        localDispatch({ type: "SUBMIT_ERROR", error: errorMsg });
        return { ok: false, message: errorMsg };
      }

      lastResponse = result.data;
    }

    // --- onSuccess -------------------------------------------------------
    if (httpAction.onSuccess) {
      const {
        mergeIntoMetadata,
        dispatch: dispatchList,
        then: thenList,
      } = httpAction.onSuccess;

      // Merge response into state.metadata
      if (mergeIntoMetadata && lastResponse && typeof lastResponse === "object") {
        const merged = {
          ...(currentState.metadata ?? {}),
          ...(lastResponse as Record<string, unknown>),
        };
        localDispatch({ type: "SET_METADATA", metadata: merged });
      }

      // Dispatch listed reducer actions
      let setupSuccess: ReducerAction | undefined;
      if (dispatchList) {
        for (const d of dispatchList) {
          if (typeof d === "string") {
            localDispatch({ type: d } as ReducerAction);
          } else if (typeof d === "object" && d !== null && "type" in d) {
            const reducerAction = d as unknown as ReducerAction;
            if (
              reducerAction.type === "SUBMIT_SUCCESS" &&
              httpAction.endpoint === "createIdp"
            ) {
              // A setup connection is complete only after its mappers have been saved.
              if (getSetupSession()) {
                setupSuccess = reducerAction;
                continue;
              }
              const idpTestLink = await resolveIdpTestLink({
                getIdpUrl: params.api.endpoints.getIdp(currentState.alias),
                testLoginUrl: () => params.api.testLoginUrl(currentState.alias),
              });
              localDispatch({ ...reducerAction, idpTestLink });
              continue;
            }
            localDispatch(reducerAction);
          }
        }
      }

      // Chain follow-up actions
      if (thenList) {
        for (const nextKey of thenList) {
          const nextAction = allActions[nextKey];
          if (!nextAction) {
            console.warn(`executeAction: unknown chained action "${nextKey}"`);
            continue;
          }

          const chainResult = await executeAction({
            ...params,
            actionKey: nextKey,
            action: nextAction,
            state: currentState,
            formValues: undefined,
          });

          if (!chainResult.ok) return chainResult;
        }
      }
      if (setupSuccess) localDispatch(setupSuccess);
    }

    const successMsg = httpAction.messages?.success;
    return { ok: true, message: successMsg };
  } catch (err) {
    const errorMsg =
      err instanceof NetworkError
        ? NETWORK_ERROR_MESSAGE
        : (httpAction.messages?.error ?? "An unexpected error occurred.");
    localDispatch({ type: "SUBMIT_ERROR", error: errorMsg });
    return { ok: false, message: errorMsg };
  }
}
