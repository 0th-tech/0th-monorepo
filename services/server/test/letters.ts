// Test double: letters sealed by a key made here, in place of Google's
import { SignJWT, generateKeyPair } from "jose";

export const CLIENT_ID = "dapp.apps.googleusercontent.com";
export const SUB = "123456789012345678901";

export const google = await generateKeyPair("RS256");
export const stranger = await generateKeyPair("RS256");

/** A letter as Google seals it, valid for an hour unless a claim is replaced */
export function letter({
  key = google.privateKey,
  expiresIn = 3600,
  ...claims
}: {
  key?: CryptoKey;
  expiresIn?: number;
  iss?: string;
  aud?: string;
  sub?: string | undefined;
  nonce?: string;
} = {}): Promise<string> {
  return new SignJWT({
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: SUB,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + expiresIn)
    .sign(key);
}
