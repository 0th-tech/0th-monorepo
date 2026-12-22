import {
  type AccountConfig,
  DEFAULT_SESSION_LENGTH,
  getAccount,
  prove,
  registerSession,
  StarkSigner,
  waitForSuccess,
} from "@0th/sdk";
import { loadNetwork, readDeployment } from "@0th/starknet-tooling";
import {
  type Account,
  type Call,
  cairo,
  CallData,
  type ProviderInterface,
  stark,
} from "starknet";
import { expect, test } from "vitest";
import { FakeProviderUser } from "./fake-provider.ts";
import { startFakeProver } from "./fake-prover.ts";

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
    name === "devnet" ? await startFakeProver(provider) : proverUrl();

  // A new provider user each run, since an address can be created only once
  const user = new FakeProviderUser();
  // A new address each run, so its balance shows only what this test sent
  const recipient = stark.randomAddress();

  // The deployer sends the proved run, and the user's account sends everything else
  async function login(session: StarkSigner, calls: Call[]) {
    const account = getAccount(provider, config, user.identity, session);
    const keyHash = await session.getKeyHash();
    const validUntil = Math.floor(Date.now() / 1000) + DEFAULT_SESSION_LENGTH;
    const loginCall = user.loginCall(config.loginChecker, keyHash, validUntil);
    const proved = await prove(prover, deployer, loginCall);
    await registerSession({
      account,
      config,
      identity: user.identity,
      keyHash,
      validUntil,
      proved,
      calls,
    });
    expect(await isKey(account, keyHash)).toBe(true);
    return account;
  }

  async function send(account: Account, call: Call) {
    const { transaction_hash } = await account.execute(call);
    await waitForSuccess(provider, transaction_hash);
  }

  // Fund the address before the account exists, as the user would from another wallet
  const firstSession = new StarkSigner();
  const { address } = getAccount(provider, config, user.identity, firstSession);
  await send(deployer, transfer(address, FUNDING));

  // The first login creates the account, registers the key, then does the user's action
  const first = await login(firstSession, [transfer(recipient, SMALL_AMOUNT)]);
  expect(await strkBalance(provider, recipient)).toBe(SMALL_AMOUNT);
  expect(BigInt(await first.getNonce())).toBe(2n);

  // The second login uses a new key, as from another device, and creates no account
  const second = await login(new StarkSigner(), []);
  expect(BigInt(await second.getNonce())).toBe(3n);

  // The first device is still logged in, and its key signs with no proof
  await send(first, transfer(recipient, SMALL_AMOUNT));

  // The second key sends most of the STRK back to the deployer
  const balance = await strkBalance(provider, address);
  await send(second, transfer(deployer.address, balance - FEE_MARGIN));
});
