import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { claims, identityHash, loginNonce } from "../src/identity.ts";

const publicValues: string[] = JSON.parse(
  readFileSync(
    new URL("../../../circuit/release/public.json", import.meta.url),
    "utf8",
  ),
);

// The claims and salt of the letter the circuit's release proves
const AUD =
  "123456789012-0123456789abcdef0123456789abcdef.apps.googleusercontent.com";
const SUB = "123456789012345678901";
const SALT = 12345n;

const letter = (payload: object) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.e30`;

test("identityHash gives the identity the circuit's release proves", () => {
  assert.equal(identityHash(AUD, SUB, SALT), BigInt(publicValues[0]!));
});

test("claims reads aud and sub from a letter naming the session", () => {
  const nonce = loginNonce(7n, 8n, 9n);
  const jwt = letter({
    iss: "https://accounts.google.com",
    aud: AUD,
    sub: SUB,
    nonce,
  });

  assert.deepEqual(claims(jwt, AUD, nonce), { aud: AUD, sub: SUB });
  assert.throws(() => claims(jwt, "another-client-id", nonce), /another app/);
  assert.throws(
    () => claims(jwt, AUD, loginNonce(7n, 8n, 10n)),
    /does not name/,
  );
});
