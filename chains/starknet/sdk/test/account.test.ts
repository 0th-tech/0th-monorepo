import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { LoginExpired, type Session } from "@0th/sdk";
import { Account, RpcProvider, type UniversalDetails, ec } from "starknet";
import { DeviceAccount, DeviceSigner } from "../src/account.ts";
import { newDeviceKey } from "../src/login.ts";

// Node has no localStorage
const stored = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
});

class OpenSigner extends DeviceSigner {
  sign = (hash: string) => this.signRaw(hash);
}

// The facts header keeps the base block number at index 4 (account/src/proof_facts.cairo)
const BASE_BLOCK = 100;
const proofFacts = ["0x1", "0x2", "0x3", "0x4", "0x64", "0x5", "0x6", "0x0"];

const session = (): Session => ({
  address: "0xa",
  deviceKey: newDeviceKey(),
  expiry: 0n,
  login: {
    jwt: "header.payload.seal",
    randomness: 3n,
    proof: { proof: "cHJvb2Y=", proofFacts },
  },
});

/** A fake chain: the account holds the device key once a transaction lands */
function chain(t: TestContext, tip: number) {
  const provider = new RpcProvider({ nodeUrl: "http://chain" });
  let registered = false;
  t.mock.method(provider, "getBlockNumber", async () => tip);
  t.mock.method(provider, "callContract", async () => [
    registered ? "0x1" : "0x0",
  ]);
  t.mock.method(provider, "waitForTransaction", async () => {
    registered = true;
  });
  const sent: UniversalDetails[] = [];
  t.mock.method(
    Account.prototype,
    "execute",
    async (_: unknown, details: UniversalDetails) => {
      sent.push(details);
      return { transaction_hash: "0x1" };
    },
  );
  return { provider, sent };
}

const transfer = { contractAddress: "0xb", entrypoint: "transfer" };

test("a device signature is [key, r, s] by the key, then the extra values", async () => {
  const { privateKey, publicKey } = newDeviceKey();
  const hash = "0x1234";

  const [key, r, s, ...extra] = (await new OpenSigner(privateKey, ["0x0"]).sign(
    hash,
  )) as string[];

  assert.equal(BigInt(key!), publicKey);
  const signature = new ec.starkCurve.Signature(BigInt(r!), BigInt(s!));
  // verify takes the full point; the account checks the same signature against its x, the key
  const point = ec.starkCurve.getPublicKey(privateKey);
  assert.ok(ec.starkCurve.verify(signature, hash, point));
  assert.deepEqual(extra, ["0x0"]);
});

test("the login transaction carries the proof and estimates its own fee; later ones do not", async (t) => {
  const { provider, sent } = chain(t, BASE_BLOCK + 50);
  const account = new DeviceAccount(provider, session(), "http://server");
  const resourceBounds = {
    l1_gas: { max_amount: 1n, max_price_per_unit: 1n },
    l2_gas: { max_amount: 1n, max_price_per_unit: 1n },
    l1_data_gas: { max_amount: 1n, max_price_per_unit: 1n },
  };

  await account.execute(transfer, { resourceBounds });
  await account.execute(transfer);

  assert.deepEqual(sent[0], {
    proof: "cHJvb2Y=",
    proofFacts,
    skipValidate: false,
  });
  assert.deepEqual(sent[1], {});
});

test("a transaction sent while the login is on its way waits for it, then goes without the proof", async (t) => {
  const { provider, sent } = chain(t, BASE_BLOCK + 50);
  const account = new DeviceAccount(provider, session(), "http://server");

  await Promise.all([account.execute(transfer), account.execute(transfer)]);

  assert.deepEqual(sent, [
    { proof: "cHJvb2Y=", proofFacts, skipValidate: false },
    {},
  ]);
});

test("a fee estimate before the login prices the login transaction; later ones do not", async (t) => {
  const { provider } = chain(t, BASE_BLOCK + 50);
  const estimated: UniversalDetails[] = [];
  t.mock.method(
    Account.prototype,
    "estimateInvokeFee",
    async (_: unknown, details: UniversalDetails) => {
      estimated.push(details);
      return {};
    },
  );
  const account = new DeviceAccount(provider, session(), "http://server");

  await account.estimateInvokeFee(transfer);
  await account.execute(transfer);
  await account.estimateInvokeFee(transfer);

  assert.deepEqual(estimated, [
    { proof: "cHJvb2Y=", proofFacts, skipValidate: false },
    {},
  ]);
});

test("a proof too old for the account ends the session with LoginExpired", async (t) => {
  const { provider, sent } = chain(t, BASE_BLOCK + 2000);
  const account = new DeviceAccount(provider, session(), "http://server");

  await assert.rejects(account.execute(transfer), LoginExpired);
  assert.equal(sent.length, 0);
});
