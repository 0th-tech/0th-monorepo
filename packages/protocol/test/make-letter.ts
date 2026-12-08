// TEST ONLY: writes a letter sealed by a throwaway RSA key, in place of Google's, for the login
// checker's tests. Run again only to change the fixture:
//   node test/make-letter.ts
// Output, one felt per line: LoginChecker.check's calldata, then the identity, key hash and exp
// the checker must agree on
import { generateKeyPairSync, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { num } from "starknet";
import { checkCalldata, identity, keyHash, loginNonce } from "../src/index.ts";

const OUT = resolve(
  import.meta.dirname,
  "../../../chains/starknet/contracts/login_checker/tests/data/letter.txt",
);
// Fixed, so the tests can name them
const AUD = "test-client.apps.googleusercontent.com";
const SUB = "123456789012345678901";
const SALT = 0x5a17n;
const DEVICE_KEY = 0xde7c3n;
const EXPIRY = 0n;
const RANDOMNESS = 0x7a2dn;
const EXP = 2_000_000_000;

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = publicKey.export({ format: "jwk" });
const modulus = BigInt(`0x${Buffer.from(jwk.n!, "base64url").toString("hex")}`);

const b64 = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const header = b64({ alg: "RS256", kid: "test", typ: "JWT" });
// Shaped like Google's, with an escaped quote in a claim the checker skips
const payload = b64({
  iss: "https://accounts.google.com",
  azp: AUD,
  aud: AUD,
  sub: SUB,
  email: "test@example.com",
  email_verified: true,
  nonce: loginNonce(DEVICE_KEY, EXPIRY, RANDOMNESS),
  name: 'Test "Quoted" User',
  iat: EXP - 3600,
  exp: EXP,
});
const seal = sign("sha256", Buffer.from(`${header}.${payload}`), privateKey);
const jwt = `${header}.${payload}.${seal.toString("base64url")}`;

const felts = [
  ...(await checkCalldata({
    jwt,
    modulus,
    salt: SALT,
    deviceKey: DEVICE_KEY,
    expiry: EXPIRY,
    randomness: RANDOMNESS,
  })),
  identity(AUD, SUB, SALT),
  keyHash(modulus),
  num.toHex(EXP),
];
writeFileSync(OUT, `${felts.join("\n")}\n`);
console.log(`wrote ${felts.length} felts to ${OUT}`);
