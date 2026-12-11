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

export type Proof = { proof: string; proofFacts: string[] };

export type Session = {
  address: string;
  deviceKey: DeviceKey;
  /** Unix seconds; 0 means it never expires */
  expiry: bigint;
  /** Set until the device key is registered */
  login?: { jwt: string; randomness: bigint; proof?: Proof };
};

export const storeSession = (session: Session): void =>
  localStorage.setItem(STORED, toJson(session));

export const clearSession = (): void => localStorage.removeItem(STORED);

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

/** Removes a stored session that has expired or cannot be read */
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

const isStored = (session: Session): boolean =>
  resumeSession()?.deviceKey.publicKey === session.deviceKey.publicKey;

/** Does nothing after a log-out or a new login */
export function updateSession(session: Session): void {
  if (isStored(session)) storeSession(session);
}

export function endSession(session: Session): void {
  if (isStored(session)) clearSession();
}

/** The user must log in again: the server refuses the letter, or the proof is too old */
export class LoginExpired extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "the login can no longer register its device key: log in again",
      options,
    );
    this.name = "LoginExpired";
  }
}
