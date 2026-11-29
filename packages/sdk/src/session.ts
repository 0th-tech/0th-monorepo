import type { Session } from "./login.ts";

const STORED = "0th.session";

export const storeSession = (session: Session) =>
  localStorage.setItem(
    STORED,
    JSON.stringify({
      ...session,
      identity: String(session.identity),
      expiry: String(session.expiry),
    }),
  );

export const clearSession = () => localStorage.removeItem(STORED);

// The session of the last login, or undefined once it has expired.
// An expired or unreadable session is removed, so the page asks for a new login
export function resumeSession(): Session | undefined {
  try {
    const text = localStorage.getItem(STORED);
    if (!text) return undefined;
    const { identity, privateKey, expiry, proof } = JSON.parse(text);
    const session = {
      identity: BigInt(identity),
      privateKey: String(privateKey),
      expiry: BigInt(expiry),
      proof: (proof as unknown[]).map(String),
    };
    if (session.expiry * 1000n <= BigInt(Date.now()))
      throw new Error("the session has expired");
    return session;
  } catch {
    clearSession();
    return undefined;
  }
}
