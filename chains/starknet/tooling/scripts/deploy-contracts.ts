import {
  type Deployment,
  ensureDeclared,
  ensureDeployed,
  loadNetwork,
} from "../src/index.ts";
import { mkdir, writeFile } from "node:fs/promises";

const { deployer, deploymentFile } = await loadNetwork();

const registry = await ensureDeployed(deployer, "registry_Registry", [
  deployer.address,
]);
const deployment: Deployment = {
  account: { classHash: await ensureDeclared(deployer, "account_Account") },
  loginChecker: await ensureDeployed(
    deployer,
    "login_checker_LoginChecker",
    [registry.address],
  ),
  registry,
};

await mkdir(new URL(".", deploymentFile), { recursive: true });
await writeFile(deploymentFile, `${JSON.stringify(deployment, null, 2)}\n`);
