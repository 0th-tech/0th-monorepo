import { isDeployed, PROVIDERS } from "@0th/sdk";
import { deploymentFile, readDeployment } from "@0th/starknet-tooling";
import { RpcProvider } from "starknet";
import { parseSeed } from "./salt.ts";
import { createDappServer } from "./server.ts";

const PORT = 3001;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
}

const { loginChecker } = await readDeployment(deploymentFile(env("NETWORK")));

const provider = new RpcProvider({ nodeUrl: env("STARKNET_RPC_URL") });
// A wrong or dead node would make every login fail with 500, while the container looks healthy
if (!(await isDeployed(provider, loginChecker.address))) {
  throw new Error(`the login checker is not deployed on ${env("NETWORK")}`);
}

createDappServer({
  ...PROVIDERS.google,
  clientId: env("PROVIDER_CLIENT_ID"),
  saltSeed: parseSeed(env("SALT_SEED")),
  loginChecker: loginChecker.address,
  proverUrl: env("PROVER_URL"),
  provider,
}).listen(PORT, () => console.log(`listening on port ${PORT}`));
