import { mkdir, writeFile } from "node:fs/promises";
import { ensureDeclared, ensureDeployed } from "./contracts.ts";
import { deployer, deploymentFile } from "./network.ts";

const accountClass = await ensureDeclared(deployer, "account_Account");
const registry = await ensureDeployed(deployer, "registry_Registry", [
  deployer.address,
]);

await mkdir(new URL(".", deploymentFile), { recursive: true });
await writeFile(
  deploymentFile,
  `${JSON.stringify({ account: { classHash: accountClass }, registry }, null, 2)}\n`,
);
