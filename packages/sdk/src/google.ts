// The redirect to Google and back.
// Google puts the letter in the URL fragment, which no server or log sees.
import type { DeviceKey } from "./login.ts";
import { fromJson, toJson } from "./session.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PENDING = "0th.login";

/** A login on its way to Google */
export type Login = {
  deviceKey: DeviceKey;
  /** Unix seconds; 0 for a key that never expires */
  expiry: bigint;
  /** The secret in the letter's nonce */
  randomness: bigint;
};

export function redirectToGoogle(
  clientId: string,
  redirectUri: string,
  login: Login,
  nonce: string,
): void {
  const state = crypto.randomUUID();
  // Kept across the redirect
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

/**
 * The letter Google sent back in the URL, with the login it ends; undefined on any other page load.
 * It clears both first, so the letter leaves the address bar and a reload cannot use it again.
 */
export function googleAnswer(): (Login & { jwt: string }) | undefined {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const jwt = fragment.get("id_token");
  const error = fragment.get("error");
  if (!jwt && !error) return undefined;
  const stored = sessionStorage.getItem(PENDING);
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
