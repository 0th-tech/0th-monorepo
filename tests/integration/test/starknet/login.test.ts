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
import { type Account, type Call, cairo, CallData } from "starknet";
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

async function strkBalance(account: Account) {
  const [low] = await account.provider.callContract({
    contractAddress: STRK,
    entrypoint: "balance_of",
    calldata: [account.address],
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

test("a provider user logs in twice, and each session key signs transfers", async () => {
  const { deployer, deploymentFile } = await loadNetwork();
  const { provider } = deployer;
  const deployment = await readDeployment(deploymentFile);
  const config: AccountConfig = {
    classHash: deployment.account.classHash,
    loginChecker: deployment.loginChecker.address,
  };
  const prover = await startFakeProver(provider);

  // The deployer sends the proved run, and the user's account sends everything else
  async function login(
    user: FakeProviderUser,
    session: StarkSigner,
    calls: Call[],
  ) {
    const account = getAccount(provider, config, user.identity, session);
    const keyHash = await session.getKeyHash();
    const validUntil = Math.floor(Date.now() / 1000) + DEFAULT_SESSION_LENGTH;
    const loginCall = user.loginCall(config.loginChecker, keyHash, validUntil);
    const proved = await prove(prover.url, deployer, loginCall);
    const transactionHash = await registerSession({
      account,
      config,
      identity: user.identity,
      keyHash,
      validUntil,
      proved,
      calls,
    });
    return { account, keyHash, proved, transactionHash };
  }

  try {
    // A new provider user each run, since an address can be created only once
    const user = new FakeProviderUser();
    const firstSession = new StarkSigner();

    // Fund the address before the account exists, as the user would from another wallet
    const address = getAccount(
      provider,
      config,
      user.identity,
      firstSession,
    ).address;
    const funding = await deployer.execute(transfer(address, FUNDING));
    await waitForSuccess(provider, funding.transaction_hash);

    // First login: the account creates itself, then registers the key and sends a transfer
    const first = await login(user, firstSession, [
      transfer(deployer.address, SMALL_AMOUNT),
    ]);

    // Verify the transaction carried the proof, the key is live, and the account sent both
    const sent = await provider.getTransactionByHash(first.transactionHash, {
      includeProofFacts: true,
    });
    // The node returns proof_facts when asked, but the types of starknet.js do not list it
    const { proof_facts: sentFacts } = sent as { proof_facts?: string[] };
    expect(sentFacts?.map(BigInt)).toEqual(first.proved.proofFacts.map(BigInt));
    expect(await isKey(first.account, first.keyHash)).toBe(true);
    expect(BigInt(await first.account.getNonce())).toBe(2n);

    // The session key signs another transfer, with no proof
    const second = await first.account.execute(
      transfer(deployer.address, SMALL_AMOUNT),
    );
    await waitForSuccess(provider, second.transaction_hash);

    // Second login with a new key, as from another device: the account exists, so one transaction
    const other = await login(user, new StarkSigner(), []);
    expect(await isKey(other.account, other.keyHash)).toBe(true);
    expect(BigInt(await other.account.getNonce())).toBe(4n);

    // The second key sends most of the STRK back to the deployer
    const balance = await strkBalance(other.account);
    const refund = await other.account.execute(
      transfer(deployer.address, balance - FEE_MARGIN),
    );
    await waitForSuccess(provider, refund.transaction_hash);
  } finally {
    prover.close();
  }
});
