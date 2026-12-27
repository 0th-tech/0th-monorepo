import { fromBase64url } from "./base64url.ts";

export const PROVIDERS = {
  google: {
    issuer: "https://accounts.google.com",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    keysUrl: "https://www.googleapis.com/oauth2/v3/certs",
  },
};

// A provider may write its issuer with or without https, and both must give the same account
export function issuerName(issuer: string): string {
  return issuer.replace(/^https:\/\//, "");
}

// The modulus is in base64url
export type ProviderKey = { id: string; modulus: string };

type PublishedKey = JsonWebKey & { kid: string };

// Skips a key the login checker cannot use, so it does not block logins with the others
export async function fetchProviderKeys(
  keysUrl: string,
): Promise<ProviderKey[]> {
  const response = await fetch(keysUrl);
  if (!response.ok) throw new Error(`${keysUrl}: HTTP ${response.status}`);
  const { keys }: { keys: PublishedKey[] } = await response.json();

  const usable = keys.filter(isUsable);
  if (usable.length === 0) throw new Error(`${keysUrl}: no usable key`);
  return usable.map(({ kid, n }) => ({ id: kid, modulus: n }));
}

// The login checker only accepts RS256 with a 2048-bit modulus and the exponent 65537
function isUsable(key: PublishedKey): key is PublishedKey & { n: string } {
  return (
    key.alg === "RS256" &&
    key.e === "AQAB" &&
    key.n !== undefined &&
    fromBase64url(key.n).toString(2).length === 2048
  );
}
