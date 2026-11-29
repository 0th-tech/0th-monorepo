// Writes fixtures/input.json, the inputs of the fixture login the release proves
import { writeFileSync } from "node:fs";
import { loginInputs, loginNonce } from "@0th/protocol";

// The Stark public key of 0x1234567890abcdef, which the contracts' tests sign with
const SESSION_KEY =
  1208074719396117507686862747384501184525808054783897821629805344259219242790n;
const EXPIRY = 1800000000n; // 2027-01-15
const SECRET = 2n;

const input = loginInputs(
  {
    aud: "123456789012-0123456789abcdef0123456789abcdef.apps.googleusercontent.com",
    sub: "123456789012345678901",
    nonce: loginNonce(SESSION_KEY, EXPIRY, SECRET),
    iat: 1737642217,
  },
  { sessionKey: SESSION_KEY, expiry: EXPIRY, secret: SECRET },
  12345n,
  // The test provider key's hash, which the login circuit takes as given
  17533872315634240830685700653896742603519289545371154191863447058808964364198n,
);
writeFileSync(
  new URL("../fixtures/input.json", import.meta.url),
  `${JSON.stringify(input, null, 2)}\n`,
);
