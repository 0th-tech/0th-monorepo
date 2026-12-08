import { hkdfSync } from "node:crypto";
import { GOOGLE_ISS, GOOGLE_ISSUERS } from "@0th/protocol";
import { type JWTVerifyGetKey, errors, jwtVerify } from "jose";
import { Refusal } from "./serve.ts";

// jose's errors that come from the letter itself. The others, such as Google's keys being
// unreachable, are the server's failure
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

/**
 * The letter's sub and the key that sealed it, once its seal, issuer, client id and expiry are
 * checked. Refuses any other letter with 403
 */
export async function readLetter(
  keys: JWTVerifyGetKey,
  clientId: string,
  jwt: string,
) {
  const { payload, key } = await jwtVerify(jwt, keys, {
    issuer: GOOGLE_ISSUERS,
    audience: clientId,
    algorithms: ["RS256"],
  }).catch((e) => {
    throw LETTER_ERRORS.some((type) => e instanceof type)
      ? new Refusal(403, String(e))
      : e;
  });
  const { sub } = payload;
  if (typeof sub !== "string") throw new Refusal(403, "letter has no sub");
  return { sub, key };
}

/**
 * The user's salt for this dapp. 31 bytes keep it below the Stark prime. A change to this formula
 * or to the seed moves every account to another address
 */
export function saltFrom(seed: Uint8Array, clientId: string, sub: string) {
  const salt = hkdfSync("sha256", seed, `${GOOGLE_ISS}|${clientId}`, sub, 31);
  return BigInt(`0x${Buffer.from(salt).toString("hex")}`);
}
