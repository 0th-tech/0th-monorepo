import { hkdfSync } from "node:crypto";
import { GOOGLE_ISS } from "@0th/protocol";
import { type JWTVerifyGetKey, errors, jwtVerify } from "jose";
import { Refusal } from "./serve.ts";

// jose's errors that come from the letter itself. The others, such as the provider's key set being
// unreachable or unreadable, are the server's failure
const LETTER_ERRORS = [
  errors.JWSInvalid,
  errors.JWTInvalid,
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JWSSignatureVerificationFailed,
];

// Returns the claims a login needs, and the key that sealed the letter, after checking the seal, issuer, client id and expiry
export async function readLetter(
  keys: JWTVerifyGetKey,
  clientId: string,
  jwt: string,
) {
  const { payload, key } = await jwtVerify(jwt, keys, {
    issuer: GOOGLE_ISS,
    audience: clientId,
  }).catch((e) => {
    throw LETTER_ERRORS.some((type) => e instanceof type)
      ? new Refusal(403, String(e))
      : e;
  });
  const { sub, nonce } = payload;
  if (typeof sub !== "string") throw new Refusal(403, "letter has no sub");
  return { sub, nonce, key };
}

// iss and the client id give each provider and dapp their own salts from one seed.
// 31 bytes keep a salt below both the Stark and the BN254 primes
export function saltFrom(seed: string, clientId: string, sub: string) {
  const salt = hkdfSync("sha256", seed, `${GOOGLE_ISS}|${clientId}`, sub, 31);
  return BigInt(`0x${Buffer.from(salt).toString("hex")}`);
}
