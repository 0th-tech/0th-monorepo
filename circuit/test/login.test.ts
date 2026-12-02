import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";
import { identityHash, keyHash, loginInputs } from "@0th/protocol";
import * as snarkjs from "snarkjs";
import input from "../fixtures/input.json" with { type: "json" };
import publicValues from "../release/public.json" with { type: "json" };
import {
  CLAIMS,
  CLIENT_ID,
  SALT,
  SESSION,
  SUB,
  providerKey,
  sign,
} from "../scripts/letter.ts";

const WASM = new URL("../target/login_js/login.wasm", import.meta.url).pathname;
const R1CS = new URL("../target/login.r1cs", import.meta.url).pathname;

/** Computes the witness, which fails on the first constraint the input breaks */
async function witness(input: object) {
  const wtns = { type: "mem" } as const;
  await snarkjs.wtns.calculate(input, WASM, wtns);
  return wtns;
}

/** The inputs of a letter with these claims, sealed by the test key */
const inputs = (claims: object) =>
  loginInputs(sign(claims), providerKey, SESSION, SALT);

// snarkjs keeps the curve's worker threads alive until they are terminated
after(async () => {
  await (
    globalThis as { curve_bn128?: { terminate(): Promise<void> } }
  ).curve_bn128?.terminate();
});

test("fixtures/input.json holds the fixture letter's inputs", () => {
  assert.deepEqual(input, inputs(CLAIMS));
});

test("the circuit proves the fixture letter to the release's public values", async () => {
  const wtns = await witness(input);

  const values = (await snarkjs.wtns.exportJson(wtns))
    .slice(1, 1 + publicValues.length)
    .map(String);
  assert.deepEqual(values, publicValues);
  assert.deepEqual(
    values,
    [
      identityHash(CLIENT_ID, SUB, SALT),
      keyHash(providerKey),
      CLAIMS.iat,
      SESSION.sessionKey,
      SESSION.expiry,
    ].map(String),
  );
  assert.ok(await snarkjs.wtns.check(R1CS, wtns));
});

test("the circuit refuses a letter changed after signing", async () => {
  const [header, , seal] = sign(CLAIMS).split(".");
  const changed = sign({ ...CLAIMS, sub: "123456789012345678902" });
  const [, payload] = changed.split(".");
  const letter = `${header}.${payload}.${seal}`;

  await assert.rejects(
    witness(loginInputs(letter, providerKey, SESSION, SALT)),
    /RSA_PKCS1_v1_5_Verify/,
  );
});

test("the circuit refuses a letter checked against another RSA key", async () => {
  const { publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const otherKey = publicKey.export({ format: "jwk" });

  await assert.rejects(
    witness(loginInputs(sign(CLAIMS), otherKey, SESSION, SALT)),
    /RSA_PKCS1_v1_5_Verify/,
  );
});

test("the circuit refuses another issuer", async () => {
  const otherIssuer = { ...CLAIMS, iss: "https://accounts.goggle.com" };

  await assert.rejects(witness(inputs(otherIssuer)), /AssertIssuer/);
});

test("the circuit refuses another session key or expiry", async () => {
  const otherKey = { ...input, session_key: "123" };
  const longerSession = { ...input, expiry: String(SESSION.expiry + 1n) };

  await assert.rejects(witness(otherKey), /AssertNonce/);
  await assert.rejects(witness(longerSession), /AssertNonce/);
});

test("the circuit refuses a payload start moved off the dot", async () => {
  const moved = { ...input, header_len: String(Number(input.header_len) + 4) };

  await assert.rejects(witness(moved), /Assert Failed/);
});

test("the circuit refuses a claim inside a nested object", async () => {
  // The nested claim comes first, so it is the one read
  const { sub, iat, ...rest } = CLAIMS;
  const nestedSub = { ...rest, iat, extra: { sub: "999" }, sub };
  const nestedIat = { ...rest, sub, extra: { iat: 1 }, iat };

  await assert.rejects(witness(inputs(nestedSub)), /EnforceNotNested/);
  await assert.rejects(witness(inputs(nestedIat)), /EnforceNotNested/);
});

test("the circuit refuses string bodies that disagree with the payload", async () => {
  const bodies = [...input.aud_field_string_bodies];
  bodies[0] = "1";

  await assert.rejects(
    witness({ ...input, aud_field_string_bodies: bodies }),
    /Assert Failed/,
  );
});
