// Client of StarkWare's SNIP-36 prover (transaction-prover), which runs a transaction in a virtual
// block on top of a real one and proves it
import { setTimeout as sleep } from "node:timers/promises";
import {
  Signer,
  type Call,
  type ResourceBoundsBN,
  type RpcProvider,
  num,
  stark,
  transaction,
} from "starknet";

// The gateway refuses proof facts whose base block is less than 10 blocks old
const PROOF_BLOCK_AGE = 10;

/** The account whose transaction the prover runs. The transaction pays no fee: it is never sent */
export type ProvingAccount = { address: string; privateKey: string };

/** The prover's answer, as the transaction that uses it needs it */
export type Proof = { proof: string; proof_facts: string[] };

async function rpc<T>(
  url: string,
  method: string,
  params: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (body.result === undefined) {
    throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  }
  return body.result;
}

/** Waits up to 2 min for the prover to answer, as it does once started */
export async function waitForProver(proverUrl: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await rpc<string>(proverUrl, "starknet_specVersion", []);
      return;
    } catch {
      await sleep(2000);
    }
  }
  throw new Error(`no prover at ${proverUrl}`);
}

/**
 * Proves call as the account's transaction in a virtual block on a recent block, and returns once
 * a transaction may carry the proof. The transaction is never sent, so every price is 0
 */
export async function prove(
  provider: RpcProvider,
  proverUrl: string,
  account: ProvingAccount,
  call: Call,
): Promise<Proof> {
  const [tip, chainId] = await Promise.all([
    provider.getBlockNumber(),
    provider.getChainId(),
  ]);
  // One block behind the tip: the public RPC's nodes lag each other, so a block one node just
  // reported may be unknown to the next
  const block = tip - 1;
  const nonce = await provider.getNonceForAddress(account.address, block);
  const resourceBounds: ResourceBoundsBN = {
    l1_gas: { max_amount: 0n, max_price_per_unit: 0n },
    // A full letter check runs ~146M L2 gas in snforge
    l2_gas: { max_amount: 0x20000000n, max_price_per_unit: 0n },
    l1_data_gas: { max_amount: 0x1b0n, max_price_per_unit: 0n },
  };
  const signature = await new Signer(account.privateKey).signTransaction(
    [call],
    {
      walletAddress: account.address,
      cairoVersion: "1",
      chainId,
      nonce,
      version: "0x3",
      resourceBounds,
      tip: 0,
      paymasterData: [],
      accountDeploymentData: [],
      nonceDataAvailabilityMode: "L1",
      feeDataAvailabilityMode: "L1",
    },
  );
  const started = Date.now();
  const { proof, proof_facts } = await rpc<Proof>(
    proverUrl,
    "starknet_proveTransaction",
    {
      block_id: { block_number: block },
      transaction: {
        type: "INVOKE",
        version: "0x3",
        sender_address: account.address,
        calldata: transaction.getExecuteCalldata([call], "1").map(num.toHex),
        nonce: num.toHex(nonce),
        resource_bounds: stark.resourceBoundsToHexString(resourceBounds),
        tip: "0x0",
        paymaster_data: [],
        account_deployment_data: [],
        nonce_data_availability_mode: "L1",
        fee_data_availability_mode: "L1",
        signature: stark.signatureToHexArray(signature),
      },
    },
  );
  console.log(
    `  proved at block ${block} in ${(Date.now() - started) / 1000} s`,
  );
  await provider.waitForBlock(block + PROOF_BLOCK_AGE, 3000);
  return { proof, proof_facts };
}
