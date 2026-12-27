import {
  Account,
  type BigNumberish,
  type Call,
  type ProviderInterface,
  stark,
} from "starknet";
import {
  type AccountConfig,
  ensureAccountDeployed,
  UnsignedSigner,
} from "./account.ts";
import { waitForSuccess } from "./transaction.ts";

const DAY = 24 * 3600;
const SESSION_DAYS = 30;

// In seconds, like the block time the account compares it with
// It is public on chain, so it is rounded up to the day to hide the second of the login
export function defaultExpiry(): number {
  return Math.ceil(Date.now() / 1000 / DAY + SESSION_DAYS) * DAY;
}

// The prover answers -32005 when it is already making another proof
export const PROVER_BUSY = -32005;

export class ProverError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(`prover error: ${message}`);
    this.code = code;
  }
}

export type Proved = { proof: string; proofFacts: string[] };

// The login checker sends its own run, unsigned, so proving a login needs no private key
// The prover requires zero prices and tip, so the checker pays nothing
export async function prove(
  proverUrl: string,
  provider: ProviderInterface,
  call: Call,
): Promise<Proved> {
  const sender = new Account({
    provider,
    address: call.contractAddress,
    signer: new UnsignedSigner(),
    cairoVersion: "1",
  });
  const transaction = await sender.getSignedTransaction(call, {
    nonce: await sender.getNonce("latest"),
    tip: 0n,
    resourceBounds: {
      ...stark.zeroResourceBounds(),
      l2_gas: { max_amount: 0x10000000n, max_price_per_unit: 0n },
    },
  });
  const response = await fetch(proverUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "starknet_proveTransaction",
      params: { block_id: "latest", transaction },
    }),
  });
  const { result, error } = await response.json();
  if (error) throw new ProverError(error.code, JSON.stringify(error));
  return { proof: result.proof, proofFacts: result.proof_facts };
}

// The first login also creates the account, so its address must hold funds before
export async function registerSession({
  account,
  config,
  identity,
  keyHash,
  validUntil,
  proved,
  calls,
}: {
  account: Account;
  config: AccountConfig;
  identity: string;
  keyHash: string;
  validUntil: BigNumberish;
  proved: Proved;
  calls: Call[];
}): Promise<string> {
  const { provider } = account;
  const baseBlock = Number(proved.proofFacts[4]);

  await Promise.all([
    // The network refuses a proof whose base block is less than 10 blocks old
    provider.waitForBlock(baseBlock + 10, 1000),
    // starknet.js cannot estimate a fee for an account that does not exist yet
    ensureAccountDeployed(provider, config, identity),
  ]);

  const login: Call = {
    contractAddress: account.address,
    entrypoint: "register_key",
    calldata: [keyHash, validUntil],
  };
  const { transaction_hash } = await account.execute([login, ...calls], {
    ...proved,
    // Without it, starknet.js signs with nonce 0 when the node does not answer
    nonce: await account.getNonce(),
    // The account registers the key in __validate__, so the fee estimate must run it
    skipValidate: false,
  });
  await waitForSuccess(provider, transaction_hash);
  return transaction_hash;
}
