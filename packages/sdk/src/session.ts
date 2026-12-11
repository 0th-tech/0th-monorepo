// The user's session, kept in localStorage so a reload keeps it. Any script in the page can read it
import type { DeviceKey } from "./login.ts";

const STORED = "0th.session";
// The account's validation rounds block time down to the hour, so a key stops up to an hour early
const MARGIN = 3600n;
// JSON has no bigints, so these fields are stored as decimal strings
const BIGINTS = ["publicKey", "expiry", "randomness"];

export const toJson = (value: unknown): string =>
  JSON.stringify(value, (_, field) =>
    typeof field === "bigint" ? String(field) : field,
  );

export const fromJson = <T>(text: string): T =>
  JSON.parse(text, (key, field) =>
    BIGINTS.includes(key) ? BigInt(field) : field,
  ) as T;

/** A login proof, as a transaction carries it */
export type Proof = { proof: string; proofFacts: string[] };

export type Session = {
  /** The user's account, deployed and funded by the dapp's server */
  address: string;
  deviceKey: DeviceKey;
  /** Unix seconds; 0 for a key that never expires */
  expiry: bigint;
  /** Until the device key is registered: the login its first transaction proves */
  login?: { jwt: string; randomness: bigint; proof?: Proof };
};

export const storeSession = (session: Session): void =>
  localStorage.setItem(STORED, toJson(session));

export const clearSession = (): void => localStorage.removeItem(STORED);

// Undefined for text that is not a session, such as one an older version of the SDK stored
function readSession(text: string): Session | undefined {
  let session: Partial<Session> | null;
  try {
    session = fromJson(text);
  } catch {
    return undefined;
  }
  const valid =
    typeof session?.address === "string" &&
    typeof session.deviceKey?.privateKey === "string" &&
    typeof session.deviceKey.publicKey === "bigint" &&
    typeof session.expiry === "bigint";
  return valid ? (session as Session) : undefined;
}

/** The stored session, or undefined once its device key has expired. A dead or unreadable session is removed */
export function resumeSession(): Session | undefined {
  const text = localStorage.getItem(STORED);
  if (!text) return undefined;
  const session = readSession(text);
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (!session || (session.expiry !== 0n && now + MARGIN >= session.expiry)) {
    clearSession();
    return undefined;
  }
  return session;
}

// False after a log-out or a new login
const isStored = (session: Session): boolean =>
  resumeSession()?.deviceKey.publicKey === session.deviceKey.publicKey;

/** Stores this version of the stored session. After a log-out, or a new login, it does nothing */
export function updateSession(session: Session): void {
  if (isStored(session)) storeSession(session);
}

/** Removes this session, unless a new login has replaced it */
export function endSession(session: Session): void {
  if (isStored(session)) clearSession();
}

/**
 * The device key can no longer be registered: the dapp's server refuses its letter, or its proof is too old.
 * The session is removed, so the dapp must ask the user to log in again.
 */
export class LoginExpired extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "the login can no longer register its device key: log in again",
      options,
    );
    this.name = "LoginExpired";
  }
}
