import { hkdfSync } from "node:crypto";
import { GOOGLE_ISS, GOOGLE_ISSUERS } from "@0th/protocol";
import { type JWTVerifyGetKey, errors, jwtVerify } from "jose";
import { Refusal } from "./serve.ts";

// The letter's fault (403). Any other error, such as Google being down, is the server's (500)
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

// 31 bytes keep the salt below the Stark prime. Changing this formula moves every account
export function saltFrom(seed: Uint8Array, clientId: string, sub: string) {
  const salt = hkdfSync("sha256", seed, `${GOOGLE_ISS}|${clientId}`, sub, 31);
  return BigInt(`0x${Buffer.from(salt).toString("hex")}`);
}
