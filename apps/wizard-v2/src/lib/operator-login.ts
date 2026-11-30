import { getRuntimeConfig } from "@/runtime-config";

function hintKey() {
  return `idp-wizard:login-realm:${getRuntimeConfig().serverUrl}`;
}

// The hint only chooses a login page. The issuer authorizes every request in Keycloak.
export function rememberedLoginRealm() {
  try { return localStorage.getItem(hintKey()); } catch { return null; }
}

export function rememberLoginRealm(name: string | null) {
  try {
    if (name) localStorage.setItem(hintKey(), name);
    else localStorage.removeItem(hintKey());
  } catch { /* Sign-in still works when browser storage is unavailable. */ }
}

export function loginRealmUrl(value: string) {
  const name = value.trim();
  if (!name || name === "." || name === ".." || /[\\/%?#]/.test(name))
    return undefined;
  const { serverUrl } = getRuntimeConfig();
  const url = new URL(`${serverUrl}/realms/${encodeURIComponent(name)}/wizard/start/setup`, location.origin);
  return url.origin === location.origin ? url : undefined;
}
