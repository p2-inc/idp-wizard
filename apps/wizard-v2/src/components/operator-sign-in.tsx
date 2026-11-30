import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loginRealmUrl, rememberedLoginRealm, rememberLoginRealm } from "@/lib/operator-login";

export function OperatorSignIn() {
  const [realm, setRealm] = useState("");
  const [error, setError] = useState("");

  function signIn(value: string) {
    const url = loginRealmUrl(value);
    if (url) location.assign(url);
    else setError("Enter the name of your Keycloak realm.");
  }

  useEffect(() => {
    const hint = rememberedLoginRealm();
    if (!hint) return;
    // A cancelled sign-in must leave the next visit free to choose another realm.
    rememberLoginRealm(null);
    const url = loginRealmUrl(hint);
    if (url) location.replace(url);
  }, []);

  return (
    <main className="mx-auto my-16 w-full max-w-md space-y-6 p-6">
      <h1 className="text-2xl font-semibold">SSO setup</h1>
      <Button onClick={() => signIn("master")}>Platform sign-in</Button>
      <form className="space-y-3 border-t pt-5" onSubmit={event => { event.preventDefault(); signIn(realm); }}>
        <label className="block space-y-1 text-sm font-medium">Realm name
          <Input value={realm} onChange={event => setRealm(event.target.value)} required />
        </label>
        <Button variant="outline" disabled={!realm.trim()}>Sign in to your realm</Button>
      </form>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </main>
  );
}
