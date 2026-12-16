import { ensureDeclared, ensureDeployed, loadNetwork } from "../src/index.ts";
import { mkdir, writeFile } from "node:fs/promises";

const { deployer, deploymentFile } = await loadNetwork();

const accountClass = await ensureDeclared(deployer, "account_Account");
const registry = await ensureDeployed(deployer, "registry_Registry", [
  deployer.address,
]);

await mkdir(new URL(".", deploymentFile), { recursive: true });
await writeFile(
  deploymentFile,
  `${JSON.stringify({ account: { classHash: accountClass }, registry }, null, 2)}\n`,
);
