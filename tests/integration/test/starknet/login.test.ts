import {
  type AccountConfig,
  defaultExpiry,
  fetchProof,
  fetchSalt,
  getAccount,
  identity,
  loginNonce,
  providerKeyHash,
  registerSession,
  StarkSigner,
  waitForSuccess,
} from "@0th/sdk";
import { createDappServer } from "@0th/server";
import { loadNetwork, readDeployment } from "@0th/starknet-tooling";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  type Account,
  type Call,
  cairo,
  CallData,
  type ProviderInterface,
  stark,
} from "starknet";
import { expect, onTestFinished, test } from "vitest";
import { FakeProvider } from "./fake-provider.ts";
import { createFakeProver } from "./fake-prover.ts";
import { listen } from "./listen.ts";

// Same address on devnet and Sepolia
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

// Each login must hold about 3.8 STRK on Sepolia, since starknet.js reserves more than it spends
const FUNDING = 8n * 10n ** 18n;
const SMALL_AMOUNT = 10n ** 15n;
// Left on the account for the fee of its last transfer
const FEE_MARGIN = 2n * 10n ** 17n;

function transfer(recipient: string, amount: bigint): Call {
  return {
    contractAddress: STRK,
    entrypoint: "transfer",
    calldata: CallData.compile({ recipient, amount: cairo.uint256(amount) }),
  };
}

async function strkBalance(provider: ProviderInterface, address: string) {
  const [low] = await provider.callContract({
    contractAddress: STRK,
    entrypoint: "balance_of",
    calldata: [address],
  });
  return BigInt(low);
}

async function isKey(account: Account, keyHash: string) {
  const [result] = await account.provider.callContract({
    contractAddress: account.address,
    entrypoint: "is_key",
    calldata: [keyHash],
  });
  return BigInt(result) === 1n;
}

test("a provider user logs in on two devices, and both session keys sign", async () => {
  const { name, deployer, deploymentFile, proverUrl } = await loadNetwork();
  const { provider } = deployer;
  const deployment = await readDeployment(deploymentFile);
  const config: AccountConfig = {
    classHash: deployment.account.classHash,
    loginChecker: deployment.loginChecker.address,
  };
  // The real prover does not work on devnet, so the test starts a fake one
  const prover =
    name === "devnet" ? await listen(createFakeProver(provider)) : proverUrl();

  async function send(account: Account, calls: Call | Call[]) {
    const { transaction_hash } = await account.execute(calls);
    await waitForSuccess(provider, transaction_hash);
  }

  const tokenProvider = new FakeProvider();
  const { issuer, clientId, modulus } = tokenProvider;
  const registryCall = (entrypoint: string): Call => ({
    contractAddress: deployment.registry.address,
    entrypoint,
    calldata: [providerKeyHash(issuer, modulus)],
  });

  const keysUrl = await listen(
    createServer((_, response) => {
      response.end(JSON.stringify(tokenProvider.keyList()));
    }),
  );
  // A new seed each run gives a new address, since an address can be created only once
  const server = await listen(
    createDappServer({
      issuer,
      keysUrl,
      clientId,
      saltSeed: randomBytes(32),
      loginChecker: config.loginChecker,
      proverUrl: prover,
      provider,
    }),
  );
  const userId = "123456789012345678901";
  // A new address each run, so its balance shows only what this test sent
  const recipient = stark.randomAddress();

  // The page has a new session key, and finds the user's account from the token and the salt
  async function logIn() {
    const session = new StarkSigner();
    const request = {
      keyHash: await session.getKeyHash(),
      validUntil: defaultExpiry(),
      randomness: stark.randomAddress(),
    };
    const token = tokenProvider.logIn(userId, loginNonce(request));
    const salt = await fetchSalt(server, token);
    const userIdentity = identity({ issuer, clientId, userId, salt });
    const account = getAccount(provider, config, userIdentity, session);

    // The login checker sends the proved run, and the user's account sends everything else
    async function register(calls: Call[]) {
      const { keyHash, validUntil } = request;
      const proved = await fetchProof(server, { token, ...request });
      await registerSession({
        account,
        config,
        identity: userIdentity,
        keyHash,
        validUntil,
        proved,
        calls,
      });
      expect(await isKey(account, keyHash)).toBe(true);
    }
    return { account, register };
  }

  // The registry trusts the test provider's key only during this test
  // Fund the address before the account exists, as the user would from another wallet
  const first = await logIn();
  const { address } = first.account;
  await send(deployer, [registryCall("renew_key"), transfer(address, FUNDING)]);
  onTestFinished(() => send(deployer, registryCall("remove_key")));

  // The first login creates the account, registers the key, then does the user's action
  await first.register([transfer(recipient, SMALL_AMOUNT)]);
  expect(await strkBalance(provider, recipient)).toBe(SMALL_AMOUNT);
  expect(BigInt(await first.account.getNonce())).toBe(2n);

  // The second login uses a new key, as from another device, and creates no account
  const second = await logIn();
  await second.register([]);
  expect(BigInt(await second.account.getNonce())).toBe(3n);

  // The first device is still logged in, and its key signs with no proof
  await send(first.account, transfer(recipient, SMALL_AMOUNT));

  // The second key sends most of the STRK back to the deployer
  const balance = await strkBalance(provider, address);
  await send(second.account, transfer(deployer.address, balance - FEE_MARGIN));
});
