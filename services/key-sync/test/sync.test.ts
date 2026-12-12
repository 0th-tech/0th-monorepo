import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { type Registry, keySync, repeat } from "../src/sync.ts";
import { rsaKey, served } from "./google.ts";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function fakeRegistry() {
  const known = new Set<string>();
  const renewals: string[][] = [];
  const registry: Registry = {
    isKey: async (hash) => known.has(hash),
    renew: async (hashes) => {
      renewals.push(hashes);
      for (const hash of hashes) known.add(hash);
    },
  };
  return { known, renewals, registry };
}

test("keySync renews all keys on its first pass and once a day, and a refused key at once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { known, renewals, registry } = fakeRegistry();
  const pass = keySync(registry, served([rsaKey("a"), rsaKey("b")]));

  const first = await pass();
  const [a, b] = first.served.map((key) => key.hash);
  assert.deepEqual(first.renewed, first.served);
  assert.deepEqual(renewals, [[a, b]]);

  t.mock.timers.tick(HOUR_MS);
  assert.deepEqual((await pass()).renewed, []);
  assert.equal(renewals.length, 1);

  // As a key Google has just added, or one that expired
  known.delete(b!);
  t.mock.timers.tick(HOUR_MS);
  assert.deepEqual(
    (await pass()).renewed.map((key) => key.hash),
    [b],
  );
  assert.deepEqual(renewals[1], [b]);

  t.mock.timers.tick(22 * HOUR_MS);
  assert.deepEqual((await pass()).renewed, first.served);
  assert.deepEqual(renewals[2], [a, b]);
});

test("keySync renews nothing when Google serves no usable key", async () => {
  const { renewals, registry } = fakeRegistry();
  const pass = keySync(registry, served([{ kty: "EC", alg: "ES256" }]));

  await assert.rejects(pass(), /no key the login checker can use/);
  assert.deepEqual(renewals, []);
});

test("keySync tries the daily renewal again after a failed one", async () => {
  const { registry } = fakeRegistry();
  const failing = mock.method(registry, "renew", async () => {
    throw new Error("rpc down");
  });
  const pass = keySync(registry, served([rsaKey("a")]));

  await assert.rejects(pass(), /rpc down/);
  failing.mock.restore();
  assert.equal((await pass()).renewed.length, 1);
});

test("repeat tries a failed pass again after five minutes, and a good one after an hour", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const results = [false, true];
  let passes = 0;
  void repeat(async () => results[passes++] ?? true);
  const passesAfter = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise(setImmediate);
    return passes;
  };

  assert.equal(await passesAfter(0), 1);
  assert.equal(await passesAfter(5 * MINUTE_MS), 2);
  assert.equal(await passesAfter(HOUR_MS - MINUTE_MS), 2);
  assert.equal(await passesAfter(MINUTE_MS), 3);
});
