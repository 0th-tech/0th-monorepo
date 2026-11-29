import { claims, identityHash, loginNonce } from "@0th/protocol";
import { type PendingLogin, redirectToGoogle } from "./google.ts";
import { fetchSalt, prove } from "./server.ts";
import { storeSession } from "./session.ts";

const HOUR = 3600;
const MAX_SESSION = 30 * 24 * HOUR;

// A key pair on the curve the chain's account checks signatures with
export type SessionKey = { privateKey: string; publicKey: bigint };

export type LoginConfig = {
  // The dapp's client id at the provider. Public: this flow has no client secret
  clientId: string;
  // Must match what is registered at the provider, trailing slash included
  redirectUri: string;
  serverUrl: string;
  // Under 30 days. The default keeps an hour of margin, since a block's clock can be behind the
  // browser's
  sessionLength?: number;
};

// A session key about to log in, and the nonce the provider seals into its letter
export type Login = {
  sessionKey: SessionKey;
  expiry: bigint;
  secret: bigint;
  nonce: string;
};

export type Session = {
  // Hash of the provider, the dapp's client id, the user's id at the provider and a salt
  identity: bigint;
  privateKey: string;
  expiry: bigint;
  proof: string[];
};

export function newLogin(
  { sessionLength = MAX_SESSION - HOUR }: Pick<LoginConfig, "sessionLength">,
  sessionKey: SessionKey,
): Login {
  if (!(sessionLength > 0 && sessionLength < MAX_SESSION))
    throw new Error("sessionLength must be above 0 and under 30 days");

  const expiry = BigInt(Math.floor(Date.now() / 1000) + sessionLength);
  // Without the secret, the provider could find the session key on chain and link the user to it
  const secret = BigInt(
    `0x${crypto.getRandomValues(new Uint8Array(31)).toHex()}`,
  );
  const nonce = loginNonce(sessionKey.publicKey, expiry, secret);
  return { sessionKey, expiry, secret, nonce };
}

export const startLogin = (config: LoginConfig, sessionKey: SessionKey) =>
  redirectToGoogle(
    config.clientId,
    config.redirectUri,
    newLogin(config, sessionKey),
  );

// Nothing goes on chain here: the session's first transaction carries the proof
export async function finishLogin(
  { jwt, sessionKey, expiry, secret }: PendingLogin,
  { clientId, serverUrl }: Pick<LoginConfig, "clientId" | "serverUrl">,
): Promise<Session> {
  const { aud, sub } = claims(
    jwt,
    clientId,
    loginNonce(sessionKey.publicKey, expiry, secret),
  );
  const identity = identityHash(aud, sub, await fetchSalt(serverUrl, jwt));

  const proved = await prove(serverUrl, {
    jwt,
    session_key: String(sessionKey.publicKey),
    expiry: String(expiry),
    secret: String(secret),
  });
  // The circuit and packages/protocol each build the identity, and must agree on the address
  if (BigInt(proved.identity) !== identity)
    throw new Error(
      `identity differs: computed ${identity}, proved ${proved.identity}`,
    );

  const session = {
    identity,
    privateKey: sessionKey.privateKey,
    expiry,
    proof: proved.proof,
  };
  storeSession(session);
  return session;
}
