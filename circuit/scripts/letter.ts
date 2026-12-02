import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { GOOGLE_ISS, type LoginSession, loginNonce } from "@0th/protocol";

export const CLIENT_ID =
  "123456789012-0123456789abcdef0123456789abcdef.apps.googleusercontent.com";
export const SUB = "123456789012345678901";
export const SALT = 12345n;

export const SESSION: LoginSession = {
  // The Stark public key of 0x1234567890abcdef, which the contracts' tests sign with
  sessionKey:
    1208074719396117507686862747384501184525808054783897821629805344259219242790n,
  expiry: 1800000000n, // 2027-01-15
  secret: 2n,
};

// A test key shaped like Google's: 2048 bits, exponent 65537
const privateKey = crypto.createPrivateKey(
  readFileSync(new URL("../fixtures/test_rsa_key.pem", import.meta.url)),
);
export const providerKey = crypto
  .createPublicKey(privateKey)
  .export({ format: "jwk" });

// The claims of Google's letter for scope "openid", in its order and formats
export const CLAIMS = {
  iss: GOOGLE_ISS,
  azp: CLIENT_ID,
  aud: CLIENT_ID,
  sub: SUB,
  nonce: loginNonce(SESSION.sessionKey, SESSION.expiry, SESSION.secret),
  nbf: 1737641917,
  iat: 1737642217,
  exp: 1737645817,
  jti: "0123456789abcdef0123456789abcdef01234567",
};

// RS256 seals are deterministic, so the same claims always give the same letter
export function sign(payload: object) {
  const header = {
    alg: "RS256",
    kid: "0123456789abcdef0123456789abcdef01234567",
    typ: "JWT",
  };
  const b64 = (part: object) =>
    Buffer.from(JSON.stringify(part)).toString("base64url");
  const signed = `${b64(header)}.${b64(payload)}`;
  const seal = crypto.sign("sha256", Buffer.from(signed), privateKey);
  return `${signed}.${seal.toString("base64url")}`;
}
