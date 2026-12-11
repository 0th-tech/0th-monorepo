import { loginNonce } from "@0th/protocol";
import { type Login, googleAnswer, redirectToGoogle } from "./google.ts";
import { ServerError, deployAccount, proveLogin } from "./server.ts";
import {
  LoginExpired,
  type Proof,
  type Session,
  endSession,
  resumeSession,
  storeSession,
  updateSession,
} from "./session.ts";

const HOUR = 3600;

export type DeviceKey = { privateKey: string; publicKey: bigint };

export type LoginConfig = {
  clientId: string;
  /** This page, as the Google client lists it, trailing slash included */
  redirectUri: string;
  serverUrl: string;
  /** 2 or more: the session ends an hour before the key expires. Default: never expires */
  lifetimeHours?: number;
};

export function keyExpiry(lifetimeHours?: number): bigint {
  if (lifetimeHours === undefined) return 0n;
  if (!Number.isInteger(lifetimeHours) || lifetimeHours < 2)
    throw new Error("lifetimeHours must be a whole number of hours, 2 or more");
  return BigInt(Math.floor(Date.now() / 1000) + lifetimeHours * HOUR);
}

export function startLogin(config: LoginConfig, deviceKey: DeviceKey): void {
  const expiry = keyExpiry(config.lifetimeHours);
  // Hides the device key from Google, which could otherwise find the account
  const randomness = BigInt(
    `0x${crypto.getRandomValues(new Uint8Array(31)).toHex()}`,
  );
  redirectToGoogle(
    config.clientId,
    config.redirectUri,
    { deviceKey, expiry, randomness },
    loginNonce(deviceKey.publicKey, expiry, randomness),
  );
}

async function newSession(
  config: LoginConfig,
  { jwt, randomness, ...key }: Login & { jwt: string },
): Promise<Session> {
  const session = {
    address: await deployAccount(config.serverUrl, jwt),
    ...key,
    login: { jwt, randomness },
  };
  storeSession(session);
  return session;
}

const proving = new Map<bigint, Promise<Proof>>();

/** Throws LoginExpired if the server refuses the letter */
export function loginProof(
  session: Session,
  serverUrl: string,
): Promise<Proof> {
  const { login } = session;
  if (!login) return Promise.reject(new Error("the device key is registered"));
  if (login.proof) return Promise.resolve(login.proof);
  const key = session.deviceKey.publicKey;
  let proof = proving.get(key);
  if (!proof) {
    proof = proveLogin(serverUrl, { ...session, ...login }).then(
      (proof) => {
        updateSession({ ...session, login: { ...login, proof } });
        return proof;
      },
      (e) => {
        proving.delete(key);
        if (e instanceof ServerError && e.status === 403) {
          endSession(session);
          throw new LoginExpired({ cause: e });
        }
        throw e;
      },
    );
    proving.set(key, proof);
  }
  return proof;
}

/** After a login, it also deploys the account and starts the proof in the background */
export async function loadSession(
  config: LoginConfig,
): Promise<Session | undefined> {
  const answer = googleAnswer();
  const session = answer ? await newSession(config, answer) : resumeSession();
  // A failure shows when the first transaction asks for the proof again
  if (session?.login && !session.login.proof)
    loginProof(session, config.serverUrl).catch(() => {});
  return session;
}
