// MOCK: stands in for StarkWare's SNIP-36 prover, which cannot read devnet (no storage proofs).
// It runs the transaction on devnet instead of proving it.
// It answers as the real prover does: facts in the sequencer's layout, and a dummy proof.
// The facts hold the hashes of the messages the run sent.
// Devnet (--proof-mode none) ignores the proof and checks the facts' header as Sepolia does
import { createServer } from "node:http";
import { hash, num } from "starknet";

const RPC_URL = required("RPC_URL");
const PORT = Number(new URL(required("PROVER_URL")).port);
const STRK =
  "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
// A proof version and virtual OS program hash that Starknet 0.14.4 accepts
const PROOF_VERSION = text("PROOF2");
const PROGRAM_HASH =
  "0x1c7be3225dfb33359b3ba9ffbe1542b7da27879b6d89f47b967e512463fd324";
const SPEC_VERSION = "0.10.4";
const DUMMY_PROOF = Buffer.from("MOCK: not a proof").toString("base64");

type RpcErrorBody = { code: number; message: string; data?: unknown };
type Message = {
  order: number;
  from_address: string;
  to_address: string;
  payload: string[];
};
type Invocation = { messages: Message[]; calls: Invocation[] };
type Trace = {
  execute_invocation: Invocation | { revert_reason: string };
};
type ProveParams = { block_id: unknown; transaction: unknown };
type Request = { id: unknown; method: string; params: ProveParams };

class RpcFailure extends Error {
  readonly body: RpcErrorBody;

  constructor(body: RpcErrorBody) {
    super(body.message);
    this.body = body;
  }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run make from the root`);
  return value;
}

/** A Cairo short string */
function text(value: string): string {
  return `0x${Buffer.from(value).toString("hex")}`;
}

async function devnet<T>(method: string, params: unknown): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: RpcErrorBody };
  if (body.error) throw new RpcFailure(body.error);
  return body.result as T;
}

function sentMessages(call: Invocation): Message[] {
  return [...call.messages, ...call.calls.flatMap(sentMessages)];
}

/** The hash the OS gives an L2→L1 message: Poseidon(from, to, payload length, payload...) */
function messageHash({ from_address, to_address, payload }: Message): string {
  return num.toHex(
    hash.computePoseidonHashOnElements([
      from_address,
      to_address,
      payload.length,
      ...payload,
    ]),
  );
}

async function prove({ block_id, transaction }: ProveParams) {
  const [[simulation], block, chainId] = await Promise.all([
    devnet<{ transaction_trace: Trace }[]>("starknet_simulateTransactions", {
      block_id,
      transactions: [transaction],
      // The prover's transaction has zero fee bounds and pays nothing
      simulation_flags: ["SKIP_FEE_CHARGE"],
    }),
    devnet<{ block_number: number; block_hash: string }>(
      "starknet_getBlockWithTxHashes",
      { block_id },
    ),
    devnet<string>("starknet_chainId", {}),
  ]);
  const run = simulation!.transaction_trace.execute_invocation;
  if ("revert_reason" in run) {
    // As the real prover: a reverted transaction cannot be proved
    throw new RpcFailure({
      code: -32603,
      message: "Internal error",
      data: `Reverted transactions are not supported; revert reason: ${run.revert_reason}`,
    });
  }
  const messages = sentMessages(run).sort((a, b) => a.order - b.order);
  const configHash = hash.blake2sHashMany(
    [text("StarknetOsConfig4"), chainId, STRK].map(BigInt),
  );
  const proof_facts = [
    PROOF_VERSION,
    text("VIRTUAL_SNOS"),
    PROGRAM_HASH,
    text("VIRTUAL_SNOS0"),
    num.toHex(block.block_number),
    block.block_hash,
    num.toHex(configHash),
    num.toHex(messages.length),
    ...messages.map(messageHash),
  ];
  console.log(
    `fake proof at block ${block.block_number}, ${messages.length} message(s)`,
  );
  return {
    proof: DUMMY_PROOF,
    proof_facts,
    l2_to_l1_messages: messages.map(({ order: _, ...message }) => message),
  };
}

async function handle({ method, params }: Request): Promise<unknown> {
  if (method === "starknet_specVersion") return SPEC_VERSION;
  if (method === "starknet_proveTransaction") return prove(params);
  throw new RpcFailure({ code: -32601, message: "Method not found" });
}

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk);
  let request: Request | undefined;
  let answer: { result: unknown } | { error: RpcErrorBody };
  try {
    request = JSON.parse(Buffer.concat(chunks).toString()) as Request;
    answer = { result: await handle(request) };
  } catch (e) {
    console.log(`fake prover refused: ${e}`);
    answer = {
      error:
        e instanceof RpcFailure
          ? e.body
          : { code: -32603, message: "Internal error", data: String(e) },
    };
  }
  res
    .writeHead(200, { "content-type": "application/json" })
    .end(
      JSON.stringify({ jsonrpc: "2.0", id: request?.id ?? null, ...answer }),
    );
});
server.listen(PORT, "127.0.0.1", () =>
  console.log(`fake prover on http://127.0.0.1:${PORT}, reading ${RPC_URL}`),
);
