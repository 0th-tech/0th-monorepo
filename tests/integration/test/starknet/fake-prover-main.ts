import { RpcProvider } from "starknet";
import { createFakeProver } from "./fake-prover.ts";

const PORT = 3000;

const provider = new RpcProvider({ nodeUrl: process.env.STARKNET_RPC_URL });
createFakeProver(provider).listen(PORT, () =>
  console.log(`FAKE prover, for devnet only, listening on port ${PORT}`),
);
