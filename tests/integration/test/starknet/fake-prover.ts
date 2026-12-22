import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import {
  type Account,
  CairoBytes31,
  hash,
  num,
  type ProviderInterface,
} from "starknet";
import { onTestFinished } from "vitest";

// FAKE values that only devnet accepts, an allowed program hash and devnet's own config hash
const PROGRAM_HASH =
  "0x1c7be3225dfb33359b3ba9ffbe1542b7da27879b6d89f47b967e512463fd324";
const CONFIG_HASH =
  "0x57ed4d5e20d617d8cc087a5882eae4f71d005172326be6439b2e1fd8b4dc57";

// FAKE proof bytes, which devnet never reads since it runs with --proof-mode none
const DUMMY_PROOF = "AAAAAA==";

type SignedTransaction = Awaited<ReturnType<Account["getSignedTransaction"]>>;
type Message = { order: number; to_address: string; payload: string[] };
type SentMessage = Message & { from_address: string };
type Invocation = {
  contract_address: string;
  calls: Invocation[];
  messages: Message[];
};

function text(value: string) {
  return CairoBytes31.fromText(value).toHexString();
}

function sentMessages(invocation: Invocation): SentMessage[] {
  const own = invocation.messages.map((message) => ({
    ...message,
    from_address: invocation.contract_address,
  }));
  return [...own, ...invocation.calls.flatMap(sentMessages)];
}

// The real prover refuses these too, so a bad request already fails on devnet
function checkRequest(
  method: string,
  { tip, resource_bounds }: SignedTransaction,
) {
  if (method !== "starknet_proveTransaction") {
    throw new Error(`unknown method ${method}`);
  }
  const prices = Object.values(resource_bounds).map(
    (bound) => bound.max_price_per_unit,
  );
  if ([tip, ...prices].some((value) => BigInt(value) !== 0n)) {
    throw new Error("the tip and all gas prices must be zero");
  }
  if (BigInt(resource_bounds.l2_gas.max_amount) === 0n) {
    throw new Error("l2_gas.max_amount must not be zero");
  }
}

// FAKE prover, which runs the transaction on devnet and returns facts in the real layout
async function proveTransaction(
  provider: ProviderInterface,
  transaction: SignedTransaction,
) {
  // Devnet keeps no older state, so the base block is the latest one
  const block = await provider.getBlockLatestAccepted();
  const response = await provider.channel.fetch(
    "starknet_simulateTransactions",
    {
      block_id: "latest",
      transactions: [transaction],
      simulation_flags: ["SKIP_FEE_CHARGE"],
    },
  );
  const { result, error } = await response.json();
  if (error) throw new Error(JSON.stringify(error));

  const invocation: Invocation & { revert_reason?: string } =
    result[0].transaction_trace.execute_invocation;
  if (invocation.revert_reason) {
    throw new Error(
      `Reverted transactions are not supported; revert reason: ${invocation.revert_reason}`,
    );
  }

  const messages = sentMessages(invocation).sort((a, b) => a.order - b.order);
  const messageHashes = messages.map(({ from_address, to_address, payload }) =>
    hash.computePoseidonHashOnElements([
      from_address,
      to_address,
      payload.length,
      ...payload,
    ]),
  );
  const proofFacts = [
    text("PROOF2"),
    text("VIRTUAL_SNOS"),
    PROGRAM_HASH,
    text("VIRTUAL_SNOS0"),
    num.toHex(block.block_number),
    block.block_hash,
    CONFIG_HASH,
    num.toHex(messages.length),
    ...messageHashes,
  ];
  return { proof: DUMMY_PROOF, proof_facts: proofFacts };
}

export async function startFakeProver(provider: ProviderInterface) {
  const server = createServer(async (request, response) => {
    const { id, method, params } = (await json(request)) as {
      id: number;
      method: string;
      params: { transaction: SignedTransaction };
    };
    let reply;
    try {
      checkRequest(method, params.transaction);
      reply = { result: await proveTransaction(provider, params.transaction) };
    } catch (e) {
      const data = e instanceof Error ? e.message : String(e);
      reply = { error: { code: -32603, message: "Internal error", data } };
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  onTestFinished(() => void server.close());
  return `http://127.0.0.1:${port}`;
}
