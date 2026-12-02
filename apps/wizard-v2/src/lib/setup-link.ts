import type { RuntimeConfig } from "@/runtime-config";
import type { WizardDefinition } from "@/components/wizard/types";
import { extractServerMessage } from "@/lib/http-error";

interface SetupSession {
  sessionToken: string;
  organizationId: string;
  organizationName: string;
  alias: string;
  expiresAt: number;
}

let session: SetupSession | undefined;
let setupBase: string;

/** The server fixes the organization and broker alias when it issues a link. */
export function getSetupSession() {
  return session;
}

export function setupSessionError(status: number, data: unknown) {
  if (status === 401 || status === 403) return "You can’t continue setup with this link. Ask the sender for a new one.";
  if (status >= 500) return "The setup service couldn’t complete this step. Try this step again in this tab.";
  if (status === 409) return extractServerMessage(data) ?? "This setup conflicts with the saved connection. Contact the administrator who sent your link.";
}

export function takeSetupTicket() {
  const location = new URL(window.location.href);
  const ticket = new URLSearchParams(location.hash.slice(1)).get("setup");
  if (ticket !== null) {
    location.hash = "";
    // A failed exchange must not resume a previously opened link on refresh.
    location.searchParams.set("setup", "pending");
    history.replaceState(history.state, "", location);
  }
  return ticket;
}

export async function initializeSetupSession(config: RuntimeConfig, ticket: string | null) {
  const location = new URL(window.location.href);
  const marker = location.searchParams.get("setup");
  if (ticket === null && marker !== "link" && marker !== "pending") return;
  if (!config.nativeOrganizations) {
    throw new Error("Setup links are unavailable here. Contact the person who sent your link.");
  }
  const orgId = location.searchParams.get("org_id");
  const wizard = new URL(`${config.serverUrl}/realms/${config.targetRealm}/wizard/`, window.location.href);
  const key = `idp-wizard.setup:${wizard.pathname}`;
  if (wizard.origin !== window.location.origin) throw new Error("Open the setup link on the wizard's own host.");
  setupBase = new URL("setup/", wizard).href;

  let value: SetupSession;
  if (ticket !== null) {
    const response = await fetch(setupBase + "exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    }).catch(() => undefined);
    if (response?.status === 401) {
      throw new Error("This setup link is invalid, expired, or already opened. If you started setup, continue in the original tab. Otherwise, ask the sender for a new link.");
    }
    if (response?.status === 403 || response?.status === 404) {
      throw new Error("This setup link is unavailable. Contact the person who sent it.");
    }
    const grant = response?.ok && await response.json().catch(() => undefined);
    if (!grant) throw new Error("Check your connection and reopen the original link from the sender. If it still won’t open, ask the sender for a new link.");
    value = grant;
  } else {
    const saved = marker === "link" && sessionStorage.getItem(key);
    if (!saved) throw new Error("Open your original setup link or request a new one.");
    value = JSON.parse(saved);
  }
  if (!orgId || value.organizationId !== orgId || !value.sessionToken || !value.alias ||
      !Number.isFinite(value.expiresAt)) {
    throw new Error("This setup session is unavailable. Request a new link.");
  }
  if (value.expiresAt <= Date.now() / 1000) throw new Error("Your setup session has expired. Ask the sender for a new link.");
  session = value;
  if (ticket !== null) {
    sessionStorage.setItem(key, JSON.stringify(value));
    location.searchParams.set("setup", "link");
    history.replaceState(history.state, "", location);
  }
  return value;
}

export function setupEndpoints() {
  const providers = setupBase + "identity-providers";
  const getIdp = (alias: string) => `${providers}/${encodeURIComponent(alias)}`;
  return {
    createIdp: providers,
    importConfig: providers + "/import-config",
    getIdp,
    addMappers: (alias: string) => getIdp(alias) + "/mappers",
  };
}

async function metadataUpload(fromUrl: string, providerId: string): Promise<FormData> {
  const url = new URL(fromUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("Invalid metadata URL");
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !response.body) throw new Error("Metadata unavailable");
  let size = 0;
  const limited = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 1024 * 1024) throw new Error("Metadata exceeds 1 MiB");
      controller.enqueue(chunk);
    },
  }));
  const form = new FormData();
  form.set("providerId", providerId);
  form.set("file", await new Response(limited).blob(), "metadata");
  return form;
}

export async function fetchForSetup(setup: SetupSession, input: RequestInfo | URL, init?: RequestInit) {
  let request = new Request(input, init);
  const endpoints = setupEndpoints();
  const allowed = [endpoints.createIdp, endpoints.importConfig, endpoints.getIdp(setup.alias), endpoints.addMappers(setup.alias)];
  if (!allowed.includes(request.url)) {
    if (request.url === new URL("../config.json", setupBase).href && request.method === "GET")
      return fetch(request, { credentials: "omit", redirect: "error" });
    throw new Error("This operation is unavailable in a setup session.");
  }
  if (setup.expiresAt <= Date.now() / 1000) return new Response(null, { status: 401 });
  if (request.url === endpoints.importConfig && request.headers.get("Content-Type")?.startsWith("application/json")) {
    const { fromUrl, providerId } = await request.clone().json();
    if (typeof fromUrl === "string") {
      try {
        const body = await metadataUpload(fromUrl, providerId);
        const headers = new Headers(request.headers);
        headers.delete("Content-Type"); // Let the browser set the multipart boundary.
        request = new Request(request, { body, headers });
      } catch {
        const fallback = providerId === "saml"
          ? "Open Providers, choose SAML under Generic, then select Metadata File on the Configure Application Metadata step."
          : "Use the generic OpenID guide to enter endpoints manually.";
        return Response.json({ errorMessage: "Could not read metadata in the browser. Use a direct HTTPS URL that allows cross-origin reads (up to 1 MiB). " + fallback }, { status: 400 });
      }
    }
  }
  request.headers.set("X-Wizard-Session", setup.sessionToken);
  return fetch(request, { credentials: "omit", redirect: "error", cache: "no-store" });
}

/** Keep drafts tied to one invitation; manual OIDC also needs the keys used to verify tokens. */
export function setupWizard(definition: WizardDefinition, setup: SetupSession): WizardDefinition {
  const alias = { ...definition.alias, sessionKey: `${definition.alias.sessionKey}:setup:${setup.alias}` };
  const form = definition.forms.configManual;
  const action = form && definition.actions[form.submit.action];
  if (definition.protocol !== "oidc" || !action || !("endpoint" in action) || action.endpoint !== "importConfig") {
    return { ...definition, alias };
  }
  return {
    ...definition, alias,
    forms: {
      ...definition.forms,
      configManual: {
        ...form, description: "Enter the issuer, authorization, token and signing-key URLs from your identity provider.",
        fields: [
          ...form.fields.map(field => field.id === "issuer" ? { ...field, required: true } : field),
          { id: "jwksUrl", type: "url", label: "Signing keys URL (JWKS)", required: true },
        ],
      },
    },
    actions: {
      ...definition.actions,
      [form.submit.action]: { ...action, body: { ...action.body, jwksUrl: "{{form.jwksUrl}}" } },
    },
  };
}
