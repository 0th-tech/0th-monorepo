import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GOOGLE_ISS } from "@0th/protocol";
import {
  type PendingLogin,
  accountAddress,
  finishLogin,
  newLogin,
  newSessionKey,
  resumeSession,
  sessionAccount,
} from "@0th/starknet";
import {
  CallData,
  RpcProvider,
  cairo,
  ec,
  logger,
  shortString,
  type Account,
} from "starknet";

logger.setLogLevel("ERROR");

// Node has no localStorage of its own, so the sdk is given one backed by this map
const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => void stored.set(key, value),
  removeItem: (key) => void stored.delete(key),
} as Storage;

function need(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const rpcUrl = need("RPC_URL");
const provider = new RpcProvider({ nodeUrl: rpcUrl });
const deployment = {
  verifierClassHash: need("VERIFIER_CLASS_HASH"),
  registryAddress: need("REGISTRY_ADDRESS"),
  accountClassHash: need("ACCOUNT_CLASS_HASH"),
};
const config = {
  clientId: "e2e.apps.googleusercontent.com", // must match GOOGLE_CLIENT_ID in compose.yaml
  serverUrl: need("SERVER_URL"),
};
const pem = (path: string) =>
  crypto.createPrivateKey(readFileSync(new URL(path, import.meta.url)));
// The private halves of the keys that JWKS_URL in this directory's compose.yaml serves to the
// server, by kid. key-sync puts only e2e in the registry
const providerKeys = {
  e2e: pem("../../../../circuit/fixtures/test_rsa_key.pem"),
  unregistered: pem("../unregistered_rsa_key.pem"),
};

const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

function login(
  sub: string,
  kid: keyof typeof providerKeys = "e2e",
  key = providerKeys[kid],
): PendingLogin {
  const { nonce, ...pending } = newLogin({}, newSessionKey());
  const now = Math.floor(Date.now() / 1000);

  const b64 = (part: object) =>
    Buffer.from(JSON.stringify(part)).toString("base64url");
  const signed = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64({
    iss: GOOGLE_ISS,
    aud: config.clientId,
    sub,
    nonce,
    iat: now,
    exp: now + 3600,
  })}`;
  const seal = crypto.sign("sha256", Buffer.from(signed), key);
  return { ...pending, jwt: `${signed}.${seal.toString("base64url")}` };
}

const mint = (address: string) =>
  fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "devnet_mint",
      params: { address, amount: 10e18, unit: "FRI" },
    }),
  });

/// Sends one STRK unit from the account to itself, and returns the signature it carried
async function transfer(account: Account) {
  const { transaction_hash } = await account.execute({
    contractAddress: STRK,
    entrypoint: "transfer",
    calldata: CallData.compile([account.address, cairo.uint256(1)]),
  });
  await provider.waitForTransaction(transaction_hash, { retryInterval: 500 });
  const tx = await provider.getTransactionByHash(transaction_hash);
  assert.ok("signature" in tx);
  return tx.signature;
}

const expiry = async (address: string, privateKey: string) => {
  const [value] = await provider.callContract({
    contractAddress: address,
    entrypoint: "get_session_expiry",
    calldata: [ec.starkCurve.getStarkKey(privateKey)],
  });
  return BigInt(value!);
};

// is_valid_signature accepts a session only after the registry confirmed its provider key
async function confirmed(address: string, privateKey: string) {
  const hash = "0x123";
  const { r, s } = ec.starkCurve.sign(hash, privateKey);
  const [result] = await provider.callContract({
    contractAddress: address,
    entrypoint: "is_valid_signature",
    calldata: CallData.compile([
      hash,
      [ec.starkCurve.getStarkKey(privateKey), r, s],
    ]),
  });
  return BigInt(result!) === BigInt(shortString.encodeShortString("VALID"));
}

test("a user's logins land on one account: the first deploys it, the next registers in a transfer", async () => {
  const sub = String(Date.now());
  const first = await finishLogin(login(sub), config);
  const address = accountAddress(deployment, first.identity);
  await mint(address);

  // The first transfer deploys the account, which registers the session from the proof
  const firstAccount = sessionAccount(provider, deployment, first);
  assert.equal((await transfer(firstAccount)).length, 3);
  assert.equal(
    BigInt(await provider.getClassHashAt(address)),
    BigInt(deployment.accountClassHash),
  );

  // The same user logs in again: same account, and the new session's proof goes with its first transfer
  const second = await finishLogin(login(sub), config);
  assert.equal(second.identity, first.identity);
  const secondAccount = sessionAccount(provider, deployment, second);
  assert.ok((await transfer(secondAccount)).length > 3);

  // After a reload, the stored session signs without its proof, since its key is registered
  const resumed = sessionAccount(provider, deployment, resumeSession()!);
  assert.equal((await transfer(resumed)).length, 3);

  assert.equal(await expiry(address, first.privateKey), first.expiry);
  assert.equal(await expiry(address, second.privateKey), second.expiry);
  assert.ok(await confirmed(address, first.privateKey));
  assert.ok(await confirmed(address, second.privateKey));

  // Another user gets another account
  const other = await finishLogin(login(`${sub}0`), config);
  assert.notEqual(accountAddress(deployment, other.identity), address);
});

test("a proof made from one user's letter is refused by another user's account", async () => {
  const sub = String(Date.now());
  const user = await finishLogin(login(sub), config);
  const victim = await finishLogin(login(`${sub}0`), config);
  await mint(accountAddress(deployment, victim.identity));

  const forged = { ...user, identity: victim.identity };
  await assert.rejects(
    transfer(sessionAccount(provider, deployment, forged)),
    /wrong identity/,
  );
});

test("a letter sealed by a key the provider does not serve is refused by the server", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  await assert.rejects(
    finishLogin(login(String(Date.now()), "e2e", privateKey), config),
    /refused the letter/,
  );
});

test("a letter sealed by a key the registry does not hold is refused on chain", async () => {
  const user = await finishLogin(
    login(String(Date.now()), "unregistered"),
    config,
  );
  const address = accountAddress(deployment, user.identity);
  await mint(address);

  // The server proves the letter, and the account refuses its key in the first transfer
  await assert.rejects(
    transfer(sessionAccount(provider, deployment, user)),
    /login refused/,
  );
  assert.equal(await expiry(address, user.privateKey), 1n);
  assert.ok(!(await confirmed(address, user.privateKey)));

  // After a reload, the stored session is refused again
  await assert.rejects(
    transfer(sessionAccount(provider, deployment, resumeSession()!)),
    /login refused/,
  );
});
