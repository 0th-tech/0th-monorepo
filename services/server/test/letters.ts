import { SignJWT, generateKeyPair } from "jose";

export const CLIENT_ID = "dapp.apps.googleusercontent.com";
export const SUB = "123456789012345678901";

export const google = await generateKeyPair("RS256");
export const stranger = await generateKeyPair("RS256");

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
