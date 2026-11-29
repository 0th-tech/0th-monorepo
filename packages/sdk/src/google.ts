import type { Login, SessionKey } from "./login.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PENDING = "0th.login";

// What crosses the redirect, kept in sessionStorage, so every value is a string
type StoredLogin = {
  privateKey: string;
  publicKey: string;
  expiry: string;
  secret: string;
  state: string;
};

export type PendingLogin = {
  jwt: string;
  sessionKey: SessionKey;
  expiry: bigint;
  secret: bigint;
};

export function redirectToGoogle(
  clientId: string,
  redirectUri: string,
  { sessionKey, expiry, secret, nonce }: Login,
) {
  const state = crypto.randomUUID();
  const stored: StoredLogin = {
    privateKey: sessionKey.privateKey,
    publicKey: String(sessionKey.publicKey),
    expiry: String(expiry),
    secret: String(secret),
    state,
  };
  sessionStorage.setItem(PENDING, JSON.stringify(stored));

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    // Any other scope adds claims, and the letter must fit the circuit's size limit
    scope: "openid",
    // The letter comes back in the URL fragment, which no server or log sees
    response_type: "id_token",
    nonce,
    state,
  });
  location.assign(`${AUTH_URL}?${params}`);
}

// The letter Google left in the URL, or undefined on an ordinary page load. The fragment and the
// stored login are cleared first, so a reload cannot use the letter twice
export function pendingLogin(): PendingLogin | undefined {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.size) return undefined;
  const stored = sessionStorage.getItem(PENDING);
  history.replaceState(null, "", location.pathname);
  sessionStorage.removeItem(PENDING);

  const error = fragment.get("error");
  if (error) throw new Error(`Google refused the login: ${error}`);
  const jwt = fragment.get("id_token");
  if (!jwt) return undefined;
  if (!stored)
    throw new Error("a letter came back, but this tab was not logging in");

  const login = JSON.parse(stored) as StoredLogin;
  if (fragment.get("state") !== login.state)
    throw new Error("state does not match: this letter is not from this login");
  return {
    jwt,
    sessionKey: {
      privateKey: login.privateKey,
      publicKey: BigInt(login.publicKey),
    },
    expiry: BigInt(login.expiry),
    secret: BigInt(login.secret),
  };
}
