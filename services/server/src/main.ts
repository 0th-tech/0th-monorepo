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
    accountClass: need("ACCOUNT_CLASS_HASH"),
    rpcUrl: need("RPC_URL"),
    proverUrl: need("PROVER_URL"),
    account: {
      address: need("SERVER_ACCOUNT_ADDRESS"),
      privateKey: need("SERVER_ACCOUNT_PRIVATE_KEY"),
    },
  },
  port,
);
console.log(`server on http://127.0.0.1:${port}`);
