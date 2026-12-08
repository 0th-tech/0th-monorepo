// Runs the dapp's server with the settings in the environment (see .env.example)
import { startServer } from "./server.ts";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

const seed = need("SALT_SEED");
if (!/^[0-9a-f]{64}$/i.test(seed))
  throw new Error("SALT_SEED must be 64 hex digits");
const port = Number(process.env.SERVER_PORT ?? 8080);

await startServer(
  {
    seed: Buffer.from(seed, "hex"),
    clientId: need("GOOGLE_CLIENT_ID"),
    loginChecker: need("LOGIN_CHECKER_ADDRESS"),
    rpcUrl:
      process.env.STARKNET_RPC_URL ??
      "https://sepolia.nodes.starknet.org/rpc/v0_10",
    proverUrl: process.env.PROVER_URL ?? "http://127.0.0.1:3000",
    provingAccount: {
      address: need("PROVING_ACCOUNT_ADDRESS"),
      privateKey: need("PROVING_ACCOUNT_PRIVATE_KEY"),
    },
  },
  port,
);
console.log(`server on http://127.0.0.1:${port}`);
