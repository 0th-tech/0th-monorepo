import { stark } from "starknet";
import { defaultExpiry } from "./login.ts";
import { loginNonce, type SessionRequest } from "./provider-token.ts";
import { StarkSigner } from "./signer.ts";

const PENDING = "0th.pending";
const SESSION = "0th.session";

// The token is kept only until the session key is registered
export type Session = {
  privateKey: string;
  request: SessionRequest;
  token?: string;
  identity?: string;
};

type Pending = Pick<Session, "privateKey" | "request"> & { state: string };

// Leaves the page: the provider sends the user back with the token in the address
export async function startLogin({
  authUrl,
  clientId,
}: {
  authUrl: string;
  clientId: string;
}): Promise<void> {
  const privateKey = stark.randomStarkPrivateKey();
  const request = {
    keyHash: await new StarkSigner(privateKey).getKeyHash(),
    validUntil: defaultExpiry(),
    randomness: stark.randomAddress(),
  };
  const state = stark.randomAddress();
  // A login that was never finished must not outlive its tab
  sessionStorage.setItem(
    PENDING,
    JSON.stringify({ state, privateKey, request } satisfies Pending),
  );

  const url = new URL(authUrl);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${location.origin}${location.pathname}`,
    response_type: "id_token",
    scope: "openid",
    nonce: loginNonce(request),
    state,
  }).toString();
  location.assign(url.href);
}

// Returns nothing when the page was not opened by the provider
export function finishLogin(): Session | undefined {
  const reply = new URLSearchParams(location.hash.slice(1));
  const token = reply.get("id_token");
  const error = reply.get("error");
  if (token === null && error === null) return undefined;

  // The token is a credential, so it must not stay in the address bar or the history
  history.replaceState(null, "", location.pathname + location.search);

  const saved = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  const pending: Pending | null = saved && JSON.parse(saved);
  if (pending?.state !== reply.get("state")) {
    throw new Error(
      "the login reply does not match a login started here (state)",
    );
  }
  if (error !== null || token === null) {
    throw new Error(`the provider refused the login: ${error}`);
  }
  const session = {
    privateKey: pending.privateKey,
    request: pending.request,
    token,
  };
  saveSession(session);
  return session;
}

export function loadSession(): Session | undefined {
  const saved = localStorage.getItem(SESSION);
  if (saved === null) return undefined;
  try {
    return JSON.parse(saved);
  } catch {
    // A damaged value must not stop the page from starting, and logging in again replaces it
    clearSession();
    return undefined;
  }
}

export function saveSession(session: Session): void {
  localStorage.setItem(SESSION, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION);
}
