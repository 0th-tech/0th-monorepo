import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { loginNonce } from "@0th/protocol";
import { createLocalJWKSet, exportJWK } from "jose";
import { startServer } from "../src/server.ts";
import { saltFrom } from "../src/salt.ts";
import { CLIENT_ID, SUB, google, letter } from "./letters.ts";

const SEED = new Uint8Array(32).fill(7);
// Nothing listens there: a request that got as far as the chain or the prover would fail with 500
const NOWHERE = "http://127.0.0.1:9";

const server = await startServer(
  {
    seed: SEED,
    clientId: CLIENT_ID,
    loginChecker: "0x123",
    accountClass: "0xabc",
    rpcUrl: NOWHERE,
    proverUrl: NOWHERE,
    account: { address: "0x456", privateKey: "0x789" },
    keys: createLocalJWKSet({ keys: [await exportJWK(google.publicKey)] }),
  },
  0,
);
after(() => server.close());

async function post(route: string, body: unknown) {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return { status: res.status, answer: await res.json() };
}

const login = { device_key: "0xabc", expiry: "0", randomness: "0xdef" };
const nonce = loginNonce(0xabcn, 0n, 0xdefn);

test("/salt gives the user's salt for a letter made for this dapp", async () => {
  assert.deepEqual(await post("/salt", { jwt: await letter() }), {
    status: 200,
    answer: { salt: `0x${saltFrom(SEED, CLIENT_ID, SUB).toString(16)}` },
  });
});

test("/salt refuses a letter made for another dapp", async () => {
  const jwt = await letter({ aud: "other dapp" });

  assert.equal((await post("/salt", { jwt })).status, 403);
});

test("/deploy refuses a letter made for another dapp before deploying", async () => {
  const jwt = await letter({ aud: "other dapp" });

  assert.equal((await post("/deploy", { jwt })).status, 403);
});

test("/prove refuses a letter made for another dapp before proving", async () => {
  const jwt = await letter({ aud: "other dapp", nonce });

  assert.equal((await post("/prove", { jwt, ...login })).status, 403);
});

test("/prove refuses a letter that names another device key before proving", async () => {
  const jwt = await letter({ nonce: loginNonce(0xabcn, 0n, 0x1n) });

  assert.deepEqual(await post("/prove", { jwt, ...login }), {
    status: 403,
    answer: { error: "the letter names another device key" },
  });
});

test("/prove refuses numbers the login checker cannot take", async () => {
  const jwt = await letter({ nonce });

  for (const [name, value] of [
    ["device_key", 12],
    [
      "device_key",
      "0x800000000000011000000000000000000000000000000000000000000000001",
    ],
    ["expiry", "0x10000000000000000"],
    ["randomness", "-1"],
  ] as const) {
    const { status } = await post("/prove", { jwt, ...login, [name]: value });
    assert.equal(status, 400, `${name} ${value}`);
  }
});
