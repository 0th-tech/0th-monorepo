import type { DeviceKey } from "./login.ts";
import { fromJson, toJson } from "./session.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PENDING = "0th.login";

export type Login = {
  deviceKey: DeviceKey;
  /** Unix seconds; 0 means it never expires */
  expiry: bigint;
  randomness: bigint;
};

export function redirectToGoogle(
  clientId: string,
  redirectUri: string,
  login: Login,
  nonce: string,
): void {
  const state = crypto.randomUUID();
  sessionStorage.setItem(PENDING, toJson({ ...login, state }));
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    // Other scopes add claims, such as the email, that the login does not need
    scope: "openid",
    response_type: "id_token",
    nonce,
    state,
  });
  location.assign(`${AUTH_URL}?${params}`);
}

export function googleAnswer(): (Login & { jwt: string }) | undefined {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const jwt = fragment.get("id_token");
  const error = fragment.get("error");
  if (!jwt && !error) return undefined;
  const stored = sessionStorage.getItem(PENDING);
  // Cleared first, so a reload cannot use the letter again
  history.replaceState(null, "", location.pathname + location.search);
  sessionStorage.removeItem(PENDING);

  if (error) throw new Error(`Google refused the login: ${error}`);
  if (!jwt || !stored)
    throw new Error("a letter came back, but this tab was not logging in");
  const { state, ...login } = fromJson<Login & { state: string }>(stored);
  if (fragment.get("state") !== state)
    throw new Error("the letter is not from this tab's login");
  return { jwt, ...login };
}
