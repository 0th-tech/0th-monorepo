import { hkdfSync } from "node:crypto";
import { GOOGLE_ISS } from "@0th/protocol";
import { type JWTVerifyGetKey, jwtVerify } from "jose";

// Returns the claims a login needs, and the key that sealed the letter, after checking the seal,
// issuer, client id and expiry
export async function readLetter(
  keys: JWTVerifyGetKey,
  clientId: string,
  jwt: string,
) {
  const { payload, key } = await jwtVerify(jwt, keys, {
    issuer: GOOGLE_ISS,
    audience: clientId,
  });
  const { sub, nonce, iat } = payload;
  if (typeof sub !== "string") throw new Error("letter has no sub");
  return { sub, nonce, iat, key };
}

// iss and the client id give each provider and dapp their own salts from one seed.
// 31 bytes keep a salt below both the Stark and the BN254 primes
export function saltFrom(seed: string, clientId: string, sub: string) {
  const salt = hkdfSync("sha256", seed, `${GOOGLE_ISS}|${clientId}`, sub, 31);
  return BigInt(`0x${Buffer.from(salt).toString("hex")}`);
}
