import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Account, RpcError, RpcProvider, hash } from "starknet";
import { accountDeployer } from "../src/deploy.ts";

const CLASS = "0xabc";
const CHECKER = "0x123";
const NOWHERE = "http://127.0.0.1:9";

function addressOf(identity: string): string {
  return hash.calculateContractAddressFromHash(
    identity,
    CLASS,
    [identity, CHECKER],
    0,
  );
}

function notFound(): RpcError {
  return new RpcError(
    { code: 20, message: "Contract not found" },
    "starknet_getClassHashAt",
    {},
  );
}

function fakeChain() {
  const payer = new Account({
    provider: new RpcProvider({ nodeUrl: NOWHERE }),
    address: "0x456",
    signer: "0x789",
  });
  const deployed = new Set<string>();
  const log: string[] = [];
  const getClassHashAt = mock.method(
    payer.provider,
    "getClassHashAt",
    async (address: string) => {
      if (deployed.has(address)) return CLASS;
      throw notFound();
    },
  );
  // The funding transfer comes last and names the account; the fake's tx hash is that address
  const execute = mock.method(
    payer,
    "execute",
    async (calls: { calldata: string[] }[]) => {
      const address = calls.at(-1)!.calldata[0]!;
      log.push(`send ${address}`);
      return { transaction_hash: address };
    },
  );
  const waitForTransaction = mock.method(
    payer.provider,
    "waitForTransaction",
    async (address: string) => {
      await setImmediate();
      deployed.add(address);
      log.push(`land ${address}`);
      return { isSuccess: (): boolean => true };
    },
  );
  return { payer, deployed, log, getClassHashAt, execute, waitForTransaction };
}

test("accountDeployer sends a deploy only once the one before has landed", async () => {
  const { payer, log } = fakeChain();
  const deploy = accountDeployer(payer, CLASS, CHECKER);

  const addresses = await Promise.all([deploy("0x1"), deploy("0x2")]);

  const [a, b] = [addressOf("0x1"), addressOf("0x2")];
  assert.deepEqual(addresses, [a, b]);
  assert.deepEqual(log, [`send ${a}`, `land ${a}`, `send ${b}`, `land ${b}`]);
});

test("accountDeployer sends nothing for an account already there", async () => {
  const { payer, deployed, execute } = fakeChain();
  deployed.add(addressOf("0x1"));

  assert.equal(
    await accountDeployer(payer, CLASS, CHECKER)("0x1"),
    addressOf("0x1"),
  );
  assert.equal(execute.mock.callCount(), 0);
});

test("a failed deploy does not block the next one", async () => {
  const { payer, execute } = fakeChain();
  execute.mock.mockImplementationOnce(async () => {
    throw new Error("payer out of funds");
  });
  const deploy = accountDeployer(payer, CLASS, CHECKER);

  const [first, second] = [deploy("0x1"), deploy("0x2")];

  await assert.rejects(first, /payer out of funds/);
  assert.equal(await second, addressOf("0x2"));
});

test("a deploy that fails as the account is already there answers its address", async () => {
  const { payer, deployed, getClassHashAt, waitForTransaction } = fakeChain();
  // A lagging node misses the account, so the deploy is sent again and reverts
  deployed.add(addressOf("0x1"));
  getClassHashAt.mock.mockImplementationOnce(async () => {
    throw notFound();
  });
  waitForTransaction.mock.mockImplementationOnce(async () => ({
    isSuccess: () => false,
  }));

  assert.equal(
    await accountDeployer(payer, CLASS, CHECKER)("0x1"),
    addressOf("0x1"),
  );
});
